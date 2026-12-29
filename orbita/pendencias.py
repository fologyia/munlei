"""Pendências: o que um projeto está esperando para andar.

Cada uma diz o que falta, com quem está e até quando. Pode ficar na linha do projeto ou numa etapa dele; o projeto soma as
das etapas. Se trava, o projeto aparece travado no quadro, no farol, na carteira e em Minhas atividades até ela ser resolvida.
Quem edita o quadro registra e resolve; quem registrou, o responsável por ela e o planejamento corrigem.
"""
from collections import defaultdict
from datetime import date, timedelta

from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from .acesso import com_acesso
from .auditoria import Acao, Objeto, registrar
from .avanco import descendentes
from .avisos import aviso, gravar_avisos_de_prazo
from .documentos import responsaveis_da_tarefa
from .models import Notificacao, Pendencia, Quadro
from .status import encerrada
from .tempo_real import avisar_quadro
from .validacao import data_opcional
from .views import PAPEIS_PLANEJAMENTO, contexto_equipe, equipe_do_usuario, ler_json

Tipo = Pendencia.Tipo
MAX_TEXTO, MAX_NOME, MAX_ABERTAS = 300, 60, 50


# ---------------------------------------------------------------- totais
def com_quem(pendencia):
    return pendencia.responsavel.first_name if pendencia.responsavel else pendencia.responsavel_nome


def urgencia(pendencia):
    return not pendencia.trava, pendencia.prazo or date.max, pendencia.criado_em, pendencia.id


def totais(tarefas, registros, hoje):
    """{tarefa: abertas, quantas travam, vencidas, resolvidas e a mais urgente}, com as das etapas somadas em cada nível.

    Uma etapa já encerrada não trava o projeto, mesmo com pendência esquecida em aberto.
    """
    por_id = {t["id"]: t for t in tarefas}
    soma = defaultdict(lambda: {"n": 0, "travam": 0, "vencidas": 0, "resolvidas": 0})
    for p in sorted(registros, key=urgencia):
        tarefa, viva, vistas = por_id.get(p.tarefa_id), True, set()
        while tarefa and tarefa["id"] not in vistas:
            vistas.add(tarefa["id"])
            total = soma[tarefa["id"]]
            if p.resolvida_em:
                total["resolvidas"] += 1
            else:
                viva = viva and not encerrada(tarefa)
                total["n"] += 1
                total["vencidas"] += bool(viva and p.prazo and p.prazo < hoje)
                if "texto" not in total or (viva and p.trava and not total["travam"]):
                    total |= {"tipo": p.tipo, "tipo_nome": p.get_tipo_display(), "texto": p.descricao, "quem": com_quem(p),
                              "prazo": p.prazo.isoformat() if p.prazo else ""}
                total["travam"] += viva and p.trava
            tarefa = por_id.get(tarefa.get("pai"))
    return dict(soma)


def resumo_pendencias(quadro, hoje):
    return {"tarefas": totais(quadro.documento["tarefas"], quadro.pendencias.select_related("responsavel"), hoje),
            "opcoes": [[k, str(v)] for k, v in Tipo.choices]}


def abertas_por_quadro(quadros, hoje):
    """{quadro: totais} das pendências abertas, para as telas que juntam vários quadros."""
    registros = defaultdict(list)
    for p in Pendencia.objects.filter(quadro__in=[q.pk for q in quadros], resolvida_em__isnull=True).select_related("responsavel"):
        registros[p.quadro_id].append(p)
    return {q.pk: totais(q.documento["tarefas"], registros[q.pk], hoje) for q in quadros if q.pk in registros}


def travadas(total):
    """Ids das tarefas travadas no resultado de `totais`."""
    return {chave for chave, t in (total or {}).items() if t["travam"]}


def com_a_pessoa(pessoa, quadros, hoje):
    """As pendências abertas que esperam por ela, das tarefas ainda em andamento, a mais urgente primeiro."""
    por_quadro, linhas = {q.pk: q for q in quadros}, []
    for p in Pendencia.objects.filter(responsavel=pessoa, resolvida_em__isnull=True, quadro__in=por_quadro):
        quadro = por_quadro[p.quadro_id]
        por_id = {t["id"]: t for t in quadro.documento["tarefas"]}
        tarefa = por_id.get(p.tarefa_id)
        if tarefa and not encerrada(tarefa):
            linhas.append({"pendencia": p, "quadro": quadro, "tarefa": tarefa, "vencida": bool(p.prazo and p.prazo < hoje),
                           "projeto": por_id[tarefa["pai"]]["nome"] if tarefa.get("pai") in por_id else ""})
    return sorted(linhas, key=lambda l: (l["pendencia"].prazo or date.max, l["pendencia"].id))


