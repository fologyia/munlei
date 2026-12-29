"""Mover ou copiar tarefas para outro quadro da equipe.

Os subitens vão junto. Mover leva também a conversa, os arquivos, as horas e as reprogramações; copiar leva só os dados.
Cada coluna procura a de mesmo nome e tipo no destino; a prévia mostra as que não têm par.

Por um dia, quem transferiu pode desfazer: as tarefas voltam como eram, inclusive com os valores das colunas que não tinham par.
Só vale enquanto ninguém mexeu nelas no destino, para o Desfazer nunca apagar o trabalho de outra pessoa.
"""
from datetime import timedelta
from uuid import UUID

from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import F, Q
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from .avanco import descendentes
from .documentos import responsaveis_da_tarefa, validar_documento
from .entre_quadros import planejar, recolocar, retirar
from .kanban import verificar_limites
from .models import Notificacao, Quadro, Transferencia, VinculoAvanco
from .quadros import RevisaoDesatualizada, salvar_documento
from .views import equipe_do_usuario, ler_json, pessoas_da_equipe

MAX_TAREFAS = 500
VALIDADE = timedelta(days=1)


def escolhidas(documento, ids):
    """As tarefas pedidas com todos os subitens, na ordem do quadro."""
    existem = {t["id"] for t in documento["tarefas"]}
    if not isinstance(ids, list) or not ids or any(not isinstance(i, str) or i not in existem for i in ids):
        raise ValidationError("Uma das tarefas não existe mais. Atualize o quadro e tente de novo.")
    todas = set(ids).union(*({t["id"] for t in descendentes(documento["tarefas"], i)} for i in ids))
    if len(todas) > MAX_TAREFAS:
        raise ValidationError(f"Transfira até {MAX_TAREFAS} tarefas por vez, contando os subitens.")
    return [t for t in documento["tarefas"] if t["id"] in todas]


def conferir_movimento(quadro, ids):
    ligacoes = VinculoAvanco.objects.filter(Q(quadro=quadro, tarefa_id__in=ids) | Q(origem=quadro, origem_tarefa_id__in=ids))
    if ligacoes.exists():
        raise ValidationError("Uma das tarefas tem o avanço ligado ao cronograma de outro quadro. Desfaça essa ligação antes de mover, ou use Copiar.")


def ids_ocupados(quadro):
    """Identificadores que o quadro já usou: um quadro duplicado repete os do original."""
    registros = (quadro.arquivos, quadro.apontamentos, quadro.reprogramacoes, quadro.pendencias)
    return {i["tarefa"]["id"] for i in quadro.excluidas}.union(*(r.order_by().values_list("tarefa_id", flat=True).distinct() for r in registros))


def levar_registros(origem, destino, ids):
    """Arquivos, horas, reprogramações, pendências e avisos acompanham a tarefa movida."""
    levou = False
    for antigo, novo in ids.items():
        levou = bool(origem.arquivos.filter(tarefa_id=antigo).update(quadro=destino, tarefa_id=novo)) or levou
        origem.apontamentos.filter(tarefa_id=antigo).update(quadro=destino, tarefa_id=novo)
        origem.reprogramacoes.filter(tarefa_id=antigo).update(quadro=destino, tarefa_id=novo)
        origem.pendencias.filter(tarefa_id=antigo).update(quadro=destino, tarefa_id=novo)
        Notificacao.objects.filter(quadro=origem, tarefa=antigo).update(quadro=destino, tarefa=novo)
    if levou:
        Quadro.objects.filter(pk__in=(origem.pk, destino.pk)).update(arquivos_revisao=F("arquivos_revisao") + 1)


def destinos_json(equipe, quadro):
    outros = Quadro.objects.para(equipe.visto_por, editar=True).filter(equipe=equipe).exclude(pk=quadro.pk).filter(modelo_quadro=False).order_by("documento__titulo")
    return [{"id": str(pk), "titulo": titulo, "grupos": [{"id": g["id"], "nome": g["nome"]} for g in grupos]}
            for pk, titulo, grupos in outros.values_list("id", "documento__titulo", "documento__grupos")]


def erro(mensagem, status=400):
    return JsonResponse({"erro": mensagem}, status=status)


def desfazer(request, base, chave):
    """Devolve ao quadro de origem o que foi movido, ou retira do destino o que foi copiado."""
    try:
        chave = UUID(str(chave))
    except ValueError:
        return erro("Esta transferência não pode mais ser desfeita.", 409)
    try:
        with transaction.atomic():
            equipe = equipe_do_usuario(request.user, base.equipe_id, planejador=True, bloquear=True)
            feita = Transferencia.objects.filter(id=chave, origem=base.pk, pessoa=request.user, em__gte=timezone.now() - VALIDADE).first()
            origem = equipe.quadros.filter(id=base.pk).first()
            destino = feita and equipe.quadros.filter(pk__in=Quadro.objects.para(request.user, editar=True), id=feita.destino_id).first()
            if not destino or not origem:
                raise ValidationError("Esta transferência não pode mais ser desfeita.")
            origem.equipe = destino.equipe = equipe
            ids, moveu = feita.dados["ids"], "originais" in feita.dados
            chegaram = {t["id"]: t for t in feita.dados["chegaram"]}
            agora = {t["id"]: t for t in destino.documento["tarefas"]}
            ficam, ligadas = retirar(destino.documento["tarefas"], set(chegaram))
            registros = (destino.arquivos, destino.apontamentos, destino.pendencias)
            if (ligadas or any(agora.get(k) != t for k, t in chegaram.items()) or any(t.get("pai") in chegaram for t in ficam)
                    or not moveu and any(r.filter(tarefa_id__in=chegaram).exists() for r in registros)):
                raise ValidationError(f"As tarefas já foram alteradas em «{destino.documento['titulo']}». Confira lá antes de {'mover de volta' if moveu else 'excluir a cópia'}.")
            conferir_movimento(destino, list(chegaram))
            pessoas = {p["id"]: p["nome"] for p in pessoas_da_equipe(equipe)}
            if moveu:
                levar_registros(destino, origem, {novo: antigo for antigo, novo in ids.items()})
            salvar_documento(destino, destino.documento | {"tarefas": ficam}, request.user, pessoas,
                             transferidas=dict.fromkeys(chegaram, f"Transferência desfeita: {'voltou para' if moveu else 'era cópia de'} «{origem.documento['titulo']}»"))
            if moveu:
                origem.refresh_from_db()  # gravar o destino pode ter mudado o avanço que a origem recebe
                origem.equipe = equipe
                novo = devolver(origem.documento, feita.dados, set(pessoas))
                verificar_limites(origem.documento, novo)
                salvar_documento(origem, novo, request.user, pessoas,
                                 transferidas=dict.fromkeys(ids, f"Transferência desfeita: voltou de «{destino.documento['titulo']}»"))
            feita.delete()
    except ValidationError as falha:
        return erro(falha.messages[0], 409)
    except RevisaoDesatualizada:
        return erro("O quadro mudou enquanto você desfazia. Tente de novo.", 409)
    return JsonResponse({"tarefas": len(ids)})


