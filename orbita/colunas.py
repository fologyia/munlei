"""Dados de leitura para as colunas de histórico e de quadros conectados."""
from uuid import UUID

from django.contrib.auth.decorators import login_required
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET

from .conexoes import conexoes
from .models import EventoAuditoria, Quadro


def historico(quadro):
    atuais = {t["id"] for t in quadro.documento["tarefas"]}
    eventos = EventoAuditoria.objects.filter(
        equipe_id=quadro.equipe_id, quadro_id=quadro.id, objeto=EventoAuditoria.Objeto.TAREFA,
    ).order_by("ocorrido_em", "id").values_list("alvo_id", "acao", "ocorrido_em", "autor_nome", "contexto__restaurada")
    resultado = {}
    for chave, acao, data, nome, restaurada in eventos.iterator():
        if chave not in atuais:
            continue
        linha = resultado.setdefault(chave, {})
        entrada = [timezone.localtime(data).isoformat(timespec="seconds"), nome]
        if acao in (EventoAuditoria.Acao.CRIACAO, EventoAuditoria.Acao.IMPORTACAO) and not restaurada:
            linha.setdefault("criacao", entrada)
        linha["atualizacao"] = entrada
    return resultado


def espelhos(quadro, colunas, pessoa):
    conectores = [c["id"] for c in colunas if c["tipo"] == "quadro"]
    destinos = set()
    for tarefa in quadro.documento["tarefas"]:
        for chave in conectores:
            valor = tarefa.get("campos", {}).get(chave)
            if valor:
                try:
                    destinos.add(UUID(valor))
                except ValueError:
                    continue  # valor anterior a uma conversão de coluna
    resultado = {}
    outros = Quadro.objects.para(pessoa).filter(equipe_id=quadro.equipe_id, id__in=destinos).exclude(pk=quadro.pk)
    for pk, doc in outros.values_list("id", "documento").iterator():
        principais = [t for t in doc["tarefas"] if not t.get("pai") and t["status"] != "cancelado"]
        resultado[str(pk)] = {
            "nome": doc["titulo"], "total": len(principais),
            "feitas": sum(t["status"] == "feito" for t in principais),
        }
    return resultado


@never_cache
@login_required
@require_GET
def dados_colunas(request, quadro_id):
    quadro = get_object_or_404(Quadro.objects.para(request.user), pk=quadro_id)
    colunas = quadro.documento.get("layout", {}).get("colunas", [])
    tipos = {c["tipo"] for c in colunas}
    return JsonResponse({
        "historico": historico(quadro) if tipos & {"criacao", "atualizacao"} else {},
        "espelhos": espelhos(quadro, colunas, request.user) if "espelho" in tipos else {},
        "conexoes": conexoes(quadro, colunas, request.user),
    })
