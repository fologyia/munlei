from django.db import transaction
from django.db.models import Count
from django.utils import timezone

from .auditoria import registrar_quadro
from .avanco import consolidar_datas
from .avisos import avisar_mencoes
from .excluidas import guardar, que_voltam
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


def datar_conclusoes(anterior, tarefas):
    """Quem acabou de ser concluída recebe a data de hoje; o que já estava concluído sem data continua sem data."""
    abertas = {t["id"] for t in anterior["tarefas"] if t["status"] != "feito"}
    hoje = timezone.localdate().isoformat()
    return [
        t | {"conclusao": hoje} if t["status"] == "feito" and t["id"] in abertas and not t.get("conclusao") else t
        for t in tarefas
    ]


def salvar_documento(quadro, documento, autor, nomes, *, operacao=None, importacao=False, arquivar=None):
    """Grava uma nova revisão e registra seus efeitos na mesma transação.

    Na importação a data de conclusão vem só da planilha: sem ela, a tarefa fica sem data.
    """
    from .planejamento_api import avanco_mudou, registrar_medicao  # evita import circular
    from .reprogramacoes import registrar_mudancas
    from .vinculos_avanco import aplicar_vinculos, propagar_avanco

    anterior = quadro.documento
    tarefas = documento["tarefas"] if importacao else datar_conclusoes(anterior, documento["tarefas"])
    documento = documento | {"tarefas": consolidar_datas(aplicar_vinculos(quadro, tarefas))}
    if documento == anterior:
        return

    voltaram = que_voltam(quadro, documento)
    campos = {
        "documento": documento,
        "excluidas": guardar(quadro, documento, arquivar),
        "revisao": quadro.revisao + 1,
        "ultima_operacao": operacao,
        "modificado_em": timezone.now(),
    }
    with transaction.atomic():
        if not Quadro.objects.filter(pk=quadro.pk, revisao=quadro.revisao).update(**campos):
            raise RevisaoDesatualizada
        for campo, valor in campos.items():
            setattr(quadro, campo, valor)
        registrar_quadro(quadro, autor, anterior, nomes, restauradas=voltaram, arquivando=bool(arquivar))
        if avanco_mudou(anterior, documento):
            registrar_medicao(quadro, nomes.get(str(autor.id), autor.first_name) if autor else "Órbita")
        registrar_mudancas(quadro, anterior, autor)
        avisar_mencoes(quadro, {"tarefas": [*anterior["tarefas"], *voltaram.values()]}, autor)
        avisar_quadro(quadro.pk, quadro.revisao)
        propagar_avanco(quadro, autor, nomes)
