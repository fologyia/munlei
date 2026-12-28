import asyncio
import logging
from pathlib import PurePosixPath
from struct import error as ErroBinario
from urllib.parse import urlencode
from uuid import UUID, uuid4
from zipfile import BadZipFile, ZipFile

from django import forms
from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.core.handlers.asgi import ASGIRequest
from django.core.paginator import Paginator
from django.db import transaction
from django.db.models import F
from django.http import FileResponse, Http404, HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.template.defaultfilters import filesizeformat
from django.urls import reverse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_http_methods, require_POST, require_safe
from PIL import Image

from .auditoria import Acao, CAMPOS, Objeto, formatar_valor, registrar
from .models import ArquivoQuadro, Equipe, Quadro
from .quadros import resumo_arquivos
from .tempo_real import avisar_quadro
from .uploads import remover_do_armazenamento
from .views import contexto_equipe, equipe_do_usuario

log = logging.getLogger(__name__)
Categoria = ArquivoQuadro.Categoria
IMAGENS = {"jpg": "JPEG", "jpeg": "JPEG", "png": "PNG", "gif": "GIF", "webp": "WEBP"}
OFFICE = {
    "docx": ("word/document.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    "xlsx": ("xl/workbook.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    "pptx": ("ppt/presentation.xml", "application/vnd.openxmlformats-officedocument.presentationml.presentation"),
}
OFFICE_BINARIO = {"doc": "application/msword", "xls": "application/vnd.ms-excel", "ppt": "application/vnd.ms-powerpoint"}
TIPOS_MIME = (
    {extensao: f"image/{formato.lower()}" for extensao, formato in IMAGENS.items()}
    | {"pdf": "application/pdf"}
    | {extensao: tipo for extensao, (_, tipo) in OFFICE.items()}
    | OFFICE_BINARIO
)


def validar_conteudo(arquivo, extensao):
    try:
        if extensao in IMAGENS:
            with Image.open(arquivo, formats=[IMAGENS[extensao]]) as imagem:
                if imagem.width * imagem.height > Image.MAX_IMAGE_PIXELS:
                    return False
                imagem.verify()
            return True
        if extensao == "pdf":
            cabecalho = arquivo.read(8)
            arquivo.seek(max(0, arquivo.size - 4096))
            return cabecalho.startswith(b"%PDF-") and b"%%EOF" in arquivo.read(4096)
        if extensao in OFFICE:
            with ZipFile(arquivo) as pacote:
                pacote.getinfo("[Content_Types].xml")
                pacote.getinfo(OFFICE[extensao][0])
            return True
        return arquivo.size >= 512 and arquivo.read(8) == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
    except (BadZipFile, ErroBinario, Image.DecompressionBombError, KeyError, OSError, SyntaxError, ValueError):
        return False
    finally:
        arquivo.seek(0)


class EnviarArquivoForm(forms.Form):
    operacao = forms.UUIDField(widget=forms.HiddenInput)
    conteudo = forms.FileField(label="Selecionar arquivo", widget=forms.FileInput(attrs={
        "accept": ",".join("." + extensao for extensao in TIPOS_MIME),
        "aria-describedby": "tipos-arquivos",
    }))
    tarefa = forms.ChoiceField(label="Vincular a uma tarefa", required=False)

    def __init__(self, *args, tarefas, **kwargs):
        super().__init__(*args, label_suffix="", **kwargs)
        self.fields["tarefa"].choices = [("", "Sem vínculo com tarefa"), *tarefas.items()]

    def clean_conteudo(self):
        arquivo = self.cleaned_data["conteudo"]
        limite = settings.LIMITE_ARQUIVO_BYTES
        if arquivo.size > limite:
            raise forms.ValidationError(f"O arquivo excede o limite de {limite // (1024 * 1024)} MB.")
        nome = PurePosixPath(arquivo.name.replace("\\", "/")).name
        nome = "".join(caractere for caractere in nome if caractere.isprintable()).strip()
        extensao = PurePosixPath(nome).suffix.lstrip(".").lower()
        if extensao not in TIPOS_MIME:
            raise forms.ValidationError("Escolha uma imagem JPG, PNG, GIF ou WebP, um PDF ou um documento Word, Excel ou PowerPoint.")
        if not validar_conteudo(arquivo, extensao):
            raise forms.ValidationError("O conteúdo não corresponde à extensão do arquivo ou está incompleto.")
        sufixo = PurePosixPath(nome).suffix
        self.nome = nome[:-len(sufixo)][:240 - len(sufixo)].rstrip() + sufixo
        self.extensao = extensao
        self.categoria = Categoria.IMAGEM if extensao in IMAGENS else Categoria.PDF if extensao == "pdf" else Categoria.OFFICE
        return arquivo


class FiltroArquivos(forms.Form):
    nome = forms.CharField(label="Nome do arquivo", max_length=120, required=False,
                           widget=forms.TextInput(attrs={"type": "search", "placeholder": "Buscar pelo nome"}))
    categoria = forms.ChoiceField(label="Tipo", choices=[("", "Todos os tipos"), *Categoria.choices], required=False)
    tarefa = forms.ChoiceField(label="Tarefa", required=False)

    def __init__(self, *args, tarefas, **kwargs):
        super().__init__(*args, label_suffix="", **kwargs)
        self.fields["tarefa"].choices = [("", "Todas as tarefas"), (":quadro", "Somente arquivos do quadro"), *tarefas.items()]


def registrar_arquivo(quadro, ator, acao, arquivo):
    dados = {
        "nome": arquivo.nome, "arquivo_tipo": arquivo.get_categoria_display(),
        "arquivo_tamanho": arquivo.tamanho, "arquivo_tarefa": arquivo.tarefa_nome,
    }
    registrar(quadro.equipe, ator, acao, Objeto.ARQUIVO, arquivo.id, arquivo.nome, quadro=quadro,
              antes=dados if acao == Acao.EXCLUSAO else None, depois=dados if acao == Acao.CRIACAO else None,
              contexto={"tarefa_id": arquivo.tarefa_id})
    Quadro.objects.filter(pk=quadro.pk).update(arquivos_revisao=F("arquivos_revisao") + 1)
    avisar_quadro(quadro.pk)


def guardar_arquivo(quadro, autor, form):
    enviado = form.cleaned_data["conteudo"]
    arquivo = ArquivoQuadro(
        id=form.cleaned_data["operacao"], quadro=quadro, tarefa_id=form.cleaned_data["tarefa"],
        enviado_por=autor, autor_nome=autor.first_name, nome=form.nome, extensao=form.extensao,
        categoria=form.categoria, tamanho=enviado.size,
    )
    caminho = f"{quadro.id}/{uuid4().hex}.{arquivo.extensao}"
    destino = arquivo.conteudo.field.generate_filename(arquivo, caminho)
    persistido = False
    try:
        arquivo.conteudo.save(caminho, enviado, save=False)
        with transaction.atomic():
            equipe = equipe_do_usuario(autor, quadro.equipe_id, bloquear=True)
            quadro = get_object_or_404(equipe.quadros, id=quadro.id)
            tarefas = {tarefa["id"]: tarefa["nome"] for tarefa in quadro.documento["tarefas"]}
            if arquivo.tarefa_id and arquivo.tarefa_id not in tarefas:
                raise forms.ValidationError("A tarefa escolhida foi removida. Selecione outra tarefa ou envie ao quadro.")
            salvo, criado = ArquivoQuadro.objects.get_or_create(pk=arquivo.id, defaults={
                "quadro": quadro, "tarefa_id": arquivo.tarefa_id, "tarefa_nome": tarefas.get(arquivo.tarefa_id, ""),
                "enviado_por": autor, "autor_nome": arquivo.autor_nome, "nome": arquivo.nome,
                "extensao": arquivo.extensao, "categoria": arquivo.categoria, "tamanho": arquivo.tamanho,
                "conteudo": arquivo.conteudo.name,
            })
            if salvo.quadro_id != quadro.id or salvo.enviado_por_id != autor.id or salvo.tarefa_id != arquivo.tarefa_id:
                raise Http404
            if criado:
                registrar_arquivo(quadro, autor, Acao.CRIACAO, salvo)
        persistido = criado
        return salvo
    finally:
        if not persistido:
            remover_do_armazenamento(arquivo.conteudo.storage, arquivo.conteudo.name or destino)


def receber_arquivo(request, quadro, form):
    if getattr(request, "upload_excedeu_limite", False):
        limite_mb = settings.LIMITE_ARQUIVO_BYTES // (1024 * 1024)
        return None, f"O arquivo excede o limite de {limite_mb} MB.", 413
    if len(request.FILES.getlist("conteudo")) > 1:
        return None, "Envie um arquivo por vez.", 400
    if form.is_valid():
        try:
            return guardar_arquivo(quadro, request.user, form), "", 201
        except forms.ValidationError as erro:
            form.add_error("tarefa", erro)
        except OSError:
            log.exception("Falha ao armazenar um anexo do Órbita")
            return None, "O armazenamento está indisponível. Tente enviar o arquivo novamente.", 503
    return None, "", 400


def apresentar_arquivo(arquivo, pode_remover):
    argumentos = [arquivo.quadro_id, arquivo.id]
    baixar = reverse("baixar_arquivo", args=argumentos)
    return {
        "nome": arquivo.nome,
        "extensao": arquivo.extensao.upper(),
        "categoria": arquivo.categoria,
        "tamanho": filesizeformat(arquivo.tamanho),
        "autor": arquivo.autor_nome,
        "enviado_em": arquivo.enviado_em.isoformat(),
        "baixar": baixar,
        "visualizar": f"{baixar}?visualizar=1" if arquivo.categoria in (Categoria.IMAGEM, Categoria.PDF) else None,
        "remover": reverse("excluir_arquivo", args=argumentos) if pode_remover else None,
    }


@never_cache
@login_required
@require_GET
def arquivos_resumo(request, quadro_id):
    quadro = get_object_or_404(Quadro.objects.only("id", "arquivos_revisao"), id=quadro_id,
                               equipe__membros__pessoa=request.user)
    return JsonResponse(resumo_arquivos(quadro))


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def arquivos_tarefa(request, quadro_id, tarefa_id):
    quadro = get_object_or_404(Quadro.objects.select_related("equipe"), id=quadro_id,
                               equipe__membros__pessoa=request.user)
    tarefa = next((item for item in quadro.documento["tarefas"] if item["id"] == tarefa_id), None)
    if tarefa is None:
        return JsonResponse({"erro": "Esta tarefa foi removida ou não está disponível."}, status=404)

    if request.method == "GET" and request.GET.get("atividade") == "1":
        eventos = quadro.equipe.eventos.filter(quadro_id=quadro.id)
        editaveis = {"nome", "status", "prazo", "inicio", "fim"}
        if contexto_equipe(request, quadro.equipe)["planejador"]:
            editaveis.add("pessoa")
        colunas = {c["id"] for c in quadro.documento.get("layout", {}).get("colunas", [])}
        linhas = []
        for evento in eventos.filter(objeto=Objeto.TAREFA, alvo_id=tarefa_id).order_by("-ocorrido_em", "-id")[:100]:
            for campo, valores in evento.mudancas.items():
                antes = formatar_valor(campo, valores["antes"])
                depois = formatar_valor(campo, valores["depois"])
                linha = {"autor": evento.autor_nome, "pessoa": str(evento.autor_id), "data": evento.ocorrido_em.isoformat(),
                         "campo": CAMPOS.get(campo, campo), "antes": antes, "depois": depois}
                if evento.acao == Acao.ALTERACAO and campo in editaveis:
                    def valor_original(valor):
                        return (valor or {}).get("id", "") if campo == "pessoa" else valor or ""
                    linha["mudanca"] = {"campo": campo, "antes": valor_original(valores["antes"]),
                                       "depois": valor_original(valores["depois"])}
                id_coluna = evento.contexto.get("colunas", {}).get(campo)
                if evento.acao == Acao.ALTERACAO and id_coluna in colunas:
                    linha["mudanca"] = {"coluna": id_coluna, "antes": valores["antes"] or "",
                                       "depois": valores["depois"] or ""}
                linhas.append(linha)
        anexos = {str(arquivo.id): arquivo for arquivo in quadro.arquivos.filter(tarefa_id=tarefa_id)
                  .order_by("-enviado_em")[:100]}
        eventos_anexo = eventos.filter(objeto=Objeto.ARQUIVO)
        vinculados = eventos_anexo.filter(contexto__tarefa_id=tarefa_id)
        antigos = eventos_anexo.filter(alvo_id__in=anexos)
        for evento in (vinculados | antigos).order_by("-ocorrido_em", "-id")[:100]:
            anexos.pop(evento.alvo_id, None)
            linhas.append({"autor": evento.autor_nome, "pessoa": str(evento.autor_id), "data": evento.ocorrido_em.isoformat(),
                           "campo": "Arquivos", "depois": f"{evento.get_acao_display()} · {evento.alvo_nome}"})
        for arquivo in anexos.values():
            linhas.append({"autor": arquivo.autor_nome, "pessoa": str(arquivo.enviado_por_id or ""),
                           "data": arquivo.enviado_em.isoformat(), "campo": "Arquivos",
                           "depois": f"Adicionado · {arquivo.nome}"})
        return JsonResponse({"atividade": sorted(linhas, key=lambda linha: linha["data"], reverse=True)})

    if request.method == "POST":
        dados = request.POST.copy()
        dados["tarefa"] = tarefa_id
        form = EnviarArquivoForm(dados, request.FILES, tarefas={tarefa_id: tarefa["nome"]})
        arquivo, mensagem, status = receber_arquivo(request, quadro, form)
        if arquivo is None:
            return JsonResponse({"erro": mensagem or next(iter(form.errors.values()))[0]}, status=status)
        return JsonResponse({"nome": arquivo.nome}, status=201)

    planejador = contexto_equipe(request, quadro.equipe)["planejador"]
    pagina = Paginator(quadro.arquivos.filter(tarefa_id=tarefa_id).order_by("-enviado_em", "-id"), 20).get_page(
        request.GET.get("pagina")
    )
    return JsonResponse({
        "arquivos": [
            apresentar_arquivo(arquivo, planejador or arquivo.enviado_por_id == request.user.id)
            for arquivo in pagina
        ],
        "pagina": pagina.number,
        "paginas": pagina.paginator.num_pages,
        "total": pagina.paginator.count,
    })


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def arquivos_quadro(request, quadro_id):
    quadro = get_object_or_404(Quadro.objects.select_related("equipe"), id=quadro_id, equipe__membros__pessoa=request.user)
    tarefas = {tarefa["id"]: tarefa["nome"] for tarefa in quadro.documento["tarefas"]}
    enviando = request.method == "POST"
    filtros = FiltroArquivos(request.GET, tarefas=tarefas, auto_id="filtro_%s")
    filtros_validos = filtros.is_valid()
    tarefa_selecionada = filtros.cleaned_data.get("tarefa") if filtros_validos else ""
    form = EnviarArquivoForm(request.POST if enviando else None, request.FILES if enviando else None, tarefas=tarefas,
                             initial={"operacao": uuid4(), "tarefa": tarefa_selecionada if tarefa_selecionada in tarefas else ""})
    erro_envio = ""
    status = 200
    if enviando:
        arquivo, erro_envio, codigo = receber_arquivo(request, quadro, form)
        if arquivo:
            return redirect(reverse("arquivos_quadro", args=[quadro.id], query={"enviado": arquivo.id}))
        if erro_envio:
            status = codigo

    arquivos = quadro.arquivos.order_by("-enviado_em", "-id")
    ativos = {chave: valor for chave, valor in filtros.cleaned_data.items() if valor} if filtros_validos else {}
    if nome := ativos.get("nome"):
        arquivos = arquivos.filter(nome__icontains=nome)
    if categoria := ativos.get("categoria"):
        arquivos = arquivos.filter(categoria=categoria)
    if tarefa_selecionada:
        arquivos = arquivos.filter(tarefa_id="" if tarefa_selecionada == ":quadro" else tarefa_selecionada)
    pagina = Paginator(arquivos, 20).get_page(request.GET.get("pagina"))
    contexto = contexto_equipe(request, quadro.equipe)
    for arquivo in pagina:
        arquivo.tarefa_exibida = tarefas.get(arquivo.tarefa_id, arquivo.tarefa_nome)
        arquivo.tarefa_removida = bool(arquivo.tarefa_id and arquivo.tarefa_id not in tarefas)
        arquivo.pode_remover = contexto["planejador"] or arquivo.enviado_por_id == request.user.id
    try:
        confirmado = UUID(request.GET.get("enviado", ""))
    except ValueError:
        confirmado = None
    confirmado = quadro.arquivos.filter(id=confirmado, enviado_por=request.user).first() if confirmado else None
    return render(request, "orbita/arquivos.html", contexto | {
        "quadro": quadro, "filtros": filtros, "filtros_ativos": urlencode(ativos), "form": form,
        "erro_envio": erro_envio, "pagina": pagina, "confirmado": confirmado,
        "limite_mb": settings.LIMITE_ARQUIVO_BYTES // (1024 * 1024),
    }, status=status)


@never_cache
@login_required
@require_safe
def baixar_arquivo(request, quadro_id, arquivo_id):
    arquivo = get_object_or_404(ArquivoQuadro, id=arquivo_id, quadro_id=quadro_id,
                                quadro__estado=Quadro.Estado.ATIVO, quadro__modelo_quadro=False,
                                quadro__equipe__estado=Equipe.Estado.ATIVA, quadro__equipe__membros__pessoa=request.user)
    try:
        conteudo = arquivo.conteudo.open("rb")
    except FileNotFoundError as erro:
        raise Http404 from erro
    except OSError:
        log.exception("Falha ao ler um anexo do Órbita")
        return HttpResponse("O armazenamento está indisponível. Tente novamente.", status=503)
    inline = request.GET.get("visualizar") == "1" and arquivo.categoria in (Categoria.IMAGEM, Categoria.PDF)
    resposta = FileResponse(conteudo, as_attachment=not inline, filename=arquivo.nome,
                            content_type=TIPOS_MIME.get(arquivo.extensao, "application/octet-stream"),
                            headers={"Cross-Origin-Resource-Policy": "same-origin"})
    if isinstance(request, ASGIRequest):
        resposta.streaming_content = blocos_do_arquivo(conteudo)
    return resposta


async def blocos_do_arquivo(conteudo):
    while bloco := await asyncio.to_thread(conteudo.read, 64 * 1024):
        yield bloco


@never_cache
@login_required
@require_POST
def excluir_arquivo(request, quadro_id, arquivo_id):
    quadro = get_object_or_404(Quadro.objects.only("equipe_id"), id=quadro_id, equipe__membros__pessoa=request.user)
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, quadro.equipe_id, bloquear=True)
        quadro = get_object_or_404(equipe.quadros, id=quadro_id)
        arquivo = get_object_or_404(quadro.arquivos, id=arquivo_id)
        if arquivo.enviado_por_id != request.user.id and not contexto_equipe(request, equipe)["planejador"]:
            raise Http404
        registrar_arquivo(quadro, request.user, Acao.EXCLUSAO, arquivo)
        arquivo.delete()
    if request.headers.get("Accept") == "application/json":
        return HttpResponse(status=204)
    return redirect("arquivos_quadro", quadro.id)
