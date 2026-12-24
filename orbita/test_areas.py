from datetime import timedelta

from django.test import Client, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from .afazeres import retrato
from .documentos import quadro_vazio
from .models import ArquivoQuadro, Convite, Equipe, EventoAuditoria, Membro, Notificacao, Pessoa, Projeto, Quadro
from .notificacoes import avisos_pendentes
from .tests import HASHERS, SENHA
from .views import assinar


@override_settings(PASSWORD_HASHERS=HASHERS)
class AreasTestes(TestCase):
    def setUp(self):
        self.dona = Pessoa.objects.create_user("dona@example.com", SENHA, first_name="Dona")
        self.adm = Pessoa.objects.create_user("admin@example.com", SENHA, first_name="Admin")
        self.area = Equipe.objects.create(dono=self.dona, nome="Engenharia")
        Membro.objects.create(equipe=self.area, pessoa=self.dona)
        self.papel = Membro.objects.create(equipe=self.area, pessoa=self.adm, papel=Membro.Papel.ADMIN)
        self.quadro = Quadro.objects.create(equipe=self.area, documento=quadro_vazio("Usina"))
        self.api = reverse("gerir_area", args=[self.area.id])
        self.app = reverse("app")
        self.client.force_login(self.dona)
        self.outro = Client()
        self.outro.force_login(self.adm)

    def mudar(self, acao, status=200, **dados):
        dados.setdefault("revisao", Equipe.todas.get(pk=self.area.pk).revisao_area)
        r = self.client.post(self.api, {"acao": acao, **dados}, content_type="application/json")
        self.assertEqual(r.status_code, status, r.content[:200])

    def test_editar_no_menu_e_titulo_nao_sobrescreve_versao_nova(self):
        dados = self.client.get(self.api).json()
        self.assertEqual((dados["pessoas"], dados["quadros"]), (2, 1))
        self.mudar("editar", nome="  ", status=400)
        self.mudar("editar", nome="Teste", descricao="x" * 241, status=400)
        self.mudar("editar", nome="Teste", cor="outro", status=400)
        self.mudar("editar", nome=" GTP ", descricao="Projetos", cor="verde")
        self.area.refresh_from_db()
        self.assertEqual((self.area.nome, self.area.cor, self.area.descricao), ("GTP", "verde", "Projetos"))
        self.mudar("excluir", confirmar=True, revisao=dados["revisao"], status=409)
        res = self.client.post(reverse("api_pessoas", args=[self.area.pk]),
                               {"acao": "equipe", "nome": "Alterada"}, content_type="application/json")
        self.assertEqual(res.status_code, 200)
        self.mudar("editar", nome="Desatualizada", revisao=self.area.revisao_area, status=409)
        self.assertEqual(self.client.get(self.api).json()["nome"], "Alterada")
        self.assertContains(self.client.get(self.app), 'data-cor-area="verde"')

    def test_so_dono_gerencia_e_recupera(self):
        pagina = reverse("quadro", args=[self.quadro.id])
        self.assertContains(self.client.get(pagina), 'data-acao-area="editar"')
        self.assertNotContains(self.client.get(pagina), ">Equipes</span>")
        self.assertNotContains(self.outro.get(pagina), 'data-acao-area="excluir"')
        self.assertEqual(self.outro.get(self.api).status_code, 404)
        for acao in ["editar", "excluir", "arquivar", "restaurar"]:
            res = self.outro.post(self.api, {"acao": acao, "revisao": 1, "nome": "Teste", "confirmar": True},
                                  content_type="application/json")
            self.assertEqual(res.status_code, 404)
        self.mudar("excluir", status=400)
        self.mudar("excluir", confirmar=True)
        self.assertNotContains(self.outro.get(self.app, {"aba": "lixeira"}), "Engenharia")
        self.assertContains(self.client.get(self.app, {"aba": "lixeira"}), "Engenharia")
        self.mudar("restaurar")
        self.assertEqual(self.outro.get(pagina).status_code, 200)
        self.assertTrue(self.area.eventos.filter(acao=EventoAuditoria.Acao.EXCLUSAO).exists())

    def test_arquivar_e_excluir_suspendem_o_acesso_sem_mudar_os_quadros(self):
        projeto = Projeto.objects.create(equipe=self.area, titulo="Projeto de teste", responsavel=self.adm)
        for estado in ("arquivado", "lixeira"):
            Quadro.todos.create(equipe=self.area, documento=quadro_vazio(estado), estado=estado)
        outra = Equipe.objects.create(dono=self.adm, nome="Outra")
        Membro.objects.create(equipe=outra, pessoa=self.adm)
        Quadro.objects.create(equipe=outra, documento=quadro_vazio("Visível"))
        Notificacao.objects.create(destinatario=self.papel, quadro=self.quadro, tipo="prazo", chave="1", mensagem="Prazo")
        arquivo = ArquivoQuadro.objects.create(quadro=self.quadro, nome="A", tamanho=1, conteudo="anexos/a.pdf")
        for acao, aba in [("arquivar", "arquivadas"), ("excluir", "lixeira")]:
            self.mudar(acao, confirmar=True)
            self.assertContains(self.client.get(self.app, {"aba": aba}), "1 quadro · 2 pessoas")
            self.assertNotContains(self.client.get(self.app), 'data-area-nome="Engenharia"')
            self.assertEqual(avisos_pendentes(self.adm), 0)
            self.assertEqual(retrato(self.adm, timezone.localdate())["itens"], [])
            self.assertEqual([q["titulo"] for q in self.outro.get(reverse("api_busca")).json()["quadros"]], ["Visível"])
            for nome, args in [
                ("equipe", [self.area.pk]), ("api_pessoas", [self.area.pk]), ("gerir_quadro", [self.area.pk, self.quadro.pk]),
                ("quadro", [self.quadro.pk]), ("api_quadro", [self.quadro.pk]), ("projeto", [projeto.pk]),
                ("painel_equipe", [self.area.pk]), ("biblioteca_quadros", [self.area.pk]),
                ("baixar_arquivo", [self.quadro.pk, arquivo.pk]),
            ]:
                self.assertEqual(self.outro.get(reverse(nome, args=args)).status_code, 404, nome)
            self.mudar("editar", nome="Inativa", status=400)
        self.mudar("restaurar")
        self.assertEqual(self.area.quadros.get(), self.quadro)
        self.assertEqual(self.area.membros.get(pessoa=self.adm).papel, Membro.Papel.ADMIN)
        self.assertEqual(avisos_pendentes(self.adm), 1)
        self.assertEqual(len(retrato(self.adm, timezone.localdate())["itens"]), 1)
        self.assertCountEqual(Quadro.todos.filter(equipe=self.area).values_list("estado", flat=True),
                              ["ativo", "arquivado", "lixeira"])

    def test_convites_suspensos_no_arquivo_e_cancelados_na_exclusao(self):
        token = "t" * 43
        convite = Convite.objects.create(equipe=self.area, assinatura=assinar(token), email="nova@example.com",
                                         expira_em=timezone.now() + timedelta(days=1))
        url = reverse("aceitar_convite", args=[token])
        self.mudar("arquivar")
        self.assertEqual(Client().get(url).status_code, 410)
        self.mudar("restaurar")
        self.assertEqual(Client().get(url).status_code, 200)
        self.mudar("excluir", confirmar=True)
        self.mudar("restaurar")
        convite.refresh_from_db()
        self.assertFalse(convite.ativo)
        self.assertEqual(Client().get(url).status_code, 410)
