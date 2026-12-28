"""Feriados da equipe: as indisponibilidades cadastradas para toda a equipe.

São os mesmos registros da tela Capacidade. Folgas de uma pessoa não entram no calendário do cronograma.
"""
import json
from datetime import timedelta

from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_POST

from .auditoria import Acao, Objeto, registrar
from .cronogramas import Calendario
from .models import Quadro
from .views import contexto_equipe, equipe_do_usuario


def feriados_da_equipe(equipe):
    return equipe.indisponibilidades.filter(membro__isnull=True).order_by("inicio", "id")


def calendario_da_equipe(equipe):
    return Calendario(
        inicio + timedelta(days=i)
        for inicio, fim in feriados_da_equipe(equipe).values_list("inicio", "fim")
        for i in range((fim - inicio).days + 1)
    )


def feriados_json(equipe):
    return [
        {"id": f.id, "nome": f.nome, "inicio": f.inicio.isoformat(), "fim": f.fim.isoformat()}
        for f in feriados_da_equipe(equipe)
    ]


@never_cache
@login_required
@require_POST
def api_feriados(request, quadro_id):
    """Cadastra ({nome, inicio, fim}) ou remove ({remover: id}) um feriado pelo Gantt do quadro."""
    from .capacidade import AusenciaForm, dados_ausencia
    from .planejamento_api import montar  # evita import circular

    base = get_object_or_404(Quadro.objects.filter(equipe__membros__pessoa=request.user).only("equipe_id"), id=quadro_id)
    try:
        dados = json.loads(request.body or "{}")
    except ValueError:
        dados = None
    if not isinstance(dados, dict):
        return JsonResponse({"erro": "JSON inválido."}, status=400)
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, base.equipe_id, bloquear=True)
        if not contexto_equipe(request, equipe)["planejador"]:
            return JsonResponse({"erro": "Só o planejamento pode mudar os feriados."}, status=403)
        quadro = get_object_or_404(equipe.quadros, id=quadro_id)
        if "remover" in dados:
            chave = dados["remover"]
            feriado = feriados_da_equipe(equipe).filter(id=chave).first() if type(chave) is int and 0 < chave < 2**63 else None
            if not feriado:
                return JsonResponse({"erro": "Este feriado não existe mais."}, status=404)
            registrar(equipe, request.user, Acao.EXCLUSAO, Objeto.AUSENCIA, feriado.id, feriado.nome, antes=dados_ausencia(feriado))
            feriado.delete()
        else:
            inicio = dados.get("inicio")
            campos = {"nome": dados.get("nome"), "inicio": inicio, "fim": dados.get("fim") or inicio}
            form = AusenciaForm({campo: str(valor or "") for campo, valor in campos.items()}, membros=equipe.membros.none())
            if not form.is_valid():
                return JsonResponse({"erro": " ".join(dict.fromkeys(e for erros in form.errors.values() for e in erros))}, status=400)
            if not feriados_da_equipe(equipe).filter(**form.cleaned_data).exists():
                feriado = equipe.indisponibilidades.create(**form.cleaned_data)
                registrar(equipe, request.user, Acao.CRIACAO, Objeto.AUSENCIA, feriado.id, feriado.nome, depois=dados_ausencia(feriado))
    return JsonResponse(montar(quadro, timezone.localdate()))
