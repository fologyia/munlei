import hashlib
import json
import re
import uuid
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import login
from django.contrib.auth.decorators import login_required
from django.contrib.auth.views import LoginView
from django.core.exceptions import RequestDataTooBig, ValidationError
from django.core.handlers.asgi import ASGIRequest
from django.db import IntegrityError, connection, transaction
from django.db.models import Count, Exists, OuterRef, Q
from django.http import Http404, HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.template.loader import render_to_string
from django.templatetags.static import static
from django.urls import reverse
from django.utils import timezone
from django.utils.cache import get_conditional_response
from django.utils.functional import SimpleLazyObject
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from .acesso import com_acesso, dar_acessos, filtro
from .auditoria import Acao, Objeto, registrar, registrar_quadro
from .conversas import agir
from .documentos import CARGOS, quadro_vazio, responsaveis_da_tarefa, validar_documento
from .excluidas import restaurar_arquivo, resumo_arquivo
from .operacoes import ConflitoOperacao, aplicar_operacoes
from .permissao_colunas import conferir_colunas
from .ordens_servico import MODELOS
from .forms import ContaConvidadaForm, EntrarForm, NomeForm, PrimeiraContaForm
from .models import Convite, Equipe, Membro, Pessoa, PresencaQuadro, Quadro
from .quadros import RevisaoDesatualizada, resumo_arquivos, salvar_documento
from .templatetags.estaticos import estatico
from .templatetags.formatos import cor_pessoa

RECURSO_LOCAL = re.compile(r'\b(href|src)="((?:css|js|img)/[^"?#]+)"')
PAPEIS_PLANEJAMENTO = {Membro.Papel.PLANEJADOR, Membro.Papel.ADMIN}


def cadastro_local(request):
    return (
        settings.DEBUG and connection.vendor == "sqlite"
        and request.META.get("REMOTE_ADDR") in {"127.0.0.1", "::1"}
        and not Pessoa.objects.exists()
    )


class Entrar(LoginView):
    template_name = "orbita/entrar.html"
    authentication_form = EntrarForm
    redirect_authenticated_user = True

    def get_context_data(self, **kwargs):
        return super().get_context_data(**kwargs) | {
            "criar_conta": cadastro_local(self.request), "recuperar": settings.EMAIL_ATIVO,
            "senha_trocada": self.request.session.pop("senha_trocada", False),
        }


@never_cache
@require_http_methods(["GET", "POST"])
def primeira_conta(request):
    if not cadastro_local(request):
        return redirect("entrar")
    form = PrimeiraContaForm(request.POST if request.method == "POST" else None)
    if request.method == "POST" and form.is_valid():
        with transaction.atomic():
            if not cadastro_local(request):
                return redirect("entrar")
            pessoa = form.save()
        login(request, pessoa, backend="django.contrib.auth.backends.ModelBackend")
        return redirect("app")
    return render(request, "orbita/primeira_conta.html", {"form": form})


@require_GET
def inicio(request):
    html = (settings.SITE / "index.html").read_text(encoding="utf-8")
    # com a versão no endereço, quem já visitou a página não mistura arquivos novos com antigos;
    # a fonte fica sem ela para a pré-carga bater com o endereço usado no CSS
    html = RECURSO_LOCAL.sub(lambda m: f'{m[1]}="{(estatico if m[2].endswith((".css", ".js")) else static)(m[2])}"', html)
    return HttpResponse(html.replace("<!-- @app-link -->", render_to_string("orbita/link_app.html")))


@never_cache
def nao_encontrado(request, exception):
    mensagem = "Esta página não está disponível."
    if request.path.startswith("/api/"):
        return JsonResponse({"erro": mensagem}, status=404)
    return render(request, "orbita/erro.html", {"mensagem": mensagem}, status=404)


