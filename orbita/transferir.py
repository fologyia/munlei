"""Mover ou copiar tarefas para outro quadro da equipe.

Os subitens vão junto. Mover leva também a conversa, os arquivos, as horas e as reprogramações; copiar leva só os dados.
Cada coluna procura a de mesmo nome e tipo no destino; a prévia mostra as que não têm par.
"""
from copy import deepcopy
from uuid import UUID, uuid4

from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import F, Q
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.urls import reverse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from .avanco import descendentes
from .documentos import validar_documento
from .kanban import verificar_limites
from .models import Notificacao, Quadro, VinculoAvanco
from .planilhas import normalizar
from .quadros import RevisaoDesatualizada, salvar_documento
from .status import ORDEM_ETIQUETAS, ORDEM_PRIORIDADES, STATUS, coluna_status, etiqueta, operacional, rotulos
from .views import equipe_do_usuario, ler_json, pessoas_da_equipe

MAX_TAREFAS = 500
COLUNAS_PADRAO = (("pessoa", "Responsável"), ("crono", "Cronograma"), ("status", "Status"), ("prazo", "Prazo"), ("arquivos", "Arquivos"))
CONVERSA_FICA = ("conversa", "referencias", "ref_externa", "recorrencia", "proxima", "ordem_planejada")


def colunas_de(documento):
    return (documento.get("layout") or {}).get("colunas", [])


def achar_par(coluna, destino):
    """A coluna do destino com o mesmo nome e tipo; na falta do id igual, vale a primeira."""
    nome = normalizar(coluna["nome"])
    pares = [c for c in destino if c["tipo"] == coluna["tipo"] and normalizar(c["nome"]) == nome and c.get("quadro") == coluna.get("quadro")]
    return next((c for c in pares if c["id"] == coluna["id"]), pares[0] if pares else None)


def opcoes_por_chave(coluna):
    ids = [*(ORDEM_ETIQUETAS if coluna["tipo"] == "status" else ORDEM_PRIORIDADES), *coluna.get("extras", ())]
    padrao = STATUS if coluna["tipo"] == "status" else {k: k for k in ORDEM_PRIORIDADES}
    return padrao | dict(zip(ids, coluna.get("opcoes") or ()))


def traduzir(valor, origem, destino):
    """O valor na coluna de destino, ou "" quando a etiqueta não existe lá."""
    if origem["tipo"] in ("status", "prioridade"):
        rotulo = normalizar(opcoes_por_chave(origem).get(valor, valor))
        nomes = opcoes_por_chave(destino)
        if normalizar(nomes.get(valor, "")) == rotulo:
            return valor
        return next((chave for chave, nome in nomes.items() if normalizar(nome) == rotulo), "")
    if origem["tipo"] == "lista":
        if valor not in destino.get("opcoes", ()) and len(destino.get("opcoes", ())) < 80:
            destino.setdefault("opcoes", []).append(valor)
            if "cores" in destino and len(destino["cores"]) == len(destino["opcoes"]) - 1:
                destino["cores"].append("#66707f")
    return valor


def status_no_destino(tarefa, origem, destino):
    """(categoria, etiqueta) pelo nome da etiqueta; sem uma igual, pela categoria."""
    nome, coluna = normalizar(rotulos(origem).get(etiqueta(tarefa), "")), coluna_status(destino)
    chave = next((k for k, rotulo in rotulos(destino).items() if normalizar(rotulo) == nome), tarefa["status"])
    status = operacional(coluna, chave)
    if tarefa["status"] == "feito" and status != "feito":  # aqui "Feito" pode não concluir
        chave = coluna.get("concluidos", ["feito"])[0]
        status = operacional(coluna, chave)
    return status, "" if chave == status else chave


def escolhidas(documento, ids):
    """As tarefas pedidas com todos os subitens, na ordem do quadro."""
    existem = {t["id"] for t in documento["tarefas"]}
    if not isinstance(ids, list) or not ids or any(not isinstance(i, str) or i not in existem for i in ids):
        raise ValidationError("Uma das tarefas não existe mais. Atualize o quadro e tente de novo.")
    todas = set(ids).union(*({t["id"] for t in descendentes(documento["tarefas"], i)} for i in ids))
    if len(todas) > MAX_TAREFAS:
        raise ValidationError(f"Transfira até {MAX_TAREFAS} tarefas por vez, contando os subitens.")
    return [t for t in documento["tarefas"] if t["id"] in todas]


