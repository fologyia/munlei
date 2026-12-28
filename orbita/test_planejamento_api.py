import json
import uuid

from django.test import TestCase, override_settings
from django.urls import reverse

from .documentos import quadro_vazio, validar_documento
from .models import EventoAuditoria, Equipe, LinhaBase, MedicaoAvanco, Membro, Pessoa, Quadro
from .tests import HASHERS, SENHA


def t(chave, inicio, fim, status="andamento", **extra):
    return {"id": chave, "grupo": "g1", "nome": chave.upper(), "pessoa": "", "status": status,
            "inicio": inicio, "fim": fim, "prazo": fim, **extra}


@override_settings(PASSWORD_HASHERS=HASHERS)
class ApiPlanejamentoTestes(TestCase):
    def setUp(self):
        self.dono = Pessoa.objects.create_user("dono@example.com", SENHA, first_name="Dono")
        self.membro = Pessoa.objects.create_user("membro@example.com", SENHA, first_name="Membro")
        self.fora = Pessoa.objects.create_user("fora@example.com", SENHA, first_name="Fora")
        self.equipe = Equipe.objects.create(nome="Eng", dono=self.dono)
        for pessoa in (self.dono, self.membro):
            Membro.objects.create(equipe=self.equipe, pessoa=pessoa)
        self.quadro = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Q") | {"tarefas": [
            t("a", "2026-12-07", "2026-12-08", peso=2), t("b", "2026-12-09", "2026-12-11", predecessoras=["a"], peso=3),
            t("c", "2026-12-09", "2026-12-09", predecessoras=["a"], peso=1)]})
        self.url = reverse("api_planejamento", args=[self.quadro.id])
        self.url_base = reverse("api_linha_base", args=[self.quadro.id])

    def operar(self, cliente, ops):
        return cliente.post(reverse("api_operacoes", args=[self.quadro.id]), json.dumps({
            "revisao": Quadro.objects.get(pk=self.quadro.pk).revisao, "operacao": str(uuid.uuid4()), "operacoes": ops,
        }), content_type="application/json")

    def test_json_traz_cpm_vinculos_e_nd(self):
        self.client.force_login(self.membro)
        dados = self.client.get(self.url, {"status": "2026-12-09"}).json()
        self.assertEqual(dados["cpm"]["tarefas"]["c"]["folga"], 2)
        self.assertTrue(dados["cpm"]["tarefas"]["b"]["critica"])
        self.assertEqual(dados["vinculos"]["b"], [{"id": "a", "tipo": "TI", "defasagem": 0, "conflito": False}])
        self.assertIsNone(dados["resumo"]["real"]["valor"])  # em andamento sem % = N/D
        self.assertIsNone(dados["linha_base"])
        self.assertEqual(dados["resumo"]["saude"]["rotulo"], "Não avaliado")

    def test_quem_nao_e_da_equipe_nao_le(self):
        self.client.force_login(self.fora)
        self.assertEqual(self.client.get(self.url).status_code, 404)
        self.assertEqual(self.client.post(self.url_base, "{}", content_type="application/json").status_code, 404)

    def test_linha_de_base_so_planejamento_versionada_com_motivo(self):
        self.client.force_login(self.membro)
        self.assertEqual(self.client.post(self.url_base, "{}", content_type="application/json").status_code, 403)
        self.client.force_login(self.dono)
        resposta = self.client.post(self.url_base, "{}", content_type="application/json")
        self.assertEqual(resposta.status_code, 201)
        self.assertEqual(resposta.json()["linha_base"]["versao"], 1)
        self.assertEqual(self.client.post(self.url_base, "{}", content_type="application/json").status_code, 400)
        self.client.post(self.url_base, json.dumps({"motivo": "Replanejamento"}), content_type="application/json")
        self.assertEqual(list(LinhaBase.objects.order_by("versao").values_list("versao", flat=True)), [1, 2])
        dados = self.client.get(self.url, {"versao": 1}).json()
        self.assertEqual(dados["linha_base"]["versao"], 1)
        self.assertEqual(dados["linha_base"]["itens"]["a"], {"inicio": "2026-12-07", "fim": "2026-12-08"})

    def test_membro_atualiza_avanco_pela_celula_e_gera_medicao(self):
        resposta = self.operar(self.client_logado(self.membro), [
            {"tipo": "campo", "tarefa": "a", "campo": "avanco", "antes": "", "valor": 50}])
        self.assertEqual(resposta.status_code, 200, resposta.content)
        quadro = Quadro.objects.get(pk=self.quadro.pk)
        self.assertEqual(quadro.documento["tarefas"][0]["avanco"], 50)
        self.assertEqual(MedicaoAvanco.objects.count(), 1)
        self.assertTrue(EventoAuditoria.objects.filter(mudancas__has_key="avanco").exists())
        # limpar volta a N/D
        self.operar(self.client, [{"tipo": "campo", "tarefa": "a", "campo": "avanco", "antes": 50, "valor": ""}])
        self.assertNotIn("avanco", Quadro.objects.get(pk=self.quadro.pk).documento["tarefas"][0])

    def test_avanco_invalido_e_recusado(self):
        resposta = self.operar(self.client_logado(self.dono), [
            {"tipo": "campo", "tarefa": "a", "campo": "avanco", "antes": "", "valor": 150}])
        self.assertEqual(resposta.status_code, 400)

    def test_membro_comum_nao_muda_peso(self):
        resposta = self.operar(self.client_logado(self.membro), [
            {"tipo": "campo", "tarefa": "a", "campo": "peso", "antes": 2, "valor": 9}])
        self.assertIn(resposta.status_code, (400, 403))
        self.assertEqual(Quadro.objects.get(pk=self.quadro.pk).documento["tarefas"][0]["peso"], 2)
        self.operar(self.client_logado(self.dono), [{"tipo": "campo", "tarefa": "a", "campo": "peso", "antes": 2, "valor": 9}])
        self.assertEqual(Quadro.objects.get(pk=self.quadro.pk).documento["tarefas"][0]["peso"], 9)

    def test_colunas_e_abas_novas_validas(self):
        layout = {"colunas": [{"id": "avanco", "tipo": "avanco", "nome": "Avanço"}, {"id": "folga", "tipo": "folga", "nome": "Crítico"}],
                  "abas": [{"id": "tabela", "tipo": "tabela", "nome": "Q"}, {"id": "x1", "tipo": "curva", "nome": "Curva S"},
                           {"id": "x2", "tipo": "saude", "nome": "Saúde"}]}
        limpo = validar_documento(self.quadro.documento | {"layout": layout}, set())
        self.assertEqual([c["tipo"] for c in limpo["layout"]["colunas"]], ["avanco", "folga"])
        layout["colunas"][0]["id"] = "c9"  # id diferente do tipo
        with self.assertRaises(Exception):
            validar_documento(self.quadro.documento | {"layout": layout}, set())

    def test_enderecos_antigos_levam_a_aba_do_quadro(self):
        self.client.force_login(self.membro)
        for nome, visao in (("avanco", "saude"), ("curva_s", "curva"), ("caminho_critico", "gantt")):
            resposta = self.client.get(reverse(nome, args=[self.quadro.id]))
            self.assertRedirects(resposta, reverse("quadro", args=[self.quadro.id]) + f"?visao={visao}", fetch_redirect_response=False)

    def client_logado(self, pessoa):
        self.client.force_login(pessoa)
        return self.client
