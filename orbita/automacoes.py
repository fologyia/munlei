"""Automações guardadas no banco: rodar a cada gravação e nos horários, histórico e a API da tela.

O que cada regra faz está em orbita.regras. As de evento rodam dentro de `salvar_documento`; as de data e de horário, no
serviço de avisos (`notificar_prazos --intervalo`). Cada vez que uma regra roda fica em ExecucaoAutomacao por 90 dias.
"""
import logging
from datetime import timedelta
from uuid import UUID, uuid4

from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Count, F, Max, Q
from django.http import Http404, JsonResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from .acesso import com_acesso
from .auditoria import Acao, Objeto, Sistema, registrar
from .avisos import aviso
from .documentos import texto
from .feriados import calendario_da_equipe
from .models import Automacao, Equipe, ExecucaoAutomacao, Notificacao, Quadro
from .regras import DE_DATA, Motor, campos, chegou_a_data, e_dia_da_agenda, frase, validar
from .views import PAPEIS_PLANEJAMENTO, api_login, contexto_equipe, equipe_do_usuario, ler_json, pessoas_da_equipe

log = logging.getLogger("orbita.automacoes")
AUTOMACAO = Sistema("Automação")
MAX_POR_QUADRO = 50
GUARDAR, PERIODO_USO, NO_HISTORICO, NO_HISTORICO_GERAL = timedelta(days=90), timedelta(days=30), 40, 100


def nomes_da_equipe(equipe):
    return {p["id"]: p["nome"] for p in pessoas_da_equipe(equipe)}


def criar_motor(quadro, anterior, documento, regras, hoje):
    """O motor com as regras que continuam valendo no quadro; as que ficaram sem coluna, grupo ou pessoa são puladas."""
    calendario = []

    def do_calendario():
        if not calendario:
            calendario.append(calendario_da_equipe(quadro.equipe))
        return calendario[0]

    motor, validas = Motor(anterior, documento, pessoas=nomes_da_equipe(quadro.equipe), hoje=hoje, calendario=do_calendario), []
    for regra in regras:
        try:
            regra.dados = validar(regra.regra, motor.campos, motor.pessoas)
        except ValidationError:
            continue  # a tela mostra o que ajustar
        validas.append(regra)
    return motor, validas


def rodar(quadro, anterior, documento, ignorar=()):
    """As automações de evento de uma gravação. Devolve o motor já rodado, ou None quando o quadro não tem nenhuma."""
    regras = list(quadro.automacoes.filter(ativa=True).exclude(quando__in=DE_DATA))
    if not regras:
        return None
    motor, validas = criar_motor(quadro, anterior, documento, regras, timezone.localdate())
    motor.rodar(validas, ignorar)
    return motor


def quem_recebe(quadro):
    """({id da pessoa: membro}, [ids de quem planeja]), só com quem vê o quadro."""
    equipe = quadro.equipe
    membros = {str(m.pessoa_id): m for m in equipe.membros.filter(pessoa__is_active=True, pessoa__in=com_acesso(quadro)).only("id", "pessoa_id", "papel")}
    return membros, [p for p, m in membros.items() if m.pessoa_id == equipe.dono_id or m.papel in PAPEIS_PLANEJAMENTO]


def gravar(motor, quadro):
    """Histórico e avisos do que o motor fez. Roda na mesma transação do quadro."""
    ExecucaoAutomacao.objects.bulk_create(
        ExecucaoAutomacao(automacao=e["regra"], tarefa=e["tarefa"], tarefa_nome=e["tarefa_nome"], resumo=e["resumo"][:400], erro=e["erro"][:200], chave=e["chave"])
        for e in motor.execucoes)
    if not motor.avisos:
        return
    (membros, planejam), novos = quem_recebe(quadro), []
    for a in motor.avisos:
        papeis = {"responsaveis": a["responsaveis"], "planejamento": planejam}
        pessoas = dict.fromkeys(p for quem in a["quem"] for p in papeis.get(quem, [quem]))
        novos += [aviso(membros[p].id, quadro.id, a["tarefa"], Notificacao.Tipo.AUTOMACAO, str(uuid4()), a["texto"]) for p in pessoas if p in membros]
    Notificacao.objects.bulk_create(novos)


