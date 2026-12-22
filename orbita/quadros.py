from django.db import transaction
from django.db.models import Count
from django.utils import timezone

from .auditoria import registrar_quadro
from .avanco import consolidar_datas
from .avisos import avisar_mencoes
from .models import Quadro
from .tempo_real import avisar_quadro


class RevisaoDesatualizada(Exception):
    pass


def resumo_arquivos(quadro):
    contagens = (
        quadro.arquivos.exclude(tarefa_id="").order_by()
        .values("tarefa_id").annotate(total=Count("id")).values_list("tarefa_id", "total")
    )
    return {"revisao": quadro.arquivos_revisao, "por_tarefa": dict(contagens)}


def salvar_documento(quadro, documento, autor, nomes, *, operacao=None):
    """Grava uma nova revisão e registra seus efeitos na mesma transação."""
    anterior = quadro.documento
    documento = documento | {"tarefas": consolidar_datas(documento["tarefas"])}
    if documento == anterior:
        return

    campos = {
        "documento": documento,
        "revisao": quadro.revisao + 1,
        "ultima_operacao": operacao,
        "modificado_em": timezone.now(),
    }
    with transaction.atomic():
        if not Quadro.objects.filter(pk=quadro.pk, revisao=quadro.revisao).update(**campos):
            raise RevisaoDesatualizada
        for campo, valor in campos.items():
            setattr(quadro, campo, valor)
        registrar_quadro(quadro, autor, anterior, nomes)
        from .planejamento_api import avanco_mudou, registrar_medicao  # evita import circular
        if avanco_mudou(anterior, documento):
            registrar_medicao(quadro, nomes.get(str(autor.id), autor.first_name) if autor else "Órbita")
        avisar_mencoes(quadro, anterior, autor)
        avisar_quadro(quadro.pk, quadro.revisao)
