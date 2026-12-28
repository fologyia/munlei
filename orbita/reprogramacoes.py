"""Reprogramações: cada mudança da data de término prevista, com o motivo.

O servidor registra a mudança ao gravar o quadro, só nos quadros que têm a coluna Reprogramações.
O motivo pode ser informado na hora ou depois; até lá a mudança aparece como pendente. Definir a
primeira data, ou mudar a data de uma tarefa já encerrada, não é reprogramação.
"""
from collections import defaultdict
from datetime import date

from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from .auditoria import Acao, Objeto, registrar
from .avanco import folhas
from .models import Pessoa, Quadro, Reprogramacao
from .status import encerrada
from .tempo_real import avisar_quadro
from .views import contexto_equipe, equipe_do_usuario, ler_json

Motivo = Reprogramacao.Motivo


def ativa(documento):
    return any(c["id"] == "reprogramacao" for c in (documento.get("layout") or {}).get("colunas", []))


def registrar_mudancas(quadro, anterior, autor):
    if not ativa(quadro.documento):
        return
    antes = {t["id"]: t["fim"] for t in anterior["tarefas"]}
    mudancas = [(t["id"], antes[t["id"]], t["fim"]) for t in folhas(quadro.documento["tarefas"])
                if t["id"] in antes and antes[t["id"]] != t["fim"] and not encerrada(t)]
    if not mudancas:
        return
    ultimas = {}
    for registro in quadro.reprogramacoes.filter(tarefa_id__in=[chave for chave, _, _ in mudancas]):
        ultimas.setdefault(registro.tarefa_id, registro)
    hoje, novas = timezone.localdate(), []
    for chave, de, para in mudancas:
        ultima = ultimas.get(chave)
        de, para = (date.fromisoformat(v) if v else None for v in (de, para))
        if de is None:
            # só continua uma reprogramação quando a data tinha sido retirada antes
            continua = ultima is not None and ultima.para is None
        else:
            # ajustes seguidos da mesma pessoa, no mesmo dia, são uma mudança só
            continua = (ultima is not None and not ultima.motivo and ultima.para == de and autor is not None
                        and ultima.autor_id == autor.pk and timezone.localdate(ultima.criado_em) == hoje)
        if continua:
            if ultima.de == para:
                ultima.delete()  # voltou à data de partida
            else:
                ultima.para = para
                ultima.save(update_fields=["para"])
        elif de is not None:
            novas.append(Reprogramacao(quadro=quadro, tarefa_id=chave, de=de, para=para, autor=autor if isinstance(autor, Pessoa) else None,
                                       autor_nome=(autor.first_name if autor else "Órbita")[:60]))
    Reprogramacao.objects.bulk_create(novas)


def primeiros_terminos(quadro):
    """O término que cada tarefa tinha antes da primeira reprogramação (id → data ISO)."""
    primeiros = {}
    for chave, de in quadro.reprogramacoes.order_by("criado_em", "id").values_list("tarefa_id", "de"):
        primeiros.setdefault(chave, de.isoformat())
    return primeiros


def resumo_reprogramacoes(quadro):
    """Totais por tarefa e por motivo; None quando o quadro não acompanha reprogramações."""
    if not ativa(quadro.documento):
        return None
    ids = {t["id"] for t in quadro.documento["tarefas"]}
    tarefas = defaultdict(lambda: {"n": 0, "pendentes": 0, "dias": 0})
    motivos = defaultdict(lambda: {"n": 0, "dias": 0})
    for r in quadro.reprogramacoes.all():
        if r.tarefa_id not in ids:
            continue
        dias = (r.para - r.de).days if r.para else 0
        for total in (tarefas[r.tarefa_id], motivos[r.motivo]):
            total["n"] += 1
            total["dias"] += dias
        tarefas[r.tarefa_id]["pendentes"] += not r.motivo
    nomes = dict(Motivo.choices)
    return {
        "tarefas": dict(tarefas),
        "motivos": sorted(({"codigo": k, "nome": nomes.get(k, "Falta o motivo")} | v for k, v in motivos.items()),
                          key=lambda m: (-m["n"], m["nome"])),
        "opcoes": [[k, str(v)] for k, v in Motivo.choices],
    }


