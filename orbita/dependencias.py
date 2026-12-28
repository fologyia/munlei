from datetime import date, timedelta
from graphlib import CycleError, TopologicalSorter

from django.core.exceptions import ValidationError

from .avanco import consolidar_datas
from .cronogramas import SEG_A_SEX
from .status import cancelada

CAMPOS_DATA = ("inicio", "fim", "prazo")


def ordenar_dependencias(tarefas):
    grafo = {tarefa["id"]: tarefa.get("predecessoras", ()) for tarefa in tarefas}
    if any(identificador not in grafo for lista in grafo.values() for identificador in lista):
        raise ValidationError("As tarefas predecessoras precisam pertencer ao mesmo quadro.")
    try:
        return tuple(TopologicalSorter(grafo).static_order())
    except CycleError:
        raise ValidationError("Esse vínculo cria um ciclo. Uma tarefa não pode depender direta ou indiretamente dela mesma.") from None


def inicio_apos(fim, calendario=SEG_A_SEX):
    return calendario.dia_util(date.fromisoformat(fim) + timedelta(days=1))


TIPOS_VINCULO = {
    "TI": "Término → início (TI)", "II": "Início → início (II)",
    "TT": "Término → término (TT)", "IT": "Início → término (IT)",
}
MAX_DEFASAGEM = 366


def vinculo_de(tarefa, chave):
    """(tipo, defasagem em dias úteis) do vínculo com a predecessora; padrão TI sem defasagem."""
    dados = tarefa.get("tipos_vinculo", {}).get(chave, {})
    return dados.get("tipo", "TI"), dados.get("defasagem", 0)


def restricao(predecessora, tipo, defasagem, calendario=SEG_A_SEX):
    """Limite mínimo imposto à sucessora: ("inicio"|"fim", data). TI/II limitam o início; TT/IT, o término."""
    inicio, fim = date.fromisoformat(predecessora["inicio"]), date.fromisoformat(predecessora["fim"])
    if predecessora.get("marco"):  # o marco acontece no fim do dia dele
        inicio = inicio_apos(predecessora["fim"], calendario)
    if tipo == "TI":
        return "inicio", calendario.somar(inicio_apos(predecessora["fim"], calendario), defasagem)
    if tipo == "II":
        return "inicio", calendario.somar(inicio, defasagem)
    if tipo == "TT":
        return "fim", calendario.somar(fim, defasagem)
    return "fim", calendario.somar(inicio, defasagem)  # IT


def limite(predecessora, tarefa, tipo, defasagem, calendario=SEG_A_SEX):
    """Como `restricao`, mas um marco sucessor cabe no fim do dia útil anterior ao início que uma tarefa teria."""
    campo, minimo = restricao(predecessora, tipo, defasagem, calendario)
    if campo == "inicio" and tarefa.get("marco"):
        return "fim", calendario.somar(minimo, -1)
    return campo, minimo


def violada(predecessora, tarefa, tipo="TI", defasagem=0, calendario=SEG_A_SEX):
    if cancelada(predecessora) or cancelada(tarefa):
        return False
    if not (predecessora.get("inicio") and predecessora.get("fim") and tarefa.get("inicio") and tarefa.get("fim")):
        return False
    campo, minimo = limite(predecessora, tarefa, tipo, defasagem, calendario)
    return date.fromisoformat(tarefa[campo]) < minimo


def ajustar_dependencias(tarefas, calendario=SEG_A_SEX, somente=None):
    """Ajusta só sucessoras abertas com cronograma, para a frente, e mantém a duração já planejada.

    `somente` limita quem pode mudar; sem ele, vale o quadro todo.
    """
    por_id = {tarefa["id"]: tarefa for tarefa in tarefas}
    pais = {tarefa["pai"] for tarefa in tarefas if tarefa.get("pai")}
    pendencias = []
    for identificador in ordenar_dependencias(tarefas):
        if somente is not None and identificador not in somente:
            continue
        tarefa = por_id[identificador]
        chaves = [chave for chave in tarefa.get("predecessoras", ()) if not cancelada(por_id[chave])]
        if not chaves or cancelada(tarefa):
            continue
        predecessoras = [(por_id[chave], *vinculo_de(tarefa, chave)) for chave in chaves]
        if not tarefa["inicio"]:
            pendencias.append((tarefa["nome"], "Falta o cronograma desta tarefa."))
        if sem_datas := [f'“{ant["nome"]}”' for ant, _, _ in predecessoras if not (ant["inicio"] and ant["fim"])]:
            pendencias.append((tarefa["nome"], f"Falta o cronograma de {', '.join(sem_datas)}."))
        if not tarefa["inicio"]:
            continue
        validas = [(ant, tipo, lag) for ant, tipo, lag in predecessoras if ant["inicio"] and ant["fim"]]
        if not any(violada(ant, tarefa, tipo, lag, calendario) for ant, tipo, lag in validas):
            continue
        if tarefa["status"] == "feito":
            pendencias.append((tarefa["nome"], "Tarefa concluída com conflito de datas."))
            continue
        if identificador in pais:
            pendencias.append((tarefa["nome"], "As datas vêm dos subitens. Ajuste os subitens para resolver o conflito."))
            continue

        duracao = calendario.dias_uteis(tarefa["inicio"], tarefa["fim"]) or 1
        inicios = []
        for ant, tipo, lag in validas:
            campo, minimo = limite(ant, tarefa, tipo, lag, calendario)
            inicios.append(minimo if campo == "inicio" else calendario.somar(minimo, -(duracao - 1)))
        novo_inicio = calendario.dia_util(max(inicios))
        if tarefa.get("dias") or any(tipo != "TI" or lag for _, tipo, lag in validas):
            novo_fim = calendario.ultimo_dia_util(novo_inicio, duracao)
        else:
            novo_fim = novo_inicio + (date.fromisoformat(tarefa["fim"]) - date.fromisoformat(tarefa["inicio"]))
        if tarefa["prazo"] == tarefa["fim"]:
            tarefa["prazo"] = novo_fim.isoformat()
        tarefa.update(inicio=novo_inicio.isoformat(), fim=novo_fim.isoformat())
    tarefas[:] = consolidar_datas(tarefas)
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
