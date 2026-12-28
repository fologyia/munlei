from email.message import EmailMessage
from unittest.mock import MagicMock, patch

from django.test import TestCase, override_settings
from django.urls import reverse

from .caixa_email import ConfiguracaoCaixa, ErroCaixaEmail, receber
from .documentos import quadro_vazio
from .models import CaixaEmail, Equipe, Pessoa, Quadro
from .tests import HASHERS, tarefa


@override_settings(ORB_EMAIL_ATUALIZACOES="atualizacoes@example.org", PASSWORD_HASHERS=HASHERS)
class CaixaEmailTestes(TestCase):
    def setUp(self):
        self.pessoa = Pessoa.objects.create_user("membro@example.org", "Senha-fixture-643", first_name="Ana")
        self.client.force_login(self.pessoa)
        self.client.post(reverse("app"), {"nome": "Projetos"})
        equipe = Equipe.objects.get(dono=self.pessoa)
        self.quadro = Quadro.objects.create(
            equipe=equipe, documento=quadro_vazio("Projetos") | {"tarefas": [tarefa(str(self.pessoa.id))]},
        )
        self.config = ConfiguracaoCaixa("imap.example.org", 993, "usuario", "exemplo", "INBOX", "atualizacoes@example.org")
        self.imap = MagicMock()
        self.imap.select.return_value = ("OK", [b"3"])
        self.imap.response.return_value = ("UIDVALIDITY", [b"70"])

    def nota(self, texto, remetente=None):
        resposta = self.client.get(reverse("link_email_tarefa", args=[self.quadro.pk, "t1"])).json()
        email = EmailMessage()
        email["From"] = remetente or self.pessoa.email
        email["To"] = resposta["destino"]
        email["Subject"] = resposta["assunto"]
        email.set_content(texto)
        return email.as_bytes()

    def servir(self, mensagens, indisponivel=None):
        def uid(operacao, *args):
            if operacao == "SEARCH":
                return "OK", [b" ".join(str(i).encode() for i in mensagens)]
            item = int(args[0])
            if item == indisponivel:
                return "NO", [b"TRY AGAIN"]
            corpo = mensagens[item]
            inicio = f"1 (BODY[]<0> {{{len(corpo)}}}".encode()
            final = f" UID {item} RFC822.SIZE {len(corpo)})".encode()
            return "OK", [(inicio, corpo), final]
        self.imap.uid.side_effect = uid

    def consultar(self, **opcoes):
        with patch("orbita.caixa_email.imaplib.IMAP4_SSL") as imap:
            imap.return_value.__enter__.return_value = self.imap
            return receber(self.config, **opcoes)

    def test_consulta_publica_sem_alterar_flags_e_respeita_cursor(self):
        nota = self.nota("Tarefa conferida.")
        invalida = self.nota("De outro remetente.", remetente="outra@example.org")
        self.servir({3: nota, 4: invalida, 5: nota})
        self.assertEqual(self.consultar(), (1, 1, 1))
        self.assertEqual(self.consultar(), (0, 0, 0))
        self.imap.select.assert_called_with('"INBOX"', readonly=True)
        self.imap.uid.assert_called_with("SEARCH", None, "UID", "6:*", "SUBJECT", '"[orbita:"')
        self.quadro.refresh_from_db()
        self.assertEqual([m["texto"] for m in self.quadro.documento["tarefas"][0]["conversa"]], ["Tarefa conferida."])

    def test_falha_temporaria_retem_posicao_e_recomeca_depois(self):
        mensagens = {3: self.nota("Uma"), 4: self.nota("Duas")}
        self.servir(mensagens, indisponivel=4)
        with self.assertRaises(ErroCaixaEmail):
            self.consultar()
        self.assertEqual(CaixaEmail.objects.get().ultimo_uid, 3)
        self.servir(mensagens)
        self.assertEqual(self.consultar(), (1, 0, 0))
        self.imap.response.return_value = ("UIDVALIDITY", [b"71"])
        self.servir({1: self.nota("Pasta recriada")})
        self.assertEqual(self.consultar(), (1, 0, 0))
        self.assertEqual(CaixaEmail.objects.get().ultimo_uid, 1)

    def test_verificar_so_confirma_acesso(self):
        self.assertEqual(self.consultar(verificar=True), (0, 0, 0))
        self.imap.uid.assert_not_called()
        self.assertFalse(CaixaEmail.objects.exists())
