"""Colunas que só algumas pessoas alteram.

A coluna guarda em "editores" os ids de quem pode mudar os valores dela, além de quem planeja o quadro. Sem a chave, vale o
acesso ao quadro. É só edição: quem vê o quadro continua vendo a coluna, e as automações continuam podendo preenchê-la.
"""
from django.core.exceptions import ValidationError

from .status import etiqueta

# calculadas, ou alteradas por telas próprias com regras próprias: não há o que restringir aqui
SEM_RESTRICAO = {"arquivos", "realizado", "depende", "peso", "hh", "folga", "eap", "farol", "pendencias", "previsto", "desvio", "reprogramacao", "formula", "info", "botao",
                 "reflexo", "sequencia", "progresso", "espelho", "criacao", "atualizacao", "votacao"}
APARENCIA = {"nome", "descricao", "largura", "oculta", "cor"}


def restringivel(coluna):
    return coluna["tipo"] not in SEM_RESTRICAO and coluna["id"] != "pessoa"  # os responsáveis já são só de quem planeja


def restritas(documento):
    return {c["id"]: c for c in (documento.get("layout") or {}).get("colunas", ()) if "editores" in c}


def _valor(tarefa, coluna, outra):
    chave = coluna["id"]
    if chave == "status":
        return etiqueta(tarefa)
    if chave == "crono":
        return tarefa.get("inicio"), tarefa.get("fim")
    if chave == "prazo":
        return tarefa.get("prazo")
    if coluna["tipo"] in ("avanco", "conclusao"):
        # a data de conclusão sai sozinha ao reabrir a tarefa: aí quem mudou foi o status
        if coluna["tipo"] == "conclusao" and tarefa["status"] != outra["status"]:
            return None
        return tarefa.get(coluna["tipo"])
    return tarefa.get("campos", {}).get(chave, "")


def conferir_colunas(anterior, documento, pessoa):
    """Barra o que quem não planeja mudou em coluna restrita, ou na própria restrição."""
    antes, depois = restritas(anterior), restritas(documento)
    if not antes and not depois:
        return
    for chave in antes.keys() | depois.keys():
        velha, nova = antes.get(chave), depois.get(chave)
        if not velha or not nova or velha["editores"] != nova["editores"]:
            raise ValidationError("Só quem planeja o quadro escolhe quem edita uma coluna, ou exclui uma coluna restrita.", code="coluna_restrita")
    travadas = [c for c in antes.values() if str(pessoa) not in c["editores"]]
    for coluna in travadas:
        sem_aparencia = [{k: v for k, v in c.items() if k not in APARENCIA} for c in (coluna, depois[coluna["id"]])]
        if sem_aparencia[0] != sem_aparencia[1]:
            raise ValidationError(f"Você não pode mudar as opções da coluna “{coluna['nome']}”.", code="coluna_restrita")
    antigas = {t["id"]: t for t in anterior["tarefas"]}
    for tarefa in documento["tarefas"]:
        antiga = antigas.get(tarefa["id"])
        if antiga is None or antiga == tarefa:
            continue
        for coluna in travadas:
            if _valor(antiga, coluna, tarefa) != _valor(tarefa, coluna, antiga):
                raise ValidationError(f"A coluna “{coluna['nome']}” só pode ser alterada por pessoas escolhidas pelo planejamento.", code="coluna_restrita")
