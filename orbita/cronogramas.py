from datetime import date, timedelta
from uuid import uuid4


MOLDES_INICIAIS = {
    "estrutura-metalica": ("Estrutura metálica", (
        ("Levantamento", "Levantamento em campo", "projetista_civil"),
        ("Dimensionamento", "Cálculo da estrutura", "engenheiro_civil"),
        ("Documentação", "Desenho da estrutura", "projetista_mecanico"),
        ("Documentação", "Vistas e cortes", "projetista_mecanico"),
        ("Documentação", "Detalhamento", "projetista_mecanico"),
        ("Documentação", "Lista de materiais", "projetista_mecanico"),
        ("Revisão", "Revisão técnica e liberação", "engenheiro_civil"),
    )),
    "projeto-mecanico": ("Projeto mecânico", (
        ("Levantamento", "Levantamento e requisitos", "projetista_mecanico"),
        ("Desenvolvimento", "Definição da solução", "engenheiro_mecanico"),
        ("Documentação", "Desenhos e lista de materiais", "projetista_mecanico"),
        ("Revisão", "Revisão técnica", "engenheiro_mecanico"),
    )),
    "projeto-eletrico": ("Projeto elétrico", (
        ("Levantamento", "Levantamento e requisitos", "projetista_eletrico"),
        ("Desenvolvimento", "Definição da solução", "engenheiro_eletrico"),
        ("Documentação", "Desenhos e lista de materiais", "projetista_eletrico"),
        ("Revisão", "Revisão técnica", "engenheiro_eletrico"),
    )),
    "projeto-civil": ("Projeto civil", (
        ("Levantamento", "Levantamento e requisitos", "projetista_civil"),
        ("Desenvolvimento", "Definição da solução", "engenheiro_civil"),
        ("Documentação", "Desenhos e documentação", "projetista_civil"),
        ("Revisão", "Revisão técnica", "engenheiro_civil"),
    )),
}


def molde_inicial(chave):
    nome, passos = MOLDES_INICIAIS[chave]
    return {"chave": chave, "nome": nome, "passos": [
        {"fase": fase, "nome": etapa, "cargo": cargo, "dias": 1}
        for fase, etapa, cargo in passos
    ]}


def dia_util(data):
    return data + timedelta(days=7 - data.weekday()) if data.weekday() >= 5 else data


def ultimo_dia_util(inicio, dias):
    semana, dia = divmod(inicio.weekday() + dias - 1, 5)
    return inicio + timedelta(days=semana * 7 + dia - inicio.weekday())


def dias_uteis(inicio, fim):
    if not inicio or not fim:
        return None
    primeiro, ultimo = date.fromisoformat(inicio), date.fromisoformat(fim)
    semanas, resto = divmod((ultimo - primeiro).days + 1, 7)
    return (semanas * 5 + sum((primeiro.weekday() + i) % 7 < 5 for i in range(resto))) or None


def em_ordem_planejada(tarefas):
    return sorted(tarefas, key=lambda tarefa: tarefa.get("ordem_planejada", float("inf")))


def distribuir_datas(tarefas, inicio):
    cursor = dia_util(inicio)
    for tarefa in tarefas:
        if tarefa["status"] == "feito" or not tarefa.get("dias"):
            if tarefa["fim"]:
                cursor = max(cursor, dia_util(date.fromisoformat(tarefa["fim"]) + timedelta(days=1)))
        else:
            fim = ultimo_dia_util(cursor, tarefa["dias"])
            tarefa.update(inicio=cursor.isoformat(), fim=fim.isoformat(), prazo=fim.isoformat())
            cursor = dia_util(fim + timedelta(days=1))


def montar_projeto(titulo, inicio, molde, passos):
    cores = ("azul", "roxo", "verde", "laranja", "rosa", "grafite")
    grupos, tarefas = {}, []
    for posicao, passo in enumerate(passos, 1):
        fase = passo["fase"]
        if fase not in grupos:
            grupos[fase] = {"id": str(uuid4()), "nome": fase, "cor": cores[len(grupos) % len(cores)]}
        tarefas.append({
            "id": str(uuid4()), "grupo": grupos[fase]["id"], "nome": passo["nome"],
            **({"cargo": passo["cargo"]} if passo["cargo"] else {}),
            "dias": passo["dias"], "ordem_planejada": posicao,
            "pessoa": str(passo["pessoa"].id) if passo["pessoa"] else "",
            "status": "nao", "inicio": "", "fim": "", "prazo": "",
        })
    distribuir_datas(tarefas, inicio)
    return {
        "titulo": titulo, "inicio_planejado": inicio.isoformat(), "molde": molde,
        "grupos": list(grupos.values()), "tarefas": tarefas,
    }
