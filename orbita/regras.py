"""Automações do quadro: quando isto acontece, se a tarefa atende a isto, então faz aquilo.

Aqui só há funções sobre o documento, sem banco. Quem guarda as regras, roda as de data e de horário e responde à tela é
orbita.automacoes; quem chama a cada gravação é orbita.quadros.

Uma automação pode disparar outra, mas cada uma roda no máximo uma vez por tarefa em cada gravação, e tarefas criadas por
automações não disparam nada: assim nenhuma combinação de regras fica em ciclo. Se uma ação não couber (limite do Kanban,
níveis de subitens), nada daquela regra é aplicado e a falha fica no histórico dela; a edição da pessoa nunca é barrada.

As ações de FORA mexem em outro quadro da mesma área. O motor guarda em `fora` como cada um deles fica, e quem chamou grava.
O que é criado ou movido para lá não dispara nada, mas uma coluna mudada lá pode disparar as regras de lá (ver
orbita.automacoes.gravar_fora). `bloqueados` são os quadros por onde essa corrente já passou: mudá-los de novo é recusado.
"""
import unicodedata
from calendar import monthrange
from collections import defaultdict
from datetime import date, timedelta
from uuid import uuid4

from django.core.exceptions import ValidationError

from .avanco import descendentes
from .documentos import MAX_NIVEIS, MAX_RESPONSAVEIS, responsaveis_da_tarefa, texto
from .entre_quadros import colunas_de, planejar, retirar
from .kanban import verificar_limites
from .recorrencia import COLUNAS_ZERADAS
from .status import ORDEM_ETIQUETAS, ORDEM_PRIORIDADES, STATUS, ao_nascer, coluna_status, configuracao_status, encerrada, etiqueta, operacional
from .validacao import data_opcional

ESCOLHA, TEXTO, NUMERO, DATA = "escolha", "texto", "numero", "data"
TIPOS = {
    "status": ESCOLHA, "prioridade": ESCOLHA, "lista": ESCOLHA, "check": ESCOLHA, "pessoa": ESCOLHA, "prazo": DATA,
    "texto": TEXTO, "longo": TEXTO, "tags": TEXTO, "telefone": TEXTO, "email": TEXTO, "local": TEXTO, "link": TEXTO,
    "numero": NUMERO, "avaliacao": NUMERO,
}
NAO_DEFINE = {"tags", "telefone", "email", "local", "link"}  # têm formato próprio: servem de gatilho e de condição, não de ação
SEM_VALOR = {"vazio", "preenchido", "hoje", "semana", "atrasado"}
OPERADORES = {
    ESCOLHA: {"igual", "diferente", "vazio", "preenchido"},
    TEXTO: {"contem", "exclui", "igual", "diferente", "vazio", "preenchido"},
    NUMERO: {"igual", "diferente", "maior", "menor", "vazio", "preenchido"},
    DATA: {"igual", "diferente", "maior", "menor", "hoje", "semana", "atrasado", "vazio", "preenchido"},
}
NOMES_OPERADOR = {
    "igual": "for", "diferente": "não for", "contem": "tiver", "exclui": "não tiver", "maior": "for maior que", "menor": "for menor que",
    "hoje": "for hoje", "semana": "for nos próximos 7 dias", "atrasado": "estiver em atraso", "vazio": "estiver vazio", "preenchido": "estiver preenchido",
}
DE_EVENTO, DE_DATA = ("muda", "criada", "atribuida", "subitens"), ("prazo", "agenda")
NIVEIS = ("principal", "subitem")
DIAS_SEMANA = ("segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo")
PAPEIS = {"responsaveis": "os responsáveis", "planejamento": "quem planeja"}
FORA = ("criar_fora", "mover_fora", "ligadas")
MAX_SE = MAX_ENTAO = 5
MAX_COLUNAS = 80
MAX_DIAS = 60
MAX_NASCIDAS = 300
RODADAS = 5
FOLGA = 2  # dias em que uma regra de data ainda roda, se o servidor esteve fora do ar


# ---------------------------------------------------------------- o que existe no quadro
def opcoes_da_coluna(coluna, pessoas=()):
    """[[valor, nome, cor]] de uma coluna de escolha."""
    tipo = coluna["tipo"]
    if tipo == "check":
        return [["sim", "Marcado", ""], ["", "Desmarcado", ""]]
    if tipo == "pessoa":
        return [[chave, nome, ""] for chave, nome in dict(pessoas).items()]
    nomes, cores = coluna.get("opcoes") or (), coluna.get("cores", ())
    if tipo == "lista":
        return [[nome, nome, cor] for nome, cor in zip(nomes, [*cores, *[""] * len(nomes)])]
    base = ORDEM_ETIQUETAS if tipo == "status" else ORDEM_PRIORIDADES
    chaves = (*base, *coluna.get("extras", ()))
    rotulos = {k: STATUS.get(k, k) for k in chaves} | dict(zip(chaves, nomes))
    tons = dict(zip(chaves, cores))
    return [[k, rotulos[k], tons.get(k, "")] for k in coluna.get("ordem", chaves)]


