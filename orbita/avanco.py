"""Avanço ponderado, previsto pela linha de base e desvios (funções puras, sem I/O).

Regras da especificação: o rollup considera só as folhas; desconhecido nunca vira 0
(resultado N/D); marco sem peso não altera o denominador; horas gastas não entram.
"""
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

from .cronogramas import SEG_A_SEX
from .status import cancelada

BASES = ("peso", "hh", "dias", "simples")
LIMIAR_RISCO = Decimal(-5)
LIMIAR_ATRASO = Decimal(-10)
LIMIAR_ADIANTADO = Decimal(5)


def folhas(tarefas):
    pais = {t.get("pai") for t in tarefas if t.get("pai")}
    return [t for t in tarefas if t["id"] not in pais]


def descendentes(tarefas, chave):
    """Todas as tarefas abaixo de `chave`, em qualquer nível."""
    filhos = {}
    for t in tarefas:
        filhos.setdefault(t.get("pai"), []).append(t)
    achadas, vistos, pilha = [], {chave}, [chave]
    while pilha:
        for filho in filhos.get(pilha.pop(), ()):
            if filho["id"] not in vistos:
                vistos.add(filho["id"])
                achadas.append(filho)
                pilha.append(filho["id"])
    return achadas


def pacotes(tarefas, base=None, calendario=SEG_A_SEX, preferida=None):
    """Avanço consolidado de cada tarefa com subitens, só com as folhas dela (id → Rollup).

    `base` foi escolhida por alguém e vale para todas. Sem ela, quem tem peso em todas as etapas usa o peso, mesmo que o
    resto do quadro só tenha duração; as outras seguem a `preferida` (a do quadro inteiro).
    """
    leves = {t["id"] for t in folhas(tarefas)}
    resultado = {}
    for t in tarefas:
        if t["id"] not in leves:
            suas = [f for f in descendentes(tarefas, t["id"]) if f["id"] in leves]
            ativas = [f for f in suas if not cancelada(f)]
            propria = base or ("peso" if escolher_base(ativas, None, calendario) == "peso" else preferida)
            resultado[t["id"]] = rollup(suas, {f["id"]: avanco_da_tarefa(f) for f in suas}, propria, calendario)
    return resultado


def consolidar_datas(tarefas):
    """Lista em que cada tarefa com subitens vai do primeiro início ao último término das folhas dela.

    Sem nenhuma folha com cronograma, valem as datas informadas no próprio pacote.
    """
    leves = {t["id"] for t in folhas(tarefas)}
    resultado = []
    for t in tarefas:
        if t["id"] not in leves:
            datadas = [f for f in descendentes(tarefas, t["id"]) if f["id"] in leves and f.get("inicio") and f.get("fim") and not cancelada(f)]
            if datadas:
                inicio, fim = min(f["inicio"] for f in datadas), max(f["fim"] for f in datadas)
                if (t["inicio"], t["fim"]) != (inicio, fim):
                    # o prazo é compromisso próprio: só acompanha quando era igual ao término
                    acompanha = t["fim"] and t["prazo"] == t["fim"]
                    t = t | {"inicio": inicio, "fim": fim} | ({"prazo": fim} if acompanha else {})
        resultado.append(t)
    return resultado


def avanco_da_tarefa(tarefa):
    """Percentual 0-100 informado; concluída = 100, não iniciada = 0; cancelada ou sem informação = None (N/D)."""
    if cancelada(tarefa):
        return None
    if tarefa["status"] == "feito":
        return Decimal(100)
    if "avanco" in tarefa:
        return Decimal(tarefa["avanco"])
    return Decimal(0) if tarefa["status"] == "nao" else None


def peso_da_tarefa(tarefa, base, calendario=SEG_A_SEX):
    if tarefa.get("marco"):  # duração e HH zero: só conta com peso informado
        return Decimal(str((base == "peso" and tarefa.get("peso")) or 0))
    if base == "simples":
        return Decimal(1)
    if base in ("peso", "hh"):
        valor = tarefa.get(base)
    else:
        valor = tarefa.get("dias") or calendario.dias_uteis(tarefa.get("inicio"), tarefa.get("fim"))
    return Decimal(str(valor)) if valor else None


def escolher_base(tarefas, base=None, calendario=SEG_A_SEX):
    """Base explícita, ou a primeira (peso, dias) em que todas as folhas têm valor; nunca mistura.

    HH só entra por escolha: assumir sozinho deixaria sem previsto as linhas de base salvas antes das horas.
    """
    if base:
        return base
    for candidata in ("peso", "dias"):
        pesos = [peso_da_tarefa(t, candidata, calendario) for t in tarefas]
        if any(pesos) and None not in pesos:
            return candidata
    return None


@dataclass
class Rollup:
    valor: Decimal | None
    base: str | None
    motivo: str = ""


