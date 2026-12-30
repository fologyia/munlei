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
from .regras import DATA, DE_DATA, FORA, Motor, campos, chegou_a_data, e_dia_da_agenda, frase, valendo, validar, valores
from .transferir import conferir_movimento, ids_ocupados, levar_registros
from .views import PAPEIS_PLANEJAMENTO, api_login, contexto_equipe, equipe_do_usuario, ler_json, pessoas_da_equipe

log = logging.getLogger("orbita.automacoes")
AUTOMACAO = Sistema("Automação")
MAX_POR_QUADRO = 50
GUARDAR, PERIODO_USO, NO_HISTORICO, NO_HISTORICO_GERAL = timedelta(days=90), timedelta(days=30), 40, 100


def nomes_da_equipe(equipe):
    return {p["id"]: p["nome"] for p in pessoas_da_equipe(equipe)}


class Vizinhos:
    """Os outros quadros da área que as regras de `quadro` usam, lidos só quando alguma precisa.

    Chamado com o id, devolve o que o motor e as frases usam. O nome de um quadro privado não aparece: o histórico e o registro
    são lidos por quem pode não vê-lo. `para` limita aos que a pessoa edita; `vistos_por` mostra os nomes que ela conhece.
    """

    def __init__(self, quadro, pessoas):
        self.quadro, self.pessoas, self.lidos, self.permitidos = quadro, pessoas, {}, {}

    def __call__(self, chave):
        if chave not in self.lidos:
            try:
                q = Quadro.objects.filter(equipe_id=self.quadro.equipe_id, id=UUID(str(chave))).exclude(pk=self.quadro.pk).first()
            except ValueError:
                q = None
            if q:
                q.equipe = self.quadro.equipe
            self.lidos[chave] = q and {
                "quadro": q, "documento": q.documento, "campos": campos(q.documento, self.pessoas), "ocupados": lambda: ids_ocupados(q),
                "nome": "um quadro privado" if q.privado else f"«{q.documento['titulo']}»", "oculto": q.privado,
            }
        return self.lidos[chave]

    def _permite(self, pessoa, chave, editar):
        marca = (pessoa, chave, editar)
        if marca not in self.permitidos:
            self.permitidos[marca] = bool(pessoa) and Quadro.objects.para(pessoa, editar=editar).filter(pk=self(chave)["quadro"].pk).exists()
        return self.permitidos[marca]

    def para(self, pessoa):
        return lambda chave: self(chave) if self(chave) and self._permite(pessoa, chave, True) else None

    def vistos_por(self, pessoa):
        def ver(chave):
            dados = self(chave)
            if dados and dados["oculto"] and self._permite(pessoa, chave, False):
                return dados | {"nome": f"«{dados['documento']['titulo']}»", "oculto": False}
            return dados
        return ver


def criar_motor(quadro, anterior, documento, regras, hoje, bloqueados=frozenset()):
    """O motor com as regras que continuam valendo no quadro; as que ficaram sem coluna, grupo ou pessoa são puladas."""
    calendario = []

    def do_calendario():
        if not calendario:
            calendario.append(calendario_da_equipe(quadro.equipe))
        return calendario[0]

    pessoas, validas = nomes_da_equipe(quadro.equipe), []
    vizinhos = Vizinhos(quadro, pessoas)
    motor = Motor(anterior, documento, pessoas=pessoas, hoje=hoje, calendario=do_calendario, quadro=str(quadro.pk), outros=vizinhos,
                  conferir_saida=lambda ids: conferir_movimento(quadro, ids), bloqueados=bloqueados)
    for regra in regras:
        try:
            regra.dados = validar(regra.regra, motor.campos, motor.pessoas, vizinhos.para(regra.autoriza_id))
        except ValidationError:
            continue  # a tela mostra o que ajustar
        validas.append(regra)
    return motor, validas


