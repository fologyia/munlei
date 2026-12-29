"""Atividade da equipe e Histórico de alterações, lidos de EventoAuditoria.

A tela mostra uma linha por gravação: os eventos que a mesma pessoa gravou no mesmo instante formam um lote, e o lote grande
(importar uma planilha, mudar várias tarefas de uma vez) vem resumido. A Atividade é de todos da equipe e só traz o trabalho;
o Histórico é de quem administra e inclui pessoas, convites, configurações e e-mails.
"""
import re
from collections import Counter
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from uuid import UUID

from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db.models import Count, Exists, F, Max, OuterRef, Q, Window
from django.db.models.functions import RowNumber
from django.http import JsonResponse
from django.shortcuts import render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET

from .acesso import eventos_visiveis
from .auditoria import CAMPOS, Acao, Objeto, formatar_valor
from .busca import simplificar
from .metricas import inicio_do_dia
from .models import Projeto
from .status import ORDEM_ETIQUETAS, rotulos
from .views import api_login, contexto_equipe, equipe_do_usuario, pessoa_para_quadro

# lotes por página, itens de cada lote que já vêm com ela, itens a cada "ver mais" e a partir de quantos o lote é resumido
LOTES, POR_LOTE, RESTO, RESUMIR = 30, 20, 100, 4
MAX_BUSCA, MAX_ESCOLHAS, MAX_PALAVRAS = 120, 60, 8

ARQUIVADA = "arquivada"
RESTAURADA = "restaurada"  # uma criação que devolveu o que tinha sido excluído
TRABALHO = (Objeto.TAREFA, Objeto.GRUPO, Objeto.QUADRO, Objeto.ARQUIVO, Objeto.MOLDE)
# como a tela chama cada registro: no filtro, um, vários e a terminação ("tarefa criada", "grupos criados")
REGISTROS = {
    Objeto.TAREFA: ("Tarefas", "tarefa", "tarefas", "a"),
    Objeto.GRUPO: ("Grupos", "grupo", "grupos", "o"),
    Objeto.QUADRO: ("Quadros", "quadro", "quadros", "o"),
    Objeto.ARQUIVO: ("Arquivos", "arquivo", "arquivos", "o"),
    Objeto.MOLDE: ("Moldes", "molde", "moldes", "o"),
    Objeto.PROJETO: ("Projetos", "projeto", "projetos", "o"),
    Objeto.APONTAMENTO: ("Horas apontadas", "apontamento de horas", "apontamentos de horas", "o"),
    Objeto.AUSENCIA: ("Feriados e folgas", "feriado ou folga", "feriados e folgas", "o"),
    Objeto.MEMBRO: ("Pessoas", "pessoa", "pessoas", "a"),
    Objeto.CONVITE: ("Convites", "convite", "convites", "o"),
    Objeto.EQUIPE: ("Equipe", "equipe", "equipes", "a"),
    Objeto.CONFIG: ("Configurações", "configuração", "configurações", "a"),
}
FEITO = {
    Acao.CRIACAO: "criad", Acao.IMPORTACAO: "importad", Acao.ALTERACAO: "alterad", Acao.EXCLUSAO: "excluíd",
    Acao.ACEITACAO: "aceit", Acao.REVOGACAO: "cancelad", RESTAURADA: "restaurad", ARQUIVADA: "arquivad",
}
# o filtro "O que mudou": as ações e, dentro das alterações, os campos
ACOES = {
    Acao.CRIACAO: "Criação", Acao.IMPORTACAO: "Importação", Acao.EXCLUSAO: "Exclusão", RESTAURADA: "Restauração", ARQUIVADA: "Arquivamento",
    Acao.ALTERACAO: "Qualquer alteração",
}
ACOES_CONVITE = {Acao.ACEITACAO: "Convite aceito", Acao.REVOGACAO: "Convite cancelado"}
CAMPOS_FILTRO = {
    "status": ("Status", ("status",)),
    "pessoas": ("Responsáveis", ("pessoa", "pessoas")),
    "datas": ("Datas", ("inicio", "fim", "prazo", "recorrencia")),
    "avanco": ("Avanço", ("avanco", "avanco_ligado")),
    "esforco": ("Horas e duração", ("hh", "dias")),
    "nome": ("Nome", ("nome", "titulo")),
    "grupo": ("Grupo", ("grupo",)),
    "vinculos": ("Vínculos", ("predecessoras", "tipos_vinculo")),
    "conversa": ("Conversa", ("atualizacoes", "conversa_editada")),
    "estrutura": ("Colunas e visualizações", ("colunas", "abas", "visoes")),
}

