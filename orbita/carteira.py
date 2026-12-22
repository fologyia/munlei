"""Carteira (visão consolidada dos quadros da equipe) e Minhas atividades (todas as equipes)."""
from datetime import date, timedelta

from django.contrib.auth.decorators import login_required
from django.shortcuts import render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET

from . import avanco as calculo
from .documentos import responsaveis_da_tarefa
from .feriados import calendario_da_equipe
from .models import Equipe, Projeto, Quadro
from .projetos import resumo_do_projeto
from .views import contexto_equipe, equipe_do_usuario
from .status import STATUS, cancelada, encerrada

FILTROS_ATIVIDADES = (
    ("abertas", "Abertas"), ("semana", "Esta semana"), ("atrasadas", "Atrasadas"),
    ("bloqueadas", "Bloqueadas"), ("proximas", "Próximas entregas (14 dias)"),
)
SAUDES = ("Atrasado", "Em risco", "No prazo", "Adiantado", "Não avaliado")


def data_ou_none(valor):
    try:
        return date.fromisoformat(valor) if valor else None
    except ValueError:
        return None


def atividade_filtrada(tarefa, filtro, hoje):
    """Verdadeiro se a tarefa aberta passa no filtro; encerradas nunca aparecem."""
    if encerrada(tarefa):
        return False
    prazo = data_ou_none(tarefa.get("prazo") or tarefa.get("fim"))
    if filtro == "bloqueadas":
        return tarefa["status"] == "parado"
    if filtro == "atrasadas":
        return bool(prazo and prazo < hoje)
    if filtro == "semana":
        domingo = hoje + timedelta(days=6 - hoje.weekday())
        return bool(prazo and hoje - timedelta(days=hoje.weekday()) <= prazo <= domingo)
    if filtro == "proximas":
        return bool(prazo and hoje <= prazo <= hoje + timedelta(days=14))
    return True


BALDES = (
    ("atrasadas", "Atrasadas", "#df3054"), ("hoje", "Hoje", "#00b77a"), ("semana", "Esta semana", "#579bfc"),
    ("proxima", "Próxima semana", "#a25ddc"), ("depois", "Mais tarde", "#037f4c"), ("sem", "Sem data", "#c4c4c4"),
)


def balde(prazo, hoje):
    if not prazo:
        return "sem"
    if prazo < hoje:
        return "atrasadas"
    if prazo == hoje:
        return "hoje"
    domingo = hoje + timedelta(days=6 - hoje.weekday())
    if prazo <= domingo:
        return "semana"
    return "proxima" if prazo <= domingo + timedelta(days=7) else "depois"


# o que pede ação aparece primeiro
ORDEM_STATUS = ("parado", "correcao", "andamento", "verificacao", "aprovacao", "nao", "feito", "cancelado")


def minhas_atividades(quadros, pessoa_id, filtro, hoje):
    """quadros: iterável de Quadro (com equipe). Mesmo registro de cada tarefa, sem cópia de cadastro."""
    linhas = []
    for quadro in quadros:
        for tarefa in quadro.documento["tarefas"]:
            if pessoa_id in responsaveis_da_tarefa(tarefa) and atividade_filtrada(tarefa, filtro, hoje):
                prazo = data_ou_none(tarefa.get("prazo") or tarefa.get("fim"))
                linhas.append({
                    "tarefa": tarefa, "quadro": quadro, "prazo": prazo,
                    "status_nome": STATUS[tarefa["status"]], "ordem_status": ORDEM_STATUS.index(tarefa["status"]),
                    "atrasada": bool(prazo and prazo < hoje), "bloqueada": tarefa["status"] == "parado",
                    "filtros": " ".join(f for f, _ in FILTROS_ATIVIDADES if atividade_filtrada(tarefa, f, hoje)),
                    "balde": balde(prazo, hoje), "avanco": calculo.avanco_da_tarefa(tarefa),
                })
    linhas.sort(key=lambda l: (l["prazo"] is None, l["prazo"] or date.max, l["tarefa"]["nome"]))
    return linhas


def linha_da_carteira(quadro, linha_base, status, calendario):
    tarefas = quadro.documento["tarefas"]
    abertas = [t for t in tarefas if not encerrada(t)]
    resumo = calculo.resumo(tarefas, linha_base.itens if linha_base else None, status, calendario=calendario)
    entregas = sorted(
        (data_ou_none(t.get("prazo")), t["nome"]) for t in abertas
        if (data_ou_none(t.get("prazo")) or date.min) >= status
    )
    return {
        "quadro": quadro, "total": sum(not cancelada(t) for t in tarefas), "abertas": len(abertas), "resumo": resumo,
        "bloqueadas": [t["nome"] for t in tarefas if t["status"] == "parado"],
        "proxima": entregas[0] if entregas else None,
        "atrasadas": sum(1 for t in abertas if (p := data_ou_none(t.get("prazo"))) and p < status),
        "saude": resumo["saude"][0],
        "termino": data_ou_none((resumo.get("prazo") or {}).get("atual")),
    }


