"""Conferências simples, usadas por todos os módulos que validam o documento do quadro."""
import re
from datetime import date

from django.core.exceptions import ValidationError

IDENTIFICADOR = re.compile(r"[a-zA-Z0-9_-]{1,40}")
CARACTERE_INVALIDO = re.compile(r"[\x00\ud800-\udfff]")
COR = re.compile(r"#[0-9a-fA-F]{6}")


def texto(valor, limite, campo):
    if not isinstance(valor, str) or CARACTERE_INVALIDO.search(valor):
        raise ValidationError(f"{campo} inválido.")
    valor = valor.strip()
    if not valor or len(valor) > limite:
        raise ValidationError(f"{campo} deve ter entre 1 e {limite} caracteres.")
    return valor


def ident(valor, vistos):
    if not isinstance(valor, str) or not IDENTIFICADOR.fullmatch(valor) or valor in vistos:
        raise ValidationError("Há um identificador ausente, inválido ou repetido no quadro.")
    vistos.add(valor)
    return valor


def data_opcional(valor):
    if valor == "":
        return valor
    try:
        data = date.fromisoformat(valor)
        if data.year >= 100 and data.isoformat() == valor:
            return valor
    except (TypeError, ValueError):
        pass
    raise ValidationError("Use uma data válida no formato AAAA-MM-DD.")
