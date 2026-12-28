from uuid import uuid4

from django.core.exceptions import ValidationError


FORMATOS = {
    "linha": "Linha",
    "colunas": "Colunas",
    "barras": "Barras horizontais",
    "rosca": "Rosca",
    "pizza": "Pizza",
}
METRICAS = {
    "entregas": ("Entregas por semana", ("linha", "colunas", "barras")),
    "status": ("Status atual das tarefas", ("rosca", "pizza", "colunas", "barras")),
    "carga": ("Tarefas abertas por responsável", ("barras", "colunas")),
    "concluidas": ("Entregas por responsável", ("barras", "colunas")),
    "atrasos": ("Tarefas atrasadas por responsável", ("barras", "colunas")),
    "pontualidade": ("Entregas no prazo", ("rosca", "pizza", "colunas", "barras")),
}
GRAFICOS_INICIAIS = [
    {"id": "entregas", "metrica": "entregas", "formato": "linha"},
    {"id": "status", "metrica": "status", "formato": "rosca"},
    {"id": "carga", "metrica": "carga", "formato": "barras"},
    {"id": "pontualidade", "metrica": "pontualidade", "formato": "colunas"},
]
LIMITE_GRAFICOS = 12
AZUL = "#0073ea"


def alterar_graficos(graficos, dados):
    acao, identificador = dados.get("acao"), dados.get("grafico")
    graficos = graficos.copy()
    if acao == "adicionar":
        grafico = {"id": uuid4().hex, "metrica": dados.get("metrica"), "formato": dados.get("formato")}
        indice = len(graficos)
    else:
        indice = next((i for i, grafico in enumerate(graficos) if grafico["id"] == identificador), None)
        if indice is None:
            raise ValidationError("O gráfico selecionado não está mais no painel.")
        grafico = graficos[indice]
        if acao == "remover":
            del graficos[indice]
            return graficos, None
        if acao in ("anterior", "proximo"):
            destino = indice + (-1 if acao == "anterior" else 1)
            if 0 <= destino < len(graficos):
                graficos[destino], graficos[indice] = graficos[indice], graficos[destino]
            return graficos, identificador
        if acao != "formato":
            raise ValidationError("A ação selecionada é inválida.")
        grafico = {**grafico, "formato": dados.get("formato")}

    metrica, formato = grafico["metrica"], grafico["formato"]
    if metrica not in METRICAS or formato not in METRICAS[metrica][1]:
        raise ValidationError("Escolha uma métrica e um formato compatível.")
    repetido = next(
        (atual for i, atual in enumerate(graficos)
         if i != indice and (atual["metrica"], atual["formato"]) == (metrica, formato)),
        None,
    )
    if repetido:
        if acao == "adicionar":
            return graficos, repetido["id"]
        raise ValidationError("Essa métrica já está no painel com o formato escolhido.")
    if acao == "adicionar" and len(graficos) >= LIMITE_GRAFICOS:
        raise ValidationError(f"Remova um gráfico para adicionar outro. O painel comporta até {LIMITE_GRAFICOS} gráficos.")
    graficos[indice:indice + 1] = [grafico]
    return graficos, grafico["id"]


def serie_da_metrica(metrica, painel):
    if metrica == "entregas":
        return [
            (f'{semana["inicio"]:%d/%m}–{semana["fim"]:%d/%m}', semana["entregas"], AZUL)
            for semana in painel["semanas"]
        ]
    if metrica == "status":
        cores = ("#c4c4c4", "#fdab3d", "#5559df", "#9346c9", "#c4500f", "#df2f4a", "#00c875", "#66707f")  # na ordem de STATUS
        return [(rotulo, valor, cor) for (rotulo, valor), cor in zip(painel["situacoes"], cores, strict=True)]
    if metrica == "pontualidade":
        a_tempo = painel["entregas_no_prazo"]
        return [("No prazo", a_tempo, "#00c875"), ("Fora do prazo", painel["contagem_prazo"] - a_tempo, "#df2f4a")]

    campo = {"carga": "abertas", "concluidas": "concluidas", "atrasos": "atrasadas"}[metrica]
    cor = "#df2f4a" if metrica == "atrasos" else AZUL
    pessoas = [pessoa for pessoa in painel["pessoas"] if pessoa[campo]]
    pessoas.sort(key=lambda pessoa: -pessoa[campo])
    return [(pessoa["nome"], pessoa[campo], cor) for pessoa in pessoas]


def dados_dos_graficos(graficos, painel):
    series = {metrica: serie_da_metrica(metrica, painel) for metrica in {grafico["metrica"] for grafico in graficos}}
    resultado = []
    for grafico in graficos:
        titulo, formatos = METRICAS[grafico["metrica"]]
        formato = grafico["formato"]
        valores = series[grafico["metrica"]]
        total = sum(valor for _, valor, _ in valores)
        escala = max((valor for _, valor, _ in valores), default=0) or 1
        linhas, segmentos = [], []
        acumulado = 0
        for rotulo, valor, cor in valores:
            linhas.append({"rotulo": rotulo, "valor": valor, "cor": cor, "largura": round(100 * valor / escala)})
            if formato in ("rosca", "pizza") and valor:
                inicio = 100 * acumulado / total
                acumulado += valor
                segmentos.append(f"{cor} {inicio:.4f}% {100 * acumulado / total:.4f}%")
        resultado.append({
            **grafico, "titulo": titulo, "nome_formato": FORMATOS[formato],
            "opcoes": [(opcao, FORMATOS[opcao]) for opcao in formatos],
            "linhas": linhas, "total": total, "segmentos": ", ".join(segmentos),
        })
    return resultado