def campos(documento, pessoas):
    """{campo: {nome, tipo, opcoes, define}}: o que pode ser gatilho, condição e ação neste quadro. `pessoas`: {id: nome}."""
    status = configuracao_status(documento)
    colunas = (documento.get("layout") or {}).get("colunas", ())
    saida = {
        "status": {"nome": "Status", "tipo": ESCOLHA, "define": True, "opcoes": [[k, nome, status["cores_status"].get(k, "")] for k, nome in status["status"].items()]},
        "grupo": {"nome": "Grupo", "tipo": ESCOLHA, "define": False, "opcoes": [[g["id"], g["nome"], ""] for g in documento["grupos"]]},
        "pessoa": {"nome": "Responsável", "tipo": ESCOLHA, "define": False, "opcoes": [[chave, nome, ""] for chave, nome in pessoas.items()]},
        "prazo": {"nome": "Prazo", "tipo": DATA, "define": True},
        "inicio": {"nome": "Início", "tipo": DATA, "define": False},
        "fim": {"nome": "Término", "tipo": DATA, "define": False},
        "nome": {"nome": "Nome da tarefa", "tipo": TEXTO, "define": False},
    }
    for coluna in colunas:
        chave = coluna["id"]
        if chave in saida:
            saida[chave]["nome"] = coluna["nome"]
        elif chave == "avanco":
            saida[chave] = {"nome": coluna["nome"], "tipo": NUMERO, "define": True}
        elif tipo := TIPOS.get(coluna["tipo"]):
            saida[chave] = {"nome": coluna["nome"], "tipo": tipo, "define": coluna["tipo"] not in NAO_DEFINE, "coluna": coluna["tipo"]}
            if tipo == ESCOLHA:
                saida[chave]["opcoes"] = opcoes_da_coluna(coluna, pessoas)
    return saida


def rotulo(campo, valor):
    return next((nome for chave, nome, _ in campo.get("opcoes", ()) if chave == valor), valor) or "vazio"


def valores(tarefa, campo):
    if campo == "status":
        return [etiqueta(tarefa)]
    if campo == "pessoa":
        return responsaveis_da_tarefa(tarefa)
    valor = tarefa.get(campo) if campo in ("grupo", "prazo", "inicio", "fim", "nome", "avanco") else tarefa.get("campos", {}).get(campo)
    return [] if valor in (None, "") else [str(valor)]


# ---------------------------------------------------------------- conferir uma regra
def _inteiro(valor, minimo, maximo, nome):
    if type(valor) is not int or not minimo <= valor <= maximo:
        raise ValidationError(f"{nome}: use um número de {minimo} a {maximo}.")
    return valor


def _campo(chave, existentes):
    if not isinstance(chave, str) or not chave:
        raise ValidationError("Escolha a coluna.")
    if chave not in existentes:
        raise ValidationError("Uma coluna usada nesta automação não existe mais no quadro.")
    return existentes[chave]


def _opcao(valor, campo):
    if not isinstance(valor, str) or valor not in [o[0] for o in campo["opcoes"]]:
        raise ValidationError(f"Escolha uma opção de {campo['nome']} que exista no quadro." if valor else f"Escolha uma opção de {campo['nome']}.")
    return valor


def _valor(valor, campo, *, vazio=False):
    """O valor conferido para comparar ou gravar no campo."""
    if vazio and valor == "":
        return ""
    if campo["tipo"] == ESCOLHA:
        return _opcao(valor, campo)
    if campo["tipo"] == DATA:
        if not (data := data_opcional(valor)):
            raise ValidationError(f"Informe a data de {campo['nome']}.")
        return data
    limpo = texto(valor, 200, campo["nome"])
    if campo["tipo"] == NUMERO and _numero(limpo) is None:
        raise ValidationError(f"{campo['nome']}: informe um número.")
    return limpo


def _quando(quando, existentes, pessoas):
    if not isinstance(quando, dict) or quando.get("tipo") not in (*DE_EVENTO, *DE_DATA):
        raise ValidationError("Escolha quando a automação roda.")
    tipo = quando["tipo"]
    limpo = {"tipo": tipo}
    if tipo == "muda":
        campo = _campo(quando.get("campo"), existentes)
        limpo["campo"] = quando["campo"]
        if "valor" in quando and campo["tipo"] == ESCOLHA:
            limpo["valor"] = _opcao(quando["valor"], campo)
        if "de" in quando and campo["tipo"] == ESCOLHA:
            limpo["de"] = _opcao(quando["de"], campo)
            if limpo["de"] == limpo.get("valor"):
                raise ValidationError(f"{campo['nome']}: escolha dois valores diferentes.")
    elif tipo == "atribuida" and quando.get("pessoa"):
        if quando["pessoa"] not in pessoas:
            raise ValidationError("A pessoa usada nesta automação não faz mais parte da equipe.")
        limpo["pessoa"] = quando["pessoa"]
    elif tipo == "prazo":
        if _campo(quando.get("campo"), existentes)["tipo"] != DATA:
            raise ValidationError("Escolha uma coluna de data.")
        limpo |= {"campo": quando["campo"], "dias": _inteiro(quando.get("dias"), -MAX_DIAS, MAX_DIAS, "Dias"), "hora": _inteiro(quando.get("hora", 8), 0, 23, "Hora")}
    elif tipo == "agenda":
        if quando.get("cada") not in ("dia", "util", "semana", "mes"):
            raise ValidationError("Escolha de quanto em quanto tempo a automação roda.")
        limpo |= {"cada": quando["cada"], "hora": _inteiro(quando.get("hora", 8), 0, 23, "Hora")}
        if quando["cada"] in ("semana", "mes"):
            limpo["dia"] = _inteiro(quando.get("dia"), *((0, 6, "Dia da semana") if quando["cada"] == "semana" else (1, 31, "Dia do mês")))
    if tipo not in ("agenda", "subitens") and quando.get("nivel") in NIVEIS:
        limpo["nivel"] = quando["nivel"]
    return limpo


