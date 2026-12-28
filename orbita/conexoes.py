"""O que um quadro lê dos outros da mesma equipe: tarefas conectadas, colunas espelhadas e painéis com vários quadros.

Nada é copiado: o quadro guarda só os identificadores, e os valores vêm da versão atual do outro quadro.
"""
from django.contrib.auth.decorators import login_required
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.urls import reverse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET

from .ajustes import MAX_QUADROS_PAINEL, uuid_ou_nada
from .models import Quadro
from .status import etiqueta, rotulos

FORA = {"conversa", "referencias", "predecessoras", "tipos_vinculo", "ref_externa", "ordem_planejada", "recorrencia", "proxima"}


def resumir(quadro_id, documento, ids=None):
    """O quadro com o que outra tela precisa dele; com `ids`, só essas tarefas."""
    return {
        "titulo": documento["titulo"], "url": reverse("quadro", args=[quadro_id]), "grupos": documento["grupos"],
        "colunas": (documento.get("layout") or {}).get("colunas", []),
        "tarefas": [{k: v for k, v in t.items() if k not in FORA} for t in documento["tarefas"] if ids is None or t["id"] in ids],
    }


def ligadas(valor):
    return [v for v in str(valor or "").split(",") if v]


def conexoes(quadro, colunas, pessoa):
    """{id do quadro: resumo} com as tarefas citadas nas colunas "Conectar tarefas"."""
    pedidos = {}
    for coluna in colunas:
        if coluna["tipo"] == "itens" and coluna.get("quadro"):
            ids = pedidos.setdefault(coluna["quadro"], set())
            for tarefa in quadro.documento["tarefas"]:
                ids.update(ligadas(tarefa.get("campos", {}).get(coluna["id"])))
    if not pedidos:
        return {}
    outros = Quadro.objects.para(pessoa).filter(equipe_id=quadro.equipe_id, id__in=pedidos).values_list("id", "documento")
    return {str(pk): resumir(pk, doc, pedidos[str(pk)]) for pk, doc in outros}


def quadro_do_usuario(request, quadro_id):
    return get_object_or_404(Quadro.objects.para(request.user), pk=quadro_id)


@never_cache
@login_required
@require_GET
def tarefas_para_conectar(request, quadro_id, outro_id):
    """As tarefas de outro quadro da equipe, para escolher quais conectar."""
    quadro = quadro_do_usuario(request, quadro_id)
    outro = get_object_or_404(Quadro.objects.para(request.user).filter(equipe_id=quadro.equipe_id), pk=outro_id)
    doc, nomes = outro.documento, rotulos(outro.documento)
    grupos, tarefas = {g["id"]: g["nome"] for g in doc["grupos"]}, {t["id"]: t["nome"] for t in doc["tarefas"]}
    return JsonResponse({
        "titulo": doc["titulo"], "colunas": (doc.get("layout") or {}).get("colunas", []),
        "tarefas": [{"id": t["id"], "nome": t["nome"], "grupo": grupos.get(t["grupo"], ""), "pai": tarefas.get(t.get("pai"), ""),
                     "status": nomes.get(etiqueta(t), "")} for t in doc["tarefas"]],
    })


@never_cache
@login_required
@require_GET
def dados_painel(request, quadro_id):
    """Os outros quadros de um painel. Quem não existe mais, ou saiu da equipe, fica de fora."""
    quadro = quadro_do_usuario(request, quadro_id)
    ids = {chave for bruto in request.GET.get("quadros", "").split(",")[:MAX_QUADROS_PAINEL] if (chave := uuid_ou_nada(bruto))}
    outros = Quadro.objects.para(request.user).filter(equipe_id=quadro.equipe_id, id__in=ids).exclude(pk=quadro.pk).values_list("id", "documento")
    return JsonResponse({"quadros": {str(pk): resumir(pk, doc) for pk, doc in outros}})
