"""Relatório por coordenador: o que entra em cada bloco, os filtros e quem pode ver."""
from datetime import timedelta

from django.test import Client, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from .models import Equipe, Membro, Pendencia, Pessoa, Quadro
from .ordens_servico import carteira_vazia
from .test_carteira_os import t
from .tests import HASHERS, SENHA


@override_settings(PASSWORD_HASHERS=HASHERS)
class RelatorioCoordenadorTestes(TestCase):
    def setUp(self):
        self.ana = Pessoa.objects.create_user("ana@example.com", SENHA, first_name="Ana")
        self.fora = Pessoa.objects.create_user("fora@example.com", SENHA, first_name="Fora")
        self.equipe = Equipe.objects.create(dono=self.ana, nome="Engenharia")
        Membro.objects.create(equipe=self.equipe, pessoa=self.ana)
        self.hoje = timezone.localdate()
        dia = lambda n: (self.hoje + timedelta(days=n)).isoformat()
        bia, caio = {"coordenador": "Bia"}, {"coordenador": "Caio"}
        self.quadro = Quadro.objects.create(equipe=self.equipe, documento=carteira_vazia("OS") | {"tarefas": [
            t("atrasada", pessoa=str(self.ana.id), status="andamento", prazo=dia(-3), campos=bia | {"nti": "T1"}),
            t("travada", status="andamento", prazo=dia(20), campos=bia),
            t("etapa1", pai="travada", status="feito"), t("etapa2", pai="travada"),
            t("tranquila", prazo=dia(20), campos=bia),
            t("recente", status="feito", prazo=dia(-5), conclusao=dia(-3), campos=bia),
            t("antiga", status="feito", conclusao=dia(-60), campos=bia), t("semdata", status="feito", campos=bia),
            t("cancelada", status="cancelado", campos=bia),
            t("parada", status="parado", campos=caio), t("solta"),
        ]})
        Pendencia.objects.create(quadro=self.quadro, tarefa_id="etapa2", tipo="cliente", descricao="Falta a carga", responsavel_nome="Cliente")
        self.url = reverse("relatorio_coordenador", args=[self.equipe.id])
        self.client.force_login(self.ana)

    def blocos(self, **filtros):
        resposta = self.client.get(self.url, filtros)
        self.assertEqual(resposta.status_code, 200)
        return {b["nome"]: b for b in resposta.context["blocos"]}, resposta

    def nomes(self, linhas):
        return [l["nome"] for l in linhas]

    def test_separa_o_que_pede_atencao_e_conta_como_a_carteira(self):
        blocos, resposta = self.blocos()
        self.assertEqual(list(blocos), ["Bia", "Caio", "Sem coordenador"])
        bia = blocos["Bia"]
        nome = {x["id"]: x["nome"] for x in self.quadro.documento["tarefas"]}
        self.assertEqual(self.nomes(bia["atencao"]), [nome["atrasada"], nome["travada"]])
        self.assertEqual(self.nomes(bia["andamento"]), [nome["tranquila"]])
        self.assertEqual(self.nomes(bia["concluidas"]), [nome["recente"]])
        self.assertEqual((bia["n"], bia["sem_data"]), ({"abertas": 3, "atrasadas": 1, "travadas": 1, "concluidas": 1}, 1))
        atrasada, travada = bia["atencao"]
        self.assertEqual((atrasada["codigo"], atrasada["pessoa"], atrasada["farol_texto"]), ("T1", "Ana", "Vencida há 3 dias"))
        self.assertIn("Falta a carga · com Cliente", travada["motivo"])
        self.assertEqual(bia["concluidas"][0]["farol_texto"], "Entregue 2 dias depois do prazo")
        self.assertEqual(blocos["Caio"]["atencao"][0]["motivo"], "Status Parado, sem pendência registrada")
        self.assertContains(resposta, "Falta a carga")

    def test_o_real_vem_das_etapas(self):
        doc = self.quadro.documento
        for x in doc["tarefas"]:
            if x["id"].startswith("etapa"):
                x["peso"] = 1
        self.quadro.save()
        travada = self.blocos()[0]["Bia"]["atencao"][1]
        self.assertEqual(travada["real"], 50)

    def test_filtra_por_coordenador_e_periodo(self):
        self.assertEqual(list(self.blocos(coordenador="Caio")[0]), ["Caio"])
        self.assertEqual(list(self.blocos(coordenador="-")[0]), ["Sem coordenador"])
        self.assertEqual(self.blocos(coordenador="Ninguém")[0], {})
        self.assertEqual(self.blocos(periodo="90")[0]["Bia"]["n"]["concluidas"], 2)
        tudo = self.blocos(periodo="tudo")[0]["Bia"]
        self.assertEqual((tudo["n"]["concluidas"], tudo["sem_data"]), (3, 0))
        self.assertEqual(self.blocos(periodo="x")[1].context["periodo"], "30")

    def test_so_quem_e_da_equipe_ve(self):
        cliente = Client()
        self.assertEqual(cliente.get(self.url).status_code, 302)
        cliente.force_login(self.fora)
        self.assertEqual(cliente.get(self.url).status_code, 404)