def equipe_do_usuario(pessoa, equipe_id, *, dono=False, administrador=False, planejador=False, bloquear=False):
    equipes = Equipe.objects.all()
    if bloquear:
        equipes = equipes.select_for_update()
    equipe = get_object_or_404(equipes, id=equipe_id)
    if dono and equipe.dono_id != pessoa.id:
        raise Http404
    membro = get_object_or_404(equipe.membros, pessoa=pessoa)
    equipe.visto_por = pessoa  # daqui em diante, equipe.quadros traz só o que esta pessoa vê
    if equipe.dono_id != pessoa.id:
        if administrador and membro.papel != Membro.Papel.ADMIN:
            raise Http404
        if planejador and membro.papel not in PAPEIS_PLANEJAMENTO:
            raise Http404
    return equipe


def quadros_da_equipe(equipe):
    return list(equipe.quadros.order_by("documento__titulo").values("id", "documento__titulo", "privado"))


def contexto_equipe(request, equipe):
    dono = equipe.dono_id == request.user.id
    equipe.visto_por = request.user
    papel = None if dono else equipe.membros.filter(pessoa=request.user).values_list("papel", flat=True).first()
    return {
        "equipe": equipe,
        "dono": dono,
        "administrador": dono or papel == Membro.Papel.ADMIN,
        "planejador": dono or papel in PAPEIS_PLANEJAMENTO,
        "convidado": papel == Membro.Papel.CONVIDADO,
        "leitor": papel == Membro.Papel.LEITOR,
        "muda": papel not in (Membro.Papel.CONVIDADO, Membro.Papel.LEITOR),
        # preguiçosos: as APIs usam este contexto só para conferir o papel, sem desenhar a barra lateral
        "quadros_equipe": SimpleLazyObject(lambda: quadros_da_equipe(equipe)),
        "areas_de_trabalho": SimpleLazyObject(
            lambda: list(Equipe.objects.filter(membros__pessoa=request.user).order_by("nome"))
        ),
    }


def pessoa_para_quadro(identificador, nome, sem_acesso):
    palavras = nome.split()
    extremos = [palavras[0], palavras[-1]] if len(palavras) > 1 else palavras
    iniciais = "".join(palavra[0] for palavra in extremos)
    return {
        "id": str(identificador),
        "nome": nome,
        "iniciais": iniciais.upper()[:2],
        "avatar": cor_pessoa(identificador),
        "sem_acesso": sem_acesso,
    }


def pessoas_da_equipe(equipe):
    membros = Membro.objects.filter(equipe=equipe).order_by("pessoa__first_name", "pessoa_id")
    return [
        pessoa_para_quadro(identificador, nome, email is None)
        for identificador, nome, email in membros.values_list("pessoa_id", "pessoa__first_name", "pessoa__email")
    ]


def vistas_por(pessoa, quadro, pessoas):
    """O convidado vê os nomes de quem está no quadro, não os da área inteira."""
    if not quadro.equipe.membros.filter(pessoa=pessoa, papel=Membro.Papel.CONVIDADO).exists():
        return pessoas
    presentes = {str(p) for p in com_acesso(quadro)} | {p for t in quadro.documento["tarefas"] for p in responsaveis_da_tarefa(t)}
    return [p for p in pessoas if p["id"] in presentes]


def estado_quadro(quadro, pessoas):
    estado = {"documento": quadro.documento, "revisao": quadro.revisao, "pessoas": pessoas}
    if arquivo := resumo_arquivo(quadro):
        estado["arquivadas"] = arquivo
    return estado


def etag_quadro(quadro, pessoas):
    versao = json.dumps([str(quadro.id), quadro.revisao, pessoas], separators=(",", ":"))
    return f'W/"{hashlib.sha256(versao.encode()).hexdigest()}"'


def resposta_quadro(quadro, pessoas, *, status=200):
    return JsonResponse(estado_quadro(quadro, pessoas), status=status, headers={
        "ETag": etag_quadro(quadro, pessoas), "X-Orbita-Arquivos-Revisao": quadro.arquivos_revisao,
    })


