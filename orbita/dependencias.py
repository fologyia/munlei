from datetime import date, timedelta
from graphlib import CycleError, TopologicalSorter

from django.core.exceptions import ValidationError

from .avanco import consolidar_datas
from .cronogramas import SEG_A_SEX
from .status import cancelada, encerrada

CAMPOS_DATA = ("inicio", "fim", "prazo")
MODOS = {"": "Nenhuma", "flexivel": "Flexível", "restrito": "Restrito"}  # Quadro.dependencias
VOLTAS = 10  # um subitem que anda muda o pacote dele, que pode mudar quem depende do pacote: mais que os níveis do quadro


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


def alcance(tarefas, chaves):
    """As tarefas, quem depende delas (direta ou indiretamente) e os pacotes cujas datas mudam junto."""
    por_id, sucessoras = {t["id"]: t for t in tarefas}, {}
    for t in tarefas:
        for anterior in t.get("predecessoras", ()):
            sucessoras.setdefault(anterior, []).append(t["id"])
    vistas, fila = set(), list(chaves)
    while fila:
        atual = fila.pop()
        if atual in vistas:
            continue
        vistas.add(atual)
        fila.extend(sucessoras.get(atual, ()))
        if pai := por_id[atual].get("pai"):
            fila.append(pai)
    return vistas


def ajustar_em_cadeia(tarefas, alvos, calendario):
    """(cópia com os vínculos dos `alvos` respeitados, pendências que o ajuste não resolve)."""
    proposta, pendencias = [t.copy() for t in tarefas], []
    for _ in range(VOLTAS):
        anterior = [t.copy() for t in proposta]
        pendencias = ajustar_dependencias(proposta, calendario, alvos)
        if proposta == anterior:
            break
    return proposta, pendencias


def _remarcada(antiga, tarefa):
    """A edição mudou as datas da tarefa ou criou ou alterou um vínculo dela? Retirar um vínculo não conta."""
    if antiga is None:
        return bool(tarefa.get("inicio"))
    if (antiga["inicio"], antiga["fim"]) != (tarefa["inicio"], tarefa["fim"]):
        return True
    return any(p not in antiga.get("predecessoras", ()) or vinculo_de(antiga, p) != vinculo_de(tarefa, p) for p in tarefa.get("predecessoras", ()))


def manter_intervalo(antes, tarefas, editadas, calendario):
    """Modo Restrito: quem depende anda os mesmos dias úteis que a predecessora, sempre contados das datas de `antes`.

    Com várias predecessoras vale a que andou mais para a frente. O que a pessoa acabou de remarcar fica como ela deixou.
    """
    def andou(chave, tipo, por_id):
        antiga, nova, ponta = antes.get(chave), por_id[chave], "fim" if tipo in ("TI", "TT") else "inicio"
        if not antiga or not antiga[ponta] or not nova[ponta]:
            return 0
        return calendario.indice(date.fromisoformat(nova[ponta])) - calendario.indice(date.fromisoformat(antiga[ponta]))

    pais = {t["pai"] for t in tarefas if t.get("pai")}
    for _ in range(VOLTAS):
        por_id, mudou = {t["id"]: t for t in tarefas}, False
        for chave in ordenar_dependencias(tarefas):
            t, antiga = por_id[chave], antes.get(chave)
            vinculos = [(p, vinculo_de(t, p)[0]) for p in t.get("predecessoras", ()) if not cancelada(por_id[p])]
            if not vinculos or antiga is None or chave in editadas or chave in pais or encerrada(t) or not (antiga["inicio"] and antiga["fim"]):
                continue
            passo = max(andou(p, tipo, por_id) for p, tipo in vinculos)
            inicio, fim = antiga["inicio"], antiga["fim"]
            if passo:
                novo = calendario.data_do_indice(calendario.indice(calendario.dia_util(date.fromisoformat(inicio))) + passo)
                inicio, fim = novo.isoformat(), calendario.ultimo_dia_util(novo, calendario.dias_uteis(inicio, fim) or 1).isoformat()
            if (inicio, fim) != (t["inicio"], t["fim"]):
                t.update({"prazo": fim} if t["prazo"] == t["fim"] else {}, inicio=inicio, fim=fim)
                mudou = True
        if not mudou:
            break
        tarefas[:] = consolidar_datas(tarefas)


def acompanhar(antes, tarefas, modo, calendario, ignorar=()):
    """As datas de quem depende do que acabou de mudar, no modo do quadro. Devolve (tarefas, ids que andaram sozinhos).

    `antes`: as tarefas da versão anterior; `calendario`: função, chamada só se houver o que ajustar. Conflitos que já
    existiam longe da mudança ficam como estão.
    """
    antigas, atuais = {t["id"]: t for t in antes}, consolidar_datas([t.copy() for t in tarefas])
    editadas = {t["id"] for t in atuais if t["id"] not in ignorar and _remarcada(antigas.get(t["id"]), t)}
    if not editadas or not any(t.get("predecessoras") for t in atuais):
        return tarefas, set()
    dias, proposta = calendario(), [t.copy() for t in atuais]
    try:
        if modo == "restrito":
            manter_intervalo(antigas, proposta, editadas, dias)
        proposta, _ = ajustar_em_cadeia(proposta, alcance(proposta, editadas), dias)
    except OverflowError:  # datas fora do que o calendário suporta: a edição vale, o ajuste não
        return tarefas, set()
    sozinhas = {n["id"] for n, t in zip(proposta, atuais) if any(n[campo] != t[campo] for campo in CAMPOS_DATA)}
    return (proposta, sozinhas) if sozinhas else (tarefas, set())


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
