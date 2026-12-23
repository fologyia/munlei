import hashlib
import json
import re
import secrets
import uuid
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import login
from django.contrib.auth.decorators import login_required
from django.contrib.auth.views import LoginView
from django.core.exceptions import RequestDataTooBig, ValidationError
from django.core.handlers.asgi import ASGIRequest
from django.db import IntegrityError, connection, transaction
from django.db.models import Count
from django.http import Http404, HttpResponse, HttpResponseBadRequest, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.template.loader import render_to_string
from django.templatetags.static import static
from django.urls import reverse
from django.utils import timezone
from django.utils.cache import get_conditional_response
from django.utils.functional import SimpleLazyObject
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from .auditoria import Acao, Objeto, registrar, registrar_quadro
from .documentos import CARGOS, quadro_vazio, responsaveis_da_tarefa, validar_documento
from .operacoes import ConflitoOperacao, aplicar_operacoes
from .ordens_servico import MODELOS
from .forms import ContaConvidadaForm, ConviteForm, EntrarForm, NomeForm, PrimeiraContaForm, ResponsavelSemAcessoForm
from .models import Convite, Equipe, Membro, Notificacao, Pessoa, PresencaQuadro, Quadro
from .quadros import RevisaoDesatualizada, resumo_arquivos, salvar_documento
from .tempo_real import avisar_quadro
from .templatetags.estaticos import estatico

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
        return super().get_context_data(**kwargs) | {"criar_conta": cadastro_local(self.request)}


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
    if equipe.dono_id != pessoa.id:
        if administrador and membro.papel != Membro.Papel.ADMIN:
            raise Http404
        if planejador and membro.papel not in PAPEIS_PLANEJAMENTO:
            raise Http404
    return equipe


def quadros_da_equipe(equipe):
    return list(equipe.quadros.order_by("documento__titulo").values("id", "documento__titulo"))


def contexto_equipe(request, equipe):
    dono = equipe.dono_id == request.user.id
    papel = None if dono else equipe.membros.filter(pessoa=request.user).values_list("papel", flat=True).first()
    return {
        "equipe": equipe,
        "dono": dono,
        "administrador": dono or papel == Membro.Papel.ADMIN,
        "planejador": dono or papel in PAPEIS_PLANEJAMENTO,
        # preguiçosos: as APIs usam este contexto só para conferir o papel, sem desenhar a barra lateral
        "avisos_pendentes": SimpleLazyObject(lambda: avisos_pendentes(equipe, request.user)),
        "quadros_equipe": SimpleLazyObject(lambda: quadros_da_equipe(equipe)),
        "areas_de_trabalho": SimpleLazyObject(
            lambda: list(Equipe.objects.filter(membros__pessoa=request.user).order_by("nome"))
        ),
    }


def avisos_pendentes(equipe, pessoa):
    return Notificacao.objects.filter(
        destinatario__equipe=equipe, destinatario__pessoa=pessoa, lida_em__isnull=True,
    ).count()


def pessoa_para_quadro(identificador, nome, sem_acesso):
    palavras = nome.split()
    extremos = [palavras[0], palavras[-1]] if len(palavras) > 1 else palavras
    iniciais = "".join(palavra[0] for palavra in extremos)
    return {
        "id": str(identificador),
        "nome": nome,
        "iniciais": iniciais.upper()[:2],
        "avatar": "abcdef"[identificador.int % 6],
        "sem_acesso": sem_acesso,
    }


def pessoas_da_equipe(equipe):
    membros = Membro.objects.filter(equipe=equipe).order_by("pessoa__first_name", "pessoa_id")
    return [
        pessoa_para_quadro(identificador, nome, email is None)
        for identificador, nome, email in membros.values_list("pessoa_id", "pessoa__first_name", "pessoa__email")
    ]


def estado_quadro(quadro, pessoas):
    return {"documento": quadro.documento, "revisao": quadro.revisao, "pessoas": pessoas}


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
        return resposta_quadro(quadro, pessoas_da_equipe(quadro.equipe_id))

    resumo = get_object_or_404(permitidos.only("id", "equipe_id", "revisao", "arquivos_revisao"), id=quadro_id)
    pessoas = pessoas_da_equipe(resumo.equipe_id)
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
        quadros = Quadro.objects.filter(equipe__membros__pessoa=request.user)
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
    equipes = Equipe.objects.filter(membros__pessoa=request.user).annotate(total_quadros=Count("quadros")).order_by("nome", "id")
    return render(request, "orbita/equipes.html", {"equipes": equipes, "form": form})


