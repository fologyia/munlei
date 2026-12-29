"""Importação de CSV/XLSX para um quadro: mapeamento, prévia e gravação.

Cada linha tem uma chave estável (ID externo, código EAP ou grupo + nome) guardada em `ref_externa`;
reimportar atualiza a mesma tarefa. Célula vazia nunca apaga o valor atual, e o que não foi encontrado
(predecessora, pessoa, nível acima) vira aviso: nada é inventado.

A tela (site/js/importar-planilha.js) escolhe ainda o grupo das tarefas novas, as colunas a criar, a coluna que reconhece
uma tarefa (`chave`) e o que fazer com as que já existem (`modo`). A planilha exportada pelo Órbita traz o ID de cada tarefa.
"""
import json
import re
from copy import deepcopy
from datetime import date, timedelta
from uuid import uuid4

from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_POST

from . import avanco as calculo
from .dependencias import MAX_DEFASAGEM
from .documentos import MAX_DIAS, MAX_RESPONSAVEIS, minhas_tarefas, responsaveis_da_tarefa, texto, validar_documento
from .entre_quadros import COLUNAS_PADRAO
from .feriados import calendario_da_equipe
from .models import LinhaBase, Quadro
from .planilhas import MAX_BYTES, MAX_LINHAS, ler_data, ler_numero, ler_planilha, normalizar
from .kanban import verificar_limites
from .quadros import salvar_documento
from .pessoas import cadastrar_sem_acesso
from .views import contexto_equipe, equipe_do_usuario, pessoas_da_equipe
from .status import cancelada, coluna_status, operacional, padroes_tarefa, rotulos, rotulos_da_coluna

# campo: (rótulo, títulos de coluna reconhecidos, já normalizados)
CAMPOS = {
    "tarefa": ("ID da tarefa", ("id da tarefa",)),
    "nome": ("Nome da tarefa", ("nome", "nome da tarefa", "tarefa", "atividade", "descricao", "titulo", "task name", "projeto")),
    "id": ("ID externo", ("id", "id externo", "id exclusivo", "identificador", "codigo", "unique id")),
    "eap": ("Código EAP", ("eap", "codigo eap", "edt", "wbs", "item", "codigo da eap", "numero da estrutura de topicos")),
    "grupo": ("Grupo", ("grupo", "fase", "etapa", "disciplina")),
    "responsaveis": ("Responsáveis", ("responsavel", "responsaveis", "nomes dos recursos", "recursos", "resource names", "resp")),
    "status": ("Status", ("status", "situacao", "estado")),
    "inicio": ("Início", ("inicio", "inicio atual", "data de inicio", "inicio planejado", "start", "data emissao os", "data de emissao da os")),
    "fim": ("Término", ("fim", "termino", "termino atual", "data de termino", "termino planejado", "conclusao", "finish", "data prevista real cro", "cro")),
    "conclusao": ("Data de conclusão", ("data conclusao", "data de conclusao", "conclusao real", "data real de conclusao")),
    "prazo": ("Prazo", ("prazo", "data limite", "deadline", "data prevista os po", "po")),
    "dias": ("Duração (dias úteis)", ("duracao", "duracao dias uteis", "dias", "dias uteis", "duration")),
    "avanco": ("Avanço (%)", ("avanco", "% avanco", "avanco %", "% concluida", "% concluido", "% real", "avanco real", "avanco fisico", "realizado", "% realizado", "%realizado", "% complete", "%real", "%avanco", "%concluida", "%concluido")),
    "hh": ("Horas planejadas", ("hh", "horas", "horas planejadas", "hh planejado", "hh plano", "trabalho", "work")),
    "peso": ("Peso", ("peso",)),
    "predecessoras": ("Predecessoras", ("predecessoras", "predecessora", "antecessoras", "predecessors")),
    "base_inicio": ("Início da linha de base", ("inicio baseline", "inicio da linha de base", "inicio lb", "baseline start", "inicio base")),
    "base_fim": ("Término da linha de base", ("termino baseline", "termino da linha de base", "termino lb", "baseline finish", "fim baseline", "termino base")),
}
STATUS = {
    "nao": ("nao iniciado", "nao iniciada", "a fazer", "pendente", "not started", "aguard cliente iniciar a demanda tdp"),
    "andamento": ("em andamento", "andamento", "iniciado", "iniciada", "em execucao", "in progress"),
    "parado": ("parado", "parada", "impedido", "impedida", "bloqueado", "bloqueada", "aguardando", "on hold", "suspenso", "suspensa"),
    "feito": ("feito", "feita", "concluido", "concluida", "finalizado", "finalizada", "done", "completed"),
    "verificacao": ("em verificacao", "verificacao", "em revisao"),
    "aprovacao": ("aguardando aprovacao", "em aprovacao", "aprovacao"),
    "correcao": ("em correcao", "correcao"),
    "cancelado": ("cancelado", "cancelada", "cancelled", "canceled", "descontinuado", "descontinuada"),
}
STATUS_POR_NOME = {nome: chave for chave, nomes in STATUS.items() for nome in nomes}
TIPOS = {"FS": "TI", "SS": "II", "FF": "TT", "SF": "IT"}
VINCULO = re.compile(r"(?P<ref>.+?)\s*(?P<tipo>TI|II|TT|IT|FS|SS|FF|SF)\s*(?:(?P<lag>[+-]\s*\d+)\s*(?:d|dias?)?)?", re.IGNORECASE)
MAX_NOME = 120
MAX_PESSOAS_NOVAS = 50
# colunas próprias do quadro que uma planilha pode preencher, e outros títulos comuns para elas
TIPOS_IMPORTAVEIS = {"texto", "longo", "tags", "semana", "numero", "lista", "prioridade", "prazo", "telefone", "email", "local", "status", "check", "hora"}
# colunas do quadro que mostram um campo da tarefa: valem também pelo nome que a equipe deu a elas
CAMPO_DA_COLUNA = {"pessoa": "responsaveis", "status": "status", "prazo": "prazo", "avanco": "avanco", "hh": "hh", "peso": "peso",
                   "conclusao": "conclusao", "depende": "predecessoras", "eap": "eap"}
