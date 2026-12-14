from django import forms
from django.contrib.auth.decorators import login_required
from django.core.paginator import Paginator
from django.db import transaction
from django.http import JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from .auditoria import Acao, Objeto, registrar
from .models import Equipe, Notificacao
from .views import avisos_pendentes, contexto_equipe, equipe_do_usuario


class AutomacoesForm(forms.ModelForm):
    class Meta:
        model = Equipe
        fields = ("avisar_atribuicao", "avisar_bloqueio", "avisar_prazo", "antecedencia_prazo")
        labels = {
            "avisar_atribuicao": "Avisar o responsável quando receber uma tarefa",
            "avisar_bloqueio": "Avisar planejamento e administração quando uma tarefa ficar parada",
            "avisar_prazo": "Avisar o responsável sobre prazos próximos e vencidos",
            "antecedencia_prazo": "Antecedência em dias corridos",
        }


def avisos_do_usuario(request, equipe):
    return Notificacao.objects.filter(destinatario__equipe=equipe, destinatario__pessoa=request.user)


@never_cache
@login_required
@require_GET
def notificacoes(request, equipe_id):
    equipe = equipe_do_usuario(request.user, equipe_id)
    avisos = avisos_do_usuario(request, equipe).select_related("quadro").order_by("-criada_em", "-id")
    apenas_pendentes = request.GET.get("pendentes") == "1"
    if apenas_pendentes:
        avisos = avisos.filter(lida_em__isnull=True)
    pagina = Paginator(avisos, 25).get_page(request.GET.get("pagina"))
    return render(request, "orbita/notificacoes.html", contexto_equipe(request, equipe) | {
        "pagina": pagina, "apenas_pendentes": apenas_pendentes,
    })


@never_cache
@login_required
@require_GET
def contar_notificacoes(request, equipe_id):
    equipe = equipe_do_usuario(request.user, equipe_id)
    return JsonResponse({"pendentes": avisos_pendentes(equipe, request.user)})


@never_cache
@login_required
@require_POST
def marcar_notificacao(request, equipe_id, aviso_id=None):
    equipe = equipe_do_usuario(request.user, equipe_id)
    avisos = avisos_do_usuario(request, equipe)
    if aviso_id is not None:
        aviso = get_object_or_404(avisos, id=aviso_id)
        avisos = avisos.filter(id=aviso.id)
    avisos.filter(lida_em__isnull=True).update(lida_em=timezone.now())
    return redirect("notificacoes", equipe.id)


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def automacoes(request, equipe_id):
    enviando = request.method == "POST"
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, equipe_id, administrador=True, bloquear=enviando)
        campos = AutomacoesForm.Meta.fields
        antes = {campo: getattr(equipe, campo) for campo in campos}
        form = AutomacoesForm(request.POST if enviando else None, instance=equipe, label_suffix="")
        if enviando and form.is_valid():
            depois = {campo: form.cleaned_data[campo] for campo in campos}
            if antes != depois:
                form.save(commit=False).save(update_fields=campos)
                registrar(equipe, request.user, Acao.ALTERACAO, Objeto.CONFIG, equipe.id,
                          "Automações de notificações", antes=antes, depois=depois)
            return redirect("automacoes", equipe.id)
    return render(request, "orbita/automacoes.html", contexto_equipe(request, equipe) | {"form": form})