def rodar(quadro, anterior, documento, ignorar=(), bloqueados=frozenset()):
    """As automações de evento de uma gravação. Devolve o motor já rodado, ou None quando o quadro não tem nenhuma."""
    regras = list(quadro.automacoes.filter(ativa=True).exclude(quando__in=DE_DATA))
    if not regras:
        return None
    motor, validas = criar_motor(quadro, anterior, documento, regras, timezone.localdate(), bloqueados)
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
        onde, tarefa = motor.movidas.get(a["tarefa"], (quadro.id, a["tarefa"]))  # o aviso abre a tarefa onde ela ficou
        novos += [aviso(membros[p].id, onde, tarefa, Notificacao.Tipo.AUTOMACAO, str(uuid4()), a["texto"]) for p in pessoas if p in membros]
    Notificacao.objects.bulk_create(novos)


def frases_de_saida(motor):
    """{id: frase} das tarefas que uma automação levou deste quadro, no formato de `transferidas`."""
    return {antigo: f"Movida para {motor.outros(destino)['nome']}" for antigo, (destino, _) in motor.movidas.items()}


def gravar_fora(motor, quadro):
    """Grava os outros quadros que o motor mudou, na mesma transação, e roda as regras que essas mudanças disparam neles.

    Primeiro todos são gravados, depois as regras de cada um rodam: assim nenhuma lê uma cópia velha. A corrente para sozinha,
    porque não volta a um quadro por onde já passou. No fim relê `quadro`, que pode receber avanço de um deles.
    """
    from .quadros import salvar_documento  # evita import circular

    if not motor.fora:
        return
    destinos = [(motor.outros(chave)["quadro"], chave) for chave in motor.fora]
    # quem recebe avanço de outro quadro vai antes: gravar a origem muda quem recebe, e a cópia lida aqui ficaria velha
    destinos.sort(key=lambda d: not d[0].vinculos_avanco.exists())
    for destino, chave in destinos:
        chegaram = {antigo: novo for antigo, (onde, novo) in motor.movidas.items() if onde == chave}
        levar_registros(quadro, destino, chegaram)
        origem = "um quadro privado" if quadro.privado else f"«{quadro.documento['titulo']}»"
        salvar_documento(destino, motor.fora[chave], AUTOMACAO, motor.pessoas, transferidas=dict.fromkeys(chegaram.values(), f"Movida de {origem}"),
                         automacoes=motor.tocadas_fora.get(chave), com_regras=False)
    caminho = motor.bloqueados | {str(quadro.pk), *motor.fora}
    for destino, chave in destinos:
        antes = motor.outros(chave)["documento"]
        destino.refresh_from_db()
        destino.equipe = quadro.equipe
        novas = {t["id"] for t in destino.documento["tarefas"]} - {t["id"] for t in antes["tarefas"]}
        seguinte = rodar(destino, antes, destino.documento, novas, caminho)
        if seguinte and seguinte.execucoes:
            concluir(seguinte, destino, com_regras=False)
    quadro.refresh_from_db(fields=["documento", "revisao", "excluidas", "arquivos_revisao"])


def concluir(motor, quadro, com_regras=True):
    """Grava o que um motor fez fora de uma edição de alguém: por data, por horário ou por mudança vinda de outro quadro."""
    from .quadros import salvar_documento  # evita import circular

    mudou = motor.tarefas is not quadro.documento["tarefas"]
    gravar_fora(motor, quadro)  # antes daqui: as regras de evento desta gravação leem os outros quadros já atualizados
    if mudou:
        salvar_documento(quadro, quadro.documento | {"tarefas": motor.tarefas}, AUTOMACAO, motor.pessoas, automacoes=motor.tocadas,
                         transferidas=frases_de_saida(motor), com_regras=com_regras)
    gravar(motor, quadro)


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
    concluir(motor, quadro)
    return len(motor.execucoes)