def rollup(tarefas, valores, base=None, calendario=SEG_A_SEX):
    """Σ(peso × avanço) / Σ peso sobre as folhas não canceladas; valores: id → Decimal|None."""
    tarefas = [t for t in tarefas if not cancelada(t)]
    base = escolher_base(tarefas, base, calendario)
    if not tarefas:
        return Rollup(None, base, "Sem tarefas.")
    if base is None:
        return Rollup(None, None, "Defina o peso ou a duração de todas as tarefas, ou use a média simples.")
    soma = total = Decimal(0)
    sem_valor = 0
    for tarefa in tarefas:
        peso, valor = peso_da_tarefa(tarefa, base, calendario), valores.get(tarefa["id"])
        if peso is None:
            return Rollup(None, base, f"A tarefa “{tarefa['nome']}” não tem peso nessa base.")
        if not peso:
            continue
        if valor is None:
            sem_valor += 1
            continue
        soma += peso * valor
        total += peso
    if sem_valor:
        return Rollup(None, base, f"{sem_valor} tarefa(s) em andamento sem % informado.")
    if not total:
        return Rollup(None, base, "Os pesos somam zero.")
    return Rollup(soma / total, base)


def previsto_na_data(item, status, calendario=SEG_A_SEX):
    """Linear em dias úteis entre início e fim da linha de base; 0% antes, 100% depois."""
    inicio, fim = item.get("inicio"), item.get("fim")
    if not inicio or not fim:
        return None
    if status < date.fromisoformat(inicio):
        return Decimal(0)
    if status > date.fromisoformat(fim):
        return Decimal(100)
    total = calendario.dias_uteis(inicio, fim) or 1
    decorrido = calendario.dias_uteis(inicio, status.isoformat()) or 0
    return Decimal(100) * min(decorrido, total) / total


def periodo_combinado(tarefa, item_base=None, originais=None):
    """(início, fim, origem) contra o qual o avanço é cobrado; None sem datas.

    Vale a linha de base; sem ela, o prazo original, para uma previsão empurrada não esconder o atraso. Numa etapa que
    andou junto com a predecessora o prazo também andou: aí vale o primeiro término, guardado nas reprogramações.
    """
    if item_base and item_base.get("inicio") and item_base.get("fim"):
        return item_base["inicio"], item_base["fim"], "linha_base"
    inicio, fim, prazo = (tarefa.get(k) or "" for k in ("inicio", "fim", "prazo"))
    if not inicio:
        return None
    if prazo and prazo != fim:
        fim, origem = prazo, "prazo"
    elif tarefa.get("pai") and tarefa["id"] in (originais or {}):
        fim, origem = originais[tarefa["id"]], "original"
    else:
        origem = "prazo" if prazo else "previsao"
    return min(inicio, fim), fim, origem


def previstos(tarefas, hoje, itens_base=None, originais=None, consolidados=None, calendario=SEG_A_SEX):
    """O que cada tarefa deveria ter pronto em `hoje`: id → {valor, inicio, fim, origem}; valor None = sem como cobrar.

    Com etapas datadas, é a soma delas, com os mesmos pesos do avanço real; faltando data em alguma, vale o período da
    própria tarefa. Etapa já concluída que nunca teve data não adianta nem atrasa: conta como prevista.
    """
    base, consolidados = {i["id"]: i for i in itens_base or ()}, consolidados or {}
    leves, resultado = {t["id"] for t in folhas(tarefas)}, {}
    vazio = {"valor": None, "inicio": "", "fim": "", "origem": ""}

    def proprio(t):
        periodo = None if cancelada(t) else periodo_combinado(t, base.get(t["id"]), originais)
        if not periodo:
            return vazio
        inicio, fim, origem = periodo
        return {"valor": previsto_na_data({"inicio": inicio, "fim": fim}, hoje, calendario), "inicio": inicio, "fim": fim, "origem": origem}

    for t in tarefas:
        if t["id"] in leves:
            resultado[t["id"]] = proprio(t)
    for t in tarefas:
        if t["id"] in leves:
            continue
        resultado[t["id"]] = proprio(t)
        if cancelada(t):
            continue
        suas = [f for f in descendentes(tarefas, t["id"]) if f["id"] in leves and not cancelada(f)]
        valores = {f["id"]: Decimal(100) if resultado[f["id"]]["valor"] is None and f["status"] == "feito" else resultado[f["id"]]["valor"] for f in suas}
        datadas = [resultado[f["id"]] for f in suas if resultado[f["id"]]["valor"] is not None]
        pacote = consolidados.get(t["id"])
        if datadas and None not in valores.values() and pacote and pacote.base:
            soma = rollup(suas, valores, pacote.base, calendario).valor
            if soma is not None:
                resultado[t["id"]] = {"valor": soma, "inicio": min(d["inicio"] for d in datadas), "fim": max(d["fim"] for d in datadas), "origem": "etapas"}
    return resultado


def instantaneo(tarefas):
    """Itens gravados na linha de base."""
    return [
        {chave: t[chave] for chave in ("id", "nome", "grupo", "pai", "inicio", "fim", "prazo", "dias", "peso", "hh", "marco") if t.get(chave)}
        for t in tarefas if not cancelada(t)
    ]


