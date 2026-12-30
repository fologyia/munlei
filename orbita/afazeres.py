"""Meu To Do: a lista pessoal, junto com o que está com a pessoa nos quadros e nos projetos.

Os itens pessoais (Afazer) são só de quem criou: não entram na auditoria, na busca, no assistente nem em
nenhuma tela da equipe. As tarefas dos quadros são lidas na hora e continuam sendo mudadas pela API de
operações do próprio quadro. A página e o resumo mostrado uma vez por dia partem do mesmo retrato.
"""
from datetime import datetime, timedelta
from uuid import UUID, uuid5

from django import forms
from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Q
from django.http import JsonResponse
from django.shortcuts import render
from django.urls import reverse
from django.utils import timezone
from django.utils.http import urlencode
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_http_methods

from .avanco import folhas
from .cronogramas import SEG_A_SEX
from .documentos import responsaveis_da_tarefa
from .models import Afazer, Equipe, MudancaAfazer, Pessoa, Projeto, Quadro
from .recorrencia import proxima_data
from .status import cancelada, encerrada, configuracao_status, etiqueta
from .views import api_login, ler_json

DIAS_CONCLUIDOS = 30  # por quanto tempo o que foi feito continua à mostra
MAX_ABERTOS, MAX_POR_VEZ, MAX_NO_RESUMO = 1000, 200, 6
MAX_NO_REGISTRO = 200
GUARDAR_EXCLUIDOS = timedelta(days=1)  # o registro de um item excluído espera um possível Desfazer
SEXTA = 4
# as prioridades do To Do, na ordem, e como os quadros e os projetos as guardam
PRIORIDADES_DO_QUADRO = {"Urgente": "urgente", "Alta": "alta", "Média": "media", "Baixa": "baixa"}
PRIORIDADES_DO_PROJETO = {
    Projeto.Prioridade.CRITICA: "urgente", Projeto.Prioridade.ALTA: "alta",
    Projeto.Prioridade.MEDIA: "media", Projeto.Prioridade.BAIXA: "baixa",
}
ORDEM = {chave: i for i, chave in enumerate((*Afazer.Prioridade.values, ""))}


class ItemAusente(Exception):
    """O item não existe mais (ou nunca foi desta pessoa)."""


class AfazerForm(forms.ModelForm):
    class Meta:
        model = Afazer
        fields = ("titulo", "tipo", "prioridade", "status", "data", "hora", "notas", "repete")
        error_messages = {
            "titulo": {"required": "Escreva o que precisa ser feito.", "max_length": "O nome do item passou de 200 letras."},
            "notas": {"max_length": "As notas passaram de 2.000 letras."},
            "data": {"invalid": "Use uma data válida."}, "hora": {"invalid": "Use um horário válido, como 14:30."},
        }

    def clean_titulo(self):
        return " ".join(self.cleaned_data["titulo"].split())

    def clean_data(self):
        data = self.cleaned_data["data"]
        if data and data.year < 1900:
            raise ValidationError("Use uma data válida.")
        return data


# ---------------------------------------------------------------- grupos por data
def faixas(hoje):
    """Os grupos da lista, do atrasado ao sem data. `cair` é o dia que um item ganha quando é criado ou solto no grupo."""
    def dia(n):
        return hoje + timedelta(days=n)
    domingo = 6 - hoje.weekday()  # quantos dias faltam
    proxima = max(domingo + 1, 2)  # no domingo, a segunda-feira já é "Amanhã"
    grupos = [
        ("atrasadas", "Atrasadas", "#df3054", None, -1, None),
        ("hoje", "Hoje", "#00b77a", 0, 0, 0),
        ("amanha", "Amanhã", "#ff7a1a", 1, 1, 1),
        ("semana", "Esta semana", "#579bfc", 2, domingo, max(domingo - 2, 2)),  # sexta-feira, quando ainda dá
        ("proxima", "Próxima semana", "#a25ddc", proxima, domingo + 7, proxima),
        ("depois", "Mais tarde", "#037f4c", domingo + 8, None, domingo + 8),
        ("sem", "Sem data", "#8b8fa0", None, None, None),
    ]
    return [
        {"chave": chave, "nome": nome, "cor": cor,
         **{campo: "" if n is None else dia(n).isoformat() for campo, n in (("de", de), ("ate", ate), ("cair", cair))}}
        for chave, nome, cor, de, ate, cair in grupos if chave != "semana" or domingo >= 2
    ]


