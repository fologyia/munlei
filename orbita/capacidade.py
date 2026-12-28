"""Capacidade: o que cada pessoa tem planejado e disponível, por dia ou por semana, e os feriados e folgas da equipe.

A página recebe o retrato pronto e o navegador desenha e edita (site/js/capacidade.js). Feriados e folgas mudam pela
api_capacidade; a jornada e a disciplina de cada um, pela api_pessoas.
"""
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal

from django import forms
from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Sum
from django.http import JsonResponse
from django.shortcuts import render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_http_methods

from .auditoria import Acao, Objeto, registrar
from .avanco import folhas
from .documentos import responsaveis_da_tarefa
from .feriados import calendario_da_equipe
from .models import Apontamento, Indisponibilidade, Membro
from .status import encerrada, configuracao_status, etiqueta
from .views import api_login, contexto_equipe, equipe_do_usuario, ler_json, pessoa_para_quadro

HORAS_POR_DIA_ESTIMADO = 8
DISCIPLINAS = dict(Membro.Disciplina.choices) | {"": "Sem disciplina"}
MAX_SEMANAS, MAX_PERIODOS = 12, 60


class PerfilCapacidade(forms.ModelForm):
    class Meta:
        model = Membro
        fields = ("disciplina", "horas_semanais")


class AusenciaForm(forms.ModelForm):
    """Sem `membro`, o período é de toda a equipe: um feriado."""
    class Meta:
        model = Indisponibilidade
        fields = ("membro", "nome", "inicio", "fim")
        error_messages = {
            "nome": {"required": "Dê um nome ao período.", "max_length": "Use até %(limit_value)d letras no nome."},
            "inicio": {"required": "Informe o início e o fim.", "invalid": "Informe um início que exista no calendário."},
            "fim": {"required": "Informe o início e o fim.", "invalid": "Informe um fim que exista no calendário."},
        }

    def __init__(self, *args, membros, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["membro"].queryset = membros

    def clean(self):
        dados = super().clean()
        inicio, fim = dados.get("inicio"), dados.get("fim")
        if inicio and fim and not dados.get("membro") and (fim - inicio).days > 366:
            self.add_error("fim", "Um período para toda a equipe pode ter até um ano.")
        if inicio and fim and inicio > fim:
            self.add_error("fim", "O fim precisa ser igual ou posterior ao início.")
        return dados


def dados_perfil(membro):
    return {"disciplina": DISCIPLINAS[membro.disciplina], "horas_semanais": str(membro.horas_semanais)}


def dados_ausencia(ausencia):
    return {"pessoa_ausencia": ausencia.membro.pessoa.first_name if ausencia.membro else "Toda a equipe",
            "inicio": ausencia.inicio.isoformat(), "fim": ausencia.fim.isoformat()}


# ---------------------------------------------------------------- cálculo
def calcular_capacidade(equipe, semana, semanas=1):
    """Horas planejadas e disponíveis de cada pessoa. As colunas são os dias úteis de uma semana ou, em mais de uma, as semanas.

    As HH da tarefa são divididas por igual entre os responsáveis e entre os dias úteis do cronograma. Sem HH, vale a
    estimativa em dias, para o primeiro responsável; sem estimativa, a duração do cronograma.
    """
    dias = [semana + timedelta(days=7 * s + d) for s in range(semanas) for d in range(5)]
    coluna = {dia: posicao if semanas == 1 else posicao // 5 for posicao, dia in enumerate(dias)}
    colunas = [{"inicio": dia, "fim": dia, "feriados": []} for dia in (dias if semanas == 1 else dias[::5])]
    for dia in dias:
        colunas[coluna[dia]]["fim"] = dia
    ausentes = defaultdict(dict)  # membro (None: toda a equipe) → {dia: nome}
    for ausencia in equipe.indisponibilidades.filter(inicio__lte=dias[-1], fim__gte=dias[0]).order_by("inicio", "id"):
        for dia in dias:
            if ausencia.inicio <= dia <= ausencia.fim:
                ausentes[ausencia.membro_id].setdefault(dia, ausencia.nome)
    for dia, nome in ausentes[None].items():
        if nome not in colunas[coluna[dia]]["feriados"]:
            colunas[coluna[dia]]["feriados"].append(nome)

    pessoas, faltas = {}, {}
    for membro in equipe.membros.select_related("pessoa").order_by("pessoa__first_name", "pessoa_id"):
        chave = str(membro.pessoa_id)
        faltas[chave] = ausentes[membro.id] | ausentes[None]
        cargas = [{"horas": Decimal(0), "dias": 0, "ausencia": ""} for _ in colunas]
        for dia in dias:
            if dia in faltas[chave]:
                cargas[coluna[dia]]["ausencia"] = faltas[chave][dia]
            else:
                cargas[coluna[dia]]["dias"] += 1
        pessoas[chave] = pessoa_para_quadro(membro.pessoa_id, membro.pessoa.first_name, membro.pessoa.email is None) | {
            "disciplina": membro.disciplina, "horas": membro.horas_semanais, "cargas": cargas, "tarefas": [],
            "capacidade": membro.horas_semanais * (len(dias) - len(faltas[chave])) / 5,
            "planejadas": Decimal(0), "apontadas": Decimal(0), "sem_cronograma": 0, "conflitos": 0,
        }

    calendario, sem_responsavel, quadros = calendario_da_equipe(equipe), 0, {}
    uteis = [(dia.isoformat(), dia) for dia in dias if calendario.util(dia)]
    for quadro_id, documento in equipe.quadros.values_list("id", "documento").iterator():
        quadros[str(quadro_id)] = {
            "titulo": documento["titulo"], "url": reverse("quadro", args=[quadro_id]),
            "operacoes": reverse("api_operacoes", args=[quadro_id]), **configuracao_status(documento),
        }
        for tarefa in folhas(documento["tarefas"]):  # o trabalho está nas partes: contar o pacote duplicaria a carga
            if encerrada(tarefa) or tarefa.get("marco"):
                continue
            hh = tarefa.get("hh")
            chaves = [c for c in (responsaveis_da_tarefa(tarefa) if hh else [tarefa["pessoa"]]) if c in pessoas]
            if not chaves:
                sem_responsavel += 1
                continue
            inicio, fim = tarefa["inicio"], tarefa["fim"]
            total_dias = calendario.dias_uteis(inicio, fim)
            if not total_dias:
                for chave in chaves:
                    pessoas[chave]["sem_cronograma"] += 1
                continue
            agendados = [dia for texto, dia in uteis if inicio <= texto <= fim]
            if not agendados:
                continue
            por_dia = Decimal(str(hh or tarefa.get("dias", total_dias) * HORAS_POR_DIA_ESTIMADO)) / (total_dias * len(chaves))
            horas = [Decimal(0)] * len(colunas)
            for dia in agendados:
                horas[coluna[dia]] += por_dia
            for chave in chaves:
                pessoa = pessoas[chave]
                pessoa["planejadas"] += por_dia * len(agendados)
                pessoa["conflitos"] += not faltas[chave].keys().isdisjoint(agendados)
                pessoa["tarefas"].append({
                    "quadro": str(quadro_id), "id": tarefa["id"], "nome": tarefa["nome"], "status": tarefa["status"], "etiqueta": etiqueta(tarefa),
                    "pessoas": responsaveis_da_tarefa(tarefa), "estimada": bool(hh or "dias" in tarefa), "horas": horas,
                })
                for carga, parte in zip(pessoa["cargas"], horas):
                    carga["horas"] += parte

    apontadas = Apontamento.objects.filter(quadro__equipe=equipe, data__range=(semana, semana + timedelta(days=7 * semanas - 1)))
    for linha in apontadas.order_by().values("pessoa_id").annotate(total=Sum("horas")):
        if str(linha["pessoa_id"]) in pessoas:
            pessoas[str(linha["pessoa_id"])]["apontadas"] = linha["total"]
    return {"colunas": colunas, "pessoas": list(pessoas.values()), "quadros": quadros, "sem_responsavel": sem_responsavel}


# ---------------------------------------------------------------- leitura
def periodo(dados):
    """A segunda-feira e quantas semanas foram pedidas. Sem data, ou com uma que não existe, vale a semana de hoje."""
    try:
        dia = date.fromisoformat(str(dados.get("semana")))
    except ValueError:
        dia = None
    if dia is None or not 1900 <= dia.year <= 9900:
        dia = timezone.localdate()
    try:
        semanas = int(str(dados.get("semanas")))
    except ValueError:
        semanas = 1
    return dia - timedelta(days=dia.weekday()), max(1, min(semanas, MAX_SEMANAS))


def para_json(valor):
    """Decimal vira número com duas casas; data, texto."""
    if isinstance(valor, dict):
        return {chave: para_json(v) for chave, v in valor.items()}
    if isinstance(valor, list):
        return [para_json(v) for v in valor]
    return round(float(valor), 2) if isinstance(valor, Decimal) else valor.isoformat() if isinstance(valor, date) else valor


def montar(equipe, semana, semanas):
    ausencias = equipe.indisponibilidades.order_by("inicio", "id").values_list("id", "nome", "membro__pessoa_id", "inicio", "fim")
    return para_json(calcular_capacidade(equipe, semana, semanas)) | {
        "hoje": timezone.localdate().isoformat(), "semana": semana.isoformat(), "semanas": semanas,
        "ausencias": [
            {"id": chave, "nome": nome, "pessoa": str(pessoa or ""), "inicio": inicio.isoformat(), "fim": fim.isoformat()}
            for chave, nome, pessoa, inicio, fim in ausencias
        ],
        "disciplinas": [["", DISCIPLINAS[""]], *Membro.Disciplina.choices],
    }


@never_cache
@login_required
@require_GET
def capacidade(request, equipe_id, visao="carga"):
    equipe = equipe_do_usuario(request.user, equipe_id, planejador=True)
    dados = montar(equipe, *periodo(request.GET)) | {"visao": visao}
    return render(request, "orbita/capacidade.html", contexto_equipe(request, equipe) | {"dados": dados})


# ---------------------------------------------------------------- feriados e folgas
def ler_periodo(equipe, dados, ausencia=None):
    """O formulário já validado de {nome, pessoa, inicio, fim}; sem pessoa, o período é de toda a equipe."""
    if not isinstance(dados, dict):
        raise ValidationError("O período enviado é inválido.")
    textos = {campo: dados.get(campo) if isinstance(dados.get(campo), str) else "" for campo in ("pessoa", "nome", "inicio", "fim")}
    membros = {str(membro.pessoa_id): membro.id for membro in equipe.membros.only("pessoa_id")} if textos["pessoa"] else {"": None}
    if textos["pessoa"] not in membros:
        raise ValidationError("Esta pessoa não está mais na equipe.")
    form = AusenciaForm(textos | {"membro": membros[textos["pessoa"]]}, instance=ausencia, membros=equipe.membros.select_related("pessoa"))
    if not form.is_valid():
        raise ValidationError(next(iter(form.errors.values()))[0])
    return form


def criar_periodos(equipe, autor, dados):
    """{"itens": [{nome, pessoa, inicio, fim}]}. Devolve só os criados: um período igual a outro que já existe não se repete."""
    itens = dados.get("itens")
    if not isinstance(itens, list) or not 0 < len(itens) <= MAX_PERIODOS:
        raise ValidationError("Os períodos enviados são inválidos.")
    ids, agora = [], timezone.now()
    for item in itens:
        campos = ler_periodo(equipe, item).cleaned_data
        if not equipe.indisponibilidades.filter(**campos).exists():
            ausencia = equipe.indisponibilidades.create(**campos)
            registrar(equipe, autor, Acao.CRIACAO, Objeto.AUSENCIA, ausencia.id, ausencia.nome, depois=dados_ausencia(ausencia), quando=agora)
            ids.append(ausencia.id)
    return ids


def mudar_periodo(equipe, autor, dados):
    """{"id", nome, pessoa, inicio, fim}, com todos os campos."""
    ausencia = equipe.indisponibilidades.select_related("membro__pessoa").filter(id=chave_inteira(dados.get("id"))).first()
    if ausencia is None:
        raise ValidationError("Este período não existe mais.")
    antes = {"nome": ausencia.nome} | dados_ausencia(ausencia)
    ausencia = ler_periodo(equipe, dados, ausencia).save()
    depois = {"nome": ausencia.nome} | dados_ausencia(ausencia)
    if antes != depois:
        registrar(equipe, autor, Acao.ALTERACAO, Objeto.AUSENCIA, ausencia.id, ausencia.nome, antes=antes, depois=depois)
    return [ausencia.id]


def remover_periodos(equipe, autor, dados):
    """{"ids": [...]}. O que já foi removido não é erro."""
    ids = dados.get("ids")
    if not isinstance(ids, list) or len(ids) > MAX_PERIODOS:
        raise ValidationError("Os períodos enviados são inválidos.")
    agora = timezone.now()
    for ausencia in equipe.indisponibilidades.select_related("membro__pessoa").filter(id__in=[chave_inteira(i) for i in ids]):
        registrar(equipe, autor, Acao.EXCLUSAO, Objeto.AUSENCIA, ausencia.id, ausencia.nome, antes=dados_ausencia(ausencia), quando=agora)
        ausencia.delete()
    return []


def chave_inteira(valor):
    if type(valor) is not int or not 0 < valor < 2**63:
        raise ValidationError("O período enviado é inválido.")
    return valor


ACOES = {"criar": criar_periodos, "mudar": mudar_periodo, "remover": remover_periodos}


@never_cache
@require_http_methods(["GET", "POST"])
def api_capacidade(request, equipe_id):
    """GET ?semana=&semanas=: o retrato. POST {"acao", …}: muda feriados e folgas e devolve o retrato do mesmo período."""
    if not request.user.is_authenticated:
        return api_login()
    dados, ids = request.GET, []
    try:
        with transaction.atomic():
            equipe = equipe_do_usuario(request.user, equipe_id, planejador=True, bloquear=request.method == "POST")
            if request.method == "POST":
                dados = ler_json(request)
                if not isinstance(dados.get("acao"), str) or dados["acao"] not in ACOES:
                    raise ValidationError("A mudança enviada é inválida.")
                ids = ACOES[dados["acao"]](equipe, request.user, dados)
    except ValidationError as erro:
        return JsonResponse({"erro": erro.messages[0]}, status=400)
    return JsonResponse(montar(equipe, *periodo(dados)) | {"ids": ids})