# ---------------------------------------------------------------- valores
# na ordem em que aparecem; os outros campos vêm depois, como em CAMPOS
PRIMEIROS = ("titulo", "nome", "status", "pessoa", "pessoas", "inicio", "fim", "prazo", "avanco", "dias", "hh", "cargo", "grupo", "pai")
ORDEM = {campo: i for i, campo in enumerate((*PRIMEIROS, *(c for c in CAMPOS if c not in PRIMEIROS)))}
NOMES = CAMPOS | {
    "inicio": "Início", "fim": "Término", "dias": "Duração", "avanco": "Avanço", "marco": "Marco", "atualizacoes": "Conversa",
    "predecessoras": "Depende de", "tipos_vinculo": "Tipo de vínculo", "colunas": "Colunas", "arquivo_tamanho": "Tamanho",
    "horas_semanais": "Horas por semana", "antecedencia_prazo": "Antecedência",
}
RUIDO = {"posicao", "ordem_planejada"}  # acompanham outra mudança e não dizem nada sozinhos
DATAS = {"inicio", "fim", "prazo", "conclusao", "proxima", "inicio_planejado", "data_apontamento"}
LISTAS = {"pessoas": ", ", "inscritos": ", ", "referencias": ", ", "tipos_vinculo": "; ", "colunas": " → ", "abas": " → ", "visoes": " → "}  # guardadas em um texto só
UNIDADES = {"avanco": "%", "hh": " h", "horas": " h", "horas_semanais": " h"}
PRIORIDADES = {"Urgente": "#333333", "Alta": "#482098", "Média": "#565bce", "Baixa": "#377bc9"}  # as cores do quadro
CORES_PROJETO = {"baixa": "#377bc9", "media": "#565bce", "alta": "#482098", "critica": "#333333"}


def quantos(n, um, varios):
    return f"{n} {um if n == 1 else varios}"


def numero(valor):
    try:
        return format(Decimal(str(valor)).normalize(), "f").replace(".", ",")
    except InvalidOperation:
        return str(valor)


def datas(inicio, fim=None):
    """Para a tela escrever no formato dela; o que não é data continua texto."""
    try:
        for valor in filter(None, (inicio, fim)):
            date.fromisoformat(valor)
    except (TypeError, ValueError):
        return " – ".join(str(v) for v in (inicio, fim) if v)
    return {"de": inicio, "ate": fim} if inicio and fim else {"de": inicio or fim} if inicio or fim else None


def pessoa_json(identificador, nome):
    try:
        pessoa = pessoa_para_quadro(UUID(str(identificador)), "Ex-membro" if nome == identificador else nome, False)
    except ValueError:
        return nome
    return {campo: pessoa[campo] for campo in ("nome", "iniciais", "avatar")}


def valor_json(campo, valor, quadro):
    """O valor de um campo: texto, etiqueta {nome, cor}, pessoa {nome, iniciais, avatar} ou datas {de, ate}; None é vazio."""
    if valor is None or valor == "" or valor == []:
        return "Não" if campo == "marco" else None
    if isinstance(valor, bool):
        return ("Ligado" if valor else "Desligado") if campo.startswith("avisar_") else "Sim" if valor else "Não"
    if campo == "status":
        return {"nome": quadro["status"].get(valor, valor), "cor": f"var(--st-{valor})"}
    if campo == "pessoa":
        return pessoa_json(valor["id"], valor["nome"])
    if campo in DATAS:
        return datas(valor)
    if campo == "dias":
        return quantos(valor, "dia útil", "dias úteis")
    if campo == "antecedencia_prazo":
        return quantos(valor, "dia", "dias")
    if campo in UNIDADES:
        return numero(valor) + UNIDADES[campo]
    if campo == "arquivo_tamanho":
        return f"{numero(round(valor / 1024 / 1024, 1))} MB" if valor >= 1024 * 1024 else f"{max(1, round(valor / 1024))} KB"
    if campo == "prioridade" and valor in CORES_PROJETO:
        return {"nome": Projeto.Prioridade(valor).label, "cor": CORES_PROJETO[valor]}
    if campo == "estado" and valor in Projeto.Estado.values:
        return Projeto.Estado(valor).label
    if campo == "cor":
        return valor.capitalize()
    return numero(valor) if isinstance(valor, (int, float)) else str(formatar_valor(campo, valor))