# ---------------------------------------------------------------- data e horário
def rodar_agendadas(agora=None):
    """As regras de data e de horário que já podem rodar. Chamada pelo serviço de avisos; repetir não faz de novo."""
    agora = timezone.localtime(agora)
    ExecucaoAutomacao.objects.filter(em__lt=agora - GUARDAR).delete()
    quadros = Automacao.objects.filter(
        ativa=True, quando__in=DE_DATA, quadro__estado=Quadro.Estado.ATIVO, quadro__modelo_quadro=False, quadro__equipe__estado=Equipe.Estado.ATIVA,
    ).order_by("quadro").values_list("quadro", "quadro__equipe").distinct()
    total = 0
    for quadro_id, equipe_id in list(quadros):
        try:
            total += _rodar_quadro(quadro_id, equipe_id, agora)
        except ValidationError as erro:  # um quadro com problema não pode parar os outros
            log.warning("Automações do quadro %s não rodaram: %s", quadro_id, erro.messages[0])
    return total


@transaction.atomic
def _rodar_quadro(quadro_id, equipe_id, agora):
    from .quadros import salvar_documento  # evita import circular

    hoje = agora.date()
    equipe = Equipe.objects.select_for_update().filter(id=equipe_id).first()  # a mesma trava das gravações do quadro
    quadro = equipe and equipe.quadros.filter(id=quadro_id).first()
    if not quadro:
        return 0
    motor, regras = criar_motor(quadro, quadro.documento, quadro.documento, quadro.automacoes.filter(ativa=True, quando__in=DE_DATA), hoje)
    for regra in regras:
        quando, desde = regra.dados["quando"], timezone.localtime(regra.ativada_em)
        if agora.hour < quando["hora"]:
            continue
        if quando["tipo"] == "agenda":
            hora_certa = agora.replace(hour=quando["hora"], minute=0, second=0, microsecond=0)
            marcas = {None: f"agenda:{hoje}"} if hora_certa >= desde and e_dia_da_agenda(quando, hoje, lambda dia: motor.calendario().util(dia)) else {}
        else:
            datas = ((t["id"], chegou_a_data(quando, t, hoje, desde.date())) for t in motor.tarefas)
            marcas = {chave: f"{chave}:{data}" for chave, data in datas if data}
        if marcas:
            feitas = set(regra.execucoes.filter(chave__in=marcas.values()).values_list("chave", flat=True))
            for chave, marca in marcas.items():
                if marca not in feitas:
                    motor.aplicar(regra, chave, marca)
    if not motor.execucoes:
        return 0
    if motor.tarefas is not quadro.documento["tarefas"]:
        salvar_documento(quadro, quadro.documento | {"tarefas": motor.tarefas}, AUTOMACAO, motor.pessoas, automacoes=motor.tocadas)
    gravar(motor, quadro)
    return len(motor.execucoes)


# ---------------------------------------------------------------- tela
def retrato(quadro):
    pessoas = nomes_da_equipe(quadro.equipe)
    existentes = campos(quadro.documento, pessoas)
    recentes = Q(execucoes__em__gte=timezone.now() - PERIODO_USO)
    lista = []
    for a in quadro.automacoes.select_related("criada_por").annotate(
        usos=Count("execucoes", filter=recentes & Q(execucoes__erro="")), falhas=Count("execucoes", filter=recentes & ~Q(execucoes__erro="")), ultima=Max("execucoes__em"),
    ).order_by("criada_em", "id"):
        problema, partes = "", None
        try:
            partes = frase(validar(a.regra, existentes, pessoas), existentes, pessoas)
        except ValidationError as erro:
            problema = erro.messages[0]
        lista.append({"id": a.id, "nome": a.nome, "ativa": a.ativa, "regra": a.regra, "frase": partes, "problema": problema,
                      "autor": a.criada_por.first_name if a.criada_por else "", "usos": a.usos, "falhas": a.falhas, "ultima": a.ultima, "atualizada": a.atualizada_em})
    avisaveis = {str(p) for p in com_acesso(quadro)}
    return {"automacoes": lista, "limite": MAX_POR_QUADRO, "campos": [{"id": chave} | campo for chave, campo in existentes.items()],
            "pessoas": [[chave, nome, chave in avisaveis] for chave, nome in pessoas.items()]}


def historico(execucoes, quantas):
    linhas = execucoes.order_by("-em", "-id").values("em", "tarefa", "tarefa_nome", "resumo", "erro", nome=F("automacao__nome"))
    return {"historico": list(linhas[:quantas])}


def em_palavras(partes):
    return f"{partes['quando']}{', se ' if partes['se'] else ''}{partes['se']}: {partes['entao']}"


