"""Carteiras por responsável, indicadores dos quadros e Minhas atividades."""
from collections import Counter
from copy import deepcopy
from datetime import date, timedelta

from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import JsonResponse
from django.shortcuts import get_object_or_404, render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_POST

from . import avanco as calculo
from .documentos import responsaveis_da_tarefa, validar_documento
from .feriados import calendario_da_equipe
from .models import Equipe, Projeto, Quadro
from .ordens_servico import coluna_disciplina
from .pendencias import abertas_por_quadro, com_a_pessoa, travadas
from .planilhas import normalizar
from .projetos import resumo_do_projeto
from .quadros import RevisaoDesatualizada, salvar_documento
from .views import contexto_equipe, equipe_do_usuario, ler_json, pessoas_da_equipe
from .status import etiqueta, STATUS, cancelada, encerrada, rotulos

FILTROS_ATIVIDADES = (
    ("abertas", "Abertas"), ("semana", "Esta semana"), ("atrasadas", "Atrasadas"),
    ("bloqueadas", "Bloqueadas"), ("proximas", "Próximas entregas (14 dias)"),
)
SAUDES = ("Atrasado", "Em risco", "No prazo", "Adiantado", "Não avaliado")


def disciplina_os(doc):
    colunas = doc.get("layout", {}).get("colunas", [])
    return next((c for c in colunas if c["id"] == "predominancia"), None) or next(
        (c for c in colunas if c["tipo"] in ("lista", "texto") and
         normalizar(c["nome"]) in ("disciplina predominante", "disciplina", "predominancia")), None)


def coluna_coordenador(doc):
    """A coluna Coordenador do quadro, pelo nome: quem usa pode criá-la como lista, texto ou pessoa."""
    return next((c for c in doc.get("layout", {}).get("colunas", []) if c["tipo"] in ("lista", "texto", "pessoa")
                 and c["id"] != "pessoa" and normalizar(c["nome"]) in ("coordenador", "coordenadora", "coordenacao")), None)


def espera_do_projeto(tarefa, pendencias, hoje):
    """O que trava um projeto em aberto: a pendência mais urgente dele ou das etapas, ou só o status Parado."""
    total = pendencias.get(tarefa["id"])
    if encerrada(tarefa) or not ((total and total["travam"]) or tarefa["status"] == "parado"):
        return None
    if not total or not total["travam"]:
        return {"texto": "", "vencida": False}
    prazo = "/".join(reversed(total["prazo"].split("-")))
    partes = [f"{total['tipo_nome']}: {total['texto']}", total["quem"] and f"com {total['quem']}", prazo and f"{'venceu em' if total['prazo'] < hoje else 'até'} {prazo}",
              total["travam"] > 1 and f"mais {total['travam'] - 1}"]
    return {"texto": " · ".join(p for p in partes if p), "vencida": total["vencidas"] > 0}


