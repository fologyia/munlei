import re

from django.core.exceptions import ValidationError
from django.utils import timezone

from .ajustes import completar_aba, completar_coluna
from .conversas import conferir
from .dependencias import MAX_DEFASAGEM, TIPOS_VINCULO, ordenar_dependencias
from .excluidas import devolver_vinculos
from .kanban import validar_limites, verificar_limites
from .recorrencia import validar_recorrencia
from .status import ORDEM_ETIQUETAS, ORDEM_PRIORIDADES, STATUS, coluna_status, etiqueta, operacional, padroes_tarefa
from .validacao import IDENTIFICADOR, data_opcional, ident, texto  # noqa: F401 (IDENTIFICADOR e texto também saem daqui)
from .visoes_item import podar_elementos, validar_elementos, validar_inscritos, validar_visoes
from .votacao import conferir_votos

CORES = {"azul", "roxo", "verde", "laranja", "rosa", "grafite"}
CARGOS = {
    "projetista_mecanico": "Projetista mecânico",
    "projetista_eletrico": "Projetista elétrico",
    "projetista_civil": "Projetista civil",
    "engenheiro_mecanico": "Engenheiro mecânico",
    "engenheiro_eletrico": "Engenheiro elétrico",
    "engenheiro_civil": "Engenheiro civil",
    "projetista": "Projetista",
    "engenheiro": "Engenheiro",
    "documentacao": "Documentação (CEDOC)",
}
MAX_DIAS = 366
MAX_RESPONSAVEIS = 10
MAX_NIVEIS = 6  # tarefa principal + 5 níveis de subitens (EAP)
LARGURA_COLUNA = (60, 800)
LARGURA_TAREFA = (160, 900)


def responsaveis_da_tarefa(tarefa):
    """Lista de responsáveis; o primeiro também fica em "pessoa" para os demais módulos."""
    pessoas = tarefa.get("pessoas")
    if isinstance(pessoas, list) and pessoas:
        return list(pessoas)
    return [tarefa["pessoa"]] if tarefa.get("pessoa") else []


def quadro_vazio(titulo):
    return {
        "titulo": titulo,
        "grupos": [{"id": "g1", "nome": "Planejamento", "cor": "azul"}],
        "tarefas": [],
    }


def minhas_tarefas():
    """A mesma aba mostra a cada pessoa as tarefas dela: "@eu" é quem está vendo (site/js/regras-quadro.js)."""
    return {"id": "minhas", "tipo": "tabela", "nome": "Tarefas atribuídas a mim",
            "avancado": {"modo": "every", "regras": [{"campo": "pessoa", "op": "igual", "valor": "@eu"}]}}


TIPOS_COLUNA = {"pessoa", "crono", "status", "prazo", "arquivos", "texto", "numero", "lista",
                "prioridade", "check", "doc", "link", "formula", "quadro", "info", "avanco", "previsto", "desvio", "peso", "folga", "hh", "realizado", "eap",
                "conclusao", "farol", "pendencias", "reprogramacao", "depende", "longo", "tags", "semana",
                "identificador", "sequencia", "progresso", "criacao", "atualizacao", "espelho",
                "cronometro", "avaliacao", "telefone", "email", "hora", "local", "botao", "votacao", "cor", "pais", "fuso",
                "itens", "reflexo"}
COLUNAS_UNICAS = {"avanco", "previsto", "desvio", "peso", "folga", "hh", "realizado", "eap", "conclusao", "farol", "pendencias", "reprogramacao", "depende",
                  "identificador", "sequencia", "progresso", "criacao", "atualizacao", "espelho"}  # ligadas a campos próprios da tarefa: uma por quadro, id = tipo
TIPOS_ABA = {"tabela", "kanban", "calendario", "gantt", "grafico", "painel", "galeria", "doc", "formulario", "curva", "saude", "farol"}
TIPOS_WIDGET = {"total", "andamento", "parado", "feito", "status", "pessoas", "bateria", "gantt", "galeria", "tempo", "numero", "quadros", "atrasadas"}


