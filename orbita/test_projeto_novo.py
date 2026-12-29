"""Projeto novo: a linha da carteira nasce com os campos, as etapas dos moldes e as pessoas, ou não nasce nada."""
import json

from django.test import TestCase, override_settings
from django.urls import reverse

from .documentos import quadro_vazio, validar_documento
from .models import Equipe, Membro, Pessoa, Quadro
from .ordens_servico import carteira_vazia
from .tests import HASHERS, tarefa


@override_settings(PASSWORD_HASHERS=HASHERS)
class ProjetoNovoTest(TestCase):
    def setUp(self):
        self.lia, self.rui = (Pessoa.objects.create_user(f"{n.lower()}@example.com", "senha-de-teste-1", first_name=n) for n in ("Lia", "Rui"))
        self.equipe = Equipe.objects.create(nome="Projetos", dono=self.lia)
        for pessoa in (self.lia, self.rui):
            Membro.objects.create(equipe=self.equipe, pessoa=pessoa)
        documento = carteira_vazia("Carteira")
        self.colunas = {c["id"]: c for c in documento["layout"]["colunas"]}
        self.colunas["coordenador"]["opcoes"] = ["Bia", "Caio"]
        self.colunas["projetista"]["opcoes"] = ["RUI"]
        self.quadro = Quadro.objects.create(equipe=self.equipe, documento=documento | {
            "grupos": [*documento["grupos"], documento["grupos"][0] | {"id": "g9", "nome": "Outras"}],
            "tarefas": [tarefa() | {"id": "velha", "nome": "Bomba antiga", "campos": {"nti": "T 0042"}}]})
        self.client.force_login(self.lia)

    def criar(self, quadro=None, **dados):
        return self.client.post(reverse("api_projeto_novo", args=[(quadro or self.quadro).id]), json.dumps(dados), content_type="application/json")

    def criado(self, quadro=None, **dados):
        resposta = self.criar(quadro, **dados)
        self.assertEqual(resposta.status_code, 200, resposta.content)
        quadro = quadro or self.quadro
        quadro.refresh_from_db()
        ids = resposta.json()["criadas"]
        self.assertEqual(ids[0], resposta.json()["id"])
        validar_documento(quadro.documento, {str(self.lia.id), str(self.rui.id)})
        return [next(t for t in quadro.documento["tarefas"] if t["id"] == i) for i in ids]

    def test_a_janela_recebe_os_moldes_e_as_colunas_que_pergunta(self):
        dados = self.client.get(reverse("api_projeto_novo", args=[self.quadro.id])).json()
        self.assertEqual((dados["codigo"], dados["coordenador"]["nome"], dados["coordenador"]["opcoes"]), ("NTI", "Coordenador", ["Bia", "Caio"]))
        self.assertIn("projeto-mecanico", [m["chave"] for m in dados["moldes"]])

    def test_nasce_na_carteira_com_as_etapas_e_as_pessoas(self):
        linha, *etapas = self.criado(nome="  Suporte  da bomba ", codigo="T0050", coordenador="Bia", pessoa=str(self.lia.id), grupo="g9",
                                     prazo="2027-06-30", inicio="2027-01-04", moldes=["projeto-mecanico"], pessoas={"projetista_mecanico": str(self.rui.id)})
        self.assertEqual((linha["nome"], linha["grupo"], linha["pessoa"], linha["prazo"], linha["status"]),
                         ("Suporte da bomba", "g9", str(self.lia.id), "2027-06-30", "nao"))
        self.assertEqual({k: linha["campos"][k] for k in ("nti", "coordenador", "projetista")}, {"nti": "T0050", "coordenador": "Bia", "projetista": "RUI"})
        folhas = [t for t in etapas if not any(f.get("pai") == t["id"] for f in etapas)]
        self.assertTrue(all(t["grupo"] == "g9" and t["inicio"] and t["fim"] for t in folhas))
        self.assertEqual({t["pessoa"] for t in folhas if t.get("cargo") == "projetista_mecanico"}, {str(self.rui.id)})
        # as datas da linha vêm das etapas; o prazo combinado não muda
        self.assertEqual((linha["inicio"], linha["fim"]), (min(t["inicio"] for t in folhas), max(t["fim"] for t in folhas)))
        self.assertEqual(self.quadro.documento["tarefas"][1]["id"], linha["id"])  # depois das que já existiam

    def test_varios_moldes_viram_subitens_e_sem_molde_nasce_so_a_linha(self):
        linha, *etapas = self.criado(nome="Base nova", inicio="2027-01-04", moldes=["projeto-mecanico", "projeto-eletrico"])
        self.assertEqual([t["nome"] for t in etapas if t["pai"] == linha["id"]], ["Projeto mecânico", "Projeto elétrico"])
        sozinha = self.criado(nome="Só a linha", inicio="2027-01-04", prazo="2027-02-01")
        self.assertEqual([(t["inicio"], t["fim"]) for t in sozinha], [("2027-01-04", "2027-02-01")])
        self.assertNotIn("nti", sozinha[0].get("campos", {}))

    def test_em_um_quadro_sem_colunas_de_carteira(self):
        comum = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Comum"))
        dados = self.client.get(reverse("api_projeto_novo", args=[comum.id])).json()
        self.assertEqual((dados["codigo"], dados["coordenador"]), ("", None))
        linha, *etapas = self.criado(comum, nome="Reforma", codigo="ignorado", coordenador="ninguém", moldes=["marcos-medicao"])
        self.assertEqual((len(etapas), sum(t["peso"] for t in etapas), linha.get("campos", {})), (len(etapas), 100, {}))

    def test_recusas_nao_mudam_o_quadro(self):
        antes = self.quadro.revisao
        for dados in ({}, {"nome": " "}, {"nome": "a" * 121}, {"nome": ["a"]}, {"nome": "a", "codigo": "t 0042"}, {"nome": "a", "codigo": 5},
                      {"nome": "a", "grupo": "nenhum"}, {"nome": "a", "grupo": ["g9"]}, {"nome": "a", "pessoa": "fora"}, {"nome": "a", "pessoas": {"x": ["y"]}},
                      {"nome": "a", "coordenador": "Zeca"}, {"nome": "a", "coordenador": ["Bia"]}, {"nome": "a", "prazo": "31/12/2026"},
                      {"nome": "a", "inicio": "1800-01-01"}, {"nome": "a", "moldes": ["nenhum"]}, {"nome": "a", "moldes": "projeto-mecanico"},
                      {"nome": "a", "moldes": ["projeto-mecanico"] * 2}, {"nome": "a", "inicio": "9999-12-30", "moldes": ["projeto-mecanico"]}):
            self.assertEqual(self.criar(**dados).status_code, 400, dados)
        self.assertIn("“Bomba antiga”", self.criar(nome="a", codigo="T 0042").json()["erro"])
        self.client.force_login(self.rui)
        self.assertEqual(self.criar(nome="a").status_code, 403)
        self.quadro.refresh_from_db()
        self.assertEqual(self.quadro.revisao, antes)
