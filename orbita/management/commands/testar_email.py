from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from orbita.correio import FALHAS, ativo, montar


class Command(BaseCommand):
    help = "Envia um e-mail de teste com a configuração ORB_SMTP_* e mostra o erro, se houver."

    def add_arguments(self, parser):
        parser.add_argument("para", help="Endereço que deve receber o teste.")

    def handle(self, *args, para, **opcoes):
        if not ativo():
            raise CommandError("Preencha ORB_SMTP_HOST e ORB_SMTP_REMETENTE no .env.")
        onde = f"{settings.EMAIL_HOST}:{settings.EMAIL_PORT} ({settings.SEGURANCA_SMTP})"
        try:
            montar(para, "Teste do Órbita", "O e-mail do Órbita está funcionando", ["Este é só um teste de configuração."]).send()
        except FALHAS as erro:
            raise CommandError(f"{onde} recusou o envio: {type(erro).__name__}: {erro}") from None
        self.stdout.write(f"Enviado por {onde}. Confira a caixa de entrada e o spam.")