CHAVES = ("tarefa", "id", "eap", "nome")  # além das colunas próprias dos tipos abaixo
TIPOS_CHAVE = {"texto", "numero", "email", "telefone"}
MODOS = ("atualizar", "pular", "novas")
TIPOS_NOVA = ("texto", "longo", "numero", "prazo", "lista", "check")
MAX_COLUNAS_QUADRO = 80
SINONIMOS_COLUNA = {
    "gerencia de area": ("gerencia area",),
    "prazo da os dias": ("prazo os", "prazo da os"),
    "fonte pagadora": ("custo engenharia",),
    "comentarios": ("comentarios status", "comentario", "observacoes", "observacao"),
}
PRIORIDADES = {
    "Urgente": ("urgente", "critica", "critico", "imediata"), "Alta": ("alta", "alto"),
    "Média": ("media", "medio", "moderada", "moderado", "normal"), "Baixa": ("baixa", "baixo"),
}
CORES = ("azul", "roxo", "verde", "laranja", "rosa", "grafite")


def colunas_importaveis(documento):
    """Colunas próprias do quadro; as ligadas a campos da tarefa já estão em CAMPOS."""
    return [c for c in (documento.get("layout") or {}).get("colunas", []) if c["tipo"] in TIPOS_IMPORTAVEIS and c["id"] not in ("prazo", "status")]


def campos_do_quadro(documento):
    proprios, fixos = {}, {}
    for c in (documento.get("layout") or {}).get("colunas", []):
        if campo := CAMPO_DA_COLUNA.get(c["id"]):
            fixos[campo] = (c["nome"], tuple(dict.fromkeys((normalizar(c["nome"]), *CAMPOS[campo][1]))))
    for c in colunas_importaveis(documento):
        nome = normalizar(c["nome"])
        proprios[f"col:{c['id']}"] = (c["nome"], (nome, *SINONIMOS_COLUNA.get(nome, ())))
    return CAMPOS | fixos | proprios


def achar_cabecalho(linhas, campos=CAMPOS):
    """Linha com mais títulos conhecidos entre as 20 primeiras; sem nenhum, a primeira preenchida."""
    conhecidos = {nome for _, nomes in campos.values() for nome in nomes}
    pontos = [sum(normalizar(v) in conhecidos for v in linha) for linha in linhas[:20]]
    if pontos and max(pontos):
        return pontos.index(max(pontos))
    return next((i for i, linha in enumerate(linhas[:20]) if any(linha)), 0)


def sugerir_mapa(titulos, campos=CAMPOS):
    normais, mapa = [normalizar(titulo) for titulo in titulos], {}
    # o que identifica a linha vem primeiro; depois, a coluna do quadro com o mesmo nome do título
    procura = [(k, campos[k][1]) for k in ("tarefa", "nome", "id", "eap") if k in campos]
    procura += [(k, nomes[:1]) for k, (_, nomes) in campos.items() if k.startswith("col:") or k in CAMPO_DA_COLUNA.values()]
    procura += [(k, nomes) for k, (_, nomes) in campos.items()]
    for campo, nomes in procura:
        if campo in mapa:
            continue
        coluna = next((normais.index(nome) for nome in nomes if nome in normais and normais.index(nome) not in mapa.values()), None)
        if coluna is not None:
            mapa[campo] = coluna
    return mapa


def ler_mapa(bruto, total, campos=CAMPOS):
    """{campo: índice da coluna} vindo do cliente."""
    try:
        mapa = json.loads(bruto)
    except ValueError:
        mapa = None
    if not isinstance(mapa, dict) or any(k not in campos or type(v) is not int or not 0 <= v < total for k, v in mapa.items()):
        raise ValidationError("O mapeamento das colunas é inválido.")
    if len(set(mapa.values())) != len(mapa):
        raise ValidationError("Cada coluna da planilha só pode ser usada em um campo.")
    return mapa


def tipo_da_coluna(valores):
    """O tipo que uma coluna nova teria, pelo que está escrito nela."""
    valores = [v for v in valores if v]
    if not valores:
        return "texto"

    def todos(leitor):
        try:
            return all(leitor(v) is not None for v in valores)
        except ValidationError:
            return False
    if {normalizar(v) for v in valores} <= {"sim", "nao"}:
        return "check"
    if all(re.search(r"\d[-/.]\d", v) for v in valores) and todos(ler_data):
        return "prazo"
    # "007" é um código: como número, perderia os zeros
    if not any(re.match(r"0\d", v) for v in valores) and todos(ler_numero):
        return "numero"
    distintos = {normalizar(v) for v in valores}
    if max(map(len, valores)) > 200:
        return "longo"
    if len(distintos) <= 15 and len(valores) >= 3 * len(distintos) and max(map(len, valores)) <= 60:
        return "lista"
    return "texto"


def ler_novas(bruto, total, mapa):
    """{índice da coluna da planilha: tipo da coluna a criar no quadro}."""
    try:
        novas = {int(k): v for k, v in json.loads(bruto or "{}").items()}
    except (ValueError, TypeError, AttributeError):
        novas = None
    if novas is None or any(not 0 <= k < total or v not in TIPOS_NOVA or k in mapa.values() for k, v in novas.items()):
        raise ValidationError("As colunas novas são inválidas.")
    return novas


