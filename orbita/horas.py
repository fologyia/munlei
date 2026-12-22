"""Horas planejadas (HH) e apontadas por tarefa.

O planejado fica na tarefa (campo `hh`); o realizado são registros de Apontamento. Horas gastas
nunca alteram o avanço físico. O planejado do quadro soma só as tarefas sem subitens.
"""
from decimal import Decimal

from django import forms
from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Sum
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from .auditoria import Acao, Objeto, registrar
from .avanco import avanco_da_tarefa, folhas
from .models import Apontamento, Pessoa, Quadro
from .views import contexto_equipe, equipe_do_usuario, ler_json
from .status import cancelada

HORAS_POR_DIA = 24


class ApontamentoForm(forms.Form):
    data = forms.DateField()
    horas = forms.DecimalField(
        min_value=Decimal("0.01"), max_value=HORAS_POR_DIA, max_digits=4, decimal_places=2,
        error_messages={"min_value": "As horas precisam ser maiores que zero.", "max_value": "Um dia tem no máximo 24 horas."},
    )
    descricao = forms.CharField(max_length=200, required=False)

    def clean_data(self):
        data = self.cleaned_data["data"]
        if data > timezone.localdate():
            raise ValidationError("Aponte só horas já trabalhadas, até a data de hoje.")
        if data.year < 100:
            raise ValidationError("Use uma data válida.")
        return data


def numero(valor):
    return None if valor is None else round(float(valor), 2)


def resumo_horas(quadro):
    """Totais do quadro. As horas de tarefas excluídas continuam no realizado e aparecem à parte."""
    tarefas = quadro.documento["tarefas"]
    ids = {t["id"] for t in tarefas}
    apontamentos = quadro.apontamentos.order_by()
    por_tarefa = dict(apontamentos.values("tarefa_id").annotate(total=Sum("horas")).values_list("tarefa_id", "total"))
    por_pessoa = apontamentos.values("pessoa_id", "pessoa_nome").annotate(total=Sum("horas")).order_by("-total", "pessoa_nome")
    leves = [t for t in folhas(tarefas) if not t.get("marco") and not cancelada(t)]
    com_hh = [(Decimal(str(t["hh"])), avanco_da_tarefa(t)) for t in leves if t.get("hh")]
    sem_avanco = sum(1 for _, avanco in com_hh if avanco is None)
    planejado = sum(hh for hh, _ in com_hh) if com_hh else None
    ganho = sum(hh * avanco / 100 for hh, avanco in com_hh) if com_hh and not sem_avanco else None
    return {
        "tarefas": {chave: numero(total) for chave, total in por_tarefa.items() if chave in ids},
        "planejado": numero(planejado),
        "realizado": numero(sum(por_tarefa.values())),
        "ganho": numero(ganho),
        "restante": None if ganho is None else numero(planejado - ganho),
        "sem_hh": len(leves) - len(com_hh),
        "sem_avanco": sem_avanco,
        "excluidas": numero(sum(total for chave, total in por_tarefa.items() if chave not in ids)),
        "pessoas": [{"nome": linha["pessoa_nome"], "horas": numero(linha["total"])} for linha in por_pessoa],
    }


def lista_json(quadro, tarefa_id, usuario, planejador):
    return [
        {"id": a.id, "data": a.data.isoformat(), "horas": float(a.horas), "pessoa": a.pessoa_nome, "descricao": a.descricao,
         "pode_remover": planejador or a.pessoa_id == usuario.id}
        for a in quadro.apontamentos.filter(tarefa_id=tarefa_id)
    ]


def dados_apontamento(apontamento):
    return {"horas": f"{apontamento.horas:.2f}", "data_apontamento": apontamento.data.isoformat(),
            "pessoa_apontamento": apontamento.pessoa_nome, "descricao": apontamento.descricao}


def erro(mensagem, status):
    return JsonResponse({"erro": mensagem}, status=status)


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def api_apontamentos(request, quadro_id, tarefa_id):
    """Lista (GET), lança ({data, horas, descricao, pessoa?}) ou remove ({remover: id}) horas de uma tarefa."""
    enviando = request.method == "POST"
    base = get_object_or_404(Quadro.objects.filter(equipe__membros__pessoa=request.user).only("equipe_id"), id=quadro_id)
    try:
        dados = ler_json(request) if enviando else {}
    except ValidationError as falha:
        return erro(falha.messages[0], 400)
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, base.equipe_id, bloquear=enviando)
        planejador = contexto_equipe(request, equipe)["planejador"]
        quadro = get_object_or_404(equipe.quadros, id=quadro_id)
        tarefa = next((t for t in quadro.documento["tarefas"] if t["id"] == tarefa_id), None)
        if tarefa is None:
            return erro("Esta tarefa ainda não foi salva ou não existe mais.", 404)
        if "remover" in dados:
            chave = dados["remover"]
            valida = type(chave) is int and 0 < chave < 2**63
            apontamento = quadro.apontamentos.filter(id=chave, tarefa_id=tarefa_id).first() if valida else None
            if not apontamento:
                return erro("Este apontamento não existe mais.", 404)
            if not planejador and apontamento.pessoa_id != request.user.id:
                return erro("Você só pode remover as suas horas.", 403)
            registrar(equipe, request.user, Acao.EXCLUSAO, Objeto.APONTAMENTO, apontamento.id, tarefa["nome"],
                      antes=dados_apontamento(apontamento), quadro=quadro)
            apontamento.delete()
        elif enviando:
            propria = str(request.user.id)
            pessoa_id = dados.get("pessoa") or propria
            if pessoa_id != propria and not planejador:
                return erro("Você só pode lançar as suas horas.", 403)
            membros = {str(p.id): p for p in Pessoa.objects.filter(participacoes__equipe=equipe)}
            pessoa = membros.get(pessoa_id) if isinstance(pessoa_id, str) else None
            if not pessoa:
                return erro("A pessoa precisa fazer parte da equipe.", 400)
            form = ApontamentoForm(dados)
            if not form.is_valid():
                return erro(" ".join(e for erros in form.errors.values() for e in erros), 400)
            no_dia = Apontamento.objects.filter(
                quadro__equipe=equipe, pessoa=pessoa, data=form.cleaned_data["data"],
            ).aggregate(total=Sum("horas"))["total"] or Decimal(0)
            if no_dia + form.cleaned_data["horas"] > HORAS_POR_DIA:
                ja = f"{no_dia:.2f}".replace(".", ",")
                return erro(f"{pessoa.first_name} já tem {ja} h nesse dia; o total passaria de 24 h.", 400)
            apontamento = quadro.apontamentos.create(
                tarefa_id=tarefa_id, pessoa=pessoa, pessoa_nome=pessoa.first_name[:60], **form.cleaned_data)
            registrar(equipe, request.user, Acao.CRIACAO, Objeto.APONTAMENTO, apontamento.id, tarefa["nome"],
                      depois=dados_apontamento(apontamento), quadro=quadro)
        itens = lista_json(quadro, tarefa_id, request.user, planejador)
        resumo = resumo_horas(quadro)
    return JsonResponse({"itens": itens, "hh": resumo}, status=201 if enviando and "remover" not in dados else 200)