def planejar(origem, destino, tarefas, grupo, copiar, criar_colunas, ocupados=()):
    """(novo documento do destino, {id antigo: id novo}, colunas sem par). Não grava nada."""
    doc = deepcopy(destino)
    colunas = colunas_de(doc)
    usadas = {chave for t in tarefas for chave in t.get("campos", {})} - {"status"}
    pares, sem_par = {}, []
    for coluna in colunas_de(origem):
        if coluna["id"] not in usadas:
            continue
        par = achar_par(coluna, colunas)
        if not par and criar_colunas:
            if not colunas:
                doc["layout"] = {"colunas": [{"id": i, "tipo": i, "nome": n} for i, n in COLUNAS_PADRAO],
                                 "abas": [{"id": "tabela", "tipo": "tabela", "nome": "Quadro principal"},
                                          {"id": "kanban", "tipo": "kanban", "nome": "Kanban"}]}
                colunas = doc["layout"]["colunas"]
            par = deepcopy(coluna) | {"id": f"c{uuid4().hex[:12]}"}
            par.pop("chave", None)
            colunas.append(par)
        if par:
            pares[coluna["id"]] = coluna, par
        else:
            sem_par.append({"id": coluna["id"], "nome": coluna["nome"],
                            "tarefas": sum(coluna["id"] in t.get("campos", {}) for t in tarefas)})
    ocupados = {t["id"] for t in destino["tarefas"]} | set(ocupados)
    ids = {t["id"]: str(uuid4()) if copiar or t["id"] in ocupados else t["id"] for t in tarefas}
    novas = []
    for tarefa in tarefas:
        nova = deepcopy(tarefa) | {"id": ids[tarefa["id"]], "grupo": grupo}
        if copiar:
            for campo in CONVERSA_FICA:
                nova.pop(campo, None)
        if nova.get("proxima") not in ids:
            nova.pop("proxima", None)
        else:
            nova["proxima"] = ids[nova["proxima"]]
        if nova.get("pai") in ids:
            nova["pai"] = ids[nova["pai"]]
        else:
            nova.pop("pai", None)
        anteriores = [ids[p] for p in nova.pop("predecessoras", ()) if p in ids]
        tipos = {ids[p]: d for p, d in nova.pop("tipos_vinculo", {}).items() if p in ids}
        if anteriores:
            nova["predecessoras"] = anteriores
        if tipos:
            nova["tipos_vinculo"] = tipos
        campos = {}
        for chave, valor in nova.pop("campos", {}).items():
            if chave in pares and (traduzido := traduzir(valor, *pares[chave])):
                campos[pares[chave][1]["id"]] = traduzido
        nova["status"], rotulo = status_no_destino(tarefa, origem, doc)
        if rotulo:
            campos["status"] = rotulo
        if campos:
            nova["campos"] = campos
        novas.append(nova)
    doc["tarefas"] = [*doc["tarefas"], *novas]
    return doc, ids, sem_par


def conferir_movimento(quadro, ids):
    ligacoes = VinculoAvanco.objects.filter(Q(quadro=quadro, tarefa_id__in=ids) | Q(origem=quadro, origem_tarefa_id__in=ids))
    if ligacoes.exists():
        raise ValidationError("Uma das tarefas tem o avanço ligado ao cronograma de outro quadro. Desfaça essa ligação antes de mover, ou use Copiar.")


def ids_ocupados(quadro):
    """Identificadores que o quadro já usou: um quadro duplicado repete os do original."""
    registros = (quadro.arquivos, quadro.apontamentos, quadro.reprogramacoes)
    return {i["tarefa"]["id"] for i in quadro.excluidas}.union(*(r.order_by().values_list("tarefa_id", flat=True).distinct() for r in registros))


def levar_registros(origem, destino, ids):
    """Arquivos, horas, reprogramações e avisos acompanham a tarefa movida."""
    levou = False
    for antigo, novo in ids.items():
        levou = bool(origem.arquivos.filter(tarefa_id=antigo).update(quadro=destino, tarefa_id=novo)) or levou
        origem.apontamentos.filter(tarefa_id=antigo).update(quadro=destino, tarefa_id=novo)
        origem.reprogramacoes.filter(tarefa_id=antigo).update(quadro=destino, tarefa_id=novo)
        Notificacao.objects.filter(quadro=origem, tarefa=antigo).update(quadro=destino, tarefa=novo)
    if levou:
        Quadro.objects.filter(pk__in=(origem.pk, destino.pk)).update(arquivos_revisao=F("arquivos_revisao") + 1)


def destinos_json(equipe, quadro):
    outros = Quadro.objects.para(equipe.visto_por, editar=True).filter(equipe=equipe).exclude(pk=quadro.pk).filter(modelo_quadro=False).order_by("documento__titulo")
    return [{"id": str(pk), "titulo": titulo, "grupos": [{"id": g["id"], "nome": g["nome"]} for g in grupos]}
            for pk, titulo, grupos in outros.values_list("id", "documento__titulo", "documento__grupos")]


def erro(mensagem, status=400):
    return JsonResponse({"erro": mensagem}, status=status)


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
                fora = set(ids)
                resto = [t for t in origem.documento["tarefas"] if t["id"] not in fora]
                for i, t in enumerate(resto):
                    if fora & set(t.get("predecessoras", ())):
                        t = resto[i] = deepcopy(t)
                        t["predecessoras"] = [p for p in t["predecessoras"] if p not in fora]
                        t["tipos_vinculo"] = {p: d for p, d in t.get("tipos_vinculo", {}).items() if p not in fora}
                        for campo in ("predecessoras", "tipos_vinculo"):
                            if not t[campo]:
                                del t[campo]
                    if t.get("proxima") in fora:
                        resto[i] = {k: v for k, v in resto[i].items() if k != "proxima"}
                levar_registros(origem, destino, ids)
                salvar_documento(origem, origem.documento | {"tarefas": resto}, request.user, pessoas,
                                 transferidas=dict.fromkeys(ids, f"Movida para «{destino.documento['titulo']}»"))
            salvar_documento(destino, validado, request.user, pessoas,
                             transferidas=dict.fromkeys(ids.values(), f"{verbo} de «{origem.documento['titulo']}»"))
    except ValidationError as falha:
        return erro(falha.messages[0])
    except RevisaoDesatualizada:
        return erro("O quadro mudou enquanto você transferia. Tente de novo.", 409)
    return JsonResponse(resposta)
