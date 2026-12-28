"""As tarefas de todos os quadros da equipe numa tela só: no Calendário (com o Gantt) e no Planejamento.

A página recebe o estado inicial e o navegador filtra, desenha e edita (site/js/tarefas-equipe.js, com
agenda.js e planejar.js). Cada mudança é gravada pela mesma API de operações do quadro, com as mesmas
regras e permissões; aqui ficam só as leituras: tudo, um quadro, ou a marca de versão de cada um, para
saber o que mudou.
"""
import hashlib
import json
from uuid import UUID

from django.contrib.auth.decorators import login_required
from django.db.models import Max, OuterRef, Subquery
from django.http import Http404, JsonResponse
from django.shortcuts import render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET

from . import cpm, reprogramacoes
from .avanco import avanco_da_tarefa, escolher_base, folhas, pacotes
from .documentos import CARGOS, responsaveis_da_tarefa
from .feriados import calendario_da_equipe, feriados_json
from .models import LinhaBase, VinculoAvanco
from .status import STATUS, cancelada, configuracao_status, etiqueta, padroes_tarefa
from .vinculos_avanco import inteiro
from .vinculos_quadro import vinculos_do_quadro
from .views import api_login, contexto_equipe, equipe_do_usuario, pessoas_da_equipe


def com_datas_dos_subitens(tarefas, leves):
    """Tarefas cujo período vem de algum subitem com cronograma, em qualquer nível."""
    pais, achadas = {t["id"]: t.get("pai") for t in tarefas}, set()
    for t in tarefas:
        if t["id"] in leves and t["inicio"] and not cancelada(t):
            pai = t.get("pai")
            while pai and pai not in achadas:
                achadas.add(pai)
                pai = pais.get(pai)
    return achadas


def tarefas_json(documento, base, calendario, ligadas):
    """O que as telas da equipe mostram de cada tarefa. Campo ausente é "não tem": avanço ausente é N/D, não zero."""
    tarefas = documento["tarefas"]
    leves = {t["id"] for t in folhas(tarefas)}
    no_escopo = [t for t in tarefas if t["id"] in leves and not cancelada(t)]
    consolidados = pacotes(tarefas, None, calendario, escolher_base(no_escopo, None, calendario))
    nos, vinculos = cpm.calcular(tarefas, calendario).nos, vinculos_do_quadro(tarefas, calendario)
    dos_subitens = com_datas_dos_subitens(tarefas, leves)
    resultado = []
    for t in tarefas:
        chave, no = t["id"], nos.get(t["id"])
        item = {
            "id": chave, "nome": t["nome"], "grupo": t["grupo"], "status": t["status"], "etiqueta": etiqueta(t), "pai": t.get("pai"),
            "pessoas": responsaveis_da_tarefa(t), "inicio": t["inicio"], "fim": t["fim"], "prazo": t["prazo"],
            "conclusao": t.get("conclusao"), "informado": t.get("avanco"), "cargo": t.get("cargo"), "dias": t.get("dias"), "hh": t.get("hh"),
            "avanco": inteiro(consolidados[chave].valor if chave in consolidados else avanco_da_tarefa(t)),
            "marco": t.get("marco"), "pacote": chave not in leves, "dos_subitens": chave in dos_subitens,
            "ligada": chave in ligadas, "critica": no and no.critica, "folga": no and no.folga,
            "vinculos": vinculos.get(chave), "base": base.get(chave),
        }
        resultado.append({campo: valor for campo, valor in item.items() if valor or type(valor) is int})  # zero é informação
    return resultado


def versoes_dos_quadros(equipe):
    """A marca de cada quadro muda quando ele, ou a linha de base dele, muda."""
    bases = dict(LinhaBase.objects.filter(quadro__equipe=equipe).order_by().values("quadro").annotate(ultima=Max("versao"))
                 .values_list("quadro", "ultima"))
    return {str(chave): f"{revisao}.{bases.get(chave, 0)}" for chave, revisao in equipe.quadros.values_list("id", "revisao")}


