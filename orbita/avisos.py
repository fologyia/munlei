import re
from datetime import date, timedelta
from hashlib import sha256
from itertools import batched

from django.db import transaction
from django.utils import timezone

from .acesso import com_acesso
from .models import Equipe, EventoAuditoria, Membro, Notificacao, Quadro
from .status import encerrada

Tipo = Notificacao.Tipo
LOTE_AVISOS = 200


def aviso(destinatario, quadro_id, tarefa_id, tipo, chave, mensagem):
    assinatura = sha256(f"{quadro_id}:{tipo}:{chave}".encode()).hexdigest()
    return Notificacao(destinatario_id=destinatario, quadro_id=quadro_id, tarefa=tarefa_id, tipo=tipo, chave=assinatura,
                       mensagem=mensagem)


def avisar_mudancas(quadro, eventos):
    tarefas = [
        evento for evento in eventos
        if evento.objeto == EventoAuditoria.Objeto.TAREFA
        and evento.acao in (EventoAuditoria.Acao.ALTERACAO, EventoAuditoria.Acao.CRIACAO)
        and not evento.contexto.get("restaurada")  # desfazer uma exclusão não avisa de novo
        and not evento.contexto.get("transferida")
        and ("pessoa" in evento.mudancas or "pessoas" in evento.mudancas
             or evento.mudancas.get("status", {}).get("depois") == "parado")
    ]
    if not tarefas:
        return
    equipe = quadro.equipe
    if not (equipe.avisar_atribuicao or equipe.avisar_bloqueio):
        return
    veem = com_acesso(quadro)
    membros = {
        str(m.pessoa_id): m
        for m in equipe.membros.filter(pessoa__is_active=True, pessoa__in=veem).only("id", "pessoa_id", "papel")
    }
    planejadores = [
        m for m in membros.values()
        if m.pessoa_id == equipe.dono_id or m.papel in (Membro.Papel.PLANEJADOR, Membro.Papel.ADMIN)
    ]
    avisos = []
    for evento in tarefas:
        responsavel = (evento.contexto.get("responsavel") or {}).get("id")
        membro = membros.get(responsavel)
        chave = f"{quadro.revisao}:{evento.alvo_id}"
        nome = evento.alvo_nome
        autor = str(evento.autor_id)  # ninguém recebe aviso do que acabou de fazer
        if equipe.avisar_atribuicao and membro and responsavel != autor and "pessoa" in evento.mudancas:
            avisos.append(aviso(membro.id, quadro.id, evento.alvo_id, Tipo.ATRIBUICAO, chave, f"Você recebeu a tarefa «{nome}»."))
        if equipe.avisar_atribuicao:
            for pessoa in evento.contexto.get("novos_responsaveis", []):
                if (extra := membros.get(pessoa)) and extra is not membro and pessoa != autor:
                    avisos.append(aviso(extra.id, quadro.id, evento.alvo_id, Tipo.ATRIBUICAO, f"{chave}:{pessoa}",
                                        f"Você agora também é responsável por «{nome}»."))
        if equipe.avisar_bloqueio and evento.mudancas.get("status", {}).get("depois") == "parado":
            avisos.extend(aviso(m.id, quadro.id, evento.alvo_id, Tipo.BLOQUEIO, chave, f"A tarefa «{nome}» está parada.")
                          for m in planejadores if str(m.pessoa_id) != autor)
    Notificacao.objects.bulk_create(avisos, ignore_conflicts=True)