def acrescentar_colunas(documento, titulos, linhas, novas):
    """Cópia do documento com as colunas criadas a partir da planilha, e o mapa delas."""
    documento, mapa = deepcopy(documento), {}
    if not documento.get("layout"):  # quadro recém-criado: as colunas que a tela mostra ainda não estão guardadas
        documento["layout"] = {"colunas": [{"id": i, "tipo": i, "nome": n} for i, n in COLUNAS_PADRAO], "abas": [
            {"id": "tabela", "tipo": "tabela", "nome": "Quadro principal"}, minhas_tarefas(), {"id": "kanban", "tipo": "kanban", "nome": "Kanban"}]}
    colunas = documento["layout"]["colunas"]
    if len(colunas) + len(novas) > MAX_COLUNAS_QUADRO:
        raise ValidationError(f"O quadro passaria de {MAX_COLUNAS_QUADRO} colunas. Deixe algumas de fora.")
    usados = {normalizar(c["nome"]) for c in colunas}
    for indice, tipo in sorted(novas.items()):
        base = " ".join((titulos[indice] or f"Coluna {indice + 1}").split())[:74]
        nome, vez = base, 2
        while normalizar(nome) in usados:
            nome, vez = f"{base} {vez}", vez + 1
        usados.add(normalizar(nome))
        coluna = {"id": f"c{uuid4().hex[:12]}", "tipo": tipo, "nome": nome}
        if tipo == "lista":
            coluna["opcoes"] = []
        valores = [linha[indice] for linha in linhas if indice < len(linha) and linha[indice]]
        if tipo == "numero" and valores and all(v.rstrip().endswith("%") for v in valores):
            coluna["unidade"] = "%"
        colunas.append(coluna)
        mapa[f"col:{coluna['id']}"] = indice
    return documento, mapa


def chaves_possiveis(mapa, documento):
    """Campos mapeados que podem reconhecer uma tarefa que já existe, do mais seguro ao menos."""
    proprias = [c for c in colunas_importaveis(documento) if c["tipo"] in TIPOS_CHAVE]
    marcadas = [f"col:{c['id']}" for c in proprias if c.get("chave")]
    ordem = ["tarefa", "id", *marcadas, "eap", "nome", *(f"col:{c['id']}" for c in proprias if not c.get("chave"))]
    return [campo for campo in ordem if campo in mapa]


def igualar(valor, tipo="texto"):
    """Forma de comparar a célula da planilha com o valor da tarefa."""
    if tipo == "numero":
        try:
            return ler_numero(str(valor).replace(".", ",")) if isinstance(valor, str) and re.fullmatch(r"-?\d+\.\d+", valor) else ler_numero(str(valor))
        except ValidationError:
            return None
    return normalizar(valor) or " ".join(str(valor).split())


def codigo_eap(valor):
    # o Excel guarda "1.1" como número, que chega aqui como "1,1"
    return re.sub(r"\.+$", "", valor.replace(",", ".").replace(" ", ""))


def ler_status(valor):
    nome = normalizar(valor)
    # "Em andamento no prazo", "Em andamento atrasada": o prazo quem diz é o farol
    return STATUS_POR_NOME.get(nome) or ("andamento" if nome.startswith("em andamento ") else None)


def partes_responsaveis(valor):
    """[(como foi escrito, nome normalizado)] — aceita "Ana[50%]" do MS Project."""
    partes = ((parte.strip(), normalizar(re.sub(r"\[.*?\]", "", parte))) for parte in re.split(r"[;,/]", valor))
    return [(escrito, nome) for escrito, nome in partes if nome]


def pessoas_fora(linhas, cabecalho, mapa, pessoas):
    """Nomes de responsáveis da planilha que ainda não estão na equipe."""
    conhecidas, coluna, fora = {normalizar(p["nome"]) for p in pessoas}, mapa.get("responsaveis"), {}
    if coluna is not None:
        for linha in linhas[cabecalho + 1:]:
            for escrito, nome in partes_responsaveis(linha[coluna] if coluna < len(linha) else ""):
                if nome not in conhecidas:
                    fora.setdefault(nome, re.sub(r"\s*\[.*?\]", "", escrito))
    return [nome for nome in fora.values() if 0 < len(nome) <= 60]


def ler_colunas(valores, colunas):
    """Valores das colunas próprias e avisos: um valor inválido fica de fora, sem impedir a linha."""
    lidos, avisos = {}, []
    for c in colunas:
        valor = valores.get(f"col:{c['id']}", "").strip()
        if not valor:
            continue
        try:
            if c["tipo"] == "numero":
                lidos[c["id"]] = f"{ler_numero(valor):f}"
            elif c["tipo"] == "prazo":
                lidos[c["id"]] = ler_data(valor).isoformat()
            elif c["tipo"] == "semana":
                dia = ler_data(valor)
                lidos[c["id"]] = (dia - timedelta(days=dia.weekday())).isoformat()
            elif c["tipo"] == "check":
                resposta = normalizar(valor)
                if resposta not in ("sim", "nao", "x", "s", "n", "ok", "verdadeiro", "falso", "true", "false"):
                    raise ValidationError(f"use Sim ou Não, e não “{valor[:40]}”")
                lidos[c["id"]] = "" if resposta in ("nao", "n", "falso", "false") else "sim"
            elif c["tipo"] == "hora":
                achada = re.fullmatch(r"([01]?\d|2[0-3])[:h]([0-5]\d)(?::\d\d)?", valor.lower())
                if not achada:
                    raise ValidationError(f"hora inválida: “{valor[:40]}”")
                lidos[c["id"]] = f"{int(achada[1]):02}:{achada[2]}"
            elif c["tipo"] == "status":
                chave = next((k for k, nome in rotulos_da_coluna(c).items() if normalizar(nome) == normalizar(valor)), None) or ler_status(valor)
                if chave is None:
                    raise ValidationError(f"opção desconhecida: “{valor[:40]}”")
                lidos[c["id"]] = chave
            elif c["tipo"] == "prioridade":
                ids = [*PRIORIDADES, *c.get("extras", [])]
                nomes = dict(zip(ids, c.get("opcoes", ())))
                achada = next((k for k, nome in nomes.items() if normalizar(valor) == normalizar(nome)), None)
                if not achada:
                    achada = next((k for k, sinonimos in PRIORIDADES.items() if normalizar(valor) in sinonimos), None)
                if achada is None:
                    raise ValidationError(f"prioridade desconhecida: “{valor[:40]}”")
                lidos[c["id"]] = achada
            elif c["tipo"] == "lista":
                valor = valor.strip("\"“”' ")[:80]
                opcoes = c.setdefault("opcoes", [])
                igual = next((o for o in opcoes if normalizar(o) == normalizar(valor)), None)
                if igual is None and valor and len(opcoes) < 80:
                    opcoes.append(valor)
                if igual or valor:
                    lidos[c["id"]] = igual or valor
            else:
                lidos[c["id"]] = valor[:4000]
        except ValidationError as erro:
            avisos.append(f"{c['nome']}: {erro.messages[0]}. Valor ignorado.")
    return lidos, avisos


