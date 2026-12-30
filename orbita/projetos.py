from django import forms
from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.http import Http404, HttpResponseBadRequest, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from . import avanco as calculo
from .auditoria import Acao, Objeto, registrar
from .feriados import calendario_da_equipe
from .forms import ResponsavelField
from .models import Pessoa, Projeto, Quadro
from .tempo_real import avisar_quadro
from .views import contexto_equipe, equipe_do_usuario

CAMPOS_AUDITADOS = ("codigo", "titulo", "descricao", "prioridade", "estado")


class ProjetoForm(forms.ModelForm):
    responsavel = ResponsavelField(queryset=Pessoa.objects.none(), label="Responsável", required=False, empty_label="Sem responsável")

    class Meta:
        model = Projeto
        fields = ("codigo", "titulo", "descricao", "responsavel", "disciplina", "prioridade", "estado")
        widgets = {"descricao": forms.Textarea(attrs={"rows": 3})}
        help_texts = {"codigo": "Opcional. Se informado, não pode repetir dentro da equipe."}

    def __init__(self, *args, equipe, **kwargs):
        super().__init__(*args, **kwargs)
        self.equipe = equipe
        self.fields["responsavel"].queryset = Pessoa.objects.filter(participacoes__equipe=equipe).order_by("first_name", "id")
        self.fields["responsavel"].empty_label = "A definir"
        disciplina = self.fields["disciplina"]
        disciplina.choices = [(valor, nome if valor else "A definir") for valor, nome in disciplina.choices]

    def clean_codigo(self):
        codigo = self.cleaned_data["codigo"].strip()
        if codigo and Projeto.objects.filter(equipe=self.equipe, codigo=codigo).exclude(pk=self.instance.pk).exists():
            raise ValidationError("Já existe um projeto com esse código na equipe.")
        return codigo

    def clean_titulo(self):
        titulo = self.cleaned_data["titulo"].strip()
        if not titulo:
            raise ValidationError("Informe o título.")
        return titulo


def no_painel(request):
    """O painel lateral da Carteira pede o conteúdo por fetch com este cabeçalho."""
    return request.headers.get("X-Orbita-Painel") == "1"


def na_carteira(equipe, **params):
    from urllib.parse import urlencode
    return f"{reverse('carteira', args=[equipe.id])}?{urlencode(params)}"


def concluido(request, equipe, projeto):
    if no_painel(request):
        return JsonResponse({"ok": True, "projeto": str(projeto.id), "url": reverse("projeto", args=[projeto.id])})
    return redirect(na_carteira(equipe, projeto=projeto.id))


def tela(request, contexto, status=200):
    modelo = "orbita/projeto_painel.html" if no_painel(request) else "orbita/projeto_pagina.html"
    return render(request, modelo, contexto, status=status)


def instantaneo(projeto):
    return {campo: getattr(projeto, campo) for campo in CAMPOS_AUDITADOS} | {
        "responsavel_projeto": projeto.responsavel.first_name if projeto.responsavel_id else None,
        "disciplina_projeto": projeto.get_disciplina_display(),
    }