def pagina_equipe(request, equipe, *, form=None, convite_form=None, responsavel_form=None, link=None):
    contexto = contexto_equipe(request, equipe) | {
        "quadros": equipe.quadros.order_by("documento__titulo", "id"),
        "form": form if form is not None else NomeForm(),
        "link": link,
    }
    if contexto["planejador"]:
        contexto["responsavel_form"] = responsavel_form if responsavel_form is not None else ResponsavelSemAcessoForm()
    if contexto["dono"]:
        contexto["convite_form"] = convite_form if convite_form is not None else ConviteForm()
        contexto["convites"] = equipe.convites.filter(encerrado_em__isnull=True, expira_em__gt=timezone.now()).order_by("email")
        contexto["membros"] = equipe.membros.select_related("pessoa").order_by("pessoa__first_name", "pessoa_id")
        contexto["papeis"] = Membro.Papel.choices
    return render(request, "orbita/equipe.html", contexto)


@never_cache
@login_required
@require_GET
def equipe(request, equipe_id):
    return pagina_equipe(request, equipe_do_usuario(request.user, equipe_id))


def cadastrar_sem_acesso(equipe, autor, nome):
    """Pessoa só com nome, para receber tarefas sem ter conta."""
    pessoa = Pessoa(first_name=nome, is_active=False)
    pessoa.set_unusable_password()
    pessoa.save()
    Membro.objects.create(equipe=equipe, pessoa=pessoa)
    registrar(equipe, autor, Acao.CRIACAO, Objeto.MEMBRO, pessoa.id, nome,
              depois={"nome": nome, "acesso": "Sem acesso"})
    return pessoa


@never_cache
@login_required
@require_POST
def criar_responsavel(request, equipe_id):
    form = ResponsavelSemAcessoForm(request.POST)
    json_esperado = request.headers.get("Accept") == "application/json"
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, equipe_id, planejador=True, bloquear=True)
        if not form.is_valid():
            if json_esperado:
                return JsonResponse({"erro": form.errors["nome"][0]}, status=400)
            return pagina_equipe(request, equipe, responsavel_form=form)
        nome = form.cleaned_data["nome"]
        pessoa = cadastrar_sem_acesso(equipe, request.user, nome)
        for quadro_id in equipe.quadros.values_list("id", flat=True).iterator():
            avisar_quadro(quadro_id)
    if json_esperado:
        return JsonResponse(pessoa_para_quadro(pessoa.id, nome, True), status=201)
    return redirect("equipe", equipe.id)


@never_cache
@login_required
@require_POST
def criar_quadro(request, equipe_id):
    form = NomeForm(request.POST)
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, equipe_id, planejador=True, bloquear=True)
        if form.is_valid():
            montar = MODELOS.get(request.POST.get("modelo", ""), quadro_vazio)
            quadro = Quadro.objects.create(equipe=equipe, documento=montar(form.cleaned_data["nome"]))
            registrar_quadro(quadro, request.user, None, {})
            return redirect("quadro", quadro.id)
    return pagina_equipe(request, equipe, form=form)


@never_cache
@login_required
@require_GET
def quadro(request, quadro_id):
    quadro = get_object_or_404(
        Quadro.objects.select_related("equipe", "projeto"), id=quadro_id, equipe__membros__pessoa=request.user
    )
    pessoas = pessoas_da_equipe(quadro.equipe)
    request.session["ultimo_quadro"] = str(quadro.id)
    return render(request, "orbita/quadro.html", contexto_equipe(request, quadro.equipe) | {
        "quadro": quadro,
        "estado": estado_quadro(quadro, pessoas),
        "resumo_arquivos": resumo_arquivos(quadro),
        "eventos_ativos": isinstance(request, ASGIRequest),
        "email_atualizacoes": bool(settings.ORB_EMAIL_ATUALIZACOES),
        "quadros_equipe": quadros_da_equipe(quadro.equipe),
        "limite_arquivo_mb": settings.LIMITE_ARQUIVO_BYTES // (1024 * 1024),
        "etag": etag_quadro(quadro, pessoas),
        "cargos": CARGOS,
    })


def assinar(token):
    return hashlib.sha256(token.encode("ascii")).hexdigest()


def encerrar_convite(convite, autor, motivo, agora):
    anterior = "Aberto" if convite.expira_em > agora else "Vencido"
    convite.encerrado_em = agora
    convite.save(update_fields=["encerrado_em"])
    registrar(convite.equipe, autor, Acao.REVOGACAO, Objeto.CONVITE, convite.id, convite.email,
              antes={"situacao": anterior}, depois={"situacao": "Revogado", "motivo": motivo})