# ---------------------------------------------------------------- avisos
def cortar(texto, tamanho):
    return texto if len(texto) <= tamanho else texto[:tamanho - 1].rstrip() + "…"


def frase(pendencia):
    partes = [f"{pendencia.get_tipo_display()}: {pendencia.descricao}"]
    if quem := com_quem(pendencia):
        partes.append(f"com {quem}")
    if pendencia.prazo:
        partes.append(f"até {pendencia.prazo:%d/%m/%Y}")
    if not pendencia.trava:
        partes.append("não trava")
    return " · ".join(partes)


def membros_que_veem(quadro):
    """{id da pessoa: Membro}, com quem está na equipe sem acesso ao Órbita: pode ser responsável, só não recebe aviso."""
    return {str(m.pessoa_id): m for m in quadro.equipe.membros.filter(pessoa__in=com_acesso(quadro)).select_related("pessoa")}


def avisar(quadro, membros, pessoas, autor, chave, tarefa, mensagem):
    """Ninguém recebe aviso do que acabou de fazer, nem dois do mesmo assunto."""
    quem = dict.fromkeys(p for p in map(str, filter(None, pessoas)) if p in membros and membros[p].pessoa.is_active and p != str(autor.pk))
    Notificacao.objects.bulk_create(
        [aviso(membros[p].id, quadro.id, tarefa["id"], Notificacao.Tipo.PENDENCIA, chave, cortar(mensagem, 254)) for p in quem], ignore_conflicts=True)
    return set(quem)


def avisar_aberta(quadro, membros, pendencia, tarefa, autor):
    """Quem precisa resolver e, se trava, quem cuida do projeto e o planejamento."""
    equipe, avisados = quadro.equipe, set()
    texto, nome = cortar(pendencia.descricao, 130), cortar(tarefa["nome"], 70)
    if equipe.avisar_atribuicao and pendencia.responsavel_id:
        avisados = avisar(quadro, membros, [pendencia.responsavel_id], autor, f"{pendencia.id}:com:{pendencia.responsavel_id}", tarefa,
                          f"Pendência com você em «{nome}»: {texto}")
    if equipe.avisar_bloqueio and pendencia.trava:
        planejam = [m.pessoa_id for m in membros.values() if m.pessoa_id == equipe.dono_id or m.papel in PAPEIS_PLANEJAMENTO]
        avisar(quadro, membros, [p for p in map(str, [*responsaveis_da_tarefa(tarefa), *planejam]) if p not in avisados], autor,
               f"{pendencia.id}:trava", tarefa, f"«{nome}» está travada: {texto}")


def avisar_resolvida(quadro, membros, pendencia, tarefa, autor):
    if quadro.equipe.avisar_bloqueio:
        avisar(quadro, membros, [pendencia.aberta_por_id, *responsaveis_da_tarefa(tarefa)], autor,
               f"{pendencia.id}:resolvida:{pendencia.resolvida_em.isoformat()}", tarefa,
               f"{autor.first_name} resolveu a pendência de «{cortar(tarefa['nome'], 70)}»: {cortar(pendencia.descricao, 130)}")


def enfileirar_vencimentos(hoje):
    """Avisa quem precisa resolver quando o prazo chega e quando passa. Chamada junto com os avisos de prazo das tarefas."""
    abertas = defaultdict(list)
    for p in Pendencia.objects.filter(resolvida_em__isnull=True, responsavel__isnull=False, prazo__isnull=False,
                                      quadro__equipe__avisar_prazo=True).select_related("quadro__equipe"):
        if p.prazo <= hoje + timedelta(days=p.quadro.equipe.antecedencia_prazo):
            abertas[p.quadro_id].append(p)
    avisos = []
    for quadro in Quadro.objects.filter(pk__in=abertas).select_related("equipe"):
        membros, por_id = membros_que_veem(quadro), {t["id"]: t for t in quadro.documento["tarefas"]}
        for p in abertas[quadro.pk]:
            membro, tarefa = membros.get(str(p.responsavel_id)), por_id.get(p.tarefa_id)
            if membro and membro.pessoa.is_active and tarefa and not encerrada(tarefa):
                quando = "venceu em" if p.prazo < hoje else "vence em"
                avisos.append(aviso(membro.id, quadro.id, tarefa["id"], Notificacao.Tipo.PENDENCIA, f"{p.id}:{quando}:{p.prazo}:{p.responsavel_id}",
                                    cortar(f"A pendência de «{cortar(tarefa['nome'], 70)}» {quando} {p.prazo:%d/%m/%Y}: {p.descricao}", 254)))
    return gravar_avisos_de_prazo(avisos)