def valor_da_coluna(coluna, valor, contexto):
    """Coluna criada pela equipe: vale o tipo que ela tem hoje no quadro."""
    tipo = coluna["tipo"] if coluna else "texto"
    if tipo == "check":
        return "Sim" if valor else "Não"
    if not valor:
        return None
    if tipo in ("status", "prioridade"):
        ids = [*(ORDEM_ETIQUETAS if tipo == "status" else PRIORIDADES), *coluna.get("extras", [])]
        if valor not in ids:
            return valor
        nomes = (rotulos({"layout": {"colunas": [coluna | {"id": "status"}]}}) if tipo == "status"
                 else dict(zip(ids, coluna.get("opcoes") or ())))
        cor = dict(zip(ids, coluna.get("cores", []))).get(valor)
        if not cor:
            cor = f"var(--st-{valor})" if tipo == "status" else PRIORIDADES.get(valor, "#66707f")
        return {"nome": nomes.get(valor, valor), "cor": cor}
    if tipo == "pessoa":
        return pessoa_json(valor, contexto["pessoas"].get(valor, "Ex-membro"))
    if tipo == "quadro":
        return contexto["titulos"].get(valor, "Quadro excluído")
    if tipo == "numero":
        texto, unidade = numero(valor), coluna.get("unidade")
        return f"{unidade} {texto}" if unidade and coluna.get("lado") == "antes" else f"{texto} {unidade}" if unidade else texto
    if tipo == "avaliacao" and valor in ("1", "2", "3", "4", "5"):
        return f"{valor} de 5"
    if tipo == "cronometro":
        segundos, _, contando = valor.partition("|")
        if segundos.isdecimal():
            horas, resto = divmod(int(segundos), 3600)
            return f"{horas:02}:{resto // 60:02}:{resto % 60:02}" + (" (contando)" if contando else "")
    if tipo == "votacao":
        return ", ".join(contexto["pessoas"].get(pessoa, "Ex-membro") for pessoa in valor.split(","))
    if tipo == "itens":
        return quantos(len(valor.split(",")), "tarefa conectada", "tarefas conectadas")
    if tipo in ("prazo", "crono"):
        return datas(*valor.split("/")[:2])
    return valor


def mudou_de_lugar(antes, depois):
    """O nome do único item que trocou de posição; None quando foram vários."""
    nomes = {item["id"]: item["nome"] for item in depois}
    velhos = [item["id"] for item in antes if item["id"] in nomes]
    ficaram = set(velhos)
    novos = [chave for chave in nomes if chave in ficaram]
    inicio, fim = 0, len(novos)
    while inicio < fim and velhos[inicio] == novos[inicio]:
        inicio += 1
    while inicio < fim and velhos[fim - 1] == novos[fim - 1]:
        fim -= 1
    velhos, novos = velhos[inicio:fim], novos[inicio:fim]
    if velhos and velhos[1:] + velhos[:1] == novos:
        return nomes[velhos[0]]
    return nomes[velhos[-1]] if velhos and velhos[-1:] + velhos[:-1] == novos else None


def diferenca(antes, depois):
    """O que entrou e o que saiu da lista, sem o que ficou."""
    velhos, novos = dict.fromkeys(antes), dict.fromkeys(depois)
    return {"mais": [item for item in novos if item not in velhos], "menos": [item for item in velhos if item not in novos]}


def itens_json(campo, antes, depois):
    """Um campo que guarda vários itens: o que entrou, o que saiu e, em colunas e visualizações, o que foi ajustado."""
    if campo in ("colunas", "abas", "visoes"):  # "Nome · ajustes → Nome · ajustes"
        antes, depois = ({parte.partition(" · ")[0]: parte for parte in (texto or "").split(" → ") if parte} for texto in (antes, depois))
        linha = diferenca(antes, depois)
        ajustados = [nome for nome in depois if nome in antes and antes[nome] != depois[nome]]
        if ajustados:
            linha["texto"] = "Ajuste em " + ", ".join(ajustados)
    elif campo == "passos":
        linha = diferenca(*([formatar_valor(campo, [passo]) for passo in lista or ()] for lista in (antes, depois)))
    elif campo in LISTAS:
        linha = diferenca(*([parte for parte in (texto or "").split(LISTAS[campo]) if parte] for texto in (antes, depois)))
    else:
        linha = diferenca(*([item["nome"] for item in lista or ()] for lista in (antes, depois)))
    return linha if any(linha.values()) else {"texto": "Nova ordem"}


def todos_os_responsaveis(principal, outros):
    return [nome for nome in ((principal or {}).get("nome"), *(outros or "").split(", ")) if nome]