def consultar_quadro(request, permitidos, quadro_id):
    if "If-None-Match" not in request.headers:
        quadro = get_object_or_404(permitidos, id=quadro_id)
        return resposta_quadro(quadro, vistas_por(request.user, quadro, pessoas_da_equipe(quadro.equipe_id)))

    resumo = get_object_or_404(permitidos.only("id", "equipe_id", "revisao", "arquivos_revisao"), id=quadro_id)
    pessoas = vistas_por(request.user, resumo, pessoas_da_equipe(resumo.equipe_id))
    etiqueta = etag_quadro(resumo, pessoas)
    condicional = get_conditional_response(request, etag=etiqueta)
    if condicional is not None:
        condicional["ETag"] = etiqueta
        condicional["X-Orbita-Arquivos-Revisao"] = resumo.arquivos_revisao
        return condicional

    quadro = get_object_or_404(permitidos, id=quadro_id)
    return resposta_quadro(quadro, pessoas)


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def app(request):
    if request.method == "GET" and request.GET.get("abrir") == "1":
        ultimo = request.session.get("ultimo_quadro")
        quadros = Quadro.objects.para(request.user)
        escolhido = quadros.filter(id=ultimo).first() if ultimo else None
        escolhido = escolhido or quadros.order_by("-modificado_em", "id").first()
        if escolhido:
            return redirect("quadro", escolhido.id)
    form = NomeForm(request.POST if request.method == "POST" else None)
    if request.method == "POST" and form.is_valid():
        with transaction.atomic():
            equipe = Equipe.objects.create(nome=form.cleaned_data["nome"], dono=request.user)
            Membro.objects.create(equipe=equipe, pessoa=request.user)
            registrar(equipe, request.user, Acao.CRIACAO, Objeto.EQUIPE, equipe.id, equipe.nome,
                      depois={"nome": equipe.nome})
            registrar(equipe, request.user, Acao.CRIACAO, Objeto.MEMBRO, request.user.id, request.user.first_name,
                      depois={"papel": "Dono", "email": request.user.email})
        return redirect("equipe", equipe.id)
    aba = request.GET.get("aba", "ativas") if request.method == "GET" else "ativas"
    if aba in ("arquivadas", "lixeira"):
        estado = Equipe.Estado.ARQUIVADA if aba == "arquivadas" else Equipe.Estado.LIXEIRA
        areas = Equipe.todas.filter(dono=request.user, estado=estado)
    else:
        aba = "ativas"
        areas = Equipe.objects.filter(id__in=request.user.participacoes.values("equipe"))
    visiveis = Q(quadros__estado=Quadro.Estado.ATIVO, quadros__modelo_quadro=False, quadros__in=Quadro.todos.filter(filtro(request.user)))
    areas = areas.annotate(
        total_quadros=Count("quadros", distinct=True, filter=visiveis), total_pessoas=Count("membros", distinct=True),
        convidado=Exists(Membro.objects.filter(equipe=OuterRef("pk"), pessoa=request.user, papel=Membro.Papel.CONVIDADO)),
    ).order_by("nome", "id")
    partilhados = {}  # o convidado não tem a página da área: os quadros dele aparecem aqui
    for chave, area, titulo in Quadro.objects.para(request.user).filter(equipe__in=[a for a in areas if a.convidado]).order_by(
            "documento__titulo", "id").values_list("id", "equipe", "documento__titulo"):
        partilhados.setdefault(area, []).append({"id": chave, "titulo": titulo})
    for area in areas:
        area.partilhados = partilhados.get(area.id, [])
    return render(request, "orbita/equipes.html", {
        "areas_pagina": True, "aba": aba, "areas": areas, "form": form,
        "nova": request.GET.get("nova") == "1" or request.method == "POST",
    })