def ler_linha(valores, atual, pessoas, calendario, coluna=None, etiquetas=None):
    """Campos convertidos da linha e avisos; ValidationError junta tudo o que impede a importação."""
    campos, erros, avisos = {}, [], []

    def tentar(campo, funcao):
        if not valores.get(campo):
            return None
        try:
            return funcao(valores[campo])
        except ValidationError as erro:
            erros.append(f"{CAMPOS[campo][0]}: {erro.messages[0]}")
            return None

    def faixa(minimo, maximo, inteiro=False):
        def ler(valor):
            numero = ler_numero(valor)
            if not minimo <= numero <= maximo or (inteiro and numero != int(numero)):
                raise ValidationError(f"use um número {'inteiro ' if inteiro else ''}de {minimo} a {maximo}")
            return int(numero) if numero == int(numero) else float(numero)
        return ler

    if len(valores.get("nome", "")) > MAX_NOME:
        valores = valores | {"nome": valores["nome"][:MAX_NOME - 1].rstrip() + "…"}
        avisos.append(f"Nome cortado em {MAX_NOME} caracteres.")
    nome = tentar("nome", lambda v: texto(v, MAX_NOME, "O nome"))
    if nome:
        campos["nome"] = nome
    elif not valores.get("nome") and not atual:
        erros.append("Falta o nome da tarefa.")
    for campo in ("inicio", "fim", "prazo", "conclusao"):
        if data := tentar(campo, ler_data):
            campos[campo] = data.isoformat()
    dias = tentar("dias", faixa(0, MAX_DIAS, inteiro=True))
    if dias:
        campos["dias"] = dias
        if (atual or {}).get("marco"):
            campos["marco"] = None  # ganhou duração: volta a ser tarefa comum
    elif dias == 0:
        campos["marco"] = True
    for campo in ("hh", "peso"):
        if numero := tentar(campo, faixa(0, 100000)):
            campos[campo] = numero

    def percentual(valor):
        numero = ler_numero(valor)
        if 0 < numero < 1 and "%" not in valor:
            raise ValidationError(f"“{valor}” é ambíguo; use 47 ou 47%")
        if not 0 <= numero <= 100:
            raise ValidationError("use um valor de 0 a 100")
        if numero != int(numero):
            avisos.append(f"Avanço de {valor} arredondado para {round(numero)}%.")
        return round(numero)
    avanco = tentar("avanco", percentual)
    # sem avanço próprio, a tarefa mostra 100% quando feita e 0% antes de começar: a planilha exportada traz o mesmo número
    mostrado = {"feito": 100, "nao": 0}.get(atual["status"]) if atual and atual.get("avanco") is None else None
    if avanco is not None and avanco != mostrado:
        campos["avanco"] = avanco
    if valores.get("status"):
        chave = (etiquetas or {}).get(normalizar(valores["status"])) or ler_status(valores["status"])
        status = operacional(coluna or {}, chave) if chave else None
        if chave and status != chave:
            campos["etiqueta_status"] = chave
        if status:
            campos["status"] = status
        else:
            erros.append(f"Status desconhecido: “{valores['status'][:40]}”.")
    elif avanco == 100 and not cancelada(atual or {}):
        campos["status"] = "feito"
    elif avanco and (atual or {}).get("status", "nao") == "nao":
        campos["status"] = "andamento"

    if campos.get("conclusao") and campos.get("status", (atual or {}).get("status")) != "feito":
        campos.pop("conclusao")
        avisos.append("Data de conclusão ignorada: a tarefa não está concluída.")

    if campos.get("marco"):
        if campos.pop("hh", None):
            avisos.append("Marco não tem horas planejadas: o valor foi ignorado.")
        if data := campos.get("fim") or campos.get("inicio"):
            campos["inicio"] = campos["fim"] = data
    inicio, fim = (campos.get(k) or (atual or {}).get(k, "") for k in ("inicio", "fim"))
    if "inicio" in campos and "fim" not in campos and dias:
        fim = campos["fim"] = calendario.ultimo_dia_util(calendario.dia_util(date.fromisoformat(inicio)), dias).isoformat()
    if inicio and not fim and campos.get("prazo", "") >= inicio:
        fim = campos["fim"] = campos["prazo"]
        avisos.append("Sem término previsto: usado o prazo.")
    if not erros and bool(inicio) != bool(fim):
        erros.append("Informe início e término, ou início e duração.")
    elif inicio and fim and fim < inicio:
        erros.append("O término é anterior ao início.")
    base = {k: tentar(f"base_{k}", ler_data) for k in ("inicio", "fim")}
    if base["inicio"] and base["fim"]:
        if base["fim"] < base["inicio"]:
            erros.append("Na linha de base, o término é anterior ao início.")
    elif any(base.values()):
        avisos.append("Linha de base incompleta: ignorada nesta tarefa.")
        base = None
    else:
        base = None

    if valores.get("responsaveis"):
        achadas = []
        for parte, procurada in partes_responsaveis(valores["responsaveis"]):
            iguais = [p["id"] for p in pessoas if normalizar(p["nome"]) == procurada]
            if len(iguais) == 1:
                achadas.append(iguais[0])
            else:
                avisos.append(f"Pessoa {'repetida na' if iguais else 'fora da'} equipe: “{parte[:40]}”.")
        achadas = list(dict.fromkeys(achadas))[:MAX_RESPONSAVEIS]
        if achadas:
            campos["pessoas"], campos["pessoa"] = achadas, achadas[0]
    if erros:
        raise ValidationError(erros)
    return campos, base, avisos


