from getpass import getpass

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.core.validators import validate_email

from orbita.documentos import texto
from orbita.models import Pessoa, email_normalizado


class Command(BaseCommand):
    help = "Cria a primeira conta do Órbita com uma senha digitada no terminal."

    def add_arguments(self, parser):
        parser.add_argument("--email")
        parser.add_argument("--nome")

    def handle(self, *args, **options):
        if Pessoa.objects.exists():
            raise CommandError("A primeira conta já existe. Use os convites no aplicativo.")
        try:
            email = email_normalizado(texto(options["email"] or input("E-mail: "), 254, "E-mail"))
            validate_email(email)
            nome = texto(options["nome"] or input("Nome: "), 60, "Nome")
            pessoa = Pessoa(email=email, first_name=nome)
            senha = getpass("Senha: ")
            if senha != getpass("Repita a senha: "):
                raise CommandError("As senhas precisam ser iguais.")
            validate_password(senha, pessoa)
        except ValidationError as erro:
            raise CommandError(" ".join(erro.messages)) from erro
        pessoa.set_password(senha)
        pessoa.save()
        self.stdout.write(self.style.SUCCESS("Conta criada. Entre no Órbita para criar sua equipe."))