def carteiras(equipe, quadros, projetos, planejador, pendencias):
    nomes = {str(p): n for p, n in equipe.membros.values_list("pessoa_id", "pessoa__first_name")}
    itens, tem_coordenador = [], False
    hoje = timezone.localdate().isoformat()

    def coordenador(coluna, campos):
        valor = str(campos.get(coluna["id"]) or "").strip() if coluna else ""
        if coluna and coluna["tipo"] == "pessoa":
            valor = nomes.get(valor, "")
        return valor

    for quadro in quadros:
        doc = quadro.documento
        if not quadro.conta_projetos:
            continue
        coluna, coluna_coord = disciplina_os(doc), coluna_coordenador(doc)
        tem_coordenador = tem_coordenador or bool(coluna_coord)
        status, esperas = rotulos(doc), pendencias.get(quadro.id, {})
        api = reverse("definir_disciplina", args=[equipe.id, quadro.id]) if planejador else ""
        for t in doc["tarefas"]:
            if t.get("pai"):
                continue
            campos = t.get("campos", {})
            itens.append({
                "id": t["id"], "quadro": str(quadro.id), "api": api, "origem": doc["titulo"], "nome": t["nome"],
                "codigo": " · ".join(v for v in (campos.get("nti"), campos.get("mm")) if v),
                "pessoa": t.get("pessoa") or "", "disciplina": campos.get(coluna["id"], "") if coluna else "",
                "situacao": "cancelado" if cancelada(t) else "feito" if encerrada(t) else "aberto",
                "status": status[etiqueta(t)], "prazo": t.get("fim") or t.get("prazo") or "",
                "coordenador": coordenador(coluna_coord, campos), "travado": espera_do_projeto(t, esperas, hoje),
                "url": reverse("quadro", args=[quadro.id], query={"tarefa": t["id"], "aba": "campos"}),
            })
    for p in projetos:
        if p.estado != Projeto.Estado.ARQUIVADO:
            itens.append({
                "id": str(p.id), "nome": p.titulo, "codigo": p.codigo, "origem": "Projeto cadastrado",
                "pessoa": str(p.responsavel_id or ""), "coordenador": "", "disciplina": p.get_disciplina_display(),
                "situacao": "feito" if p.estado == Projeto.Estado.CONCLUIDO else "aberto",
                "status": p.get_estado_display(), "url": reverse("projeto", args=[p.id]),
            })
    # o mesmo nome escrito de outro jeito é a mesma carteira: vale a grafia mais usada
    grafias = {}
    for valor, _ in sorted(Counter(i["coordenador"] for i in itens).items(), key=lambda par: (-par[1], par[0])):
        grafias.setdefault(normalizar(valor) or valor, valor)
    for item in itens:
        item["coordenador"] = grafias[normalizar(item["coordenador"]) or item["coordenador"]]
        if item["pessoa"] not in nomes:
            item["pessoa"] = ""
        item["atrasado"] = item["situacao"] == "aberto" and bool(item.get("prazo")) and item["prazo"] < hoje
    return {"itens": itens, "pessoas": nomes, "disciplinas": Projeto.Disciplina.labels, "edita": planejador,
            "tem_coordenador": tem_coordenador}


@never_cache
@login_required
@require_POST
def definir_disciplina(request, equipe_id, quadro_id):
    """Uma ou mais OS do mesmo quadro. Só grava se a classificação ainda for a vista na tela."""
    try:
        dados = ler_json(request)
        valor, antes = dados.get("valor"), dados.get("antes")
        if valor not in ["", *Projeto.Disciplina.labels] or not isinstance(antes, dict) or not antes:
            raise ValidationError("Confira a disciplina e os projetos selecionados.")
        with transaction.atomic():
            equipe = equipe_do_usuario(request.user, equipe_id, planejador=True, bloquear=True)
            quadro = get_object_or_404(equipe.quadros.select_for_update(of=("self",)), pk=quadro_id)
            doc = deepcopy(quadro.documento)
            if not quadro.conta_projetos:
                raise ValidationError("Selecione um quadro de ordens de serviço.")
            coluna = disciplina_os(doc)
            if not coluna:
                coluna = coluna_disciplina()
                if "layout" not in doc:
                    # Um quadro em branco ainda pode usar o layout implícito da tabela.
                    doc["layout"] = {
                        "colunas": [{"id": k, "tipo": k, "nome": nome} for k, nome in (
                            ("pessoa", "Responsável"), ("crono", "Cronograma"), ("status", "Status"),
                            ("prazo", "Prazo"), ("arquivos", "Arquivos"),
                        )],
                        "abas": [{"id": "tabela", "tipo": "tabela", "nome": "Quadro principal"},
                                 {"id": "kanban", "tipo": "kanban", "nome": "Kanban"}],
                    }
                doc["layout"]["colunas"].append(coluna)
            if coluna["tipo"] not in ("lista", "texto"):
                raise ValidationError("Confira o tipo da coluna de disciplina no quadro.")
            if coluna["tipo"] == "lista" and valor and valor not in coluna.setdefault("opcoes", []):
                coluna["opcoes"].append(valor)
            tarefas = {t["id"]: t for t in doc["tarefas"] if not t.get("pai")}
            for chave, anterior in antes.items():
                if chave not in tarefas:
                    raise RevisaoDesatualizada
                campos = tarefas[chave].setdefault("campos", {})
                if campos.get(coluna["id"], "") != anterior:
                    raise RevisaoDesatualizada
                campos[coluna["id"]] = valor
            nomes = {p["id"]: p["nome"] for p in pessoas_da_equipe(equipe)}
            doc = validar_documento(doc, set(nomes), preservar_vinculos_de=quadro.documento, autor_atual=request.user.first_name)
            salvar_documento(quadro, doc, request.user, nomes)
    except ValidationError as erro:
        return JsonResponse({"erro": erro.messages[0]}, status=400)
    except RevisaoDesatualizada:
        return JsonResponse({"erro": "O projeto mudou no quadro. Atualize a carteira antes de tentar de novo."}, status=409)
    return JsonResponse({"ok": True})


