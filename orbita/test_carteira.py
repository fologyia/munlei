from datetime import date

from django.test import TestCase, override_settings
from django.urls import reverse

from . import avanco
from .carteira import atividade_filtrada, minhas_atividades
from .documentos import quadro_vazio
from .models import Equipe, LinhaBase, Membro, Pessoa, Quadro
from .tests import HASHERS, SENHA

HOJE = date(2026, 12, 9)  # quarta-feira


def t(chave, pessoa, status="nao", prazo="", **extra):
    return {"id": chave, "grupo": "g1", "nome": f"Tarefa {chave}", "pessoa": pessoa, "status": status,
            "inicio": "", "fim": "", "prazo": prazo, **extra}


@override_settings(PASSWORD_HASHERS=HASHERS)
class CarteiraTestes(TestCase):
    def setUp(self):
        self.ana = Pessoa.objects.create_user("ana@example.com", SENHA, first_name="Ana")
        self.bia = Pessoa.objects.create_user("bia@example.com", SENHA, first_name="Bia")
        self.e1 = Equipe.objects.create(nome="Mecânica", dono=self.ana)
        self.e2 = Equipe.objects.create(nome="Civil", dono=self.bia)
        for equipe, pessoas in ((self.e1, (self.ana, self.bia)), (self.e2, (self.ana,))):
            for pessoa in pessoas:
                Membro.objects.create(equipe=equipe, pessoa=pessoa)
        a, b = str(self.ana.id), str(self.bia.id)
        self.q1 = Quadro.objects.create(equipe=self.e1, documento=quadro_vazio("Projeto A") | {"tarefas": [
            t("1", a, "andamento", "2026-12-08"), t("2", b, "nao", "2026-12-10"), t("3", a, "feito", "2026-12-01"),
            t("4", a, "parado", "2026-12-20"), t("5", a, "nao", "2026-12-10"),
        ]})
        self.q2 = Quadro.objects.create(equipe=self.e2, documento=quadro_vazio("Projeto B") | {"tarefas": [
            t("6", a, "nao", "2026-12-30"), t("7", a)]})

    def test_filtros(self):
        self.assertFalse(atividade_filtrada(t("x", "", "feito", "2026-12-01"), "abertas", HOJE))
        self.assertTrue(atividade_filtrada(t("x", "", "nao", "2026-12-08"), "atrasadas", HOJE))
        self.assertFalse(atividade_filtrada(t("x", "", "nao", "2026-12-09"), "atrasadas", HOJE))
        self.assertTrue(atividade_filtrada(t("x", "", "nao", "2026-12-13"), "semana", HOJE))
        self.assertFalse(atividade_filtrada(t("x", "", "nao", "2026-12-14"), "semana", HOJE))
        self.assertTrue(atividade_filtrada(t("x", "", "parado"), "bloqueadas", HOJE))
        self.assertTrue(atividade_filtrada(t("x", "", "nao", "2026-12-23"), "proximas", HOJE))
        self.assertFalse(atividade_filtrada(t("x", "", "nao", "2026-12-24"), "proximas", HOJE))

    def test_minhas_atividades_entre_quadros_e_ordenadas(self):
        linhas = minhas_atividades([self.q1, self.q2], str(self.ana.id), "abertas", HOJE)
        self.assertEqual([l["tarefa"]["id"] for l in linhas], ["1", "5", "4", "6", "7"])
        self.assertNotIn("2", [l["tarefa"]["id"] for l in linhas])  # de outra pessoa
        self.assertTrue(linhas[0]["atrasada"])

    def test_view_so_mostra_equipes_do_usuario(self):
        self.client.force_login(self.bia)
        resposta = self.client.get(reverse("minhas_atividades"))
        self.assertContains(resposta, "Tarefa 2")
        self.assertNotContains(resposta, "Tarefa 6")
        self.assertNotContains(resposta, "Projeto B")

    def test_carteira_com_e_sem_linha_de_base(self):
        LinhaBase.objects.create(quadro=self.q1, versao=1, motivo="m", autor_nome="x", itens=avanco.instantaneo(self.q1.documento["tarefas"]))
        self.client.force_login(self.ana)
        resposta = self.client.get(reverse("carteira", args=[self.e1.id]))
        self.assertContains(resposta, "Projeto A")
        self.assertTrue(all(l["visivel"] for l in resposta.context["linhas"]))
        resposta = self.client.get(reverse("carteira", args=[self.e1.id]), {"saude": "Atrasado"})
        # todas as linhas vão para a página (o filtro por chip não recarrega); as fora do filtro vêm ocultas
        self.assertFalse([l for l in resposta.context["linhas"] if l["visivel"] and l["saude"] != "Atrasado"])
        self.assertContains(resposta, 'aria-pressed="true"><i data-saude="Atrasado">')

    def test_carteira_bloqueia_quem_nao_e_da_equipe(self):
        self.client.force_login(self.bia)
        self.assertEqual(self.client.get(reverse("carteira", args=[self.e2.id])).status_code, 404)


@override_settings(PASSWORD_HASHERS=HASHERS)
class VinculoTipadoTelaTestes(TestCase):
    def test_tela_salva_tipo_e_defasagem_e_ajusta_datas(self):
        dono = Pessoa.objects.create_user("v@example.com", SENHA, first_name="V")
        equipe = Equipe.objects.create(nome="E", dono=dono)
        Membro.objects.create(equipe=equipe, pessoa=dono)
        tarefas = [
            {**t("a", "", "nao", "2026-12-09"), "inicio": "2026-12-07", "fim": "2026-12-09"},
            {**t("b", "", "nao", "2026-12-08"), "inicio": "2026-12-07", "fim": "2026-12-08"},
        ]
        quadro = Quadro.objects.create(equipe=equipe, documento=quadro_vazio("Q") | {"tarefas": tarefas})
        self.client.force_login(dono)
        url = reverse("vinculos_gantt", args=[quadro.id]) + "?tarefa=b"
        dados = {"revisao": quadro.revisao, "acao": "prever", "predecessoras": ["a"], "tipo-a": "II", "defasagem-a": "3"}
        previa = self.client.post(url, dados)
        self.assertContains(previa, "Salvar e ajustar datas")
        assinatura = previa.context["previa"]["assinatura"]
        self.client.post(url, dados | {"acao": "ajustar", "assinatura": assinatura})
        quadro.refresh_from_db()
        b = quadro.documento["tarefas"][1]
        self.assertEqual((b["inicio"], b["fim"]), ("2026-12-10", "2026-12-11"))
        self.assertEqual(b["tipos_vinculo"], {"a": {"tipo": "II", "defasagem": 3}})
        invalido = self.client.post(url, dados | {"defasagem-a": "abc", "revisao": quadro.revisao})
        self.assertIsNone(invalido.context["previa"])
        self.assertContains(invalido, "defasagem inteira")
