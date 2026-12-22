"""Farol de prazo de uma tarefa, sempre pela data de hoje (função pura).

`prazo` é a data original combinada (PO) e `fim`, a previsão atual (CRO). O status escolhido
pela pessoa não muda o farol: uma tarefa "em andamento" com a data vencida aparece vencida.
"""
from datetime import date

from .status import cancelada

AVISO_DIAS = 7


def farol(tarefa, hoje):
    """[código, dias corridos]: dias de atraso, de desvio ou que faltam, conforme o código."""
    prazo, fim = (date.fromisoformat(tarefa[k]) if tarefa.get(k) else None for k in ("prazo", "fim"))
    if cancelada(tarefa):
        return ["cancelada", None]
    if tarefa["status"] == "feito":
        conclusao = tarefa.get("conclusao")
        if not conclusao or not prazo:
            return ["entregue", None]  # sem as duas datas não dá para dizer se foi no prazo
        dias = (date.fromisoformat(conclusao) - prazo).days
        return ["entregue_atraso", dias] if dias > 0 else ["entregue_prazo", -dias]
    previsto = fim or prazo
    if not previsto:
        return ["sem_data", None]
    if previsto < hoje:
        return ["vencida", (hoje - previsto).days]
    if prazo and previsto > prazo:
        return ["depois_prazo", (previsto - prazo).days]
    faltam = (previsto - hoje).days
    return ["vence", faltam] if faltam <= AVISO_DIAS else ["no_prazo", faltam]
