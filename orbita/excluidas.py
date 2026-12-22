"""Memória curta das tarefas excluídas de um quadro.

Desfazer uma exclusão recria a tarefa com o mesmo id. O que só o servidor guarda (vínculos e autores
das atualizações) volta daqui, e não do que o navegador envia; os avisos já dados não se repetem.
"""
from datetime import timedelta

from django.utils import timezone
from django.utils.dateparse import parse_datetime

VALIDADE = timedelta(days=1)
MAXIMO = 1000


def guardar(quadro, documento):
    """Lista nova: entram as tarefas que saem nesta gravação; saem as que voltaram ou venceram."""
    vivas, agora = {t["id"] for t in documento["tarefas"]}, timezone.now()
    lista = [i for i in quadro.excluidas
             if i["tarefa"]["id"] not in vivas and parse_datetime(i["em"]) > agora - VALIDADE]
    saem = {t["id"]: {"em": agora.isoformat(), "tarefa": t, "sucessoras": {}}
            for t in quadro.documento["tarefas"] if t["id"] not in vivas}
    for t in quadro.documento["tarefas"] if saem else ():
        for chave in t.get("predecessoras", ()) if t["id"] in vivas else ():
            if chave in saem:
                saem[chave]["sucessoras"][t["id"]] = t.get("tipos_vinculo", {}).get(chave, {})
    return (lista + list(saem.values()))[-MAXIMO:]


def que_voltam(quadro, documento):
    """{id: tarefa como estava} das excluídas há pouco que reaparecem no documento."""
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