def mudancas_json(evento, contexto):
    """As linhas do que mudou, cada uma com "antes" e "depois", "mais" e "menos" (listas) ou "texto". Em criações e exclusões
    só há um lado, em "valor"."""
    quadro = contexto["quadros"].get(evento.quadro_id) or {"status": rotulos({}), "colunas": {}}
    mudancas, linhas = dict(evento.mudancas), []
    lado = {Acao.CRIACAO: "depois", Acao.IMPORTACAO: "depois", Acao.EXCLUSAO: "antes"}.get(evento.acao)

    def juntar(campo, nome, antes, depois):
        if lado is None:
            linhas.append({"campo": campo, "nome": nome, "antes": antes, "depois": depois})
        elif (valor := depois if lado == "depois" else antes) is not None:
            linhas.append({"campo": campo, "nome": nome, "valor": valor})

    def juntar_itens(campo, nome, itens):
        if lado is None:
            linhas.append({"campo": campo, "nome": nome} | itens)
        elif valor := ", ".join(itens.get("mais") or itens.get("menos") or ()):
            linhas.append({"campo": campo, "nome": nome, "valor": valor})

    if lado:  # o nome já é o título da linha, e toda tarefa nasce sem começar
        for campo in ("nome", "titulo"):
            mudancas.pop(campo, None)
        if mudancas.get("status", {}).get(lado) == "nao":
            del mudancas["status"]
    if len(mudancas) > 1:
        mudancas = {campo: valores for campo, valores in mudancas.items() if campo not in RUIDO} or mudancas

    for campo in sorted(mudancas, key=lambda c: (ORDEM.get(c, len(ORDEM)), c)):
        antes, depois = mudancas[campo]["antes"], mudancas[campo]["depois"]
        nome = NOMES.get(campo, campo)
        if campo == "fim" and "inicio" in mudancas:
            continue  # já saiu junto com o início
        if campo == "inicio" and "fim" in mudancas:
            fim = mudancas["fim"]
            juntar("datas", "Período" if evento.objeto == Objeto.AUSENCIA else "Cronograma", datas(antes, fim["antes"]), datas(depois, fim["depois"]))
        elif campo == "pessoas" and "pessoa" in mudancas:
            continue
        elif campo == "pessoa" and "pessoas" in mudancas:
            outros = mudancas["pessoas"]
            itens = diferenca(todos_os_responsaveis(antes, outros["antes"]), todos_os_responsaveis(depois, outros["depois"]))
            if itens["mais"] or itens["menos"]:
                juntar_itens(campo, "Responsáveis", itens)
            else:  # as mesmas pessoas, com outra como principal
                juntar(campo, "Responsável principal", *(valor_json(campo, v, quadro) for v in (antes, depois)))
        elif campo in ("ordem_tarefas", "ordem_grupos"):
            movido = mudou_de_lugar(antes or [], depois or [])
            linhas.append({"campo": campo, "nome": nome, "texto": f"{movido} mudou de lugar" if movido else "Vários itens mudaram de lugar"})
        elif campo in LISTAS or campo in ("predecessoras", "passos"):
            juntar_itens(campo, nome, itens_json(campo, antes, depois))
        elif campo == "atualizacoes":
            novas = (depois or 0) - (antes or 0)
            linhas.append({"campo": campo, "nome": nome, "texto": quantos(novas, "nova atualização", "novas atualizações") if novas > 0
                           else quantos(-novas, "atualização", "atualizações") + " a menos"})
        elif campo.startswith("Coluna · "):
            chave = evento.contexto.get("colunas", {}).get(campo)
            coluna = quadro["colunas"].get(chave)
            titulo = campo.removeprefix("Coluna · ")
            juntar("coluna", titulo.removesuffix(f" ({chave})"), *(valor_da_coluna(coluna, v, contexto) for v in (antes, depois)))
        else:
            juntar(campo, nome, valor_json(campo, antes, quadro), valor_json(campo, depois, quadro))
    if transferida := evento.contexto.get("transferida"):
        linhas.append({"campo": "quadro", "nome": "Quadro", "texto": transferida})
    if reprogramacao := evento.contexto.get("reprogramacao"):
        linhas.append({"campo": "datas", "nome": "Término", "texto": reprogramacao})
    return linhas


# ---------------------------------------------------------------- eventos e lotes
def acao_de(evento):
    if evento.contexto.get("arquivada"):
        return ARQUIVADA
    return RESTAURADA if evento.contexto.get("restaurada") else evento.acao


