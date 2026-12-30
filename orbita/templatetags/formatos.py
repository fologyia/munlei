"""Filtros de exibição usados nas telas."""
from datetime import date

from django import template

register = template.Library()


@register.filter
def data_br(texto):
    """Data ISO, como fica guardada no documento do quadro, no formato dd/mm/aaaa."""
    try:
        return date.fromisoformat(texto).strftime("%d/%m/%Y")
    except (TypeError, ValueError):
        return texto


@register.filter
def cor_pessoa(identificador):
    """A letra da cor do círculo da pessoa (.avatar--a a .avatar--f), a mesma em todas as telas; em interface.js, corDaPessoa."""
    return "abcdef"[identificador.int % 6]


@register.filter
def iniciais(nome):
    """Até duas letras para o círculo da pessoa: a do primeiro e a do último nome, como nas telas feitas em JavaScript."""
    palavras = str(nome or "").split()
    return "".join(p[0] for p in palavras[:1] + palavras[1:][-1:]).upper()
