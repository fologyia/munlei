"""Tarefas que se repetem: ao concluir uma, a próxima nasce com as datas adiante.

A regra {"cada": 1, "unidade": "mes", "ate": "2027-12-31"} acompanha sempre a ocorrência aberta. A concluída guarda em
"proxima" qual foi criada: reabrir a tarefa desfaz a próxima, se ninguém mexeu nela.
"""
from calendar import monthrange
from copy import deepcopy
from datetime import date, timedelta
from uuid import uuid4

from django.core.exceptions import ValidationError

from .avanco import descendentes
from .status import operacional, padroes_tarefa, coluna_status
from .validacao import data_opcional

UNIDADES = ("dia", "util", "semana", "mes", "ano")
MAX_CADA = 99
# o que recomeça do zero em cada ocorrência
NAO_REPETE = ("conversa", "referencias", "avanco", "conclusao", "proxima", "ref_externa", "ordem_planejada", "predecessoras", "tipos_vinculo", "recorrencia")
COLUNAS_ZERADAS = {"status", "check", "cronometro", "votacao", "avaliacao"}


def validar_recorrencia(regra):
    """A regra conferida, ou None quando a tarefa não se repete."""
    if regra in (None, ""):
        return None
    if not isinstance(regra, dict) or type(regra.get("cada")) is not int or not 1 <= regra["cada"] <= MAX_CADA or regra.get("unidade") not in UNIDADES:
        raise ValidationError("A repetição da tarefa é inválida.")
    limpa = {"cada": regra["cada"], "unidade": regra["unidade"]}
    if ate := data_opcional(regra.get("ate") or ""):
        limpa["ate"] = ate
    if limpa["unidade"] in ("mes", "ano") and type(regra.get("dia")) is int and 1 <= regra["dia"] <= 31:
        limpa["dia"] = regra["dia"]  # 31 de janeiro, 28 de fevereiro, 31 de março
    return limpa


def descrever(regra):
    if not regra:
        return None
    nomes = {"dia": ("dia", "dias"), "util": ("dia útil", "dias úteis"), "semana": ("semana", "semanas"), "mes": ("mês", "meses"), "ano": ("ano", "anos")}
    um, varios = nomes[regra["unidade"]]
    ate = f", até {date.fromisoformat(regra['ate']):%d/%m/%Y}" if regra.get("ate") else ""
    return (f"A cada {um}" if regra["cada"] == 1 else f"A cada {regra['cada']} {varios}") + ate


def seguinte(data, regra, calendario=None):
    cada, unidade = regra["cada"], regra["unidade"]
    if unidade == "util":
        return calendario.somar(data, cada)
    if unidade in ("dia", "semana"):
        return data + timedelta(days=cada * (7 if unidade == "semana" else 1))
    meses = data.year * 12 + data.month - 1 + cada * (12 if unidade == "ano" else 1)
    ano, mes = meses // 12, meses % 12 + 1
    return date(ano, mes, min(regra.get("dia", data.day), monthrange(ano, mes)[1]))


def proxima_data(data, regra, hoje, calendario=None):
    """A ocorrência seguinte que ainda não passou; None depois do limite da regra."""
    if regra["unidade"] in ("mes", "ano"):
        regra = {"dia": data.day} | regra
    limite = date.fromisoformat(regra["ate"]) if regra.get("ate") else date.max
    try:
        proxima = seguinte(data, regra, calendario)
        while proxima < hoje:
            proxima = seguinte(proxima, regra, calendario)
    except (OverflowError, ValueError):
        return None
    return proxima if proxima <= limite else None


def referencia_de(tarefa, hoje):
    return date.fromisoformat(tarefa.get("prazo") or tarefa.get("fim") or hoje.isoformat())


def copia(tarefa, dias, layout, padroes, status):
    nova = {k: deepcopy(v) for k, v in tarefa.items() if k not in NAO_REPETE} | {"id": str(uuid4()), "status": status}
    for campo in ("inicio", "fim", "prazo"):
        if nova.get(campo):
            nova[campo] = (date.fromisoformat(nova[campo]) + timedelta(days=dias)).isoformat()
    zeradas = {c["id"] for c in layout.get("colunas", ()) if c["tipo"] in COLUNAS_ZERADAS}
    campos = padroes | {k: v for k, v in nova.pop("campos", {}).items() if k not in zeradas}
    return nova | ({"campos": campos} if campos else {})


