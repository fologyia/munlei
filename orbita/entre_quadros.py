"""Levar tarefas de um quadro para outro: colunas de mesmo nome, status, vínculos e ordem.

Só funções sobre documentos, sem banco. Usadas por orbita.transferir (a pessoa move ou copia) e por orbita.regras (uma
automação age em outro quadro).
"""
from copy import deepcopy
from uuid import uuid4

from .planilhas import normalizar
from .status import ORDEM_ETIQUETAS, ORDEM_PRIORIDADES, STATUS, coluna_status, etiqueta, operacional, rotulos

COLUNAS_PADRAO = (("pessoa", "Responsável"), ("crono", "Cronograma"), ("status", "Status"), ("prazo", "Prazo"), ("arquivos", "Arquivos"))
CONVERSA_FICA = ("conversa", "referencias", "ref_externa", "recorrencia", "proxima", "ordem_planejada", "inscritos")


def colunas_de(documento):
    return (documento.get("layout") or {}).get("colunas", [])


def achar_par(coluna, destino):
    """A coluna do destino com o mesmo nome e tipo; na falta do id igual, vale a primeira."""
    nome = normalizar(coluna["nome"])
    pares = [c for c in destino if c["tipo"] == coluna["tipo"] and normalizar(c["nome"]) == nome and c.get("quadro") == coluna.get("quadro")]
    return next((c for c in pares if c["id"] == coluna["id"]), pares[0] if pares else None)


def opcoes_por_chave(coluna):
    ids = [*(ORDEM_ETIQUETAS if coluna["tipo"] == "status" else ORDEM_PRIORIDADES), *coluna.get("extras", ())]
    padrao = STATUS if coluna["tipo"] == "status" else {k: k for k in ORDEM_PRIORIDADES}
    return padrao | dict(zip(ids, coluna.get("opcoes") or ()))


def traduzir(valor, origem, destino):
    """O valor na coluna de destino, ou "" quando a etiqueta não existe lá."""
    if origem["tipo"] in ("status", "prioridade"):
        rotulo = normalizar(opcoes_por_chave(origem).get(valor, valor))
        nomes = opcoes_por_chave(destino)
        if normalizar(nomes.get(valor, "")) == rotulo:
            return valor
        return next((chave for chave, nome in nomes.items() if normalizar(nome) == rotulo), "")
    if origem["tipo"] == "lista":
        if valor not in destino.get("opcoes", ()) and len(destino.get("opcoes", ())) < 80:
            destino.setdefault("opcoes", []).append(valor)
            if "cores" in destino and len(destino["cores"]) == len(destino["opcoes"]) - 1:
                destino["cores"].append("#66707f")
    return valor


def status_no_destino(tarefa, origem, destino):
    """(categoria, etiqueta) pelo nome da etiqueta; sem uma igual, pela categoria."""
    nome, coluna = normalizar(rotulos(origem).get(etiqueta(tarefa), "")), coluna_status(destino)
    chave = next((k for k, rotulo in rotulos(destino).items() if normalizar(rotulo) == nome), tarefa["status"])
    status = operacional(coluna, chave)
    if tarefa["status"] == "feito" and status != "feito":  # aqui "Feito" pode não concluir
        chave = coluna.get("concluidos", ["feito"])[0]
        status = operacional(coluna, chave)
    return status, "" if chave == status else chave


