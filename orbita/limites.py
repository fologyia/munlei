"""Limite de uso por chave ("senha", e-mail, IP…), guardado no banco para valer em todos os processos do servidor."""
from datetime import timedelta
from hashlib import sha256

from django.db import transaction
from django.db.models import F
from django.utils import timezone

from .models import Limite


@transaction.atomic
def permitido(assunto, *partes, usos, janela, peso=1):
    """Conta mais um uso (ou `peso`) e diz se ainda cabe em `usos` por `janela`. Só o resumo da chave é guardado, nunca o IP ou o e-mail."""
    agora = timezone.now()
    chave = sha256(":".join((assunto, *map(str, partes))).encode()).hexdigest()
    Limite.objects.filter(expira_em__lte=agora).delete()
    Limite.objects.get_or_create(chave=chave, defaults={"expira_em": agora + janela})
    return Limite.objects.filter(chave=chave, usos__lte=usos - peso).update(usos=F("usos") + peso) == 1


HORA, DIA = timedelta(hours=1), timedelta(days=1)
