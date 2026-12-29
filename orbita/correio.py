"""E-mails que o Órbita envia: convite, recuperação de senha e resumo dos avisos não lidos.

Só funciona com um servidor SMTP configurado (ORB_SMTP_*, em settings.py). Sem ele, `ativo()` é falso e as telas não
oferecem nada disso. Nenhum envio segura uma transação do banco, e uma falha do servidor de e-mail nunca derruba a tela.
"""
import logging
import threading
import time
from collections import defaultdict
from datetime import timedelta
from smtplib import SMTPException, SMTPRecipientsRefused

from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.core.mail import EmailMultiAlternatives, get_connection
from django.shortcuts import render
from django.template.loader import render_to_string
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from .models import Notificacao, Pessoa

log = logging.getLogger("orbita.correio")
FALHAS = (SMTPException, OSError)  # OSError cobre conexão recusada, nome que não resolve, TLS e tempo esgotado
ESPERA_AVISO, VALIDADE_AVISO = timedelta(minutes=2), timedelta(hours=24)
POR_EMAIL = 20
IMPORTANTES = (Notificacao.Tipo.MENCAO, Notificacao.Tipo.ATRIBUICAO, Notificacao.Tipo.AUTOMACAO, Notificacao.Tipo.FORMULARIO,
               Notificacao.Tipo.PENDENCIA)


def ativo():
    return settings.EMAIL_ATIVO


def absoluto(caminho):
    return settings.ORB_ENDERECO + caminho


def montar(para, assunto, titulo, paragrafos=(), itens=(), botao=None, rodape=""):
    """`itens`: [(título, detalhe, url)]; `botao`: (rótulo, url)."""
    dados = {"titulo": titulo, "paragrafos": paragrafos, "itens": itens, "botao": botao, "rodape": rodape}
    mensagem = EmailMultiAlternatives(" ".join(assunto.split())[:200], render_to_string("orbita/email.txt", dados), to=[para])
    mensagem.attach_alternative(render_to_string("orbita/email.html", dados), "text/html")
    return mensagem


def em_segundo_plano(mensagem, esperar=0.0, tentativas=3):
    """Envia fora do pedido. Com `esperar`, aguarda até esse tempo e diz se o servidor já aceitou a mensagem."""
    aceita = threading.Event()

    def enviar():
        for vez in range(tentativas):
            try:
                mensagem.send()
                aceita.set()
                return
            except FALHAS as erro:
                log.warning("E-mail não enviado (%s), tentativa %s de %s.", type(erro).__name__, vez + 1, tentativas)
                if vez + 1 < tentativas:
                    time.sleep(5 * (vez + 1))

    threading.Thread(target=enviar, daemon=True, name="orbita-correio").start()
    return aceita.wait(esperar) if esperar else False


# ---------------------------------------------------------------- mensagens
def enviar_convite(autor, area, email, link, papel):
    convidado = " Você verá só os quadros compartilhados com você." if papel == "convidado" else ""
    return em_segundo_plano(montar(
        email, f"{autor} convidou você para o Órbita", f"Convite para {area}",
        [f"{autor} convidou você para a área de trabalho {area} no Órbita.{convidado}", "O convite vale por 7 dias e só funciona com este e-mail."],
        botao=("Aceitar convite", link), rodape="Se você não esperava este convite, ignore a mensagem."), esperar=8)


def enviar_senha(pessoa, link):
    em_segundo_plano(montar(
        pessoa.email, "Criar uma nova senha no Órbita", "Nova senha",
        [f"Olá, {pessoa.first_name}. Recebemos um pedido para trocar a senha da sua conta.", "O link vale por 1 hora e só pode ser usado uma vez."],
        botao=("Criar nova senha", link), rodape="Se não foi você, ignore a mensagem: sua senha continua a mesma."))


def avisos_para_enviar(agora):
    """{pessoa: [avisos]}: não lidos, ainda não enviados, de quadros que a pessoa continua vendo e do tipo que ela escolheu."""
    from .notificacoes import avisos_visiveis

    recentes = Notificacao.objects.filter(
        lida_em=None, email_em=None, criada_em__gte=agora - VALIDADE_AVISO, criada_em__lte=agora - ESPERA_AVISO)
    pessoas = Pessoa.objects.filter(is_active=True, email__isnull=False, id__in=recentes.values("destinatario__pessoa")).exclude(
        email_avisos=Pessoa.Emails.NADA)
    lotes = {}
    for pessoa in pessoas:
        avisos = avisos_visiveis(pessoa).filter(id__in=recentes.values("id")).select_related("quadro", "destinatario__equipe")
        if pessoa.email_avisos == Pessoa.Emails.IMPORTANTES:
            avisos = avisos.filter(tipo__in=IMPORTANTES)
        if lista := list(avisos.order_by("-id")):
            lotes[pessoa] = lista
    return lotes


def enviar_avisos(agora=None):
    """Um e-mail por pessoa, com tudo o que ela ainda não leu. Devolve quantos saíram; o que falhar fica para a próxima vez."""
    from .notificacoes import endereco

    if not ativo():
        return 0
    enviados, conexao = 0, get_connection()
    for pessoa, avisos in avisos_para_enviar(agora or timezone.now()).items():
        por_quadro = defaultdict(list)
        for aviso in avisos[:POR_EMAIL]:
            por_quadro[aviso.quadro.documento["titulo"] if aviso.quadro else aviso.destinatario.equipe.nome].append(aviso)
        itens = [(aviso.mensagem, f"{aviso.get_tipo_display()} · {quadro}", absoluto(endereco(vars(aviso)) or reverse("app")))
                 for quadro, lista in por_quadro.items() for aviso in lista]
        resto = len(avisos) - POR_EMAIL
        assunto = avisos[0].mensagem if len(avisos) == 1 else f"{len(avisos)} avisos novos no Órbita"
        mensagem = montar(pessoa.email, assunto, "Avisos novos" if len(avisos) > 1 else "Aviso novo", itens=itens,
                          paragrafos=[f"E mais {resto} no sino do Órbita."] if resto > 0 else [], botao=("Abrir o Órbita", absoluto(reverse("app"))),
                          rodape=f"Escolha o que recebe por e-mail em {absoluto(reverse('preferencias_email'))}")
        mensagem.connection = conexao
        try:
            mensagem.send()
            enviados += 1
        except SMTPRecipientsRefused:  # endereço que não existe: insistir não adianta
            log.warning("O servidor de e-mail recusou o endereço da pessoa %s.", pessoa.pk)
            conexao.close()
        except FALHAS as erro:
            log.warning("Avisos por e-mail não enviados (%s). Nova tentativa na próxima verificação.", type(erro).__name__)
            break
        Notificacao.objects.filter(id__in=[aviso.id for aviso in avisos]).update(email_em=timezone.now())
    try:
        conexao.close()
    except FALHAS:
        pass
    return enviados


# ---------------------------------------------------------------- preferências
@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def preferencias(request):
    escolha = request.POST.get("email_avisos")
    if salvo := escolha in Pessoa.Emails.values:
        request.user.email_avisos = escolha
        request.user.save(update_fields=["email_avisos"])
    return render(request, "orbita/preferencias_email.html", {"opcoes": Pessoa.Emails.choices, "ativo": ativo(), "salvo": salvo})
