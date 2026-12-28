from django.test import TestCase, override_settings
from django.urls import reverse

from .documentos import quadro_vazio
from .models import EventoAuditoria, Equipe, Membro, Pessoa, Projeto, Quadro
from .tests import HASHERS, SENHA


def tarefa(chave, status="nao", prazo="2026-12-20", **extra):
    return {"id": chave, "grupo": "g1", "nome": f"T{chave}", "pessoa": "", "status": status,
            "inicio": "2026-12-07", "fim": "2026-12-11", "prazo": prazo, **extra}


@override_settings(PASSWORD_HASHERS=HASHERS)
class ProjetosTestes(TestCase):
    def setUp(self):
        self.dono = Pessoa.objects.create_user("dono@example.com", SENHA, first_name="Dono")
        self.membro = Pessoa.objects.create_user("membro@example.com", SENHA, first_name="Membro")
        self.fora = Pessoa.objects.create_user("fora@example.com", SENHA, first_name="Fora")
        self.equipe = Equipe.objects.create(nome="Eng", dono=self.dono)
        self.outra = Equipe.objects.create(nome="Outra", dono=self.fora)
        for pessoa in (self.dono, self.membro):
            Membro.objects.create(equipe=self.equipe, pessoa=pessoa)
        Membro.objects.create(equipe=self.outra, pessoa=self.fora)
        self.q1 = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Q1") | {"tarefas": [tarefa("1", "feito", peso=1)]})
        self.q2 = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Q2") | {"tarefas": [tarefa("1", "nao", peso=1)]})
        self.q_outra = Quadro.objects.create(equipe=self.outra, documento=quadro_vazio("X"))

    def criar(self, **extra):
        self.client.force_login(self.dono)
        dados = {"codigo": "P-1", "titulo": "Adequação", "descricao": "", "prioridade": "alta", "estado": "ativo"} | extra
        return self.client.post(reverse("novo_projeto", args=[self.equipe.id]), dados)

    def test_quadro_continua_valido_sem_projeto(self):
        self.assertIsNone(self.q1.projeto)
        self.client.force_login(self.dono)
        self.assertEqual(self.client.get(reverse("carteira", args=[self.equipe.id])).status_code, 200)

    def test_projeto_na_carteira_da_pessoa_com_disciplina_propria(self):
        self.criar(responsavel=self.membro.id, disciplina="civil")
        projeto = Projeto.objects.get()
        url = reverse("carteira", args=[self.equipe.id])
        item, = self.client.get(url).context["carteiras"]["itens"]
        self.assertEqual((item["pessoa"], item["disciplina"]), (str(self.membro.id), "Civil"))
        self.assertEqual(self.equipe.eventos.get(objeto="projeto").mudancas["disciplina_projeto"]["depois"], "Civil")
        projeto.estado = "arquivado"
        projeto.save()
        self.assertFalse(self.client.get(url).context["carteiras"]["itens"])

    def test_criar_projeto_audita_e_codigo_unico(self):
        resposta = self.criar()
        projeto = Projeto.objects.get()
        self.assertRedirects(resposta, reverse("carteira", args=[self.equipe.id]) + f"?projeto={projeto.id}")
        # pelo painel lateral a resposta é JSON e o painel recarrega o projeto
        pelo_painel = self.client.post(reverse("novo_projeto", args=[self.equipe.id]), {
            "codigo": "P-9", "titulo": "Pelo painel", "descricao": "", "prioridade": "media", "estado": "ativo"},
            HTTP_X_ORBITA_PAINEL="1")
        self.assertTrue(pelo_painel.json()["ok"])
        erro = self.client.post(reverse("novo_projeto", args=[self.equipe.id]), {"codigo": "P-9", "titulo": "x", "prioridade": "media", "estado": "ativo"},
                                HTTP_X_ORBITA_PAINEL="1")
        self.assertEqual(erro.status_code, 400)
        self.assertTemplateUsed(erro, "orbita/projeto_painel.html")
        self.assertTemplateNotUsed(erro, "orbita/base.html")
        Projeto.objects.filter(codigo="P-9").delete()
        evento = EventoAuditoria.objects.filter(objeto="projeto").order_by("id").first()
        self.assertEqual(evento.acao, "criacao")
        repetido = self.criar()
        self.assertEqual(repetido.status_code, 400)
        self.assertEqual(Projeto.objects.count(), 1)
        self.criar(codigo="", titulo="Sem código A")
        self.criar(codigo="", titulo="Sem código B")  # código vazio pode repetir
        self.assertEqual(Projeto.objects.count(), 3)

    def test_membro_comum_ve_mas_nao_cria_nem_edita(self):
        self.criar()
        projeto = Projeto.objects.get()
        self.client.force_login(self.membro)
        painel = self.client.get(reverse("projeto", args=[projeto.id]), HTTP_X_ORBITA_PAINEL="1")
        self.assertEqual(painel.status_code, 200)
        self.assertContains(painel, "Somente o planejamento edita projetos.")
        self.assertNotContains(painel, 'name="acao"')
        # sem o painel, o endereço do projeto abre a Carteira com o painel aberto
        self.assertRedirects(self.client.get(reverse("projeto", args=[projeto.id])),
                             reverse("carteira", args=[self.equipe.id]) + f"?projeto={projeto.id}")
        self.assertEqual(self.client.get(reverse("novo_projeto", args=[self.equipe.id]), HTTP_X_ORBITA_PAINEL="1").status_code, 404)
        resposta = self.client.post(reverse("projeto", args=[projeto.id]), {"acao": "vincular", "quadro": self.q1.id})
        self.assertEqual(resposta.status_code, 404)

    def test_outra_equipe_nao_acessa_nem_vincula_quadro_alheio(self):
        self.criar()
        projeto = Projeto.objects.get()
        self.client.force_login(self.fora)
        self.assertEqual(self.client.get(reverse("projeto", args=[projeto.id])).status_code, 404)
        self.assertEqual(self.client.get(reverse("projeto", args=[projeto.id]), HTTP_X_ORBITA_PAINEL="1").status_code, 404)
        self.client.force_login(self.dono)
        resposta = self.client.post(reverse("projeto", args=[projeto.id]), {"acao": "vincular", "quadro": self.q_outra.id})
        self.assertEqual(resposta.status_code, 400)
        self.q_outra.refresh_from_db()
        self.assertIsNone(self.q_outra.projeto)

    def test_vincular_desvincular_e_consolidar_sem_colisao_de_ids(self):
        self.criar()
        projeto = Projeto.objects.get()
        url = reverse("projeto", args=[projeto.id])
        for quadro in (self.q1, self.q2):
            self.client.post(url, {"acao": "vincular", "quadro": quadro.id})
        self.assertEqual(projeto.quadros.count(), 2)  # os dois quadros têm tarefa "1"
        pagina = self.client.get(url, HTTP_X_ORBITA_PAINEL="1")
        self.assertEqual(pagina.context["resumo"]["real"].valor, 50)
        self.assertContains(pagina, "50,0%")
        self.client.post(url, {"acao": "desvincular", "quadro": self.q1.id})
        self.assertEqual(projeto.quadros.count(), 1)
        self.assertEqual(Quadro.objects.get(pk=self.q1.pk).documento, self.q1.documento)  # dados intactos

    def test_quadro_de_outro_projeto_nao_e_roubado(self):
        self.criar()
        self.criar(codigo="P-2", titulo="Outro")
        a, b = Projeto.objects.order_by("codigo")
        self.client.post(reverse("projeto", args=[a.id]), {"acao": "vincular", "quadro": self.q1.id})
        resposta = self.client.post(reverse("projeto", args=[b.id]), {"acao": "vincular", "quadro": self.q1.id})
        self.assertEqual(resposta.status_code, 409)
        self.q1.refresh_from_db()
        self.assertEqual(self.q1.projeto_id, a.id)

    def test_carteira_filtra_por_prioridade_e_oculta_arquivados(self):
        self.criar()
        self.criar(codigo="P-2", titulo="Baixo", prioridade="baixa")
        alto = Projeto.objects.get(codigo="P-1")
        self.client.post(reverse("projeto", args=[alto.id]), {"acao": "vincular", "quadro": self.q1.id})
        url = reverse("carteira", args=[self.equipe.id])

        def visiveis(**filtros):
            ctx = self.client.get(url, filtros).context
            return {l["projeto"].titulo for l in ctx["linhas_projetos"] if l["visivel"]} | {
                l["quadro"].documento["titulo"] for l in ctx["linhas"] if l["visivel"]}

        self.assertIn("Adequação", visiveis())
        filtrada = visiveis(prioridade="baixa")
        self.assertNotIn("Adequação", filtrada)
        self.assertNotIn(self.q1.documento["titulo"], filtrada)  # quadro segue o filtro do seu projeto
        self.assertIn("Baixo", filtrada)
        self.client.post(reverse("projeto", args=[alto.id]), {
            "acao": "dados", "codigo": "P-1", "titulo": "Adequação", "descricao": "", "prioridade": "alta", "estado": "arquivado"})
        self.assertEqual(Projeto.objects.get(pk=alto.pk).estado, "arquivado")
        self.assertNotIn("Adequação", visiveis())
        self.assertIn("Adequação", visiveis(estado="arquivado"))
        self.assertTrue(Quadro.objects.filter(pk=self.q1.pk).exists())  # arquivar preserva os dados

    def test_apagar_projeto_nao_apaga_quadros(self):
        self.criar()
        projeto = Projeto.objects.get()
        self.client.post(reverse("projeto", args=[projeto.id]), {"acao": "vincular", "quadro": self.q1.id})
        projeto.delete()
        self.q1.refresh_from_db()
        self.assertIsNone(self.q1.projeto_id)