def mudar(quadro, autor, dados):
    pessoas = nomes_da_equipe(quadro.equipe)
    existentes, acao = campos(quadro.documento, pessoas), dados.get("acao")

    def achar():
        try:
            return get_object_or_404(quadro.automacoes, id=UUID(str(dados.get("id"))))
        except ValueError:
            raise Http404 from None

    def anotar(automacao, tipo, antes, depois):
        registrar(quadro.equipe, autor, tipo, Objeto.CONFIG, automacao.id, f"Automação: {automacao.nome}", antes=antes, depois=depois, quadro=quadro)

    def descricao(automacao):
        try:
            return em_palavras(frase(validar(automacao.regra, existentes, pessoas), existentes, pessoas))
        except ValidationError:
            return "Regra com coluna, grupo ou pessoa que não existe mais"

    if acao == "salvar":
        regra = validar(dados.get("regra"), existentes, pessoas)
        partes = frase(regra, existentes, pessoas)
        nome = texto(dados["nome"], 80, "Nome") if dados.get("nome") else (partes["entao"][:1].upper() + partes["entao"][1:])[:80]
        campos_ = {"nome": nome, "regra": regra, "quando": regra["quando"]["tipo"]}
        if dados.get("id"):
            automacao = achar()
            antes = {"nome": automacao.nome, "automacao": descricao(automacao)}
            if automacao.regra.get("quando") != regra["quando"]:
                automacao.ativada_em = timezone.now()  # a data ou o horário novo vale daqui para a frente
            for campo, valor in campos_.items():
                setattr(automacao, campo, valor)
            automacao.save()
            anotar(automacao, Acao.ALTERACAO, antes, {"nome": nome, "automacao": em_palavras(partes)})
            return
        if quadro.automacoes.count() >= MAX_POR_QUADRO:
            raise ValidationError(f"O quadro aceita até {MAX_POR_QUADRO} automações.")
        automacao = quadro.automacoes.create(criada_por=autor, **campos_)
        anotar(automacao, Acao.CRIACAO, {}, {"automacao": em_palavras(partes)})
    elif acao == "ligar" and type(dados.get("ativa")) is bool:
        automacao, ativa = achar(), dados["ativa"]
        if ativa:
            validar(automacao.regra, existentes, pessoas)
        if automacao.ativa != ativa:
            automacao.ativa = ativa
            automacao.ativada_em = timezone.now() if ativa else automacao.ativada_em
            automacao.save(update_fields=["ativa", "ativada_em"])
            situacao = ("Ligada", "Desligada")
            anotar(automacao, Acao.ALTERACAO, {"situacao": situacao[ativa]}, {"situacao": situacao[not ativa]})
    elif acao == "excluir":
        automacao = achar()
        anotar(automacao, Acao.EXCLUSAO, {"automacao": descricao(automacao)}, {})
        automacao.delete()
    else:
        raise ValidationError("A mudança enviada é inválida.")


@never_cache
@require_http_methods(["GET", "POST"])
def api_regras(request, quadro_id):
    """GET: as automações do quadro e o que elas podem usar; com ?historico=<id>, as últimas vezes de uma, e com ?historico=todas, as do quadro. POST: salvar, ligar ou excluir."""
    if not request.user.is_authenticated:
        return api_login()
    base = get_object_or_404(Quadro.objects.para(request.user).only("equipe_id"), id=quadro_id)
    try:
        with transaction.atomic():
            equipe = equipe_do_usuario(request.user, base.equipe_id, planejador=True, bloquear=request.method == "POST")
            quadro = get_object_or_404(equipe.quadros, id=quadro_id)
            if request.method == "POST":
                mudar(quadro, request.user, ler_json(request))
            elif (chave := request.GET.get("historico")) == "todas":
                return JsonResponse(historico(ExecucaoAutomacao.objects.filter(automacao__quadro=quadro), NO_HISTORICO_GERAL))
            elif chave:
                try:
                    return JsonResponse(historico(get_object_or_404(quadro.automacoes, id=UUID(chave)).execucoes, NO_HISTORICO))
                except ValueError:
                    raise Http404 from None
            return JsonResponse(retrato(quadro))
    except ValidationError as erro:
        return JsonResponse({"erro": erro.messages[0]}, status=400)


def copiar_automacoes(origem, destino, autor):
    """Uma cópia do quadro leva as automações: os identificadores de colunas e grupos são os mesmos."""
    Automacao.objects.bulk_create(
        Automacao(quadro=destino, nome=a.nome, regra=a.regra, quando=a.quando, ativa=a.ativa, criada_por=autor) for a in origem.automacoes.all())


def resumo_da_equipe(equipe):
    """Os quadros com automações, para a página Automações da área."""
    contagem = {q: (n, ativas) for q, n, ativas in Automacao.objects.filter(quadro__in=equipe.quadros.values("id")).order_by()
                .values_list("quadro").annotate(total=Count("id"), ativas=Count("id", filter=Q(ativa=True)))}
    return [{"id": chave, "titulo": titulo, "total": contagem.get(chave, (0, 0))[0], "ativas": contagem.get(chave, (0, 0))[1]}
            for chave, titulo in equipe.quadros.order_by("documento__titulo").values_list("id", "documento__titulo")]