def ultimas_bases(quadros):
    """{quadro: {tarefa: {inicio, fim}}} da linha de base mais nova de cada um."""
    ultima = LinhaBase.objects.filter(quadro=OuterRef("quadro")).order_by("-versao").values("versao")[:1]
    return {
        chave: {i["id"]: {"inicio": i["inicio"], "fim": i["fim"]} for i in itens if i.get("inicio") and i.get("fim")}
        for chave, itens in LinhaBase.objects.filter(quadro__in=quadros, versao=Subquery(ultima)).values_list("quadro", "itens")
    }


def quadros_json(equipe, quadros):
    calendario, versoes, bases = calendario_da_equipe(equipe), versoes_dos_quadros(equipe), ultimas_bases(quadros)
    ligadas = {}
    for chave, tarefa in VinculoAvanco.objects.filter(quadro__in=quadros).values_list("quadro", "tarefa_id"):
        ligadas.setdefault(chave, set()).add(tarefa)
    return [{
        "id": str(q.id), "titulo": q.documento["titulo"], "versao": versoes.get(str(q.id)), "url": reverse("quadro", args=[q.id]),
        "operacoes": reverse("api_operacoes", args=[q.id]), "vinculos": reverse("api_vinculos", args=[q.id, "_"]),
        "motivos": reverse("api_reprogramacoes", args=[q.id, "_"]) if reprogramacoes.ativa(q.documento) else "",
        **configuracao_status(q.documento), "padroes": padroes_tarefa(q.documento.get("layout")),
        "grupos": q.documento["grupos"],
        "tarefas": tarefas_json(q.documento, bases.get(q.id, {}), calendario, ligadas.get(q.id, ())),
    } for q in quadros]


def comum(equipe, usuario, planejador):
    """O que vale para todos os quadros, com a marca que diz quando buscar tudo de novo."""
    dados = {"hoje": timezone.localdate().isoformat(), "planejador": planejador, "pessoas": pessoas_da_equipe(equipe), "feriados": feriados_json(equipe)}
    marca = hashlib.sha256(json.dumps(dados, sort_keys=True).encode()).hexdigest()[:16]
    return dados | {"marca": marca, "eu": str(usuario.id), "status": STATUS, "motivos": reprogramacoes.Motivo.choices}


def montar(equipe, usuario, planejador):
    quadros = list(equipe.quadros.only("documento", "equipe").order_by("documento__titulo", "id"))
    return comum(equipe, usuario, planejador) | {"quadros": quadros_json(equipe, quadros)}


@never_cache
@login_required
@require_GET
def calendario(request, equipe_id):
    equipe = equipe_do_usuario(request.user, equipe_id)
    contexto = contexto_equipe(request, equipe)
    return render(request, "orbita/calendario.html", contexto | {"dados": montar(equipe, request.user, contexto["planejador"])})


@never_cache
@login_required
@require_GET
def planejar_tarefas(request, equipe_id):
    equipe = equipe_do_usuario(request.user, equipe_id, planejador=True)
    dados = montar(equipe, request.user, True) | {"cargos": list(CARGOS.items())}
    return render(request, "orbita/planejar_tarefas.html", contexto_equipe(request, equipe) | {"dados": dados})


@never_cache
@require_GET
def api_agenda(request, equipe_id):
    """Tudo; com ?quadro=<id>, só aquele quadro; com ?versoes=1, só as marcas, sem abrir nenhum documento."""
    if not request.user.is_authenticated:
        return api_login()
    equipe = equipe_do_usuario(request.user, equipe_id)
    if "quadro" in request.GET:
        try:
            quadro = equipe.quadros.filter(id=UUID(request.GET["quadro"])).first()
        except ValueError:
            quadro = None
        if quadro is None:
            raise Http404
        return JsonResponse({"quadro": quadros_json(equipe, [quadro])[0]})
    planejador = contexto_equipe(request, equipe)["planejador"]
    if "versoes" in request.GET:
        return JsonResponse({"marca": comum(equipe, request.user, planejador)["marca"], "quadros": versoes_dos_quadros(equipe)})
    return JsonResponse(montar(equipe, request.user, planejador))
