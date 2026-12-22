"""Importação de CSV/XLSX para um quadro: mapeamento, prévia e gravação.

Cada linha tem uma chave estável (ID externo, código EAP ou grupo + nome) guardada em `ref_externa`;
reimportar atualiza a mesma tarefa. Célula vazia nunca apaga o valor atual, e o que não foi encontrado
(predecessora, pessoa, nível acima) vira aviso: nada é inventado.
"""
import json
import re
from copy import deepcopy
from datetime import date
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
from .documentos import MAX_DIAS, MAX_RESPONSAVEIS, texto, validar_documento
from .feriados import calendario_da_equipe
from .models import LinhaBase, Quadro
from .planilhas import MAX_BYTES, MAX_LINHAS, ler_data, ler_numero, ler_planilha, normalizar
from .quadros import salvar_documento
from .views import contexto_equipe, equipe_do_usuario, pessoas_da_equipe
from .status import cancelada

# campo: (rótulo, títulos de coluna reconhecidos, já normalizados)
CAMPOS = {
    "nome": ("Nome da tarefa", ("nome", "nome da tarefa", "tarefa", "atividade", "descricao", "titulo", "task name")),
    "id": ("ID externo", ("id", "id externo", "id exclusivo", "identificador", "codigo", "unique id")),
    "eap": ("Código EAP", ("eap", "codigo eap", "edt", "wbs", "item", "codigo da eap", "numero da estrutura de topicos")),
    "grupo": ("Grupo", ("grupo", "fase", "etapa", "disciplina")),
    "responsaveis": ("Responsáveis", ("responsavel", "responsaveis", "nomes dos recursos", "recursos", "resource names")),
    "status": ("Status", ("status", "situacao", "estado")),
    "inicio": ("Início", ("inicio", "inicio atual", "data de inicio", "inicio planejado", "start")),
    "fim": ("Término", ("fim", "termino", "termino atual", "data de termino", "termino planejado", "conclusao", "finish")),
    "prazo": ("Prazo", ("prazo", "data limite", "deadline")),
    "dias": ("Duração (dias úteis)", ("duracao", "duracao dias uteis", "dias", "dias uteis", "duration")),
    "avanco": ("Avanço (%)", ("avanco", "% avanco", "avanco %", "% concluida", "% concluido", "% real", "avanco real", "avanco fisico", "% complete")),
    "hh": ("Horas planejadas", ("hh", "horas", "horas planejadas", "hh planejado", "hh plano", "trabalho", "work")),
    "peso": ("Peso", ("peso",)),
    "predecessoras": ("Predecessoras", ("predecessoras", "predecessora", "antecessoras", "predecessors")),
    "base_inicio": ("Início da linha de base", ("inicio baseline", "inicio da linha de base", "inicio lb", "baseline start", "inicio base")),
    "base_fim": ("Término da linha de base", ("termino baseline", "termino da linha de base", "termino lb", "baseline finish", "fim baseline", "termino base")),
}
STATUS = {
    "nao": ("nao iniciado", "nao iniciada", "a fazer", "pendente", "not started"),
    "andamento": ("em andamento", "andamento", "iniciado", "iniciada", "em execucao", "in progress"),
    "parado": ("parado", "parada", "impedido", "impedida", "bloqueado", "bloqueada", "aguardando"),
    "feito": ("feito", "feita", "concluido", "concluida", "finalizado", "finalizada", "done", "completed"),
    "verificacao": ("em verificacao", "verificacao", "em revisao"),
    "aprovacao": ("aguardando aprovacao", "em aprovacao", "aprovacao"),
    "correcao": ("em correcao", "correcao"),
    "cancelado": ("cancelado", "cancelada", "cancelled", "canceled"),
}
STATUS_POR_NOME = {nome: chave for chave, nomes in STATUS.items() for nome in nomes}
TIPOS = {"FS": "TI", "SS": "II", "FF": "TT", "SF": "IT"}
VINCULO = re.compile(r"(?P<ref>.+?)\s*(?P<tipo>TI|II|TT|IT|FS|SS|FF|SF)\s*(?:(?P<lag>[+-]\s*\d+)\s*(?:d|dias?)?)?", re.IGNORECASE)
CORES = ("azul", "roxo", "verde", "laranja", "rosa", "grafite")