# ---------------------------------------------------------------- executar agora
def executar_agora(quadro, automacao, so_conferir=False):
    """Roda uma automação já, nas tarefas em que o gatilho vale hoje. Devolve em quantas agiu, em quantas não pôde e alguns nomes.

    O que ela muda dispara as outras automações do quadro, mas nunca ela mesma. `so_conferir` não grava nada. A de data anota a
    data de cada tarefa, para o serviço não repetir o que já foi feito aqui; a de horário continua rodando na hora dela.
    """
    documento, hoje = quadro.documento, timezone.localdate()
    outras = [] if so_conferir else quadro.automacoes.filter(ativa=True).exclude(quando__in=DE_DATA).exclude(pk=automacao.pk)
    motor, regras = criar_motor(quadro, documento, documento, [automacao, *outras], hoje)
    if automacao not in regras:
        raise ValidationError("Esta automação precisa de ajuste. Edite antes de executar.")
    quando = automacao.dados["quando"]
    if quando["tipo"] == "agenda":
        motor.aplicar(automacao)
    else:
        for chave in valendo(quando, documento["tarefas"], hoje):
            motor.aplicar(automacao, chave)
    feitas = [e for e in motor.execucoes if not e["erro"]]
    resultado = {"total": len(feitas), "falhas": len(motor.execucoes) - len(feitas), "tarefas": [e["tarefa_nome"] for e in feitas[:3] if e["tarefa_nome"]],
                 "erro": next((e["erro"] for e in motor.execucoes if e["erro"]), "")}
    if so_conferir or not motor.execucoes:
        return resultado
    if quando["tipo"] == "prazo":
        datas = {t["id"]: valores(t, quando["campo"]) for t in documento["tarefas"]}
        marcas = {e["tarefa"]: f"{e['tarefa']}:{datas[e['tarefa']][0]}" for e in feitas}
        usadas = set(automacao.execucoes.filter(chave__in=marcas.values()).values_list("chave", flat=True))
        for e in feitas:
            if marcas[e["tarefa"]] not in usadas:
                e["chave"] = marcas[e["tarefa"]]
    motor.rodar([r for r in regras if r is not automacao])
    concluir(motor, quadro, com_regras=False)  # as outras já rodaram aqui, sem esta
    return resultado


# ---------------------------------------------------------------- tela
def conecta(documento, quadro):
    """O documento tem uma coluna Conectar tarefas que aponta para `quadro`."""
    return any(c["tipo"] == "itens" and c.get("quadro") == str(quadro) for c in (documento.get("layout") or {}).get("colunas", ()))


def quadros_para_agir(quadro, pessoa, pessoas):
    """Os quadros que a pessoa edita na área, com os grupos e as colunas que uma automação pode preencher neles."""
    outros = Quadro.objects.para(pessoa, editar=True).filter(equipe=quadro.equipe).exclude(pk=quadro.pk).order_by("documento__titulo")
    saida = []
    for chave, titulo, grupos, layout in outros.values_list("id", "documento__titulo", "documento__grupos", "documento__layout"):
        existentes = campos({"grupos": grupos, "layout": layout}, pessoas)
        ligado = conecta(quadro.documento, chave) or conecta({"layout": layout}, quadro.pk)
        saida.append({"id": str(chave), "nome": titulo, "ligado": ligado, "grupos": [o[:2] for o in existentes["grupo"]["opcoes"]],
                      "campos": [{"id": k} | c for k, c in existentes.items() if c["define"] and c["tipo"] != DATA]})
    return saida