@never_cache
@login_required
@require_POST
def criar_quadro(request, equipe_id):
    """Pela barra lateral, um formulário comum; pela tela da equipe, um pedido em JSON."""
    form, em_json = NomeForm(request.POST), request.headers.get("Accept") == "application/json"
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, equipe_id, planejador=True, bloquear=True)
        if not form.is_valid():
            erro = form.errors["nome"][0]
            return JsonResponse({"erro": erro}, status=400) if em_json else redirect(reverse("equipe", args=[equipe.id]) + "#criar-quadro")
        montar = MODELOS.get(request.POST.get("modelo", ""), quadro_vazio)
        quadro = Quadro.objects.create(equipe=equipe, documento=montar(form.cleaned_data["nome"]))
        registrar_quadro(quadro, request.user, None, {})
    url = reverse("quadro", args=[quadro.id])
    return JsonResponse({"url": url}, status=201) if em_json else redirect(url)


@never_cache
@login_required
@require_GET
def quadro(request, quadro_id):
    quadro = get_object_or_404(
        Quadro.objects.para(request.user).select_related("equipe", "projeto"), id=quadro_id
    )
    pessoas = vistas_por(request.user, quadro, pessoas_da_equipe(quadro.equipe))
    request.session["ultimo_quadro"] = str(quadro.id)
    contexto, edita = contexto_equipe(request, quadro.equipe), request.nivel_no_quadro == "editar"
    return render(request, "orbita/quadro.html", contexto | {
        "quadro": quadro,
        "edita": edita, "planeja_aqui": edita and contexto["planejador"],
        "estado": estado_quadro(quadro, pessoas),
        "resumo_arquivos": resumo_arquivos(quadro),
        "eventos_ativos": isinstance(request, ASGIRequest),
        "email_atualizacoes": bool(settings.ORB_EMAIL_ATUALIZACOES),
        "email_ativo": settings.EMAIL_ATIVO and bool(request.user.email),
        "quadros_equipe": quadros_da_equipe(quadro.equipe),
        "limite_arquivo_mb": settings.LIMITE_ARQUIVO_BYTES // (1024 * 1024),
        "etag": etag_quadro(quadro, pessoas),
        "cargos": CARGOS,
    })


def assinar(token):
    return hashlib.sha256(token.encode("ascii")).hexdigest()


def pagina_convite(request, convite=None, form=None, erro=None, status=200):
    return render(request, "orbita/convite.html", {"convite": convite, "form": form, "erro": erro}, status=status)


@never_cache
@require_http_methods(["GET", "POST"])
def aceitar_convite(request, token):
    convites = Convite.objects.select_related("equipe").filter(equipe__estado=Equipe.Estado.ATIVA)
    convite = convites.filter(assinatura=assinar(token)).first() if len(token) == 43 else None
    if convite is None or not convite.ativo:
        return pagina_convite(request, erro="Este convite venceu ou já foi encerrado.", status=410)

    pessoa = request.user
    autenticado = pessoa.is_authenticated
    if autenticado and pessoa.email != convite.email:
        return pagina_convite(request, convite, erro="Entre na conta que recebeu este convite.", status=403)
    conta_existe = autenticado or Pessoa.objects.filter(email=convite.email).exists()
    form = None if conta_existe else ContaConvidadaForm(
        convite.email, request.POST if request.method == "POST" else None
    )
    if request.method == "GET" or (not autenticado and (form is None or not form.is_valid())):
        return pagina_convite(request, convite, form)

    try:
        with transaction.atomic():
            ativa = Equipe.objects.select_for_update().filter(id=convite.equipe_id).first()
            convite.refresh_from_db()
            if not ativa or not convite.ativo:
                return pagina_convite(request, erro="Este convite venceu ou já foi encerrado.", status=410)
            if not autenticado:
                pessoa = form.save()
            membro, entrou = Membro.objects.get_or_create(equipe_id=convite.equipe_id, pessoa=pessoa, defaults={"papel": convite.papel})
            dar_acessos(convite, pessoa)
            convite.encerrado_em = timezone.now()
            convite.save(update_fields=["encerrado_em"])
            registrar(convite.equipe, pessoa, Acao.ACEITACAO, Objeto.CONVITE, convite.id, convite.email,
                      antes={"situacao": "Aberto"}, depois={"situacao": "Aceito"})
            if entrou:
                registrar(convite.equipe, pessoa, Acao.CRIACAO, Objeto.MEMBRO, pessoa.id, pessoa.first_name,
                          depois={"papel": membro.get_papel_display(), "email": pessoa.email})
    except IntegrityError:
        if not autenticado and Pessoa.objects.filter(email=convite.email).exists():
            return pagina_convite(request, convite)
        raise
    if not autenticado:
        login(request, pessoa, backend="django.contrib.auth.backends.ModelBackend")
    if convite.papel == Membro.Papel.CONVIDADO:
        return redirect(f"{reverse('app')}?abrir=1")
    return redirect("equipe", convite.equipe_id)