ETIQUETAS = {
    (Objeto.MEMBRO, Acao.CRIACAO): "Na equipe", (Objeto.MEMBRO, Acao.EXCLUSAO): "Saiu da equipe", (Objeto.CONVITE, Acao.CRIACAO): "Enviado",
    (Objeto.ARQUIVO, Acao.CRIACAO): "Enviado", (Objeto.APONTAMENTO, Acao.CRIACAO): "Lançado",
}


def endereco(evento, contexto):
    """Onde ver o item (`url`) e o quadro dele (`url_quadro`), quando ainda existem."""
    if evento.objeto == Objeto.PROJETO:
        return {"url": reverse("projeto", args=[evento.alvo_id])}
    if evento.quadro_id not in contexto["quadros"]:
        return {}
    quadro = reverse("quadro", args=[evento.quadro_id])
    tarefa = evento.alvo_id if evento.objeto == Objeto.TAREFA else evento.contexto.get("tarefa_id")
    if evento.acao == Acao.EXCLUSAO and evento.objeto in (Objeto.TAREFA, Objeto.GRUPO):
        return {"url_quadro": quadro}
    if tarefa:
        return {"url": reverse("quadro", args=[evento.quadro_id], query={"tarefa": tarefa, "aba": "campos"}), "tarefa": tarefa, "url_quadro": quadro}
    return {"url": quadro, "url_quadro": quadro}


def evento_json(evento, contexto):
    acao, (_, um, _, terminacao) = acao_de(evento), REGISTROS[evento.objeto]
    responsavel = evento.contexto.get("responsavel") or evento.contexto.get("responsavel_anterior")
    return {
        "id": evento.id, "nome": evento.alvo_nome, "tipo": um.capitalize(), "acao": acao,
        "etiqueta": "" if acao == Acao.ALTERACAO else ETIQUETAS.get((evento.objeto, acao)) or f"{FEITO[acao]}{terminacao}".capitalize(),
        "quadro": str(evento.quadro_id or ""), "quadro_nome": evento.quadro_nome if evento.objeto != Objeto.QUADRO else "",
        "responsavel": responsavel["nome"] if responsavel and "pessoa" not in evento.mudancas else "",
        "automacoes": evento.contexto.get("automacoes", []), "ia": evento.contexto.get("ia") is True, "mudancas": mudancas_json(evento, contexto),
    } | endereco(evento, contexto)


def enumerar(partes):
    return " e ".join([", ".join(partes[:-1]), partes[-1]] if len(partes) > 1 else partes)


def resumir(contagem):
    """{(ação, registro): quantos} em uma frase: "1 grupo e 20 tarefas criados · 2 tarefas alteradas"."""
    frases = []
    for acao, feito in FEITO.items():
        itens = [(n, *REGISTROS[objeto][1:]) for objeto in REGISTROS if (n := contagem.get((acao, objeto), 0))]
        if itens:
            terminacao = "a" if all(item[3] == "a" for item in itens) else "o"
            plural = "s" if sum(item[0] for item in itens) > 1 else ""
            frases.append(f"{enumerar([f'{n} {um if n == 1 else varios}' for n, um, varios, _ in itens])} {feito}{terminacao}{plural}")
    return " · ".join(frases)


def em_comum(eventos):
    """O que mudou igual em todas as linhas do lote ("Status → Feito"), sem o antes, que varia."""
    iguais = [[{chave: valor for chave, valor in linha.items() if chave != "antes"} for linha in evento["mudancas"]] for evento in eventos]
    return iguais[0] if all(evento["acao"] == Acao.ALTERACAO for evento in eventos) and all(linhas == iguais[0] for linhas in iguais) else []


def contexto_dos_eventos(equipe, eventos):
    """Os quadros que aparecem na página, com as etiquetas e colunas de hoje, e os nomes que as colunas próprias citam."""
    quadros = {
        chave: {"status": rotulos({"layout": {"colunas": colunas or []}}), "colunas": {coluna["id"]: coluna for coluna in colunas or []}}
        for chave, colunas in equipe.quadros.filter(id__in={evento.quadro_id for evento in eventos if evento.quadro_id})
        .values_list("id", "documento__layout__colunas")
    }
    tipos = {coluna["tipo"] for quadro in quadros.values() for coluna in quadro["colunas"].values()}
    return {
        "quadros": quadros,
        "pessoas": {pessoa: nome for pessoa, (nome, _) in pessoas_da_atividade(equipe).items()} if tipos & {"pessoa", "votacao"} else {},
        "titulos": {str(chave): str(titulo) for chave, titulo in equipe.quadros.values_list("id", "documento__titulo")} if "quadro" in tipos else {},
    }