def grupo_de(data, grupos):
    if not data:
        return "sem"
    return next(g["chave"] for g in grupos if (g["de"] or g["ate"]) and g["de"] <= data and (not g["ate"] or data <= g["ate"]))


# ---------------------------------------------------------------- leitura
def item_json(item):
    return {
        "origem": "pessoal", "id": str(item.id), "titulo": item.titulo, "tipo": item.tipo, "prioridade": item.prioridade,
        "status": item.status, "data": item.data.isoformat() if item.data else "",
        "hora": item.hora.strftime("%H:%M") if item.hora else "", "notas": item.notas,
        "repete": item.repete,
    }


def registro(pessoa, chave):
    """Quando o item foi criado e cada mudança dele, da mais nova para a mais antiga."""
    try:
        item = pessoa.afazeres.filter(id=UUID(chave)).first()
    except ValueError:
        item = None
    if item is None:
        raise ItemAusente
    mudancas = MudancaAfazer.objects.filter(pessoa=pessoa, afazer=item.id).exclude(tipo=MudancaAfazer.Tipo.EXCLUSAO)
    return {"criado_em": item.criado_em, "mudancas": list(mudancas.values("em", "tipo", "mudancas")[:MAX_NO_REGISTRO])}


def itens_pessoais(pessoa):
    recentes = timezone.now() - timedelta(days=DIAS_CONCLUIDOS)
    return [item_json(i) for i in pessoa.afazeres.filter(Q(concluido_em=None) | Q(concluido_em__gte=recentes))]


def prazo_da_tarefa(tarefa):
    return tarefa.get("prazo") or tarefa.get("fim") or ""


def quadro_json(quadro, prioridade, acompanhado):
    chaves = [*PRIORIDADES_DO_QUADRO.values(), *(prioridade or {}).get("extras", [])]
    nomes = prioridade and dict(zip(chaves, PRIORIDADES_DO_QUADRO)) | dict(zip(chaves, prioridade.get("opcoes", ())))
    if prioridade and prioridade.get("ordem"):
        nomes = {PRIORIDADES_DO_QUADRO.get(k, k): nomes[PRIORIDADES_DO_QUADRO.get(k, k)] for k in prioridade["ordem"]}
    return {
        "id": str(quadro.id), "titulo": quadro.documento["titulo"], "equipe": quadro.equipe.nome,
        "url": reverse("quadro", args=[quadro.id]), "operacoes": reverse("api_operacoes", args=[quadro.id]),
        **configuracao_status(quadro.documento), "acompanhado": acompanhado,
        "cores_prioridade": dict(zip(chaves, (prioridade or {}).get("cores", []))),
        "prioridade": prioridade and {"campo": f"campos.{prioridade['id']}", "nomes": nomes},
    }


def com_rotulo(nome, valor):
    """“NTI 9011”, sem repetir o nome da coluna quando ele já está no valor."""
    return valor if not valor or valor.casefold().startswith(nome.casefold()) else f"{nome} {valor}"


def tarefas_do_quadro(quadro, prioridade, eu, acompanhado, nomes, limite):
    """As abertas (e as feitas há pouco) que estão com a pessoa; num quadro acompanhado, também as dos outros."""
    documento = quadro.documento
    colunas = (documento.get("layout") or {}).get("colunas", ())
    codigo = next((c for c in colunas if c.get("chave")), None)
    # numa carteira de OS, cada linha é um projeto
    tipo = "projeto" if any(c["tipo"] == "farol" for c in colunas) else "tarefa"
    leves = {t["id"] for t in folhas(documento["tarefas"])}
    itens = []
    for tarefa in documento["tarefas"]:
        donos = responsaveis_da_tarefa(tarefa)
        if not (eu in donos or acompanhado and tarefa["id"] in leves) or cancelada(tarefa):
            continue
        if encerrada(tarefa) and (tarefa.get("conclusao") or "") < limite:
            continue
        campos = tarefa.get("campos", {})
        nivel = campos.get(prioridade["id"], "") if prioridade else ""
        outros = "" if eu in donos else ", ".join(nomes[d] for d in donos if d in nomes)
        itens.append({
            "origem": "quadro", "quadro": str(quadro.id), "id": tarefa["id"], "titulo": tarefa["nome"], "tipo": tipo,
            "prioridade": PRIORIDADES_DO_QUADRO.get(nivel, nivel if prioridade and nivel in prioridade.get("extras", []) else ""),
            "status": tarefa["status"], "etiqueta": etiqueta(tarefa), "data": prazo_da_tarefa(tarefa), "hora": "",
            "codigo": com_rotulo(codigo["nome"], campos.get(codigo["id"], "")) if codigo else "", "pacote": tarefa["id"] not in leves,
            "com": "" if eu in donos else f"com {outros}" if outros else "sem responsável",
            "url": f"{reverse('quadro', args=[quadro.id])}?{urlencode({'tarefa': tarefa['id'], 'aba': 'campos'})}",
        })
    return itens


