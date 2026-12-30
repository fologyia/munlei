"""Arquivo permanente e memória curta das exclusões de um quadro.

Desfazer uma exclusão recria a tarefa com o mesmo id. O que só o servidor guarda (vínculos e autores
das atualizações) volta daqui, e não do que o navegador envia; os avisos já dados não se repetem.
"""
from collections import Counter
from copy import deepcopy
from datetime import timedelta

from django.core.exceptions import ValidationError
from django.utils import timezone
from django.utils.dateparse import parse_datetime

VALIDADE = timedelta(days=1)
MAXIMO = 1000


def guardar(quadro, documento, arquivar=None):
    """Lista nova: entram as tarefas que saem nesta gravação; saem as que voltaram ou venceram."""
    vivas, agora = {t["id"] for t in documento["tarefas"]}, timezone.now()
    arquivo, lista = [], []
    for item in quadro.excluidas:
        if item["tarefa"]["id"] in vivas:
            continue
        if item.get("arquivo"):
            arquivo.append(item)
        elif parse_datetime(item["em"]) > agora - VALIDADE:
            lista.append(item)
    saem = {t["id"]: {"em": agora.isoformat(), "tarefa": t, "sucessoras": {}}
            for t in quadro.documento["tarefas"] if t["id"] not in vivas}
    for t in quadro.documento["tarefas"] if saem else ():
        for chave in t.get("predecessoras", ()) if t["id"] in vivas else ():
            if chave in saem:
                saem[chave]["sucessoras"][t["id"]] = t.get("tipos_vinculo", {}).get(chave, {})
    if arquivar:
        grupo = None
        if arquivar.startswith("grupo:"):
            gid = next(iter(saem.values()))["tarefa"]["grupo"]
            pos_grupo, grupo = next((i, g) for i, g in enumerate(quadro.documento["grupos"]) if g["id"] == gid)
        for pos, t in enumerate(quadro.documento["tarefas"]):
            if t["id"] in saem:
                item = saem[t["id"]] | {"arquivo": arquivar, "pos": pos}
                if grupo:
                    item.update(grupo_arquivado=grupo, pos_grupo=pos_grupo)
                    grupo = None
                arquivo.append(item)
    else:
        lista.extend(saem.values())
    return arquivo + lista[-MAXIMO:]


def que_voltam(quadro, documento):
    """Tarefas recuperadas do arquivo ou por desfazer, indexadas pelo id."""
    ids = {t["id"] for t in documento["tarefas"]}
    return {i["tarefa"]["id"]: i["tarefa"] for i in quadro.excluidas if i["tarefa"]["id"] in ids}


def devolver_vinculos(itens, vinculos, tipos):
    """Cópia dos vínculos do quadro com os das tarefas que voltam, nos dois sentidos."""
    vinculos = {chave: set(valor) for chave, valor in vinculos.items()}
    tipos = {chave: dict(valor) for chave, valor in tipos.items()}
    for chave, item in itens.items():
        vinculos.setdefault(chave, set()).update(item["tarefa"].get("predecessoras", ()))
        tipos.setdefault(chave, {}).update(item["tarefa"].get("tipos_vinculo", {}))
        for sucessora, dados in item["sucessoras"].items():
            vinculos.setdefault(sucessora, set()).add(chave)
            if dados:
                tipos.setdefault(sucessora, {})[chave] = dados
    return {chave: sorted(valor) for chave, valor in vinculos.items()}, tipos


def resumo_arquivo(quadro):
    tamanhos = Counter(i["arquivo"] for i in quadro.excluidas if i.get("arquivo"))
    resumo = []
    for item in reversed(quadro.excluidas):
        chave = item.get("arquivo")
        if not chave:
            continue
        if grupo := item.get("grupo_arquivado"):
            resumo.append({"id": chave, "nome": grupo["nome"], "total": tamanhos[chave], "grupo": True})
        elif chave == item["tarefa"]["id"]:
            resumo.append({"id": chave, "nome": item["tarefa"]["nome"], "total": tamanhos[chave]})
    return resumo


def restaurar_arquivo(quadro, chave, membros):
    """Usa as cópias do servidor e ajusta grupos, pessoas e etiquetas que deixaram de existir."""
    from .status import ORDEM_PRIORIDADES, STATUS

    itens = [i for i in quadro.excluidas if i.get("arquivo") == chave]
    if not itens or not chave:
        raise ValidationError("Este cartão não está mais no arquivo.")
    doc = quadro.documento
    tarefas = list(doc["tarefas"])
    grupos = {g["id"] for g in doc["grupos"]}
    if original := itens[0].get("grupo_arquivado"):
        grupo = original["id"]
        if grupo in grupos:
            raise ValidationError("Já existe um grupo com esse identificador no quadro.")
        lista = list(doc["grupos"])
        lista.insert(itens[0]["pos_grupo"], original)
        doc = doc | {"grupos": lista}
    else:
        raiz = next(i["tarefa"] for i in itens if i["tarefa"]["id"] == chave)
        pai = next((t for t in tarefas if t["id"] == raiz.get("pai")), None)
        grupo = pai["grupo"] if pai else raiz["grupo"] if raiz["grupo"] in grupos else doc["grupos"][0]["id"]
    opcoes = {c["id"]: set(STATUS if c["tipo"] == "status" else ORDEM_PRIORIDADES) | set(c.get("extras", ()))
              for c in (doc.get("layout") or {}).get("colunas", ()) if c["tipo"] in ("status", "prioridade")}
    for item in itens:
        t = deepcopy(item["tarefa"])
        t["grupo"] = grupo
        if not original and t["id"] == chave and not pai:
            t.pop("pai", None)
        pessoas = [p for p in t.get("pessoas", [t["pessoa"]]) if p in membros]
        t["pessoa"] = pessoas[0] if pessoas else ""
        t["pessoas"] = pessoas
        for k, valores in opcoes.items():
            if k in t.get("campos", {}) and t["campos"][k] not in valores:
                del t["campos"][k]
        tarefas.insert(item["pos"], t)
    return doc | {"tarefas": tarefas}
