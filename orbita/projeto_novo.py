"""Projeto novo de uma vez: a linha na carteira, com código, coordenador e prazo, já com as etapas dos moldes escolhidos.

Um molde só deixa as etapas direto na linha; com dois ou mais (mecânico, elétrico, civil), cada um fica num subitem com o
nome dele e todos começam no mesmo dia. Sem molde, nasce só a linha. Tudo entra em uma gravação: ou cria inteiro ou nada.
"""
from uuid import uuid4

from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import Http404, JsonResponse
from django.shortcuts import get_object_or_404
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from .carteira import coluna_coordenador
from .documentos import CARGOS
from .etapas import MAX_NOME, coluna_do_codigo, com_etapas, erro, ler_dia, ler_pessoas, moldes_json, montar_etapas
from .feriados import calendario_da_equipe
from .importacao import igualar
from .kanban import verificar_limites
from .models import Quadro
from .planejamento import obter_molde
from .planilhas import normalizar
from .quadros import RevisaoDesatualizada, salvar_documento
from .status import ao_nascer
from .views import contexto_equipe, equipe_do_usuario, ler_json, pessoas_da_equipe

MAX_MOLDES, MAX_CODIGO = 6, 60


def ler_texto(valor, limite, nome):
    if not isinstance(valor or "", str) or len(valor := " ".join((valor or "").split())) > limite:
        raise ValidationError(f"{nome} pode ter até {limite} caracteres.")
    return valor


def ler_codigo(documento, coluna, valor):
    """O código da linha, recusado se outro projeto do quadro já o usa."""
    codigo = ler_texto(valor, MAX_CODIGO, coluna["nome"] if coluna else "O código")
    if not codigo or not coluna:
        return ""
    igual = next((t for t in documento["tarefas"] if not t.get("pai") and (v := t.get("campos", {}).get(coluna["id"]))
                  and igualar(v) == igualar(codigo)), None)
    if igual:
        raise ValidationError(f"{coluna['nome']} {codigo} já existe neste quadro: “{igual['nome']}”. Para pôr etapas nesse projeto, use o menu ⋯ da linha dele.")
    return codigo


def ler_coordenador(coluna, valor, membros):
    if not coluna or not valor:
        return ""
    if coluna["tipo"] == "texto":
        return ler_texto(valor, 120, coluna["nome"])
    if not isinstance(valor, str) or valor not in (membros if coluna["tipo"] == "pessoa" else coluna.get("opcoes", ())):
        raise ValidationError(f"Escolha uma opção da coluna {coluna['nome']}.")
    return valor


def coluna_projetista(documento):
    return next((c for c in (documento.get("layout") or {}).get("colunas", ()) if c["tipo"] in ("lista", "texto") and normalizar(c["nome"]) == "projetista"), None)


def nome_do_projetista(coluna, nome):
    """A coluna Projetista acompanha quem foi escolhido para o cargo, quando ela aceita esse nome."""
    if not coluna or not nome:
        return ""
    return nome if coluna["tipo"] == "texto" else next((o for o in coluna.get("opcoes", ()) if normalizar(o) == normalizar(nome)), "")


def linha_nova(documento, dados, nomes):
    """A tarefa principal do projeto e as datas pedidas, ainda fora do documento."""
    nome = ler_texto(dados.get("nome"), MAX_NOME, "O nome")
    if not nome:
        raise ValidationError("Dê um nome ao projeto.")
    grupo = dados.get("grupo") or documento["grupos"][0]["id"]
    if grupo not in [g["id"] for g in documento["grupos"]]:
        raise ValidationError("Esse grupo não existe mais. Escolha outro.")
    pessoa = dados.get("pessoa") or ""
    if pessoa and (not isinstance(pessoa, str) or pessoa not in nomes):
        raise ValidationError("Escolha um responsável que participa da equipe.")
    pessoas, inicio, prazo = ler_pessoas(dados, set(nomes)), ler_dia(dados.get("inicio"), "Início"), ler_dia(dados.get("prazo"), "Prazo")
    codigo, coordenador = coluna_do_codigo(documento), coluna_coordenador(documento)
    projetista = coluna_projetista(documento)
    quem_projeta = next((pessoas[c] for c in CARGOS if c.startswith("projetista") and pessoas.get(c)), None)
    status, campos = ao_nascer(documento)
    for coluna, valor in ((codigo, ler_codigo(documento, codigo, dados.get("codigo"))),
                          (coordenador, ler_coordenador(coordenador, dados.get("coordenador"), nomes)),
                          (projetista, nome_do_projetista(projetista, nomes.get(quem_projeta)))):
        if valor:
            campos[coluna["id"]] = valor
    # a primeira previsão é o prazo combinado; com etapas datadas, as datas da linha passam a vir delas
    fim = prazo if inicio and prazo and prazo >= inicio else None
    linha = {"id": str(uuid4()), "grupo": grupo, "nome": nome, "pessoa": pessoa, "status": status,
             "inicio": inicio.isoformat() if inicio else "", "fim": fim.isoformat() if fim else "", "prazo": prazo.isoformat() if prazo else ""}
    return linha | ({"campos": campos} if campos else {}), pessoas, inicio


