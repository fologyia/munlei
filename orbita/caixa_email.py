from dataclasses import dataclass, field
from hashlib import sha256
import imaplib
import json
import os
import re
import ssl

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import transaction
from django.http import Http404

from .email_tarefa import LIMITE_MENSAGEM, publicar_email
from .models import CaixaEmail

LOTE = 50


class ErroCaixaEmail(Exception):
    pass


@dataclass(frozen=True)
class ConfiguracaoCaixa:
    host: str
    porta: int
    usuario: str
    senha: str = field(repr=False)
    pasta: str
    endereco: str

    @property
    def chave(self):
        valores = [self.host.lower(), self.porta, self.usuario, self.pasta, self.endereco.lower()]
        return sha256(json.dumps(valores).encode()).hexdigest()

    @classmethod
    def ambiente(cls):
        host = os.environ.get("ORB_EMAIL_IMAP_HOST", "").strip()
        usuario = os.environ.get("ORB_EMAIL_IMAP_USUARIO", "").strip() or settings.ORB_EMAIL_ATUALIZACOES
        senha = os.environ.get("ORB_EMAIL_IMAP_SENHA", "")
        pasta = os.environ.get("ORB_EMAIL_IMAP_PASTA", "INBOX").strip()
        try:
            validate_email(settings.ORB_EMAIL_ATUALIZACOES)
        except ValidationError:
            raise ValueError("Preencha ORB_EMAIL_ATUALIZACOES com o endereço da caixa dedicada.") from None
        if not host or not senha or not pasta:
            raise ValueError("Preencha ORB_EMAIL_IMAP_HOST e ORB_EMAIL_IMAP_SENHA e informe uma pasta IMAP.")
        if not pasta.isascii() or any(ord(c) < 32 or ord(c) == 127 for c in pasta):
            raise ValueError("Use o nome da pasta em caracteres ASCII imprimíveis.")
        try:
            porta = int(os.environ.get("ORB_EMAIL_IMAP_PORTA", "993"))
        except ValueError:
            porta = 0
        if not 1 <= porta <= 65535:
            raise ValueError("Use uma porta IMAP válida.")
        return cls(host, porta, usuario, senha, pasta, settings.ORB_EMAIL_ATUALIZACOES)


def exigir_ok(resposta, mensagem):
    status, dados = resposta
    if status != "OK":
        raise ErroCaixaEmail(mensagem)
    return dados


def abrir_pasta(cliente, config):
    try:
        cliente.login(config.usuario, config.senha)
    except (imaplib.IMAP4.error, UnicodeError):
        raise ErroCaixaEmail("O servidor recusou o login IMAP. Verifique o método de acesso e a credencial da caixa.") from None
    pasta = config.pasta.replace("\\", "\\\\").replace('"', '\\"')
    exigir_ok(cliente.select(f'"{pasta}"', readonly=True), "O servidor não abriu a pasta IMAP indicada.")
    _, dados = cliente.response("UIDVALIDITY")
    try:
        validade = int(dados[0])
    except (IndexError, TypeError, ValueError):
        raise ErroCaixaEmail("O servidor não informou a validade dos identificadores IMAP.") from None
    if not 1 <= validade <= 2**32 - 1:
        raise ErroCaixaEmail("O servidor informou uma validade IMAP inválida.")
    return validade


def posicao_caixa(chave, validade):
    with transaction.atomic():
        caixa, _ = CaixaEmail.objects.select_for_update().get_or_create(
            chave=chave, defaults={"validade_uid": validade},
        )
        if caixa.validade_uid != validade:
            caixa.validade_uid = validade
            caixa.ultimo_uid = 0
            caixa.save(update_fields=["validade_uid", "ultimo_uid"])
        return caixa.ultimo_uid


def novas_mensagens(cliente, ultimo_uid):
    if ultimo_uid >= 2**32 - 1:
        return []
    dados = exigir_ok(
        cliente.uid("SEARCH", None, "UID", f"{ultimo_uid + 1}:*", "SUBJECT", '"[orbita:"'),
        "O servidor não conseguiu pesquisar as mensagens.",
    )
    try:
        uids = {int(valor) for parte in dados if parte for valor in parte.split()}
    except ValueError:
        raise ErroCaixaEmail("O servidor devolveu uma lista de mensagens inválida.") from None
    return sorted(uid for uid in uids if ultimo_uid < uid <= 2**32 - 1)[:LOTE]


def mensagem(cliente, uid):
    # O limite também faz parte do FETCH para restringir quanto é baixado.
    consulta = f"(RFC822.SIZE BODY.PEEK[]<0.{LIMITE_MENSAGEM + 1}>)"
    partes = exigir_ok(cliente.uid("FETCH", str(uid), consulta), "O servidor não enviou a mensagem.")
    for i, parte in enumerate(partes):
        if not isinstance(parte, tuple) or not re.search(rb"\bBODY\[\](?:<0>)?\s+\{\d+\}", parte[0], re.I):
            continue
        # Depois do literal o servidor pode devolver os atributos que faltavam.
        resto = partes[i + 1] if i + 1 < len(partes) else None
        metadados = parte[0]
        if isinstance(resto, bytes) and re.match(rb"^[ )]", resto):
            metadados += b" " + resto
        if not re.search(rb"\bUID\s+" + str(uid).encode() + rb"\b", metadados, re.I):
            raise ErroCaixaEmail("O identificador da mensagem recebida difere do solicitado.")
        tamanho = re.search(rb"\bRFC822\.SIZE\s+(\d+)\b", metadados, re.I)
        if not tamanho:
            raise ErroCaixaEmail("O servidor não informou o tamanho da mensagem.")
        total = int(tamanho.group(1))
        if total > LIMITE_MENSAGEM or len(parte[1]) > LIMITE_MENSAGEM:
            raise ValueError("A mensagem ultrapassa 128 KB.")
        if len(parte[1]) != total:
            raise ErroCaixaEmail("O servidor entregou uma mensagem incompleta.")
        return parte[1]
    if partes == [None]:
        # A mensagem pode ter sido removida depois da busca.
        return None
    raise ErroCaixaEmail("O servidor não devolveu o conteúdo da mensagem.")


def receber(config, *, verificar=False):
    publicados = repetidos = rejeitados = 0
    contexto = ssl.create_default_context()
    with imaplib.IMAP4_SSL(config.host, config.porta, ssl_context=contexto, timeout=15) as cliente:
        validade = abrir_pasta(cliente, config)
        if verificar:
            return publicados, repetidos, rejeitados
        ultimo_uid = posicao_caixa(config.chave, validade)
        for uid in novas_mensagens(cliente, ultimo_uid):
            try:
                conteudo = mensagem(cliente, uid)
                if conteudo is not None:
                    if publicar_email(conteudo):
                        publicados += 1
                    else:
                        repetidos += 1
            except (ValueError, Http404):
                rejeitados += 1
            CaixaEmail.objects.filter(chave=config.chave, validade_uid=validade, ultimo_uid__lt=uid).update(
                ultimo_uid=uid,
            )
    return publicados, repetidos, rejeitados
