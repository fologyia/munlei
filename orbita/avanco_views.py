"""Endereços antigos das telas de avanço: agora são abas do próprio quadro."""
from datetime import date

from django.contrib.auth.decorators import login_required
from django.shortcuts import get_object_or_404, redirect
from django.urls import reverse
from django.utils import timezone

from .models import Quadro


def data_de_status(valor):
    try:
        data = date.fromisoformat(valor or "")
        if data.year >= 100:
            return data
    except ValueError:
        pass
    return timezone.localdate()


def para_aba(request, quadro_id, visao):
    get_object_or_404(Quadro.objects.filter(equipe__membros__pessoa=request.user).only("id"), id=quadro_id)
    return redirect(reverse("quadro", args=[quadro_id], query={"visao": visao}))


@login_required
def avanco(request, quadro_id):
    return para_aba(request, quadro_id, "saude")


@login_required
def curva_s(request, quadro_id):
    return para_aba(request, quadro_id, "curva")
