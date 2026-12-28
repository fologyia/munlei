"""Operações do dono da área. O estado da área é independente do estado de cada quadro."""
from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from .auditoria import Acao, Objeto, registrar
from .documentos import texto
from .models import Equipe, Quadro
from .tempo_real import avisar_quadro
from .views import ler_json

Estado = Equipe.Estado
TRANSICOES = {
    (Estado.ATIVA, "arquivar"): Estado.ARQUIVADA,
    (Estado.ATIVA, "excluir"): Estado.LIXEIRA,
    (Estado.ARQUIVADA, "excluir"): Estado.LIXEIRA,
    (Estado.ARQUIVADA, "restaurar"): Estado.ATIVA,
    (Estado.LIXEIRA, "restaurar"): Estado.ATIVA,
}


def detalhes(area):
    return {
        "nome": area.nome, "descricao": area.descricao, "cor": area.cor, "cores": Equipe.Cor.choices,
        "estado": area.estado, "revisao": area.revisao_area, "pessoas": area.membros.count(),
        "quadros": Quadro.todos.filter(equipe=area, estado=Quadro.Estado.ATIVO, modelo_quadro=False).count(),
        "projetos": area.projetos.count(),
    }


def resumo(area):
    return {"nome": area.nome, "descricao": area.descricao, "cor": area.get_cor_display(),
            "situacao": area.get_estado_display()}


def alterar(area, dados, autor):
    acao = dados.get("acao")
    antes = resumo(area)
    if acao == "editar" and area.estado == Estado.ATIVA:
        area.nome = texto(dados.get("nome"), 80, "Nome")
        descricao = dados.get("descricao", area.descricao)
        if not isinstance(descricao, str) or dados.get("cor", area.cor) not in Equipe.Cor.values:
            raise ValidationError("Confira a descrição e a cor.")
        area.descricao = texto(descricao, 240, "Descrição") if descricao.strip() else ""
        area.cor = dados.get("cor", area.cor)
    else:
        destino = TRANSICOES.get((area.estado, acao)) if isinstance(acao, str) else None
        if not destino:
            raise ValidationError("Esta ação não está disponível para a área.")
        if destino == Estado.LIXEIRA:
            if dados.get("confirmar") is not True:
                raise ValidationError("Confirme a exclusão da área inteira.")
            area.convites.filter(encerrado_em__isnull=True).update(encerrado_em=timezone.now())
        if area.estado == Estado.ATIVA:
            # A consulta precisa ocorrer enquanto os quadros ainda estão visíveis.
            for pk in area.quadros.values_list("id", flat=True):
                avisar_quadro(pk)
        area.estado = destino

    depois = resumo(area)
    if antes == depois:
        return
    area.revisao_area += 1
    area.save(update_fields=["nome", "descricao", "cor", "estado", "revisao_area"])
    registrar(area, autor, Acao.EXCLUSAO if acao == "excluir" else Acao.ALTERACAO,
              Objeto.EQUIPE, area.id, area.nome, antes=antes, depois=depois)


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def gerir_area(request, equipe_id):
    areas = Equipe.todas.filter(dono=request.user)
    if request.method == "GET":
        return JsonResponse(detalhes(get_object_or_404(areas, pk=equipe_id)))
    try:
        dados = ler_json(request)
        with transaction.atomic():
            area = get_object_or_404(areas.select_for_update(), pk=equipe_id)
            revisao = dados.get("revisao")
            if type(revisao) is not int or revisao != area.revisao_area:
                return JsonResponse({"erro": "A área mudou. Atualize a página antes de continuar."}, status=409)
            alterar(area, dados, request.user)
            return JsonResponse({"estado": area.estado, "nome": area.nome})
    except ValidationError as erro:
        return JsonResponse({"erro": erro.messages[0]}, status=400)
