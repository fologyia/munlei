import hashlib
import re
import uuid
from email import policy
from email.parser import BytesParser
from email.utils import getaddresses, parseaddr

from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.core import signing
from django.db import transaction
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET

from .conversas import nova_nota
from .models import Membro, Quadro
from .quadros import salvar_documento
from .views import equipe_do_usuario

SALT = "orbita.atualizacao-email"
VALIDADE = 60 * 60 * 24
LIMITE_MENSAGEM = 128 * 1024


@never_cache
@login_required
@require_GET
def link_email_tarefa(request, quadro_id, tarefa_id):
    quadro = get_object_or_404(Quadro.objects.para(request.user, editar=True), id=quadro_id)
    if not settings.ORB_EMAIL_ATUALIZACOES:
        return JsonResponse({"erro": "Recebimento por e-mail indisponível."}, status=404)
    tarefa = next((t for t in quadro.documento["tarefas"] if t["id"] == tarefa_id), None)
    if not tarefa:
        return JsonResponse({"erro": "Esta tarefa não está disponível."}, status=404)
    token = signing.dumps([str(quadro_id), tarefa_id, str(request.user.pk), uuid.uuid4().hex], salt=SALT)
    assunto = f"Órbita · {tarefa['nome']} [orbita:{token}]"
    return JsonResponse({"destino": settings.ORB_EMAIL_ATUALIZACOES, "assunto": assunto})


def publicar_email(conteudo):
    """Recebe uma mensagem RFC 822 de um transporte de e-mail configurado."""
    if not settings.ORB_EMAIL_ATUALIZACOES:
        raise ValueError("Configure ORB_EMAIL_ATUALIZACOES.")
    if len(conteudo) > LIMITE_MENSAGEM:
        raise ValueError("A mensagem ultrapassa 128 KB.")
    email = BytesParser(policy=policy.default).parsebytes(conteudo)
    destinos = getaddresses(email.get_all("To", []) + email.get_all("Cc", []))
    if settings.ORB_EMAIL_ATUALIZACOES.casefold() not in {destino.casefold() for _, destino in destinos}:
        raise ValueError("O e-mail precisa ser endereçado à caixa de atualizações.")
    assinatura = re.search(r"\[orbita:([a-zA-Z0-9_.:-]{20,500})\]", str(email.get("Subject", "")))
    if not assinatura:
        raise ValueError("O assunto não contém um código de publicação.")
    token = assinatura.group(1)
    try:
        quadro_id, tarefa_id, pessoa_id, _ = signing.loads(token, salt=SALT, max_age=VALIDADE)
    except (signing.BadSignature, ValueError):
        raise ValueError("O código de publicação é inválido ou expirou.") from None
    corpo = email.get_body(preferencelist=("plain",))
    try:
        nota = corpo.get_content().strip() if corpo else ""
    except (LookupError, TypeError, UnicodeError):
        raise ValueError("Não foi possível ler o corpo do e-mail.") from None
    if not nota or len(nota) > 4000 or re.search(r"[\x00\ud800-\udfff]", nota):
        raise ValueError("A atualização precisa ter de 1 a 4000 caracteres em texto simples.")
    chave = hashlib.sha256(token.encode()).hexdigest()
    with transaction.atomic():
        quadro = Quadro.objects.filter(id=quadro_id).first()
        if not quadro:
            raise ValueError("Quadro indisponível.")
        membro = Membro.objects.select_related("pessoa").filter(equipe_id=quadro.equipe_id, pessoa_id=pessoa_id).first()
        remetente = parseaddr(str(email.get("From", "")))[1]
        if (not membro or not membro.pessoa.is_active or not membro.pessoa.email
                or remetente.casefold() != membro.pessoa.email.casefold()):
            raise ValueError("O remetente deve corresponder à conta da pessoa que gerou o e-mail.")
        equipe = equipe_do_usuario(membro.pessoa, quadro.equipe_id, bloquear=True)
        quadro = Quadro.objects.para(membro.pessoa, editar=True).filter(id=quadro_id).first()
        if not quadro:
            raise ValueError("Esta pessoa não pode escrever no quadro.")
        quadro.equipe = equipe
        documento = quadro.documento
        tarefa = next((t for t in documento["tarefas"] if t["id"] == tarefa_id), None)
        if not tarefa:
            raise ValueError("Tarefa indisponível.")
        historico = tarefa.get("conversa", [])
        if any(n.get("chave_email") == chave for n in historico):
            return False
        if len(historico) >= 500:
            raise ValueError("Limite de atualizações atingido.")
        registro = nova_nota(nota, membro.pessoa.first_name or "Membro", membro.pessoa_id, chave_email=chave)
        novo = documento | {"tarefas": [
            t | {"conversa": [*historico, registro]} if t is tarefa else t for t in documento["tarefas"]
        ]}
        salvar_documento(quadro, novo, membro.pessoa, {})
    return True
