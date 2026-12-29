"""Etapas de um projeto dentro da linha dele no quadro.

Aplicar um molde a uma tarefa cria as etapas como subitens, soltas ou juntas num subitem com o nome do molde: um projeto
pode receber vários (mecânico, elétrico, civil). Pela tela de moldes se escolhe antes o projeto (api_destinos). Daí em
diante o % real dela vem das etapas (pelo peso ou pela duração, ver orbita.avanco); quem não quer esse detalhe segue
informando o % à mão.
"""
from datetime import date
from uuid import uuid4

from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import Http404, JsonResponse
from django.shortcuts import get_object_or_404
from django.urls import reverse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_http_methods

from .avanco import descendentes
from .busca import MAX_TERMO, colunas_procuradas, procurar, simplificar
from .cronogramas import MOLDES_INICIAIS, distribuir_datas, molde_inicial
from .documentos import CARGOS, MAX_NIVEIS
from .feriados import calendario_da_equipe
from .kanban import verificar_limites
from .models import Quadro, VinculoAvanco
from .planejamento import obter_molde
from .quadros import RevisaoDesatualizada, salvar_documento
from .status import ao_nascer, coluna_status, encerrada, etiqueta, operacional, rotulos
from .views import contexto_equipe, equipe_do_usuario, ler_json, pessoas_da_equipe

FEITA, FORA = "feita", "fora"
MAX_NOME, MAX_DESTINOS, MAX_CARTEIRAS = 120, 30, 6
# os mais usados para medir um projeto vêm primeiro na lista
PRIMEIROS = ("projeto-engenharia", "marcos-medicao")


def coluna_do_codigo(documento):
    """A coluna que identifica a linha (a NTI, numa carteira de OS)."""
    return next((c for c in (documento.get("layout") or {}).get("colunas", ()) if c.get("chave")), None)


def nivel_de(tarefa, por_id):
    nivel = 1
    while tarefa.get("pai"):
        tarefa, nivel = por_id[tarefa["pai"]], nivel + 1
    return nivel


def montar_etapas(documento, tarefa, passos, situacoes, pessoas, inicio, calendario, pacote=""):
    """As tarefas novas, na ordem: fase com mais de uma etapa vira um subitem que agrupa as dela.

    `situacoes`: uma por passo ("" a fazer, "feita" ou "fora"); `pessoas`: {cargo: id}; sem `inicio`, ficam sem datas.
    `pacote`: nome do subitem que junta tudo; vazio, as etapas ficam direto na tarefa.
    """
    usados = [(p, s) for p, s in zip(passos, situacoes, strict=True) if s != FORA]
    if not usados:
        raise ValidationError("Deixe pelo menos uma etapa.")
    fases = {}
    for passo, _ in usados:
        fases[passo["fase"]] = fases.get(passo["fase"], 0) + 1
    agrupa = {fase for fase, n in fases.items() if n > 1 and len(fases) > 1}
    por_id = {t["id"]: t for t in documento["tarefas"]}
    if nivel_de(tarefa, por_id) + (2 if agrupa else 1) + bool(pacote) > MAX_NIVEIS:
        raise ValidationError(f"Esta tarefa já está fundo demais: o quadro aceita até {MAX_NIVEIS} níveis.")

    status, valores = ao_nascer(documento)
    concluida = coluna_status(documento).get("concluidos", ["feito"])
    concluida = "feito" if "feito" in concluida else concluida[0]

    def nova(nome, pai, **extras):
        base = {"id": str(uuid4()), "grupo": tarefa["grupo"], "pai": pai, "nome": nome, "pessoa": "", "status": status,
                "inicio": "", "fim": "", "prazo": ""}
        return base | ({"campos": dict(valores)} if valores else {}) | extras

    raiz = nova(pacote, tarefa["id"]) if pacote else tarefa
    novas, pacotes, etapas = [raiz] if pacote else [], {}, []
    for passo, situacao in usados:
        pai = raiz["id"]
        if passo["fase"] in agrupa:
            if passo["fase"] not in pacotes:
                pacotes[passo["fase"]] = nova(passo["fase"], pai)
                novas.append(pacotes[passo["fase"]])
            pai = pacotes[passo["fase"]]["id"]
        # avanço 0 desde o começo: "em andamento" sem % não deixa o projeto inteiro sem número
        etapa = nova(passo["nome"], pai, pessoa=pessoas.get(passo["cargo"], ""), dias=passo["dias"], avanco=0)
        if passo["cargo"]:
            etapa["cargo"] = passo["cargo"]
        if passo.get("peso"):
            etapa["peso"] = passo["peso"]
        if situacao == FEITA:
            etapa["status"] = operacional(coluna_status(documento), concluida)
            etapa.pop("avanco")
            etapa["campos"] = {k: v for k, v in etapa.get("campos", {}).items() if k != "status"} | (
                {"status": concluida} if concluida != "feito" else {})
        novas.append(etapa)
        etapas.append(etapa)
    if inicio:
        distribuir_datas(etapas, inicio, calendario)
        abertas = [e for e in etapas if not encerrada(e)]
        for anterior, etapa in zip(abertas, abertas[1:]):
            etapa["predecessoras"] = [anterior["id"]]
    return novas


