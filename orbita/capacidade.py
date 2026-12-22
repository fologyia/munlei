from datetime import date, timedelta
from decimal import Decimal

from django import forms
from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.db.models import Sum
from django.http import HttpResponseBadRequest
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_http_methods

from .auditoria import Acao, Objeto, registrar
from .documentos import responsaveis_da_tarefa
from .feriados import calendario_da_equipe
from .models import Apontamento, Indisponibilidade, Membro
from .views import contexto_equipe, equipe_do_usuario
from .status import encerrada

HORAS_POR_DIA_ESTIMADO = 8
DISCIPLINAS = dict(Membro.Disciplina.choices) | {"": "Sem disciplina"}


class FiltroCapacidade(forms.Form):
    semana = forms.DateField(label="Semana de", widget=forms.DateInput(format="%Y-%m-%d", attrs={"type": "date"}))
    disciplina = forms.ChoiceField(label="Disciplina", required=False,
                                   choices=[("", "Todas as disciplinas"), *Membro.Disciplina.choices, ("sem", "Sem disciplina")])

    def clean_semana(self):
        dia = self.cleaned_data["semana"]
        semana = dia - timedelta(days=dia.weekday())
        if not 100 <= semana.year <= 9998:
            raise forms.ValidationError("Escolha uma semana entre os anos 0100 e 9998.")
        return semana


class PerfilCapacidade(forms.ModelForm):
    class Meta:
        model = Membro
        fields = ("disciplina", "horas_semanais")
        labels = {"horas_semanais": "Horas disponíveis por semana"}


class PessoaDaEquipe(forms.ModelChoiceField):
    def label_from_instance(self, membro):
        return membro.pessoa.first_name