def retrato(pessoa, hoje):
    """Tudo o que a tela mostra. O término de um projeto é a última data entre as tarefas abertas dos quadros dele."""
    acompanhados = set(pessoa.quadros_acompanhados.values_list("id", flat=True))
    nomes = {str(chave): nome for chave, nome in Pessoa.objects.filter(
        participacoes__equipe__quadros__in=acompanhados).distinct().values_list("id", "first_name")} if acompanhados else {}
    quadros, itens, termino = [], itens_pessoais(pessoa), {}
    limite = (hoje - timedelta(days=DIAS_CONCLUIDOS)).isoformat()
    permitidos = Quadro.objects.para(pessoa).select_related("equipe").only(
        "documento", "projeto", "equipe", "equipe__nome").order_by("documento__titulo", "id")
    for quadro in permitidos:
        colunas = (quadro.documento.get("layout") or {}).get("colunas", ())
        prioridade = next((c for c in colunas if c["tipo"] == "prioridade"), None)
        acompanhado = quadro.id in acompanhados
        quadros.append(quadro_json(quadro, prioridade, acompanhado))
        itens += tarefas_do_quadro(quadro, prioridade, str(pessoa.id), acompanhado, nomes, limite)
        if quadro.projeto_id:
            datas = [prazo_da_tarefa(t) for t in quadro.documento["tarefas"] if not encerrada(t)]
            termino[quadro.projeto_id] = max([termino.get(quadro.projeto_id, ""), *datas])
    for projeto in Projeto.objects.filter(
        responsavel=pessoa, estado=Projeto.Estado.ATIVO, equipe__membros__pessoa=pessoa, equipe__estado=Equipe.Estado.ATIVA,
    ).select_related("equipe").order_by("titulo", "id"):
        itens.append({
            "origem": "projeto", "id": str(projeto.id), "titulo": projeto.titulo, "tipo": "projeto",
            "prioridade": PRIORIDADES_DO_PROJETO[projeto.prioridade], "status": "andamento", "data": termino.get(projeto.id, ""),
            "hora": "", "codigo": projeto.codigo, "onde": projeto.equipe.nome, "url": reverse("projeto", args=[projeto.id]),
        })
    return {"hoje": hoje.isoformat(), "faixas": faixas(hoje), "quadros": quadros, "itens": itens}


def ordem(item):
    """Prioridade primeiro; empatadas, o dia e o horário."""
    return ORDEM.get(item["prioridade"], ORDEM[""] - 0.5), item["data"], item["hora"] or "~", item["titulo"].casefold()


def resumo(pessoa, hoje):
    """O que aparece uma vez por dia: atrasadas, hoje, amanhã e a semana. De sexta em diante, também a próxima."""
    tudo = retrato(pessoa, hoje)
    quadros = {q["id"]: q for q in tudo["quadros"]}
    mostrar = {"atrasadas", "hoje", "amanha", "semana"} | ({"proxima"} if hoje.weekday() >= SEXTA else set())
    por_grupo = {g["chave"]: [] for g in tudo["faixas"]}
    for item in sorted((i for i in tudo["itens"] if not encerrada(i)), key=ordem):
        quadro = quadros.get(item.get("quadro"), {})
        prioridade = quadro.get("prioridade") or {}
        nivel = item["prioridade"]
        por_grupo[grupo_de(item["data"], tudo["faixas"])].append({
            "nome_prioridade": prioridade.get("nomes", {}).get(nivel, ""),
            "cor_prioridade": quadro.get("cores_prioridade", {}).get(nivel, ""),
            "titulo": item["titulo"], "tipo": item["tipo"], "prioridade": item["prioridade"], "data": item["data"], "hora": item["hora"],
            "onde": quadro.get("titulo") or item.get("onde", ""), "com": item.get("com", ""),
            "url": item.get("url") or f"{reverse('afazeres')}?{urlencode({'item': item['id']})}",
            "quadro": item.get("quadro", ""), "tarefa": item["id"] if item["origem"] == "quadro" else "",
        })
    return {
        "hoje": tudo["hoje"], "nome": pessoa.first_name, "sem_data": len(por_grupo["sem"]),
        "grupos": [{"chave": g["chave"], "nome": g["nome"], "cor": g["cor"], "total": len(por_grupo[g["chave"]]),
                    "itens": por_grupo[g["chave"]][:MAX_NO_RESUMO]} for g in tudo["faixas"] if g["chave"] in mostrar],
    }