def achar_cabecalho(linhas):
    """Linha com mais títulos conhecidos entre as 20 primeiras; sem nenhum, a primeira preenchida."""
    conhecidos = {nome for _, nomes in CAMPOS.values() for nome in nomes}
    pontos = [sum(normalizar(v) in conhecidos for v in linha) for linha in linhas[:20]]
    if pontos and max(pontos):
        return pontos.index(max(pontos))
    return next((i for i, linha in enumerate(linhas[:20]) if any(linha)), 0)


def sugerir_mapa(titulos):
    normais, mapa = [normalizar(titulo) for titulo in titulos], {}
    for campo, (_, nomes) in CAMPOS.items():
        coluna = next((normais.index(nome) for nome in nomes if nome in normais and normais.index(nome) not in mapa.values()), None)
        if coluna is not None:
            mapa[campo] = coluna
    return mapa


def ler_mapa(bruto, total):
    """{campo: índice da coluna} vindo do cliente."""
    try:
        mapa = json.loads(bruto)
    except ValueError:
        mapa = None
    if not isinstance(mapa, dict) or any(k not in CAMPOS or type(v) is not int or not 0 <= v < total for k, v in mapa.items()):
        raise ValidationError("O mapeamento das colunas é inválido.")
    if len(set(mapa.values())) != len(mapa):
        raise ValidationError("Cada coluna da planilha só pode ser usada em um campo.")
    return mapa


def codigo_eap(valor):
    # o Excel guarda "1.1" como número, que chega aqui como "1,1"
    return re.sub(r"\.+$", "", valor.replace(",", ".").replace(" ", ""))


def ler_linha(valores, atual, pessoas, calendario):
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

    nome = tentar("nome", lambda v: texto(v, 120, "O nome"))
    if nome:
        campos["nome"] = nome
    elif not valores.get("nome"):
        erros.append("Falta o nome da tarefa.")
    for campo in ("inicio", "fim", "prazo"):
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
    if avanco is not None:
        campos["avanco"] = avanco
    if valores.get("status"):
        status = STATUS_POR_NOME.get(normalizar(valores["status"]))
        if status:
            campos["status"] = status
        else:
            erros.append(f"Status desconhecido: “{valores['status'][:40]}”.")
    elif avanco == 100 and not cancelada(atual or {}):
        campos["status"] = "feito"
    elif avanco and (atual or {}).get("status", "nao") == "nao":
        campos["status"] = "andamento"

    if campos.get("marco"):
        if campos.pop("hh", None):
            avisos.append("Marco não tem horas planejadas: o valor foi ignorado.")
        if data := campos.get("fim") or campos.get("inicio"):
            campos["inicio"] = campos["fim"] = data
    inicio, fim = (campos.get(k) or (atual or {}).get(k, "") for k in ("inicio", "fim"))
    if "inicio" in campos and "fim" not in campos and dias:
        fim = campos["fim"] = calendario.ultimo_dia_util(calendario.dia_util(date.fromisoformat(inicio)), dias).isoformat()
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
        for parte in re.split(r"[;,/]", valores["responsaveis"]):
            procurada = normalizar(re.sub(r"\[.*?\]", "", parte))  # "Ana[50%]" do MS Project
            iguais = [p["id"] for p in pessoas if normalizar(p["nome"]) == procurada]
            if not procurada:
                continue
            if len(iguais) == 1:
                achadas.append(iguais[0])
            else:
                avisos.append(f"Pessoa {'repetida na' if iguais else 'fora da'} equipe: “{parte.strip()[:40]}”.")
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


