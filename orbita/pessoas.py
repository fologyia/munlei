"""Equipe: os quadros, quem faz parte e os convites, numa tela só.

A página recebe o retrato pronto e o navegador desenha e edita (site/js/equipe.js). Cada mudança é uma ação da
api_pessoas, segura de repetir. O dono cuida do nome da equipe, dos papéis, dos convites e de quem sai; quem planeja,
da disciplina, das horas e das pessoas sem acesso.
"""
import secrets
from collections import Counter, defaultdict
from datetime import timedelta
from uuid import UUID

from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import JsonResponse
from django.shortcuts import render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from .ajustes import uuid_ou_nada
from .auditoria import Acao, Objeto, registrar
from .avanco import folhas
from .capacidade import PerfilCapacidade, dados_perfil
from .correio import ativo, enviar_convite
from .documentos import responsaveis_da_tarefa
from .forms import ConviteForm, NomeForm, ResponsavelSemAcessoForm
from .limites import DIA, permitido
from .models import AcessoQuadro, Convite, Membro, Pessoa, Quadro
from .quadros import salvar_documento
from .status import STATUS, cancelada, encerrada, rotulos
from .tempo_real import avisar_quadro
from .views import api_login, assinar, contexto_equipe, equipe_do_usuario, ler_json, pessoa_para_quadro

VALIDADE_CONVITE = timedelta(days=7)


class Ausente(Exception):
    """A pessoa saiu da equipe enquanto a tela estava aberta."""


# ---------------------------------------------------------------- leitura
def quadros_e_cargas(equipe, hoje):
    """Os quadros com a contagem por status e, de cada pessoa, as tarefas abertas. Um pacote conta pelas partes dele."""
    quadros, abertas, atrasadas = [], defaultdict(Counter), Counter()
    for quadro in equipe.quadros.only("documento", "modificado_em", "equipe").order_by("documento__titulo", "id"):
        tarefas = [t for t in folhas(quadro.documento["tarefas"]) if not cancelada(t)]
        vencidas = 0
        for tarefa in tarefas:
            if encerrada(tarefa):
                continue
            venceu = bool(tarefa["prazo"]) and tarefa["prazo"] < hoje
            vencidas += venceu
            for pessoa in responsaveis_da_tarefa(tarefa):
                abertas[pessoa][tarefa["status"]] += 1
                atrasadas[pessoa] += venceu
        quadros.append({
            "id": str(quadro.id), "titulo": quadro.documento["titulo"], "url": reverse("quadro", args=[quadro.id]),
            "arquivos": reverse("arquivos_quadro", args=[quadro.id]), "modificado_em": quadro.modificado_em.isoformat(),
            "total": len(tarefas), "atrasadas": vencidas, "status": Counter(t["status"] for t in tarefas),
            "nomes": rotulos(quadro.documento),
        })
    return quadros, abertas, atrasadas


def montar(equipe, usuario, contexto):
    """Tudo o que a tela mostra. Papel, disciplina e horas são de quem planeja; e-mails e convites, do dono."""
    dono, planejador = contexto["dono"], contexto["planejador"]
    quadros, abertas, atrasadas = quadros_e_cargas(equipe, timezone.localdate().isoformat())
    pessoas = []
    membros = equipe.membros.select_related("pessoa").only(
        "papel", "disciplina", "horas_semanais", "equipe", "pessoa__first_name", "pessoa__email")
    for membro in membros.order_by("pessoa__first_name", "pessoa_id"):
        pessoa, chave = membro.pessoa, str(membro.pessoa_id)
        pessoas.append(
            pessoa_para_quadro(pessoa.id, pessoa.first_name, pessoa.email is None)
            | {"dono": pessoa.id == equipe.dono_id, "abertas": abertas[chave], "atrasadas": atrasadas[chave]}
            | ({"papel": membro.papel, "disciplina": membro.disciplina, "horas": float(membro.horas_semanais)} if planejador else {})
            | ({"email": pessoa.email or ""} if dono else {})
        )
    return {
        "nome": equipe.nome, "eu": str(usuario.id), "status": STATUS, "quadros": quadros, "pessoas": pessoas,
        "convites": [convite_json(c) for c in equipe.convites.filter(
            encerrado_em__isnull=True, expira_em__gt=timezone.now()).order_by("email", "id")] if dono else [],
        "disciplinas": [["", "Sem disciplina"], *Membro.Disciplina.choices],
        **{papel: contexto[papel] for papel in ("dono", "administrador", "planejador")},
    }


