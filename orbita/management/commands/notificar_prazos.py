from time import sleep

from django.core.management.base import BaseCommand, CommandError
from django.db import InterfaceError, OperationalError, close_old_connections, connections

from orbita.avisos import enfileirar_prazos


class Command(BaseCommand):
    help = "Gera avisos de prazo para tarefas abertas. Sem intervalo, executa uma vez."

    def add_arguments(self, parser):
        parser.add_argument("--intervalo", type=int, default=0, help="Segundos entre verificações.")

    def handle(self, *args, **opcoes):
        intervalo = opcoes["intervalo"]
        if intervalo < 0:
            raise CommandError("Use um intervalo maior ou igual a zero.")
        while True:
            close_old_connections()
            try:
                criados = enfileirar_prazos()
            except (InterfaceError, OperationalError) as erro:
                if not intervalo:
                    raise
                connections.close_all()
                self.stderr.write(f"Falha temporária na verificação de prazos ({type(erro).__name__}). Tentando novamente em {intervalo} s.")
            else:
                if criados or not intervalo:
                    self.stdout.write(f"{criados} notificações de prazo geradas.")
            if not intervalo:
                return
            sleep(intervalo)
