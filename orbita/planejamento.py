from copy import deepcopy
from json import dumps
from uuid import UUID, uuid4

from django import forms
from django.contrib.auth.decorators import login_required
from django.core.signing import Signer
from django.db import transaction
from django.http import Http404
from django.shortcuts import get_object_or_404, redirect, render
from django.utils import timezone
from django.utils.crypto import constant_time_compare
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_http_methods

from .auditoria import Acao, Objeto, registrar, registrar_quadro
from .cronogramas import MOLDES_INICIAIS, distribuir_datas, em_ordem_planejada, molde_inicial, montar_projeto
from .avanco import consolidar_datas
from .dependencias import ajustar_dependencias, datas_alteradas
from .documentos import CARGOS, MAX_DIAS
from .feriados import calendario_da_equipe
from .forms import NomeForm, ResponsavelField
from .models import MoldeProjeto, Pessoa, Quadro
from .quadros import salvar_documento
from .status import encerrada
from .views import contexto_equipe, equipe_do_usuario

CARGOS_CHOICES = [("", "Qualquer cargo"), *CARGOS.items()]


class MoldeForm(NomeForm):
    operacao = forms.UUIDField(widget=forms.HiddenInput)
    revisao = forms.IntegerField(min_value=0, widget=forms.HiddenInput)


class DataPlanoForm(forms.Form):
    inicio = forms.DateField(label="A partir de", widget=forms.DateInput(format="%Y-%m-%d", attrs={"type": "date"}))

    def clean_inicio(self):
        inicio = self.cleaned_data["inicio"]
        if inicio.year < 100:
            raise forms.ValidationError("Escolha uma data a partir do ano 0100.")
        return inicio


class ProjetoForm(DataPlanoForm, NomeForm):
    operacao = forms.UUIDField(widget=forms.HiddenInput)


class RevisaoPlanoForm(DataPlanoForm):
    revisao = forms.IntegerField(min_value=1, widget=forms.HiddenInput)


class PassoForm(forms.Form):
    fase = forms.CharField(label="Etapa", max_length=120)
    nome = forms.CharField(label="Tarefa", max_length=120)
    cargo = forms.ChoiceField(label="Cargo", choices=CARGOS_CHOICES, required=False)
    dias = forms.IntegerField(label="Dias úteis", min_value=1, max_value=MAX_DIAS)
    peso = forms.IntegerField(label="Peso", min_value=1, max_value=1000, required=False, widget=forms.NumberInput(attrs={"placeholder": "Opcional"}))


