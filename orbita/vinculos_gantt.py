import json
from copy import deepcopy
from datetime import date

from django import forms
from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.core.signing import Signer
from django.db import transaction
from django.http import Http404, HttpResponseBadRequest
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.utils.crypto import constant_time_compare
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from .agenda import url_agenda
from .dependencias import MAX_DEFASAGEM, TIPOS_VINCULO, ajustar_dependencias, datas_alteradas, vinculo_de
from .feriados import calendario_da_equipe
from .models import Quadro
from .quadros import salvar_documento
from .views import contexto_equipe, equipe_do_usuario, pessoas_da_equipe


class VinculosForm(forms.Form):
    revisao = forms.IntegerField(min_value=1, widget=forms.HiddenInput)
    predecessoras = forms.MultipleChoiceField(label="Tarefas predecessoras", required=False, widget=forms.CheckboxSelectMultiple)

    def __init__(self, *args, tarefa, tarefas, fases, **kwargs):
        super().__init__(*args, label_suffix="", **kwargs)
        self.fields["predecessoras"].choices = [
            (item["id"], f'{item["nome"]} · {fases[item["grupo"]]}')
            for item in tarefas if item["id"] != tarefa["id"]
        ]


def mes_do_gantt(valor, tarefa):
    valores = [f"{valor}-01"] if valor else []
    if tarefa:
        valores.extend((tarefa["inicio"], tarefa["prazo"]))
    for valor in valores:
        try:
            dia = date.fromisoformat(valor)
        except ValueError:
            continue
        if 100 <= dia.year <= 9998:
            return dia.replace(day=1)
    return timezone.localdate()


def ler_tipos(dados, ids):
    """Tipo e defasagem enviados para cada predecessora marcada; devolve (tipos, erros)."""
    tipos, erros = {}, []
    for chave in ids:
        tipo = dados.get(f"tipo-{chave}", "TI")
        bruto = (dados.get(f"defasagem-{chave}") or "0").strip()
        try:
            defasagem = int(bruto)
            if abs(defasagem) > MAX_DEFASAGEM or tipo not in TIPOS_VINCULO:
                raise ValueError
        except ValueError:
            erros.append("Use um tipo de vínculo válido e uma defasagem inteira entre -366 e 366 dias úteis.")
            break
        if (tipo, defasagem) != ("TI", 0):
            tipos[chave] = {"tipo": tipo, "defasagem": defasagem}
    return tipos, erros


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def vinculos_gantt(request, quadro_id):
    enviando = request.method == "POST"
    acao = request.POST.get("acao")
    quadro = get_object_or_404(Quadro.objects.only("equipe_id"), id=quadro_id, equipe__membros__pessoa=request.user)
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, quadro.equipe_id, planejador=True, bloquear=acao in ("vincular", "ajustar"))
        if enviando and acao not in ("prever", "vincular", "ajustar"):
            return HttpResponseBadRequest("Ação inválida.")
        quadro = get_object_or_404(equipe.quadros, id=quadro_id)
        documento = quadro.documento
        tarefas = documento["tarefas"]
        por_id = {tarefa["id"]: tarefa for tarefa in tarefas}
        chave = request.GET.get("tarefa")
        if chave and chave not in por_id:
            raise Http404
        tarefa = por_id[chave] if chave else next(iter(tarefas), None)
        mes = mes_do_gantt(request.GET.get("mes"), tarefa)
        filtros = {campo: request.GET[campo] for campo in ("pessoa", "status") if request.GET.get(campo)}
        url_gantt = reverse("calendario", args=[equipe.id]) + url_agenda(mes, quadro=quadro.id, visao="gantt", **filtros)
        filtros["mes"] = mes.isoformat()[:7]
        if tarefa:
            filtros["tarefa"] = tarefa["id"]
        url_atual = reverse("vinculos_gantt", args=[quadro.id], query=filtros)
        fases = {grupo["id"]: grupo["nome"] for grupo in documento["grupos"]}
        form = previa = None
        status = 200
        if tarefa:
            form = VinculosForm(request.POST if enviando else None, tarefa=tarefa, tarefas=tarefas, fases=fases, initial={
                "revisao": quadro.revisao, "predecessoras": tarefa.get("predecessoras", ()),
            })
        if enviando and form and form.is_valid():
            if form.cleaned_data["revisao"] != quadro.revisao:
                form.add_error(None, "O quadro mudou durante a edição. Carregue a versão atual e gere uma nova prévia.")
                status = 409
            else:
                ids = sorted(set(form.cleaned_data["predecessoras"]))
                tipos, erros_tipos = ler_tipos(request.POST, ids)
                candidatos = deepcopy(tarefas)
                dependente = next(item for item in candidatos if item["id"] == tarefa["id"])
                if ids:
                    dependente["predecessoras"] = ids
                else:
                    dependente.pop("predecessoras", None)
                if tipos:
                    dependente["tipos_vinculo"] = tipos
                else:
                    dependente.pop("tipos_vinculo", None)
                simulacao = deepcopy(candidatos)
                try:
                    if erros_tipos:
                        raise ValidationError(erros_tipos)
                    pendencias = ajustar_dependencias(simulacao, calendario_da_equipe(equipe))
                except ValidationError as erro:
                    form.add_error("predecessoras", erro)
                except OverflowError:
                    form.add_error(None, "O ajuste ultrapassa o intervalo de datas suportado. Revise os cronogramas vinculados.")
                else:
                    assinatura = Signer(salt="orbita.vinculos-gantt").signature(
                        json.dumps([str(quadro.id), quadro.revisao, tarefa["id"], ids, tipos], sort_keys=True)
                    )
                    previa = {
                        "assinatura": assinatura, "predecessoras": ids, "revisao": quadro.revisao, "tipos": tipos,
                        "datas": datas_alteradas(tarefas, simulacao), "pendencias": pendencias,
                        "vinculos_alterados": candidatos != tarefas,
                    }
                    if acao in ("vincular", "ajustar"):
                        if not constant_time_compare(assinatura, request.POST.get("assinatura", "")):
                            form.add_error(None, "Confira a prévia atualizada antes de aplicar.")
                            status = 409
                        else:
                            resultado = simulacao if acao == "ajustar" else candidatos
                            if resultado != tarefas:
                                nomes = {pessoa["id"]: pessoa["nome"] for pessoa in pessoas_da_equipe(equipe)}
                                salvar_documento(quadro, documento | {"tarefas": resultado}, request.user, nomes)
                            return redirect(url_gantt)
    linhas_tipos = []
    if tarefa:
        for item in tarefas:
            if item["id"] == tarefa["id"]:
                continue
            tipo, defasagem = vinculo_de(tarefa, item["id"])
            if enviando:
                tipo = request.POST.get(f"tipo-{item['id']}", tipo)
                defasagem = request.POST.get(f"defasagem-{item['id']}", defasagem)
            linhas_tipos.append({"id": item["id"], "nome": item["nome"], "tipo": tipo, "defasagem": defasagem})
    contexto = contexto_equipe(request, equipe) | {
        "linhas_tipos": linhas_tipos, "tipos_vinculo": TIPOS_VINCULO.items(),
        "quadro": quadro, "tarefas": tarefas, "tarefa": tarefa, "url_gantt": url_gantt,
        "url_atual": url_atual, "mes": mes.isoformat()[:7], "form": form, "previa": previa,
        "filtro_pessoa": filtros.get("pessoa"), "filtro_status": filtros.get("status"),
    }
    return render(request, "orbita/vinculos_gantt.html", contexto, status=status)
