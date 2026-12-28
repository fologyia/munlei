"""Vínculos entre tarefas, editados na coluna "Depende de" e no Gantt do quadro.

Cada pedido cria, altera ou remove um vínculo só: duas pessoas na mesma tarefa não se atropelam.
As datas nunca mudam sozinhas: a resposta traz o ajuste que os vínculos pedem, e o quadro só o
aplica quando a pessoa confirma.
"""
from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from .avanco import folhas
from .dependencias import CAMPOS_DATA, ajustar_dependencias, vinculo_de, violada
from .documentos import MAX_NIVEIS, validar_tipos_vinculo
from .feriados import calendario_da_equipe
from .models import Quadro
from .quadros import salvar_documento
from .views import contexto_equipe, equipe_do_usuario, ler_json, pessoas_da_equipe

MAX_PREDECESSORAS = 100
CICLO = "Esse vínculo cria um ciclo: uma tarefa não pode depender dela mesma, do pacote em que está nem de quem já depende dela."


def fecha_ciclo(tarefas, tarefa_id, chave):
    """A predecessora escolhida já espera, de algum jeito, pela própria tarefa?

    Vale também pelos níveis: um pacote começa antes e termina depois de tudo o que está dentro dele.
    Só olha o vínculo pedido: um ciclo antigo em outra parte do quadro não impede as outras edições.
    """
    seguintes = {}
    for t in tarefas:
        inicio, fim = (t["id"], "inicio"), (t["id"], "fim")
        seguintes.setdefault(inicio, []).append(fim)
        for anterior in t.get("predecessoras", ()):
            seguintes.setdefault((anterior, "fim"), []).append(inicio)
        if pai := t.get("pai"):
            seguintes.setdefault((pai, "inicio"), []).append(inicio)
            seguintes.setdefault(fim, []).append((pai, "fim"))
    vistos, fila = set(), [(tarefa_id, "inicio")]
    while fila:
        ponto = fila.pop()
        if ponto == (chave, "fim"):
            return True
        if ponto not in vistos:
            vistos.add(ponto)
            fila.extend(seguintes.get(ponto, ()))
    return False


def vinculos_do_quadro(tarefas, calendario):
    """{tarefa: [{id, tipo, defasagem, conflito}]}, só das que dependem de alguma."""
    por_id, resultado = {t["id"]: t for t in tarefas}, {}
    for t in tarefas:
        itens = [(chave, *vinculo_de(t, chave)) for chave in t.get("predecessoras", ()) if chave in por_id]
        if itens:
            resultado[t["id"]] = [
                {"id": chave, "tipo": tipo, "defasagem": defasagem,
                 "conflito": violada(por_id[chave], t, tipo, defasagem, calendario)}
                for chave, tipo, defasagem in itens
            ]
    return resultado


def alcance(tarefas, chave):
    """A tarefa, quem depende dela (direta ou indiretamente) e os pacotes cujas datas mudam junto."""
    por_id, sucessoras = {t["id"]: t for t in tarefas}, {}
    for t in tarefas:
        for anterior in t.get("predecessoras", ()):
            sucessoras.setdefault(anterior, []).append(t["id"])
    vistas, fila = set(), [chave]
    while fila:
        atual = fila.pop()
        if atual in vistas:
            continue
        vistas.add(atual)
        fila.extend(sucessoras.get(atual, ()))
        if pai := por_id[atual].get("pai"):
            fila.append(pai)
    return vistas