def convite_json(convite):
    return {"id": convite.id, "email": convite.email, "papel": convite.papel, "expira_em": convite.expira_em.isoformat()}


# ---------------------------------------------------------------- gravação
def membro_da_equipe(equipe, dados):
    try:
        chave = UUID(dados.get("id"))
    except (ValueError, AttributeError, TypeError):
        raise ValidationError("A pessoa informada é inválida.") from None
    membro = equipe.membros.select_related("pessoa").filter(pessoa_id=chave).first()
    if membro is None:
        raise Ausente
    return membro


def validado(form):
    if not form.is_valid():
        raise ValidationError(next(iter(form.errors.values()))[0])
    return form.cleaned_data


def avisar_quadros(equipe):
    """Quem está com um quadro aberto recebe a lista de pessoas nova."""
    for quadro_id in Quadro.objects.filter(equipe=equipe).values_list("id", flat=True).iterator():
        avisar_quadro(quadro_id)


def cadastrar_sem_acesso(equipe, autor, nome, chave=None):
    """Pessoa só com nome, para receber tarefas sem ter conta."""
    pessoa = Pessoa(first_name=nome, is_active=False, **({"id": chave} if chave else {}))
    pessoa.set_unusable_password()
    pessoa.save(force_insert=True)
    Membro.objects.create(equipe=equipe, pessoa=pessoa)
    registrar(equipe, autor, Acao.CRIACAO, Objeto.MEMBRO, pessoa.id, nome,
              depois={"nome": nome, "acesso": "Sem acesso"})
    return pessoa


def adicionar(request, equipe, dados):
    """{"id", "nome"}: o navegador escolhe o id, e repetir o envio não cria outra pessoa."""
    nome = validado(ResponsavelSemAcessoForm(dados))["nome"]
    try:
        membro_da_equipe(equipe, dados)
    except Ausente:
        chave = UUID(dados["id"])
        if Pessoa.objects.filter(id=chave).exists():  # de outra equipe: não se diz de quem é
            raise ValidationError("Não foi possível adicionar esta pessoa. Tente novamente.") from None
        cadastrar_sem_acesso(equipe, request.user, nome, chave)
        avisar_quadros(equipe)
    return {}


def renomear_equipe(request, equipe, dados):
    nome, anterior = validado(NomeForm(dados))["nome"], equipe.nome
    if nome != anterior:
        equipe.nome = nome
        equipe.revisao_area += 1
        equipe.save(update_fields=["nome", "revisao_area"])
        registrar(equipe, request.user, Acao.ALTERACAO, Objeto.EQUIPE, equipe.id, nome,
                  antes={"nome": anterior}, depois={"nome": nome})
    return {}


def mudar_nome(request, equipe, dados):
    membro, nome = membro_da_equipe(equipe, dados), validado(ResponsavelSemAcessoForm(dados))["nome"]
    pessoa, anterior = membro.pessoa, membro.pessoa.first_name
    if pessoa.email is not None:
        raise ValidationError("Quem tem acesso ao Órbita usa o nome da própria conta.")
    if nome != anterior:
        pessoa.first_name = nome
        pessoa.save(update_fields=["first_name"])
        registrar(equipe, request.user, Acao.ALTERACAO, Objeto.MEMBRO, pessoa.id, nome,
                  antes={"nome": anterior}, depois={"nome": nome})
        avisar_quadros(equipe)
    return {}


def mudar_papel(request, equipe, dados):
    membro, papel = membro_da_equipe(equipe, dados), dados.get("papel")
    if papel not in Membro.Papel.values:
        raise ValidationError("Este papel não existe.")
    if membro.pessoa_id == equipe.dono_id:
        raise ValidationError("O dono da equipe já tem todas as permissões.")
    if membro.pessoa.email is None:
        raise ValidationError("Quem não entra no Órbita não precisa de um papel.")
    if papel != membro.papel:
        anterior, membro.papel = membro.get_papel_display(), papel
        membro.save(update_fields=["papel"])
        registrar(equipe, request.user, Acao.ALTERACAO, Objeto.MEMBRO, membro.pessoa_id, membro.pessoa.first_name,
                  antes={"papel": anterior}, depois={"papel": membro.get_papel_display()})
    return {}