def planejamento_alterado(anterior, documento):
    """Perfis sem planejamento não criam, excluem, reatribuem nem mudam o que é decisão de planejamento; status, datas e avanço, sim."""
    def mapa(doc):
        return {t["id"]: (responsaveis_da_tarefa(t), *(t.get(campo) for campo in ("cargo", "dias", "peso", "hh", "pai", "marco", "recorrencia"))) for t in doc["tarefas"]}
    return mapa(anterior) != mapa(documento)


def respostas_para(pessoa):
    return lambda quadro, pessoas, status=200: resposta_quadro(quadro, vistas_por(pessoa, quadro, pessoas), status=status)


def ler_json(request):
    if request.content_type != "application/json":
        raise ValidationError("Envie o quadro em formato JSON.")
    try:
        dados = json.loads(request.body)
    except RequestDataTooBig:
        raise ValidationError("O quadro ultrapassa o limite de 2 MB.")
    except (ValueError, RecursionError):
        raise ValidationError("O JSON recebido é inválido.")
    if not isinstance(dados, dict):
        raise ValidationError("O corpo da requisição deve ser um objeto JSON.")
    return dados


def api_login():
    return JsonResponse({"erro": "Entre na sua conta para acessar o quadro."}, status=401)


@never_cache
@require_POST
def importar_quadro(request, equipe_id):
    if not request.user.is_authenticated:
        return api_login()
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, equipe_id, planejador=True, bloquear=True)
        try:
            dados = ler_json(request)
            documento = validar_documento(dados.get("documento"), set(), importacao=True)
            quadro_id = uuid.UUID(dados["operacao"])
        except (ValidationError, KeyError, ValueError, AttributeError, TypeError) as erro:
            mensagem = erro.messages[0] if isinstance(erro, ValidationError) else "Identificador de importação inválido."
            return JsonResponse({"erro": mensagem}, status=400)
        quadro, criado = Quadro.todos.get_or_create(id=quadro_id, defaults={"equipe": equipe, "documento": documento})
        if quadro.equipe_id != equipe.id or quadro.estado != Quadro.Estado.ATIVO or quadro.modelo_quadro:
            raise Http404
        if criado:
            registrar_quadro(quadro, request.user, None, {}, importado=True)
    return JsonResponse({"url": reverse("quadro", args=[quadro.id])}, status=201 if criado else 200)