def planejar(documento, linhas, cabecalho, mapa, pessoas, calendario):
    """Aplica as linhas válidas sobre uma cópia do documento.

    Devolve (novo documento, relatório por linha, itens da linha de base importada).
    """
    novo = deepcopy(documento)
    tarefas = novo["tarefas"]
    por_ref = {t["ref_externa"]: t for t in tarefas if t.get("ref_externa")}
    grupos = {normalizar(g["nome"]): g for g in novo["grupos"]}
    relatorio, aceitas, vistas, bases = [], [], {}, {}
    por_nome = "id" not in mapa and "eap" not in mapa

    for indice in range(cabecalho + 1, len(linhas)):
        linha = linhas[indice]
        valores = {campo: linha[coluna] if coluna < len(linha) else "" for campo, coluna in mapa.items()}
        if not any(valores.values()):
            continue
        codigo = codigo_eap(valores.get("eap", ""))
        item = {"linha": indice + 1, "eap": codigo, "nome": valores.get("nome", "")[:120], "grupo": "", "acao": "erro", "erros": [], "avisos": []}
        relatorio.append(item)
        nome_grupo = valores.get("grupo") or novo["grupos"][0]["nome"]
        if valores.get("id"):
            ref = f"id:{valores['id']}"
        elif codigo:
            ref = f"eap:{codigo}"
        elif por_nome:
            ref = f"nome:{normalizar(nome_grupo)}/{normalizar(valores.get('nome', ''))}"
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
        if atual is None and por_nome:
            iguais = [t for t in tarefas if not t.get("ref_externa") and normalizar(t["nome"]) == normalizar(valores.get("nome", ""))
                      and any(g["id"] == t["grupo"] and normalizar(g["nome"]) == normalizar(nome_grupo) for g in novo["grupos"])]
            atual = iguais[0] if len(iguais) == 1 else None
        try:
            nome_grupo = texto(nome_grupo, 120, "O nome do grupo")
            campos, base, item["avisos"] = ler_linha(valores, atual, pessoas, calendario)
        except ValidationError as erro:
            item["erros"] += erro.messages
            continue
        aceitas.append((item, ref, codigo, valores, atual, nome_grupo, campos, base))

    if len(relatorio) > MAX_LINHAS:
        raise ValidationError(f"Importe até {MAX_LINHAS} linhas por vez.")

    originais = {t["id"]: deepcopy(t) for t in tarefas}
    por_eap, por_id = {}, {}
    prontas = []
    for item, ref, codigo, valores, atual, nome_grupo, campos, base in aceitas:
        tarefa = atual
        if tarefa is None or valores.get("grupo"):
            grupo = grupos.get(normalizar(nome_grupo))
            if grupo is None:
                grupo = {"id": f"g{uuid4().hex[:12]}", "nome": nome_grupo, "cor": CORES[len(novo["grupos"]) % len(CORES)]}
                novo["grupos"].append(grupo)
                grupos[normalizar(nome_grupo)] = grupo
            campos["grupo"] = grupo["id"]
        if tarefa is None:
            tarefa = {"id": f"t{uuid4().hex[:16]}", "status": "nao", "pessoa": "", "inicio": "", "fim": "", "prazo": ""}
            tarefas.append(tarefa)
        tarefa.update(campos, ref_externa=ref)
        if tarefa.get("marco"):
            tarefa.pop("dias", None)
            tarefa.pop("hh", None)
        else:
            tarefa.pop("marco", None)
        if len(campos.get("pessoas", ())) == 1:
            tarefa.pop("pessoas")  # um só responsável fica em "pessoa", como no restante do quadro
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
        item["acao"] = "nova" if original is None else "igual" if original == tarefa else "atualizar"
        item["grupo"] = nomes_grupos[tarefa["grupo"]]
    # grupo criado só para uma linha que acabou dentro de outro grupo
    antigos, usados = {g["id"] for g in documento["grupos"]}, {t["grupo"] for t in tarefas}
    novo["grupos"] = [g for g in novo["grupos"] if g["id"] in antigos or g["id"] in usados]

    itens_base = []
    for item in calculo.instantaneo([t for t in tarefas if t["id"] in bases]):
        inicio, fim = bases[item["id"]]["inicio"].isoformat(), bases[item["id"]]["fim"].isoformat()
        itens_base.append(item | {"inicio": inicio, "fim": fim, "dias": calendario.dias_uteis(inicio, fim) or 1})
    return novo, relatorio, itens_base


