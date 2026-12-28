"""E-mail de saída: convite, nova senha e avisos não lidos."""
import re
from datetime import timedelta
from io import StringIO
from smtplib import SMTPRecipientsRefused, SMTPServerDisconnected
from unittest.mock import patch

from django.core import mail
from django.core.management import CommandError, call_command
from django.test import Client, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from .acesso import com_acesso
from .avisos import aviso
from .correio import em_segundo_plano, enviar_avisos, montar
from .documentos import quadro_vazio
from .limites import HORA, permitido
from .models import Equipe, Limite, Membro, Notificacao, Pessoa, Quadro
from .tests import HASHERS, SENHA, mudar_equipe

NOVA = "Outra-senha-forte!91"


def na_hora(mensagem, esperar=0.0, tentativas=3):
    """Troca o envio em segundo plano por um envio imediato, para o teste ver a mensagem."""
    mensagem.send()
    return True


@override_settings(PASSWORD_HASHERS=HASHERS, EMAIL_ATIVO=True, DEFAULT_FROM_EMAIL="orbita@example.com", ORB_ENDERECO="https://orbita.example.com")
class CorreioTestes(TestCase):
    def setUp(self):
        self.dona = Pessoa.objects.create_user("dona@example.com", SENHA, first_name="Lia")
        self.rui = Pessoa.objects.create_user("rui@example.com", SENHA, first_name="Rui")
        self.equipe = Equipe.objects.create(nome="Obra & Cia", dono=self.dona)
        self.membros = {p: Membro.objects.create(equipe=self.equipe, pessoa=p) for p in (self.dona, self.rui)}
        self.quadro = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Adutora"))
        self.agora = timezone.now()

    def avisar(self, tipo="mencao", pessoa=None, minutos=5, chave="a", **campos):
        item = aviso(self.membros[pessoa or self.rui].id, self.quadro.id, "t1", tipo, chave, f"Mensagem <{chave}>")
        item.criada_em = self.agora - timedelta(minutes=minutos)
        for campo, valor in campos.items():
            setattr(item, campo, valor)
        item.save()
        return item

    # ------------------------------------------------------------ senha
    def pedir(self, email, **extra):
        return self.client.post(reverse("recuperar_senha"), {"email": email}, **extra)

    def test_recuperar_senha_do_pedido_ate_entrar(self):
        self.assertContains(self.client.get(reverse("entrar")), "Esqueci minha senha")
        with patch("orbita.correio.em_segundo_plano", na_hora):
            self.pedir("RUI@example.com")
        self.assertEqual(mail.outbox[0].to, ["rui@example.com"])
        link = re.search(r"https://orbita\.example\.com(/senha/nova/\S+)", mail.outbox[0].body)[1]
        for _ in range(8):  # quem errou até bloquear também consegue entrar com a nova
            self.client.post(reverse("entrar"), {"username": "rui@example.com", "password": "errada"})
        pagina = self.client.get(link, follow=True)
        self.assertNotIn(link.rsplit("/", 2)[1], pagina.redirect_chain[-1][0])  # o código sai do endereço
        fraca = self.client.post(pagina.redirect_chain[-1][0], {"new_password1": "123", "new_password2": "123"})
        self.assertEqual(fraca.status_code, 200)
        salvo = self.client.post(pagina.redirect_chain[-1][0], {"new_password1": NOVA, "new_password2": NOVA}, follow=True)
        self.assertContains(salvo, "Senha criada")
        self.assertRedirects(self.client.post(reverse("entrar"), {"username": "rui@example.com", "password": NOVA}),
                             "/app/?abrir=1", fetch_redirect_response=False)
        self.assertContains(Client().get(link, follow=True), "venceu ou já foi usado")

    def test_resposta_igual_para_quem_nao_tem_conta(self):
        Pessoa.objects.create(first_name="Sem acesso", is_active=False)
        inativa = Pessoa.objects.create_user("saiu@example.com", SENHA, first_name="Saiu", is_active=False)
        with patch("orbita.correio.em_segundo_plano", na_hora):
            respostas = {self.pedir(e).content.decode().replace(e, "X").split("<main")[1] for e in ("rui@example.com", "ninguem@example.com", inativa.email)}
        self.assertEqual((len(respostas), len(mail.outbox)), (1, 1))

    def test_pedidos_repetidos_param_de_enviar(self):
        with patch("orbita.correio.em_segundo_plano", na_hora):
            for _ in range(6):
                self.assertEqual(self.pedir("rui@example.com").status_code, 200)
        self.assertEqual(len(mail.outbox), 3)
        self.assertFalse(Limite.objects.filter(chave__contains="rui").exists())

    def test_limite_recomeca_depois_da_janela(self):
        usar = lambda: permitido("teste", "x", usos=2, janela=HORA)
        self.assertEqual([usar(), usar(), usar()], [True, True, False])
        Limite.objects.update(expira_em=timezone.now() - timedelta(seconds=1))
        self.assertTrue(usar())
        self.assertTrue(permitido("teste", "y", usos=2, janela=HORA))

    @override_settings(EMAIL_ATIVO=False)
    def test_sem_servidor_configurado_nada_aparece(self):
        self.assertNotContains(self.client.get(reverse("entrar")), "Esqueci")
        self.assertEqual(self.pedir("rui@example.com").status_code, 404)
        self.avisar()
        self.assertEqual(enviar_avisos(), 0)
        self.client.force_login(self.dona)
        self.assertNotContains(self.client.get(reverse("app")), "Avisos por e-mail")
        self.assertFalse(mudar_equipe(self.client, self.equipe, "convidar", email="a@example.com").json()["enviado"])

    # ------------------------------------------------------------ convite
    def test_convite_vai_por_email_e_o_link_continua_na_tela(self):
        self.client.force_login(self.dona)
        with patch("orbita.correio.em_segundo_plano", na_hora):
            resposta = mudar_equipe(self.client, self.equipe, "convidar", email="nova@example.com", papel="convidado").json()
        self.assertTrue(resposta["enviado"])
        mensagem = mail.outbox[0]
        self.assertIn(resposta["link"], mensagem.body)
        self.assertIn("Obra & Cia", mensagem.body)
        self.assertIn("Obra &amp; Cia", mensagem.alternatives[0][0])

    def test_falha_do_servidor_nao_impede_o_convite(self):
        self.client.force_login(self.dona)
        with patch("django.core.mail.EmailMultiAlternatives.send", side_effect=ConnectionRefusedError), patch("orbita.correio.time.sleep"), \
                patch("orbita.correio.em_segundo_plano", lambda m, esperar=0: em_segundo_plano(m, 0.2, tentativas=1)), self.assertLogs("orbita.correio"):
            resposta = mudar_equipe(self.client, self.equipe, "convidar", email="nova@example.com")
        self.assertEqual(resposta.status_code, 200)
        self.assertFalse(resposta.json()["enviado"])
        self.assertTrue(resposta.json()["link"])

    def test_envio_em_segundo_plano_tenta_de_novo(self):
        with patch("django.core.mail.EmailMultiAlternatives.send", side_effect=[TimeoutError, 1]) as enviar, \
                patch("orbita.correio.time.sleep"), self.assertLogs("orbita.correio"):
            self.assertTrue(em_segundo_plano(montar("a@example.com", "Oi", "Oi"), esperar=3))
        self.assertEqual(enviar.call_count, 2)

    # ------------------------------------------------------------ avisos
    def test_junta_os_avisos_nao_lidos_e_nao_repete(self):
        for i in range(3):
            self.avisar(chave=f"m{i}")
        self.avisar(chave="lido", lida_em=self.agora)
        self.avisar(chave="agora", minutos=1)
        self.avisar(chave="velho", minutos=60 * 25)
        self.avisar("prazo", chave="prazo")
        self.assertEqual(enviar_avisos(), 1)
        mensagem = mail.outbox[0]
        self.assertEqual((mensagem.to, mensagem.subject), (["rui@example.com"], "3 avisos novos no Órbita"))
        for ausente in ("lido>", "agora>", "velho>", "prazo>"):
            self.assertNotIn(ausente, mensagem.body)
        self.assertIn(f"https://orbita.example.com/app/quadros/{self.quadro.id}/?tarefa=t1", mensagem.body)
        self.assertIn("Mensagem &lt;m0&gt;", mensagem.alternatives[0][0])
        self.assertEqual(enviar_avisos(), 0)

    def test_preferencia_da_pessoa(self):
        self.client.force_login(self.rui)
        for escolha, enviados in (("nada", 0), ("importantes", 0), ("tudo", 1)):
            self.assertContains(self.client.post(reverse("preferencias_email"), {"email_avisos": escolha}), "Preferência salva")
            Notificacao.objects.all().delete()
            self.avisar("prazo", chave=escolha)
            self.assertEqual(enviar_avisos(), enviados, escolha)
        self.client.post(reverse("preferencias_email"), {"email_avisos": "x"})
        self.rui.refresh_from_db()
        self.assertEqual(self.rui.email_avisos, "tudo")

    def test_quem_perdeu_o_acesso_nao_recebe(self):
        self.avisar()
        Quadro.objects.update(privado=True)
        self.quadro.refresh_from_db()
        self.assertNotIn(self.rui.id, com_acesso(self.quadro))
        self.assertEqual(enviar_avisos(), 0)

    def test_servidor_fora_do_ar_tenta_de_novo_e_endereco_recusado_nao(self):
        self.avisar()
        self.avisar(pessoa=self.dona, chave="b")
        with patch("django.core.mail.EmailMultiAlternatives.send", side_effect=SMTPServerDisconnected) as enviar, self.assertLogs("orbita.correio"):
            self.assertEqual(enviar_avisos(), 0)
        self.assertEqual(enviar.call_count, 1)  # não insiste com cada pessoa
        with patch("django.core.mail.EmailMultiAlternatives.send", side_effect=SMTPRecipientsRefused({})), self.assertLogs("orbita.correio"):
            self.assertEqual(enviar_avisos(), 0)
        self.assertFalse(Notificacao.objects.filter(email_em=None).exists())

    # ------------------------------------------------------------ comandos
    def test_comando_de_teste_mostra_o_erro(self):
        saida = StringIO()
        call_command("testar_email", "eu@example.com", stdout=saida)
        self.assertEqual(len(mail.outbox), 1)
        with patch("django.core.mail.EmailMultiAlternatives.send", side_effect=ConnectionRefusedError("recusado")), self.assertRaisesMessage(CommandError, "recusado"):
            call_command("testar_email", "eu@example.com")
        with override_settings(EMAIL_ATIVO=False), self.assertRaisesMessage(CommandError, "ORB_SMTP_HOST"):
            call_command("testar_email", "eu@example.com")

    def test_servico_de_avisos_tambem_envia(self):
        self.avisar()
        saida = StringIO()
        with patch("orbita.management.commands.notificar_prazos.close_old_connections"):  # fecharia a transação do teste
            call_command("notificar_prazos", stdout=saida)
        self.assertIn("1 e-mails de aviso enviados", saida.getvalue())
