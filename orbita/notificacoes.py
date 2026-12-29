"""Sino do topo (avisos de todas as equipes da pessoa) e as regras de aviso de cada equipe."""
from datetime import timedelta

from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Count, Max, Q
from django.http import JsonResponse
from django.shortcuts import redirect, render
from django.urls import reverse
from django.utils import timezone
from django.utils.functional import SimpleLazyObject
from django.utils.http import urlencode
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_http_methods

from .auditoria import Acao, Objeto, registrar
from .automacoes import resumo_da_equipe
from .models import Equipe, Membro, Notificacao, Quadro
from .views import PAPEIS_PLANEJAMENTO, api_login, contexto_equipe, equipe_do_usuario, ler_json, pessoa_para_quadro

AVISOS_POR_VEZ, MAX_MARCADOS = 20, 200
REGRAS = ("avisar_atribuicao", "avisar_bloqueio", "avisar_prazo", "antecedencia_prazo")
MAX_ANTECEDENCIA, PERIODO_USO = 30, timedelta(days=30)


def avisos_visiveis(pessoa):
    return Notificacao.objects.filter(
        Q(quadro=None) | Q(quadro__in=Quadro.objects.para(pessoa)),
        destinatario__pessoa=pessoa, destinatario__equipe__estado=Equipe.Estado.ATIVA,
    )


def avisos_pendentes(pessoa):
    return avisos_visiveis(pessoa).filter(lida_em__isnull=True).count()


def topo(request):
    """Contagem do sino, em qualquer página (processador de contexto dos templates)."""
    return {"avisos_pendentes": SimpleLazyObject(
        lambda: avisos_pendentes(request.user) if request.user.is_authenticated else 0
    ), "email_ativo": settings.EMAIL_ATIVO}


@never_cache
@login_required
@require_GET
def notificacoes(request, equipe_id):
    """O endereço da antiga página de avisos abre o sino."""
    equipe = equipe_do_usuario(request.user, equipe_id)
    return redirect(f"{reverse('equipe', args=[equipe.id])}?avisos=1")


def marcar_avisos(avisos, dados):
    """{"ids": [...], "lida": bool} ou {"todas": true}. Devolve os que mudaram, para poder desfazer."""
    ids, lida = dados.get("ids"), dados.get("lida", True)
    if type(lida) is not bool or (dados.get("todas") is not True and (
        not isinstance(ids, list) or len(ids) > MAX_MARCADOS or not all(type(chave) is int for chave in ids)
    )):
        raise ValidationError("Os avisos informados são inválidos.")
    if dados.get("todas") is not True:
        avisos = avisos.filter(id__in=ids)
    mudam = list(avisos.filter(lida_em__isnull=lida).order_by("-id").values_list("id", flat=True))
    Notificacao.objects.filter(id__in=mudam).update(lida_em=timezone.now() if lida else None)
    return mudam


def endereco(aviso):
    if not aviso["quadro_id"]:
        return ""
    quadro = reverse("quadro", args=[aviso["quadro_id"]])
    if not aviso["tarefa"]:
        return quadro
    if aviso["tipo"] == Notificacao.Tipo.PENDENCIA:
        return f"{quadro}?{urlencode({'pendencias': aviso['tarefa']})}"
    # a menção e a atualização de quem acompanha levam à conversa; os demais avisos, aos campos da tarefa
    aba = "conversa" if aviso["tipo"] in (Notificacao.Tipo.MENCAO, Notificacao.Tipo.INSCRICAO) else "campos"
    return f"{quadro}?{urlencode({'tarefa': aviso['tarefa'], 'aba': aba})}"


