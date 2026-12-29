"""API JSON do planejamento de um quadro: avanço, linha de base, caminho crítico e curva S.

Alimenta as colunas e abas interativas do quadro (site/js/planejamento-quadro.js).
"""
import json
from datetime import date
from decimal import Decimal

from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_POST

from . import avanco as calculo
from . import cpm
from .avanco_views import data_de_status
from .farol import farol
from .feriados import calendario_da_equipe, feriados_json
from .horas import resumo_horas
from .models import LinhaBase, MedicaoAvanco, Quadro
from .pendencias import resumo_pendencias
from .reprogramacoes import primeiros_terminos, resumo_reprogramacoes
from .vinculos_avanco import vinculos_json
from .vinculos_quadro import vinculos_do_quadro
from .views import contexto_equipe, equipe_do_usuario, pessoas_da_equipe


def numero(valor):
    return None if valor is None else round(float(valor), 2)


def rollup_json(r):
    return None if r is None else {"valor": numero(r.valor), "base": r.base, "motivo": r.motivo}


def registrar_medicao(quadro, autor_nome, data=None):
    """Fotografia do avanço real do dia; o replanejamento não reescreve medições anteriores."""
    data = data or timezone.localdate()
    ultima = quadro.linhas_base.first()
    real = calculo.resumo(quadro.documento["tarefas"], ultima.itens if ultima else None, data,
                          calendario=calendario_da_equipe(quadro.equipe))["real"]
    MedicaoAvanco.objects.update_or_create(quadro=quadro, data=data, defaults={
        "real": None if real.valor is None else round(real.valor, 2), "base": real.base or "",
        "versao_base": ultima.versao if ultima else None, "autor_nome": autor_nome[:60],
    })


def avanco_mudou(anterior, atual):
    def mapa(doc):
        return {t["id"]: (t["status"], t.get("avanco"), t.get("peso"), t.get("pai"), t.get("marco"), t.get("hh"), t.get("dias")) for t in (doc or {}).get("tarefas", [])}
    return mapa(anterior) != mapa(atual)


def montar(quadro, status, base=None, versao=None):
    tarefas, calendario = quadro.documento["tarefas"], calendario_da_equipe(quadro.equipe)
    versoes = list(quadro.linhas_base.all())
    escolhida = next((v for v in versoes if v.versao == versao), versoes[0] if versoes else None)
    itens = escolhida.itens if escolhida else None
    resumo = calculo.resumo(tarefas, itens, status, base, calendario)
    r = cpm.calcular(tarefas, calendario)
    consolidados = calculo.pacotes(tarefas, base, calendario, resumo["real"].base)
    curva = {"base": None, "previsto": [], "real": []}
    if itens:
        datados = [i for i in itens if i.get("inicio") and i.get("fim")]
        if datados:
            inicio = min(date.fromisoformat(i["inicio"]) for i in datados)
            fim = max(date.fromisoformat(i["fim"]) for i in datados)
            base_curva, serie = calculo.serie_prevista(itens, calculo.datas_da_serie(inicio, fim), base, calendario)
            curva["base"] = base_curva
            curva["previsto"] = [[d.isoformat(), numero(v)] for d, v in serie]
    hoje = timezone.localdate()
    curva["real"] = [[m.data.isoformat(), numero(m.real)] for m in quadro.medicoes.all() if m.data <= status]
    return {
        "status": status.isoformat(),
        "versoes": [{"versao": v.versao, "motivo": v.motivo, "autor": v.autor_nome, "criada_em": v.criada_em.isoformat()} for v in versoes],
        "linha_base": None if not escolhida else {
            "versao": escolhida.versao, "motivo": escolhida.motivo, "autor": escolhida.autor_nome,
            "criada_em": escolhida.criada_em.isoformat(),
            "itens": {i["id"]: {"inicio": i.get("inicio", ""), "fim": i.get("fim", "")} for i in escolhida.itens},
        },
        "resumo": {
            "real": rollup_json(resumo["real"]), "previsto": rollup_json(resumo["previsto"]),
            "desvio": numero(resumo["desvio"]), "prazo": resumo["prazo"], "escopo": resumo["escopo"],
            "saude": {"rotulo": resumo["saude"][0], "motivo": resumo["saude"][1]},
        },
        "avancos": {t["id"]: numero(calculo.avanco_da_tarefa(t)) for t in tarefas},
        "pacotes": {k: rollup_json(v) | {"valor": None if v.valor is None else float(round(v.valor, 1))}
                    for k, v in consolidados.items()},
        # como o farol, sempre para hoje e pela última linha de base, mesmo com outra data ou versão na tela
        "previstos": {k: v | {"valor": None if v["valor"] is None else int(v["valor"] + Decimal("0.5"))}
                      for k, v in calculo.previstos(tarefas, hoje, versoes[0].itens if versoes else None, primeiros_terminos(quadro),
                                                    consolidados, calendario).items()},
        "vinculos": vinculos_do_quadro(tarefas, calendario),
        "dependencias": quadro.dependencias,
        "cpm": {
            "erro": r.erro, "avisos": r.avisos, "caminhos": r.caminhos,
            "fim": r.fim_do_projeto.isoformat() if r.fim_do_projeto else None,
            "tarefas": {k: {
                "folga": n.folga, "critica": n.critica, "violada": n.violada,
                "cedo": [calendario.data_do_indice(min(n.es, n.ef)).isoformat(), calendario.data_do_indice(n.ef).isoformat()],
                "tarde": [calendario.data_do_indice(min(n.ls, n.lf)).isoformat(), calendario.data_do_indice(n.lf).isoformat()],
            } for k, n in r.nos.items()},
        },
        "curva": curva,
        "hh": resumo_horas(quadro),
        "feriados": feriados_json(quadro.equipe),
        # o farol olha sempre para hoje, mesmo com outra data de status
        "farol": {t["id"]: farol(t, hoje) for t in tarefas},
        "reprogramacoes": resumo_reprogramacoes(quadro),
        "pendencias": resumo_pendencias(quadro, hoje),
        "ligados": vinculos_json(quadro),
    }