def mudar_perfil(request, equipe, dados):
    """{"id", "disciplina" e/ou "horas_semanais"}: o que a Capacidade usa."""
    membro = membro_da_equipe(equipe, dados)
    antes, campos = dados_perfil(membro), {"disciplina": membro.disciplina, "horas_semanais": membro.horas_semanais}
    form = PerfilCapacidade(campos | {campo: dados[campo] for campo in campos if campo in dados}, instance=membro)
    validado(form)
    depois = dados_perfil(membro)
    if antes != depois:
        membro.save(update_fields=list(campos))
        registrar(equipe, request.user, Acao.ALTERACAO, Objeto.MEMBRO, membro.pessoa_id, membro.pessoa.first_name,
                  antes=antes, depois=depois)
    return {}


def sem_responsavel(tarefa, identificador):
    """Tira a pessoa de "pessoa" e de "pessoas", promovendo o próximo responsável."""
    pessoas = [pessoa for pessoa in responsaveis_da_tarefa(tarefa) if pessoa != identificador]
    if pessoas == responsaveis_da_tarefa(tarefa):
        return tarefa
    tarefa = {chave: valor for chave, valor in tarefa.items() if chave != "pessoas"}
    tarefa["pessoa"] = pessoas[0] if pessoas else ""
    if len(pessoas) > 1:
        tarefa["pessoas"] = pessoas
    return tarefa


def remover(request, equipe, dados):
    """Tira a pessoa da equipe e das tarefas dela. Quem já saiu não é erro: o envio pode ter sido repetido."""
    try:
        membro = membro_da_equipe(equipe, dados)
    except Ausente:
        return {}
    pessoa, chave = membro.pessoa, str(membro.pessoa_id)
    if pessoa.id == equipe.dono_id:
        raise ValidationError("O dono não pode sair da equipe.")
    registrar(equipe, request.user, Acao.EXCLUSAO, Objeto.MEMBRO, chave, pessoa.first_name,
              antes={"papel": membro.get_papel_display(), "email": pessoa.email})
    membro.delete()
    AcessoQuadro.objects.filter(quadro__equipe=equipe, pessoa=pessoa).delete()
    if pessoa.email:
        encerrar_convites(request, equipe.convites.filter(email=pessoa.email), "Remoção do membro")
    for quadro in equipe.quadros.iterator(chunk_size=32):
        tarefas = [sem_responsavel(tarefa, chave) for tarefa in quadro.documento["tarefas"]]
        salvar_documento(quadro, quadro.documento | {"tarefas": tarefas}, request.user, {chave: pessoa.first_name})
    avisar_quadros(equipe)
    return {}


def encerrar_convites(request, convites, motivo):
    agora = timezone.now()
    for convite in convites.filter(encerrado_em__isnull=True):
        anterior = "Aberto" if convite.expira_em > agora else "Vencido"
        convite.encerrado_em = agora
        convite.save(update_fields=["encerrado_em"])
        registrar(convite.equipe, request.user, Acao.REVOGACAO, Objeto.CONVITE, convite.id, convite.email,
                  antes={"situacao": anterior}, depois={"situacao": "Revogado", "motivo": motivo})


def convidar(request, equipe, dados):
    """O link só existe nesta resposta: o banco guarda apenas a assinatura dele.
    {"quadro", "nivel"} abre um quadro para a pessoa assim que ela aceitar."""
    limpos = validado(ConviteForm(dados))
    email, papel, acessos = limpos["email"], limpos["papel"], None
    if dados.get("quadro"):
        quadro = equipe.quadros.filter(id=uuid_ou_nada(dados["quadro"])).first()
        if quadro is None or dados.get("nivel") not in AcessoQuadro.Nivel.values:
            raise ValidationError("Escolha o quadro e o que a pessoa pode fazer nele.")
        acessos = {str(quadro.id): dados["nivel"]}
    if equipe.membros.filter(pessoa__email=email).exists():
        raise ValidationError("Esta pessoa já faz parte da equipe.")
    if acessos:  # convidar para um segundo quadro soma ao convite que ainda não foi aceito
        aberto = equipe.convites.filter(email=email, encerrado_em__isnull=True, expira_em__gt=timezone.now()).first()
        if aberto:
            acessos, papel = (aberto.acessos or {}) | acessos, aberto.papel
    encerrar_convites(request, equipe.convites.filter(email=email), "Substituído por um novo convite")
    token = secrets.token_urlsafe(32)
    convite = Convite.objects.create(
        equipe=equipe, email=email, papel=papel, acessos=acessos, assinatura=assinar(token), expira_em=timezone.now() + VALIDADE_CONVITE)
    registrar(equipe, request.user, Acao.CRIACAO, Objeto.CONVITE, convite.id, email,
              depois={"email": email, "papel": convite.get_papel_display(), "expira_em": timezone.localtime(convite.expira_em).strftime("%d/%m/%Y %H:%M")})
    return {"convite": convite_json(convite), "link": request.build_absolute_uri(reverse("aceitar_convite", args=[token]))}