@never_cache
@require_http_methods(["GET", "PUT"])
def api_quadro(request, quadro_id):
    if not request.user.is_authenticated:
        return api_login()
    permitidos = Quadro.objects.para(request.user)
    if request.method == "GET":
        return consultar_quadro(request, permitidos, quadro_id)

    acesso, responder = get_object_or_404(permitidos.only("equipe_id"), id=quadro_id), respostas_para(request.user)
    try:
        dados = ler_json(request)
        revisao = dados.get("revisao")
        if type(revisao) is not int or revisao < 1:
            raise ValidationError("A revisão informada é inválida.")
        operacao = uuid.UUID(dados["operacao"])
    except (ValidationError, KeyError, ValueError, AttributeError, TypeError) as erro:
        mensagem = erro.messages[0] if isinstance(erro, ValidationError) else "Identificador de gravação inválido."
        return JsonResponse({"erro": mensagem}, status=400)

    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, acesso.equipe_id, bloquear=True)
        quadro = get_object_or_404(equipe.quadros, id=quadro_id)
        anterior = quadro.documento
        pessoas = pessoas_da_equipe(equipe)
        if quadro.ultima_operacao == operacao and revisao == quadro.revisao - 1:
            return responder(quadro, pessoas)
        if quadro.revisao != revisao:
            return responder(quadro, pessoas, status=409)
        try:
            documento = validar_documento(
                dados.get("documento"), {pessoa["id"] for pessoa in pessoas}, preservar_vinculos_de=anterior, autor_atual=request.user.first_name or "Membro",
                autor_id=request.user.id, excluidas=quadro.excluidas,
            )
        except ValidationError as erro:
            return erro_documento(erro)
        if not contexto_equipe(request, equipe)["planejador"]:
            if planejamento_alterado(anterior, documento):
                return planejamento_restrito()
            try:
                conferir_colunas(anterior, documento, request.user.id)
            except ValidationError as erro:
                return erro_documento(erro)
        try:
            salvar_documento(quadro, documento, request.user, {pessoa["id"]: pessoa["nome"] for pessoa in pessoas}, operacao=operacao)
        except RevisaoDesatualizada:
            quadro.refresh_from_db()
            return responder(quadro, pessoas, status=409)
    return responder(quadro, pessoas)


PRESENCA_SEGUNDOS = 45


def erro_documento(erro):
    dados = {"erro": erro.messages[0]}
    if getattr(erro, "code", None) in ("limite_kanban", "coluna_restrita"):  # a tela desfaz a mudança e explica
        dados["codigo"] = erro.code
    return JsonResponse(dados, status=400)


def planejamento_restrito():
    return JsonResponse({
        "erro": "Seu perfil não pode cadastrar, excluir ou alterar o responsável de tarefas.",
        "codigo": "planejamento_restrito",
    }, status=403)