def lotes_json(equipe, eventos, completo):
    """A primeira página de `eventos`: (lotes, se há mais). Cada lote traz até POR_LOTE itens, na ordem em que foram gravados."""
    chaves = list(eventos.order_by().values("ocorrido_em", "autor_id").annotate(n=Count("id"), topo=Max("id"))
                  .order_by("-ocorrido_em", "autor_id")[:LOTES + 1])
    mais, chaves = len(chaves) > LOTES, chaves[:LOTES]
    if not chaves:
        return [], False
    periodo = eventos.filter(ocorrido_em__range=(chaves[-1]["ocorrido_em"], chaves[0]["ocorrido_em"]))
    por_lote = {}
    for evento in periodo.annotate(
        ordem=Window(RowNumber(), partition_by=[F("ocorrido_em"), F("autor_id")], order_by="id"),
    ).filter(ordem__lte=POR_LOTE).order_by("id"):
        por_lote.setdefault((evento.ocorrido_em, evento.autor_id), []).append(evento)
    contagens = {}
    if any(chave["n"] > POR_LOTE for chave in chaves):  # os que não vieram inteiros
        for quando, autor, objeto, acao, n, voltaram, arquivadas in periodo.order_by().values_list("ocorrido_em", "autor_id", "objeto", "acao").annotate(
            n=Count("id"), voltaram=Count("id", filter=Q(contexto__restaurada=True)),
            arquivadas=Count("id", filter=Q(contexto__arquivada=True)),
        ):
            totais = contagens.setdefault((quando, autor), {})
            totais[acao, objeto] = n - voltaram - arquivadas
            if voltaram:
                totais[RESTAURADA, objeto] = voltaram
            if arquivadas:
                totais[ARQUIVADA, objeto] = arquivadas

    contexto, lotes = contexto_dos_eventos(equipe, [evento for lista in por_lote.values() for evento in lista]), []
    for chave in chaves:
        quando, n = timezone.localtime(chave["ocorrido_em"]), chave["n"]
        lista = por_lote[chave["ocorrido_em"], chave["autor_id"]]
        autor = pessoa_json(chave["autor_id"], lista[0].autor_nome) | ({"email": lista[0].autor_email} if completo else {})
        itens = [evento_json(evento, contexto) for evento in lista]
        lote = {"id": chave["topo"], "em": quando.isoformat(), "dia": quando.date().isoformat(), "hora": f"{quando:%H:%M}", "autor": autor,
                "n": n, "eventos": itens}
        if n >= RESUMIR:
            inteiro = n <= POR_LOTE
            contagem = Counter((acao_de(evento), evento.objeto) for evento in lista) if inteiro else contagens[chave["ocorrido_em"], chave["autor_id"]]
            lote |= {"resumo": resumir(contagem), "quadro_nome": lista[0].quadro_nome, "comum": em_comum(itens) if inteiro else []}
        lotes.append(lote)
    return lotes, mais


# ---------------------------------------------------------------- filtros
def expressao(palavra):
    """A palavra sem diferenciar acentos nem maiúsculas, nos dois bancos."""
    iguais = {"a": "aáàâãäª", "c": "cç", "e": "eéèêë", "i": "iíìîï", "n": "nñ", "o": "oóòôõöº", "u": "uúùûü"}
    return "".join(f"[{iguais[letra]}{iguais[letra].upper()}]" if letra in iguais else re.escape(letra) for letra in simplificar(palavra))


def ler_filtros(params, completo):
    """O que veio no endereço: escolhas separadas por vírgula, datas e a pesquisa. O que não existe é erro."""
    acoes = {**ACOES, **(ACOES_CONVITE if completo else {}), **CAMPOS_FILTRO}

    def varios(nome, ler):
        textos = [texto for texto in params.get(nome, "").split(",") if texto]
        if len(textos) > MAX_ESCOLHAS:
            raise ValueError
        return [ler(texto) for texto in textos]

    def conhecido(opcoes):
        def ler(texto):
            if texto not in opcoes:
                raise ValueError
            return texto
        return ler

    def dia(nome):
        valor = date.fromisoformat(params[nome]) if params.get(nome) else None
        if valor and not 2000 <= valor.year <= 2100:
            raise ValueError
        return valor

    try:
        filtros = {
            "busca": " ".join(params.get("busca", "").replace("\x00", "").split())[:MAX_BUSCA],
            "quadro": varios("quadro", UUID), "pessoa": varios("autor" if completo else "pessoa", UUID),
            "objeto": varios("objeto", conhecido(REGISTROS if completo else TRABALHO)), "acao": varios("acao", conhecido(acoes)),
            "inicio": dia("inicio"), "fim": dia("fim"),
        }
    except ValueError:
        raise ValidationError("Um dos filtros não é válido.") from None
    if filtros["inicio"] and filtros["fim"] and filtros["fim"] < filtros["inicio"]:
        raise ValidationError("A data final deve ser igual ou posterior à data inicial.")
    return filtros


