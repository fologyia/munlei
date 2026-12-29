import re
from contextvars import ContextVar
from uuid import UUID

from django.utils import timezone

from .avisos import avisar_mudancas
from .documentos import CARGOS
from .models import EventoAuditoria
from .recorrencia import descrever as descrever_recorrencia
from .status import STATUS

Acao = EventoAuditoria.Acao
Objeto = EventoAuditoria.Objeto
CAMPOS = {
    "titulo": "Título",
    "nome": "Nome",
    "cor": "Cor",
    "ordem_grupos": "Ordem dos grupos",
    "ordem_tarefas": "Ordem das tarefas",
    "grupo": "Grupo",
    "pessoa": "Responsável",
    "pessoas": "Outros responsáveis",
    "status": "Status",
    "inicio": "Início do cronograma",
    "fim": "Fim do cronograma",
    "prazo": "Prazo",
    "atualizacoes": "Atualizações publicadas",
    "conversa_editada": "Atualização editada ou excluída",
    "recorrencia": "Repetição",
    "proxima": "Próxima ocorrência",
    "pai": "Tarefa principal",
    "posicao": "Posição",
    "papel": "Papel",
    "acesso": "Acesso",
    "email": "E-mail",
    "expira_em": "Validade",
    "situacao": "Situação",
    "motivo": "Motivo",
    "cargo": "Cargo",
    "dias": "Dias úteis estimados",
    "ordem_planejada": "Ordem no cronograma",
    "predecessoras": "Tarefas predecessoras",
    "tipos_vinculo": "Tipos de vínculo e defasagens",
    "inicio_planejado": "Data de início do plano",
    "molde": "Molde",
    "passos": "Etapas do molde",
    "disciplina": "Disciplina",
    "horas_semanais": "Horas disponíveis por semana",
    "pessoa_ausencia": "Pessoa",
    "avisar_atribuicao": "Aviso de atribuição",
    "avisar_bloqueio": "Aviso de tarefa parada",
    "avisar_prazo": "Aviso de prazo",
    "antecedencia_prazo": "Antecedência em dias",
    "orientacoes_ia": "Orientações da equipe",
    "arquivo_tipo": "Tipo de arquivo",
    "arquivo_tamanho": "Tamanho em bytes",
    "arquivo_tarefa": "Tarefa vinculada",
    "colunas": "Colunas do quadro",
    "abas": "Visualizações",
    "visoes": "Visualizações da tarefa",
    "inscritos": "Inscritos",
    "referencias": "Anexos vinculados",
    "avanco": "Avanço físico (%)",
    "peso": "Peso",
    "hh": "Horas planejadas",
    "marco": "Marco (duração zero)",
    "conclusao": "Data de conclusão",
    "reprogramacao": "Reprogramação",
    "motivo_reprogramacao": "Motivo da reprogramação",
    "pendencia": "Pendência",
    "avanco_ligado": "Avanço ligado ao cronograma",
    "horas": "Horas",
    "data_apontamento": "Data do trabalho",
    "pessoa_apontamento": "Quem trabalhou",
    "codigo": "Código",
    "descricao": "Descrição",
    "prioridade": "Prioridade",
    "estado": "Estado",
    "responsavel_projeto": "Responsável pelo projeto",
    "disciplina_projeto": "Disciplina predominante",
    "quadros_projeto": "Quadros do projeto",
    "projeto_quadro": "Projeto do quadro",
    "tipo_quadro": "Tipo de quadro",
    "automacao": "Automação",
    "dependencias": "Quando a data muda, quem depende",
}


class Sistema:
    """Quem assina o que o Órbita faz sem uma pessoa: uma automação por horário, um formulário."""
    id = pk = UUID(int=0)
    email = ""

    def __init__(self, nome):
        self.first_name = nome


def comparar(antes, depois):
    return {
        chave: {"antes": antes.get(chave), "depois": depois.get(chave)}
        for chave in dict.fromkeys((*antes, *depois))
        if (antes.get(chave) or None) != (depois.get(chave) or None)
    }


PELA_IA = ContextVar("pela_ia", default=False)  # ligado enquanto a IA age a pedido da pessoa (orbita.agente_acoes)


def com_origem(contexto):
    return (contexto or {}) | ({"ia": True} if PELA_IA.get() else {})


