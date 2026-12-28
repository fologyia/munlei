"""Avanço de uma OS vindo da linha dela no cronograma de outro quadro da mesma equipe.

O servidor recalcula o valor a cada gravação dos dois quadros. Avanço N/D no cronograma continua
N/D na OS. Um quadro que recebe avanço não pode fornecer: assim não há cadeia nem ciclo.
"""
from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from .auditoria import Acao, Objeto, registrar
from .avanco import avanco_da_tarefa, folhas, pacotes
from .feriados import calendario_da_equipe
from .models import Quadro, VinculoAvanco
from .views import contexto_equipe, equipe_do_usuario, ler_json, pessoas_da_equipe


def inteiro(valor):
    """O quadro guarda % inteiro; quase pronto não vira 100."""
    return None if valor is None else 99 if 99 < valor < 100 else round(valor)


def linhas_do_cronograma(origem):
    """{id: tarefa com o avanço consolidado} de um quadro."""
    tarefas = origem.documento["tarefas"]
    consolidados = pacotes(tarefas, None, calendario_da_equipe(origem.equipe))
    return {
        t["id"]: t | {"avanco": inteiro(consolidados[t["id"]].valor if t["id"] in consolidados else avanco_da_tarefa(t))}
        for t in tarefas
    }


def origens(vinculos):
    quadros = {v.origem_id for v in vinculos}
    return {q.id: linhas_do_cronograma(q) for q in Quadro.objects.select_related("equipe").filter(id__in=quadros)}


def aplicar_vinculos(quadro, tarefas):
    """Lista em que cada tarefa ligada (sem subitens) tem o avanço da linha do cronograma."""
    vinculos = {v.tarefa_id: v for v in quadro.vinculos_avanco.all()}
    if not vinculos:
        return tarefas
    linhas, leves, resultado = origens(vinculos.values()), {t["id"] for t in folhas(tarefas)}, []
    for t in tarefas:
        if t["id"] in vinculos and t["id"] in leves:
            v = vinculos[t["id"]]
            if v.origem_id not in linhas:  # preserva a última medição enquanto a origem estiver fora de uso
                resultado.append(t)
                continue
            valor = linhas[v.origem_id].get(v.origem_tarefa_id, {}).get("avanco")
            t = {k: x for k, x in t.items() if k != "avanco"} | ({} if valor is None else {"avanco": valor})
        resultado.append(t)
    return resultado


def propagar_avanco(quadro, autor, nomes):
    """Atualiza os quadros que recebem avanço deste; quem não mudou não é gravado."""
    from .quadros import salvar_documento  # evita import circular

    for ligado in Quadro.objects.select_related("equipe").filter(vinculos_avanco__origem=quadro).distinct():
        salvar_documento(ligado, ligado.documento, autor, nomes)


def vinculos_json(quadro):
    vinculos = list(quadro.vinculos_avanco.select_related("origem"))
    if not vinculos:
        return {}
    linhas, resultado = origens(vinculos), {}
    for v in vinculos:
        linha = linhas.get(v.origem_id, {}).get(v.origem_tarefa_id)
        resultado[v.tarefa_id] = {
            "quadro": str(v.origem_id), "titulo": v.origem.documento["titulo"], "tarefa": v.origem_tarefa_id, "existe": linha is not None,
            "nome": linha["nome"] if linha else "", "fim": linha["fim"] if linha else "", "avanco": linha["avanco"] if linha else None,
        }
    return resultado


def erro(mensagem, status=400):
    return JsonResponse({"erro": mensagem}, status=status)


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def api_vinculo_avanco(request, quadro_id, tarefa_id):
    """GET lista os quadros possíveis (e, com ?quadro=, as linhas dele); POST liga ({quadro, tarefa}) ou desliga ({remover: true})."""
    enviando = request.method == "POST"
    base = get_object_or_404(Quadro.objects.filter(equipe__membros__pessoa=request.user).only("equipe_id"), id=quadro_id)
    try:
        dados = ler_json(request) if enviando else {"quadro": request.GET.get("quadro")}
    except ValidationError as falha:
        return erro(falha.messages[0])
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, base.equipe_id, bloquear=enviando)
        if not contexto_equipe(request, equipe)["planejador"]:
            return erro("Só o planejamento pode ligar uma tarefa ao cronograma.", 403)
        quadro = get_object_or_404(equipe.quadros, id=quadro_id)
        tarefa = next((t for t in quadro.documento["tarefas"] if t["id"] == tarefa_id), None)
        if tarefa is None:
            return erro("Esta tarefa ainda não foi salva ou não existe mais.", 404)
        if quadro.alimenta.exists():
            return erro("Este quadro já fornece avanço a outro; por isso não pode receber.")
        possiveis = [q for q in equipe.quadros.exclude(id=quadro.id).order_by("documento__titulo", "id")
                     if q.documento["tarefas"] and not q.vinculos_avanco.exists()]
        origem = next((q for q in possiveis if str(q.id) == dados.get("quadro")), None)
        if not enviando:
            return JsonResponse({
                "quadros": [[str(q.id), q.documento["titulo"]] for q in possiveis],
                "tarefas": [[chave, t["nome"], t["avanco"]] for chave, t in linhas_do_cronograma(origem).items()] if origem else [],
            })
        atual = quadro.vinculos_avanco.filter(tarefa_id=tarefa_id).first()
        antes = f"{atual.origem.documento['titulo']}" if atual else ""
        if dados.get("remover") is True:
            depois = ""
            if atual:
                atual.delete()
        else:
            linha = next((t for t in origem.documento["tarefas"] if t["id"] == dados.get("tarefa")), None) if origem else None
            if linha is None:
                return erro("Escolha uma linha do cronograma.")
            if tarefa["id"] not in {t["id"] for t in folhas(quadro.documento["tarefas"])}:
                return erro("O avanço de uma tarefa com subitens já vem deles.")
            VinculoAvanco.objects.update_or_create(quadro=quadro, tarefa_id=tarefa_id,
                                                   defaults={"origem": origem, "origem_tarefa_id": linha["id"]})
            depois = f"{origem.documento['titulo']} › {linha['nome']}"
        registrar(equipe, request.user, Acao.ALTERACAO, Objeto.TAREFA, tarefa_id, tarefa["nome"],
                  antes={"avanco_ligado": antes}, depois={"avanco_ligado": depois}, quadro=quadro)
        from .quadros import salvar_documento  # evita import circular
        salvar_documento(quadro, quadro.documento, request.user, {p["id"]: p["nome"] for p in pessoas_da_equipe(equipe)})
        ligados = vinculos_json(quadro)
    return JsonResponse({"ligados": ligados})