def resumo_do_projeto(quadros, status, calendario):
    """Consolida as tarefas dos quadros do projeto com a mesma regra do quadro (ids prefixados por quadro)."""
    tarefas, base = [], []
    for quadro in quadros:
        prefixo = f"{quadro.id}:"
        tarefas += [t | {"id": prefixo + t["id"], "pai": prefixo + t["pai"] if t.get("pai") else ""} for t in quadro.documento["tarefas"]]
        ultima = next(iter(quadro.linhas_base.all()), None)
        if ultima:
            base += [i | {"id": prefixo + i["id"], "pai": prefixo + i["pai"] if i.get("pai") else ""} for i in ultima.itens]
    return calculo.resumo([{k: v for k, v in t.items() if k != "predecessoras"} for t in tarefas], base or None, status,
                          calendario=calendario)


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def novo_projeto(request, equipe_id):
    enviando = request.method == "POST"
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, equipe_id, planejador=True, bloquear=enviando)
        if not enviando and not no_painel(request):
            return redirect(na_carteira(equipe, novo=1))
        form = ProjetoForm(request.POST if enviando else None, equipe=equipe)
        if enviando and form.is_valid():
            try:
                projeto = form.save(commit=False)
                projeto.equipe = equipe
                projeto.save()
            except IntegrityError:
                form.add_error("codigo", "Já existe um projeto com esse código na equipe.")
            else:
                registrar(equipe, request.user, Acao.CRIACAO, Objeto.PROJETO, projeto.id, projeto.titulo, depois=instantaneo(projeto))
                return concluido(request, equipe, projeto)
    return tela(request, contexto_equipe(request, equipe) | {"form": form, "projeto": None},
                status=400 if enviando and form.errors else 200)


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def projeto(request, projeto_id):
    enviando = request.method == "POST"
    acao = request.POST.get("acao")
    base = get_object_or_404(Projeto.objects.only("equipe_id"), id=projeto_id, equipe__membros__pessoa=request.user)
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, base.equipe_id, planejador=enviando, bloquear=enviando)
        projeto = get_object_or_404(equipe.projetos.select_related("responsavel"), id=projeto_id)
        projeto.visto_por = request.user
        if not enviando and not no_painel(request):
            return redirect(na_carteira(equipe, projeto=projeto.id))
        contexto = contexto_equipe(request, equipe)
        form, erros, status_http = None, [], 200
        if contexto["planejador"]:
            antes = instantaneo(projeto)
            if enviando and acao == "dados":
                form = ProjetoForm(request.POST, instance=projeto, equipe=equipe)
                if form.is_valid():
                    try:
                        form.save()
                    except IntegrityError:
                        form.add_error("codigo", "Já existe um projeto com esse código na equipe.")
                    else:
                        registrar(equipe, request.user, Acao.ALTERACAO, Objeto.PROJETO, projeto.id, projeto.titulo,
                                  antes=antes, depois=instantaneo(projeto))
                        return concluido(request, equipe, projeto)
                status_http = 400
            elif enviando and acao in ("vincular", "desvincular"):
                quadro = equipe.quadros.select_for_update().filter(pk__in=Quadro.objects.para(request.user, editar=True)).filter(id=request.POST.get("quadro")).first()
                if not quadro:
                    erros.append("Quadro não encontrado nesta equipe.")
                    status_http = 400
                else:
                    if acao == "vincular":
                        if quadro.projeto_id and quadro.projeto_id != projeto.id:
                            erros.append(f"Este quadro já pertence ao projeto “{quadro.projeto.titulo}”. Desvincule-o de lá primeiro.")
                            status_http = 409
                        else:
                            quadro.projeto = projeto
                    elif quadro.projeto_id == projeto.id:
                        quadro.projeto = None
                    if not erros:
                        quadro.revisao += 1
                        quadro.ultima_operacao = None
                        quadro.save(update_fields=["projeto", "revisao", "ultima_operacao", "modificado_em"])
                        avisar_quadro(quadro.pk, quadro.revisao)
                        registrar(equipe, request.user, Acao.ALTERACAO, Objeto.PROJETO, projeto.id, projeto.titulo, quadro=quadro,
                                  antes={"quadros_projeto": None if acao == "vincular" else quadro.documento["titulo"]},
                                  depois={"quadros_projeto": quadro.documento["titulo"] if acao == "vincular" else None})
                        return concluido(request, equipe, projeto)
            elif enviando:
                return HttpResponseBadRequest("Ação inválida.")
            if form is None:
                form = ProjetoForm(instance=projeto, equipe=equipe)
        elif enviando:
            raise Http404
        quadros = list(projeto.quadros.prefetch_related("linhas_base").order_by("documento__titulo", "id"))
        livres = list(equipe.quadros.filter(projeto__isnull=True).order_by("documento__titulo", "id"))
        status = timezone.localdate()
        resumo = resumo_do_projeto(quadros, status, calendario_da_equipe(equipe)) if quadros else None
    return tela(request, contexto | {
        "projeto": projeto, "form": form, "quadros": quadros, "livres": livres, "resumo": resumo,
        "status": status, "erros": erros,
    }, status_http)


def url_novo(equipe):
    return reverse("novo_projeto", args=[equipe.id])