def soltar_do_prazo(tarefas, tarefa):
    """Antes de as datas virem das etapas, solta a previsão que é igual ao prazo, na tarefa e em quem a contém.

    Um pacote cujo prazo é igual ao término leva o prazo junto (orbita.avanco.consolidar_datas); aqui ele é o combinado e fica.
    """
    por_id, acima = {t["id"]: t for t in tarefas}, set()
    while tarefa:
        acima.add(tarefa["id"])
        tarefa = por_id.get(tarefa.get("pai"))
    return [t | {"fim": ""} if t["id"] in acima and t["fim"] and t["prazo"] == t["fim"] else t for t in tarefas]


def com_etapas(documento, tarefa, novas):
    """O documento com as etapas logo abaixo da tarefa. A duração fica oculta se o quadro ainda não a usava."""
    tarefas = documento["tarefas"]
    if any(t.get("fim") for t in novas):
        tarefas = soltar_do_prazo(tarefas, tarefa)
    familia = {tarefa["id"]} | {t["id"] for t in descendentes(tarefas, tarefa["id"])}
    fim = max(i for i, t in enumerate(tarefas) if t["id"] in familia) + 1
    novo = documento | {"tarefas": [*tarefas[:fim], *novas, *tarefas[fim:]]}
    layout = documento.get("layout")
    if layout and not any(t.get("dias") or t.get("cargo") for t in tarefas):
        ocultas = [c["id"] for c in layout["colunas"] if c.get("oculta")]
        novo["layout"] = layout | {"abas": [
            a | {"ocultas": [*a.get("ocultas", ocultas), "dias"]} if a["tipo"] == "tabela" else a for a in layout["abas"]]}
    return novo


def moldes_json(equipe):
    chaves = [*PRIMEIROS, *(c for c in MOLDES_INICIAIS if c not in PRIMEIROS)]
    proprios = [{"chave": str(m.id), "nome": m.nome, "passos": m.passos} for m in equipe.moldes.order_by("nome", "id")]
    return [*proprios, *(molde_inicial(c) for c in chaves)]


def ler_dia(valor, nome):
    try:
        dia = date.fromisoformat(valor) if valor else None
    except (TypeError, ValueError):
        raise ValidationError(f"{nome} em uma data inválida.") from None
    if dia and dia.year < 1900:
        raise ValidationError(f"{nome} em uma data inválida.")
    return dia


def ler_pessoas(dados, membros):
    """{cargo: id} de quem faz cada parte."""
    pessoas = dados.get("pessoas", {})
    if not isinstance(pessoas, dict) or any(p and (not isinstance(p, str) or p not in membros) for p in pessoas.values()):
        raise ValidationError("Escolha responsáveis que participam da equipe.")
    return pessoas


def ler_pedido(dados, passos, membros):
    situacoes = dados.get("situacoes", [""] * len(passos))
    if not isinstance(situacoes, list) or len(situacoes) != len(passos) or any(s not in ("", FEITA, FORA) for s in situacoes):
        raise ValidationError("O molde mudou enquanto esta janela estava aberta. Escolha o molde de novo.")
    pessoas, inicio = ler_pessoas(dados, membros), ler_dia(dados.get("inicio"), "Início")
    pacote = dados.get("pacote", "")
    if not isinstance(pacote, str) or len(pacote.strip()) > MAX_NOME:
        raise ValidationError(f"O nome do subitem pode ter até {MAX_NOME} caracteres.")
    return situacoes, pessoas, inicio, " ".join(pacote.split())