# ---------------------------------------------------------------- API
def pode_corrigir(pendencia, usuario, planejador):
    return planejador or usuario.id in (pendencia.aberta_por_id, pendencia.responsavel_id)


def lista_json(registros, tarefa_id, nomes, usuario, planejador, hoje):
    """Abertas primeiro, da mais urgente; depois as resolvidas, da mais recente."""
    abertas = sorted((p for p in registros if not p.resolvida_em), key=urgencia)
    resolvidas = sorted((p for p in registros if p.resolvida_em), key=lambda p: p.resolvida_em, reverse=True)
    return [{
        "id": p.id, "tipo": p.tipo, "tipo_nome": p.get_tipo_display(), "descricao": p.descricao, "trava": p.trava,
        "responsavel": str(p.responsavel_id or ""), "quem": com_quem(p), "prazo": p.prazo.isoformat() if p.prazo else "",
        "vencida": bool(not p.resolvida_em and p.prazo and p.prazo < hoje), "aberta_por": p.aberta_por_nome,
        "aberta_em": timezone.localdate(p.criado_em).isoformat(), "resolvida_por": p.resolvida_por_nome,
        "resolvida_em": timezone.localdate(p.resolvida_em).isoformat() if p.resolvida_em else "", "solucao": p.solucao,
        "etapa": nomes[p.tarefa_id] if p.tarefa_id != tarefa_id else "", "pode_editar": pode_corrigir(p, usuario, planejador),
    } for p in (*abertas, *resolvidas)]


def texto(dados, campo, maximo, nome):
    valor = dados.get(campo) or ""
    if not isinstance(valor, str) or "\x00" in valor:
        raise ValidationError(f"{nome}: escreva um texto.")
    valor = " ".join(valor.split())
    if len(valor) > maximo:
        raise ValidationError(f"{nome}: use até {maximo} caracteres.")
    return valor


def preencher(pendencia, dados, membros):
    if dados.get("tipo") not in Tipo.values:
        raise ValidationError("Escolha o que está faltando.")
    if type(dados.get("trava", True)) is not bool:
        raise ValidationError("Diga se a pendência trava o projeto.")
    pendencia.tipo, pendencia.trava = dados["tipo"], dados.get("trava", True)
    pendencia.descricao = texto(dados, "descricao", MAX_TEXTO, "Descrição")
    if not pendencia.descricao:
        raise ValidationError("Descreva o que falta, para quem vai resolver entender.")
    escolhida, antes = dados.get("responsavel") or "", str(pendencia.responsavel_id or "")
    if escolhida and escolhida == antes:
        pass  # quem saiu da equipe continua na pendência até alguém trocar
    elif escolhida:
        membro = membros.get(escolhida) if isinstance(escolhida, str) else None
        if not membro:
            raise ValidationError("Escolha alguém que vê este quadro, ou escreva o nome de quem é de fora.")
        pendencia.responsavel, pendencia.responsavel_nome = membro.pessoa, membro.pessoa.first_name[:MAX_NOME]
    else:
        pendencia.responsavel, pendencia.responsavel_nome = None, texto(dados, "quem", MAX_NOME, "Com quem está")
    prazo = data_opcional(dados.get("prazo") or "")
    pendencia.prazo = date.fromisoformat(prazo) if prazo else None