def propor_ajuste(tarefas, chave, calendario):
    """(novas datas de quem precisa andar para os vínculos valerem, pendências que o ajuste não resolve)."""
    atuais = {t["id"]: t for t in tarefas}
    proposta, alvos, pendencias = [t.copy() for t in tarefas], alcance(tarefas, chave), []
    try:
        for _ in range(MAX_NIVEIS):  # um subitem que anda pode empurrar quem depende do pacote dele
            anterior = [t.copy() for t in proposta]
            pendencias = ajustar_dependencias(proposta, calendario, alvos)
            if proposta == anterior:
                break
    except OverflowError:
        return [], [{"nome": atuais[chave]["nome"], "motivo": "O ajuste passa do intervalo de datas suportado."}]
    leves = {t["id"] for t in folhas(tarefas)}  # as datas dos pacotes acompanham as dos subitens
    ajuste = [
        {"id": t["id"], **{campo: t[campo] for campo in CAMPOS_DATA}}
        for t in proposta if t["id"] in leves and any(t[campo] != atuais[t["id"]][campo] for campo in CAMPOS_DATA)
    ]
    return ajuste, [{"nome": nome, "motivo": motivo} for nome, motivo in pendencias]


def com_vinculo(tarefa, chave, dados, por_id):
    """Cópia da tarefa com o vínculo com `chave` criado, alterado ou removido."""
    predecessoras, tipos = list(tarefa.get("predecessoras", ())), dict(tarefa.get("tipos_vinculo", {}))
    if dados.get("remover") is True:
        predecessoras = [item for item in predecessoras if item != chave]
        tipos.pop(chave, None)
    else:
        if chave not in por_id:
            raise ValidationError("A tarefa escolhida não existe mais neste quadro.")
        if chave not in predecessoras:
            if len(predecessoras) >= MAX_PREDECESSORAS:
                raise ValidationError(f"Use até {MAX_PREDECESSORAS} vínculos por tarefa.")
            predecessoras.append(chave)
        pedido = {"tipo": str(dados.get("tipo") or "TI"), "defasagem": dados.get("defasagem", 0)}
        tipos = validar_tipos_vinculo(tipos | {chave: pedido}, predecessoras)
    nova = {campo: valor for campo, valor in tarefa.items() if campo not in ("predecessoras", "tipos_vinculo")}
    return nova | ({"predecessoras": predecessoras} if predecessoras else {}) | ({"tipos_vinculo": tipos} if tipos else {})


def erro(mensagem, status=400):
    return JsonResponse({"erro": mensagem}, status=status)


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def api_vinculos(request, quadro_id, tarefa_id):
    """GET lê; POST cria ou altera um vínculo ({id, tipo, defasagem}) ou o remove ({id, remover: true})."""
    enviando = request.method == "POST"
    base = get_object_or_404(Quadro.objects.filter(equipe__membros__pessoa=request.user).only("equipe_id"), id=quadro_id)
    try:
        dados = ler_json(request) if enviando else {}
    except ValidationError as falha:
        return erro(falha.messages[0])
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, base.equipe_id, bloquear=enviando)
        if enviando and not contexto_equipe(request, equipe)["planejador"]:
            return erro("Só o planejamento pode mudar os vínculos.", 403)
        quadro = get_object_or_404(equipe.quadros, id=quadro_id)
        tarefas = quadro.documento["tarefas"]
        por_id = {t["id"]: t for t in tarefas}
        if tarefa_id not in por_id:
            return erro("Esta tarefa ainda não foi salva ou não existe mais.", 404)
        if enviando:
            chave = str(dados.get("id") or "")
            try:
                nova = com_vinculo(por_id[tarefa_id], chave, dados, por_id)
            except ValidationError as falha:
                return erro(falha.messages[0])
            if dados.get("remover") is not True and fecha_ciclo(tarefas, tarefa_id, chave):
                return erro(CICLO)
            candidatas = [nova if t["id"] == tarefa_id else t for t in tarefas]
            salvar_documento(quadro, quadro.documento | {"tarefas": candidatas}, request.user,
                             {pessoa["id"]: pessoa["nome"] for pessoa in pessoas_da_equipe(equipe)})
            tarefas = quadro.documento["tarefas"]
        calendario = calendario_da_equipe(equipe)
    ajuste, pendencias = propor_ajuste(tarefas, tarefa_id, calendario)
    return JsonResponse({"vinculos": vinculos_do_quadro(tarefas, calendario), "ajuste": ajuste, "pendencias": pendencias})
