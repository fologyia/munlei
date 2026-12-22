"""Modelo de quadro "Carteira de OS": da demanda (NTI) à ordem de serviço do projetista.

É um quadro comum: as colunas podem ser renomeadas, ocultadas ou excluídas depois. As datas usam os
campos da tarefa: início = emissão da OS, término = previsão atual (CRO), prazo = data original (PO).
Valores e contratos ficam de fora.
"""
from .documentos import quadro_vazio

COLUNAS = (
    ("nti", "texto", "NTI"),
    ("mm", "texto", "MM"),
    ("projetista", "lista", "Projetista"),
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


def carteira_vazia(titulo):
    colunas = []
    for chave, tipo, nome in COLUNAS:
        coluna = {"id": chave, "tipo": tipo, "nome": nome}
        if tipo == "lista":
            coluna["opcoes"] = []  # as opções vêm da planilha ou de quem usa o quadro
        if chave in OCULTAS:
            coluna["oculta"] = True
        if chave == "nti":
            coluna["chave"] = True
        colunas.append(coluna)
    return quadro_vazio(titulo) | {
        "grupos": [{"id": "g1", "nome": "Ordens de serviço", "cor": "azul"}],
        "layout": {"colunas": colunas, "abas": [
            {"id": "tabela", "tipo": "tabela", "nome": "Carteira de OS"},
            {"id": "farol", "tipo": "farol", "nome": "Farol"},
            {"id": "gantt", "tipo": "gantt", "nome": "Gantt"},
            {"id": "kanban", "tipo": "kanban", "nome": "Kanban"},
        ]},
    }


MODELOS = {"": quadro_vazio, "os": carteira_vazia}