def retrato(quadro, pessoa):
    pessoas = nomes_da_equipe(quadro.equipe)
    existentes, vizinhos = campos(quadro.documento, pessoas), Vizinhos(quadro, pessoas)
    recentes = Q(execucoes__em__gte=timezone.now() - PERIODO_USO)
    lista = []
    for a in quadro.automacoes.select_related("criada_por").annotate(
        usos=Count("execucoes", filter=recentes & Q(execucoes__erro="")), falhas=Count("execucoes", filter=recentes & ~Q(execucoes__erro="")), ultima=Max("execucoes__em"),
    ).order_by("criada_em", "id"):
        problema, partes = "", None
        try:
            partes = frase(validar(a.regra, existentes, pessoas, vizinhos.para(a.autoriza_id)), existentes, pessoas, vizinhos.vistos_por(pessoa.pk))
        except ValidationError as erro:
            problema = erro.messages[0]
        lista.append({"id": a.id, "nome": a.nome, "ativa": a.ativa, "regra": a.regra, "frase": partes, "problema": problema,
                      "autor": a.criada_por.first_name if a.criada_por else "", "usos": a.usos, "falhas": a.falhas, "ultima": a.ultima, "atualizada": a.atualizada_em})
    avisaveis = {str(p) for p in com_acesso(quadro)}
    return {"automacoes": lista, "limite": MAX_POR_QUADRO, "campos": [{"id": chave} | campo for chave, campo in existentes.items()],
            "quadros": quadros_para_agir(quadro, pessoa, pessoas),
            "pessoas": [[chave, nome, chave in avisaveis] for chave, nome in pessoas.items()]}


def historico(execucoes, quantas):
    linhas = execucoes.order_by("-em", "-id").values("em", "tarefa", "tarefa_nome", "resumo", "erro", nome=F("automacao__nome"))
    return {"historico": list(linhas[:quantas])}


def em_palavras(partes):
    return f"{partes['quando']}{', se ' if partes['se'] else ''}{partes['se']}: {partes['entao']}"


def mudar(quadro, autor, dados):
    """Faz a mudança pedida pela tela. Devolve o que a resposta leva além do retrato, se houver."""
    pessoas = nomes_da_equipe(quadro.equipe)
    existentes, acao, vizinhos = campos(quadro.documento, pessoas), dados.get("acao"), Vizinhos(quadro, pessoas)

    def achar():
        try:
            return get_object_or_404(quadro.automacoes, id=UUID(str(dados.get("id"))))
        except ValueError:
            raise Http404 from None

    def anotar(automacao, tipo, antes, depois):
        registrar(quadro.equipe, autor, tipo, Objeto.CONFIG, automacao.id, f"Automação: {automacao.nome}", antes=antes, depois=depois, quadro=quadro)

    def descricao(automacao):
        try:
            return em_palavras(frase(validar(automacao.regra, existentes, pessoas, vizinhos.para(automacao.autoriza_id)), existentes, pessoas, vizinhos))
        except ValidationError:
            return "Regra com coluna, grupo ou pessoa que não existe mais"

    if acao == "salvar":
        regra = validar(dados.get("regra"), existentes, pessoas, vizinhos.para(autor.pk))
        partes = frase(regra, existentes, pessoas, vizinhos)
        nome = texto(dados["nome"], 80, "Nome") if dados.get("nome") else (partes["entao"][:1].upper() + partes["entao"][1:])[:80]
        campos_ = {"nome": nome, "regra": regra, "quando": regra["quando"]["tipo"], "autoriza": autor if any(a["tipo"] in FORA for a in regra["entao"]) else None}
        if dados.get("id"):
            automacao = achar()
            antes = {"nome": automacao.nome, "automacao": descricao(automacao)}
            if automacao.regra.get("quando") != regra["quando"]:
                automacao.ativada_em = timezone.now()  # a data ou o horário novo vale daqui para a frente
            for campo, valor in campos_.items():
                setattr(automacao, campo, valor)
            automacao.save()
            anotar(automacao, Acao.ALTERACAO, antes, {"nome": nome, "automacao": em_palavras(partes)})
            return {"salva": automacao.id}
        if quadro.automacoes.count() >= MAX_POR_QUADRO:
            raise ValidationError(f"O quadro aceita até {MAX_POR_QUADRO} automações.")
        automacao = quadro.automacoes.create(criada_por=autor, **campos_)
        anotar(automacao, Acao.CRIACAO, {}, {"automacao": em_palavras(partes)})
        return {"salva": automacao.id}
    elif acao in ("conferir", "executar"):
        automacao = achar()
        validar(automacao.regra, existentes, pessoas, vizinhos.para(automacao.autoriza_id))  # diz o que ajustar
        resultado = executar_agora(quadro, automacao, so_conferir=acao == "conferir")
        if acao == "executar" and resultado["total"]:
            anotar(automacao, Acao.ALTERACAO, {}, {"situacao": "Executada na hora"})
        return {"execucao": resultado}
    elif acao == "ligar" and type(dados.get("ativa")) is bool:
        automacao, ativa = achar(), dados["ativa"]
        if ativa:
            regra = validar(automacao.regra, existentes, pessoas, vizinhos.para(autor.pk))
            if any(a["tipo"] in FORA for a in regra["entao"]):  # quem religa passa a responder pelo que ela faz nos outros quadros
                automacao.autoriza = autor
        if automacao.ativa != ativa:
            automacao.ativa = ativa
            automacao.ativada_em = timezone.now() if ativa else automacao.ativada_em
            automacao.save(update_fields=["ativa", "ativada_em", "autoriza"])
            situacao = ("Ligada", "Desligada")
            anotar(automacao, Acao.ALTERACAO, {"situacao": situacao[ativa]}, {"situacao": situacao[not ativa]})
    elif acao == "excluir":
        automacao = achar()
        anotar(automacao, Acao.EXCLUSAO, {"automacao": descricao(automacao)}, {})
        automacao.delete()
    else:
        raise ValidationError("A mudança enviada é inválida.")
    return {}