# ---------------------------------------------------------------- gravação
def aplicar(item, campos):
    """Muda só os campos enviados. Sem dia não há horário; concluir guarda o momento."""
    form = AfazerForm(campos, instance=item)
    if not all(isinstance(valor, str) for valor in campos.values()) or not set(campos) <= set(form.fields):
        raise ValidationError("O item enviado é inválido.")
    for nome in set(form.fields) - set(campos):
        del form.fields[nome]
    if not form.is_valid():
        raise ValidationError(next(iter(form.errors.values()))[0])
    if item.hora and not item.data:
        if campos.get("hora"):
            raise ValidationError("Escolha o dia antes do horário.")
        item.hora = None
    if item.status != Afazer.Status.FEITO:
        item.concluido_em = None
    elif not item.concluido_em:
        item.concluido_em = timezone.now()


def repetir(item, estava_feito):
    """Concluir um item que se repete cria o próximo; reabrir desfaz o próximo, se ninguém mexeu nele."""
    chave, feito = uuid5(item.id, "proxima"), item.status == Afazer.Status.FEITO
    if feito == estava_feito:
        return
    proximo = Afazer.objects.filter(id=chave, pessoa=item.pessoa).first()
    if not feito:
        if proximo and proximo.status == Afazer.Status.NAO and (proximo.titulo, proximo.notas) == (item.titulo, item.notas):
            item.repete, item.repete_dia = proximo.repete, proximo.repete_dia
            MudancaAfazer.objects.filter(afazer=proximo.id).delete()
            proximo.delete()
            item.save()
    elif item.repete and not proximo:
        hoje = timezone.localdate()
        base = item.data or hoje
        dia = item.repete_dia or base.day
        if data := proxima_data(base, {"cada": 1, "unidade": item.repete, "dia": dia}, hoje, SEG_A_SEX):
            Afazer.objects.create(id=chave, pessoa=item.pessoa, titulo=item.titulo, tipo=item.tipo, prioridade=item.prioridade,
                                  data=data, hora=item.hora, notas=item.notas, repete=item.repete, repete_dia=dia)
            item.repete, item.repete_dia = "", None
            item.save()