def pode_corrigir(registro, usuario, planejador):
    return not registro.motivo or planejador or registro.autor_id == usuario.id


def lista_json(quadro, tarefa_id, usuario, planejador):
    return [
        {"id": r.id, "de": r.de.isoformat(), "para": r.para.isoformat() if r.para else "", "motivo": r.motivo,
         "motivo_nome": r.get_motivo_display() if r.motivo else "", "observacao": r.observacao, "autor": r.autor_nome,
         "data": timezone.localdate(r.criado_em).isoformat(), "pode_editar": pode_corrigir(r, usuario, planejador)}
        for r in quadro.reprogramacoes.filter(tarefa_id=tarefa_id)
    ]


def erro(mensagem, status):
    return JsonResponse({"erro": mensagem}, status=status)


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def api_reprogramacoes(request, quadro_id, tarefa_id):
    """Lista (GET) ou informa o motivo ({motivo, observacao, id?}); sem id, vale para a última pendente da tarefa."""
    enviando = request.method == "POST"
    base = get_object_or_404(Quadro.objects.para(request.user).only("equipe_id"), id=quadro_id)
    try:
        dados = ler_json(request) if enviando else {}
    except ValidationError as falha:
        return erro(falha.messages[0], 400)
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, base.equipe_id, bloquear=enviando)
        planejador = contexto_equipe(request, equipe)["planejador"]
        quadro = get_object_or_404(equipe.quadros, id=quadro_id)
        tarefa = next((t for t in quadro.documento["tarefas"] if t["id"] == tarefa_id), None)
        if tarefa is None:
            return erro("Esta tarefa ainda não foi salva ou não existe mais.", 404)
        if enviando:
            motivo, observacao, chave = dados.get("motivo"), dados.get("observacao") or "", dados.get("id")
            if motivo not in Motivo.values:
                return erro("Escolha o motivo da mudança de data.", 400)
            if not isinstance(observacao, str) or len(observacao.strip()) > 200 or "\x00" in observacao:
                return erro("A observação deve ter até 200 caracteres.", 400)
            registros = quadro.reprogramacoes.filter(tarefa_id=tarefa_id)
            if chave is None:
                registro = registros.filter(motivo="").first()
                if registro is None:
                    return erro("Esta mudança de data ainda não foi gravada.", 409)
            else:
                registro = registros.filter(id=chave).first() if type(chave) is int and 0 < chave < 2**63 else None
                if registro is None:
                    return erro("Esta reprogramação não existe mais.", 404)
            if not pode_corrigir(registro, request.user, planejador):
                return erro("Só quem mudou a data ou o planejamento pode corrigir o motivo.", 403)
            antes = {"motivo_reprogramacao": registro.get_motivo_display() if registro.motivo else "", "descricao": registro.observacao}
            registro.motivo, registro.observacao = motivo, observacao.strip()
            registro.save(update_fields=["motivo", "observacao"])
            para = f"{registro.para:%d/%m/%Y}" if registro.para else "sem data"
            registrar(equipe, request.user, Acao.ALTERACAO, Objeto.TAREFA, tarefa_id, tarefa["nome"], antes=antes,
                      depois={"motivo_reprogramacao": registro.get_motivo_display(), "descricao": registro.observacao},
                      quadro=quadro, contexto={"reprogramacao": f"{registro.de:%d/%m/%Y} → {para}"})
            avisar_quadro(quadro.pk, quadro.revisao)
        itens = lista_json(quadro, tarefa_id, request.user, planejador)
        resumo = resumo_reprogramacoes(quadro)
    return JsonResponse({"itens": itens, "reprogramacoes": resumo})