@never_cache
@login_required
@require_GET
def minhas_atividades_view(request):
    filtro = request.GET.get("filtro") if request.GET.get("filtro") in dict(FILTROS_ATIVIDADES) else "abertas"
    quadros = Quadro.objects.filter(equipe__membros__pessoa=request.user).select_related("equipe").order_by("equipe__nome", "id")
    linhas = minhas_atividades(quadros, str(request.user.id), "abertas", timezone.localdate())
    for linha in linhas:
        linha["visivel"] = filtro in linha["filtros"].split()
    grupos = [{"chave": c, "nome": n, "cor": cor, "linhas": [l for l in linhas if l["balde"] == c]} for c, n, cor in BALDES]
    return render(request, "orbita/minhas_atividades.html", {
        "linhas": linhas, "grupos": [g for g in grupos if g["linhas"]], "filtro": filtro, "filtros": FILTROS_ATIVIDADES,
        "visiveis": sum(1 for l in linhas if l["visivel"]),
        "equipes": Equipe.objects.filter(membros__pessoa=request.user).order_by("nome"),
    })


@never_cache
@login_required
@require_GET
def carteira(request, equipe_id):
    equipe = equipe_do_usuario(request.user, equipe_id)
    status, calendario = timezone.localdate(), calendario_da_equipe(equipe)
    filtro = request.GET.get("saude") if request.GET.get("saude") in SAUDES else ""
    prioridade = request.GET.get("prioridade") if request.GET.get("prioridade") in Projeto.Prioridade.values else ""
    estado = request.GET.get("estado") if request.GET.get("estado") in Projeto.Estado.values else ""
    projetos = list(equipe.projetos.select_related("responsavel").order_by("titulo", "id"))

    def projeto_passa(p):
        return (p.estado == estado if estado else p.estado != Projeto.Estado.ARQUIVADO) and (not prioridade or p.prioridade == prioridade)

    quadros = list(equipe.quadros.select_related("projeto").prefetch_related("linhas_base").order_by("id"))
    por_projeto = {p.id: [] for p in projetos}
    for quadro in quadros:
        if quadro.projeto_id in por_projeto:
            por_projeto[quadro.projeto_id].append(quadro)
    linhas_projetos = []
    for projeto in projetos:
        membros = por_projeto[projeto.id]
        resumo = resumo_do_projeto(membros, status, calendario) if membros else None
        saude = resumo["saude"][0] if resumo else "Não avaliado"
        linhas_projetos.append({
            "projeto": projeto, "quadros": len(membros), "resumo": resumo, "saude": saude,
            "visivel": projeto_passa(projeto) and (not filtro or saude == filtro),
        })
    # quadros sem projeto somem quando o filtro é de projeto; os de projeto seguem o filtro do projeto
    filtrando_projeto = bool(prioridade or estado)
    linhas = []
    for quadro in quadros:
        linha = linha_da_carteira(quadro, next(iter(quadro.linhas_base.all()), None), status, calendario)
        no_filtro = projeto_passa(quadro.projeto) if quadro.projeto_id else not filtrando_projeto
        linha["visivel"] = no_filtro and (not filtro or linha["saude"] == filtro)
        linhas.append(linha)
    total = len(linhas)
    linhas.sort(key=lambda l: (SAUDES.index(l["saude"]), l["quadro"].documento["titulo"].lower()))
    linhas_projetos.sort(key=lambda l: (SAUDES.index(l["saude"]), l["projeto"].titulo.lower()))
    contagem = {s: sum(1 for l in linhas if l["saude"] == s) for s in SAUDES}
    return render(request, "orbita/carteira.html", contexto_equipe(request, equipe) | {
        "linhas": linhas, "total": total, "saudes": SAUDES, "filtro": filtro, "status": status,
        "url": reverse("carteira", args=[equipe.id]), "linhas_projetos": linhas_projetos,
        "prioridades": Projeto.Prioridade.choices, "estados": Projeto.Estado.choices,
        "prioridade": prioridade, "estado": estado, "tem_projetos": bool(projetos),
        "contagem": contagem, "abrir_projeto": request.GET.get("projeto", ""), "abrir_novo": request.GET.get("novo") == "1",
    })
