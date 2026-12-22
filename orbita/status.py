"""Status operacionais e as categorias internas estáveis.

As regras (atraso, carga, escopo, métricas) usam a categoria, nunca o rótulo: cada
quadro pode renomear as etiquetas sem mudar os cálculos.
"""
STATUS = {
    "nao": "Não iniciado", "andamento": "Em andamento", "verificacao": "Em verificação",
    "aprovacao": "Em aprovação", "correcao": "Em correção", "parado": "Parado",
    "feito": "Feito", "cancelado": "Cancelado",
}
CATEGORIA = {
    "nao": "aberto", "andamento": "ativo", "verificacao": "ativo", "aprovacao": "ativo", "correcao": "ativo",
    "parado": "bloqueado", "feito": "encerrado", "cancelado": "encerrado",
}


def ativo(codigo):
    return CATEGORIA.get(codigo) == "ativo"


def encerrada(tarefa):
    """Concluída ou cancelada: não atrasa, não ocupa ninguém e não gera aviso."""
    return CATEGORIA.get(tarefa.get("status")) == "encerrado"


def cancelada(tarefa):
    """Fora do escopo: não entra em avanço, previsto, datas do pacote nem caminho crítico."""
    return tarefa.get("status") == "cancelado"