def erro(mensagem, status=400):
    return JsonResponse({"erro": mensagem}, status=status)


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def api_etapas(request, quadro_id, tarefa_id):
    """GET lista os moldes; POST {molde, situacoes, pessoas, inicio, pacote} cria as etapas dentro da tarefa."""
    enviando = request.method == "POST"
    base = get_object_or_404(Quadro.objects.para(request.user).only("equipe_id"), id=quadro_id)
    try:
        dados = ler_json(request) if enviando else {}
        with transaction.atomic():
            equipe = equipe_do_usuario(request.user, base.equipe_id, bloquear=enviando)
            if not contexto_equipe(request, equipe)["planejador"]:
                return erro("Só o planejamento pode criar as etapas do projeto.", 403)
            quadro = get_object_or_404(equipe.quadros, id=quadro_id)
            quadro.equipe = equipe
            tarefa = next((t for t in quadro.documento["tarefas"] if t["id"] == tarefa_id), None)
            if tarefa is None:
                return erro("Esta tarefa ainda não foi salva ou não existe mais.", 404)
            if not enviando:
                return JsonResponse({"moldes": moldes_json(equipe), "cargos": CARGOS})
            if encerrada(tarefa):
                raise ValidationError("Esta tarefa já foi encerrada. Mude o status antes de criar as etapas.")
            if quadro.vinculos_avanco.filter(tarefa_id=tarefa_id).exists():
                raise ValidationError("O % desta tarefa vem do cronograma de outro quadro. Desfaça essa ligação antes de usar etapas.")
            try:
                molde, _ = obter_molde(equipe, str(dados.get("molde") or ""))
            except Http404:
                raise ValidationError("Escolha um molde.") from None
            nomes = {p["id"]: p["nome"] for p in pessoas_da_equipe(equipe)}
            situacoes, pessoas, inicio, pacote = ler_pedido(dados, molde["passos"], set(nomes))
            try:
                novas = montar_etapas(quadro.documento, tarefa, molde["passos"], situacoes, pessoas, inicio, calendario_da_equipe(equipe), pacote)
            except OverflowError:
                raise ValidationError("Escolha uma data de início que comporte todas as etapas.") from None
            novo = com_etapas(quadro.documento, tarefa, novas)
            verificar_limites(quadro.documento, novo)
            salvar_documento(quadro, novo, request.user, nomes)
    except ValidationError as falha:
        return erro(falha.messages[0])
    except RevisaoDesatualizada:
        return erro("O quadro mudou enquanto as etapas eram criadas. Tente de novo.", 409)
    return JsonResponse({"criadas": [t["id"] for t in novas]})


@never_cache
@login_required
@require_GET
def api_destinos(request, equipe_id):
    """Projetos que podem receber um molde: sem `q`, as tarefas principais dos quadros mexidos por último; com `q`, também subitens."""
    equipe = equipe_do_usuario(request.user, equipe_id)
    if not contexto_equipe(request, equipe)["planejador"]:
        return erro("Só o planejamento pode criar as etapas do projeto.", 403)
    termo = " ".join(simplificar(request.GET.get("q", "")[:MAX_TERMO]).split())
    palavras = termo.split()
    # quem recebe o avanço de outro quadro não pode ter etapas próprias
    ligadas = set(VinculoAvanco.objects.filter(quadro__equipe=equipe).values_list("quadro_id", "tarefa_id"))
    achadas, onde_criar = [], []
    quadros = Quadro.objects.para(request.user).filter(equipe=equipe).order_by("-modificado_em", "id")
    for ordem, (quadro_id, documento) in enumerate(quadros.values_list("id", "documento").iterator(chunk_size=16)):
        titulo, colunas = simplificar(documento["titulo"]), colunas_procuradas(documento)
        codigo = (coluna_do_codigo(documento) or {}).get("id")
        if codigo:  # carteiras: é onde um projeto novo costuma nascer
            onde_criar.append({"nome": documento["titulo"], "url": reverse("quadro", args=[quadro_id])})
        por_id, nomes = {t["id"]: t for t in documento["tarefas"]}, rotulos(documento)
        for posicao, tarefa in enumerate(documento["tarefas"]):
            if encerrada(tarefa) or (quadro_id, tarefa["id"]) in ligadas or nivel_de(tarefa, por_id) >= MAX_NIVEIS:
                continue
            if palavras:
                achado = procurar(tarefa, colunas, titulo, termo, palavras)
                if achado is None and all(p in titulo for p in palavras) and not tarefa.get("pai"):
                    achado = 6, None  # o nome do quadro traz os projetos dele, depois dos outros
                if achado is None:
                    continue
                nota = achado[0]
            elif tarefa.get("pai"):
                continue
            else:
                nota = 0
            achadas.append(((nota, bool(tarefa.get("pai")), ordem, posicao), {
                "id": tarefa["id"], "nome": tarefa["nome"], "quadro": documento["titulo"], "url": reverse("quadro", args=[quadro_id]),
                "dentro_de": por_id[tarefa["pai"]]["nome"] if tarefa.get("pai") else "",
                "codigo": tarefa.get("campos", {}).get(codigo, "") if codigo else "", "status": nomes[etiqueta(tarefa)],
            }))
    achadas.sort(key=lambda item: item[0])
    return JsonResponse({"tarefas": [linha for _, linha in achadas[:MAX_DESTINOS]], "total": len(achadas), "carteiras": onde_criar[:MAX_CARTEIRAS]})