@never_cache
@require_POST
def api_operacoes(request, quadro_id):
    """Aplica operações pequenas sobre a versão atual do quadro (ver orbita.operacoes)."""
    if not request.user.is_authenticated:
        return api_login()
    permitidos = Quadro.objects.para(request.user)
    acesso, responder = get_object_or_404(permitidos.only("equipe_id"), id=quadro_id), respostas_para(request.user)
    try:
        dados = ler_json(request)
        operacao = uuid.UUID(dados["operacao"])
        operacoes = dados.get("operacoes")
    except (ValidationError, KeyError, ValueError, AttributeError, TypeError) as erro:
        mensagem = erro.messages[0] if isinstance(erro, ValidationError) else "Identificador de gravação inválido."
        return JsonResponse({"erro": mensagem}, status=400)

    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, acesso.equipe_id, bloquear=True)
        quadro = get_object_or_404(equipe.quadros, id=quadro_id)
        pessoas = pessoas_da_equipe(equipe)
        if quadro.ultima_operacao == operacao:
            return responder(quadro, pessoas)
        anterior = quadro.documento
        arquivar = restaurar = None
        try:
            unica = operacoes[0] if isinstance(operacoes, list) and len(operacoes) == 1 else None
            if isinstance(unica, dict) and unica.get("tipo") in ("arquivar", "arquivar_grupo", "restaurar_arquivo"):
                if not contexto_equipe(request, equipe)["planejador"]:
                    return planejamento_restrito()
                if unica.get("revisao") != quadro.revisao:
                    raise ConflitoOperacao
                chave = unica.get("tarefa")
                if not isinstance(chave, str) or not chave:
                    raise ValidationError("Identificador de tarefa inválido.")
                if unica["tipo"] == "arquivar_grupo":
                    grupos = [g for g in anterior["grupos"] if g["id"] != chave]
                    tarefas = [t for t in anterior["tarefas"] if t["grupo"] != chave]
                    if len(grupos) == len(anterior["grupos"]):
                        raise ConflitoOperacao
                    if len(tarefas) == len(anterior["tarefas"]):
                        raise ValidationError("O grupo está vazio. Use Excluir grupo para retirá-lo.")
                    if not grupos:
                        grupos = [{"id": uuid.uuid4().hex, "nome": "Novo grupo", "cor": "azul"}]
                    arquivar = "grupo:" + uuid.uuid4().hex
                    alterado = anterior | {"grupos": grupos, "tarefas": tarefas}
                elif unica["tipo"] == "arquivar":
                    if not any(t["id"] == chave for t in anterior["tarefas"]):
                        raise ConflitoOperacao
                    arquivar = chave
                    alterado = aplicar_operacoes(anterior, [{"tipo": "excluir", "tarefa": chave}])
                else:
                    restaurar = chave
                    alterado = restaurar_arquivo(quadro, chave, {p["id"] for p in pessoas})
            elif isinstance(unica, dict) and unica.get("tipo") == "conversa":
                alterado = agir(anterior, unica, request.user.first_name or "Membro", request.user.id, contexto_equipe(request, equipe)["planejador"])
                salvar_documento(quadro, alterado, request.user, {pessoa["id"]: pessoa["nome"] for pessoa in pessoas}, operacao=operacao)
                return responder(quadro, pessoas)
            else:
                alterado = aplicar_operacoes(anterior, operacoes, request.user.id)
            documento = validar_documento(
                alterado, {pessoa["id"] for pessoa in pessoas}, preservar_vinculos_de=anterior,
                autor_atual=request.user.first_name or "Membro", autor_id=request.user.id, excluidas=quadro.excluidas, restaurar=restaurar,
            )
        except ConflitoOperacao:
            return responder(quadro, pessoas, status=409)
        except ValidationError as erro:
            return erro_documento(erro)
        if not contexto_equipe(request, equipe)["planejador"]:
            if planejamento_alterado(anterior, documento):
                return planejamento_restrito()
            try:
                conferir_colunas(anterior, documento, request.user.id)
            except ValidationError as erro:
                return erro_documento(erro)
        try:
            salvar_documento(quadro, documento, request.user, {pessoa["id"]: pessoa["nome"] for pessoa in pessoas},
                             operacao=operacao, arquivar=arquivar)
        except RevisaoDesatualizada:
            quadro.refresh_from_db()
            return responder(quadro, pessoas, status=409)
    return responder(quadro, pessoas)


@never_cache
@require_POST
def api_presenca(request, quadro_id):
    """Registra quem está com o quadro aberto (e a célula em foco) e lista os demais."""
    if not request.user.is_authenticated:
        return api_login()
    quadro = get_object_or_404(Quadro.objects.para(request.user).only("id"), id=quadro_id)
    try:
        foco = ler_json(request).get("foco") or ""
    except (ValidationError, AttributeError):
        foco = ""
    if not isinstance(foco, str) or len(foco) > 120:
        foco = ""
    agora = timezone.now()
    PresencaQuadro.objects.update_or_create(quadro=quadro, pessoa=request.user,
                                            defaults={"foco": foco, "visto_em": agora})
    PresencaQuadro.objects.filter(visto_em__lt=agora - timedelta(hours=1)).delete()
    recentes = (PresencaQuadro.objects
                .filter(quadro=quadro, visto_em__gte=agora - timedelta(seconds=PRESENCA_SEGUNDOS))
                .exclude(pessoa=request.user).select_related("pessoa").order_by("pessoa__first_name"))
    return JsonResponse({"pessoas": [
        {"id": str(item.pessoa_id), "nome": item.pessoa.first_name, "foco": item.foco} for item in recentes
    ]})