def validar_subvista(config, colunas):
    """Apresentação própria da subtabela. As referências a campos excluídos expiram."""
    if not isinstance(config, dict):
        raise ValidationError("Configuração dos subitens inválida.")
    campos = {"nome", "cargo", "dias", *(c["id"] for c in colunas)}
    sub = {}
    if "nome_tarefa" in config:
        sub["nome_tarefa"] = texto(config["nome_tarefa"], 80, "Título dos subitens")
    if "altura" in config:
        altura = config["altura"]
        if type(altura) is not int or not 36 <= altura <= 144:
            raise ValidationError("Altura dos subitens inválida.")
        sub["altura"] = altura
    larguras = config.get("larguras", {})
    filtros = config.get("filtros", {})
    if not isinstance(larguras, dict) or not isinstance(filtros, dict):
        raise ValidationError("Larguras ou filtros dos subitens inválidos.")
    for chave, valor in larguras.items():
        if chave not in campos:
            continue
        minimo, maximo = LARGURA_TAREFA if chave == "nome" else LARGURA_COLUNA
        if type(valor) is not int or not minimo <= valor <= maximo:
            raise ValidationError("Largura dos subitens inválida.")
        sub.setdefault("larguras", {})[chave] = valor
    for chave, valor in filtros.items():
        if chave in campos and valor:
            sub.setdefault("filtros", {})[chave] = texto(valor, 4000, "Filtro de subitens")
    for opcao in ("ordenar", "agrupar"):
        chave = config.get(opcao)
        if isinstance(chave, str) and chave in campos:
            sub[opcao] = chave
    if "ordenar" in sub:
        sub["desc"] = config.get("desc") is True
    return sub