@never_cache
@login_required
@require_POST
def criar_convite(request, equipe_id):
    form = ConviteForm(request.POST)
    link = None
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, equipe_id, dono=True, bloquear=True)
        if form.is_valid():
            email = form.cleaned_data["email"]
            if equipe.membros.filter(pessoa__email=email).exists():
                form.add_error("email", "Esta pessoa já faz parte da equipe.")
            else:
                agora = timezone.now()
                for anterior in equipe.convites.filter(email=email, encerrado_em__isnull=True):
                    encerrar_convite(anterior, request.user, "Substituído por um novo convite", agora)
                token = secrets.token_urlsafe(32)
                convite = Convite.objects.create(
                    equipe=equipe, email=email, assinatura=assinar(token), expira_em=agora + timedelta(days=7)
                )
                registrar(equipe, request.user, Acao.CRIACAO, Objeto.CONVITE, convite.id, email,
                          depois={"email": email, "expira_em": timezone.localtime(convite.expira_em).strftime("%d/%m/%Y %H:%M")})
                link = request.build_absolute_uri(reverse("aceitar_convite", args=[token]))
    return pagina_equipe(request, equipe, convite_form=form if not link else ConviteForm(), link=link)


@never_cache
@login_required
@require_POST
def revogar_convite(request, equipe_id, convite_id):
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, equipe_id, dono=True, bloquear=True)
        convite = get_object_or_404(equipe.convites, id=convite_id)
        if convite.ativo:
            encerrar_convite(convite, request.user, "Revogação pelo dono", timezone.now())
    return redirect("equipe", equipe.id)


def pagina_convite(request, convite=None, form=None, erro=None, status=200):
    return render(request, "orbita/convite.html", {"convite": convite, "form": form, "erro": erro}, status=status)


@never_cache
@require_http_methods(["GET", "POST"])
def aceitar_convite(request, token):
    convite = Convite.objects.select_related("equipe").filter(assinatura=assinar(token)).first() if len(token) == 43 else None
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
            Equipe.objects.select_for_update().get(id=convite.equipe_id)
            convite.refresh_from_db()
            if not convite.ativo:
                return pagina_convite(request, erro="Este convite venceu ou já foi encerrado.", status=410)
            if not autenticado:
                pessoa = form.save()
            membro, entrou = Membro.objects.get_or_create(equipe_id=convite.equipe_id, pessoa=pessoa)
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
    return redirect("equipe", convite.equipe_id)


@never_cache
@login_required
@require_POST
def alterar_papel(request, equipe_id, pessoa_id):
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, equipe_id, dono=True, bloquear=True)
        if pessoa_id == equipe.dono_id:
            raise Http404
        membro = get_object_or_404(equipe.membros.select_related("pessoa"), pessoa_id=pessoa_id)
        if membro.pessoa.email is None:
            raise Http404
        papel = request.POST.get("papel")
        if papel not in Membro.Papel.values:
            return HttpResponseBadRequest("Papel inválido.")
        if papel != membro.papel:
            anterior = membro.get_papel_display()
            membro.papel = papel
            membro.save(update_fields=["papel"])
            registrar(equipe, request.user, Acao.ALTERACAO, Objeto.MEMBRO, pessoa_id, membro.pessoa.first_name,
                      antes={"papel": anterior}, depois={"papel": membro.get_papel_display()})
    return redirect("equipe", equipe.id)


@never_cache
@login_required
@require_POST
def remover_membro(request, equipe_id, pessoa_id):
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, equipe_id, dono=True, bloquear=True)
        if pessoa_id == equipe.dono_id:
            raise Http404
        membro = get_object_or_404(equipe.membros.select_related("pessoa"), pessoa_id=pessoa_id)
        removido = membro.pessoa
        registrar(equipe, request.user, Acao.EXCLUSAO, Objeto.MEMBRO, pessoa_id, removido.first_name,
                  antes={"papel": membro.get_papel_display(), "email": removido.email})
        membro.delete()
        agora = timezone.now()
        for convite in equipe.convites.filter(email=removido.email, encerrado_em__isnull=True):
            encerrar_convite(convite, request.user, "Remoção do membro", agora)
        identificador = str(pessoa_id)
        for quadro in equipe.quadros.iterator(chunk_size=32):
            tarefas = [sem_responsavel(tarefa, identificador) for tarefa in quadro.documento["tarefas"]]
            salvar_documento(quadro, quadro.documento | {"tarefas": tarefas}, request.user, {identificador: removido.first_name})
    return redirect("equipe", equipe.id)