def intocada(quadro, tarefa, tarefas):
    """A próxima ocorrência ainda está como nasceu: sem trabalho, conversa ou arquivos."""
    ramo = [tarefa, *descendentes(tarefas, tarefa["id"])]
    ids = [t["id"] for t in ramo]
    return (all(t["status"] == "nao" and not any(t.get(c) for c in ("conversa", "referencias", "avanco")) for t in ramo)
            and not quadro.arquivos.filter(tarefa_id__in=ids).exists() and not quadro.apontamentos.filter(tarefa_id__in=ids).exists())


def repetir(quadro, anterior, documento, hoje):
    """As tarefas do documento, com a próxima ocorrência de cada uma que acabou de ser concluída."""
    tarefas = documento["tarefas"]
    antes = {t["id"]: t for t in anterior["tarefas"]}
    concluidas = {t["id"] for t in tarefas if t["status"] == "feito" and t.get("recorrencia") and not t.get("proxima")
                  and t["id"] in antes and antes[t["id"]]["status"] != "feito"}
    # um subitem que se repete, concluído junto com a principal, já volta na cópia dela
    concluidas -= {s["id"] for chave in concluidas for s in descendentes(tarefas, chave)}
    reabertas = {t["id"]: t["proxima"] for t in tarefas if t["status"] != "feito" and t.get("proxima")}
    if not concluidas and not reabertas:
        return tarefas

    por_id, sair, regras = {t["id"]: t for t in tarefas}, set(), {}
    for chave, proxima in reabertas.items():
        nova = por_id.get(proxima)
        if nova and nova.get("recorrencia") and intocada(quadro, nova, tarefas):
            regras[chave] = nova["recorrencia"]
            sair |= {proxima} | {t["id"] for t in descendentes(tarefas, proxima)}

    layout, calendario = documento.get("layout") or {}, None
    padroes = padroes_tarefa(layout)
    inicial = padroes.pop("status", "nao")
    status = operacional(coluna_status(documento), inicial)
    if status == "feito":  # um padrão que já conclui faria a repetição não ter fim
        inicial = status = "nao"
    if inicial != status:
        padroes["status"] = inicial
    resultado, nascem = [], []
    for t in tarefas:
        if t["id"] in sair:
            continue
        if t["id"] in reabertas:
            t = {k: v for k, v in t.items() if k != "proxima"} | ({"recorrencia": regras[t["id"]]} if t["id"] in regras else {})
        elif t["id"] in concluidas:
            regra, base = t["recorrencia"], referencia_de(t, hoje)
            if regra["unidade"] == "util" and calendario is None:
                from .feriados import calendario_da_equipe  # evita import circular
                calendario = calendario_da_equipe(quadro.equipe)
            t = {k: v for k, v in t.items() if k != "recorrencia"}
            if data := proxima_data(base, regra, hoje, calendario):
                dias = (data - base).days
                nova = copia(t, dias, layout, padroes, status)
                if not t.get("prazo") and not t.get("fim"):
                    nova["prazo"] = data.isoformat()
                if regra["unidade"] in ("mes", "ano"):
                    regra = {"dia": base.day} | regra
                nova["recorrencia"] = regra
                t["proxima"] = nova["id"]
                trocas, ramo = {t["id"]: nova["id"]}, [nova]
                for sub in descendentes(tarefas, t["id"]):
                    if sub["pai"] in trocas and sub["status"] != "cancelado":
                        outro = copia(sub, dias, layout, padroes, status) | {"pai": trocas[sub["pai"]]}
                        trocas[sub["id"]] = outro["id"]
                        ramo.append(outro)
                nascem.append((t["id"], ramo))
        resultado.append(t)
    for chave, ramo in nascem:  # logo depois da concluída e dos subitens dela
        ids = {chave} | {s["id"] for s in descendentes(resultado, chave)}
        posicao = max(i for i, t in enumerate(resultado) if t["id"] in ids) + 1
        resultado[posicao:posicao] = ramo
    return resultado
