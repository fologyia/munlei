from uuid import UUID, uuid4

from django import forms
from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import Http404
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from .documentos import CARGOS, MAX_DIAS, validar_documento
from .forms import ResponsavelField
from .models import Pessoa
from .quadros import salvar_documento
from .views import contexto_equipe, equipe_do_usuario, pessoas_da_equipe


class AtribuicaoForm(forms.Form):
    operacao = forms.UUIDField(widget=forms.HiddenInput)
    nome = forms.CharField(label="Nome da tarefa", max_length=120)
    grupo = forms.ChoiceField(label="Etapa")
    pessoa = ResponsavelField(label="Responsável", queryset=Pessoa.objects.none(), empty_label="Selecione uma pessoa")
    cargo = forms.ChoiceField(label="Cargo da tarefa", choices=[("", "Sem cargo definido"), *CARGOS.items()], required=False)
    dias = forms.IntegerField(label="Dias úteis estimados (opcional)", min_value=1, max_value=MAX_DIAS, required=False)
    prazo = forms.DateField(label="Prazo (opcional)", required=False,
                            widget=forms.DateInput(format="%Y-%m-%d", attrs={"type": "date"}))

    def __init__(self, *args, grupos, membros, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["grupo"].choices = [(grupo["id"], grupo["nome"]) for grupo in grupos]
        self.fields["pessoa"].queryset = membros

    def clean_prazo(self):
        prazo = self.cleaned_data["prazo"]
        if prazo and prazo.year < 100:
            raise forms.ValidationError("Escolha uma data a partir do ano 0100.")
        return prazo


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def planejar_tarefas(request, equipe_id):
    enviando = request.method == "POST"
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, equipe_id, planejador=True, bloquear=enviando)
        quadros = equipe.quadros.order_by("documento__titulo", "id")
        chave = request.GET.get("quadro")
        if chave:
            try:
                identificador = UUID(chave)
            except ValueError:
                raise Http404 from None
            quadro = get_object_or_404(quadros, id=identificador)
        elif enviando:
            raise Http404
        else:
            quadro = quadros.first()

        form = None
        confirmacao = None
        if quadro:
            anterior = quadro.documento
            membros = Pessoa.objects.filter(participacoes__equipe=equipe).order_by("first_name", "id")
            form = AtribuicaoForm(
                request.POST if enviando else None, grupos=anterior["grupos"], membros=membros,
                initial={"operacao": uuid4()}, label_suffix="",
            )
            if enviando and form.is_valid():
                dados = form.cleaned_data
                tarefa_id = dados["operacao"].hex
                if not any(tarefa["id"] == tarefa_id for tarefa in anterior["tarefas"]):
                    tarefa = {
                        "id": tarefa_id, "grupo": dados["grupo"], "nome": dados["nome"],
                        "pessoa": str(dados["pessoa"].id), "status": "nao", "cargo": dados["cargo"],
                        "dias": dados["dias"], "prazo": dados["prazo"].isoformat() if dados["prazo"] else "",
                    }
                    pessoas = {p["id"]: p["nome"] for p in pessoas_da_equipe(equipe)}
                    try:
                        documento = validar_documento(anterior | {"tarefas": [*anterior["tarefas"], tarefa]}, pessoas)
                    except ValidationError as erro:
                        form.add_error(None, erro)
                    else:
                        salvar_documento(quadro, documento, request.user, pessoas)
                if not form.errors:
                    return redirect(reverse("planejar_tarefas", args=[equipe.id], query={"quadro": quadro.id, "tarefa": tarefa_id}))
            elif not enviando:
                tarefa_id = request.GET.get("tarefa")
                tarefa = next((item for item in anterior["tarefas"] if item["id"] == tarefa_id), None)
                if tarefa and tarefa["pessoa"]:
                    responsavel = membros.filter(id=tarefa["pessoa"]).first()
                    if responsavel:
                        confirmacao = {"nome": tarefa["nome"], "responsavel": responsavel.first_name}

    return render(request, "orbita/planejar_tarefas.html", contexto_equipe(request, equipe) | {
        "quadros": quadros, "quadro_selecionado": quadro, "form": form, "confirmacao": confirmacao,
    })