@never_cache
@require_http_methods(["GET", "POST"])
def api_regras(request, quadro_id):
    """GET: as automações do quadro e o que elas podem usar; com ?historico=<id>, as últimas vezes de uma, e com ?historico=todas, as do quadro.

    POST: salvar, ligar, excluir, conferir (o que "Executar agora" faria, sem gravar) ou executar.
    """
    if not request.user.is_authenticated:
        return api_login()
    base = get_object_or_404(Quadro.objects.para(request.user).only("equipe_id"), id=quadro_id)
    try:
        with transaction.atomic():
            equipe = equipe_do_usuario(request.user, base.equipe_id, planejador=True, bloquear=request.method == "POST")
            quadro, extra = get_object_or_404(equipe.quadros, id=quadro_id), {}
            if request.method == "POST":
                extra = mudar(quadro, request.user, ler_json(request))
            elif (chave := request.GET.get("historico")) == "todas":
                return JsonResponse(historico(ExecucaoAutomacao.objects.filter(automacao__quadro=quadro), NO_HISTORICO_GERAL))
            elif chave:
                try:
                    return JsonResponse(historico(get_object_or_404(quadro.automacoes, id=UUID(chave)).execucoes, NO_HISTORICO))
                except ValueError:
                    raise Http404 from None
            return JsonResponse(retrato(quadro, request.user) | extra)
    except ValidationError as erro:
        return JsonResponse({"erro": erro.messages[0]}, status=400)


def copiar_automacoes(origem, destino, autor):
    """Uma cópia do quadro leva as automações: os identificadores de colunas e grupos são os mesmos."""
    Automacao.objects.bulk_create(
        Automacao(quadro=destino, nome=a.nome, regra=a.regra, quando=a.quando, ativa=a.ativa, criada_por=autor, autoriza=autor if a.autoriza_id else None) for a in origem.automacoes.all())


def resumo_da_equipe(equipe):
    """Os quadros com automações, para a página Automações da área."""
    contagem = {q: (n, ativas) for q, n, ativas in Automacao.objects.filter(quadro__in=equipe.quadros.values("id")).order_by()
                .values_list("quadro").annotate(total=Count("id"), ativas=Count("id", filter=Q(ativa=True)))}
    return [{"id": chave, "titulo": titulo, "total": contagem.get(chave, (0, 0))[0], "ativas": contagem.get(chave, (0, 0))[1]}
            for chave, titulo in equipe.quadros.order_by("documento__titulo").values_list("id", "documento__titulo")]
