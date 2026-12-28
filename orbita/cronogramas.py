from bisect import bisect_right
from datetime import date, timedelta
from uuid import uuid4
from .status import cancelada


# fase, tarefa, cargo e, quando o molde já sugere, dias úteis e peso (quanto a etapa vale no % do projeto)
MOLDES_INICIAIS = {
    "projeto-engenharia": ("Projeto de engenharia: conceitual e detalhada", (
        ("Levantamento", "Levantamento de campo", "projetista", 1),
        ("Engenharia conceitual", "Modelagem da estrutura existente", "projetista", 5),
        ("Engenharia conceitual", "Estudo de materiais e cálculos iniciais", "engenheiro", 5),
        ("Engenharia conceitual", "Modelagem da proposta", "projetista", 10),
        ("Engenharia conceitual", "Reunião de apresentação do conceito", "engenheiro", 1),
        ("Engenharia conceitual", "Emissão em revisão A", "projetista", 1),
        ("Engenharia conceitual", "Aprovação da engenharia e do CEDOC", "documentacao", 2),
        ("Engenharia conceitual", "Emissão em revisão 0", "projetista", 1),
        ("Engenharia conceitual", "Aprovação final da engenharia e do CEDOC", "documentacao", 2),
        ("Engenharia detalhada", "Desenhos de fabricação", "projetista", 10),
        ("Engenharia detalhada", "Desenhos de montagem", "projetista", 3),
        ("Engenharia detalhada", "Memorial de cálculo", "engenheiro", 4),
        ("Engenharia detalhada", "Lista de materiais", "projetista", 1),
        ("Engenharia detalhada", "Planilha de quantidades", "projetista", 1),
        ("Engenharia detalhada", "Apresentação do pacote final", "engenheiro", 1),
        ("Engenharia detalhada", "Emissão em revisão A", "projetista", 1),
        ("Engenharia detalhada", "Aprovação da engenharia e do CEDOC", "documentacao", 2),
        ("Engenharia detalhada", "Emissão em revisão 0", "projetista", 1),
        ("Engenharia detalhada", "Aprovação final da engenharia e do CEDOC", "documentacao", 2),
    )),
    "marcos-medicao": ("Marcos de medição (10% a 100%)", (
        ("Medição", "Requisitos definidos", "engenheiro", 1, 10),
        ("Medição", "Desenvolvimento inicial", "projetista", 1, 20),
        ("Medição", "Técnico consolidado", "engenheiro", 1, 30),
        ("Medição", "Detalhamento concluído", "projetista", 1, 20),
        ("Medição", "Verificado", "engenheiro", 1, 10),
        ("Medição", "Emitido para aprovação", "projetista", 1, 5),
        ("Medição", "Aprovado", "documentacao", 1, 5),
    )),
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
        {"fase": fase, "nome": etapa, "cargo": cargo, "dias": resto[0] if resto else 1} | ({"peso": resto[1]} if len(resto) > 1 else {})
        for fase, etapa, cargo, *resto in passos
    ]}


REFERENCIA = date(1970, 1, 5)  # segunda-feira


class Calendario:
    """Dias úteis de segunda a sexta, menos os feriados informados.

    Cada dia útil tem um índice sequencial, então durações e defasagens viram somas de inteiros.
    """

    def __init__(self, feriados=()):
        self.feriados = sorted({dia for dia in feriados if dia.weekday() < 5})
        self._conjunto = frozenset(self.feriados)

    def util(self, data):
        return data.weekday() < 5 and data not in self._conjunto

    def indice(self, data):
        """Índice do dia útil; um dia não útil cai no dia útil anterior."""
        semanas, resto = divmod((data - REFERENCIA).days, 7)
        return semanas * 5 + min(resto, 4) - bisect_right(self.feriados, data)

    def data_do_indice(self, indice):
        posicao = indice
        while True:
            semanas, resto = divmod(posicao, 5)
            data = REFERENCIA + timedelta(days=semanas * 7 + resto)
            seguinte = indice + bisect_right(self.feriados, data)
            if seguinte == posicao:
                return data
            posicao = seguinte

    def dia_util(self, data):
        """A própria data, ou o próximo dia útil."""
        return data if self.util(data) else self.data_do_indice(self.indice(data) + 1)

    def ultimo_dia_util(self, inicio, dias):
        """Último dia de um período de `dias` dias úteis que começa no dia útil `inicio`."""
        return self.data_do_indice(self.indice(inicio) + dias - 1)

    def dias_uteis(self, inicio, fim):
        """Dias úteis entre duas datas ISO, incluindo as pontas; None sem datas ou sem dia útil."""
        if not inicio or not fim:
            return None
        primeiro, ultimo = date.fromisoformat(inicio), date.fromisoformat(fim)
        return (self.indice(ultimo) - self.indice(primeiro) + self.util(primeiro)) or None

    def somar(self, data, quantidade):
        """Soma ou subtrai dias úteis; um dia não útil vai antes ao dia útil mais próximo no sentido do deslocamento."""
        base = self.indice(data)
        if quantidade >= 0 and not self.util(data):
            base += 1
        return self.data_do_indice(base + quantidade)


SEG_A_SEX = Calendario()


def em_ordem_planejada(tarefas):
    return sorted(tarefas, key=lambda tarefa: tarefa.get("ordem_planejada", float("inf")))


def distribuir_datas(tarefas, inicio, calendario=SEG_A_SEX):
    cursor = calendario.dia_util(inicio)
    for tarefa in tarefas:
        if tarefa.get("marco") or cancelada(tarefa):
            continue  # não ocupa dias; só os vínculos movem um marco
        if tarefa["status"] == "feito" or not tarefa.get("dias"):
            if tarefa["fim"]:
                cursor = max(cursor, calendario.dia_util(date.fromisoformat(tarefa["fim"]) + timedelta(days=1)))
        else:
            fim = calendario.ultimo_dia_util(cursor, tarefa["dias"])
            tarefa.update(inicio=cursor.isoformat(), fim=fim.isoformat(), prazo=fim.isoformat())
            cursor = calendario.dia_util(fim + timedelta(days=1))


def montar_projeto(titulo, inicio, molde, passos, calendario=SEG_A_SEX):
    cores = ("azul", "roxo", "verde", "laranja", "rosa", "grafite")
    grupos, tarefas = {}, []
    for posicao, passo in enumerate(passos, 1):
        fase = passo["fase"]
        if fase not in grupos:
            grupos[fase] = {"id": str(uuid4()), "nome": fase, "cor": cores[len(grupos) % len(cores)]}
        tarefas.append({
            "id": str(uuid4()), "grupo": grupos[fase]["id"], "nome": passo["nome"],
            **({"cargo": passo["cargo"]} if passo["cargo"] else {}),
            **({"peso": passo["peso"]} if passo.get("peso") else {}),
            "dias": passo["dias"], "ordem_planejada": posicao,
            "pessoa": str(passo["pessoa"].id) if passo["pessoa"] else "",
            "status": "nao", "inicio": "", "fim": "", "prazo": "",
        })
    distribuir_datas(tarefas, inicio, calendario)
    return {
        "titulo": titulo, "inicio_planejado": inicio.isoformat(), "molde": molde,
        "grupos": list(grupos.values()), "tarefas": tarefas,
    }
