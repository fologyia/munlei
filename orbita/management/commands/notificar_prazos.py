from time import monotonic, sleep

from django.core.management.base import BaseCommand, CommandError
from django.db import InterfaceError, OperationalError, close_old_connections, connections

from orbita.avisos import enfileirar_prazos
from orbita.correio import enviar_avisos

PASSO = 60  # entre uma verificação de prazos e outra, os e-mails saem a cada minuto


class Command(BaseCommand):
    help = "Gera avisos de prazo para tarefas abertas e envia por e-mail os avisos não lidos. Sem intervalo, executa uma vez."

    def add_arguments(self, parser):
        parser.add_argument("--intervalo", type=int, default=0, help="Segundos entre verificações.")

    def handle(self, *args, **opcoes):
        intervalo = opcoes["intervalo"]
        if intervalo < 0:
            raise CommandError("Use um intervalo maior ou igual a zero.")
        proxima = 0
        while True:
            close_old_connections()
            try:
                criados = 0
                if not intervalo or monotonic() >= proxima:
                    proxima = monotonic() + intervalo
                    criados = enfileirar_prazos()
                enviados = enviar_avisos()
            except (InterfaceError, OperationalError) as erro:
                if not intervalo:
                    raise
                connections.close_all()
                self.stderr.write(f"Falha temporária na verificação de prazos ({type(erro).__name__}). Tentando novamente em {intervalo} s.")
            else:
                if criados or not intervalo:
                    self.stdout.write(f"{criados} notificações de prazo geradas.")
                if enviados:
                    self.stdout.write(f"{enviados} e-mails de aviso enviados.")
            if not intervalo:
                return
            sleep(min(intervalo, PASSO))