def erro_json(mensagem, status=400):
    return JsonResponse({"erro": mensagem}, status=status)


@never_cache
@login_required
@require_POST
def api_importar(request, quadro_id):
    """Prévia da importação; com `confirmar=1` e a revisão conferida, grava."""
    acesso = get_object_or_404(Quadro.objects.filter(equipe__membros__pessoa=request.user).only("equipe_id"), id=quadro_id)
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
        cabecalho = achar_cabecalho(linhas)
        titulos = linhas[cabecalho]
        mapa = ler_mapa(request.POST["mapa"], len(titulos)) if request.POST.get("mapa") else sugerir_mapa(titulos)
    except ValidationError as erro:
        return erro_json(erro.messages[0])
    resposta = {
        "abas": abas, "aba": aba, "mapa": mapa, "campos": [[k, rotulo] for k, (rotulo, _) in CAMPOS.items()],
        "colunas": [titulo or f"Coluna {i + 1}" for i, titulo in enumerate(titulos)],
        "linhas": [], "totais": {}, "linha_base": 0, "erro_geral": "",
    }
    if "nome" not in mapa:
        return JsonResponse(resposta | {"erro_geral": "Escolha a coluna com o nome da tarefa."})

    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, equipe.id, planejador=True, bloquear=True)
        quadro = get_object_or_404(equipe.quadros, id=quadro_id)
        pessoas = pessoas_da_equipe(equipe)
        try:
            novo, relatorio, itens_base = planejar(quadro.documento, linhas, cabecalho, mapa, pessoas, calendario_da_equipe(equipe))
        except ValidationError as erro:
            return erro_json(erro.messages[0])
        totais = {acao: sum(i["acao"] == acao for i in relatorio) for acao in ("nova", "atualizar", "igual", "erro")}
        ultima = quadro.linhas_base.first()
        criar_base = bool(itens_base) and (ultima is None or ultima.itens != itens_base)
        resposta |= {"linhas": relatorio, "totais": totais, "revisao": quadro.revisao, "linha_base": len(itens_base) if criar_base else 0}
        try:
            validado = validar_documento(novo, {p["id"] for p in pessoas})
            if len(json.dumps(validado)) > 1_800_000:
                raise ValidationError("O quadro ficaria grande demais. Divida a planilha em mais de um quadro.")
        except ValidationError as erro:
            resposta["erro_geral"] = erro.messages[0]
        if request.POST.get("confirmar") != "1":
            return JsonResponse(resposta)
        if resposta["erro_geral"]:
            return erro_json(resposta["erro_geral"])
        if request.POST.get("revisao") != str(quadro.revisao):
            return JsonResponse(resposta | {"erro": "O quadro mudou depois da prévia. Confira de novo antes de importar."}, status=409)
        nomes = {p["id"]: p["nome"] for p in pessoas}
        if totais["nova"] or totais["atualizar"]:
            salvar_documento(quadro, validado, request.user, nomes)
        if criar_base:
            LinhaBase.objects.create(
                quadro=quadro, versao=ultima.versao + 1 if ultima else 1, motivo=f"Importada de {arquivo.name}"[:240],
                autor=request.user, autor_nome=nomes.get(str(request.user.id), request.user.first_name)[:60], itens=itens_base,
            )
    return JsonResponse(resposta | {"revisao": quadro.revisao}, status=201)