def erro(mensagem, status=400):
    return JsonResponse({"erro": mensagem}, status=status)


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def api_pendencias(request, quadro_id, tarefa_id):
    """GET lista as pendências da tarefa e das etapas dela.

    POST registra ({tipo, descricao, trava, responsavel ou quem, prazo}), corrige (o mesmo com {id}), resolve
    ({resolver: id, solucao}), reabre ({reabrir: id}) ou exclui ({remover: id}).
    """
    enviando, usuario = request.method == "POST", request.user
    base = get_object_or_404(Quadro.objects.para(usuario).only("equipe_id"), id=quadro_id)
    try:
        dados = ler_json(request) if enviando else {}
        with transaction.atomic():
            equipe = equipe_do_usuario(usuario, base.equipe_id, bloquear=enviando)
            planejador = contexto_equipe(request, equipe)["planejador"]
            quadro = get_object_or_404(equipe.quadros, id=quadro_id)
            quadro.equipe = equipe
            tarefas = quadro.documento["tarefas"]
            por_id = {t["id"]: t for t in tarefas}
            if tarefa_id not in por_id:
                return erro("Esta tarefa ainda não foi salva ou não existe mais.", 404)
            nomes = {tarefa_id: por_id[tarefa_id]["nome"]} | {t["id"]: t["nome"] for t in descendentes(tarefas, tarefa_id)}
            registros = quadro.pendencias.filter(tarefa_id__in=nomes).select_related("responsavel")
            if enviando:
                acao = next((a for a in ("resolver", "reabrir", "remover", "id") if a in dados), "")
                pendencia, antes = None, ""
                if acao:
                    chave = dados[acao]
                    pendencia = registros.filter(id=chave).first() if type(chave) is int and 0 < chave < 2**63 else None
                    if pendencia is None:
                        return erro("Esta pendência não existe mais.", 404)
                    antes = f"Resolvida · {frase(pendencia)}" if pendencia.resolvida_em else frase(pendencia)
                    if acao in ("id", "remover") and not pode_corrigir(pendencia, usuario, planejador):
                        return erro("Só quem registrou, o responsável por ela ou o planejamento pode mudar esta pendência.", 403)
                elif registros.filter(tarefa_id=tarefa_id, resolvida_em__isnull=True).count() >= MAX_ABERTAS:
                    raise ValidationError(f"Uma tarefa pode ter até {MAX_ABERTAS} pendências abertas.")
                tarefa, membros = por_id[pendencia.tarefa_id if pendencia else tarefa_id], membros_que_veem(quadro)
                if acao == "remover":
                    pendencia.delete()
                    depois = ""
                elif acao == "resolver":
                    if pendencia.resolvida_em:
                        return erro("Esta pendência já foi resolvida.", 409)
                    pendencia.solucao = texto(dados, "solucao", MAX_TEXTO, "Como foi resolvida")
                    pendencia.resolvida_em, pendencia.resolvida_por_nome = timezone.now(), usuario.first_name[:MAX_NOME]
                    pendencia.save(update_fields=["solucao", "resolvida_em", "resolvida_por_nome"])
                    depois = f"Resolvida: {pendencia.solucao}" if pendencia.solucao else "Resolvida"
                    avisar_resolvida(quadro, membros, pendencia, tarefa, usuario)
                elif acao == "reabrir":
                    if not pendencia.resolvida_em:
                        return erro("Esta pendência já está aberta.", 409)
                    pendencia.resolvida_em, pendencia.resolvida_por_nome, pendencia.solucao = None, "", ""
                    pendencia.save(update_fields=["solucao", "resolvida_em", "resolvida_por_nome"])
                    depois = frase(pendencia)
                else:
                    if pendencia and pendencia.resolvida_em:
                        return erro("Reabra a pendência antes de mudar o texto dela.", 409)
                    pendencia = pendencia or Pendencia(quadro=quadro, tarefa_id=tarefa_id, aberta_por=usuario, aberta_por_nome=usuario.first_name[:MAX_NOME])
                    preencher(pendencia, dados, membros)
                    pendencia.save()
                    depois = frase(pendencia)
                    avisar_aberta(quadro, membros, pendencia, tarefa, usuario)
                registrar(equipe, usuario, Acao.ALTERACAO, Objeto.TAREFA, tarefa["id"], tarefa["nome"],
                          antes={"pendencia": antes}, depois={"pendencia": depois}, quadro=quadro)
                avisar_quadro(quadro.pk, quadro.revisao)
            hoje = timezone.localdate()
            itens = lista_json(registros.all(), tarefa_id, nomes, usuario, planejador, hoje)
            resumo = resumo_pendencias(quadro, hoje)
    except ValidationError as falha:
        return erro(falha.messages[0])
    return JsonResponse({"itens": itens, "pendencias": resumo})