def _condicao(regra, existentes):
    campo = _campo(regra.get("campo") if isinstance(regra, dict) else None, existentes)
    op = regra.get("op")
    if op not in OPERADORES[campo["tipo"]]:
        raise ValidationError(f"Escolha a condição de {campo['nome']}.")
    return {"campo": regra["campo"], "op": op} | ({} if op in SEM_VALOR else {"valor": _valor(regra.get("valor"), campo)})


def _definir(acao, existentes):
    """{campo, valor} de uma ação que muda uma coluna de `existentes`."""
    campo = _campo(acao.get("campo"), existentes)
    if not campo["define"] or campo["tipo"] == DATA:
        raise ValidationError(f"Uma automação não pode preencher {campo['nome']} assim.")
    valor = _valor(acao.get("valor", ""), campo, vazio=acao["campo"] != "status")
    if valor and (acao["campo"] == "avanco" or campo.get("coluna") == "avaliacao"):
        limite = 100 if acao["campo"] == "avanco" else 5
        if not valor.isdecimal() or int(valor) > limite:
            raise ValidationError(f"{campo['nome']}: use um número inteiro de 0 a {limite}.")
    return {"campo": acao["campo"], "valor": valor}


def _acao(acao, existentes, grupos, pessoas, com_tarefa, outros):
    tipo = acao.get("tipo") if isinstance(acao, dict) else None
    if tipo not in (("campo", "mover", "pessoa", "data", "subitem", "criar", "avisar", *FORA) if com_tarefa else ("criar", "avisar", "criar_fora")):
        raise ValidationError("Escolha o que a automação faz.")
    destino = {}
    if tipo in FORA:
        if not acao.get("quadro"):
            raise ValidationError("Escolha o outro quadro.")
        vizinho = outros(acao["quadro"]) if outros and isinstance(acao["quadro"], str) else None
        if vizinho is None:
            raise ValidationError("O outro quadro usado nesta automação não está mais disponível, ou quem a salvou não pode editá-lo.")
        destino = {"quadro": acao["quadro"]}
        if tipo == "ligadas":
            return {"tipo": tipo} | destino | _definir(acao, vizinho["campos"])
        grupos = {o[0] for o in vizinho["campos"]["grupo"]["opcoes"]}

    def pessoa(obrigatoria):
        chave = acao.get("pessoa", "")
        if chave == "" and not obrigatoria:
            return ""
        if chave not in pessoas:
            raise ValidationError("A pessoa usada nesta automação não faz mais parte da equipe." if chave else "Escolha a pessoa.")
        return chave

    def grupo():
        if acao.get("grupo") not in grupos:
            raise ValidationError("Um grupo usado nesta automação não existe mais no quadro." if acao.get("grupo") else "Escolha o grupo.")
        return acao["grupo"]

    if tipo == "campo":
        return {"tipo": tipo} | _definir(acao, existentes)
    if tipo in ("mover", "mover_fora"):
        return {"tipo": tipo} | destino | {"grupo": grupo()}
    if tipo == "pessoa":
        modo = acao.get("modo", "trocar")
        if modo not in ("trocar", "somar", "tirar"):
            raise ValidationError("Escolha como atribuir a tarefa.")
        return {"tipo": tipo, "modo": modo} | ({} if modo == "tirar" else {"pessoa": pessoa(True)})
    if tipo == "data":
        campo = _campo(acao.get("campo"), existentes)
        if not campo["define"] or campo["tipo"] != DATA:
            raise ValidationError("Escolha uma coluna de data.")
        return {"tipo": tipo, "campo": acao["campo"], "dias": _inteiro(acao.get("dias"), 0, 366, "Dias"), "uteis": acao.get("uteis") is True}
    if tipo == "avisar":
        quem = acao.get("quem")
        if not isinstance(quem, list) or not quem or len(quem) > 20:
            raise ValidationError("Escolha quem recebe o aviso.")
        if any(not isinstance(q, str) or (q not in PAPEIS and q not in pessoas) for q in quem):
            raise ValidationError("A pessoa usada nesta automação não faz mais parte da equipe.")
        if not com_tarefa and "responsaveis" in quem:
            raise ValidationError("Uma automação por horário não tem tarefa: escolha as pessoas que recebem o aviso.")
        mensagem = acao.get("texto", "")
        if not mensagem and not com_tarefa:
            raise ValidationError("Escreva o aviso.")
        return {"tipo": tipo, "quem": list(dict.fromkeys(quem))} | ({"texto": texto(mensagem, 200, "Aviso")} if mensagem else {})
    novo = {"tipo": tipo, "nome": texto(acao.get("nome"), 120, "Nome da tarefa"), "pessoa": pessoa(False)}
    if tipo == "criar_fora":
        return novo | destino | {"grupo": grupo(), "levar": com_tarefa and acao.get("levar") is True}
    return novo | ({"grupo": grupo()} if tipo == "criar" else {})


def validar(regra, existentes, pessoas, outros=None):
    """A regra conferida contra o quadro como está agora; ValidationError diz o que ajustar.

    `outros`: função que recebe o id de outro quadro e devolve {nome, campos, ...}, ou None se a regra não pode usá-lo.
    """
    if not isinstance(regra, dict) or not isinstance(regra.get("se", []), list) or not isinstance(regra.get("entao"), list):
        raise ValidationError("A automação enviada é inválida.")
    quando, grupos = _quando(regra.get("quando"), existentes, pessoas), {o[0] for o in existentes["grupo"]["opcoes"]}
    com_tarefa = quando["tipo"] != "agenda"
    if len(regra.get("se", [])) > (MAX_SE if com_tarefa else 0):
        raise ValidationError(f"Use até {MAX_SE} condições." if com_tarefa else "Uma automação por horário não tem condições.")
    if not 1 <= len(regra["entao"]) <= MAX_ENTAO:
        raise ValidationError(f"Escolha de 1 a {MAX_ENTAO} ações.")
    entao = [_acao(a, existentes, grupos, pessoas, com_tarefa, outros) for a in regra["entao"]]
    if any(a["tipo"] == "mover_fora" for a in entao[:-1]):
        raise ValidationError("Mover para outro quadro precisa ser a última ação: depois dela a tarefa não está mais aqui.")
    return {"quando": quando, "se": [_condicao(c, existentes) for c in regra.get("se", [])], "entao": entao}


