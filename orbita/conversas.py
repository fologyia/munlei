"""Conversa da tarefa: publicar, responder, editar, excluir, reagir e fixar.

Uma nota publicada nunca sai da lista nem troca de lugar: a excluída perde o texto e fica marcada. Assim as
menções e as abas antigas do navegador, que comparam posições, continuam certas.
"""
import re
from copy import deepcopy
from uuid import uuid4

from django.core.exceptions import ValidationError
from django.utils import timezone

from .validacao import IDENTIFICADOR, texto

MAX_NOTAS = 500
REACOES = ("👍", "❤️", "🎉", "😄", "👀", "✅")
EXCLUIDA = "Atualização excluída"
BASE = (("tipo", 10), ("texto", 4000), ("autor", 80), ("data", 40))


def limpar(mensagem, *, completa):
    """Só os campos conhecidos. `completa` mantém o que apenas o servidor escreve (autor, reações e marcas)."""
    if not isinstance(mensagem, dict) or mensagem.get("tipo") not in ("nota", "atividade"):
        raise ValidationError("Mensagem inválida.")
    evento = {campo: texto(mensagem.get(campo), limite, campo) for campo, limite in BASE}
    chave_email = mensagem.get("chave_email")
    if isinstance(chave_email, str) and re.fullmatch(r"[0-9a-f]{64}", chave_email):
        evento["chave_email"] = chave_email
    if not completa:
        return evento
    for campo in ("id", "resposta", "autor_id"):
        if isinstance(mensagem.get(campo), str) and IDENTIFICADOR.fullmatch(mensagem[campo]):
            evento[campo] = mensagem[campo]
    for campo in ("fixada", "editada", "excluida"):
        if mensagem.get(campo) is True:
            evento[campo] = True
    reacoes = mensagem.get("reacoes")
    if isinstance(reacoes, dict):
        validas = {emoji: [p for p in pessoas if isinstance(p, str) and IDENTIFICADOR.fullmatch(p)]
                   for emoji, pessoas in reacoes.items() if emoji in REACOES and isinstance(pessoas, list)}
        if validas := {emoji: pessoas for emoji, pessoas in validas.items() if pessoas}:
            evento["reacoes"] = validas
    return evento


def assinatura(nota):
    return tuple(nota[campo] for campo, _ in BASE)


def nova_nota(conteudo, autor, autor_id, **extras):
    return {"tipo": "nota", "texto": texto(conteudo, 4000, "Atualização"), "autor": autor, "data": timezone.now().isoformat(),
            "id": str(uuid4()), **({"autor_id": str(autor_id)} if autor_id else {}), **extras}


def conferir(conversa, guardada, *, autor=None, autor_id=None, voltou=False, importacao=False):
    """A conversa que será gravada. Com `autor`, o que já estava publicado vem do servidor e o que é novo leva o nome dele."""
    if not isinstance(conversa, list) or len(conversa) > MAX_NOTAS:
        raise ValidationError("Histórico de tarefa inválido.")
    limpa = [limpar(mensagem, completa=autor is None) for mensagem in conversa]
    if autor is None:
        if importacao:  # as pessoas do arquivo não são as desta equipe
            for mensagem in limpa:
                mensagem.pop("autor_id", None)
                mensagem.pop("reacoes", None)
        return limpa
    anteriores = [m for m in guardada if m["tipo"] == "nota"]
    enviadas = [m for m in limpa if m["tipo"] == "nota"]
    if [assinatura(m) for m in enviadas[:len(anteriores)]] != [assinatura(m) for m in anteriores]:
        if not voltou:
            raise ValidationError("As atualizações publicadas devem ser preservadas.")
        # a cópia do navegador estava desatualizada: vale a conversa do momento da exclusão
        return guardada
    faltam, resultado = iter(anteriores), []
    for mensagem in limpa:
        if mensagem["tipo"] == "nota":
            publicada = next(faltam, None)
            if publicada is None:
                mensagem = {k: v for k, v in mensagem.items() if k != "chave_email"} | {"autor": autor, "id": str(uuid4())}
                if autor_id:
                    mensagem["autor_id"] = str(autor_id)
            else:
                mensagem = publicada
        resultado.append(mensagem)
    return resultado


def agir(documento, pedido, autor, autor_id, planejador):
    """Aplica uma ação da conversa e devolve o novo documento. Notas antigas, ou recém-enviadas, são achadas pela data."""
    novo = documento | {"tarefas": list(documento["tarefas"])}
    indice = next((i for i, t in enumerate(novo["tarefas"]) if t["id"] == pedido.get("tarefa")), None)
    if indice is None:
        raise ValidationError("A tarefa não existe mais.")
    tarefa = novo["tarefas"][indice] = deepcopy(novo["tarefas"][indice])
    chave = pedido.get("nota")
    nota = next((m for m in tarefa.get("conversa", ()) if m["tipo"] == "nota" and chave and chave in (m.get("id"), m["data"])), None)
    if nota is None or nota.get("excluida"):
        raise ValidationError("Esta atualização não existe mais.")
    nota.setdefault("id", str(uuid4()))
    acao, eu, ligar = pedido.get("acao"), str(autor_id), pedido.get("ligar") is not False
    minha = nota.get("autor_id") == eu
    if acao == "responder":
        if len(tarefa["conversa"]) >= MAX_NOTAS:
            raise ValidationError("Limite de atualizações atingido.")
        tarefa["conversa"].append(nova_nota(pedido.get("texto"), autor, autor_id, resposta=nota.get("resposta") or nota["id"]))
    elif acao == "editar":
        if not minha:
            raise ValidationError("Só quem escreveu pode editar esta atualização.")
        conteudo = texto(pedido.get("texto"), 4000, "Atualização")
        if conteudo != nota["texto"]:
            nota |= {"texto": conteudo, "editada": True}
    elif acao == "excluir":
        if not minha and not planejador:
            raise ValidationError("Só quem escreveu ou quem planeja o quadro pode excluir esta atualização.")
        for campo in ("reacoes", "fixada", "editada"):
            nota.pop(campo, None)
        nota |= {"texto": EXCLUIDA, "excluida": True}
    elif acao == "reagir":
        emoji = pedido.get("emoji")
        if emoji not in REACOES:
            raise ValidationError("Escolha uma das reações disponíveis.")
        reacoes = nota.setdefault("reacoes", {})
        pessoas = [p for p in reacoes.get(emoji, []) if p != eu] + ([eu] if ligar else [])
        if pessoas:
            reacoes[emoji] = pessoas
        else:
            reacoes.pop(emoji, None)
        if not reacoes:
            del nota["reacoes"]
    elif acao == "fixar":
        if nota.get("resposta"):
            raise ValidationError("Fixe a atualização principal, não a resposta.")
        if ligar:
            nota["fixada"] = True
        else:
            nota.pop("fixada", None)
    else:
        raise ValidationError("Ação de conversa desconhecida.")
    return novo
