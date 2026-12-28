"""Modelo de quadro "Carteira de OS": da demanda (NTI) à ordem de serviço do projetista.

É um quadro comum: as colunas podem ser renomeadas, ocultadas ou excluídas depois. As datas usam os
campos da tarefa: início = emissão da OS, término = previsão atual (CRO), prazo = data original (PO).
Valores e contratos ficam de fora.
"""
from .documentos import minhas_tarefas, quadro_vazio
from .models import Projeto


def coluna_disciplina():
    return {"id": "predominancia", "tipo": "lista", "nome": "Disciplina predominante",
            "opcoes": Projeto.Disciplina.labels, "largura": 190}


COLUNAS = (
    ("nti", "texto", "NTI"),
    ("mm", "texto", "MM"),
    ("projetista", "lista", "Projetista"),
    ("coordenador", "lista", "Coordenador"),
    ("pessoa", "pessoa", "Responsável"),
    ("status", "status", "Status"),
    ("farol", "farol", "Farol"),
    ("prazo", "prazo", "Prazo original (PO)"),
    ("crono", "crono", "Emissão → previsão (CRO)"),
    ("reprogramacao", "reprogramacao", "Reprogramações"),
    ("avanco", "avanco", "% real"),
    ("conclusao", "conclusao", "Conclusão"),
    ("fase", "lista", "Fase do processo"),
    ("engenharia", "lista", "Engenharia solicitada"),
    ("prioridade_os", "prioridade", "Prioridade"),
    ("complexidade", "lista", "Complexidade"),
    ("solicitante", "texto", "Solicitante"),
    ("gerencia_executiva", "lista", "Gerência executiva"),
    ("gerencia_area", "lista", "Gerência de área"),
    ("entrada", "prazo", "Entrada na carteira"),
    ("prazo_os", "numero", "Prazo da OS (dias)"),
    ("cc_wbs", "texto", "CC/WBS"),
    ("fonte", "lista", "Fonte pagadora"),
    ("ano_execucao", "texto", "Ano de execução"),
    ("implantacao", "lista", "Implantação do projeto"),
    ("liberado", "lista", "Liberado para a engenharia"),
    ("risco", "lista", "Nível de risco"),
    ("acao", "texto", "Ação necessária"),
    ("responsavel_acao", "texto", "Responsável pela ação"),
    ("impactos", "texto", "Principais impactos"),
    ("comentarios", "texto", "Comentários"),
    ("arquivos", "arquivos", "Arquivos"),
)


# menos consultadas: começam ocultas e voltam em "Mostrar ou ocultar colunas"
OCULTAS = {"gerencia_executiva", "entrada", "prazo_os", "cc_wbs", "fonte", "ano_execucao", "implantacao", "liberado",
           "complexidade", "responsavel_acao", "impactos"}

# em pixels, para o título da coluna e o conteúdo mais comum aparecerem inteiros
LARGURAS = {"nti": 96, "mm": 90, "projetista": 160, "coordenador": 160, "farol": 150, "prazo": 160, "crono": 210, "reprogramacao": 140,
            "avanco": 140, "conclusao": 120, "fase": 180, "engenharia": 180, "prioridade_os": 120, "solicitante": 150,
            "gerencia_executiva": 160, "gerencia_area": 160, "entrada": 160, "prazo_os": 150, "cc_wbs": 140, "fonte": 150,
            "ano_execucao": 140, "implantacao": 180, "liberado": 210, "acao": 240, "responsavel_acao": 180,
            "impactos": 220, "comentarios": 240}


def carteira_vazia(titulo):
    colunas = []
    for chave, tipo, nome in COLUNAS:
        coluna = {"id": chave, "tipo": tipo, "nome": nome}
        if chave in LARGURAS:
            coluna["largura"] = LARGURAS[chave]
        if tipo == "lista":
            coluna["opcoes"] = []  # as opções vêm da planilha ou de quem usa o quadro
        if chave in OCULTAS:
            coluna["oculta"] = True
        if chave == "nti":
            coluna["chave"] = True
        colunas.append(coluna)
        if chave == "engenharia":
            colunas.append(coluna_disciplina())
    return quadro_vazio(titulo) | {
        "grupos": [{"id": "g1", "nome": "Ordens de serviço", "cor": "azul"}],
        "layout": {"colunas": colunas, "abas": [
            {"id": "tabela", "tipo": "tabela", "nome": "Carteira de OS"},
            minhas_tarefas(),
            {"id": "farol", "tipo": "farol", "nome": "Farol"},
            {"id": "gantt", "tipo": "gantt", "nome": "Gantt"},
            {"id": "kanban", "tipo": "kanban", "nome": "Kanban"},
        ]},
    }


MODELOS = {"": quadro_vazio, "os": carteira_vazia}