def ler_vinculos(valor, resolver):
    """[(id da tarefa, tipo, defasagem)] e avisos para o que não foi encontrado."""
    vinculos, avisos = [], []
    for parte in filter(None, (p.strip() for p in re.split(r"[;,]", valor))):
        # a referência inteira vem primeiro: um ID pode conter hífen ou terminar em "TI"
        alvo, tipo, lag = resolver(parte), "TI", 0
        if not alvo and (achado := VINCULO.fullmatch(parte)):
            alvo = resolver(achado["ref"])
            tipo = achado["tipo"].upper()
            tipo = TIPOS.get(tipo, tipo)
            lag = int((achado["lag"] or "0").replace(" ", ""))
        if not alvo:
            avisos.append(f"Predecessora não encontrada: “{parte[:40]}”.")
        elif abs(lag) > MAX_DEFASAGEM:
            avisos.append(f"Defasagem fora do limite: “{parte[:40]}”.")
        else:
            vinculos.append((alvo, tipo, lag))
    return vinculos, avisos


def reconhecer(por, valores, codigo, mapa, tarefas, por_ref, ref_nome, nomes_grupos, nome_grupo, tipo_chave):
    """(tarefa que já existe, referência para guardar na nova, o que não pode repetir na planilha) pela coluna escolhida."""
    valor = " ".join(valores.get(por, "").split())
    if por == "eap":
        valor = codigo
    if por != "nome" and valor:
        if por == "tarefa":
            atual = next((t for t in tarefas if t["id"] == valor), None) or por_ref.get(f"id:{valor}")
            return atual, f"id:{valor}", (por, valor)
        if por in ("id", "eap"):
            return por_ref.get(f"{por}:{valor}"), f"{por}:{valor}", (por, valor)
        procurado, coluna = igualar(valor, tipo_chave), por.removeprefix("col:")
        iguais = [t for t in tarefas if (v := t.get("campos", {}).get(coluna)) and procurado is not None and igualar(v, tipo_chave) == procurado]
        if len(iguais) > 1:
            raise ValidationError(f"{len(iguais)} tarefas do quadro têm este valor. Escolha outra coluna para reconhecer as tarefas.")
        return iguais[0] if iguais else None, None, (por, procurado)
    nome = normalizar(valores.get("nome", ""))
    if not nome:
        return None, None, None
    iguais = [t for t in tarefas if normalizar(t["nome"]) == nome]
    if "grupo" in mapa and valores.get("grupo"):
        iguais = [t for t in iguais if nomes_grupos.get(t["grupo"]) == normalizar(nome_grupo)]
    if len(iguais) > 1:
        raise ValidationError(f"{len(iguais)} tarefas do quadro têm este nome. Escolha outra coluna para reconhecer as tarefas.")
    return iguais[0] if iguais else por_ref.get(ref_nome), ref_nome, ("nome", ref_nome)


