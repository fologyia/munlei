"""Status operacionais e as categorias internas estáveis.

As regras (atraso, carga, escopo, métricas) usam a categoria, nunca o rótulo: cada
quadro pode renomear as etiquetas sem mudar os cálculos.
"""
STATUS = {
    "nao": "Não iniciado", "andamento": "Em andamento", "verificacao": "Em verificação",
    "aprovacao": "Em aprovação", "correcao": "Em correção", "parado": "Parado",
    "feito": "Feito", "cancelado": "Cancelado",
}
# ordem em que o quadro guarda os nomes trocados em "Editar etiquetas" (a mesma de modulos-quadro.js)
ORDEM_ETIQUETAS = ("feito", "andamento", "parado", "nao", "verificacao", "aprovacao", "correcao", "cancelado")
CATEGORIA = {
    "nao": "aberto", "andamento": "ativo", "verificacao": "ativo", "aprovacao": "ativo", "correcao": "ativo",
    "parado": "bloqueado", "feito": "encerrado", "cancelado": "encerrado",
}


def rotulos(documento):
    """O nome de cada status neste quadro, com as etiquetas que a equipe renomeou."""
    colunas = (documento.get("layout") or {}).get("colunas", ())
    nomes = next((c.get("opcoes") for c in colunas if c["id"] == "status"), None) or ()
    return STATUS | dict(zip(ORDEM_ETIQUETAS, nomes))


def ativo(codigo):
    return CATEGORIA.get(codigo) == "ativo"


def encerrada(tarefa):
    """Concluída ou cancelada: não atrasa, não ocupa ninguém e não gera aviso."""
    return CATEGORIA.get(tarefa.get("status")) == "encerrado"


def cancelada(tarefa):
    """Fora do escopo: não entra em avanço, previsto, datas do pacote nem caminho crítico."""
    return tarefa.get("status") == "cancelado"
