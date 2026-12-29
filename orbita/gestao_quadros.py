"""Gestão dos quadros e dos modelos de estrutura de uma equipe."""
from copy import deepcopy
from uuid import UUID

from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import Http404, JsonResponse
from django.shortcuts import get_object_or_404, render
from django.urls import reverse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_http_methods

from .acesso import filtro
from .auditoria import Acao, Objeto, registrar
from .automacoes import copiar_automacoes
from .documentos import responsaveis_da_tarefa, texto
from .formularios import copiar_formularios
from .models import AcessoQuadro, Projeto, Quadro
from .pessoas import sem_responsavel
from .status import etiqueta, encerrada, rotulos
from .tempo_real import avisar_quadro
from .views import contexto_equipe, equipe_do_usuario, ler_json

Estado = Quadro.Estado
SECOES = {"arquivados": "Arquivados", "lixeira": "Lixeira", "modelos": "Modelos de quadro"}


@never_cache
@login_required
@require_GET
def biblioteca(request, equipe_id):
    equipe = equipe_do_usuario(request.user, equipe_id, planejador=True)
    secao = request.GET.get("aba", "arquivados")
    if secao not in SECOES:
        raise Http404
    estado = {"arquivados": Estado.ARQUIVADO, "lixeira": Estado.LIXEIRA, "modelos": Estado.ATIVO}[secao]
    itens = Quadro.todos.filter(filtro(request.user), equipe=equipe, estado=estado)
    if secao == "modelos":
        itens = itens.filter(modelo_quadro=True)
    return render(request, "orbita/biblioteca_quadros.html", contexto_equipe(request, equipe) | {
        "secoes": SECOES, "secao": secao, "itens": itens.select_related("projeto").order_by("-modificado_em", "id"),
    })


def copiar(q, nome, autor, *, estrutura, modelo):
    doc = deepcopy(q.documento)
    doc["titulo"] = nome
    if estrutura:
        doc["tarefas"] = []
        doc.pop("inicio_planejado", None)
        doc.pop("molde", None)
        for aba in doc.get("layout", {}).get("abas", []):
            aba.pop("conteudo", None)
            aba.pop("filtros", None)
            aba.pop("ordem_cartoes", None)
    else:
        for t in doc["tarefas"]:
            for chave in ("conversa", "referencias", "ref_externa", "inscritos"):
                t.pop(chave, None)
    novo = Quadro.todos.create(equipe=q.equipe, documento=doc, modelo_quadro=modelo, tipo=q.tipo, privado=q.privado, dependencias=q.dependencias)
    # a cópia de um quadro privado continua privada, com as mesmas pessoas
    acessos = dict(q.acessos.values_list("pessoa_id", "nivel")) if q.privado or not (estrutura or modelo) else {}
    if q.privado:
        acessos[autor.pk] = AcessoQuadro.Nivel.EDITAR
    AcessoQuadro.objects.bulk_create(AcessoQuadro(quadro=novo, pessoa_id=p, nivel=n) for p, n in acessos.items())
    copiar_automacoes(q, novo, autor)
    copiar_formularios(q, novo, autor)
    # Uma cópia não deve disparar avisos de atribuição para a equipe inteira.
    registrar(q.equipe, autor, Acao.CRIACAO, Objeto.QUADRO, novo.id, nome, quadro=novo,
              depois={"titulo": nome, "situacao": "Modelo de quadro" if modelo else "Ativo"},
              contexto={"origem": str(q.id)})
    return novo


def previa(q):
    pessoas = {str(pk): nome for pk, nome in q.equipe.membros.values_list("pessoa_id", "pessoa__first_name")}
    grupos = {g["id"]: g["nome"] for g in q.documento["grupos"]}
    nomes = rotulos(q.documento)
    return [{
        "id": t["id"], "nome": t["nome"], "grupo": grupos.get(t["grupo"], ""),
        "pessoas": ", ".join(pessoas[p] for p in responsaveis_da_tarefa(t) if p in pessoas),
        "status": t["status"], "rotulo": nomes[etiqueta(t)], "prazo": t.get("prazo") or t.get("fim") or "",
    } for t in q.documento["tarefas"]]


def dados_quadro(q, planejador):
    tarefas = q.documento["tarefas"]
    return {
        "nome": q.documento["titulo"], "revisao": q.revisao, "estado": q.estado, "modelo": q.modelo_quadro,
        "tipo": q.tipo, "tipos": Quadro.Tipo.choices, "principais": sum(not t.get("pai") for t in tarefas),
        "tarefas": len(tarefas), "abertas": sum(not encerrada(t) for t in tarefas), "arquivos": q.arquivos.count(),
        "projeto": str(q.projeto_id or ""), "projeto_nome": q.projeto.titulo if q.projeto_id else "",
        "projetos": list(q.equipe.projetos.exclude(estado=Projeto.Estado.ARQUIVADO)
                         .order_by("titulo").values_list("id", "titulo")) if planejador else [],
        "url": reverse("quadro", args=[q.id]),
    }


