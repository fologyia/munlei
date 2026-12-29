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
ORDEM_PRIORIDADES = ("Urgente", "Alta", "Média", "Baixa")
CATEGORIA = {
    "nao": "aberto", "andamento": "ativo", "verificacao": "ativo", "aprovacao": "ativo", "correcao": "ativo",
    "parado": "bloqueado", "feito": "encerrado", "cancelado": "encerrado",
}


def coluna_status(documento):
    colunas = (documento.get("layout") or {}).get("colunas", ())
    return next((c for c in colunas if c["id"] == "status"), {})


def etiqueta(tarefa):
    """A escolha da pessoa, independente da categoria usada nas métricas."""
    return tarefa.get("campos", {}).get("status") or tarefa["status"]


def operacional(coluna, chave):
    if chave in coluna.get("concluidos", ("feito",)):
        return "feito"
    return chave if chave in STATUS and chave != "feito" else "andamento"


def rotulos(documento):
    """O nome de cada status neste quadro, com as etiquetas que a equipe renomeou."""
    return rotulos_da_coluna(coluna_status(documento))


def rotulos_da_coluna(coluna):
    ids = (*ORDEM_ETIQUETAS, *coluna.get("extras", ()))
    nomes = STATUS | dict(zip(ids, coluna.get("opcoes") or ()))
    return {k: nomes[k] for k in coluna.get("ordem", nomes)}


def padroes_tarefa(layout):
    """Valores de criação. Os demais campos de uma tarefa nunca herdam mudanças de padrão."""
    campos = {}
    for c in (layout or {}).get("colunas", ()):
        if c.get("padrao") and c["tipo"] in ("status", "prioridade"):
            campos[c["id"]] = c["padrao"]
    return campos


def ao_nascer(documento):
    """(status, campos) de uma tarefa criada pelo servidor. Um padrão que já conclui vira "não iniciado"."""
    campos = padroes_tarefa(documento.get("layout"))
    inicial = campos.pop("status", "nao")
    status = operacional(coluna_status(documento), inicial)
    if status == "feito":
        return "nao", campos
    return status, campos | ({"status": inicial} if inicial != status else {})


def configuracao_status(documento):
    coluna = coluna_status(documento)
    ids = (*ORDEM_ETIQUETAS, *coluna.get("extras", ()))
    return {
        "status": rotulos(documento),
        "categorias": {chave: operacional(coluna, chave) for chave in ids},
        "cores_status": dict(zip(ids, coluna.get("cores", ()))),
    }


def ativo(codigo):
    return CATEGORIA.get(codigo) == "ativo"


def encerrada(tarefa):
    """Concluída ou cancelada: não atrasa, não ocupa ninguém e não gera aviso."""
    return CATEGORIA.get(tarefa.get("status")) == "encerrado"


def cancelada(tarefa):
    """Fora do escopo: não entra em avanço, previsto, datas do pacote nem caminho crítico."""
    return tarefa.get("status") == "cancelado"