def desvio_de_prazo(atuais, itens_base):
    """Término atual − término da baseline, em dias corridos (None sem datas)."""
    fim_base = max((i["fim"] for i in itens_base if i.get("fim")), default=None)
    fim_atual = max((t["fim"] for t in atuais if t.get("fim") and not cancelada(t)), default=None)
    if not fim_base or not fim_atual:
        return None, fim_atual, fim_base
    return (date.fromisoformat(fim_atual) - date.fromisoformat(fim_base)).days, fim_atual, fim_base


def mudancas_de_escopo(atuais, itens_base):
    ids_atuais, ids_base = {t["id"] for t in atuais}, {i["id"] for i in itens_base}
    return {
        "novas": [t["nome"] for t in atuais if t["id"] not in ids_base and not cancelada(t)],
        "removidas": [i["nome"] for i in itens_base if i["id"] not in ids_atuais],
    }


def saude(real, previsto, dias_desvio):
    """(rótulo, motivo): sempre com a justificativa, não só uma cor."""
    if previsto is None or real is None:
        return "Não avaliado", "Sem linha de base ou sem avanço calculável."
    desvio = real - previsto
    if desvio <= LIMIAR_ATRASO:
        return "Atrasado", f"Avanço {abs(desvio):.1f} p.p. abaixo do previsto."
    if desvio <= LIMIAR_RISCO or (dias_desvio or 0) > 0:
        motivo = f"Avanço {abs(desvio):.1f} p.p. abaixo do previsto." if desvio <= LIMIAR_RISCO else f"Término {dias_desvio} dia(s) após a linha de base."
        return "Em risco", motivo
    if desvio >= LIMIAR_ADIANTADO:
        return "Adiantado", f"Avanço {desvio:.1f} p.p. acima do previsto."
    return "No prazo", "Avanço dentro do previsto."


def resumo(tarefas, linha_base, status, base=None, calendario=SEG_A_SEX):
    """Indicadores do quadro na data de status."""
    leves = folhas(tarefas)
    real = rollup(leves, {t["id"]: avanco_da_tarefa(t) for t in leves}, base, calendario)
    resultado = {"real": real, "previsto": None, "desvio": None, "prazo": None, "escopo": None, "saude": None}
    if linha_base:
        itens = {i["id"]: i for i in linha_base}
        ids_leves = [t for t in leves if t["id"] in itens]
        referencia = [itens[t["id"]] | {"nome": t["nome"]} for t in ids_leves]
        previstos = {i["id"]: previsto_na_data(i, status, calendario) for i in referencia}
        # o previsto usa os mesmos pesos da linha de base, na mesma base do avanço real
        congelados = [t | {k: itens[t["id"]].get(k) for k in ("dias", "peso", "hh", "marco")} for t in ids_leves]
        resultado["previsto"] = rollup(congelados, previstos, real.base, calendario)
        # compara escopos equivalentes: o real só das folhas que existiam na linha de base
        comparavel = rollup(ids_leves, {t["id"]: avanco_da_tarefa(t) for t in ids_leves}, real.base, calendario)
        resultado["comparavel"] = comparavel
        if comparavel.valor is not None and resultado["previsto"].valor is not None:
            resultado["desvio"] = comparavel.valor - resultado["previsto"].valor
        dias, atual, original = desvio_de_prazo(tarefas, linha_base)
        resultado["prazo"] = {"dias": dias, "atual": atual, "base": original}
        resultado["escopo"] = mudancas_de_escopo(tarefas, linha_base) | {
            "canceladas": [t["nome"] for t in tarefas if t["id"] in itens and cancelada(t)]}
    resultado["saude"] = saude(
        resultado["desvio"] + resultado["previsto"].valor if resultado["desvio"] is not None else None,
        resultado["previsto"].valor if resultado["previsto"] else None,
        resultado["prazo"]["dias"] if resultado["prazo"] else None,
    )
    return resultado


def datas_da_serie(inicio, fim, passo=7):
    """Datas de corte: início, a cada `passo` dias, e o fim (sempre incluído)."""
    datas, atual = [], inicio
    while atual < fim:
        datas.append(atual)
        atual = atual + timedelta(days=passo)
    return [*datas, fim]


def serie_prevista(itens_base, datas, base=None, calendario=SEG_A_SEX):
    """Curva S planejada: avanço previsto acumulado em cada data, com os pesos congelados da linha de base.

    Retorna (base_usada, [(data, Decimal|None)]). Itens sem datas ficam fora do previsto.
    """
    leves = [i for i in folhas(itens_base) if i.get("inicio") and i.get("fim")]
    base = escolher_base(leves, base, calendario)
    if base is None:
        return None, [(d, None) for d in datas]
    serie = []
    for data in datas:
        valores = {i["id"]: previsto_na_data(i, data, calendario) for i in leves}
        serie.append((data, rollup(leves, valores, base, calendario).valor))
    return base, serie
