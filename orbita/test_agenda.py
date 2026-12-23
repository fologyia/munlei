from datetime import date

from django.db import connection
from django.test import Client, TestCase, override_settings
from django.test.utils import CaptureQueriesContext
from django.urls import reverse

from .documentos import quadro_vazio
from .models import Equipe, Indisponibilidade, LinhaBase, Membro, Pessoa, Quadro
from .test_cpm import t, vinculo
from .tests import HASHERS, SENHA


@override_settings(PASSWORD_HASHERS=HASHERS)
class AgendaTestes(TestCase):
    def setUp(self):
        self.dono = Pessoa.objects.create_user("dono@example.com", SENHA, first_name="Dono")
        self.rui = Pessoa.objects.create_user("rui@example.com", SENHA, first_name="Rui")
        self.equipe = Equipe.objects.create(nome="Engenharia", dono=self.dono)
        Membro.objects.bulk_create([Membro(equipe=self.equipe, pessoa=p) for p in (self.dono, self.rui)])
        self.quadro = self.criar_quadro("Galpão", [
            t("a", "2026-12-07", "2026-12-08"), t("b", "2026-12-09", "2026-12-11", **vinculo("a")),
            t("c", "2026-12-09", "2026-12-09", **vinculo("a")),
            t("p", "2026-12-09", "2026-12-10"), t("f", "2026-12-09", "2026-12-10", "andamento", pai="p"),
            t("s", "", ""),
        ])
        self.client.force_login(self.dono)
        self.membro = Client()
        self.membro.force_login(self.rui)
        self.url = reverse("api_agenda", args=[self.equipe.id])

    def criar_quadro(self, nome, tarefas):
        return Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio(nome) | {"tarefas": tarefas})

    def tarefas(self):
        dados = self.client.get(self.url, {"quadro": self.quadro.id}).json()["quadro"]
        return {item["id"]: item for item in dados["tarefas"]}

    def test_pagina_so_oferece_criar_a_quem_planeja(self):
        pagina = reverse("calendario", args=[self.equipe.id])
        self.assertContains(self.client.get(pagina), "data-ag-criar")
        resposta = self.membro.get(pagina)
        self.assertNotContains(resposta, "data-ag-criar")
        self.assertFalse(resposta.context["dados"]["planejador"])

    def test_planejamento_mostra_cargo_duracao_e_horas_so_a_quem_planeja(self):
        self.quadro.documento["tarefas"][5] |= {"cargo": "projetista_civil", "dias": 3, "hh": 12.5}
        self.quadro.save(update_fields=["documento"])
        pagina = reverse("planejar_tarefas", args=[self.equipe.id])
        resposta = self.client.get(pagina)
        self.assertContains(resposta, 'data-pj="criar"')
        dados = resposta.context["dados"]
        tarefas = {item["id"]: item for item in dados["quadros"][0]["tarefas"]}
        self.assertEqual((tarefas["s"]["cargo"], tarefas["s"]["dias"], tarefas["s"]["hh"]), ("projetista_civil", 3, 12.5))
        self.assertIn(("projetista_civil", "Projetista civil"), dados["cargos"])
        self.assertEqual(self.client.post(pagina, {"nome": "Medir"}).status_code, 405)
        self.assertEqual(self.membro.get(pagina).status_code, 404)

    def test_tarefas_trazem_vinculos_folga_pacotes_e_zero(self):
        tarefas = self.tarefas()
        self.assertTrue(tarefas["a"]["critica"] and tarefas["b"]["critica"])
        self.assertNotIn("critica", tarefas["c"])
        self.assertEqual((tarefas["a"]["avanco"], tarefas["b"]["folga"]), (0, 0))  # zero é informação
        self.assertNotIn("avanco", tarefas["f"])  # em andamento sem avanço informado é N/D
        self.assertEqual(tarefas["b"]["vinculos"], [{"id": "a", "tipo": "TI", "defasagem": 0, "conflito": False}])
        self.assertTrue(tarefas["p"]["pacote"] and tarefas["p"]["dos_subitens"])
        self.assertNotIn("inicio", tarefas["s"])

    def test_versoes_mudam_com_quadro_linha_de_base_e_feriado(self):
        def versoes():
            return self.client.get(self.url, {"versoes": 1}).json()
        antes, chave = versoes(), str(self.quadro.id)
        for versao, fim in ((1, "2026-12-08"), (2, "2026-12-09")):
            LinhaBase.objects.create(quadro=self.quadro, versao=versao, motivo="m", autor_nome="x",
                                     itens=[{"id": "a", "inicio": "2026-12-07", "fim": fim}])
        depois = versoes()
        self.assertNotEqual(antes["quadros"][chave], depois["quadros"][chave])
        self.assertEqual(self.tarefas()["a"]["base"], {"inicio": "2026-12-07", "fim": "2026-12-09"})
        self.assertEqual(antes["marca"], depois["marca"])
        Indisponibilidade.objects.create(equipe=self.equipe, nome="Padroeira", inicio=date(2026, 12, 8), fim=date(2026, 12, 8))
        self.assertNotEqual(versoes()["marca"], depois["marca"])

    def test_acesso(self):
        self.assertEqual(Client().get(self.url).status_code, 401)
        fora = Equipe.objects.create(nome="Outra", dono=self.rui)
        alheio = Quadro.objects.create(equipe=fora, documento=quadro_vazio("X"))
        for url, dados in ((reverse("api_agenda", args=[fora.id]), {}), (reverse("calendario", args=[fora.id]), {}),
                           (self.url, {"quadro": alheio.id}), (self.url, {"quadro": "x"})):
            self.assertEqual(self.client.get(url, dados).status_code, 404, (url, dados))

    def test_motivo_so_nos_quadros_que_acompanham_reprogramacoes(self):
        documento = self.quadro.documento | {"layout": {"colunas": [{"id": "reprogramacao"}]}}
        outro = Quadro.objects.create(equipe=self.equipe, documento=documento)
        motivos = {q["id"]: bool(q["motivos"]) for q in self.client.get(self.url).json()["quadros"]}
        self.assertEqual(motivos, {str(self.quadro.id): False, str(outro.id): True})

    def test_consultas_nao_crescem_com_os_quadros(self):
        with CaptureQueriesContext(connection) as consultas:
            self.client.get(self.url)
        for i in range(5):
            self.criar_quadro(f"Q{i}", [t("a", "2026-12-07", "2026-12-08")])
        with self.assertNumQueries(len(consultas)):
            self.client.get(self.url)

    def test_nome_com_html_nao_fecha_o_script(self):
        self.criar_quadro("</script><b>", [])
        self.assertNotContains(self.client.get(reverse("calendario", args=[self.equipe.id])), "</script><b>")