def registrar(equipe, autor, acao, objeto, alvo_id, alvo_nome, *, antes=None, depois=None, quadro=None, contexto=None, quando=None):
    """`quando`: o mesmo instante para tudo o que foi mudado de uma vez, que o histórico mostra junto."""
    return equipe.eventos.create(
        ocorrido_em=quando or timezone.now(),
        autor_id=autor.id, autor_nome=autor.first_name, autor_email=autor.email, acao=acao, objeto=objeto,
        alvo_id=str(alvo_id), alvo_nome=alvo_nome, mudancas=comparar(antes or {}, depois or {}),
        contexto=com_origem(contexto), quadro_id=quadro.id if quadro else None, quadro_nome=quadro.documento["titulo"] if quadro else "",
    )


def referencia(identificador, nomes):
    return {"id": identificador, "nome": nomes.get(identificador, identificador)} if identificador else None


def ordem_alterada(antes, depois):
    comuns = set(antes).intersection(depois)
    return [item for item in antes if item in comuns] != [item for item in depois if item in comuns]


def ordem_com_nomes(itens, registros):
    return [{"id": item, "nome": registros[item]["nome"]} for item in itens]


def registrar_quadro(quadro, autor, anterior, nomes_pessoas, *, importado=False, restauradas=(), arquivando=False, transferidas=None, automacoes=None):
    atual = quadro.documento
    novo = anterior is None
    anterior = anterior or {"grupos": [], "tarefas": []}
    instante = timezone.now()
    eventos = []
    criacao = Acao.IMPORTACAO if importado else Acao.CRIACAO

    def registrar_evento(objeto, alvo_id, alvo_nome, antes, depois, *, acao=Acao.ALTERACAO, contexto=None):
        mudancas = comparar(antes, depois)
        if mudancas:
            eventos.append(EventoAuditoria(
                equipe_id=quadro.equipe_id, quadro_id=quadro.id, quadro_nome=atual["titulo"],
                autor_id=autor.id, autor_nome=autor.first_name, autor_email=autor.email, ocorrido_em=instante,
                acao=acao, objeto=objeto, alvo_id=str(alvo_id), alvo_nome=alvo_nome,
                mudancas=mudancas, contexto=com_origem(contexto),
            ))

    grupos_antigos = {grupo["id"]: grupo for grupo in anterior["grupos"]}
    grupos_atuais = {grupo["id"]: grupo for grupo in atual["grupos"]}
    tarefas_antigas = {tarefa["id"]: tarefa for tarefa in anterior["tarefas"]}
    tarefas_atuais = {tarefa["id"]: tarefa for tarefa in atual["tarefas"]}
    nomes_grupos_antigos = {grupo_id: grupo["nome"] for grupo_id, grupo in grupos_antigos.items()}
    nomes_grupos_atuais = {grupo_id: grupo["nome"] for grupo_id, grupo in grupos_atuais.items()}

    quadro_antes = {campo: anterior.get(campo) for campo in ("titulo", "inicio_planejado", "molde")}
    quadro_depois = {campo: atual.get(campo) for campo in ("titulo", "inicio_planejado", "molde")}
    for campo in ("colunas", "abas", "visoes"):
        antes = anterior.get("layout", {}).get(campo, [])
        depois = atual.get("layout", {}).get(campo, [])
        if antes != depois:
            def descrever(itens):
                descricoes, nomes = [], {c["id"]: c["nome"] for c in itens}
                for item in itens:
                    detalhes = [item["nome"]]
                    if item.get("oculta"):
                        detalhes.append("oculta")
                    detalhes.extend(item.get("opcoes", []))
                    detalhes.extend(widget["nome"] for widget in item.get("widgets", []))
                    detalhes.extend(ferramenta["nome"] for ferramenta in item.get("ferramentas", []))
                    for config in ("ordenar", "agrupar", "unidade", "casas", "agregar", "rotulo"):
                        if item.get(config) is not None:
                            detalhes.append(f"{config} {item[config]}")
                    if item.get("descricao"):
                        detalhes.append(f"descrição “{item['descricao'][:120]}”")
                    if item.get("formula"):  # guarda os identificadores; aqui saem os nomes
                        detalhes.append("fórmula " + re.sub(r"\{([^{}]+)\}", lambda m: "{" + nomes.get(m[1], m[1]) + "}", item["formula"]))
                    if item.get("avancado"):
                        detalhes.append(f"filtro avançado com {len(item['avancado']['regras'])} regra(s)")
                    if item.get("realce"):
                        detalhes.append(f"{len(item['realce'])} regra(s) de cor")
                    if item.get("quadros"):
                        detalhes.append(f"mais {len(item['quadros'])} quadro(s)")
                    if item.get("desc"):
                        detalhes.append("decrescente")
                    descricoes.append(" · ".join(detalhes))
                return " → ".join(descricoes)
            quadro_antes[campo] = descrever(antes)
            quadro_depois[campo] = descrever(depois)
    if ordem_alterada(grupos_antigos, grupos_atuais):
        quadro_antes["ordem_grupos"] = ordem_com_nomes(grupos_antigos, grupos_antigos)
        quadro_depois["ordem_grupos"] = ordem_com_nomes(grupos_atuais, grupos_atuais)
    if ordem_alterada(tarefas_antigas, tarefas_atuais):
        quadro_antes["ordem_tarefas"] = ordem_com_nomes(tarefas_antigas, tarefas_antigas)
        quadro_depois["ordem_tarefas"] = ordem_com_nomes(tarefas_atuais, tarefas_atuais)
    registrar_evento(
        Objeto.QUADRO, quadro.id, atual["titulo"], quadro_antes, quadro_depois,
        acao=criacao if novo else Acao.ALTERACAO,
    )

    pos_grupos_antigos = {gid: indice for indice, gid in enumerate(grupos_antigos, 1)}
    pos_grupos_atuais = {gid: indice for indice, gid in enumerate(grupos_atuais, 1)}
    for gid in dict.fromkeys((*grupos_antigos, *grupos_atuais)):
        antigo, grupo = grupos_antigos.get(gid), grupos_atuais.get(gid)
        antes = {chave: antigo[chave] for chave in ("nome", "cor")} if antigo else {}
        depois = {chave: grupo[chave] for chave in ("nome", "cor")} if grupo else {}
        if not antigo or not grupo:
            antes["posicao"] = pos_grupos_antigos.get(gid)
            depois["posicao"] = pos_grupos_atuais.get(gid)
        acao = criacao if not antigo else Acao.EXCLUSAO if not grupo else Acao.ALTERACAO
        registrar_evento(Objeto.GRUPO, gid, (grupo or antigo)["nome"], antes, depois, acao=acao)

    posicoes_antigas = {tid: indice for indice, tid in enumerate(tarefas_antigas, 1)}
    posicoes_atuais = {tid: indice for indice, tid in enumerate(tarefas_atuais, 1)}
    for tid in dict.fromkeys((*tarefas_antigas, *tarefas_atuais)):
        antigo, tarefa = tarefas_antigas.get(tid), tarefas_atuais.get(tid)
        if antigo == tarefa:
            continue
        campos = ("nome", "grupo", "pai", "pessoa", "status", "inicio", "fim", "prazo", "cargo", "dias", "ordem_planejada", "avanco", "peso", "hh", "marco")
        antes = {campo: antigo.get(campo) for campo in campos} if antigo else {}
        depois = {campo: tarefa.get(campo) for campo in campos} if tarefa else {}
        chaves_colunas = {}
        for registro, valores, documento in ((antigo, antes, anterior), (tarefa, depois, atual)):
            if registro:
                rotulos = {col["id"]: col["nome"] for col in documento.get("layout", {}).get("colunas", [])}
                for chave, valor in registro.get("campos", {}).items():
                    rotulo = f"Coluna · {rotulos.get(chave, chave)}"
                    if list(rotulos.values()).count(rotulos.get(chave)) > 1:
                        rotulo = f"{rotulo} ({chave})"
                    valores[rotulo] = valor
                    chaves_colunas[rotulo] = chave
                notas = sum(m["tipo"] == "nota" for m in registro.get("conversa", []))
                if notas:
                    valores["atualizacoes"] = notas
                if registro.get("recorrencia"):
                    valores["recorrencia"] = descrever_recorrencia(registro["recorrencia"])
                if registro.get("inscritos"):
                    valores["inscritos"] = ", ".join(nomes_pessoas.get(p, "Ex-membro") for p in registro["inscritos"])
                if registro.get("referencias"):
                    valores["referencias"] = ", ".join(item["nome"] for item in registro["referencias"])
        if antigo and tarefa:
            notas = ([m for m in t.get("conversa", []) if m["tipo"] == "nota"] for t in (antigo, tarefa))
            if editadas := [(a["texto"], b["texto"]) for a, b in zip(*notas) if a["texto"] != b["texto"]]:
                antes["conversa_editada"], depois["conversa_editada"] = (" | ".join(textos)[:400] for textos in zip(*editadas))
            if tarefa.get("proxima") and not antigo.get("proxima"):  # a regra passou para a ocorrência seguinte
                antes.pop("recorrencia", None)
                nova = tarefas_atuais.get(tarefa["proxima"], {})
                depois["proxima"] = nova.get("prazo") or nova.get("fim")
        if antes.get("grupo") != depois.get("grupo"):
            antes["posicao"] = posicoes_antigas.get(tid)
            depois["posicao"] = posicoes_atuais.get(tid)
            antes["grupo"] = referencia(antes.get("grupo"), nomes_grupos_antigos)
            depois["grupo"] = referencia(depois.get("grupo"), nomes_grupos_atuais)
        extras_antes = (antigo or {}).get("pessoas", [])[1:]
        extras_depois = (tarefa or {}).get("pessoas", [])[1:]
        if extras_antes != extras_depois:
            antes["pessoas"] = ", ".join(nomes_pessoas.get(p, "Ex-membro") for p in extras_antes) or None
            depois["pessoas"] = ", ".join(nomes_pessoas.get(p, "Ex-membro") for p in extras_depois) or None
        if antes.get("pessoa") != depois.get("pessoa"):
            antes["pessoa"] = referencia(antes.get("pessoa"), nomes_pessoas)
            depois["pessoa"] = referencia(depois.get("pessoa"), nomes_pessoas)
        if antes.get("pai") != depois.get("pai"):
            antes["pai"] = referencia(antes.get("pai"), {tid: item["nome"] for tid, item in tarefas_antigas.items()})
            depois["pai"] = referencia(depois.get("pai"), {tid: item["nome"] for tid, item in tarefas_atuais.items()})
        vinculos_antes = antigo.get("predecessoras", ()) if antigo else ()
        vinculos_depois = tarefa.get("predecessoras", ()) if tarefa else ()
        if vinculos_antes != vinculos_depois:
            antes["predecessoras"] = ordem_com_nomes(vinculos_antes, tarefas_antigas)
            depois["predecessoras"] = ordem_com_nomes(vinculos_depois, tarefas_atuais)

        tipos_antes = (antigo or {}).get("tipos_vinculo", {})
        tipos_depois = (tarefa or {}).get("tipos_vinculo", {})
        if tipos_antes != tipos_depois:
            def descrever(tipos, tarefas_ref):
                return "; ".join(
                    f"{tarefas_ref.get(chave, {}).get('nome', 'Tarefa removida')}: {d['tipo']} {d['defasagem']:+d} dia(s) útil(eis)"
                    for chave, d in sorted(tipos.items())
                ) or None
            antes["tipos_vinculo"] = descrever(tipos_antes, tarefas_antigas)
            depois["tipos_vinculo"] = descrever(tipos_depois, tarefas_atuais)

        contexto = {
            "colunas": chaves_colunas,
            "responsavel": referencia(tarefa["pessoa"], nomes_pessoas) if tarefa else None,
            "responsavel_anterior": referencia(antigo["pessoa"], nomes_pessoas) if antigo else None,
            "novos_responsaveis": [p for p in extras_depois if p not in extras_antes],
        }
        if arquivando and not tarefa:
            contexto["arquivada"] = True
        if transferidas and tid in transferidas:
            contexto["transferida"] = transferidas[tid]
        if tid in restauradas:
            contexto["restaurada"] = True
        if automacoes and tid in automacoes:
            contexto["automacoes"] = automacoes[tid]
        if tarefa and depois["status"] == "feito" and antes.get("status") != "feito":
            contexto["prazo"] = tarefa["prazo"]
        acao = criacao if not antigo else Acao.EXCLUSAO if not tarefa else Acao.ALTERACAO
        registrar_evento(Objeto.TAREFA, tid, (tarefa or antigo)["nome"], antes, depois, acao=acao, contexto=contexto)

    EventoAuditoria.objects.bulk_create(eventos)
    avisar_mudancas(quadro, eventos)


def formatar_valor(campo, valor):
    if isinstance(valor, bool):
        return "Ativado" if valor else "Desativado"
    if not valor and valor != 0:
        return "—"
    if campo == "passos":
        return " → ".join(
            f'{passo["fase"]} · {passo["nome"]} · {CARGOS.get(passo["cargo"], "Cargo livre")} · {passo["dias"]} d'
            + (f' · peso {passo["peso"]}' if passo.get("peso") else "")
            for passo in valor
        )
    if isinstance(valor, list):
        return " → ".join(item["nome"] for item in valor) or "—"
    if isinstance(valor, dict):
        return valor["nome"]
    if campo == "status":
        return STATUS.get(valor, valor)
    if campo == "cargo":
        return CARGOS.get(valor, valor)
    return valor
