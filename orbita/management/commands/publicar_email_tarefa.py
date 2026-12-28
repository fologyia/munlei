import sys

from django.core.management.base import BaseCommand, CommandError
from django.http import Http404

from orbita.email_tarefa import LIMITE_MENSAGEM, publicar_email


class Command(BaseCommand):
    help = "Publica uma atualização recebida pelo transporte de e-mail a partir de uma mensagem RFC 822."

    def handle(self, *args, **options):
        mensagem = sys.stdin.buffer.read(LIMITE_MENSAGEM + 1)
        if len(mensagem) > LIMITE_MENSAGEM:
            raise CommandError("O e-mail excede 128 KB.")
        try:
            publicado = publicar_email(mensagem)
        except (ValueError, Http404) as erro:
            raise CommandError(str(erro) or "Sem acesso a esta tarefa.") from erro
        self.stdout.write("Atualização publicada." if publicado else "Atualização já publicada.")