def mudar_estado(q, acao):
    if acao == "restaurar" and q.estado != Estado.ATIVO:
        q.estado = Estado.ATIVO
        # Uma pessoa pode ter saído da equipe durante o arquivamento.
        membros = {str(k) for k in q.equipe.membros.values_list("pessoa_id", flat=True)}
        for i, t in enumerate(q.documento["tarefas"]):
            for removido in set(responsaveis_da_tarefa(t)) - membros:
                t = sem_responsavel(t, removido)
            q.documento["tarefas"][i] = t
    elif acao == "arquivar" and q.estado == Estado.ATIVO and not q.modelo_quadro:
        q.estado = Estado.ARQUIVADO
    elif acao == "excluir" and q.estado != Estado.LIXEIRA:
        q.estado = Estado.LIXEIRA
    else:
        raise ValidationError("Esta ação não está disponível para o quadro.")


def resumo(q):
    return {"titulo": q.documento["titulo"], "situacao": q.get_estado_display(),
            "tipo_quadro": q.get_tipo_display(), "projeto_quadro": q.projeto.titulo if q.projeto_id else None}


def alterar(q, autor, acao, dados):
    ativo = q.estado == Estado.ATIVO
    acoes_copia = ("usar",) if q.modelo_quadro else ("duplicar", "modelo")
    if ativo and acao in acoes_copia:
        return copiar(q, texto(dados.get("nome"), 80, "Nome"), autor,
                      estrutura=acao != "duplicar" or dados.get("estrutura") is True, modelo=acao == "modelo")

    antes, projeto_anterior = resumo(q), q.projeto_id
    if ativo and acao == "renomear":
        q.documento["titulo"] = texto(dados.get("nome"), 80, "Nome")
    elif ativo and acao == "tipo" and not q.modelo_quadro:
        if dados.get("tipo") not in Quadro.Tipo.values:
            raise ValidationError("Escolha um tipo de quadro.")
        q.tipo = dados["tipo"]
    elif ativo and acao == "mover" and not q.modelo_quadro:
        projeto = dados.get("projeto")
        if not isinstance(projeto, str):
            raise ValidationError("Escolha um projeto ou a opção sem projeto.")
        try:
            q.projeto = get_object_or_404(q.equipe.projetos.exclude(estado=Projeto.Estado.ARQUIVADO),
                                          id=UUID(projeto)) if projeto else None
        except ValueError:
            raise ValidationError("Projeto inválido.")
    else:
        mudar_estado(q, acao)
    depois = resumo(q)
    if antes != depois or projeto_anterior != q.projeto_id:
        q.revisao += 1
        q.ultima_operacao = None
        q.save(update_fields=["documento", "projeto", "tipo", "estado", "revisao", "ultima_operacao", "modificado_em"])
        registrar(q.equipe, autor, Acao.EXCLUSAO if acao == "excluir" else Acao.ALTERACAO,
                  Objeto.QUADRO, q.id, q.documento["titulo"], antes=antes, depois=depois, quadro=q)
        avisar_quadro(q.pk, q.revisao)
    return q


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def gerir(request, equipe_id, quadro_id):
    gravar = request.method == "POST"
    try:
        dados = ler_json(request) if gravar else {}
        acao = dados.get("acao")
        with transaction.atomic():
            equipe = equipe_do_usuario(request.user, equipe_id, bloquear=gravar)
            planejador = contexto_equipe(request, equipe)["planejador"]
            if gravar and not planejador and acao != "renomear":
                raise Http404
            qs = Quadro.todos.filter(filtro(request.user), equipe=equipe) if planejador else equipe.quadros.all()
            q = get_object_or_404(qs.select_for_update() if gravar else qs, pk=quadro_id)
            q.equipe = equipe
            if not gravar:
                dados = dados_quadro(q, planejador)
                if request.GET.get("previa") == "1" and q.estado == Estado.ATIVO and not q.modelo_quadro:
                    dados["linhas"] = previa(q)
                return JsonResponse(dados)
            if type(dados.get("revisao")) is not int or dados["revisao"] != q.revisao:
                return JsonResponse({"erro": "O quadro mudou. Reabra o menu para conferir a versão atual."}, status=409)
            resultado = alterar(q, request.user, acao, dados)
            return JsonResponse({"id": resultado.id, "nome": resultado.documento["titulo"],
                                 "url": reverse("quadro", args=[resultado.id])})
    except ValidationError as erro:
        return JsonResponse({"erro": erro.messages[0]}, status=400)