def planejar(origem, destino, tarefas, grupo, copiar, criar_colunas, ocupados=()):
    """(novo documento do destino, {id antigo: id novo}, colunas sem par). Não grava nada."""
    doc = deepcopy(destino)
    colunas = colunas_de(doc)
    usadas = {chave for t in tarefas for chave in t.get("campos", {})} - {"status"}
    pares, sem_par = {}, []
    for coluna in colunas_de(origem):
        if coluna["id"] not in usadas:
            continue
        par = achar_par(coluna, colunas)
        if not par and criar_colunas:
            if not colunas:
                doc["layout"] = {"colunas": [{"id": i, "tipo": i, "nome": n} for i, n in COLUNAS_PADRAO],
                                 "abas": [{"id": "tabela", "tipo": "tabela", "nome": "Quadro principal"},
                                          {"id": "kanban", "tipo": "kanban", "nome": "Kanban"}]}
                colunas = doc["layout"]["colunas"]
            par = deepcopy(coluna) | {"id": f"c{uuid4().hex[:12]}"}
            par.pop("chave", None)
            colunas.append(par)
        if par:
            pares[coluna["id"]] = coluna, par
        else:
            sem_par.append({"id": coluna["id"], "nome": coluna["nome"],
                            "tarefas": sum(coluna["id"] in t.get("campos", {}) for t in tarefas)})
    ocupados = {t["id"] for t in destino["tarefas"]} | set(ocupados)
    ids = {t["id"]: str(uuid4()) if copiar or t["id"] in ocupados else t["id"] for t in tarefas}
    novas = []
    for tarefa in tarefas:
        nova = deepcopy(tarefa) | {"id": ids[tarefa["id"]], "grupo": grupo}
        if copiar:
            for campo in CONVERSA_FICA:
                nova.pop(campo, None)
        if nova.get("proxima") not in ids:
            nova.pop("proxima", None)
        else:
            nova["proxima"] = ids[nova["proxima"]]
        if nova.get("pai") in ids:
            nova["pai"] = ids[nova["pai"]]
        else:
            nova.pop("pai", None)
        anteriores = [ids[p] for p in nova.pop("predecessoras", ()) if p in ids]
        tipos = {ids[p]: d for p, d in nova.pop("tipos_vinculo", {}).items() if p in ids}
        if anteriores:
            nova["predecessoras"] = anteriores
        if tipos:
            nova["tipos_vinculo"] = tipos
        campos = {}
        for chave, valor in nova.pop("campos", {}).items():
            if chave in pares and (traduzido := traduzir(valor, *pares[chave])):
                campos[pares[chave][1]["id"]] = traduzido
        nova["status"], rotulo = status_no_destino(tarefa, origem, doc)
        if rotulo:
            campos["status"] = rotulo
        if campos:
            nova["campos"] = campos
        novas.append(nova)
    doc["tarefas"] = [*doc["tarefas"], *novas]
    return doc, ids, sem_par


LIGACOES = ("predecessoras", "tipos_vinculo", "proxima")


def retirar(tarefas, fora):
    """(as tarefas que ficam, sem vínculos com as que saem; {id: como eram as ligações de quem perdeu alguma})."""
    ficam, soltas = [], {}
    for t in tarefas:
        if t["id"] in fora:
            continue
        if fora & set(t.get("predecessoras", ())) or t.get("proxima") in fora:
            soltas[t["id"]] = {k: deepcopy(t[k]) for k in LIGACOES if k in t}
            t = {k: v for k, v in t.items() if k not in LIGACOES} | {
                "predecessoras": [p for p in t.get("predecessoras", ()) if p not in fora],
                "tipos_vinculo": {p: d for p, d in t.get("tipos_vinculo", {}).items() if p not in fora},
                "proxima": "" if t.get("proxima") in fora else t.get("proxima", ""),
            }
            t = {k: v for k, v in t.items() if v or k not in LIGACOES}
        ficam.append(t)
    return ficam, soltas


def recolocar(tarefas, voltam, ordem, soltas):
    """O inverso de `retirar`: cada tarefa volta para depois da vizinha que tinha em `ordem`, com as ligações que ainda existem."""
    lista, lugar = list(tarefas), {chave: i for i, chave in enumerate(ordem)}
    for tarefa in sorted(voltam, key=lambda t: lugar[t["id"]]):
        antes = next((i for i in range(len(lista) - 1, -1, -1) if lugar.get(lista[i]["id"], len(ordem)) < lugar[tarefa["id"]]), -1)
        lista.insert(antes + 1, deepcopy(tarefa))
    ids, voltaram = {t["id"] for t in lista}, {t["id"] for t in voltam}
    for i, t in enumerate(lista):
        eram = {k: t[k] for k in LIGACOES if k in t} if t["id"] in voltaram else soltas.get(t["id"])
        if eram is None:
            continue
        perdidas = [p for p in eram.get("predecessoras", ()) if p in ids and (t["id"] in voltaram or p in voltaram)]
        atuais = [] if t["id"] in voltaram else t.get("predecessoras", [])
        tipos = {} if t["id"] in voltaram else t.get("tipos_vinculo", {})
        ligadas = {
            "predecessoras": sorted({*atuais, *perdidas}),
            "tipos_vinculo": {p: d for p, d in eram.get("tipos_vinculo", {}).items() if p in perdidas} | tipos,
            "proxima": t.get("proxima") or eram.get("proxima", ""),
        }
        if ligadas["proxima"] not in ids:
            ligadas["proxima"] = ""
        lista[i] = {k: v for k, v in t.items() if k not in LIGACOES} | {k: v for k, v in ligadas.items() if v}
        if lista[i].get("pai") and lista[i]["pai"] not in ids:
            del lista[i]["pai"]
    return lista