def validar_modulos(layout):
    if not isinstance(layout, dict):
        raise ValidationError("Configuração do quadro inválida.")

    def itens(lista, tipos):
        if not isinstance(lista, list) or len(lista) > 80:
            raise ValidationError("Use até 80 itens por lista do quadro.")
        vistos = set()
        for item in lista:
            if not isinstance(item, dict) or not isinstance(item.get("tipo"), str) or item["tipo"] not in tipos:
                raise ValidationError("Tipo de módulo inválido.")
            yield item, {"id": ident(item.get("id"), vistos), "tipo": item["tipo"],
                         "nome": texto(item.get("nome"), 80, "Nome")}

    colunas = []
    for original, coluna in itens(layout.get("colunas"), TIPOS_COLUNA):
        if coluna["id"] in {"status", "pessoa", "crono", "prazo", "arquivos"} and coluna["tipo"] != coluna["id"]:
            raise ValidationError("Tipo de coluna original inválido.")
        if (coluna["tipo"] in COLUNAS_UNICAS or coluna["id"] in COLUNAS_UNICAS) and coluna["tipo"] != coluna["id"]:
            raise ValidationError("As colunas ligadas ao planejamento usam o próprio tipo como identificador.")
        if original.get("oculta") is True:
            coluna["oculta"] = True
        if original.get("chave") is True and coluna["tipo"] == "texto" and not any(c.get("chave") for c in colunas):
            coluna["chave"] = True  # identifica a linha ao reimportar uma planilha
        if coluna["tipo"] == "lista" or (coluna["tipo"] in ("status", "prioridade", "tags") and "opcoes" in original):
            opcoes = original.get("opcoes", [])
            if not isinstance(opcoes, list) or len(opcoes) > 80:
                raise ValidationError("Lista de opções inválida.")
            coluna["opcoes"] = [texto(opcao, 80, "Opção") for opcao in opcoes]
            if "cores" in original:
                cores = original["cores"]
                if (not isinstance(cores, list) or len(cores) > len(opcoes)
                        or any(not isinstance(c, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", c) for c in cores)):
                    raise ValidationError("Cores das opções inválidas.")
                coluna["cores"] = cores
        if coluna["tipo"] in ("status", "prioridade") and ("extras" in original or "concluidos" in original):
            extras = original.get("extras", [])
            base = len(ORDEM_ETIQUETAS) if coluna["tipo"] == "status" else 4
            if (not isinstance(extras, list) or len(coluna.get("opcoes", [])) != base + len(extras)
                    or any(not isinstance(k, str) or not re.fullmatch(r"e_[a-zA-Z0-9_-]{1,38}", k) for k in extras)
                    or len(set(extras)) != len(extras)):
                raise ValidationError("Identificadores de etiquetas inválidos.")
            if "extras" in original:
                coluna["extras"] = extras
            if "concluidos" in original:
                fechados = original["concluidos"]
                permitidos = (set(STATUS) | set(extras)) - {"nao", "cancelado"}
                if (coluna["tipo"] != "status" or not isinstance(fechados, list) or not fechados
                        or any(not isinstance(k, str) or k not in permitidos for k in fechados)
                        or len(set(fechados)) != len(fechados)):
                    raise ValidationError("Selecione pelo menos um status válido para conclusão.")
                coluna["concluidos"] = fechados
        if coluna["tipo"] in ("status", "prioridade"):
            base = ORDEM_ETIQUETAS if coluna["tipo"] == "status" else ORDEM_PRIORIDADES
            chaves_etiquetas = set(base) | set(coluna.get("extras", ()))
            if "ordem" in original:
                ordem = original["ordem"]
                if (not isinstance(ordem, list) or len(ordem) != len(chaves_etiquetas)
                        or not all(isinstance(k, str) for k in ordem) or set(ordem) != chaves_etiquetas):
                    raise ValidationError("A ordem precisa incluir cada opção da coluna uma única vez.")
                coluna["ordem"] = ordem
            if "padrao" in original:
                padrao = original["padrao"]
                if not isinstance(padrao, str) or padrao not in chaves_etiquetas:
                    raise ValidationError("Escolha um padrão entre as opções desta coluna.")
                coluna["padrao"] = padrao
        if "cor" in original:
            cor = original["cor"]
            if not isinstance(cor, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", cor):
                raise ValidationError("Cor da coluna inválida.")
            coluna["cor"] = cor
        completar_coluna(original, coluna)
        largura = original.get("largura")
        if type(largura) is int and LARGURA_COLUNA[0] <= largura <= LARGURA_COLUNA[1]:
            coluna["largura"] = largura
        colunas.append(coluna)
    status_validos = set(STATUS) | set(coluna_status({"layout": {"colunas": colunas}}).get("extras", []))
    chaves = ["nome", "pessoa", "status", "prazo", "cargo", "dias", *(c["id"] for c in colunas)]
    abas = []
    for original, aba in itens(layout.get("abas"), TIPOS_ABA):
        if aba["tipo"] == "kanban":
            agrupaveis = ["status", "pessoa", *(c["id"] for c in colunas if c["tipo"] in ("prioridade", "status"))]
            if original.get("agrupar") in agrupaveis:
                aba["agrupar"] = original["agrupar"]
            if original.get("vazios") is False:
                aba["vazios"] = False
            if limites := validar_limites(original.get("limites", {}), colunas):
                aba["limites"] = limites
            if "ordem_cartoes" in original:
                ordens = original["ordem_cartoes"]
                if not isinstance(ordens, dict) or len(ordens) > 82:
                    raise ValidationError("Ordem de cartões inválida.")
                for campo, ids in ordens.items():
                    if campo not in agrupaveis:
                        continue  # a coluna pode ter sido removida em outra aba
                    if not isinstance(ids, list):
                        raise ValidationError("A ordem dos cartões deve ser uma lista.")
                    vistos = set()
                    if ids:
                        aba.setdefault("ordem_cartoes", {})[campo] = [ident(chave, vistos) for chave in ids]
            if "cartao" in original:
                campos = original["cartao"]
                if (not isinstance(campos, list) or len(campos) > 90
                        or not all(isinstance(k, str) for k in campos) or len(set(campos)) != len(campos)):
                    raise ValidationError("Campos do cartão inválidos.")
                disponiveis = {"@grupo", "@notas", "@sub", "pessoa", "status", "prazo", "crono", "arquivos",
                               "cargo", "dias", *(c["id"] for c in colunas)}
                aba["cartao"] = [k for k in campos if k in disponiveis]
        if aba["tipo"] == "tabela":
            if original.get("contar_itens") is True:
                aba["contar_itens"] = True
            if "subvista" in original:
                aba["subvista"] = validar_subvista(original["subvista"], colunas)
            if "subcolunas" in original:
                campos = original["subcolunas"]
                if (not isinstance(campos, list) or len(campos) > 82
                        or not all(isinstance(k, str) for k in campos) or len(set(campos)) != len(campos)):
                    raise ValidationError("Colunas dos subitens inválidas.")
                disponiveis = {"cargo", "dias", *(c["id"] for c in colunas)}
                aba["subcolunas"] = [k for k in campos if k in disponiveis]
            if "nome_tarefa" in original:
                aba["nome_tarefa"] = texto(original["nome_tarefa"], 80, "Título da tarefa")
            largura = original.get("largura_tarefa")
            if type(largura) is int and LARGURA_TAREFA[0] <= largura <= LARGURA_TAREFA[1]:
                aba["largura_tarefa"] = largura
            # cargo e dias: colunas derivadas do planejamento, que a tabela pode ocultar
            if original.get("agrupar") in chaves:
                aba["agrupar"] = original["agrupar"]
                aba["vazios"] = original.get("vazios") is True
                aba["grupo_desc"] = original.get("grupo_desc") is True
        if aba["tipo"] in ("tabela", "kanban"):
            if original.get("ordenar") in chaves:
                aba["ordenar"] = original["ordenar"]
                aba["desc"] = original.get("desc") is True
            regras = original.get("ordens", [])
            if not isinstance(regras, list) or len(regras) > 10:
                raise ValidationError("Classificação inválida.")
            if regras:
                aba["ordens"] = [{"coluna": r["coluna"], "desc": r.get("desc") is True}
                                 for r in regras if isinstance(r, dict) and r.get("coluna") in chaves]
            filtros = original.get("filtros", {})
            if not isinstance(filtros, dict):
                raise ValidationError("Filtros inválidos.")
            if filtros:
                aba["filtros"] = {k: texto(v, 4000, "Filtro") for k, v in filtros.items() if k in chaves}
            ocultas = original.get("ocultas")
            if ocultas is not None:
                if not isinstance(ocultas, list) or len(ocultas) > 80:
                    raise ValidationError("Visibilidade de colunas inválida.")
                aba["ocultas"] = [k for k in ocultas if k in chaves]
        if aba["tipo"] == "calendario":  # de que coluna vêm as datas e o que a cor mostra
            periodos = ["crono", *(c["id"] for c in colunas if c["tipo"] == "crono")]
            if original.get("data") in [*periodos, *(f"{p}:fim" for p in periodos), *(c["id"] for c in colunas if c["tipo"] == "prazo")]:
                aba["data"] = original["data"]
            if original.get("cor") == "grupo":
                aba["cor"] = "grupo"
        if aba["tipo"] == "painel":
            widgets = []
            for config, widget in itens(original.get("widgets", []), TIPOS_WIDGET):
                if isinstance(config.get("status"), str) and config["status"] in status_validos:
                    widget["status"] = config["status"]
                if widget["tipo"] == "numero" and config.get("coluna") in [c["id"] for c in colunas if c["tipo"] in ("numero", "formula")]:
                    widget["coluna"] = config["coluna"]
                widgets.append(widget)
            aba["widgets"] = widgets
        if aba["tipo"] == "doc" and original.get("conteudo"):
            aba["conteudo"] = texto(original["conteudo"], 20000, "Documento")
        completar_aba(original, aba, colunas)
        abas.append(aba)
    if not any(aba["id"] == "tabela" and aba["tipo"] == "tabela" for aba in abas):
        raise ValidationError("Mantenha a aba do quadro principal.")
    return {"colunas": colunas, "abas": abas}


def validar_hierarquia(tarefas):
    """Pai existente, no mesmo grupo, sem ciclos e até MAX_NIVEIS níveis."""
    por_id = {tarefa["id"]: tarefa for tarefa in tarefas}
    for tarefa in tarefas:
        atual, nivel, vistos = tarefa, 1, {tarefa["id"]}
        while pai_id := atual.get("pai"):
            pai = por_id.get(pai_id)
            if not pai or pai["grupo"] != tarefa["grupo"]:
                raise ValidationError("O subitem precisa pertencer a uma tarefa do mesmo grupo.")
            if pai_id in vistos:
                raise ValidationError("Uma tarefa não pode ficar dentro dela mesma.")
            vistos.add(pai_id)
            nivel += 1
            if nivel > MAX_NIVEIS:
                raise ValidationError(f"Use até {MAX_NIVEIS} níveis de tarefas.")
            atual = pai


def validar_tipos_vinculo(tipos, predecessoras):
    """{predecessora: {"tipo": TI|II|TT|IT, "defasagem": dias úteis}}; só guarda o que foge do padrão TI/0."""
    if not isinstance(tipos, dict):
        raise ValidationError("Os tipos de vínculo são inválidos.")
    validos = {}
    for chave, dados in tipos.items():
        if chave not in predecessoras or not isinstance(dados, dict):
            raise ValidationError("O tipo de vínculo precisa se referir a uma predecessora da tarefa.")
        tipo, defasagem = dados.get("tipo", "TI"), dados.get("defasagem", 0)
        if tipo not in TIPOS_VINCULO or type(defasagem) is not int or abs(defasagem) > MAX_DEFASAGEM:
            raise ValidationError("Tipo de vínculo ou defasagem inválidos.")
        if (tipo, defasagem) != ("TI", 0):
            validos[chave] = {"tipo": tipo, "defasagem": defasagem}
    return validos


def ligar(registros, vinculos, tipos):
    """Regrava as predecessoras de cada tarefa, só com as que existem no quadro."""
    ids = {registro["id"] for registro in registros}
    for registro in registros:
        registro.pop("predecessoras", None)
        registro.pop("tipos_vinculo", None)
        if mantidas := [chave for chave in vinculos.get(registro["id"], ()) if chave in ids]:
            registro["predecessoras"] = mantidas
            if dados := {k: v for k, v in tipos.get(registro["id"], {}).items() if k in mantidas}:
                registro["tipos_vinculo"] = dados


def validar_documento(documento, membros, importacao=False, *, preservar_vinculos_de=None, autor_atual=None, autor_id=None, excluidas=(), restaurar=None):
    if not isinstance(documento, dict):
        raise ValidationError("O quadro precisa conter título, grupos e tarefas.")
    titulo = texto(documento.get("titulo"), 80, "Título")
    # Clientes anteriores não enviam a configuração no PUT de uma tarefa.
    anterior = preservar_vinculos_de or {}
    layout = documento.get("layout", anterior.get("layout"))
    if layout is not None:
        # páginas abertas antes das abas da tarefa não as enviam: ficam as que o quadro já tem
        antes = (anterior.get("layout") or {}).get("visoes", [])
        visoes = layout.get("visoes", antes) if isinstance(layout, dict) else []
        layout = validar_modulos(layout)
        if visoes:
            layout["visoes"] = validar_visoes(visoes, {c["id"]: c["tipo"] for c in layout["colunas"]}, antes, autor_atual)
    colunas = {col["id"] for col in layout["colunas"]} if layout else set()
    principal = coluna_status({"layout": layout})
    padroes = padroes_tarefa(layout)
    padrao_status = padroes.pop("status", None)
    anteriores = coluna_status(anterior)
    regras_mudaram = principal.get("concluidos", ["feito"]) != anteriores.get("concluidos", ["feito"])
    antigas = {t["id"]: t for t in anterior.get("tarefas", [])}
    lembradas = {item["tarefa"]["id"]: item for item in excluidas if item["tarefa"]["id"] not in antigas}
    grupos = documento.get("grupos")
    tarefas = documento.get("tarefas")
    if not isinstance(grupos, list) or not grupos or not isinstance(tarefas, list):
        raise ValidationError("O quadro precisa ter pelo menos um grupo e uma lista de tarefas.")

    grupos_validos = []
    ids_grupos = set()
    for grupo in grupos:
        if not isinstance(grupo, dict) or not isinstance(grupo.get("cor"), str) or grupo["cor"] not in CORES:
            raise ValidationError("Há um grupo inválido no quadro.")
        grupos_validos.append({
            "id": ident(grupo.get("id"), ids_grupos),
            "nome": texto(grupo.get("nome"), 120, "Nome do grupo"),
            "cor": grupo["cor"],
        })

    vinculos_existentes = None if preservar_vinculos_de is None else {
        tarefa["id"]: tarefa.get("predecessoras", ()) for tarefa in preservar_vinculos_de["tarefas"]
    }
    tipos_existentes = {} if preservar_vinculos_de is None else {
        tarefa["id"]: tarefa.get("tipos_vinculo", {}) for tarefa in preservar_vinculos_de["tarefas"]
    }
    tarefas_validas = []
    ids_tarefas = set()
    for tarefa in tarefas:
        if not isinstance(tarefa, dict):
            raise ValidationError("Há uma tarefa inválida no quadro.")
        grupo = tarefa.get("grupo")
        responsavel = "" if importacao else tarefa.get("pessoa")
        nova = (preservar_vinculos_de is not None and isinstance(tarefa.get("id"), str)
                and tarefa["id"] not in antigas and tarefa["id"] not in lembradas)
        iniciar_status = nova and "status" not in tarefa and padrao_status
        status = operacional(principal, padrao_status) if iniciar_status else tarefa.get("status")
        if not isinstance(grupo, str) or grupo not in ids_grupos:
            raise ValidationError("Toda tarefa precisa pertencer a um grupo do quadro.")
        if not isinstance(responsavel, str) or (responsavel and responsavel not in membros):
            raise ValidationError("O responsável precisa fazer parte da equipe.")
        # "pessoas" traz todos os responsáveis; clientes antigos só enviam "pessoa"
        # e mantêm os demais enquanto o primeiro continuar o mesmo.
        pessoas = None if importacao else tarefa.get("pessoas")
        if pessoas is None and not importacao:
            chave = tarefa.get("id")
            anteriores = antigas.get(chave, {}).get("pessoas", []) if isinstance(chave, str) else []
            if anteriores and anteriores[0] == responsavel:
                pessoas = [pessoa for pessoa in anteriores if pessoa in membros]
        if pessoas is not None:
            if (not isinstance(pessoas, list) or len(pessoas) > MAX_RESPONSAVEIS
                    or any(not isinstance(pessoa, str) or pessoa not in membros for pessoa in pessoas)
                    or len(set(pessoas)) != len(pessoas)):
                raise ValidationError("Os responsáveis precisam fazer parte da equipe.")
            responsavel = pessoas[0] if pessoas else ""
        if not isinstance(status, str) or status not in STATUS:
            raise ValidationError("Há um status inválido no quadro.")
        inicio = data_opcional(tarefa.get("inicio", ""))
        fim = data_opcional(tarefa.get("fim", ""))
        if bool(inicio) != bool(fim) or fim < inicio:
            raise ValidationError("O cronograma precisa ter início e fim em ordem.")
        registro = {
            "id": ident(tarefa.get("id"), ids_tarefas),
            "grupo": grupo,
            "nome": texto(tarefa.get("nome"), 120, "Nome da tarefa"),
            "pessoa": responsavel,
            "status": status,
            "inicio": inicio,
            "fim": fim,
            "prazo": data_opcional(tarefa.get("prazo", "")),
        }
        if pessoas and len(pessoas) > 1:
            registro["pessoas"] = pessoas
        pai = tarefa.get("pai", antigas.get(registro["id"], {}).get("pai", ""))
        if pai:
            registro["pai"] = ident(pai, set())
        voltou = lembradas.get(registro["id"])
        if voltou and voltou.get("arquivo") and voltou["arquivo"] != restaurar:
            raise ValidationError("Restaure o cartão pelo arquivo do Kanban.")
        antiga = voltou["tarefa"] if voltou else antigas.get(registro["id"], {})
        lembrada = antiga if voltou else {}  # quem devolve uma tarefa excluída pode não conhecer todos os campos dela
        cargo = tarefa.get("cargo", lembrada.get("cargo", ""))
        conversa = tarefa.get("conversa", antiga.get("conversa", []))
        if conversa := conferir(conversa, antiga.get("conversa", []), autor=autor_atual, autor_id=autor_id, voltou=bool(voltou), importacao=importacao):
            registro["conversa"] = conversa
        campos = tarefa.get("campos", antiga.get("campos", {}))
        if not isinstance(campos, dict):
            raise ValidationError("Valores de coluna inválidos.")
        valores = {chave: texto(valor, 4000, "Valor da coluna") for chave, valor in campos.items()
                   if chave in colunas and valor != ""}
        # Clientes que já enviaram o mapa de campos podem ter deixado células
        # vazias de propósito, por exemplo numa cópia ou ao colar uma planilha.
        if nova and ("campos" not in tarefa or "status" not in tarefa):
            valores = padroes | valores
        if iniciar_status and padrao_status != status:
            valores.setdefault("status", padrao_status)
        # A mesma categoria operacional pode ter várias etiquetas no quadro.
        # Uma alteração por outro aplicativo pode fornecer só a categoria.
        if principal:
            chave = valores.get("status", status)
            if chave not in STATUS and chave not in principal.get("extras", []):
                raise ValidationError("Este status não existe mais no quadro.")
            if antiga and status != antiga["status"] and chave == etiqueta(antiga) and not regras_mudaram:
                chave = status
            if status == "feito" and chave == "feito" and not regras_mudaram and "status" not in valores:
                fechados = principal.get("concluidos", ["feito"])
                if "feito" not in fechados:
                    chave = fechados[0]
            status = registro["status"] = operacional(principal, chave)
            if chave != status:
                valores["status"] = chave
            else:
                valores.pop("status", None)
        if valores:
            registro["campos"] = valores
        anexos = tarefa.get("referencias", antiga.get("referencias", []))
        if not isinstance(anexos, list) or len(anexos) > 80:
            raise ValidationError("Lista de anexos inválida.")
        referencias = []
        for anexo in anexos:
            if not isinstance(anexo, dict) or anexo.get("tipo") not in ("link", "doc", "local"):
                raise ValidationError("Referência de arquivo inválida.")
            if anexo["tipo"] == "local" and importacao:
                continue
            valor = texto(anexo.get("valor"), 4000, "Conteúdo do anexo")
            if anexo["tipo"] == "link" and not valor.lower().startswith(("https://", "http://")):
                raise ValidationError("Use um link HTTP ou HTTPS.")
            if anexo["tipo"] == "local":
                raise ValidationError("Envie arquivos locais pela biblioteca do quadro.")
            referencias.append({"tipo": anexo["tipo"], "nome": texto(anexo.get("nome"), 120, "Anexo"), "valor": valor})
        if referencias:
            registro["referencias"] = referencias
        if not isinstance(cargo, str) or (cargo and cargo not in CARGOS):
            raise ValidationError("Escolha um cargo válido para a tarefa.")
        if cargo:
            registro["cargo"] = cargo
        for campo, limite in (("dias", MAX_DIAS), ("ordem_planejada", 2_147_483_647)):
            valor = tarefa.get(campo, lembrada.get(campo))
            if valor is not None:
                if type(valor) is not int or not 1 <= valor <= limite:
                    raise ValidationError("A duração ou a posição planejada da tarefa é inválida.")
                registro[campo] = valor
        # chave da planilha de origem: reimportar atualiza a tarefa em vez de duplicar
        if ref_externa := tarefa.get("ref_externa") or antiga.get("ref_externa"):
            registro["ref_externa"] = texto(ref_externa, 200, "Identificador externo")
        peso = tarefa.get("peso", antiga.get("peso"))
        if peso is not None:
            if type(peso) not in (int, float) or not 0 < peso <= 100000:
                raise ValidationError("O peso da tarefa deve ser maior que zero.")
            registro["peso"] = peso
        hh = tarefa.get("hh", antiga.get("hh"))
        if hh is not None:
            if type(hh) not in (int, float) or not 0 < hh <= 100000:
                raise ValidationError("As horas planejadas devem ser maiores que zero.")
            registro["hh"] = hh
        marco = tarefa.get("marco", antiga.get("marco"))
        if marco is not None and type(marco) is not bool:
            raise ValidationError("O tipo da tarefa é inválido.")
        if marco:  # duração zero: um dia só, sem dias úteis nem horas
            registro["marco"] = True
            registro["inicio"] = registro["fim"]
            registro.pop("dias", None)
            registro.pop("hh", None)
        avanco = tarefa.get("avanco", antiga.get("avanco"))
        if avanco is not None:
            if type(avanco) is not int or not 0 <= avanco <= 100:
                raise ValidationError("O avanço da tarefa deve estar entre 0% e 100%.")
            registro["avanco"] = avanco
        # data real de conclusão: só existe enquanto a tarefa está concluída
        conclusao = data_opcional(tarefa.get("conclusao", antiga.get("conclusao")) or "")
        if iniciar_status and status == "feito" and not importacao and not conclusao:
            conclusao = timezone.localdate().isoformat()
        if conclusao and status == "feito":
            registro["conclusao"] = conclusao
        if recorrencia := validar_recorrencia(tarefa.get("recorrencia", antiga.get("recorrencia"))):
            registro["recorrencia"] = recorrencia
        # qual ocorrência nasceu desta: quem escreve é o servidor (ver orbita.recorrencia)
        if proxima := (tarefa if preservar_vinculos_de is None and not importacao else antiga).get("proxima"):
            registro["proxima"] = ident(proxima, set())
        if not importacao and (inscritos := validar_inscritos(tarefa.get("inscritos", antiga.get("inscritos")), membros)):
            registro["inscritos"] = inscritos
        if elementos := validar_elementos(tarefa.get("elementos", antiga.get("elementos"))):
            registro["elementos"] = elementos
        if vinculos_existentes is None:
            predecessoras = tarefa.get("predecessoras", [])
            if not isinstance(predecessoras, list):
                raise ValidationError("A lista de tarefas predecessoras é inválida.")
            if predecessoras:
                vistos = set()
                registro["predecessoras"] = sorted(ident(valor, vistos) for valor in predecessoras)
                tipos = validar_tipos_vinculo(tarefa.get("tipos_vinculo", {}), registro["predecessoras"])
                if tipos:
                    registro["tipos_vinculo"] = tipos
        tarefas_validas.append(registro)
    if vinculos_existentes is not None:
        ligar(tarefas_validas, vinculos_existentes, tipos_existentes)
        if voltam := {chave: item for chave, item in lembradas.items() if chave in ids_tarefas}:
            ligar(tarefas_validas, *devolver_vinculos(voltam, vinculos_existentes, tipos_existentes))
            try:
                ordenar_dependencias(tarefas_validas)
            except ValidationError:  # um vínculo feito depois da exclusão fecharia um ciclo: os antigos ficam de fora
                ligar(tarefas_validas, vinculos_existentes, tipos_existentes)
    validar_hierarquia(tarefas_validas)
    pais = {registro.get("pai") for registro in tarefas_validas}
    for registro in tarefas_validas:
        if registro["id"] in pais:
            registro.pop("marco", None)  # com subitens a tarefa é um pacote
    ordenar_dependencias(tarefas_validas)
    podar_elementos(tarefas_validas, (layout or {}).get("visoes", ()))
    resultado = {"titulo": titulo, "grupos": grupos_validos, "tarefas": tarefas_validas}
    if layout is not None:
        # A sequência da tabela e os vínculos de subitens não dependem do Kanban.
        for aba in layout["abas"]:
            if "ordem_cartoes" in aba:
                ordens = {k: [i for i in ids if i in ids_tarefas] for k, ids in aba["ordem_cartoes"].items()}
                aba["ordem_cartoes"] = {k: ids for k, ids in ordens.items() if ids}
                if not aba["ordem_cartoes"]:
                    del aba["ordem_cartoes"]
        resultado["layout"] = layout
    if inicio_planejado := data_opcional(documento.get("inicio_planejado", "")):
        resultado["inicio_planejado"] = inicio_planejado
    if molde := documento.get("molde"):
        resultado["molde"] = texto(molde, 80, "Molde")
    if preservar_vinculos_de is not None:
        if autor_id:
            conferir_votos(resultado, preservar_vinculos_de, excluidas, str(autor_id))
        verificar_limites(preservar_vinculos_de, resultado)
    return resultado
