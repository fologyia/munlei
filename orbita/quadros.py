from django.db import transaction
from django.db.models import Count
from django.utils import timezone

from .auditoria import registrar_quadro
from .avanco import consolidar_datas
from .avisos import avisar_mencoes
from .dependencias import MODOS, acompanhar
from .excluidas import guardar, que_voltam
from .models import Quadro
from .recorrencia import repetir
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


def salvar_documento(quadro, documento, autor, nomes, *, operacao=None, importacao=False, arquivar=None, transferidas=None, automacoes=None, com_regras=True):
    """Grava uma nova revisão e registra seus efeitos na mesma transação.

    `transferidas`: {id: frase} das tarefas que vieram de outro quadro ou foram para ele (ver orbita.transferir).
    `automacoes`: {id: [nomes]} das tarefas que uma automação por horário mudou; as de evento rodam aqui.
    `com_regras`: falso no que uma automação de outro quadro grava aqui, para uma não chamar a outra sem fim.
    Na importação a data de conclusão vem só da planilha: sem ela, a tarefa fica sem data.
    """
    from .automacoes import frases_de_saida, gravar, gravar_fora, rodar  # evita import circular
    from .feriados import calendario_da_equipe
    from .planejamento_api import avanco_mudou, registrar_medicao
    from .reprogramacoes import registrar_mudancas
    from .vinculos_avanco import aplicar_vinculos, propagar_avanco

    anterior, transferidas, motor = quadro.documento, transferidas or {}, None
    voltaram, seguiram = que_voltam(quadro, documento), set()
    if quadro.dependencias and not importacao and documento != anterior:  # antes das automações, que podem reagir às datas novas
        tarefas, seguiram = acompanhar(anterior["tarefas"], documento["tarefas"], quadro.dependencias,
                                       lambda: calendario_da_equipe(quadro.equipe), {*voltaram, *transferidas})
        documento = documento | {"tarefas": tarefas}
    if com_regras and not importacao and documento != anterior and (motor := rodar(quadro, anterior, documento, {*voltaram, *transferidas})):
        documento, nomes = documento | {"tarefas": motor.tarefas}, motor.pessoas | nomes
        transferidas = transferidas | frases_de_saida(motor)
    tarefas = documento["tarefas"] if importacao else datar_conclusoes(anterior, documento["tarefas"])
    if not importacao:
        tarefas = repetir(quadro, anterior, documento | {"tarefas": tarefas}, timezone.localdate())
    documento = documento | {"tarefas": consolidar_datas(aplicar_vinculos(quadro, tarefas))}
    if documento == anterior and not (motor and motor.fora):
        return

    automacoes = (automacoes or {}) | (motor.tocadas if motor else {})
    for chave in seguiram:
        automacoes[chave] = [*automacoes.get(chave, ()), f"dependências em modo {MODOS[quadro.dependencias].lower()}"]
    campos = {
        "documento": documento,
        "excluidas": [i for i in guardar(quadro, documento, arquivar) if i["tarefa"]["id"] not in transferidas],
        "revisao": quadro.revisao + 1,
        "ultima_operacao": operacao,
        "modificado_em": timezone.now(),
    }
    with transaction.atomic():
        if not Quadro.objects.filter(pk=quadro.pk, revisao=quadro.revisao).update(**campos):
            raise RevisaoDesatualizada
        for campo, valor in campos.items():
            setattr(quadro, campo, valor)
        registrar_quadro(quadro, autor, anterior, nomes, restauradas=voltaram, arquivando=bool(arquivar), transferidas=transferidas,
                         automacoes=automacoes)
        if motor:
            gravar(motor, quadro)
        if avanco_mudou(anterior, documento):
            registrar_medicao(quadro, nomes.get(str(autor.id), autor.first_name) if autor else "Órbita")
        registrar_mudancas(quadro, anterior, autor)
        conhecidas = [t for t in documento["tarefas"] if t["id"] in transferidas]
        avisar_mencoes(quadro, {"tarefas": [*anterior["tarefas"], *voltaram.values(), *conhecidas]}, autor)
        if motor:
            gravar_fora(motor, quadro)
        avisar_quadro(quadro.pk, quadro.revisao)
        propagar_avanco(quadro, autor, nomes)