def data_ou_none(valor):
    try:
        return date.fromisoformat(valor) if valor else None
    except ValueError:
        return None


def atividade_filtrada(tarefa, filtro, hoje, travadas=()):
    """Verdadeiro se a tarefa aberta passa no filtro; encerradas nunca aparecem. `travadas`: ids com pendência que trava."""
    if encerrada(tarefa):
        return False
    prazo = data_ou_none(tarefa.get("prazo") or tarefa.get("fim"))
    if filtro == "bloqueadas":
        return tarefa["status"] == "parado" or tarefa["id"] in travadas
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


def minhas_atividades(quadros, pessoa_id, filtro, hoje, pendencias=None):
    """quadros: iterável de Quadro (com equipe). Mesmo registro de cada tarefa, sem cópia de cadastro."""
    linhas = []
    for quadro in quadros:
        presas = travadas((pendencias or {}).get(quadro.id))
        for tarefa in quadro.documento["tarefas"]:
            if pessoa_id in responsaveis_da_tarefa(tarefa) and atividade_filtrada(tarefa, filtro, hoje, presas):
                prazo = data_ou_none(tarefa.get("prazo") or tarefa.get("fim"))
                linhas.append({
                    "tarefa": tarefa, "quadro": quadro, "prazo": prazo,
                    "status_nome": STATUS[tarefa["status"]], "ordem_status": ORDEM_STATUS.index(tarefa["status"]),
                    "atrasada": bool(prazo and prazo < hoje), "bloqueada": tarefa["status"] == "parado" or tarefa["id"] in presas,
                    "travada": tarefa["id"] in presas,
                    "filtros": " ".join(f for f, _ in FILTROS_ATIVIDADES if atividade_filtrada(tarefa, f, hoje, presas)),
                    "balde": balde(prazo, hoje), "avanco": calculo.avanco_da_tarefa(tarefa),
                })
    linhas.sort(key=lambda l: (l["prazo"] is None, l["prazo"] or date.max, l["tarefa"]["nome"]))
    return linhas


