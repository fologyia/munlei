import imaplib
from time import sleep

from django.core.management.base import BaseCommand, CommandError
from django.db import InterfaceError, OperationalError, close_old_connections

from orbita.caixa_email import ConfiguracaoCaixa, ErroCaixaEmail, receber


class Command(BaseCommand):
    help = "Recebe atualizações de tarefas pela caixa IMAP configurada."

    def add_arguments(self, parser):
        modo = parser.add_mutually_exclusive_group()
        modo.add_argument("--verificar", action="store_true", help="Verifica o acesso IMAP à pasta.")
        modo.add_argument("--intervalo", type=int, default=0, help="Segundos entre consultas. Zero consulta uma vez.")

    def handle(self, *args, **opcoes):
        intervalo = opcoes["intervalo"]
        if intervalo and intervalo < 15:
            raise CommandError("Use pelo menos 15 segundos entre consultas.")
        try:
            config = ConfiguracaoCaixa.ambiente()
        except ValueError as erro:
            raise CommandError(str(erro)) from None
        while True:
            close_old_connections()
            try:
                publicados, repetidos, rejeitados = receber(config, verificar=opcoes["verificar"])
            except (ErroCaixaEmail, imaplib.IMAP4.error, OSError, InterfaceError, OperationalError) as erro:
                mensagem = str(erro) if isinstance(erro, ErroCaixaEmail) else (
                    f"Falha ao consultar a caixa ou gravar as atualizações ({type(erro).__name__})."
                )
                if not intervalo:
                    raise CommandError(mensagem) from None
                self.stderr.write(mensagem)
            else:
                if opcoes["verificar"]:
                    self.stdout.write("Conexão segura e acesso à pasta IMAP confirmados.")
                elif publicados or repetidos or rejeitados or not intervalo:
                    self.stdout.write(f"{publicados} publicadas, {repetidos} repetidas, {rejeitados} rejeitadas.")
            if not intervalo:
                return
            sleep(intervalo)