class PassoProjetoForm(PassoForm):
    pessoa = ResponsavelField(queryset=Pessoa.objects.none(), label="Responsável", required=False, empty_label="Definir depois")

    def __init__(self, *args, membros, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["pessoa"].queryset = membros


class PassoReplanejadoForm(forms.Form):
    tarefa_id = forms.CharField(max_length=40, widget=forms.HiddenInput)
    cargo = forms.ChoiceField(label="Cargo", choices=CARGOS_CHOICES, required=False)
    dias = forms.IntegerField(label="Dias úteis", min_value=1, max_value=MAX_DIAS, required=False)


class PassosOrdenados(forms.BaseFormSet):
    ordering_widget = forms.HiddenInput
    deletion_widget = forms.HiddenInput


opcoes_passos = {
    "formset": PassosOrdenados, "extra": 0, "can_order": True, "can_delete": True, "min_num": 1, "validate_min": True,
    "max_num": 100, "validate_max": True,
}
PassosMolde = forms.formset_factory(PassoForm, **opcoes_passos)
PassosProjeto = forms.formset_factory(PassoProjetoForm, **opcoes_passos)
PassosReplanejados = forms.formset_factory(PassoReplanejadoForm, extra=0)


def obter_molde(equipe, chave):
    if chave in MOLDES_INICIAIS:
        return molde_inicial(chave), None
    try:
        identificador = UUID(chave)
    except ValueError:
        raise Http404 from None
    molde = get_object_or_404(equipe.moldes, id=identificador)
    return {"chave": chave, "nome": molde.nome, "passos": molde.passos}, molde


@never_cache
@login_required
@require_GET
def catalogo(request, equipe_id):
    equipe = equipe_do_usuario(request.user, equipe_id)
    iniciais = [molde_inicial(chave) for chave in MOLDES_INICIAIS]
    personalizados = [
        {"chave": molde.id, "nome": molde.nome, "passos": molde.passos}
        for molde in equipe.moldes.order_by("nome", "id")
    ]
    return render(request, "orbita/moldes.html", contexto_equipe(request, equipe) | {
        "iniciais": iniciais, "personalizados": personalizados,
    })


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def editar_molde(request, equipe_id, chave=None):
    dados = request.POST if request.method == "POST" else None
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, equipe_id, administrador=True, bloquear=dados is not None)
        origem, molde = obter_molde(equipe, chave) if chave else ({}, None)
        anterior = {"nome": molde.nome, "passos": molde.passos} if molde else {}
        form = MoldeForm(dados, initial={
            "nome": origem.get("nome", ""), "operacao": molde.id if molde else uuid4(),
            "revisao": molde.revisao if molde else 0,
        })
        passos = PassosMolde(dados, initial=origem.get("passos", [{}]), prefix="passos")
        if dados is not None and form.is_valid() and passos.is_valid():
            if molde and form.cleaned_data["revisao"] != molde.revisao:
                form.add_error(None, "O molde mudou enquanto esta tela estava aberta. Reabra o molde para editar a versão atual.")
            else:
                novo = {
                    "nome": form.cleaned_data["nome"],
                    "passos": [{campo: linha.cleaned_data[campo] for campo in ("fase", "nome", "cargo", "dias", "peso")
                                if campo != "peso" or linha.cleaned_data["peso"]} for linha in passos.ordered_forms],
                }
                if molde and novo != anterior:
                    molde.nome, molde.passos = novo["nome"], novo["passos"]
                    molde.revisao += 1
                    molde.save(update_fields=["nome", "passos", "revisao"])
                    registrar(equipe, request.user, Acao.ALTERACAO, Objeto.MOLDE, molde.id, molde.nome, antes=anterior, depois=novo)
                if not molde:
                    salvo, criado = MoldeProjeto.objects.get_or_create(
                        id=form.cleaned_data["operacao"], defaults={"equipe": equipe, **novo},
                    )
                    if salvo.equipe_id != equipe.id:
                        raise Http404
                    if criado:
                        registrar(equipe, request.user, Acao.CRIACAO, Objeto.MOLDE, salvo.id, salvo.nome, depois=novo)
                return redirect("moldes", equipe.id)
    return render(request, "orbita/editor_molde.html", contexto_equipe(request, equipe) | {
        "form": form, "passos": passos, "molde": molde,
    })


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def criar_projeto(request, equipe_id, chave):
    dados = request.POST if request.method == "POST" else None
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, equipe_id, planejador=True, bloquear=dados is not None)
        origem, _ = obter_molde(equipe, chave)
        membros = Pessoa.objects.filter(participacoes__equipe=equipe).order_by("first_name", "id")
        form = ProjetoForm(dados, initial={"nome": origem["nome"], "inicio": timezone.localdate(), "operacao": uuid4()})
        passos = PassosProjeto(dados, initial=origem["passos"], prefix="passos", form_kwargs={"membros": membros})
        if dados is not None and form.is_valid() and passos.is_valid():
            try:
                documento = montar_projeto(form.cleaned_data["nome"], form.cleaned_data["inicio"], origem["nome"],
                                           [linha.cleaned_data for linha in passos.ordered_forms], calendario_da_equipe(equipe))
            except OverflowError:
                form.add_error("inicio", "Escolha uma data de início que comporte todas as etapas.")
            else:
                quadro, criado = Quadro.todos.get_or_create(
                    id=form.cleaned_data["operacao"], defaults={"equipe": equipe, "documento": documento},
                )
                if quadro.equipe_id != equipe.id or quadro.estado != Quadro.Estado.ATIVO or quadro.modelo_quadro:
                    raise Http404
                if criado:
                    registrar_quadro(quadro, request.user, None, {str(p.id): p.first_name for p in membros})
                return redirect("quadro", quadro.id)
    return render(request, "orbita/editor_molde.html", contexto_equipe(request, equipe) | {
        "origem": origem, "form": form, "passos": passos, "projeto": True,
    })


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def replanejar(request, quadro_id):
    dados = request.POST if request.method == "POST" else None
    quadro = get_object_or_404(Quadro.objects.para(request.user).select_related("equipe"), id=quadro_id)
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, quadro.equipe_id, planejador=True, bloquear=dados is not None)
        if dados is not None:
            quadro.refresh_from_db()
        anterior = quadro.documento
        calendario = calendario_da_equipe(equipe)
        tem_dependencias = any(tarefa.get("predecessoras") for tarefa in anterior["tarefas"])
        em_ordem = em_ordem_planejada(anterior["tarefas"])
        # pacotes seguem os subitens e marcos não têm duração: nenhum dos dois recebe dias
        pais = {tarefa.get("pai") for tarefa in em_ordem}
        abertas = [tarefa for tarefa in em_ordem
                   if not encerrada(tarefa) and tarefa["id"] not in pais and not tarefa.get("marco")]
        inicial = [
            {"tarefa_id": t["id"], "cargo": t.get("cargo", ""), "dias": t.get("dias") or calendario.dias_uteis(t["inicio"], t["fim"])}
            for t in abertas
        ]
        form = RevisaoPlanoForm(dados, initial={
            "revisao": quadro.revisao,
            "inicio": anterior.get("inicio_planejado", timezone.localdate()),
        })
        passos = PassosReplanejados(dados, initial=inicial, prefix="passos")
        status = 200
        previa = None
        if dados is not None and form.is_valid() and passos.is_valid():
            enviados = [linha.cleaned_data for linha in passos]
            if (form.cleaned_data["revisao"] != quadro.revisao
                    or [linha["tarefa_id"] for linha in enviados] != [tarefa["id"] for tarefa in abertas]):
                form.add_error(None, "O quadro mudou enquanto você planejava. Carregue a versão atual antes de reaplicar.")
                status = 409
            else:
                documento = deepcopy(anterior)
                por_id = {t["id"]: t for t in documento["tarefas"]}
                posicoes = {t["id"]: i for i, t in enumerate(em_ordem, 1)}
                for tarefa in por_id.values():
                    if "ordem_planejada" in tarefa:
                        tarefa["ordem_planejada"] = posicoes[tarefa["id"]]
                for linha in enviados:
                    tarefa = por_id[linha["tarefa_id"]]
                    for campo in ("cargo", "dias"):
                        if valor := linha[campo]:
                            tarefa[campo] = valor
                        else:
                            tarefa.pop(campo, None)
                    if linha["dias"]:
                        tarefa["ordem_planejada"] = posicoes[tarefa["id"]]
                try:
                    inicio = form.cleaned_data["inicio"]
                    distribuir_datas([por_id[t["id"]] for t in em_ordem if t["id"] not in pais], inicio, calendario)
                    documento["tarefas"] = consolidar_datas(documento["tarefas"])
                    pendencias = ajustar_dependencias(documento["tarefas"], calendario) if tem_dependencias else []
                except OverflowError:
                    form.add_error("inicio", "Escolha uma data de início que comporte todas as etapas.")
                else:
                    documento["inicio_planejado"] = inicio.isoformat()
                    if documento != anterior:
                        if tem_dependencias:
                            assinatura = Signer(salt="orbita.replanejar").signature(
                                dumps([str(quadro.id), quadro.revisao, documento], sort_keys=True)
                            )
                            if dados.get("acao") != "aplicar" or not constant_time_compare(assinatura, dados.get("assinatura", "")):
                                previa = {
                                    "assinatura": assinatura, "datas": datas_alteradas(anterior["tarefas"], documento["tarefas"]),
                                    "pendencias": pendencias,
                                }
                        if previa is None:
                            nomes = dict(equipe.membros.values_list("pessoa_id", "pessoa__first_name"))
                            salvar_documento(quadro, documento, request.user, {str(k): v for k, v in nomes.items()})
                    if previa is None:
                        return redirect("quadro", quadro.id)
    return render(request, "orbita/replanejar.html", contexto_equipe(request, equipe) | {
        "quadro": quadro, "form": form, "passos": passos, "linhas": zip(abertas, passos),
        "previa": previa, "tem_dependencias": tem_dependencias,
    }, status=status)
