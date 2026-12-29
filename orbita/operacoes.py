"""Gravação do quadro por operações.

O cliente envia só o que mudou (campos de tarefas, tarefas criadas, excluídas
ou movidas, novas atualizações). O servidor aplica as operações sobre a versão
atual do quadro, dentro da transação que bloqueia a equipe. Assim, duas pessoas
que editam células diferentes ao mesmo tempo não entram em conflito: só há
conflito quando a mesma célula mudou dos dois lados.
"""
from copy import deepcopy

from django.core.exceptions import ValidationError

from .avanco import descendentes
from .status import STATUS, coluna_status, etiqueta, operacional
from .documentos import IDENTIFICADOR, responsaveis_da_tarefa
from .votacao import colunas_de_votacao, com_voto

CAMPOS = {"nome", "status", "etiqueta", "inicio", "fim", "prazo", "pessoas", "cargo", "dias", "referencias", "avanco", "peso", "hh", "marco", "conclusao", "recorrencia",
          "inscritos", "elementos"}
OPCIONAIS = {"dias", "avanco", "peso", "hh", "marco", "conclusao", "recorrencia"}  # vazio remove o campo
MAX_OPERACOES = 2000
AUSENTE = object()


class ConflitoOperacao(Exception):
    """A mesma informação mudou no servidor desde a versão que o cliente editou."""


def _ident(valor):
    if not isinstance(valor, str) or not IDENTIFICADOR.fullmatch(valor):
        raise ValidationError("Operação com identificador inválido.")
    return valor


def _ler(tarefa, campo):
    if campo == "etiqueta":
        return etiqueta(tarefa)
    if campo == "pessoas":
        return responsaveis_da_tarefa(tarefa)
    if campo.startswith("campos."):
        return tarefa.get("campos", {}).get(campo[7:], "")
    if campo == "referencias":
        return tarefa.get("referencias", [])
    if campo == "inscritos":
        return tarefa.get("inscritos", [])
    if campo == "elementos":
        return tarefa.get("elementos", {})
    return tarefa.get(campo, "")


def _gravar(tarefa, campo, valor):
    if campo == "pessoas":
        if not isinstance(valor, list):
            raise ValidationError("Lista de responsáveis inválida.")
        tarefa["pessoas"] = valor
        tarefa["pessoa"] = valor[0] if valor and isinstance(valor[0], str) else ""
    elif campo.startswith("campos."):
        campos = tarefa.setdefault("campos", {})
        if valor in ("", None):
            campos.pop(campo[7:], None)
        else:
            campos[campo[7:]] = valor
    elif campo in OPCIONAIS and valor in ("", None):
        tarefa[campo] = None  # nulo explícito: a validação remove (ausente manteria o valor anterior)
    else:
        tarefa[campo] = valor


def _somar_inscritos(atual, antes, valor):
    """Duas pessoas podem começar a acompanhar ao mesmo tempo: vale o que cada uma pôs e tirou, e não a lista inteira."""
    if not all(isinstance(lista, list) and all(isinstance(p, str) for p in lista) for lista in (antes, valor)):
        raise ValidationError("Lista de inscritos inválida.")
    return [p for p in atual if p in valor or p not in antes] + [p for p in valor if p not in atual and p not in antes]


def _posicionar(tarefas, tarefa, depois):
    """Insere logo após `depois`; sem ele, no fim do próprio grupo (ou no início)."""
    if depois is None:
        tarefas.insert(0, tarefa)
        return
    for indice, atual in enumerate(tarefas):
        if atual["id"] == depois:
            tarefas.insert(indice + 1, tarefa)
            return
    ultimo = max((i for i, atual in enumerate(tarefas) if atual["grupo"] == tarefa["grupo"]), default=None)
    tarefas.insert(len(tarefas) if ultimo is None else ultimo + 1, tarefa)


def aplicar_operacoes(documento, operacoes, autor_id=None):
    """Devolve um novo documento com as operações aplicadas (sem validar o resultado)."""
    if not isinstance(operacoes, list) or not operacoes or len(operacoes) > MAX_OPERACOES:
        raise ValidationError("Envie entre 1 e 2000 operações.")
    novo = deepcopy(documento)
    tarefas = novo["tarefas"]
    votacoes = {f"campos.{chave}" for chave in colunas_de_votacao(novo)} if autor_id else set()

    def achar(chave):
        return next((t for t in tarefas if t["id"] == chave), None)

    for op in operacoes:
        if not isinstance(op, dict):
            raise ValidationError("Operação inválida.")
        tipo = op.get("tipo")
        if tipo == "campo":
            campo = op.get("campo")
            if not isinstance(campo, str) or not (campo in CAMPOS or (campo.startswith("campos.") and IDENTIFICADOR.fullmatch(campo[7:]))):
                raise ValidationError("Campo de tarefa inválido.")
            tarefa = achar(_ident(op.get("tarefa")))
            if tarefa is None:
                raise ConflitoOperacao  # a tarefa foi excluída por outra pessoa
            atual, valor = _ler(tarefa, campo), op.get("valor")
            if campo in votacoes:  # dois votos ao mesmo tempo não conflitam: cada pessoa só muda o seu
                valor = com_voto(atual, valor, str(autor_id))
            elif campo == "inscritos":
                valor = _somar_inscritos(atual, op.get("antes"), valor)
            if atual == valor:
                continue
            if campo not in votacoes and campo != "inscritos" and atual != op.get("antes"):
                raise ConflitoOperacao
            if campo == "etiqueta":
                # A escolha e a categoria formam uma única edição concorrente.
                coluna = coluna_status(novo)
                if not isinstance(valor, str) or (valor not in STATUS and valor not in coluna.get("extras", ())):
                    raise ValidationError("Status desconhecido no quadro.")
                tarefa["status"] = operacional(coluna, valor)
                if valor != tarefa["status"]:
                    tarefa.setdefault("campos", {})["status"] = valor
                elif "campos" in tarefa:
                    tarefa["campos"].pop("status", None)
            else:
                _gravar(tarefa, campo, valor)
        elif tipo == "criar":
            tarefa = op.get("tarefa")
            if not isinstance(tarefa, dict):
                raise ValidationError("Tarefa inválida.")
            chave = _ident(tarefa.get("id"))
            if achar(chave) is not None:
                continue  # reenvio de uma criação já aplicada
            depois = op.get("depois")
            _posicionar(tarefas, deepcopy(tarefa), None if depois is None else _ident(depois))
        elif tipo == "excluir":
            chave = _ident(op.get("tarefa"))
            fora = {chave} | {t["id"] for t in descendentes(tarefas, chave)}
            tarefas[:] = [t for t in tarefas if t["id"] not in fora]
        elif tipo == "mover":
            tarefa = achar(_ident(op.get("tarefa")))
            if tarefa is None:
                raise ConflitoOperacao
            grupo = _ident(op.get("grupo"))
            if tarefa["grupo"] != grupo and tarefa["grupo"] != op.get("grupo_antes", tarefa["grupo"]):
                raise ConflitoOperacao
            tarefas.remove(tarefa)
            tarefa["grupo"] = grupo
            depois = op.get("depois")
            _posicionar(tarefas, tarefa, None if depois is None else _ident(depois))
        elif tipo == "nota":
            tarefa = achar(_ident(op.get("tarefa")))
            nota = op.get("nota")
            if tarefa is None:
                raise ConflitoOperacao
            if not isinstance(nota, dict):
                raise ValidationError("Atualização inválida.")
            tarefa.setdefault("conversa", []).append(deepcopy(nota))
        else:
            raise ValidationError("Tipo de operação desconhecido.")
    return novo
