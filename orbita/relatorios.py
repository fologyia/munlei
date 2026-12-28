from datetime import timedelta

from django import forms
from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.shortcuts import redirect, render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_http_methods

from .graficos import FORMATOS, GRAFICOS_INICIAIS, LIMITE_GRAFICOS, METRICAS, alterar_graficos, dados_dos_graficos
from .metricas import painel_da_equipe
from .models import Quadro
from .views import contexto_equipe, equipe_do_usuario


class FiltroQuadro(forms.ModelChoiceField):
    def label_from_instance(self, quadro):
        return quadro.documento["titulo"]


class FiltroPeriodo(forms.Form):
    quadro = FiltroQuadro(queryset=Quadro.objects.none(), required=False, empty_label="Todos os quadros", label="Quadro")
    inicio = forms.DateField(required=False, label="De", widget=forms.DateInput(attrs={"type": "date"}, format="%Y-%m-%d"))
    fim = forms.DateField(required=False, label="Até", widget=forms.DateInput(attrs={"type": "date"}, format="%Y-%m-%d"))

    def __init__(self, dados, equipe, hoje):
        super().__init__(dados, label_suffix="")
        self.hoje = hoje
        self.fields["quadro"].queryset = equipe.quadros.order_by("documento__titulo", "id")
        for campo in ("inicio", "fim"):
            self.fields[campo].widget.attrs["max"] = hoje.isoformat()

    def clean(self):
        dados = super().clean()
        inicio, fim = dados.get("inicio"), dados.get("fim")
        if inicio and inicio > self.hoje:
            self.add_error("inicio", "Informe uma data até hoje.")
        if fim and fim > self.hoje:
            self.add_error("fim", "Informe uma data até hoje.")
        elif inicio and fim and fim < inicio:
            self.add_error("fim", "A data final deve ser igual ou posterior à data inicial.")
        return dados


class FiltroMetricas(FiltroPeriodo):
    def __init__(self, dados, equipe, hoje):
        dados = dados.copy()
        dados.setdefault("inicio", (hoje - timedelta(days=29)).isoformat())
        dados.setdefault("fim", hoje.isoformat())
        super().__init__(dados, equipe, hoje)
        self.fields["inicio"].required = self.fields["fim"].required = True

    def clean(self):
        dados = super().clean()
        inicio, fim = dados.get("inicio"), dados.get("fim")
        if inicio and fim and (fim - inicio).days >= 366:
            self.add_error("fim", "Escolha um período de até 366 dias.")
        return dados


def contexto_metricas(request, equipe):
    filtros = {campo: request.GET[campo] for campo in ("quadro", "inicio", "fim") if campo in request.GET}
    hoje = timezone.localdate()
    form = FiltroMetricas(filtros, equipe, hoje)
    painel = painel_da_equipe(equipe, **form.cleaned_data, hoje=hoje) if form.is_valid() else None
    return contexto_equipe(request, equipe) | {
        "form": form, "painel": painel,
        "url_metricas": reverse("metricas", args=[equipe.id], query=filtros),
        "url_graficos": reverse("graficos", args=[equipe.id], query=filtros),
    }


@never_cache
@login_required
@require_GET
def metricas(request, equipe_id):
    equipe = equipe_do_usuario(request.user, equipe_id, administrador=True)
    return render(request, "orbita/metricas.html", contexto_metricas(request, equipe))


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def graficos(request, equipe_id):
    erro = None
    if request.method == "POST":
        with transaction.atomic():
            equipe = equipe_do_usuario(request.user, equipe_id, administrador=True, bloquear=True)
            membro = equipe.membros.get(pessoa=request.user)
            disposicao = membro.graficos if membro.graficos is not None else GRAFICOS_INICIAIS
            try:
                atualizada, alvo = alterar_graficos(disposicao, request.POST)
            except ValidationError as problema:
                erro = problema.messages[0]
            else:
                if atualizada != disposicao:
                    membro.graficos = atualizada
                    membro.save(update_fields=["graficos"])
                filtros = {campo: request.GET[campo] for campo in ("quadro", "inicio", "fim") if campo in request.GET}
                return redirect(reverse("graficos", args=[equipe.id], query=filtros,
                                        fragment=f"grafico-{alvo}" if alvo else "personalizar-graficos"))
    else:
        equipe = equipe_do_usuario(request.user, equipe_id, administrador=True)
        disposicao = equipe.membros.get(pessoa=request.user).graficos
        if disposicao is None:
            disposicao = GRAFICOS_INICIAIS

    contexto = contexto_metricas(request, equipe)
    return render(request, "orbita/graficos.html", contexto | {
        "graficos": dados_dos_graficos(disposicao, contexto["painel"]) if contexto["painel"] else [],
        "formatos": FORMATOS,
        "metricas": METRICAS,
        "limite_atingido": len(disposicao) >= LIMITE_GRAFICOS,
        "erro": erro,
    }, status=400 if erro else 200)