def sem_responsavel(tarefa, identificador):
    """Tira a pessoa de "pessoa" e de "pessoas", promovendo o próximo responsável."""
    pessoas = [pessoa for pessoa in responsaveis_da_tarefa(tarefa) if pessoa != identificador]
    if pessoas == responsaveis_da_tarefa(tarefa):
        return tarefa
    tarefa = {chave: valor for chave, valor in tarefa.items() if chave != "pessoas"}
    tarefa["pessoa"] = pessoas[0] if pessoas else ""
    if len(pessoas) > 1:
        tarefa["pessoas"] = pessoas
    return tarefa


def planejamento_alterado(anterior, documento):
    """Perfis sem planejamento não criam, excluem, reatribuem nem mudam o peso, as horas planejadas, o nível ou o tipo (marco) das tarefas."""
    def mapa(doc):
        # peso e horas planejadas também são decisão de planejamento; o avanço pode ser atualizado por qualquer membro
        return {tarefa["id"]: (responsaveis_da_tarefa(tarefa), tarefa.get("peso"), tarefa.get("hh"), tarefa.get("pai"), tarefa.get("marco")) for tarefa in doc["tarefas"]}
    return mapa(anterior) != mapa(documento)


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
        quadro, criado = Quadro.objects.get_or_create(id=quadro_id, defaults={"equipe": equipe, "documento": documento})
        if quadro.equipe_id != equipe.id:
            raise Http404
        if criado:
            registrar_quadro(quadro, request.user, None, {}, importado=True)
    return JsonResponse({"url": reverse("quadro", args=[quadro.id])}, status=201 if criado else 200)


@never_cache
@require_http_methods(["GET", "PUT"])
def api_quadro(request, quadro_id):
    if not request.user.is_authenticated:
        return api_login()
    permitidos = Quadro.objects.filter(equipe__membros__pessoa=request.user)
    if request.method == "GET":
        return consultar_quadro(request, permitidos, quadro_id)

    acesso = get_object_or_404(permitidos.only("equipe_id"), id=quadro_id)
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
            return resposta_quadro(quadro, pessoas)
        if quadro.revisao != revisao:
            return resposta_quadro(quadro, pessoas, status=409)
        try:
            documento = validar_documento(
                dados.get("documento"), {pessoa["id"] for pessoa in pessoas}, preservar_vinculos_de=anterior, autor_atual=request.user.first_name or "Membro",
                excluidas=quadro.excluidas,
            )
        except ValidationError as erro:
            return JsonResponse({"erro": erro.messages[0]}, status=400)
        if not contexto_equipe(request, equipe)["planejador"] and planejamento_alterado(anterior, documento):
            return planejamento_restrito()
        try:
            salvar_documento(quadro, documento, request.user, {pessoa["id"]: pessoa["nome"] for pessoa in pessoas}, operacao=operacao)
        except RevisaoDesatualizada:
            quadro.refresh_from_db()
            return resposta_quadro(quadro, pessoas, status=409)
    return resposta_quadro(quadro, pessoas)


PRESENCA_SEGUNDOS = 45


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
    permitidos = Quadro.objects.filter(equipe__membros__pessoa=request.user)
    acesso = get_object_or_404(permitidos.only("equipe_id"), id=quadro_id)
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
            return resposta_quadro(quadro, pessoas)
        anterior = quadro.documento
        try:
            alterado = aplicar_operacoes(anterior, operacoes)
            documento = validar_documento(
                alterado, {pessoa["id"] for pessoa in pessoas}, preservar_vinculos_de=anterior,
                autor_atual=request.user.first_name or "Membro", excluidas=quadro.excluidas,
            )
        except ConflitoOperacao:
            return resposta_quadro(quadro, pessoas, status=409)
        except ValidationError as erro:
            return JsonResponse({"erro": erro.messages[0]}, status=400)
        if not contexto_equipe(request, equipe)["planejador"] and planejamento_alterado(anterior, documento):
            return planejamento_restrito()
        try:
            salvar_documento(quadro, documento, request.user, {pessoa["id"]: pessoa["nome"] for pessoa in pessoas},
                             operacao=operacao)
        except RevisaoDesatualizada:
            quadro.refresh_from_db()
            return resposta_quadro(quadro, pessoas, status=409)
    return resposta_quadro(quadro, pessoas)


@never_cache
@require_POST
def api_presenca(request, quadro_id):
    """Registra quem está com o quadro aberto (e a célula em foco) e lista os demais."""
    if not request.user.is_authenticated:
        return api_login()
    quadro = get_object_or_404(Quadro.objects.filter(equipe__membros__pessoa=request.user).only("id"), id=quadro_id)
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
