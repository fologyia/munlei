"""Limites de trabalho por coluna de cada visualização Kanban."""
from collections import Counter

from django.core.exceptions import ValidationError

from .status import ORDEM_PRIORIDADES, STATUS, etiqueta


def validar_limites(bruto, colunas):
    if not isinstance(bruto, dict) or len(bruto) > 82:
        raise ValidationError("Configuração de limites inválida.")
    campos = {c["id"]: c for c in colunas if c["tipo"] in ("status", "prioridade")}
    campos.setdefault("status", {"tipo": "status"})
    resultado = {}
    for campo, limites in bruto.items():
        if not isinstance(limites, dict) or len(limites) > 1000:
            raise ValidationError("Limites de coluna inválidos.")
        if campo != "pessoa" and campo not in campos:
            continue
        coluna = campos.get(campo, {})
        opcoes = set(STATUS if coluna.get("tipo") == "status" else ORDEM_PRIORIDADES)
        opcoes.update(coluna.get("extras", ()))
        if campo != "status":
            opcoes.add("")
        for valor, numero in limites.items():
            if type(numero) is not int or not 1 <= numero <= 99999:
                raise ValidationError("O limite deve ser um número inteiro de 1 a 99999.")
            if not isinstance(valor, str) or len(valor) > 40:
                raise ValidationError("Identificador de coluna inválido.")
            if campo == "pessoa" or valor in opcoes:
                resultado.setdefault(campo, {})[valor] = numero
    return resultado


def verificar_limites(anterior, novo):
    """Considera todos os cartões, inclusive subitens e os fora do filtro.

    Permite diminuir um limite abaixo da ocupação atual e continuar editando
    os cartões existentes. Só impede o aumento da ocupação acima da meta.
    """
    contagens = {}

    def contar(doc, campo):
        if campo == "status":
            return Counter(etiqueta(t) for t in doc["tarefas"])
        if campo == "pessoa":
            return Counter(t.get("pessoa", "") for t in doc["tarefas"])
        return Counter(t.get("campos", {}).get(campo, "") for t in doc["tarefas"])

    for aba in (novo.get("layout") or {}).get("abas", ()):
        if aba["tipo"] != "kanban":
            continue
        campo = aba.get("agrupar", "status")
        limites = aba.get("limites", {}).get(campo)
        if not limites:
            continue
        if campo not in contagens:
            contagens[campo] = contar(anterior, campo), contar(novo, campo)
        antes, depois = contagens[campo]
        for valor, limite in limites.items():
            if depois[valor] > max(limite, antes[valor]):
                raise ValidationError(
                    f'Limite de {limite} na aba “{aba["nome"]}”. Libere espaço ou ajuste o limite da coluna.',
                    code="limite_kanban",
                )