@never_cache
@login_required
@require_GET
def api_planejamento(request, quadro_id):
    quadro = get_object_or_404(Quadro.objects.para(request.user), id=quadro_id)
    status = data_de_status(request.GET.get("status"))
    base = request.GET.get("base") if request.GET.get("base") in calculo.BASES else None
    try:
        versao = int(request.GET.get("versao") or 0) or None
    except ValueError:
        versao = None
    return JsonResponse(montar(quadro, status, base, versao))


@never_cache
@login_required
@require_POST
def api_linha_base(request, quadro_id):
    base = get_object_or_404(Quadro.objects.para(request.user).only("equipe_id"), id=quadro_id)
    try:
        dados = json.loads(request.body or "{}")
    except ValueError:
        return JsonResponse({"erro": "JSON inválido."}, status=400)
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, base.equipe_id, bloquear=True)
        if not contexto_equipe(request, equipe)["planejador"]:
            return JsonResponse({"erro": "Só o planejamento pode salvar a linha de base."}, status=403)
        quadro = get_object_or_404(equipe.quadros, id=quadro_id)
        motivo = str(dados.get("motivo") or "").strip()
        ultima = quadro.linhas_base.first()
        if ultima and not motivo:
            return JsonResponse({"erro": "Informe o motivo da nova versão da linha de base."}, status=400)
        if len(motivo) > 240:
            return JsonResponse({"erro": "O motivo deve ter até 240 caracteres."}, status=400)
        if not quadro.documento["tarefas"]:
            return JsonResponse({"erro": "Adicione tarefas antes de salvar a linha de base."}, status=400)
        nomes = {p["id"]: p["nome"] for p in pessoas_da_equipe(equipe)}
        LinhaBase.objects.create(
            quadro=quadro, versao=(ultima.versao + 1) if ultima else 1, motivo=motivo or "Linha de base inicial",
            autor=request.user, autor_nome=nomes.get(str(request.user.id), request.user.first_name)[:60],
            itens=calculo.instantaneo(quadro.documento["tarefas"]),
        )
    return JsonResponse(montar(quadro, timezone.localdate()), status=201)
