"""As abas que a equipe cria na janela da tarefa, as ferramentas de cada uma e quem acompanha a tarefa.

As abas ficam em layout["visoes"] e valem para todas as tarefas do quadro. O que muda de uma tarefa para outra fica nela:
"inscritos" (quem recebe aviso das atualizações) e "elementos" ({ferramenta: [tarefas escolhidas]}).
"""
from django.core.exceptions import ValidationError
from django.utils import timezone

from .validacao import IDENTIFICADOR, data_opcional, ident, texto

FERRAMENTAS = {"info", "arquivos", "texto", "conectados", "subitens", "tabela", "grafico", "gantt", "emails", "atividade"}
FONTES = {"subitens", "grupo", "quadro", "escolhidas"}
MAX_VISOES, MAX_FERRAMENTAS, MAX_ELEMENTOS, MAX_INSCRITOS = 20, 20, 50, 100


def _lista(valor, limite, mensagem):
    if not isinstance(valor, list) or len(valor) > limite or not all(isinstance(item, dict) for item in valor):
        raise ValidationError(mensagem)
    return valor


def _ferramenta(bruta, vistos, colunas):
    tipo = bruta.get("tipo")
    if not isinstance(tipo, str) or tipo not in FERRAMENTAS:
        raise ValidationError("Ferramenta desconhecida na visualização da tarefa.")
    limpa = {"id": ident(bruta.get("id"), vistos), "tipo": tipo, "nome": texto(bruta.get("nome"), 80, "Nome da ferramenta")}
    if bruta.get("meia") is True:
        limpa["meia"] = True
    if tipo in ("tabela", "grafico", "gantt") and isinstance(bruta.get("fonte"), str) and bruta["fonte"] in FONTES:
        limpa["fonte"] = bruta["fonte"]
    if tipo == "grafico" and bruta.get("por") == "pessoa":
        limpa["por"] = "pessoa"
    if tipo == "texto" and isinstance(bruta.get("coluna"), str) and colunas.get(bruta["coluna"]) in ("texto", "longo"):
        limpa["coluna"] = bruta["coluna"]
    if tipo in ("info", "tabela", "subitens") and isinstance(bruta.get("colunas"), list):
        # a coluna pode ter sido excluída do quadro: sai daqui também
        limpa["colunas"] = [c for c in dict.fromkeys(c for c in bruta["colunas"] if isinstance(c, str)) if c in colunas]
    if tipo in ("tabela", "subitens") and isinstance(bruta.get("filtro"), dict):
        filtro = {k: v for k in ("status", "pessoa") if isinstance(v := bruta["filtro"].get(k), str) and IDENTIFICADOR.fullmatch(v)}
        if filtro:
            limpa["filtro"] = filtro
    return limpa


def _origem(bruta):
    """Quem criou, como já estava escrito num documento que vem do próprio servidor (transferência, modelo) ou de um arquivo."""
    por, em = bruta.get("por"), bruta.get("em")
    return {"por": texto(por, 80, "Autor") if por else "", "em": data_opcional(em) if em else ""}


def validar_visoes(brutas, colunas, anteriores, autor):
    """`colunas`: {id: tipo}. Com `autor`, quem criou e quando é o servidor que escreve; o que já existia não muda."""
    antigas = {v["id"]: v for v in anteriores}
    ids, ids_ferramentas, visoes = set(), set(), []
    for bruta in _lista(brutas, MAX_VISOES, f"Use até {MAX_VISOES} visualizações na janela da tarefa."):
        visao = {"id": ident(bruta.get("id"), ids), "nome": texto(bruta.get("nome"), 80, "Nome da visualização")}
        origem = antigas.get(visao["id"]) or ({"por": autor, "em": timezone.localdate().isoformat()} if autor else _origem(bruta))
        visao |= {campo: origem[campo] for campo in ("por", "em") if origem.get(campo)}
        if bruta.get("fixa") is True:
            visao["fixa"] = True
        visao["ferramentas"] = [
            _ferramenta(item, ids_ferramentas, colunas)
            for item in _lista(bruta.get("ferramentas", []), MAX_FERRAMENTAS, f"Use até {MAX_FERRAMENTAS} ferramentas em cada visualização.")
        ]
        visoes.append(visao)
    return visoes


def validar_inscritos(valor, membros):
    """Quem saiu da equipe deixa de acompanhar, sem travar a gravação."""
    if valor is None:
        return []
    if not isinstance(valor, list) or not all(isinstance(p, str) for p in valor):
        raise ValidationError("Lista de inscritos inválida.")
    return [p for p in dict.fromkeys(valor) if p in membros][:MAX_INSCRITOS]


def validar_elementos(valor):
    if valor is None:
        return {}
    if not isinstance(valor, dict) or len(valor) > MAX_VISOES * MAX_FERRAMENTAS:
        raise ValidationError("Lista de tarefas escolhidas inválida.")
    limpos = {}
    for chave, ids in valor.items():
        if not IDENTIFICADOR.fullmatch(chave) or not isinstance(ids, list) or not all(isinstance(i, str) and IDENTIFICADOR.fullmatch(i) for i in ids):
            raise ValidationError("Lista de tarefas escolhidas inválida.")
        if len(ids := list(dict.fromkeys(ids))) > MAX_ELEMENTOS:
            raise ValidationError(f"Escolha até {MAX_ELEMENTOS} tarefas em cada ferramenta.")
        if ids:
            limpos[chave] = ids
    return limpos


def podar_elementos(tarefas, visoes):
    """Só ficam as escolhas de ferramentas e de tarefas que ainda existem."""
    ferramentas = {f["id"] for v in visoes for f in v["ferramentas"]}
    ids = {t["id"] for t in tarefas}
    for tarefa in tarefas:
        if "elementos" not in tarefa:
            continue
        restam = {chave: mantidas for chave, escolhidas in tarefa.pop("elementos").items()
                  if chave in ferramentas and (mantidas := [i for i in escolhidas if i in ids and i != tarefa["id"]])}
        if restam:
            tarefa["elementos"] = restam
