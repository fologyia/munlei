from datetime import timedelta

from django import forms
from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.core.paginator import Paginator
from django.db import transaction
from django.db.models import Q
from django.shortcuts import redirect, render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_http_methods

from .auditoria import Acao, CAMPOS, Objeto, formatar_valor
from .graficos import FORMATOS, GRAFICOS_INICIAIS, LIMITE_GRAFICOS, METRICAS, alterar_graficos, dados_dos_graficos
from .metricas import inicio_do_dia, painel_da_equipe
from .models import Quadro
from .views import contexto_equipe, equipe_do_usuario

OBJETOS_TRABALHO = (Objeto.QUADRO, Objeto.GRUPO, Objeto.TAREFA, Objeto.MOLDE, Objeto.ARQUIVO)


def pessoas_da_atividade(equipe):
    nomes = {str(pessoa): nome for pessoa, nome in equipe.eventos.filter(objeto=Objeto.MEMBRO, acao=Acao.EXCLUSAO)
             .order_by("id").values_list("alvo_id", "alvo_nome")}
    nomes.update((str(pessoa), nome) for pessoa, nome in equipe.membros.values_list("pessoa_id", "pessoa__first_name"))
    return nomes


def opcoes_de_pessoas(nomes):
    return [("", "Todas"), *sorted(nomes.items(), key=lambda item: item[1].casefold())]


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


class FiltroAuditoria(FiltroPeriodo):
    autor = forms.ChoiceField(required=False, label="Autor")
    objeto = forms.ChoiceField(required=False, label="Registro", choices=[("", "Todos os registros"), *Objeto.choices])
    acao = forms.ChoiceField(required=False, label="Ação", choices=[("", "Todas as ações"), *Acao.choices])

    def __init__(self, dados, equipe, hoje):
        super().__init__(dados, equipe, hoje)
        autores = equipe.eventos.values_list("autor_id", "autor_nome", "autor_email").order_by(
            "autor_nome", "autor_email", "autor_id"
        ).distinct()
        opcoes = {identificador: f"{nome} · {email}" for identificador, nome, email in autores}
        self.fields["autor"].choices = [("", "Todos os autores"), *opcoes.items()]


class FiltroAtividade(FiltroPeriodo):
    pessoa = forms.ChoiceField(required=False, label="Pessoa")
    objeto = forms.ChoiceField(required=False, label="Registro", choices=[
        ("", "Todos"), *((objeto.value, objeto.label) for objeto in OBJETOS_TRABALHO),
    ])
    acao = forms.ChoiceField(required=False, label="Ação", choices=[
        ("", "Todas"), (Acao.CRIACAO, "Criação"), (Acao.ALTERACAO, "Alteração"),
        (Acao.IMPORTACAO, "Importação"), (Acao.EXCLUSAO, "Exclusão"), ("restaurada", "Exclusão desfeita"),
    ])
    busca = forms.CharField(required=False, max_length=120, label="Pesquisar", widget=forms.TextInput(
        attrs={"type": "search", "placeholder": "Buscar…", "aria-label": "Pesquisar item, quadro ou autor", "autocomplete": "off"},
    ))
    field_order = ("busca", "quadro", "pessoa", "objeto", "acao", "inicio", "fim")

    def __init__(self, dados, equipe, hoje):
        super().__init__(dados, equipe, hoje)
        self.fields["quadro"].empty_label = "Todos"
        self.fields["pessoa"].choices = opcoes_de_pessoas(pessoas_da_atividade(equipe))


def eventos_do_periodo(eventos, dados):
    eventos = eventos.order_by("-ocorrido_em", "-id")
    if dados["quadro"]:
        eventos = eventos.filter(quadro_id=dados["quadro"].id)
    if dados["inicio"]:
        eventos = eventos.filter(ocorrido_em__gte=inicio_do_dia(dados["inicio"]))
    if dados["fim"]:
        eventos = eventos.filter(ocorrido_em__lt=inicio_do_dia(dados["fim"] + timedelta(days=1)))
    return eventos


def lista_de_eventos(request, eventos):
    pagina = Paginator(eventos, 25).get_page(request.GET.get("pagina"))
    for evento in pagina:
        evento.detalhes = [
            (CAMPOS.get(campo, campo), formatar_valor(campo, valores["antes"]), formatar_valor(campo, valores["depois"]))
            for campo, valores in evento.mudancas.items()
        ]
    filtros = request.GET.copy()
    filtros.pop("pagina", None)
    return {"pagina": pagina, "filtros": filtros.urlencode()}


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


@never_cache
@login_required
@require_GET
def auditoria(request, equipe_id):
    equipe = equipe_do_usuario(request.user, equipe_id, administrador=True)
    form = FiltroAuditoria(request.GET, equipe, timezone.localdate())
    eventos = equipe.eventos.none()
    if form.is_valid():
        dados = form.cleaned_data
        eventos = eventos_do_periodo(equipe.eventos, dados)
        for campo in ("autor", "objeto", "acao"):
            if valor := dados[campo]:
                eventos = eventos.filter(**{"autor_id" if campo == "autor" else campo: valor})

    return render(request, "orbita/auditoria.html", contexto_equipe(request, equipe) | {
        "mostrar_email": True, "form": form, **lista_de_eventos(request, eventos),
    })


@never_cache
@login_required
@require_GET
def atividade(request, equipe_id):
    equipe = equipe_do_usuario(request.user, equipe_id)
    form = FiltroAtividade(request.GET, equipe, timezone.localdate())
    eventos = equipe.eventos.none()
    if form.is_valid():
        dados = form.cleaned_data
        eventos = eventos_do_periodo(equipe.eventos.filter(objeto__in=OBJETOS_TRABALHO), dados)
        if busca := dados["busca"]:
            eventos = eventos.filter(Q(alvo_nome__icontains=busca) | Q(quadro_nome__icontains=busca)
                                     | Q(autor_nome__icontains=busca))
        if objeto := dados["objeto"]:
            eventos = eventos.filter(objeto=objeto)
        if (acao := dados["acao"]) == "restaurada":
            eventos = eventos.filter(contexto__restaurada=True)
        elif acao:
            eventos = eventos.filter(acao=acao, contexto__restaurada__isnull=True)
        if pessoa := dados["pessoa"]:
            eventos = eventos.filter(
                Q(autor_id=pessoa)
                | Q(contexto__responsavel__id=pessoa)
                | Q(contexto__responsavel_anterior__id=pessoa)
                | Q(mudancas__pessoa__antes__id=pessoa)
                | Q(mudancas__pessoa__depois__id=pessoa)
            )
    contexto = contexto_equipe(request, equipe)
    lista = lista_de_eventos(request, eventos)
    quadros = {q["id"] for q in contexto["quadros_equipe"]}
    for evento in lista["pagina"]:
        evento.dia = timezone.localdate(evento.ocorrido_em)
        if evento.quadro_id in quadros:
            evento.url_quadro = reverse("quadro", args=[evento.quadro_id])
            if evento.objeto == Objeto.TAREFA and evento.acao != Acao.EXCLUSAO:
                evento.url_tarefa = reverse("quadro", args=[evento.quadro_id],
                                            query={"tarefa": evento.alvo_id, "aba": "campos"})
    return render(request, "orbita/atividade.html", contexto | lista | {
        "form": form, "hoje": form.hoje, "ontem": form.hoje - timedelta(days=1),
    })
