"""Método do caminho crítico (CPM): passagem direta e reversa em dias úteis do calendário da equipe.

Função pura sobre as tarefas do quadro. Usa os mesmos vínculos TI/II/TT/IT e defasagens do
agendamento. O início atual de cada tarefa vale como "não começar antes de"; o prazo não é
restrição. Só folhas com cronograma entram na rede; o que fica de fora é informado.
"""
from dataclasses import dataclass, field
from datetime import date

from .cronogramas import SEG_A_SEX
from .dependencias import ordenar_dependencias, vinculo_de
from .status import cancelada


@dataclass
class No:
    id: str
    nome: str
    status: str
    duracao: int
    inicio_atual: int
    es: int = 0
    ef: int = 0
    ls: int = 0
    lf: int = 0
    folga: int = 0
    critica: bool = False
    violada: bool = False  # as datas atuais ficam antes do mínimo imposto pelos vínculos
    arestas: list = field(default_factory=list)  # (predecessora, tipo, defasagem)


@dataclass
class Resultado:
    nos: dict
    fim_do_projeto: date | None
    caminhos: list  # listas de ids em ordem de início
    avisos: list
    erro: str = ""


def minimo_inicio(no, pred, tipo, lag):
    if tipo == "TI":
        return pred.ef + 1 + lag
    if tipo == "II":
        return pred.es + lag
    if tipo == "TT":
        return pred.ef + lag - no.duracao + 1
    return pred.es + lag - no.duracao + 1  # IT


def limite_final_da_predecessora(pred, suc, tipo, lag):
    """LF máximo que `pred` pode ter para não atrasar a sucessora no seu LS/LF."""
    if tipo == "TI":
        return suc.ls - 1 - lag
    if tipo == "II":
        return suc.ls - lag + pred.duracao - 1
    if tipo == "TT":
        return suc.lf - lag
    return suc.lf - lag + pred.duracao - 1  # IT


def calcular(tarefas, calendario=SEG_A_SEX):
    avisos = []
    pais = {t.get("pai") for t in tarefas if t.get("pai")}
    folhas = [t for t in tarefas if t["id"] not in pais and not cancelada(t)]
    nos = {}
    for t in folhas:
        if not (t.get("inicio") and t.get("fim")):
            avisos.append(f"“{t['nome']}” não tem cronograma e ficou fora do cálculo.")
            continue
        fim = calendario.indice(date.fromisoformat(t["fim"]))
        if t.get("marco"):  # duração zero no fim do dia: começa na abertura do dia útil seguinte
            nos[t["id"]] = No(t["id"], t["nome"], t["status"], 0, fim + 1)
            continue
        inicio = calendario.indice(calendario.dia_util(date.fromisoformat(t["inicio"])))
        nos[t["id"]] = No(t["id"], t["nome"], t["status"], max(fim - inicio + 1, 1), inicio)
    try:
        ordem = [i for i in ordenar_dependencias(tarefas) if i in nos]
    except Exception as erro:  # ciclo ou vínculo inválido: nunca resolver em silêncio
        mensagem = " ".join(erro.messages) if hasattr(erro, "messages") else str(erro)
        return Resultado({}, None, [], avisos, mensagem)

    por_id = {t["id"]: t for t in folhas}
    sucessoras = {i: [] for i in nos}
    for chave in ordem:
        tarefa = por_id[chave]
        for origem in tarefa.get("predecessoras", ()):
            if origem in nos:
                tipo, lag = vinculo_de(tarefa, origem)
                nos[chave].arestas.append((origem, tipo, lag))
                sucessoras[origem].append((chave, tipo, lag))
            else:
                nome = next((t["nome"] for t in tarefas if t["id"] == origem), origem)
                avisos.append(f"O vínculo de “{tarefa['nome']}” com “{nome}” foi ignorado (sem cronograma, cancelada ou com subitens).")

    for chave in ordem:  # passagem direta
        no = nos[chave]
        minimo = max((minimo_inicio(no, nos[o], tipo, lag) for o, tipo, lag in no.arestas), default=no.inicio_atual)
        no.violada = no.inicio_atual < minimo
        no.es = max(no.inicio_atual, minimo)
        no.ef = no.es + no.duracao - 1
    if not nos:
        return Resultado({}, None, [], avisos)
    fim = max(no.ef for no in nos.values())
    for chave in reversed(ordem):  # passagem reversa
        no = nos[chave]
        no.lf = min([fim] + [limite_final_da_predecessora(no, nos[s], tipo, lag) for s, tipo, lag in sucessoras[chave]])
        no.ls = no.lf - no.duracao + 1
        no.folga = no.lf - no.ef
        no.critica = no.folga == 0 and no.status != "feito"

    # caminhos críticos: componentes de tarefas críticas ligadas por vínculos "apertados"
    criticas = [c for c in ordem if nos[c].critica]
    vizinhos = {c: set() for c in criticas}
    for chave in criticas:
        no = nos[chave]
        for origem, tipo, lag in no.arestas:
            if origem in vizinhos and minimo_inicio(no, nos[origem], tipo, lag) == no.es:
                vizinhos[chave].add(origem)
                vizinhos[origem].add(chave)
    vistos, caminhos = set(), []
    for chave in sorted(criticas, key=lambda c: (nos[c].es, nos[c].ef, c)):
        if chave in vistos:
            continue
        grupo, pilha = [], [chave]
        while pilha:
            atual = pilha.pop()
            if atual not in vistos:
                vistos.add(atual)
                grupo.append(atual)
                pilha.extend(vizinhos[atual] - vistos)
        caminhos.append(sorted(grupo, key=lambda c: (nos[c].es, nos[c].ef, c)))
    return Resultado(nos, calendario.data_do_indice(fim), caminhos, avisos)
