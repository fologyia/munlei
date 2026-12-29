"""O que cada coluna e cada visualização guarda além do nome: formato dos números, botões, conexões, regras de cor e filtro."""
from uuid import UUID

from django.core.exceptions import ValidationError

from .permissao_colunas import restringivel
from .validacao import COR, IDENTIFICADOR, texto

MAX_FORMULA = 2000
MAX_DESCRICAO = 1000
MAX_EDITORES = 200
MAX_REGRAS, MAX_REALCES, MAX_QUADROS_PAINEL = 20, 20, 20
AGREGAR = {"soma", "media", "mediana", "min", "max", "contar", "nenhum"}
OPERADORES = {"contem", "exclui", "igual", "diferente", "maior", "menor", "hoje", "semana", "atrasado", "vazio", "preenchido"}
SEM_VALOR = {"hoje", "semana", "atrasado", "vazio", "preenchido"}
CAMPOS_FIXOS = {"nome", "grupo", "pessoa", "status", "prazo", "inicio", "fim", "avanco"}


def uuid_ou_nada(valor):
    try:
        return str(UUID(valor))
    except (TypeError, ValueError, AttributeError):
        return ""


def curto(valor, limite, campo):
    """Como `texto`, mas aceita vazio."""
    return texto(valor, limite, campo) if isinstance(valor, str) and valor.strip() else ""


def completar_coluna(original, coluna):
    """Acrescenta em `coluna` os ajustes do tipo dela que vieram em `original`."""
    tipo = coluna["tipo"]
    if descricao := curto(original.get("descricao", ""), MAX_DESCRICAO, "Descrição da coluna"):
        coluna["descricao"] = descricao
    if "editores" in original and restringivel(coluna):  # lista vazia: só quem planeja altera
        editores = [uuid_ou_nada(p) for p in lista_de(original["editores"], MAX_EDITORES, "Lista de quem edita a coluna inválida.")]
        if "" in editores:
            raise ValidationError("Pessoa inválida na lista de quem edita a coluna.")
        coluna["editores"] = sorted(set(editores))
    if original.get("formula"):
        coluna["formula"] = texto(original["formula"], MAX_FORMULA, "Fórmula")
    if tipo in ("numero", "formula"):
        if unidade := curto(original.get("unidade", ""), 8, "Unidade"):
            coluna["unidade"] = unidade
            if original.get("lado") == "antes":
                coluna["lado"] = "antes"
        if type(original.get("casas")) is int and 0 <= original["casas"] <= 6:
            coluna["casas"] = original["casas"]
    if tipo in ("numero", "formula", "reflexo") and original.get("agregar") in AGREGAR - {"soma"}:
        coluna["agregar"] = original["agregar"]
    if tipo == "botao":
        if rotulo := curto(original.get("rotulo", ""), 40, "Texto do botão"):
            coluna["rotulo"] = rotulo
        alvo = original.get("alvo")
        if isinstance(alvo, str) and IDENTIFICADOR.fullmatch(alvo):
            coluna["alvo"] = alvo
            coluna["valor"] = curto(original.get("valor", ""), 200, "Valor do botão")
    if tipo == "itens" and (quadro := uuid_ou_nada(original.get("quadro"))):
        coluna["quadro"] = quadro
    if tipo == "reflexo":
        for campo in ("conexao", "origem"):
            if isinstance(original.get(campo), str) and IDENTIFICADOR.fullmatch(original[campo]):
                coluna[campo] = original[campo]


def regra(bruta, campos):
    """{campo, op, valor} conferida; None quando a coluna não existe mais."""
    if not isinstance(bruta, dict) or bruta.get("op") not in OPERADORES or not isinstance(bruta.get("campo"), str):
        raise ValidationError("Regra de filtro ou de cor inválida.")
    if bruta["campo"] not in campos:
        return None
    limpa = {"campo": bruta["campo"], "op": bruta["op"]}
    if bruta["op"] not in SEM_VALOR:
        limpa["valor"] = texto(bruta.get("valor"), 200, "Valor da regra")
    return limpa


def lista_de(valor, maximo, mensagem):
    if not isinstance(valor, list) or len(valor) > maximo:
        raise ValidationError(mensagem)
    return valor


def completar_aba(original, aba, colunas):
    """Filtro avançado salvo para todos, regras de cor e quadros do painel."""
    campos = CAMPOS_FIXOS | {c["id"] for c in colunas}
    if aba["tipo"] not in ("doc", "formulario") and original.get("avancado"):
        filtro = original["avancado"]
        if not isinstance(filtro, dict) or filtro.get("modo") not in ("every", "some"):
            raise ValidationError("Filtro avançado inválido.")
        regras = [r for b in lista_de(filtro.get("regras"), MAX_REGRAS, f"Use até {MAX_REGRAS} regras no filtro avançado.") if (r := regra(b, campos))]
        if regras:
            aba["avancado"] = {"modo": filtro["modo"], "regras": regras}
    if aba["tipo"] in ("tabela", "kanban") and original.get("realce"):
        realce = []
        for bruta in lista_de(original["realce"], MAX_REALCES, f"Use até {MAX_REALCES} regras de cor."):
            if limpa := regra(bruta, campos):
                if not isinstance(bruta.get("cor"), str) or not COR.fullmatch(bruta["cor"]):
                    raise ValidationError("Escolha uma cor para a regra.")
                realce.append(limpa | {"cor": bruta["cor"].lower(), "alvo": "celula" if bruta.get("alvo") == "celula" else "linha"})
        if realce:
            aba["realce"] = realce
    if aba["tipo"] == "painel" and original.get("quadros"):
        quadros = [uuid_ou_nada(q) for q in lista_de(original["quadros"], MAX_QUADROS_PAINEL, f"Um painel reúne até {MAX_QUADROS_PAINEL} quadros.")]
        if "" in quadros:
            raise ValidationError("Quadro inválido no painel.")
        aba["quadros"] = list(dict.fromkeys(quadros))
