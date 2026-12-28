from collections import Counter, defaultdict
from datetime import datetime, time, timedelta
from itertools import batched
from statistics import median

from django.db.models import Q
from django.utils import timezone

from .acesso import eventos_visiveis
from .auditoria import Acao, Objeto, STATUS
from .status import ativo, encerrada


def inicio_do_dia(data):
    return datetime.combine(data, time.min, tzinfo=timezone.get_current_timezone())


def duracao(minutos):
    dias, resto = divmod(round(minutos), 1440)
    horas, resto = divmod(resto, 60)
    return " ".join(f"{valor}{unidade}" for valor, unidade in ((dias, "d"), (horas, "h"), (resto, "min")) if valor) or "0 min"


def conclusoes_do_periodo(eventos, inicio, fim):
    primeiro = inicio_do_dia(inicio)
    exclusivo = inicio_do_dia(fim + timedelta(days=1))
    historico = eventos.filter(objeto=Objeto.TAREFA, mudancas__has_key="status", ocorrido_em__lt=exclusivo)
    entregas_no_periodo = historico.filter(
        acao=Acao.ALTERACAO, mudancas__status__depois="feito", ocorrido_em__gte=primeiro,
    ).order_by().values_list("quadro_id", "alvo_id").distinct()

    # Uma tarefa pode ter começado antes do filtro. Leia o passado apenas das tarefas que concluíram no período.
    for lote in batched(entregas_no_periodo.iterator(chunk_size=200), 200):
        alvos_por_quadro = defaultdict(list)
        for quadro_id, alvo_id in lote:
            alvos_por_quadro[quadro_id].append(alvo_id)
        filtro = Q()
        for quadro_id, alvos in alvos_por_quadro.items():
            filtro |= Q(quadro_id=quadro_id, alvo_id__in=alvos)
        linhas = historico.filter(filtro).order_by("ocorrido_em", "id").values_list(
            "quadro_id", "alvo_id", "acao", "ocorrido_em", "mudancas__status__depois", "contexto",
        )
        yield from ultimas_conclusoes(linhas.iterator(chunk_size=200), primeiro)


def ultimas_conclusoes(linhas, primeiro):
    inicios = {}
    conclusoes = {}
    for quadro, tarefa, acao, instante, status, contexto in linhas:
        chave = (quadro, tarefa)
        if acao in (Acao.IMPORTACAO, Acao.EXCLUSAO) or status in ("feito", "cancelado"):
            iniciou = inicios.pop(chave, None)
            if acao == Acao.ALTERACAO and status == "feito" and instante >= primeiro:
                conclusoes[chave] = (
                    timezone.localtime(instante).date(), contexto,
                    (instante - iniciou).total_seconds() / 60 if iniciou else None,
                )
        elif ativo(status):
            inicios.setdefault(chave, instante)
    return conclusoes.values()


def entregas_semanais(inicio, fim, entregas):
    primeiro = inicio - timedelta(days=inicio.weekday())
    quantidade = Counter(dia - timedelta(days=dia.weekday()) for dia in entregas)
    escala = max(quantidade.values(), default=0) or 1
    semanas = []
    while primeiro <= fim:
        de = max(primeiro, inicio)
        ate = min(primeiro + timedelta(days=6), fim)
        semanas.append({
            "inicio": de, "fim": ate, "entregas": quantidade[primeiro], "escala": escala,
        })
        primeiro += timedelta(days=7)
    return semanas


def painel_da_equipe(equipe, quadro, inicio, fim, hoje):
    quadros, eventos = equipe.quadros.all(), eventos_visiveis(equipe).all()
    if quadro:
        quadros = quadros.filter(pk=quadro.id)
        eventos = eventos.filter(quadro_id=quadro.id)

    totais = Counter()
    pessoas = {}
    membros = {str(membro.pessoa_id): membro.pessoa for membro in equipe.membros.select_related("pessoa")}

    def linha(pessoa_id, nome="Sem responsável"):
        membro = membros.get(pessoa_id)
        return pessoas.setdefault(pessoa_id, {
            "nome": membro.first_name if membro else nome,
            "email": (membro.email or "") if membro else "",
            "concluidas": 0, "abertas": 0, "andamento": 0, "atrasadas": 0,
        })

    for pessoa_id in membros:
        linha(pessoa_id)

    data_atual = hoje.isoformat()
    for documento in quadros.values_list("documento", flat=True).iterator():
        for tarefa in documento["tarefas"]:
            status = tarefa["status"]
            totais[status] += 1
            if encerrada(tarefa):
                continue
            pessoa = linha(tarefa["pessoa"])
            pessoa["abertas"] += 1
            if ativo(status):
                totais["ativas"] += 1
                pessoa["andamento"] += 1
            if tarefa["prazo"] and tarefa["prazo"] < data_atual:
                totais["atrasadas"] += 1
                pessoa["atrasadas"] += 1

    entregas = []
    ciclos = []
    com_prazo = no_prazo = 0
    for dia, contexto, minutos in conclusoes_do_periodo(eventos, inicio, fim):
        responsavel = contexto.get("responsavel") or {"id": "", "nome": "Sem responsável"}
        linha(responsavel["id"], responsavel["nome"])["concluidas"] += 1
        entregas.append(dia)
        if prazo := contexto.get("prazo"):
            com_prazo += 1
            no_prazo += dia.isoformat() <= prazo
        if minutos is not None:
            ciclos.append(minutos)

    return {
        "concluidas": len(entregas),
        "andamento": totais["ativas"],
        "atrasadas": totais["atrasadas"],
        "no_prazo": round(100 * no_prazo / com_prazo) if com_prazo else None,
        "entregas_no_prazo": no_prazo,
        "contagem_prazo": com_prazo,
        "ciclo": duracao(median(ciclos)) if ciclos else None,
        "contagem_ciclo": len(ciclos),
        "pessoas": sorted(pessoas.values(), key=lambda pessoa: (pessoa["nome"].casefold(), pessoa["email"])),
        "semanas": entregas_semanais(inicio, fim, entregas),
        "situacoes": [(nome, totais[codigo]) for codigo, nome in STATUS.items()],
    }
