"""Coluna Votação: cada pessoa só muda o próprio voto. O valor guardado é a lista dos ids de quem votou, separados por vírgula."""


def votos(valor):
    return [v for v in dict.fromkeys(str(valor or "").split(",")) if v]


def colunas_de_votacao(documento):
    return {c["id"] for c in (documento.get("layout") or {}).get("colunas", ()) if c["tipo"] == "votacao"}


def com_voto(atual, enviado, autor):
    """Os votos guardados, com o voto do autor como ele enviou."""
    lista = [v for v in votos(atual) if v != autor]
    return ",".join([*lista, autor] if autor in votos(enviado) else lista)


def conferir_votos(documento, anterior, excluidas, autor):
    """Repõe os votos dos outros. Numa coluna que acabou de virar votação, ou que voltou pelo desfazer, vale o que veio."""
    colunas = colunas_de_votacao(documento) & colunas_de_votacao(anterior)
    if not colunas:
        return
    antigas = {i["tarefa"]["id"]: i["tarefa"] for i in excluidas} | {t["id"]: t for t in anterior["tarefas"]}
    for tarefa in documento["tarefas"]:
        guardados = antigas.get(tarefa["id"], {}).get("campos", {})
        for coluna in colunas:
            enviado = tarefa.get("campos", {}).get(coluna, "")
            certo = com_voto(guardados.get(coluna, ""), enviado, autor)
            if certo == enviado:
                continue
            if certo:
                tarefa.setdefault("campos", {})[coluna] = certo
            else:
                tarefa["campos"].pop(coluna)
                if not tarefa["campos"]:
                    del tarefa["campos"]