def filtrar(equipe, filtros, completo):
    eventos = eventos_visiveis(equipe).all() if completo else eventos_visiveis(equipe).filter(objeto__in=TRABALHO)
    if filtros["quadro"]:
        eventos = eventos.filter(quadro_id__in=filtros["quadro"])
    if filtros["objeto"]:
        eventos = eventos.filter(objeto__in=filtros["objeto"])
    if filtros["inicio"]:
        eventos = eventos.filter(ocorrido_em__gte=inicio_do_dia(filtros["inicio"]))
    if filtros["fim"]:
        eventos = eventos.filter(ocorrido_em__lt=inicio_do_dia(filtros["fim"] + timedelta(days=1)))
    if filtros["pessoa"]:
        quem = Q(autor_id__in=filtros["pessoa"])
        if not completo:  # na Atividade, também o que mudou nas tarefas dela
            ids = [str(pessoa) for pessoa in filtros["pessoa"]]
            for lugar in ("contexto__responsavel", "contexto__responsavel_anterior", "mudancas__pessoa__antes", "mudancas__pessoa__depois"):
                quem |= Q(**{f"{lugar}__id__in": ids})
        eventos = eventos.filter(quem)
    if filtros["acao"]:
        mudou = Q()
        for acao in filtros["acao"]:
            if acao in CAMPOS_FILTRO:
                mudou |= Q(acao=Acao.ALTERACAO, mudancas__has_any_keys=list(CAMPOS_FILTRO[acao][1]))
            elif acao == ARQUIVADA:
                mudou |= Q(contexto__arquivada=True)
            elif acao == Acao.EXCLUSAO:
                mudou |= Q(acao=acao, contexto__arquivada__isnull=True)
            elif acao == RESTAURADA:
                mudou |= Q(contexto__restaurada=True)
            else:
                mudou |= Q(acao=acao) & (Q(contexto__restaurada__isnull=True) if acao == Acao.CRIACAO else Q())
        eventos = eventos.filter(mudou)
    for palavra in filtros["busca"].split()[:MAX_PALAVRAS]:
        padrao = expressao(palavra)
        eventos = eventos.filter(Q(alvo_nome__iregex=padrao) | Q(quadro_nome__iregex=padrao) | Q(autor_nome__iregex=padrao))
    # mover, criar ou excluir uma tarefa também muda a ordem do quadro: isso só interessa quando é tudo o que mudou
    outros = eventos.filter(ocorrido_em=OuterRef("ocorrido_em"), autor_id=OuterRef("autor_id")).exclude(id=OuterRef("id"))
    so_a_ordem = Q(objeto=Objeto.QUADRO, acao=Acao.ALTERACAO) & ~Q(mudancas__has_any_keys=["titulo", "inicio_planejado", "molde", "colunas", "abas", "visoes"])
    return eventos.exclude(so_a_ordem & Exists(outros))


def pessoas_da_atividade(equipe):
    """{id: (nome, observação)} de quem está na equipe e de quem já saiu."""
    sairam = eventos_visiveis(equipe).filter(objeto=Objeto.MEMBRO, acao=Acao.EXCLUSAO).order_by("id").values_list("alvo_id", "alvo_nome")
    return {pessoa: (nome, "Saiu da equipe") for pessoa, nome in sairam} | {
        str(pessoa): (nome, "") for pessoa, nome in equipe.membros.values_list("pessoa_id", "pessoa__first_name")}


def opcoes_dos_filtros(equipe, completo):
    if completo:
        autores = eventos_visiveis(equipe).values_list("autor_id", "autor_nome", "autor_email").order_by("autor_nome", "autor_email", "autor_id").distinct()
        pessoas = {str(pessoa): (nome, email) for pessoa, nome, email in autores}
    else:
        pessoas = pessoas_da_atividade(equipe)
    acoes = ACOES | (ACOES_CONVITE if completo else {}) | {campo: nome for campo, (nome, _) in CAMPOS_FILTRO.items()}
    return {
        "pessoas": [{"id": pessoa, "nota": nota} | pessoa_json(pessoa, nome)
                    for pessoa, (nome, nota) in sorted(pessoas.items(), key=lambda item: item[1][0].casefold())],
        "quadros": [{"id": str(chave), "nome": str(titulo)} for chave, titulo in equipe.quadros.order_by("documento__titulo", "id").values_list("id", "documento__titulo")],
        "objetos": [{"id": objeto, "nome": nomes[0]} for objeto, nomes in REGISTROS.items() if completo or objeto in TRABALHO],
        "acoes": [{"id": acao, "nome": nome} for acao, nome in acoes.items()],
    }