class AusenciaForm(forms.ModelForm):
    membro = PessoaDaEquipe(queryset=Membro.objects.none(), required=False,
                            label="Pessoa", empty_label="Toda a equipe")

    class Meta:
        model = Indisponibilidade
        fields = ("membro", "nome", "inicio", "fim")
        labels = {"nome": "Descrição", "inicio": "Início", "fim": "Fim"}
        widgets = {campo: forms.DateInput(format="%Y-%m-%d", attrs={"type": "date"}) for campo in ("inicio", "fim")}

    def __init__(self, *args, membros, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["membro"].queryset = membros

    def clean(self):
        dados = super().clean()
        inicio, fim = dados.get("inicio"), dados.get("fim")
        if inicio and fim and not dados.get("membro") and (fim - inicio).days > 366:
            self.add_error("fim", "Um período para toda a equipe pode ter até um ano.")
        if inicio and fim and inicio > fim:
            self.add_error("fim", "O fim precisa ser igual ou posterior ao início.")
        return dados


def resumo_linha(linha):
    planejadas, capacidade = linha["planejadas"], linha["capacidade"]
    linha["excesso"] = max(planejadas - capacidade, Decimal(0))
    linha["barra"] = min(100, round(100 * planejadas / capacidade)) if capacidade else (100 if planejadas else 0)
    return linha


def calcular_capacidade(equipe, semana, disciplina=""):
    dias = [semana + timedelta(days=deslocamento) for deslocamento in range(5)]
    membros = list(equipe.membros.select_related("pessoa").order_by("pessoa__first_name", "pessoa_id"))
    ausencias = equipe.indisponibilidades.filter(inicio__lte=dias[-1], fim__gte=dias[0])
    ausentes = {}
    for ausencia in ausencias:
        ausentes.setdefault(ausencia.membro_id, set()).update(dia for dia in dias if ausencia.inicio <= dia <= ausencia.fim)
    dias_gerais = ausentes.get(None, set())
    pessoas = {
        str(membro.pessoa_id): {
            "nome": membro.pessoa.first_name,
            "disciplina": membro.disciplina,
            "nome_disciplina": DISCIPLINAS[membro.disciplina],
            "capacidade": membro.horas_semanais * (5 - len(dias_gerais | ausentes.get(membro.id, set()))) / 5,
            "planejadas": Decimal(0),
            "apontadas": Decimal(0),
            "tarefas": 0,
            "sem_cronograma": 0,
            "conflitos": 0,
        }
        for membro in membros
    }
    dias_ausentes = {str(membro.pessoa_id): dias_gerais | ausentes.get(membro.id, set()) for membro in membros}

    calendario = calendario_da_equipe(equipe)
    sem_responsavel = 0
    for documento in equipe.quadros.values_list("documento", flat=True).iterator():
        pais = {tarefa.get("pai") for tarefa in documento["tarefas"]}
        for tarefa in documento["tarefas"]:
            # o trabalho está nos subitens: contar também a tarefa principal duplicaria a carga
            if encerrada(tarefa) or tarefa["id"] in pais or tarefa.get("marco"):
                continue
            # HH planejadas são divididas entre os responsáveis; sem HH, vale a estimativa em dias do primeiro
            hh = tarefa.get("hh")
            chaves = [c for c in (responsaveis_da_tarefa(tarefa) if hh else [tarefa["pessoa"]]) if c in pessoas]
            if not chaves:
                sem_responsavel += 1
                continue
            inicio, fim = tarefa["inicio"], tarefa["fim"]
            total_dias = calendario.dias_uteis(inicio, fim)
            if not total_dias:
                for chave in chaves:
                    pessoas[chave]["sem_cronograma"] += 1
                continue
            agendados = {dia for dia in dias if calendario.util(dia) and inicio <= dia.isoformat() <= fim}
            if agendados:
                estimativa = Decimal(str(hh or tarefa.get("dias", total_dias) * HORAS_POR_DIA_ESTIMADO))
                for chave in chaves:
                    pessoa = pessoas[chave]
                    pessoa["planejadas"] += estimativa * len(agendados) / (total_dias * len(chaves))
                    pessoa["tarefas"] += 1
                    pessoa["conflitos"] += bool(agendados & dias_ausentes[chave])

    apontadas = Apontamento.objects.filter(quadro__equipe=equipe, data__range=(semana, semana + timedelta(days=6)))
    for linha in apontadas.order_by().values("pessoa_id").annotate(total=Sum("horas")):
        if str(linha["pessoa_id"]) in pessoas:
            pessoas[str(linha["pessoa_id"])]["apontadas"] = linha["total"]

    departamentos = {}
    pessoas_filtradas = []
    for pessoa in pessoas.values():
        chave = pessoa["disciplina"]
        if disciplina and disciplina != (chave or "sem"):
            continue
        departamento = departamentos.setdefault(chave, {
            "nome": pessoa["nome_disciplina"], "capacidade": Decimal(0), "planejadas": Decimal(0), "pessoas": 0,
        })
        departamento["capacidade"] += pessoa["capacidade"]
        departamento["planejadas"] += pessoa["planejadas"]
        departamento["pessoas"] += 1
        pessoas_filtradas.append(resumo_linha(pessoa))
    return {
        "pessoas": pessoas_filtradas,
        "disciplinas": [resumo_linha(dep) for dep in sorted(departamentos.values(), key=lambda dep: dep["nome"])],
        "sem_cronograma": sum(pessoa["sem_cronograma"] for pessoa in pessoas_filtradas),
        "sem_responsavel": sem_responsavel,
        "filtrando_disciplina": bool(disciplina),
    }


@never_cache
@login_required
@require_GET
def capacidade(request, equipe_id):
    equipe = equipe_do_usuario(request.user, equipe_id, planejador=True)
    filtros = request.GET.copy()
    filtros.setdefault("semana", timezone.localdate().isoformat())
    form = FiltroCapacidade(filtros, label_suffix="")
    contexto = contexto_equipe(request, equipe) | {"form": form}
    if form.is_valid():
        semana, disciplina = form.cleaned_data["semana"], form.cleaned_data["disciplina"]

        def url_semana(delta):
            return reverse("capacidade", args=[equipe.id], query={"semana": semana + timedelta(days=delta), "disciplina": disciplina})

        contexto.update(calcular_capacidade(equipe, semana, disciplina), semana=semana,
                        fim_semana=semana + timedelta(days=4),
                        semana_anterior=url_semana(-7) if semana - timedelta(days=7) >= date(100, 1, 1) else "",
                        semana_seguinte=url_semana(7) if semana + timedelta(days=7) <= date(9998, 12, 31) else "")
    return render(request, "orbita/capacidade.html", contexto)


def dados_perfil(membro):
    return {"disciplina": DISCIPLINAS[membro.disciplina], "horas_semanais": str(membro.horas_semanais)}


def dados_ausencia(ausencia):
    return {"pessoa_ausencia": ausencia.membro.pessoa.first_name if ausencia.membro else "Toda a equipe",
            "inicio": ausencia.inicio.isoformat(), "fim": ausencia.fim.isoformat()}


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def configurar_capacidade(request, equipe_id):
    enviando = request.method == "POST"
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, equipe_id, planejador=True, bloquear=enviando)
        membros = equipe.membros.select_related("pessoa").order_by("pessoa__first_name", "pessoa_id")
        selecao = request.GET.get("membro")
        if selecao and (not selecao.isdecimal() or len(selecao) > 18):
            return HttpResponseBadRequest("Pessoa inválida.")
        membro = get_object_or_404(membros, id=selecao) if selecao else membros.first()
        acao = request.POST.get("acao")
        antes = dados_perfil(membro)
        perfil = PerfilCapacidade(request.POST if acao == "perfil" else None, instance=membro, label_suffix="")
        ausencia_form = AusenciaForm(request.POST if acao == "ausencia" else None, membros=membros, label_suffix="")
        if enviando:
            destino = reverse("configurar_capacidade", args=[equipe.id], query={"membro": membro.id})
            if acao == "perfil":
                if perfil.is_valid():
                    membro = perfil.save(commit=False)
                    depois = dados_perfil(membro)
                    if antes != depois:
                        membro.save(update_fields=["disciplina", "horas_semanais"])
                        registrar(equipe, request.user, Acao.ALTERACAO, Objeto.MEMBRO, membro.pessoa_id,
                                  membro.pessoa.first_name, antes=antes, depois=depois)
                    return redirect(destino)
            elif acao == "ausencia":
                if ausencia_form.is_valid():
                    ausencia, criada = equipe.indisponibilidades.get_or_create(**ausencia_form.cleaned_data)
                    if criada:
                        registrar(equipe, request.user, Acao.CRIACAO, Objeto.AUSENCIA, ausencia.id,
                                  ausencia.nome, depois=dados_ausencia(ausencia))
                    return redirect(destino)
            elif acao == "remover":
                chave = request.POST.get("ausencia", "")
                if not chave.isdecimal() or len(chave) > 18:
                    return HttpResponseBadRequest("Indisponibilidade inválida.")
                ausencia = get_object_or_404(equipe.indisponibilidades.select_related("membro__pessoa"), id=chave)
                registrar(equipe, request.user, Acao.EXCLUSAO, Objeto.AUSENCIA, ausencia.id,
                          ausencia.nome, antes=dados_ausencia(ausencia))
                ausencia.delete()
                return redirect(destino)
            else:
                return HttpResponseBadRequest("Ação inválida.")

    ausencias = equipe.indisponibilidades.select_related("membro__pessoa").order_by("-fim", "id")
    return render(request, "orbita/configurar_capacidade.html", contexto_equipe(request, equipe) | {
        "membros": membros, "membro": membro, "perfil": perfil, "ausencia_form": ausencia_form, "ausencias": ausencias,
    })