# ---------------------------------------------------------------- a regra em palavras
def _quantos(n, util=False):
    return f"{n} {'dia' if n == 1 else 'dias'}{(' útil' if n == 1 else ' úteis') if util else ''}"


def frase_quando(q, existentes, pessoas):
    tipo, nivel = q["tipo"], {"principal": " (só tarefas principais)", "subitem": " (só subitens)"}.get(q.get("nivel"), "")
    if tipo == "muda":
        campo = existentes[q["campo"]]
        if q["campo"] == "grupo":
            sair, ir = f"sair do grupo {rotulo(campo, q['de'])}" if "de" in q else "", f"for para o grupo {rotulo(campo, q['valor'])}" if "valor" in q else ""
            return "a tarefa " + (" e ".join(filter(None, (sair, ir))) or "mudar de grupo") + nivel
        return f"{campo['nome']} mudar" + (f" de {rotulo(campo, q['de'])}" if "de" in q else "") + (f" para {rotulo(campo, q['valor'])}" if "valor" in q else "") + nivel
    if tipo == "criada":
        return "uma tarefa for criada" + nivel
    if tipo == "atribuida":
        return f"{pessoas[q['pessoa']] if 'pessoa' in q else 'alguém'} receber a tarefa" + nivel
    if tipo == "subitens":
        return "todos os subitens forem concluídos"
    if tipo == "prazo":
        nome, dias = existentes[q["campo"]]["nome"], q["dias"]
        return (f"chegar o dia de {nome}" if not dias else f"{'faltar' if dias == -1 else 'faltarem'} {_quantos(-dias)} para {nome}" if dias < 0
                else f"{'passar' if dias == 1 else 'passarem'} {_quantos(dias)} de {nome}") + nivel
    cada = {"dia": "todo dia", "util": "todo dia útil", "semana": f"{'todo' if q.get('dia', 0) > 4 else 'toda'} {DIAS_SEMANA[q.get('dia', 0) % 7]}", "mes": f"todo dia {q.get('dia')}"}[q["cada"]]
    return f"{cada}, às {q['hora']}h"


def frase_condicao(c, existentes):
    campo, valor = existentes[c["campo"]], c.get("valor")
    if campo["tipo"] == DATA and valor:
        valor = f"{date.fromisoformat(valor):%d/%m/%Y}"
        return f"{campo['nome']} {({'maior': 'for depois de', 'menor': 'for antes de'}).get(c['op'], NOMES_OPERADOR[c['op']])} {valor}"
    return f"{campo['nome']} {NOMES_OPERADOR[c['op']]}" + (f" {rotulo(campo, valor)}" if valor is not None else "")


def _mudanca(a, existentes):
    campo = existentes[a["campo"]]
    return f"mudar {campo['nome']} para {rotulo(campo, a['valor'])}" if a["valor"] or campo.get("coluna") == "check" else f"limpar {campo['nome']}"


def frase_acao(a, existentes, pessoas, outros=None):
    tipo = a["tipo"]
    if tipo in FORA:
        vizinho = outros(a["quadro"])
        if tipo == "ligadas":
            return f"nas tarefas ligadas de {vizinho['nome']}, " + ("mudar uma coluna" if vizinho.get("oculto") else _mudanca(a, vizinho["campos"]))
        onde = vizinho["nome"] + ("" if vizinho.get("oculto") else f", grupo {rotulo(vizinho['campos']['grupo'], a['grupo'])}")
        if tipo == "mover_fora":
            return f"mover para {onde}"
        return f"criar a tarefa «{a['nome']}» em {onde}" + (f" para {pessoas[a['pessoa']]}" if a["pessoa"] else "")
    if tipo == "campo":
        return _mudanca(a, existentes)
    if tipo == "mover":
        return f"mover para o grupo {rotulo(existentes['grupo'], a['grupo'])}"
    if tipo == "pessoa":
        return "tirar os responsáveis" if a["modo"] == "tirar" else f"{'incluir' if a['modo'] == 'somar' else 'atribuir a'} {pessoas[a['pessoa']]}" + (" entre os responsáveis" if a["modo"] == "somar" else "")
    if tipo == "data":
        return f"mudar {existentes[a['campo']]['nome']} para " + (f"daqui a {_quantos(a['dias'], a['uteis'])}" if a["dias"] else "hoje")
    if tipo == "avisar":
        return "avisar " + ", ".join(PAPEIS.get(q) or pessoas[q] for q in a["quem"])
    para = f" para {pessoas[a['pessoa']]}" if a["pessoa"] else ""
    return f"criar o subitem «{a['nome']}»{para}" if tipo == "subitem" else f"criar a tarefa «{a['nome']}» em {rotulo(existentes['grupo'], a['grupo'])}{para}"