def primeira_pagina(equipe, filtros, completo):
    eventos = filtrar(equipe, filtros, completo)
    lotes, mais = lotes_json(equipe, eventos, completo)
    contas = eventos.aggregate(total=Count("id"), ultimo=Max("id", default=0))
    return {"hoje": timezone.localdate().isoformat(), "lotes": lotes, "mais": mais} | contas


# ---------------------------------------------------------------- telas e API
def tela(request, equipe_id, completo):
    equipe = equipe_do_usuario(request.user, equipe_id, administrador=completo)
    opcoes = opcoes_dos_filtros(equipe, completo)
    try:
        filtros = ler_filtros(request.GET, completo)
        for campo, lista in (("quadro", "quadros"), ("pessoa", "pessoas")):  # um endereço antigo pode citar quem já não existe
            existem = {opcao["id"] for opcao in opcoes[lista]}
            filtros[campo] = [chave for chave in filtros[campo] if str(chave) in existem]
    except ValidationError:
        filtros = ler_filtros({}, completo)
    return render(request, "orbita/atividade.html", contexto_equipe(request, equipe) | {
        "completo": completo, "dados": opcoes | {"eu": str(request.user.id), "filtros": filtros} | primeira_pagina(equipe, filtros, completo),
    })


@never_cache
@login_required
@require_GET
def atividade(request, equipe_id):
    return tela(request, equipe_id, completo=False)


@never_cache
@login_required
@require_GET
def auditoria(request, equipe_id):
    return tela(request, equipe_id, completo=True)


@never_cache
@require_GET
def api_atividade(request, equipe_id):
    """Os mesmos filtros da tela no endereço, mais: `tudo=1`, o histórico completo; `opcoes=1`, as listas dos filtros; `ate=id`, os
    lotes anteriores ao desse registro; `depois=id`, só o que é mais novo; `lote=id` e `apos=id`, os outros itens de um lote."""
    if not request.user.is_authenticated:
        return api_login()
    completo = request.GET.get("tudo") == "1"
    equipe = equipe_do_usuario(request.user, equipe_id, administrador=completo)

    def chave(nome):
        texto = request.GET.get(nome, "")
        if not (texto.isascii() and texto.isdigit() and len(texto) < 19):
            raise ValidationError("O pedido enviado não é válido.")
        return int(texto)

    def marco(nome):
        return eventos_visiveis(equipe).filter(id=chave(nome)).values_list("ocorrido_em", "autor_id").first() or (None, None)

    try:
        filtros = ler_filtros(request.GET, completo)
        eventos = filtrar(equipe, filtros, completo)
        if "lote" in request.GET:
            quando, autor = marco("lote")
            itens = list(eventos.filter(ocorrido_em=quando, autor_id=autor, id__gt=chave("apos")).order_by("id")[:RESTO + 1])
            contexto = contexto_dos_eventos(equipe, itens)
            return JsonResponse({"eventos": [evento_json(evento, contexto) for evento in itens[:RESTO]], "mais": len(itens) > RESTO})
        if "ate" in request.GET:
            quando, autor = marco("ate")
            lotes, mais = lotes_json(equipe, eventos.filter(Q(ocorrido_em__lt=quando) | Q(ocorrido_em=quando, autor_id__gt=autor)), completo) if quando else ([], False)
            return JsonResponse({"lotes": lotes, "mais": mais})
        if "depois" in request.GET:
            lotes, mais = lotes_json(equipe, eventos.filter(id__gt=chave("depois")), completo)
            return JsonResponse({"hoje": timezone.localdate().isoformat(), "lotes": lotes, "mais": mais})
    except ValidationError as erro:
        return JsonResponse({"erro": erro.messages[0]}, status=400)
    dados = primeira_pagina(equipe, filtros, completo)
    return JsonResponse(dados | opcoes_dos_filtros(equipe, completo) | {"eu": str(request.user.id)} if request.GET.get("opcoes") == "1" else dados)
