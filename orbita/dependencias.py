from datetime import date, timedelta
from graphlib import CycleError, TopologicalSorter

from django.core.exceptions import ValidationError

from .cronogramas import dia_util, dias_uteis, ultimo_dia_util

CAMPOS_DATA = ("inicio", "fim", "prazo")


def ordenar_dependencias(tarefas):
    grafo = {tarefa["id"]: tarefa.get("predecessoras", ()) for tarefa in tarefas}
    if any(identificador not in grafo for lista in grafo.values() for identificador in lista):
        raise ValidationError("As tarefas predecessoras precisam pertencer ao mesmo quadro.")
    try:
        return tuple(TopologicalSorter(grafo).static_order())
    except CycleError:
        raise ValidationError("Esse vínculo cria um ciclo. Uma tarefa não pode depender direta ou indiretamente dela mesma.") from None


def inicio_apos(fim):
    return dia_util(date.fromisoformat(fim) + timedelta(days=1))


TIPOS_VINCULO = {
    "TI": "Término → início (TI)", "II": "Início → início (II)",
    "TT": "Término → término (TT)", "IT": "Início → término (IT)",
}
MAX_DEFASAGEM = 366


def vinculo_de(tarefa, chave):
    """(tipo, defasagem em dias úteis) do vínculo com a predecessora; padrão TI sem defasagem."""
    dados = tarefa.get("tipos_vinculo", {}).get(chave, {})
    return dados.get("tipo", "TI"), dados.get("defasagem", 0)


def somar_dias_uteis(data, quantidade):
    """Soma (ou subtrai) dias úteis seg-sex; uma data em fim de semana primeiro vai ao dia útil mais próximo no sentido do deslocamento."""
    passo = 1 if quantidade >= 0 else -1
    while data.weekday() >= 5:
        data += timedelta(days=passo)
    for _ in range(abs(quantidade)):
        data += timedelta(days=passo)
        while data.weekday() >= 5:
            data += timedelta(days=passo)
    return data


def restricao(predecessora, tipo, defasagem):
    """Limite mínimo imposto à sucessora: ("inicio"|"fim", data). TI/II limitam o início; TT/IT, o término."""
    inicio, fim = date.fromisoformat(predecessora["inicio"]), date.fromisoformat(predecessora["fim"])
    if tipo == "TI":
        return "inicio", somar_dias_uteis(inicio_apos(predecessora["fim"]), defasagem)
    if tipo == "II":
        return "inicio", somar_dias_uteis(inicio, defasagem)
    if tipo == "TT":
        return "fim", somar_dias_uteis(fim, defasagem)
    return "fim", somar_dias_uteis(inicio, defasagem)  # IT


def violada(predecessora, tarefa, tipo="TI", defasagem=0):
    if not (predecessora.get("inicio") and predecessora.get("fim") and tarefa.get("inicio") and tarefa.get("fim")):
        return False
    campo, minimo = restricao(predecessora, tipo, defasagem)
    return date.fromisoformat(tarefa[campo]) < minimo


def conflito_de_datas(fim_predecessora, inicio):
    return bool(fim_predecessora and inicio and (
        fim_predecessora >= inicio or inicio_apos(fim_predecessora).isoformat() > inicio
    ))


def ajustar_dependencias(tarefas):
    """Ajusta só sucessoras abertas com cronograma, para a frente, e mantém a duração já planejada."""
    por_id = {tarefa["id"]: tarefa for tarefa in tarefas}
    pendencias = []
    for identificador in ordenar_dependencias(tarefas):
        tarefa = por_id[identificador]
        chaves = tarefa.get("predecessoras", ())
        if not chaves:
            continue
        predecessoras = [(por_id[chave], *vinculo_de(tarefa, chave)) for chave in chaves]
        if not tarefa["inicio"] or any(not (ant["inicio"] and ant["fim"]) for ant, _, _ in predecessoras):
            pendencias.append((tarefa["nome"], "Há uma tarefa vinculada sem cronograma."))
        if not tarefa["inicio"]:
            continue
        validas = [(ant, tipo, lag) for ant, tipo, lag in predecessoras if ant["inicio"] and ant["fim"]]
        if not any(violada(ant, tarefa, tipo, lag) for ant, tipo, lag in validas):
            continue
        if tarefa["status"] == "feito":
            pendencias.append((tarefa["nome"], "Tarefa concluída com conflito de datas."))
            continue

        duracao = dias_uteis(tarefa["inicio"], tarefa["fim"]) or 1
        inicios = []
        for ant, tipo, lag in validas:
            campo, minimo = restricao(ant, tipo, lag)
            inicios.append(minimo if campo == "inicio" else somar_dias_uteis(minimo, -(duracao - 1)))
        novo_inicio = dia_util(max(inicios))
        if tarefa.get("dias") or any(tipo != "TI" or lag for _, tipo, lag in validas):
            novo_fim = ultimo_dia_util(novo_inicio, duracao)
        else:
            novo_fim = novo_inicio + (date.fromisoformat(tarefa["fim"]) - date.fromisoformat(tarefa["inicio"]))
        if tarefa["prazo"] == tarefa["fim"]:
            tarefa["prazo"] = novo_fim.isoformat()
        tarefa.update(inicio=novo_inicio.isoformat(), fim=novo_fim.isoformat())
    return pendencias


def datas_alteradas(antes, depois):
    atuais = {tarefa["id"]: tarefa for tarefa in antes}
    linhas = []
    for tarefa in depois:
        anterior = atuais[tarefa["id"]]
        if any(anterior[campo] != tarefa[campo] for campo in CAMPOS_DATA):
            linhas.append({
                "nome": tarefa["nome"],
                "antes": {campo: date.fromisoformat(anterior[campo]) if anterior[campo] else None for campo in CAMPOS_DATA},
                "depois": {campo: date.fromisoformat(tarefa[campo]) if tarefa[campo] else None for campo in CAMPOS_DATA},
            })
    return linhas