def devolver(documento, dados, membros):
    """O documento de origem com as tarefas de volta ao lugar, sem quem saiu da equipe e num grupo que ainda exista."""
    if {t["id"] for t in documento["tarefas"]} & set(dados["ids"]):
        raise ValidationError("As tarefas já estão de volta neste quadro.")
    grupos = [g["id"] for g in documento["grupos"]]
    originais = []
    for t in dados["originais"]:
        pessoas = [p for p in responsaveis_da_tarefa(t) if p in membros]
        originais.append(t | {"grupo": t["grupo"] if t["grupo"] in grupos else grupos[0], "pessoa": pessoas[0] if pessoas else "", "pessoas": pessoas})
    return validar_documento(documento | {"tarefas": recolocar(documento["tarefas"], originais, dados["ordem"], dados["soltas"])}, membros)


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def transferir(request, quadro_id):
    base = get_object_or_404(Quadro.objects.para(request.user).only("equipe_id"), id=quadro_id)
    if request.method == "GET":
        equipe = equipe_do_usuario(request.user, base.equipe_id, planejador=True)
        return JsonResponse({"quadros": destinos_json(equipe, base)})
    try:
        dados = ler_json(request)
        if "desfazer" in dados:
            return desfazer(request, base, dados["desfazer"])
        destino_id = UUID(str(dados.get("destino")))
    except ValidationError as falha:
        return erro(falha.messages[0])
    except ValueError:
        return erro("Escolha o quadro de destino.")
    copiar, previa = dados.get("copiar") is True, dados.get("previa") is True
    try:
        with transaction.atomic():
            equipe = equipe_do_usuario(request.user, base.equipe_id, planejador=True, bloquear=True)
            origem = get_object_or_404(equipe.quadros, id=quadro_id)
            destino = get_object_or_404(equipe.quadros.filter(pk__in=Quadro.objects.para(request.user, editar=True)).exclude(pk=origem.pk), id=destino_id)
            origem.equipe = destino.equipe = equipe
            if dados.get("grupo") not in {g["id"] for g in destino.documento["grupos"]}:
                raise ValidationError("Escolha um grupo do quadro de destino.")
            tarefas = escolhidas(origem.documento, dados.get("tarefas"))
            novo, ids, sem_par = planejar(origem.documento, destino.documento, tarefas, dados["grupo"], copiar,
                                         dados.get("criar_colunas") is True, ids_ocupados(destino))
            if not copiar:
                conferir_movimento(origem, list(ids))
            pessoas = {p["id"]: p["nome"] for p in pessoas_da_equipe(equipe)}
            validado = validar_documento(novo, set(pessoas))
            verificar_limites(destino.documento, validado)
            resposta = {"tarefas": len(tarefas), "sem_par": sem_par, "ids": ids,
                        "titulo": destino.documento["titulo"], "url": reverse("quadro", args=[destino.id])}
            if previa:
                return JsonResponse(resposta)
            verbo = "Copiada" if copiar else "Movida"
            if not copiar:
                originais, ordem = tarefas, [t["id"] for t in origem.documento["tarefas"]]
                resto, soltas = retirar(origem.documento["tarefas"], set(ids))
                levar_registros(origem, destino, ids)
                salvar_documento(origem, origem.documento | {"tarefas": resto}, request.user, pessoas,
                                 transferidas=dict.fromkeys(ids, f"Movida para «{destino.documento['titulo']}»"))
            salvar_documento(destino, validado, request.user, pessoas,
                             transferidas=dict.fromkeys(ids.values(), f"{verbo} de «{origem.documento['titulo']}»"))
            chegaram = set(ids.values())
            volta = {"ids": ids, "chegaram": [t for t in destino.documento["tarefas"] if t["id"] in chegaram]}
            if not copiar:
                volta |= {"originais": originais, "ordem": ordem, "soltas": soltas}
            Transferencia.objects.filter(em__lt=timezone.now() - VALIDADE).delete()
            resposta["desfazer"] = Transferencia.objects.create(origem=origem, destino=destino, pessoa=request.user, dados=volta).id
    except ValidationError as falha:
        return erro(falha.messages[0])
    except RevisaoDesatualizada:
        return erro("O quadro mudou enquanto você transferia. Tente de novo.", 409)
    return JsonResponse(resposta)