def avisar_mencoes(quadro, anterior, autor):
    antigas = {item["id"]: item.get("conversa", []) for item in anterior["tarefas"]}
    avisos = []
    membros = None
    for tarefa in quadro.documento["tarefas"]:
        notas_anteriores = [m for m in antigas.get(tarefa["id"], []) if m["tipo"] == "nota"]
        notas = [m for m in tarefa.get("conversa", []) if m["tipo"] == "nota"]
        for posicao, nota in enumerate(notas[len(notas_anteriores):], len(notas_anteriores)):
            mencionados = set(re.findall(r"@\[[^\]\n]+\]\{([a-zA-Z0-9_-]+)\}", nota["texto"]))
            respondido = next((n.get("autor_id") for n in notas if nota.get("resposta") and n.get("id") == nota["resposta"]), None)
            inscritos = tarefa.get("inscritos", ())
            if not mencionados and not respondido and not inscritos:
                continue
            if membros is None:
                membros = {
                    str(pessoa): membro
                    for pessoa, membro in quadro.equipe.membros.filter(pessoa__is_active=True, pessoa__in=com_acesso(quadro))
                    .exclude(pessoa_id=autor.pk).values_list("pessoa_id", "pk")
                }
            chave = f"{quadro.revisao}:{tarefa['id']}:{posicao}"
            for pessoa in mencionados & membros.keys():
                avisos.append(aviso(membros[pessoa], quadro.pk, tarefa["id"], Tipo.MENCAO, chave,
                                    f"{autor.first_name} mencionou você na tarefa «{tarefa['nome']}»."))
            if respondido in membros and respondido not in mencionados:
                avisos.append(aviso(membros[respondido], quadro.pk, tarefa["id"], Tipo.MENCAO, chave,
                                    f"{autor.first_name} respondeu à sua atualização na tarefa «{tarefa['nome']}»."))
            for pessoa in inscritos:  # quem foi mencionado ou respondido já recebeu o aviso mais específico
                if pessoa in membros and pessoa not in mencionados and pessoa != respondido:
                    avisos.append(aviso(membros[pessoa], quadro.pk, tarefa["id"], Tipo.INSCRICAO, chave,
                                        f"{autor.first_name} publicou em «{tarefa['nome']}», que você acompanha."))
    if avisos:
        Notificacao.objects.bulk_create(avisos, ignore_conflicts=True)


def tarefas_com_prazo(documento, hoje, antecedencia):
    ate = (hoje + timedelta(days=antecedencia)).isoformat()
    for tarefa in documento["tarefas"]:
        if not encerrada(tarefa) and tarefa["pessoa"] and tarefa["prazo"] and tarefa["prazo"] <= ate:
            yield tarefa


def avisos_de_prazo(quadro, tarefas, membros, hoje):
    for tarefa in tarefas:
        destinatario = membros.get(tarefa["pessoa"])
        if not destinatario:
            continue
        prazo = date.fromisoformat(tarefa["prazo"])
        tipo = Tipo.ATRASO if prazo < hoje else Tipo.PRAZO
        texto = "venceu em" if tipo == Tipo.ATRASO else "vence em"
        yield aviso(destinatario, quadro.id, tarefa["id"], tipo, f"{tarefa['id']}:{prazo}",
                    f"«{tarefa['nome']}» {texto} {prazo:%d/%m/%Y}.")


def gravar_avisos_de_prazo(avisos):
    total = 0
    for lote in batched(avisos, LOTE_AVISOS):
        existentes = set(Notificacao.objects.filter(
            destinatario_id__in={item.destinatario_id for item in lote},
            chave__in={item.chave for item in lote},
        ).values_list("destinatario_id", "chave"))
        novos = [item for item in lote if (item.destinatario_id, item.chave) not in existentes]
        Notificacao.objects.bulk_create(novos, ignore_conflicts=True)
        total += len(novos)
    return total


def enfileirar_prazos(hoje=None):
    from .pendencias import enfileirar_vencimentos  # evita import circular

    hoje = hoje or timezone.localdate()
    total = enfileirar_vencimentos(hoje)
    quadros = Quadro.objects.filter(equipe__avisar_prazo=True).values_list(
        "id", "equipe_id", "revisao", "documento", "equipe__antecedencia_prazo",
    )
    for quadro_id, equipe_id, revisao, documento, antecedencia in quadros.iterator(chunk_size=16):
        if next(tarefas_com_prazo(documento, hoje, antecedencia), None) is None:
            continue

        with transaction.atomic():
            # Confere a revisão com o mesmo bloqueio usado pelas escritas dos quadros.
            equipe = Equipe.objects.select_for_update().filter(id=equipe_id, avisar_prazo=True).first()
            if equipe is None:
                continue
            quadro = equipe.quadros.only("id", "revisao", "equipe", "privado").filter(id=quadro_id).first()
            if quadro is None:
                continue
            if quadro.revisao != revisao:
                documento = quadro.documento
            membros = {
                str(pessoa_id): membro_id
                for pessoa_id, membro_id in equipe.membros.filter(pessoa__is_active=True, pessoa__in=com_acesso(quadro)).values_list("pessoa_id", "id")
            }
            tarefas = tarefas_com_prazo(documento, hoje, equipe.antecedencia_prazo)
            total += gravar_avisos_de_prazo(avisos_de_prazo(quadro, tarefas, membros, hoje))
    return total