def mandar_convite(autor, equipe, resposta):
    if not ativo() or not permitido("convite", autor.pk, usos=60, janela=DIA):
        return False
    convite = resposta["convite"]
    return enviar_convite(autor.first_name, equipe.nome, convite["email"], resposta["link"], convite["papel"])


def revogar(request, equipe, dados):
    if not isinstance(dados.get("convite"), int):
        raise ValidationError("O convite informado é inválido.")
    encerrar_convites(request, equipe.convites.filter(id=dados["convite"]), "Revogação pelo dono")
    return {}


# ação: (de quem é, o que faz)
ACOES = {
    "equipe": ("dono", renomear_equipe), "papel": ("dono", mudar_papel), "remover": ("dono", remover),
    "convidar": ("dono", convidar), "revogar": ("dono", revogar),
    "adicionar": ("planejador", adicionar), "nome": ("planejador", mudar_nome), "perfil": ("planejador", mudar_perfil),
}
SEM_PERMISSAO = {
    "dono": "Só o dono da equipe pode fazer isso.",
    "planejador": "Só quem planeja o trabalho da equipe pode fazer isso.",
}


# ---------------------------------------------------------------- páginas
@never_cache
@login_required
@require_GET
def equipe(request, equipe_id):
    equipe = equipe_do_usuario(request.user, equipe_id)
    contexto = contexto_equipe(request, equipe)
    return render(request, "orbita/equipe.html", contexto | {"dados": montar(equipe, request.user, contexto)})


@never_cache
@require_http_methods(["GET", "POST"])
def api_pessoas(request, equipe_id):
    """GET: o retrato da tela. POST {"acao": …}: uma das ACOES."""
    if not request.user.is_authenticated:
        return api_login()
    if request.method == "GET":
        equipe = equipe_do_usuario(request.user, equipe_id)
        return JsonResponse(montar(equipe, request.user, contexto_equipe(request, equipe)))
    try:
        dados = ler_json(request)
        nome = dados.get("acao")
        if not isinstance(nome, str) or nome not in ACOES:
            raise ValidationError("A mudança enviada é inválida.")
        de_quem, fazer = ACOES[nome]
        with transaction.atomic():
            equipe = equipe_do_usuario(request.user, equipe_id, bloquear=True)
            if not contexto_equipe(request, equipe)[de_quem]:
                return JsonResponse({"erro": SEM_PERMISSAO[de_quem]}, status=403)
            resposta = fazer(request, equipe, dados)
        if nome == "convidar":  # fora da transação: o servidor de e-mail pode demorar
            resposta["enviado"] = mandar_convite(request.user, equipe, resposta)
        return JsonResponse(resposta)
    except ValidationError as erro:
        return JsonResponse({"erro": erro.messages[0]}, status=400)
    except Ausente:
        return JsonResponse({"erro": "Esta pessoa não faz mais parte da equipe."}, status=404)


@never_cache
@require_POST
def criar_responsavel(request, equipe_id):
    """O cadastro rápido de quem só tem nome, dentro da célula de responsáveis do quadro."""
    if not request.user.is_authenticated:
        return api_login()
    try:
        with transaction.atomic():
            equipe = equipe_do_usuario(request.user, equipe_id, planejador=True, bloquear=True)
            nome = validado(ResponsavelSemAcessoForm(request.POST))["nome"]
            pessoa = cadastrar_sem_acesso(equipe, request.user, nome)
            avisar_quadros(equipe)
    except ValidationError as erro:
        return JsonResponse({"erro": erro.messages[0]}, status=400)
    return JsonResponse(pessoa_para_quadro(pessoa.id, nome, True), status=201)