def planejar(documento, linhas, cabecalho, mapa, pessoas, calendario, ligadas=frozenset(), por=None, modo="atualizar", destino=None):
    """Aplica as linhas válidas sobre uma cópia do documento.

    `ligadas`: tarefas cujo avanço vem do cronograma de outro quadro; o da planilha é ignorado.
    `por`: campo que reconhece uma tarefa que já existe; sem ele, vale o ID externo, senão o EAP, senão grupo e nome.
    `modo`: "atualizar", "pular" as que já existem ou importar tudo como "novas".
    `destino`: ("grupo", id) ou ("novo", nome) para as tarefas novas sem grupo na planilha.

    Devolve (novo documento, relatório por linha, itens da linha de base importada).
    """
    novo = deepcopy(documento)
    tarefas = novo["tarefas"]
    por_ref = {t["ref_externa"]: t for t in tarefas if t.get("ref_externa")}
    grupos = {normalizar(g["nome"]): g for g in novo["grupos"]}
    relatorio, aceitas, vistas, bases = [], [], {}, {}
    colunas = colunas_importaveis(novo)
    principal = coluna_status(novo)
    padroes = padroes_tarefa(novo.get("layout"))
    inicial = padroes.pop("status", "nao")
    etiquetas = {normalizar(nome): chave for chave, nome in rotulos(novo).items()}
    # a coluna-chave do quadro (a NTI, na carteira de OS) identifica a linha como um ID externo
    chave = next((c for c in colunas if c.get("chave") and f"col:{c['id']}" in mapa), None) if "id" not in mapa else None
    por_nome = "id" not in mapa and "eap" not in mapa and not chave
    nomes_grupos = {g["id"]: normalizar(g["nome"]) for g in novo["grupos"]}
    usadas, por_eap, por_id = set(), {}, {}
    com_filhos = {t["pai"] for t in tarefas if t.get("pai")}
    tipo_chave = next((c["tipo"] for c in colunas if por == f"col:{c['id']}"), "texto")
    grupo_fixo = next((g for g in novo["grupos"] if destino and destino == ("grupo", g["id"])), None)
    grupo_padrao = grupo_fixo["nome"] if grupo_fixo else destino[1] if destino and destino[0] == "novo" else novo["grupos"][0]["nome"]

    for indice in range(cabecalho + 1, len(linhas)):
        linha = linhas[indice]
        valores = {campo: linha[coluna] if coluna < len(linha) else "" for campo, coluna in mapa.items()}
        if not any(valores.values()):
            continue
        codigo = codigo_eap(valores.get("eap", ""))
        item = {"linha": indice + 1, "eap": codigo, "nome": valores.get("nome", "")[:120], "grupo": "", "acao": "erro", "erros": [], "avisos": []}
        relatorio.append(item)
        nome_grupo = valores.get("grupo") or grupo_padrao
        externo = valores.get("id") or (valores.get(f"col:{chave['id']}") if chave else "")
        ref_nome = f"nome:{normalizar(nome_grupo)}/{normalizar(valores.get('nome', ''))}"
        sem_chave = bool(chave) and not externo and not codigo
        if por or modo == "novas":
            try:
                atual, ref, unica = (None, None, None) if modo == "novas" else reconhecer(
                    por, valores, codigo, mapa, tarefas, por_ref, ref_nome, nomes_grupos, nome_grupo, tipo_chave)
                if unica in vistas:
                    raise ValidationError(f"Repete a linha {vistas[unica]}.")
                if atual and atual["id"] in usadas:
                    raise ValidationError("Outra linha da planilha já atualiza esta tarefa.")
                if unica:
                    vistas[unica] = indice + 1
                if ref and len(ref) > 200:
                    ref = None
                nome_grupo = texto(nome_grupo, 120, "O nome do grupo")
                if atual and modo == "pular":
                    usadas.add(atual["id"])
                    item |= {"acao": "pular", "nome": item["nome"] or atual["nome"], "grupo": nome_grupo}
                    if codigo:
                        por_eap[codigo] = atual
                    if valores.get("id"):
                        por_id[valores["id"]] = atual
                    continue
                if por == "tarefa" and atual and atual["id"] in com_filhos:
                    # datas, avanço, duração e horas da principal vêm dos subitens: a planilha traz só o resultado
                    valores = valores | dict.fromkeys(("inicio", "fim", "dias", "avanco", "hh"), "")
                campos, base, item["avisos"] = ler_linha(valores, atual, pessoas, calendario, principal, etiquetas)
            except ValidationError as erro:
                item["erros"] += erro.messages
                continue
            if modo != "novas" and por != "nome" and not valores.get(por):
                item["avisos"].append("Sem valor na coluna que reconhece as tarefas: identificada pelo nome.")
            if atual:
                usadas.add(atual["id"])
                item["nome"] = item["nome"] or atual["nome"]
                if atual["id"] in ligadas and campos.pop("avanco", None) is not None:
                    item["avisos"].append("O avanço vem do cronograma ligado: o da planilha foi ignorado.")
                ref = atual.get("ref_externa") or (ref if por != "tarefa" else None)
            elif ref in por_ref:
                ref = None
            aceitas.append((item, ref, codigo, valores, atual, nome_grupo, campos, base))
            continue
        if externo:
            ref = f"id:{externo}"
        elif codigo:
            ref = f"eap:{codigo}"
        elif por_nome or sem_chave:
            ref = ref_nome
        else:
            item["erros"].append("Falta o ID ou o código EAP desta linha.")
            continue
        if ref in vistas:
            item["erros"].append(f"Repete a linha {vistas[ref]}" + (". Use uma coluna de ID ou EAP para diferenciar." if por_nome else "."))
            continue
        if len(ref) > 200:
            item["erros"].append("O identificador da linha é longo demais.")
            continue
        vistas[ref] = indice + 1
        atual = por_ref.get(ref)
        if atual is None and chave and externo:
            # criada à mão com o mesmo código, ou importada antes de ter código
            iguais = [t for t in tarefas if t.get("campos", {}).get(chave["id"]) == externo and not t.get("ref_externa", "").startswith("id:")]
            atual = iguais[0] if len(iguais) == 1 else por_ref.get(ref_nome)
        elif atual is None and (por_nome or sem_chave):
            iguais = [t for t in tarefas if (sem_chave or not t.get("ref_externa")) and nomes_grupos.get(t["grupo"]) == normalizar(nome_grupo)
                      and normalizar(t["nome"]) == normalizar(valores.get("nome", ""))]
            atual = iguais[0] if len(iguais) == 1 else None
        if sem_chave and atual and atual.get("ref_externa", "").startswith("id:"):
            ref = atual["ref_externa"]  # já tinha código: a linha sem ele não o apaga
        if atual and atual["id"] in usadas:
            item["erros"].append("Outra linha da planilha já atualiza esta tarefa.")
            continue
        try:
            nome_grupo = texto(nome_grupo, 120, "O nome do grupo")
            campos, base, item["avisos"] = ler_linha(valores, atual, pessoas, calendario, principal, etiquetas)
        except ValidationError as erro:
            item["erros"] += erro.messages
            continue
        if sem_chave:
            item["avisos"].append(f"Sem {chave['nome']}: identificada pelo nome.")
        if atual:
            usadas.add(atual["id"])
            if atual["id"] in ligadas and campos.pop("avanco", None) is not None:
                item["avisos"].append("O avanço vem do cronograma ligado: o da planilha foi ignorado.")
        aceitas.append((item, ref, codigo, valores, atual, nome_grupo, campos, base))

    if len(relatorio) > MAX_LINHAS:
        raise ValidationError(f"Importe até {MAX_LINHAS} linhas por vez.")

    originais = {t["id"]: deepcopy(t) for t in tarefas}
    prontas = []
    for item, ref, codigo, valores, atual, nome_grupo, campos, base in aceitas:
        tarefa = atual
        if tarefa is None or valores.get("grupo"):
            grupo = grupo_fixo if grupo_fixo and not valores.get("grupo") else grupos.get(normalizar(nome_grupo))
            if grupo is None:
                grupo = {"id": f"g{uuid4().hex[:12]}", "nome": nome_grupo, "cor": CORES[len(novo["grupos"]) % len(CORES)]}
                novo["grupos"].append(grupo)
                grupos[normalizar(nome_grupo)] = grupo
            campos["grupo"] = grupo["id"]
        if tarefa is None:
            tarefa = {"id": f"t{uuid4().hex[:16]}", "status": "nao", "pessoa": "", "inicio": "", "fim": "", "prazo": ""}
            if padroes:
                tarefa["campos"] = padroes.copy()
            if "status" not in campos and not valores.get("status"):
                tarefa["status"] = operacional(principal, inicial)
                if tarefa["status"] != inicial:
                    tarefa.setdefault("campos", {})["status"] = inicial
            tarefas.append(tarefa)
        proprios, avisos = ler_colunas(valores, colunas)
        item["avisos"] += avisos
        if "status" in campos:
            if "campos" in tarefa:
                tarefa["campos"].pop("status", None)
            if "etiqueta_status" in campos:
                proprios["status"] = campos.pop("etiqueta_status")
        if proprios:
            campos["campos"] = tarefa.get("campos", {}) | proprios
        tarefa.update(campos)
        if ref:
            tarefa["ref_externa"] = ref
        if tarefa["status"] != "feito":
            tarefa.pop("conclusao", None)
        if tarefa.get("marco"):
            tarefa.pop("dias", None)
            tarefa.pop("hh", None)
        else:
            tarefa.pop("marco", None)
        if len(campos.get("pessoas", ())) == 1:
            tarefa.pop("pessoas")  # um só responsável fica em "pessoa", como no restante do quadro
        if ref:
            por_ref[ref] = tarefa
        if codigo:
            por_eap[codigo] = tarefa
        if valores.get("id"):
            por_id[valores["id"]] = tarefa
        if base:
            bases[tarefa["id"]] = base
        prontas.append((item, tarefa, codigo, valores))

    def resolver(referencia):
        achada = (por_id.get(referencia) or por_ref.get(f"id:{referencia}")
                  or por_eap.get(codigo_eap(referencia)) or por_ref.get(f"eap:{codigo_eap(referencia)}"))
        return achada["id"] if achada else None

    for item, tarefa, codigo, valores in prontas:
        if codigo:
            pai = por_eap.get(codigo.rpartition(".")[0]) if "." in codigo else None
            if pai:
                tarefa["pai"] = pai["id"]
            elif por == "tarefa" and "." in codigo and tarefa["id"] in originais:
                pass  # planilha exportada com filtro: a principal pode ter ficado de fora, mas continua no quadro
            else:
                tarefa.pop("pai", None)
                if "." in codigo:
                    item["avisos"].append(f"O nível {codigo.rpartition('.')[0]} não foi importado; entra como tarefa principal.")
        if valores.get("predecessoras"):
            vinculos, avisos = ler_vinculos(valores["predecessoras"], resolver)
            vinculos = {alvo: (tipo, lag) for alvo, tipo, lag in vinculos if alvo != tarefa["id"]}
            item["avisos"] += avisos
            tarefa.pop("tipos_vinculo", None)
            tarefa.pop("predecessoras", None)
            if vinculos:
                tarefa["predecessoras"] = sorted(vinculos)
                tipos = {k: {"tipo": tipo, "defasagem": lag} for k, (tipo, lag) in vinculos.items() if (tipo, lag) != ("TI", 0)}
                if tipos:
                    tarefa["tipos_vinculo"] = tipos

    # um subitem sempre fica no grupo da tarefa principal dele
    por_chave = {t["id"]: t for t in tarefas}
    for tarefa in tarefas:
        raiz, passos = tarefa, 0
        while raiz.get("pai") in por_chave and passos < len(tarefas):
            raiz, passos = por_chave[raiz["pai"]], passos + 1
        tarefa["grupo"] = raiz["grupo"]
    tarefas = novo["tarefas"] = calculo.consolidar_datas(tarefas)
    por_chave = {t["id"]: t for t in tarefas}
    nomes_grupos = {g["id"]: g["nome"] for g in novo["grupos"]}
    for item, tarefa, _, _ in prontas:
        original, tarefa = originais.get(tarefa["id"]), por_chave[tarefa["id"]]
        item["acao"] = "nova" if original is None else "igual" if sem_ref(original) == sem_ref(tarefa) else "atualizar"
        item["grupo"] = nomes_grupos[tarefa["grupo"]]
    # grupo criado só para uma linha que acabou dentro de outro grupo
    antigos, usados = {g["id"] for g in documento["grupos"]}, {t["grupo"] for t in tarefas}
    novo["grupos"] = [g for g in novo["grupos"] if g["id"] in antigos or g["id"] in usados]

    itens_base = []
    for item in calculo.instantaneo([t for t in tarefas if t["id"] in bases]):
        inicio, fim = bases[item["id"]]["inicio"].isoformat(), bases[item["id"]]["fim"].isoformat()
        itens_base.append(item | {"inicio": inicio, "fim": fim, "dias": calendario.dias_uteis(inicio, fim) or 1})
    return novo, relatorio, itens_base