@transaction.atomic
def gravar(pessoa, mudancas):
    """[{"id", campos…}] muda; com "novo": true cria (repetir o envio não duplica); com "excluir": true apaga."""
    if not isinstance(mudancas, list) or not 0 < len(mudancas) <= MAX_POR_VEZ or not all(isinstance(m, dict) for m in mudancas):
        raise ValidationError(f"Envie entre 1 e {MAX_POR_VEZ} itens por vez.")
    try:
        chaves = [UUID(m["id"]) for m in mudancas]
    except (KeyError, ValueError, AttributeError, TypeError):
        raise ValidationError("O item enviado é inválido.") from None
    itens = {i.id: i for i in Afazer.objects.select_for_update().filter(id__in=chaves)}
    if any(i.pessoa_id != pessoa.id for i in itens.values()):
        raise ItemAusente
    # um item que volta de uma exclusão continua com a data em que nasceu
    nascidos = {m.afazer: m.mudancas["criado_em"] for m in MudancaAfazer.objects.filter(
        pessoa=pessoa, afazer__in=set(chaves) - set(itens), tipo=MudancaAfazer.Tipo.EXCLUSAO).order_by("em", "id")} if len(itens) < len(set(chaves)) else {}
    gravados, criou, anotacoes, agora = {}, False, [], timezone.now()

    def anotar(chave, mudancas, tipo=MudancaAfazer.Tipo.ALTERACAO):
        anotacoes.append(MudancaAfazer(pessoa=pessoa, afazer=chave, em=agora, tipo=tipo, mudancas=mudancas))

    for chave, mudanca in zip(chaves, mudancas):
        if mudanca.get("excluir") is True:
            if item := itens.pop(chave, None):
                nascidos[chave] = item.criado_em.isoformat()
                anotar(chave, {"criado_em": nascidos[chave]}, MudancaAfazer.Tipo.EXCLUSAO)
                item.delete()
            gravados.pop(chave, None)
            continue
        campos = {nome: valor for nome, valor in mudanca.items() if nome not in ("id", "novo")}
        item = itens.get(chave)
        if item is None:
            if mudanca.get("novo") is not True:
                raise ItemAusente
            item, criou = itens.setdefault(chave, Afazer(id=chave, pessoa=pessoa)), True
            campos.setdefault("titulo", "")
            if chave in nascidos:
                item.criado_em = datetime.fromisoformat(nascidos[chave])
                anotar(chave, {}, MudancaAfazer.Tipo.RESTAURACAO)
        antes = None if item._state.adding else item_json(item)
        estava_feito = item.status == Afazer.Status.FEITO and not item._state.adding
        aplicar(item, campos)
        if {"data", "repete"} & set(campos):
            item.repete_dia = None  # um dia novo recomeça a contagem
        item.save()
        repetir(item, estava_feito)
        gravados[chave] = item
        depois = item_json(item)
        if antes and (mudou := {campo: [antes[campo], depois[campo]] for campo in AfazerForm.Meta.fields if antes[campo] != depois[campo]}):
            anotar(chave, mudou)
    if criou and pessoa.afazeres.filter(concluido_em=None).count() > MAX_ABERTOS:
        raise ValidationError(f"Você já tem {MAX_ABERTOS} itens abertos. Conclua ou exclua alguns antes de criar outros.")
    MudancaAfazer.objects.bulk_create(anotacoes)
    if any(a.tipo == MudancaAfazer.Tipo.EXCLUSAO for a in anotacoes):  # o que foi excluído e não voltou sai do registro também
        velhos = MudancaAfazer.objects.filter(pessoa=pessoa, tipo=MudancaAfazer.Tipo.EXCLUSAO, em__lt=agora - GUARDAR_EXCLUIDOS).values_list("afazer", flat=True)
        sumidos = set(velhos) - set(pessoa.afazeres.filter(id__in=velhos).values_list("id", flat=True))
        MudancaAfazer.objects.filter(pessoa=pessoa, afazer__in=sumidos).exclude(em__gte=agora - GUARDAR_EXCLUIDOS).delete()
    return [item_json(item) for item in gravados.values()]


def acompanhar(pessoa, chaves):
    """A lista completa dos quadros que a pessoa quer ver por inteiro no To Do dela."""
    try:
        ids = [UUID(chave) for chave in chaves]
    except (ValueError, AttributeError, TypeError):
        raise ValidationError("Os quadros informados são inválidos.") from None
    pessoa.quadros_acompanhados.set(Quadro.objects.para(pessoa).filter(id__in=ids))


# ---------------------------------------------------------------- páginas
@never_cache
@login_required
@require_GET
def afazeres(request):
    return render(request, "orbita/afazeres.html", {
        "dados": retrato(request.user, timezone.localdate()),
        "equipes": Equipe.objects.filter(membros__pessoa=request.user).order_by("nome"),
    })


@never_cache
@require_http_methods(["GET", "POST"])
def api_afazeres(request):
    """GET: a lista inteira, o resumo do dia com ?resumo=1 ou o registro de um item com ?registro=<id>. POST: {"itens": […]} ou {"acompanhar": [quadros]}."""
    if not request.user.is_authenticated:
        return api_login()
    hoje = timezone.localdate()
    if request.method == "GET":
        if chave := request.GET.get("registro"):
            try:
                return JsonResponse(registro(request.user, chave))
            except ItemAusente:
                return JsonResponse({"erro": "Este item não existe mais."}, status=404)
        return JsonResponse((resumo if request.GET.get("resumo") == "1" else retrato)(request.user, hoje))
    try:
        dados = ler_json(request)
        if "acompanhar" in dados:
            acompanhar(request.user, dados["acompanhar"])
            return JsonResponse(retrato(request.user, hoje))
        return JsonResponse({"itens": gravar(request.user, dados.get("itens"))})
    except ValidationError as erro:
        return JsonResponse({"erro": erro.messages[0]}, status=400)
    except ItemAusente:
        return JsonResponse({"erro": "Este item não existe mais."}, status=404)