def frase(regra, existentes, pessoas, outros=None):
    """A regra (já conferida) em três partes, para a tela e para o histórico."""
    quando = frase_quando(regra["quando"], existentes, pessoas)
    return {"quando": quando[0].upper() + quando[1:] if regra["quando"]["tipo"] == "agenda" else f"Quando {quando}", "se": " e ".join(frase_condicao(c, existentes) for c in regra["se"]),
            "entao": "; ".join(frase_acao(a, existentes, pessoas, outros) for a in regra["entao"])}


# ---------------------------------------------------------------- condições
def _numero(valor):
    try:
        numero = float(str(valor).strip().removesuffix("%").replace(",", "."))
    except ValueError:
        return None
    return numero if numero - numero == 0 else None  # sem infinito nem NaN


def normalizar(valor):
    return "".join(c for c in unicodedata.normalize("NFD", valor) if not unicodedata.combining(c)).casefold()


def combina(tarefa, condicao, existentes, hoje):
    campo, op, alvo = existentes[condicao["campo"]], condicao["op"], condicao.get("valor")
    atuais = valores(tarefa, condicao["campo"])
    if op in ("vazio", "preenchido"):
        return bool(atuais) == (op == "preenchido")
    if op in ("hoje", "semana", "atrasado"):
        if not atuais:
            return False
        dias = (date.fromisoformat(atuais[0]) - hoje).days
        return dias == 0 if op == "hoje" else 0 <= dias <= 7 if op == "semana" else dias < 0 and not encerrada(tarefa)
    if campo.get("coluna") == "check":  # desmarcado é o vazio
        atuais = atuais or [""]

    def bate(valor):
        a, b = (_numero(valor), _numero(alvo)) if campo["tipo"] == NUMERO else (normalizar(valor), normalizar(alvo)) if campo["tipo"] == TEXTO else (valor, alvo)
        if a is None:
            return False
        return a > b if op == "maior" else a < b if op == "menor" else b in a if op in ("contem", "exclui") else a == b

    return any(map(bate, atuais)) != (op in ("diferente", "exclui"))


# ---------------------------------------------------------------- quando
def _concluiu_subitens(antes, depois):
    """Tarefas principais cujos subitens acabaram de ficar todos encerrados, com pelo menos um concluído."""
    def prontas(mapa):
        filhos = defaultdict(list)
        for t in mapa.values():
            if t.get("pai"):
                filhos[t["pai"]].append(t)
        return {pai for pai, lista in filhos.items() if all(map(encerrada, lista)) and any(t["status"] == "feito" for t in lista)}
    return prontas(depois) - prontas(antes)


def disparadas(quando, antes, depois):
    """Ids das tarefas em que o gatilho acabou de acontecer, comparando o quadro antes e depois."""
    tipo = quando["tipo"]
    if tipo == "subitens":
        prontas = _concluiu_subitens(antes, depois)
        return [chave for chave in depois if chave in prontas and chave in antes]

    def aconteceu(t):
        antiga = antes.get(t["id"])
        if tipo == "criada":
            return antiga is None
        if tipo == "atribuida":
            novos = set(responsaveis_da_tarefa(t)) - set(responsaveis_da_tarefa(antiga) if antiga else ())
            return quando["pessoa"] in novos if "pessoa" in quando else bool(novos)
        if antiga is None or antiga is t:
            return False
        era, agora = valores(antiga, quando["campo"]), valores(t, quando["campo"])
        return era != agora and ("valor" not in quando or quando["valor"] in (agora or [""])) and ("de" not in quando or quando["de"] in (era or [""]))

    return [chave for chave, t in depois.items() if no_nivel(t, quando) and aconteceu(t)]


def valendo(quando, tarefas, hoje):
    """Ids das tarefas em que o gatilho já vale agora, para "Executar agora": não importa quando ele aconteceu.

    Uma coluna que "mudou de X" sem dizer para quê vale nas que hoje não estão em X; "qualquer valor", nas preenchidas.
    """
    tipo, mapa = quando["tipo"], {t["id"]: t for t in tarefas}
    if tipo == "subitens":
        prontas = _concluiu_subitens({}, mapa)
        return [chave for chave in mapa if chave in prontas]

    def vale(t):
        if tipo == "criada":
            return True
        if tipo == "atribuida":
            return quando["pessoa"] in responsaveis_da_tarefa(t) if "pessoa" in quando else bool(responsaveis_da_tarefa(t))
        agora = valores(t, quando["campo"])
        if tipo == "prazo":
            if not agora or encerrada(t):
                return False
            data = date.fromisoformat(agora[0])
            return data + timedelta(days=quando["dias"]) <= hoje and (quando["dias"] >= 0 or hoje <= data)
        if "valor" in quando:
            return quando["valor"] in (agora or [""])
        return quando["de"] not in (agora or [""]) if "de" in quando else bool(agora)

    return [chave for chave, t in mapa.items() if no_nivel(t, quando) and vale(t)]


def no_nivel(tarefa, quando):
    return "nivel" not in quando or (quando["nivel"] == "subitem") == bool(tarefa.get("pai"))


def chegou_a_data(quando, tarefa, hoje, desde):
    """A data da tarefa que fez a regra valer hoje, ou "". `desde`: o dia em que a regra foi ligada."""
    valor = next(iter(valores(tarefa, quando["campo"])), "")
    if not valor or encerrada(tarefa) or not no_nivel(tarefa, quando):
        return ""
    data = date.fromisoformat(valor)
    comeca = data + timedelta(days=quando["dias"])
    if quando["dias"] < 0:  # "faltam 3 dias" vale até o dia: a tarefa pode ter sido criada com o prazo já perto
        return valor if comeca <= hoje <= data else ""
    return valor if desde <= comeca <= hoje <= comeca + timedelta(days=FOLGA) else ""


