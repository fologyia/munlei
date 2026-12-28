"""Busca do topo: quadros e tarefas de todas as equipes de quem pesquisa.

Procura no nome da tarefa e nas colunas de texto, número, lista, link e documento, sem
diferenciar maiúsculas nem acentos. Todas as palavras precisam aparecer, em qualquer ordem;
o título do quadro ajuda a chegar numa tarefa ("galpão cálculo"), mas sozinho traz o quadro.
"""
import re
import unicodedata
from uuid import UUID

from django.http import JsonResponse
from django.urls import reverse
from django.utils.http import urlencode
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET

from .models import Equipe, Membro, Quadro
from .status import etiqueta, encerrada, rotulos
from .views import api_login

MAX_TERMO, MAX_QUADROS, MAX_TAREFAS, MAX_NESTE_QUADRO, MAX_TRECHO = 80, 6, 20, 10, 60
TIPOS_PROCURADOS = {"texto", "numero", "lista", "link", "doc", "tags", "longo"}


def simplificar(texto):
    """Minúsculas e sem acento, com os pontos e traços dos códigos no lugar."""
    texto = texto.casefold()
    if texto.isascii():
        return texto
    return "".join(c for c in unicodedata.normalize("NFKD", texto) if not unicodedata.combining(c))


def colunas_procuradas(documento):
    return {c["id"]: c for c in (documento.get("layout") or {}).get("colunas", ()) if c["tipo"] in TIPOS_PROCURADOS}


def relevancia(nome, termo, palavras):
    """Quanto menor, melhor; None quando alguma palavra não está no nome."""
    if not all(palavra in nome for palavra in palavras):
        return None
    if nome == termo:
        return 0
    if nome.startswith(termo):
        return 1
    return 2 if all(re.search(rf"\b{re.escape(palavra)}", nome) for palavra in palavras) else 3


def recortar(valor, palavra):
    """O pedaço do texto em volta da palavra encontrada, para caber numa linha."""
    valor = " ".join(valor.split())
    if len(valor) <= MAX_TRECHO:
        return valor
    inicio = max(simplificar(valor).find(palavra) - MAX_TRECHO // 3, 0)
    corte = valor[inicio:inicio + MAX_TRECHO].strip()
    return f"{'…' if inicio else ''}{corte}{'…' if inicio + MAX_TRECHO < len(valor) else ''}"


def procurar(tarefa, colunas, titulo, termo, palavras):
    """(relevância, coluna em que achou ou None), ou None quando a tarefa não serve."""
    nome = simplificar(tarefa["nome"])
    nota = relevancia(nome, termo, palavras)
    if nota is not None:
        return nota, None
    valores = {}
    for chave, valor in tarefa.get("campos", {}).items():
        if chave in colunas:
            # números guardam ponto decimal, mas quem procura digita vírgula
            limpo = simplificar(valor)
            valores[chave] = f"{limpo} {limpo.replace('.', ',')}" if colunas[chave]["tipo"] == "numero" else limpo
    achada = None
    for palavra in palavras:
        if palavra in nome:
            achada = achada or ("", palavra)
            continue
        chave = next((k for k, v in valores.items() if palavra in v), None)
        if chave is not None:
            if not achada or not achada[0]:
                achada = (chave, palavra)
        elif palavra not in titulo:
            return None
    if not achada:
        return None  # só o título do quadro serviu: ele já aparece entre os quadros
    chave, palavra = achada
    if not chave:
        return 4, None
    return 5, {"coluna": colunas[chave]["nome"], "valor": recortar(tarefa["campos"][chave], palavra)}


@never_cache
@require_GET
def api_busca(request):
    if not request.user.is_authenticated:
        return api_login()
    termo = " ".join(simplificar(request.GET.get("q", "")[:MAX_TERMO]).split())
    palavras = termo.split()
    varias = Membro.objects.filter(pessoa=request.user, equipe__estado=Equipe.Estado.ATIVA).count() > 1
    quadros = Quadro.objects.filter(equipe__membros__pessoa=request.user).order_by("-modificado_em", "id")

    def linha(quadro_id, titulo, equipe):
        return {"id": str(quadro_id), "titulo": titulo, "equipe": equipe if varias else "", "url": reverse("quadro", args=[quadro_id])}

    if not palavras:
        recentes = quadros.values_list("id", "documento__titulo", "equipe__nome")[:MAX_QUADROS]
        return JsonResponse({"quadros": [linha(*quadro) for quadro in recentes], "tarefas": [], "total": 0})
    try:
        atual = UUID(request.GET.get("quadro", ""))
    except ValueError:
        atual = None

    achados, neste, noutros = [], [], []
    for quadro_id, documento, equipe in quadros.values_list("id", "documento", "equipe__nome").iterator(chunk_size=16):
        base = linha(quadro_id, documento["titulo"], equipe)
        titulo, colunas = simplificar(documento["titulo"]), colunas_procuradas(documento)
        if (nota := relevancia(titulo, termo, palavras)) is not None:
            achados.append((nota, titulo, base))
        destino = neste if quadro_id == atual else noutros
        for tarefa in documento["tarefas"]:
            if (achado := procurar(tarefa, colunas, titulo, termo, palavras)) is None:
                continue
            nota, trecho = achado
            destino.append(((nota, encerrada(tarefa), simplificar(tarefa["nome"])), tarefa, base, documento, trecho))
    for lista in (achados, neste, noutros):
        lista.sort(key=lambda item: item[:2] if lista is achados else item[0])
    escolhidas = neste[:MAX_NESTE_QUADRO]
    escolhidas += noutros[:MAX_TAREFAS - len(escolhidas)]
    return JsonResponse({
        "quadros": [base for _, _, base in achados[:MAX_QUADROS]],
        "tarefas": [{
            "id": tarefa["id"], "nome": tarefa["nome"], "quadro": base["id"], "titulo": base["titulo"], "equipe": base["equipe"],
            "status": tarefa["status"], "status_nome": rotulos(documento)[etiqueta(tarefa)], "trecho": trecho,
            "url": f"{base['url']}?{urlencode({'tarefa': tarefa['id'], 'aba': 'campos'})}",
        } for _, tarefa, base, documento, trecho in escolhidas],
        "total": len(neste) + len(noutros),
    })