def ler_moldes(equipe, chaves):
    if not isinstance(chaves, list) or len(chaves) > MAX_MOLDES or len({str(c) for c in chaves}) != len(chaves):
        raise ValidationError(f"Escolha até {MAX_MOLDES} moldes diferentes.")
    try:
        return [obter_molde(equipe, str(chave))[0] for chave in chaves]
    except Http404:
        raise ValidationError("Um dos moldes não existe mais. Escolha de novo.") from None


def com_projeto(documento, linha, moldes, pessoas, inicio, calendario):
    """(documento com o projeto no fim do grupo dele, ids criados)."""
    novo, ids = documento | {"tarefas": [*documento["tarefas"], linha]}, [linha["id"]]
    for molde in moldes:
        pacote = molde["nome"][:MAX_NOME] if len(moldes) > 1 else ""
        try:
            novas = montar_etapas(novo, linha, molde["passos"], [""] * len(molde["passos"]), pessoas, inicio, calendario, pacote)
        except OverflowError:
            raise ValidationError("Escolha uma data de início que comporte todas as etapas.") from None
        novo = com_etapas(novo, linha, novas)
        ids += [t["id"] for t in novas]
    return novo, ids


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def api_projeto_novo(request, quadro_id):
    """GET diz o que a janela precisa; POST {nome, codigo, grupo, pessoa, coordenador, prazo, inicio, moldes, pessoas} cria o projeto."""
    enviando = request.method == "POST"
    base = get_object_or_404(Quadro.objects.para(request.user).only("equipe_id"), id=quadro_id)
    try:
        dados = ler_json(request) if enviando else {}
        with transaction.atomic():
            equipe = equipe_do_usuario(request.user, base.equipe_id, bloquear=enviando)
            if not contexto_equipe(request, equipe)["planejador"]:
                return erro("Só o planejamento pode criar projetos com etapas.", 403)
            quadro = get_object_or_404(equipe.quadros, id=quadro_id)
            quadro.equipe = equipe
            if not enviando:
                coluna, codigo = coluna_coordenador(quadro.documento), coluna_do_codigo(quadro.documento)
                return JsonResponse({"moldes": moldes_json(equipe), "cargos": CARGOS, "codigo": codigo["nome"] if codigo else "",
                                     "coordenador": coluna and {"nome": coluna["nome"], "tipo": coluna["tipo"], "opcoes": coluna.get("opcoes", [])}})
            nomes = {p["id"]: p["nome"] for p in pessoas_da_equipe(equipe)}
            linha, pessoas, inicio = linha_nova(quadro.documento, dados, nomes)
            novo, ids = com_projeto(quadro.documento, linha, ler_moldes(equipe, dados.get("moldes", [])), pessoas, inicio, calendario_da_equipe(equipe))
            verificar_limites(quadro.documento, novo)
            salvar_documento(quadro, novo, request.user, nomes)
    except ValidationError as falha:
        return erro(falha.messages[0])
    except RevisaoDesatualizada:
        return erro("O quadro mudou enquanto o projeto era criado. Tente de novo.", 409)
    return JsonResponse({"id": linha["id"], "criadas": ids})