def linha_da_carteira(quadro, linha_base, status, calendario, presas=()):
    tarefas = quadro.documento["tarefas"]
    abertas = [t for t in tarefas if not encerrada(t)]
    resumo = calculo.resumo(tarefas, linha_base.itens if linha_base else None, status, calendario=calendario)
    entregas = sorted(
        (data_ou_none(t.get("prazo")), t["nome"]) for t in abertas
        if (data_ou_none(t.get("prazo")) or date.min) >= status
    )
    return {
        "quadro": quadro, "total": sum(not cancelada(t) for t in tarefas), "abertas": len(abertas), "resumo": resumo,
        "bloqueadas": [t["nome"] for t in tarefas if t["status"] == "parado" or t["id"] in presas],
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
    quadros, hoje = list(Quadro.objects.para(request.user).select_related("equipe").order_by("equipe__nome", "id")), timezone.localdate()
    linhas = minhas_atividades(quadros, str(request.user.id), "abertas", hoje, abertas_por_quadro(quadros, hoje))
    for linha in linhas:
        linha["visivel"] = filtro in linha["filtros"].split()
    grupos = [{"chave": c, "nome": n, "cor": cor, "linhas": [l for l in linhas if l["balde"] == c]} for c, n, cor in BALDES]
    return render(request, "orbita/minhas_atividades.html", {
        "linhas": linhas, "grupos": [g for g in grupos if g["linhas"]], "filtro": filtro, "filtros": FILTROS_ATIVIDADES,
        "visiveis": sum(1 for l in linhas if l["visivel"]), "pendencias": com_a_pessoa(request.user, quadros, hoje),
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
    pendencias = abertas_por_quadro(quadros, status)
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
        linha = linha_da_carteira(quadro, next(iter(quadro.linhas_base.all()), None), status, calendario, travadas(pendencias.get(quadro.id)))
        no_filtro = projeto_passa(quadro.projeto) if quadro.projeto_id else not filtrando_projeto
        linha["visivel"] = no_filtro and (not filtro or linha["saude"] == filtro)
        linhas.append(linha)
    total = len(linhas)
    linhas.sort(key=lambda l: (SAUDES.index(l["saude"]), l["quadro"].documento["titulo"].lower()))
    linhas_projetos.sort(key=lambda l: (SAUDES.index(l["saude"]), l["projeto"].titulo.lower()))
    contagem = {s: sum(1 for l in linhas if l["saude"] == s) for s in SAUDES}
    contexto = contexto_equipe(request, equipe)
    por_pessoa = request.GET.get("visao") != "quadros" and not (filtro or prioridade or estado)
    return render(request, "orbita/carteira.html", contexto | {
        # nas carteiras por pessoa e por coordenador, projeto novo é uma linha em um quadro de OS
        "onde_criar": [q for q in quadros if q.conta_projetos] if por_pessoa else [],
        "carteiras": carteiras(equipe, quadros, projetos, contexto["planejador"], pendencias) if por_pessoa else None,
        "por_coordenador": por_pessoa and request.GET.get("visao") == "coordenador",
        "linhas": linhas, "total": total, "saudes": SAUDES, "filtro": filtro, "status": status,
        "url": reverse("carteira", args=[equipe.id]), "linhas_projetos": linhas_projetos,
        "prioridades": Projeto.Prioridade.choices, "estados": Projeto.Estado.choices,
        "prioridade": prioridade, "estado": estado, "tem_projetos": bool(projetos),
        "contagem": contagem, "abrir_projeto": request.GET.get("projeto", ""), "abrir_novo": request.GET.get("novo") == "1",
    })


@never_cache
@login_required
@require_GET
def painel_equipe(request, equipe_id):
    """Panorama dos quadros da equipe, sem duplicar subtarefas ou atribuições."""
    equipe = equipe_do_usuario(request.user, equipe_id)
    hoje = timezone.localdate()
    pessoas = {str(k): n for k, n in equipe.membros.values_list("pessoa_id", "pessoa__first_name")}
    quadros = []
    for q in equipe.quadros.order_by("documento__titulo"):
        doc = q.documento
        os = q.conta_projetos
        coluna = disciplina_os(doc) if os else None
        nomes = rotulos(doc)
        itens = []
        for t in doc["tarefas"]:
            if t.get("pai"):
                continue
            campos = t.get("campos", {})
            pessoa = t.get("pessoa")
            prazo = t.get("prazo") or ""
            itens.append({
                "nome": t["nome"], "codigo": " · ".join(campos[k] for k in ("nti", "mm") if campos.get(k)),
                "pessoa": pessoa if pessoa in pessoas else "", "feito": encerrada(t) and not cancelada(t), "cancelado": cancelada(t),
                "disciplina": campos.get(coluna["id"], "") if coluna else "",
                "status": nomes[etiqueta(t)], "inicio": t.get("inicio") or "",
                "fim": t.get("fim") or "", "prazo": prazo,
                "atraso": bool(not encerrada(t) and prazo and prazo < hoje.isoformat()),
                "url": reverse("quadro", args=[q.id], query={"tarefa": t["id"], "aba": "campos"}),
            })
        quadros.append({"nome": doc["titulo"], "os": os, "itens": itens, "url": reverse("quadro", args=[q.id])})
    painel = {"quadros": quadros, "pessoas": pessoas, "hoje": hoje.isoformat()}
    return render(request, "orbita/painel_equipe.html", contexto_equipe(request, equipe) | {"painel": painel})