@never_cache
@require_http_methods(["GET", "POST"])
def api_avisos(request):
    if not request.user.is_authenticated:
        return api_login()
    avisos = avisos_visiveis(request.user)
    if request.method == "POST":
        try:
            mudaram = marcar_avisos(avisos, ler_json(request))
        except ValidationError as erro:
            return JsonResponse({"erro": erro.messages[0]}, status=400)
        return JsonResponse({"pendentes": avisos_pendentes(request.user), "ids": mudaram[:MAX_MARCADOS]})
    if request.GET.get("contar") == "1":
        return JsonResponse({"pendentes": avisos_pendentes(request.user)})
    filtro = request.GET.get("filtro")
    if filtro == "pendentes":
        avisos = avisos.filter(lida_em__isnull=True)
    elif filtro == Notificacao.Tipo.MENCAO:
        avisos = avisos.filter(tipo=Notificacao.Tipo.MENCAO)
    if (antes := request.GET.get("antes", "")).isdecimal() and len(antes) <= 18:
        avisos = avisos.filter(id__lt=int(antes))
    varias = Membro.objects.filter(pessoa=request.user, equipe__estado=Equipe.Estado.ATIVA).count() > 1
    linhas = list(avisos.order_by("-id").values(
        "id", "tipo", "mensagem", "criada_em", "lida_em", "tarefa", "quadro_id", "quadro__documento__titulo",
        "destinatario__equipe__nome",
    )[:AVISOS_POR_VEZ + 1])
    return JsonResponse({
        "avisos": [{
            "id": aviso["id"], "tipo": aviso["tipo"], "titulo": Notificacao.Tipo(aviso["tipo"]).label,
            "mensagem": aviso["mensagem"], "criada_em": aviso["criada_em"], "lida": aviso["lida_em"] is not None,
            "quadro": aviso["quadro_id"], "quadro_titulo": aviso["quadro__documento__titulo"] or "", "tarefa": aviso["tarefa"],
            "equipe": aviso["destinatario__equipe__nome"] if varias else "", "url": endereco(aviso),
        } for aviso in linhas[:AVISOS_POR_VEZ]],
        "mais": len(linhas) > AVISOS_POR_VEZ,
        "pendentes": avisos_pendentes(request.user),
    })


# ---------------------------------------------------------------- automações
def retrato_automacoes(equipe):
    """As regras, quem planeja (recebe o aviso de tarefa parada) e quanto cada tipo de aviso foi usado no último mês."""
    usos = Notificacao.objects.filter(
        destinatario__equipe=equipe, criada_em__gte=timezone.now() - PERIODO_USO,
    ).order_by().values_list("tipo").annotate(Count("id"), Max("criada_em"))
    planejam = [
        pessoa_para_quadro(m.pessoa_id, m.pessoa.first_name, False)
        for m in equipe.membros.select_related("pessoa").filter(pessoa__is_active=True).order_by("pessoa__first_name", "pessoa_id")
        if m.pessoa_id == equipe.dono_id or m.papel in PAPEIS_PLANEJAMENTO
    ]
    return {
        "regras": {campo: getattr(equipe, campo) for campo in REGRAS}, "planejam": planejam, "quadros": resumo_da_equipe(equipe),
        "usos": {tipo: {"total": total, "ultimo": ultimo} for tipo, total, ultimo in usos},
    }


def mudar_regras(equipe, autor, dados):
    """{"avisar_prazo": false} ou {"antecedencia_prazo": 5}: muda só o que veio."""
    if not dados or not dados.keys() <= set(REGRAS) or any(type(v) is not type(getattr(equipe, c)) for c, v in dados.items()):
        raise ValidationError("A mudança enviada é inválida.")
    if not 0 <= dados.get("antecedencia_prazo", 0) <= MAX_ANTECEDENCIA:
        raise ValidationError(f"Use de 0 a {MAX_ANTECEDENCIA} dias.")
    antes = {campo: getattr(equipe, campo) for campo in dados}
    if antes == dados:
        return
    for campo, valor in dados.items():
        setattr(equipe, campo, valor)
    equipe.save(update_fields=list(dados))
    registrar(equipe, autor, Acao.ALTERACAO, Objeto.CONFIG, equipe.id, "Automações de notificações", antes=antes, depois=dados)


@never_cache
@login_required
@require_GET
def automacoes(request, equipe_id):
    equipe = equipe_do_usuario(request.user, equipe_id, administrador=True)
    return render(request, "orbita/automacoes.html", contexto_equipe(request, equipe) | {"dados": retrato_automacoes(equipe)})


@never_cache
@require_http_methods(["GET", "POST"])
def api_automacoes(request, equipe_id):
    if not request.user.is_authenticated:
        return api_login()
    try:
        with transaction.atomic():
            equipe = equipe_do_usuario(request.user, equipe_id, administrador=True, bloquear=request.method == "POST")
            if request.method == "POST":
                mudar_regras(equipe, request.user, ler_json(request))
    except ValidationError as erro:
        return JsonResponse({"erro": erro.messages[0]}, status=400)
    return JsonResponse(retrato_automacoes(equipe))