def sem_ref(tarefa):
    """A tarefa sem a marca da planilha e sem campos vazios: guardar só isso não muda nada para quem usa o quadro."""
    limpa = {k: v for k, v in tarefa.items() if k != "ref_externa" and v not in (None, "", {}, [])}
    if "campos" in limpa:
        limpa["campos"] = {k: v for k, v in limpa["campos"].items() if v != ""}
    return limpa


def erro_json(mensagem, status=400):
    return JsonResponse({"erro": mensagem}, status=status)


def nome_do_arquivo(nome):
    return " ".join(re.sub(r"\.[A-Za-z]{3,4}$", "", nome or "").replace("_", " ").split())[:60] or "Importação"


def ler_destino(bruto, arquivo):
    """"" (primeiro grupo), "novo" (um grupo com o nome do arquivo) ou "grupo:<id>"."""
    if bruto == "novo":
        return "novo", nome_do_arquivo(arquivo)
    if bruto.startswith("grupo:"):
        return "grupo", bruto[6:]
    if bruto:
        raise ValidationError("Escolha de novo o grupo das tarefas.")
    return None


@never_cache
@login_required
@require_POST
def api_importar(request, quadro_id):
    """Prévia da importação; com `confirmar=1` e a revisão conferida, grava."""
    acesso = get_object_or_404(Quadro.objects.para(request.user), id=quadro_id)
    equipe = equipe_do_usuario(request.user, acesso.equipe_id)
    if not contexto_equipe(request, equipe)["planejador"]:
        return erro_json("Só o planejamento pode importar planilhas.", 403)
    arquivo = request.FILES.get("arquivo")
    if arquivo is None or arquivo.size > MAX_BYTES:
        return erro_json("Envie uma planilha CSV ou XLSX de até 5 MB.")
    try:
        abas, aba, linhas = ler_planilha(arquivo.read(), request.POST.get("aba"))
        if not linhas:
            raise ValidationError("A planilha está vazia.")
        campos = campos_do_quadro(acesso.documento)
        cabecalho = achar_cabecalho(linhas, campos)
        titulos = linhas[cabecalho]
        mapa = ler_mapa(request.POST["mapa"], len(titulos), campos) if request.POST.get("mapa") else sugerir_mapa(titulos, campos)
        novas = ler_novas(request.POST.get("novas"), len(titulos), mapa)
        chaves = chaves_possiveis(mapa, acesso.documento)
        por, modo = request.POST.get("chave") or None, request.POST.get("modo", "atualizar")
        if por == "auto":
            if not chaves:
                raise ValidationError("Escolha a coluna com o nome da tarefa.")
            por = chaves[0]
        if modo not in MODOS or (por and por not in chaves):
            raise ValidationError("Escolha de novo o que fazer com as tarefas que já existem.")
        destino = ler_destino(request.POST.get("destino", ""), arquivo.name)
    except ValidationError as erro:
        return erro_json(erro.messages[0])
    corpo = linhas[cabecalho + 1:]
    por_coluna = [[linha[i] for linha in corpo if i < len(linha) and linha[i]] for i in range(len(titulos))]
    nomes_no_quadro = {normalizar(c["nome"]) for c in (acesso.documento.get("layout") or {}).get("colunas", [])}
    resposta = {
        "amostras": [[re.sub(r"^(\d{4})-(\d\d)-(\d\d)$", r"\3/\2/\1", v)[:80] for v in dict.fromkeys(valores)][:3] for valores in por_coluna],
        "tipos": [tipo_da_coluna(valores) for valores in por_coluna],
        # já existem no quadro, mas são calculadas ou não recebem importação: não vale criar outra igual
        "calculadas": [i for i, titulo in enumerate(titulos) if i not in mapa.values() and normalizar(titulo) in nomes_no_quadro],
        "chaves": chaves, "chave": por or (chaves or [""])[0], "modo": modo, "novo_grupo": nome_do_arquivo(arquivo.name),
        "abas": abas, "aba": aba, "mapa": mapa, "campos": [[k, rotulo] for k, (rotulo, _) in campos.items()],
        "colunas": [titulo or f"Coluna {i + 1}" for i, titulo in enumerate(titulos)],
        "linhas": [], "totais": {}, "linha_base": 0, "erro_geral": "", "pessoas_fora": [], "criar_pessoas": False,
        "fora": [titulo for i, titulo in enumerate(titulos) if titulo and i not in mapa.values() and i not in novas],
    }
    if request.POST.get("analisar") == "1":  # só as colunas: a prévia vem depois do mapeamento
        return JsonResponse(resposta)
    if "nome" not in mapa and not (por and modo == "atualizar"):
        return JsonResponse(resposta | {"erro_geral": "Escolha a coluna com o nome da tarefa."})

    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, equipe.id, planejador=True, bloquear=True)
        quadro = get_object_or_404(equipe.quadros, id=quadro_id)
        if campos_do_quadro(quadro.documento).keys() != campos.keys():
            return erro_json("As colunas do quadro mudaram. Escolha a planilha de novo.", 409)
        pessoas = pessoas_da_equipe(equipe)
        gravando = request.POST.get("confirmar") == "1"
        if destino and destino[0] == "grupo" and destino[1] not in {g["id"] for g in quadro.documento["grupos"]}:
            return erro_json("O grupo escolhido não existe mais. Escolha outro.", 409)
        fora = pessoas_fora(linhas, cabecalho, mapa, pessoas)
        criar = request.POST.get("criar_pessoas") == "1" and 0 < len(fora) <= MAX_PESSOAS_NOVAS
        resposta |= {"pessoas_fora": fora, "criar_pessoas": criar}
        # na prévia as pessoas são provisórias; na gravação, o cadastro só acontece depois de tudo conferido
        provisorias = {str(uuid4()): nome for nome in fora} if criar else {}
        pessoas = [*pessoas, *({"id": k, "nome": nome} for k, nome in provisorias.items())]
        try:
            documento, extras = acrescentar_colunas(quadro.documento, titulos, corpo, novas) if novas else (quadro.documento, {})
            novo, relatorio, itens_base = planejar(documento, linhas, cabecalho, mapa | extras, pessoas, calendario_da_equipe(equipe),
                                                   set(quadro.vinculos_avanco.values_list("tarefa_id", flat=True)), por, modo, destino)
        except ValidationError as erro:
            return erro_json(erro.messages[0])
        totais = {acao: sum(i["acao"] == acao for i in relatorio) for acao in ("nova", "atualizar", "igual", "erro", *(("pular",) if modo == "pular" else ()))}
        ultima = quadro.linhas_base.first()
        criar_base = bool(itens_base) and (ultima is None or ultima.itens != itens_base)
        resposta |= {"linhas": relatorio, "totais": totais, "revisao": quadro.revisao, "linha_base": len(itens_base) if criar_base else 0}
        try:
            validado = validar_documento(novo, {p["id"] for p in pessoas})
            verificar_limites(quadro.documento, validado)
            if len(json.dumps(validado)) > 1_800_000:
                raise ValidationError("O quadro ficaria grande demais. Divida a planilha em mais de um quadro.")
        except ValidationError as erro:
            resposta["erro_geral"] = erro.messages[0]
        if not gravando:
            return JsonResponse(resposta)
        if resposta["erro_geral"]:
            return erro_json(resposta["erro_geral"])
        if request.POST.get("revisao") != str(quadro.revisao):
            return JsonResponse(resposta | {"erro": "O quadro mudou depois da prévia. Confira de novo antes de importar."}, status=409)
        if provisorias:
            usados = {pessoa for t in validado["tarefas"] for pessoa in responsaveis_da_tarefa(t)}
            reais = {k: str(cadastrar_sem_acesso(equipe, request.user, nome).id) for k, nome in provisorias.items() if k in usados}
            for t in validado["tarefas"]:
                t["pessoa"] = reais.get(t["pessoa"], t["pessoa"])
                if "pessoas" in t:
                    t["pessoas"] = [reais.get(p, p) for p in t["pessoas"]]
            pessoas = pessoas_da_equipe(equipe)
        nomes = {p["id"]: p["nome"] for p in pessoas}
        if totais["nova"] or totais["atualizar"]:
            salvar_documento(quadro, validado, request.user, nomes, importacao=True)
        if criar_base:
            LinhaBase.objects.create(
                quadro=quadro, versao=ultima.versao + 1 if ultima else 1, motivo=f"Importada de {arquivo.name}"[:240],
                autor=request.user, autor_nome=nomes.get(str(request.user.id), request.user.first_name)[:60], itens=itens_base,
            )
    return JsonResponse(resposta | {"revisao": quadro.revisao}, status=201)