def e_dia_da_agenda(quando, hoje, util):
    cada = quando["cada"]
    if cada == "util":
        return util(hoje)
    if cada == "semana":
        return hoje.weekday() == quando["dia"]
    return cada == "dia" or hoje.day == min(quando["dia"], monthrange(hoje.year, hoje.month)[1])


# ---------------------------------------------------------------- fazer
def com_responsaveis(tarefa, lista):
    nova = {k: v for k, v in tarefa.items() if k != "pessoas"} | {"pessoa": lista[0] if lista else ""}
    return nova | ({"pessoas": lista} if len(lista) > 1 else {})


class Motor:
    """Roda regras sobre `documento` e junta o que mudou, o que avisar e o que ficou no histórico de cada uma.

    As regras são objetos com `id`, `nome` e `dados` (a regra já conferida). `calendario` é uma função, chamada só se alguma
    ação contar dias úteis.

    Para as ações em outros quadros: `quadro` é o id deste, `outros` devolve {nome, campos, documento, ocupados} de um vizinho e
    `conferir_saida` recusa as tarefas que não podem sair daqui. O resultado fica em `fora` ({quadro: documento}),
    `tocadas_fora` ({quadro: {tarefa: [regras]}}) e `movidas` ({tarefa daqui: (quadro, id lá)}).
    """

    def __init__(self, anterior, documento, *, pessoas, hoje, calendario, quadro="", outros=None, conferir_saida=lambda ids: None, bloqueados=frozenset()):
        self.anterior, self.documento, self.pessoas, self.hoje, self.calendario = anterior, documento, pessoas, hoje, calendario
        self.tarefas, self.campos = documento["tarefas"], campos(documento, pessoas)
        self.execucoes, self.avisos, self.tocadas, self.nascidas = [], [], {}, set()
        self.quadro, self.outros, self.conferir_saida = quadro, outros, conferir_saida
        self.fora, self.tocadas_fora, self.movidas, self.bloqueados = {}, {}, {}, bloqueados
        self._rascunho, self._saindo = {}, {}  # o que a regra em curso já fez fora daqui; só vale se ela inteira couber

    def rodar(self, regras, ignorar=()):
        antes, feitas = {t["id"]: t for t in self.anterior["tarefas"]}, set()
        for _ in range(RODADAS):
            depois = {t["id"]: t for t in self.tarefas}
            fila = [(regra, chave) for regra in regras for chave in disparadas(regra.dados["quando"], antes, depois)
                    if chave not in ignorar and chave not in self.nascidas and (regra.id, chave) not in feitas]
            if not fila:
                return
            antes = depois
            for regra, chave in fila:
                feitas.add((regra.id, chave))
                self.aplicar(regra, chave)

    def aplicar(self, regra, chave=None, marca=None):
        """Faz as ações na tarefa `chave` (nenhuma, nas regras por horário). Devolve se a regra rodou."""
        tarefa = self._achar(self.tarefas, chave) if chave else None
        if chave and (tarefa is None or not all(combina(tarefa, c, self.campos, self.hoje) for c in regra.dados["se"])):
            return False
        lista, feitos, avisos, novas, erro = list(self.tarefas), [], [], [], ""
        self._rascunho, self._saindo = dict(self.fora), {}
        try:
            for acao in regra.dados["entao"]:
                if acao["tipo"] == "avisar":
                    avisos.append(self._aviso(acao, regra, self._achar(lista, chave) if chave else None))
                elif not getattr(self, f"_{acao['tipo']}")(lista, chave, acao, novas):
                    continue
                feitos.append(frase_acao(acao, self.campos, self.pessoas, self.outros))
            if len(self.nascidas) + len(novas) > MAX_NASCIDAS:
                raise ValidationError(f"As automações criam no máximo {MAX_NASCIDAS} tarefas de uma vez.")
            verificar_limites(self.documento | {"tarefas": self.tarefas}, self.documento | {"tarefas": lista})  # só o que esta regra mudou
        except ValidationError as falha:
            feitos, avisos, novas, erro = [], [], [], falha.messages[0]
        if not feitos and not erro and marca is None:
            return False  # tudo já estava como a regra pede
        if not erro:
            self._assinar(self.tocadas, regra, self.tarefas, lista)
            for quadro, doc in self._rascunho.items():
                antes = self._vizinho(quadro, self.fora)
                if doc is not antes:
                    self._assinar(self.tocadas_fora.setdefault(quadro, {}), regra, antes["tarefas"], doc["tarefas"])
            self.tarefas, self.fora = lista, self._rascunho
            self.movidas |= self._saindo
            self.nascidas |= {t["id"] for t in novas}
            self.avisos += avisos
        self.execucoes.append({"regra": regra, "tarefa": chave or "", "tarefa_nome": tarefa["nome"] if tarefa else "",
                               "resumo": "; ".join(feitos), "erro": erro, "chave": marca})
        return True

    @staticmethod
    def _assinar(tocadas, regra, antes, depois):
        """Anota o nome da regra nas tarefas que ela mudou ou criou."""
        iguais = {id(t) for t in antes}
        for t in depois:
            if id(t) not in iguais:
                nomes = tocadas.setdefault(t["id"], [])
                if regra.nome not in nomes:
                    nomes.append(regra.nome)

    # ------------------------------------------------------------ ações: mudam `lista` e dizem se mudou algo
    @staticmethod
    def _achar(lista, chave):
        return next((t for t in lista if t["id"] == chave), None)

    @staticmethod
    def _trocar(lista, antiga, nova):
        if nova == antiga:
            return False
        lista[next(i for i, t in enumerate(lista) if t is antiga)] = nova
        return True

    def _campo(self, lista, chave, acao, novas, documento=None):
        t, campo, valor = self._achar(lista, chave), acao["campo"], acao["valor"]
        if campo == "avanco":
            return self._trocar(lista, t, {k: v for k, v in t.items() if k != "avanco"} | ({"avanco": int(valor)} if valor else {}))
        operacao, guardado = (operacional(coluna_status(documento or self.documento), valor), valor) if campo == "status" else (None, valor)
        if operacao == guardado:
            guardado = ""  # só as etiquetas próprias do quadro ficam em campos.status
        valores_ = {k: v for k, v in t.get("campos", {}).items() if k != campo} | ({campo: guardado} if guardado else {})
        nova = {k: v for k, v in t.items() if k != "campos"} | ({"campos": valores_} if valores_ else {})
        if operacao:
            nova["status"] = operacao
            if operacao != "feito":
                nova.pop("conclusao", None)
        return self._trocar(lista, t, nova)

    def _mover(self, lista, chave, acao, novas):
        t = self._achar(lista, chave)
        if t.get("pai") or t["grupo"] == acao["grupo"]:
            return False  # o subitem acompanha a tarefa principal
        ramo = {chave} | {s["id"] for s in descendentes(lista, chave)}
        lista[:] = [x for x in lista if x["id"] not in ramo] + [x | {"grupo": acao["grupo"]} for x in lista if x["id"] in ramo]
        return True

    def _pessoa(self, lista, chave, acao, novas):
        t = self._achar(lista, chave)
        atuais = responsaveis_da_tarefa(t)
        if acao["modo"] == "somar" and acao["pessoa"] not in atuais and len(atuais) >= MAX_RESPONSAVEIS:
            raise ValidationError(f"A tarefa já tem {MAX_RESPONSAVEIS} responsáveis.")
        depois = [] if acao["modo"] == "tirar" else [acao["pessoa"]] if acao["modo"] == "trocar" else list(dict.fromkeys([*atuais, acao["pessoa"]]))
        return depois != atuais and self._trocar(lista, t, com_responsaveis(t, depois))

    def _data(self, lista, chave, acao, novas):
        t = self._achar(lista, chave)
        dia = self.calendario().somar(self.hoje, acao["dias"]) if acao["uteis"] and acao["dias"] else self.hoje + timedelta(days=acao["dias"])
        if acao["campo"] == "prazo":
            return self._trocar(lista, t, t | {"prazo": dia.isoformat()})
        return self._trocar(lista, t, t | {"campos": t.get("campos", {}) | {acao["campo"]: dia.isoformat()}})

    def _nova(self, acao, grupo, tarefa=None, documento=None):
        status, valores_ = ao_nascer(documento or self.documento)
        return {"id": str(uuid4()), "grupo": grupo, "nome": self._preencher(acao["nome"], tarefa)[:120], "pessoa": acao["pessoa"], "status": status,
                "inicio": "", "fim": "", "prazo": ""} | ({"campos": valores_} if valores_ else {})

    def _subitem(self, lista, chave, acao, novas):
        t = self._achar(lista, chave)
        nova = self._nova(acao, t["grupo"], t) | {"pai": chave}
        filhos = [x for x in lista if x.get("pai") == chave]
        if any(x["nome"] == nova["nome"] and not encerrada(x) for x in filhos):
            return False  # voltar ao mesmo status não repete o subitem que ainda está aberto
        nivel, acima = 1, t
        while acima and acima.get("pai"):
            nivel, acima = nivel + 1, self._achar(lista, acima["pai"])
        if nivel >= MAX_NIVEIS:
            raise ValidationError(f"O quadro aceita até {MAX_NIVEIS} níveis de subitens.")
        if t.get("marco"):  # com subitens a tarefa deixa de ser um marco
            self._trocar(lista, t, {k: v for k, v in t.items() if k != "marco"})
        ramo = {chave} | {x["id"] for x in descendentes(lista, chave)}
        lista.insert(max(i for i, x in enumerate(lista) if x["id"] in ramo) + 1, nova)
        novas.append(nova)
        return True

    def _criar(self, lista, chave, acao, novas):
        novas.append(self._nova(acao, acao["grupo"], self._achar(lista, chave) if chave else None))
        lista.append(novas[-1])
        return True

    # ------------------------------------------------------------ ações em outro quadro: mudam `_rascunho`
    def _vizinho(self, quadro, guardados):
        return guardados.get(quadro) or self.outros(quadro)["documento"]

    def _guardar_vizinho(self, quadro, doc):
        if quadro in self.bloqueados:
            raise ValidationError("O outro quadro já mudou nesta mesma corrente de automações.")
        if len(colunas_de(doc)) > MAX_COLUNAS:
            raise ValidationError(f"O outro quadro passaria de {MAX_COLUNAS} colunas.")
        verificar_limites(self._vizinho(quadro, self._rascunho), doc)
        self._rascunho[quadro] = doc

    def _colunas_para(self, quadro):
        """As colunas "Conectar tarefas" daqui que apontam para `quadro`."""
        return [c["id"] for c in colunas_de(self.documento) if c["tipo"] == "itens" and c.get("quadro") == quadro]

    def _criar_fora(self, lista, chave, acao, novas):
        quadro, t = acao["quadro"], self._achar(lista, chave) if chave else None
        doc, elos = self._vizinho(quadro, self._rascunho), self._colunas_para(quadro) if t else []
        nova = self._nova(acao, acao["grupo"], t, doc)
        if elos:
            ligadas = {v for elo in elos for v in t.get("campos", {}).get(elo, "").split(",")}
            if any(x["id"] in ligadas and x["nome"] == nova["nome"] and not encerrada(x) for x in doc["tarefas"]):
                return False  # voltar ao mesmo status não cria de novo a que ainda está aberta lá
        if acao["levar"]:
            copiado, _, _ = planejar(self.documento, doc, [t], acao["grupo"], True, False)
            copia, doc = copiado["tarefas"][-1], copiado | {"tarefas": doc["tarefas"]}
            zeradas = {c["id"] for c in colunas_de(doc) if c["tipo"] in COLUNAS_ZERADAS}
            valores_ = nova.get("campos", {}) | {k: v for k, v in copia.get("campos", {}).items() if k not in zeradas}
            nova |= {k: copia[k] for k in ("inicio", "fim", "prazo", "cargo", "dias", "peso", "hh", "marco") if copia.get(k)}
            nova |= {"campos": valores_} if valores_ else {}
            if not acao["pessoa"]:
                nova = com_responsaveis(nova, responsaveis_da_tarefa(t))
        self._guardar_vizinho(quadro, doc | {"tarefas": [*doc["tarefas"], nova]})
        novas.append(nova)
        if elos:
            atuais = [v for v in t.get("campos", {}).get(elos[0], "").split(",") if v]
            if len(ligacao := ",".join([*atuais, nova["id"]])) > 4000:
                raise ValidationError("A tarefa já tem ligações demais com o outro quadro.")
            self._trocar(lista, t, t | {"campos": t.get("campos", {}) | {elos[0]: ligacao}})
        return True

    def _mover_fora(self, lista, chave, acao, novas):
        t = self._achar(lista, chave)
        if t.get("pai"):
            return False  # o subitem acompanha a tarefa principal
        ids, antes = {chave} | {s["id"] for s in descendentes(lista, chave)}, {x["id"]: x for x in self.anterior["tarefas"]}
        self.conferir_saida(ids)
        ramo = []
        for x in lista:
            if x["id"] not in ids:
                continue
            if x["status"] == "feito" and antes.get(x["id"], x)["status"] != "feito":
                if x.get("recorrencia") and x["recorrencia"].get("modo") != "data":
                    raise ValidationError("Uma tarefa que se repete ao ser concluída não pode mudar de quadro na mesma hora.")
                x = x | {"conclusao": x.get("conclusao") or self.hoje.isoformat()}
            ramo.append(x)
        vizinho = self.outros(acao["quadro"])
        doc, novos, _ = planejar(self.documento, self._vizinho(acao["quadro"], self._rascunho), ramo, acao["grupo"], False, True, vizinho["ocupados"]())
        self._guardar_vizinho(acao["quadro"], doc)
        self._saindo = {antigo: (acao["quadro"], novo) for antigo, novo in novos.items()}
        lista[:], _ = retirar(lista, ids)
        return True

    def _ligadas(self, lista, chave, acao, novas):
        """Muda uma coluna das tarefas do outro quadro que estão conectadas a esta, de um lado ou do outro."""
        quadro, t = acao["quadro"], self._achar(lista, chave)
        doc = self._vizinho(quadro, self._rascunho)
        ids = {v for elo in self._colunas_para(quadro) for v in t.get("campos", {}).get(elo, "").split(",") if v}
        voltam = [c["id"] for c in colunas_de(doc) if c["tipo"] == "itens" and c.get("quadro") == self.quadro]
        ids |= {x["id"] for x in doc["tarefas"] if any(chave in x.get("campos", {}).get(elo, "").split(",") for elo in voltam)}
        la = list(doc["tarefas"])
        mudaram = [self._campo(la, x["id"], acao, novas, doc) for x in doc["tarefas"] if x["id"] in ids]
        if not any(mudaram):
            return False
        self._guardar_vizinho(quadro, doc | {"tarefas": la})
        return True

    def _preencher(self, modelo, tarefa):
        trocas = {"{quadro}": self.documento["titulo"], "{data}": f"{self.hoje:%d/%m/%Y}"}
        if tarefa:
            prazo = tarefa.get("prazo")
            trocas |= {"{tarefa}": tarefa["nome"], "{grupo}": rotulo(self.campos["grupo"], tarefa["grupo"]), "{status}": rotulo(self.campos["status"], etiqueta(tarefa)),
                       "{prazo}": f"{date.fromisoformat(prazo):%d/%m/%Y}" if prazo else "sem prazo",
                       "{responsavel}": ", ".join(self.pessoas.get(p, "") for p in responsaveis_da_tarefa(tarefa)) or "sem responsável"}
        partes = []  # uma passada só: o nome de uma tarefa pode ter chaves
        while modelo:
            achado = min(((modelo.find(k), k) for k in trocas if k in modelo), default=None)
            if achado is None:
                partes.append(modelo)
                break
            partes += [modelo[:achado[0]], trocas[achado[1]]]
            modelo = modelo[achado[0] + len(achado[1]):]
        return "".join(partes)

    def _aviso(self, acao, regra, tarefa):
        mensagem = self._preencher(acao["texto"], tarefa) if "texto" in acao else f"«{tarefa['nome']}»: {regra.nome}"
        return {"quem": acao["quem"], "responsaveis": responsaveis_da_tarefa(tarefa) if tarefa else [], "tarefa": tarefa["id"] if tarefa else "",
                "texto": mensagem[:254]}
