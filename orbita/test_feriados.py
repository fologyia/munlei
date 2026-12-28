import json
from datetime import date, timedelta
from decimal import Decimal

from django.test import Client, SimpleTestCase, TestCase, override_settings
from django.urls import reverse

from . import avanco, cpm
from .auditoria import Acao, Objeto
from .cronogramas import SEG_A_SEX, Calendario, distribuir_datas
from .dependencias import ajustar_dependencias, violada
from .documentos import quadro_vazio
from .models import Equipe, Indisponibilidade, Membro, Pessoa, Quadro
from .tests import HASHERS, SENHA


def t(chave, inicio, fim, **extra):
    return {"id": chave, "grupo": "g1", "nome": chave.upper(), "pessoa": "", "status": "nao",
            "inicio": inicio, "fim": fim, "prazo": "", **extra}


# 2026-12-07 é segunda-feira; o feriado cai na terça, 8
COM_FERIADO = Calendario([date(2026, 12, 8)])


class CalendarioTestes(SimpleTestCase):
    def test_confere_com_a_contagem_dia_a_dia(self):
        feriados = [date(2026, 12, d) for d in (7, 8, 11, 14, 19, 25)] + [date(1969, 12, 25)]
        for calendario in (SEG_A_SEX, Calendario(feriados)):
            for origem in (date(1969, 12, 15), date(2026, 12, 1)):
                dias = [origem + timedelta(days=i) for i in range(45)]
                uteis = [d for d in dias if calendario.util(d)]
                for i, dia in enumerate(uteis[:-5]):
                    self.assertEqual(calendario.data_do_indice(calendario.indice(dia)), dia)
                    self.assertEqual(calendario.ultimo_dia_util(dia, 4), uteis[i + 3])
                    self.assertEqual(calendario.somar(uteis[i + 3], -3), dia)
                for dia in dias[:30]:
                    self.assertEqual(calendario.dia_util(dia), next(d for d in uteis if d >= dia))
                    contagem = sum(dia <= d <= dias[35] for d in uteis)
                    self.assertEqual(calendario.dias_uteis(dia.isoformat(), dias[35].isoformat()), contagem)

    def test_periodo_so_com_feriado_nao_tem_dia_util(self):
        self.assertIsNone(COM_FERIADO.dias_uteis("2026-12-08", "2026-12-08"))

    def test_molde_pula_o_feriado(self):
        tarefas = [t("a", "", "", dias=2), t("b", "", "", dias=1)]
        distribuir_datas(tarefas, date(2026, 12, 7), COM_FERIADO)
        self.assertEqual([(x["inicio"], x["fim"]) for x in tarefas], [("2026-12-07", "2026-12-09"), ("2026-12-10", "2026-12-10")])

    def test_vinculo_ti_comeca_depois_do_feriado(self):
        a, b = t("a", "2026-12-07", "2026-12-07"), t("b", "2026-12-08", "2026-12-08", predecessoras=["a"], dias=1)
        self.assertFalse(violada(a, b))
        self.assertTrue(violada(a, b, calendario=COM_FERIADO))
        ajustar_dependencias([a, b], COM_FERIADO)
        self.assertEqual((b["inicio"], b["fim"]), ("2026-12-09", "2026-12-09"))

    def test_caminho_critico_conta_so_dias_uteis(self):
        tarefas = [t("a", "2026-12-07", "2026-12-09"), t("b", "2026-12-07", "2026-12-07", predecessoras=["a"])]
        r = cpm.calcular(tarefas, COM_FERIADO)
        self.assertEqual(r.nos["a"].duracao, 2)
        self.assertEqual(r.fim_do_projeto, date(2026, 12, 10))

    def test_previsto_da_linha_de_base_nao_avanca_no_feriado(self):
        item = {"inicio": "2026-12-07", "fim": "2026-12-11"}  # 4 dias úteis
        self.assertEqual([avanco.previsto_na_data(item, date(2026, 12, d), COM_FERIADO) for d in (7, 8, 9)],
                         [Decimal(25), Decimal(25), Decimal(50)])


@override_settings(PASSWORD_HASHERS=HASHERS)
class ApiFeriadosTestes(TestCase):
    def setUp(self):
        self.dono = Pessoa.objects.create_user("dono@example.com", SENHA, first_name="Dono")
        self.rui = Pessoa.objects.create_user("rui@example.com", SENHA, first_name="Rui")
        self.equipe = Equipe.objects.create(dono=self.dono, nome="Engenharia")
        Membro.objects.create(equipe=self.equipe, pessoa=self.dono)
        self.vinculo = Membro.objects.create(equipe=self.equipe, pessoa=self.rui)
        self.quadro = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Q") | {
            "tarefas": [t("a", "2026-12-07", "2026-12-09")],
        })
        self.client.force_login(self.dono)
        self.url = reverse("api_feriados", args=[self.quadro.id])

    def enviar(self, dados, cliente=None):
        return (cliente or self.client).post(self.url, json.dumps(dados), content_type="application/json")

    def test_cadastra_recalcula_e_remove(self):
        resposta = self.enviar({"nome": "Padroeira", "inicio": "2026-12-08", "fim": ""})
        self.assertEqual(resposta.status_code, 200)
        feriado, = resposta.json()["feriados"]
        self.assertEqual((feriado["nome"], feriado["inicio"], feriado["fim"]), ("Padroeira", "2026-12-08", "2026-12-08"))
        self.enviar({"nome": "Padroeira", "inicio": "2026-12-08"})
        self.assertEqual(self.equipe.indisponibilidades.count(), 1)
        self.quadro.refresh_from_db()
        self.assertEqual(self.quadro.revisao, 1)  # as datas das tarefas não mudam
        self.assertEqual(self.enviar({"remover": feriado["id"]}).json()["feriados"], [])
        self.assertEqual(self.enviar({"remover": feriado["id"]}).status_code, 404)
        self.assertEqual(list(self.equipe.eventos.filter(objeto=Objeto.AUSENCIA).order_by("id").values_list("acao", flat=True)),
                         [Acao.CRIACAO, Acao.EXCLUSAO])

    def test_permissoes_e_validacao(self):
        membro, fora = Client(), Client()
        membro.force_login(self.rui)
        fora.force_login(Pessoa.objects.create_user("fora@example.com", SENHA, first_name="Fora"))
        dados = {"nome": "X", "inicio": "2026-12-08"}
        self.assertEqual(self.enviar(dados, membro).status_code, 403)
        self.assertEqual(self.enviar(dados, fora).status_code, 404)
        for invalido in ([], {"nome": "", "inicio": "2026-12-08"}, {"nome": "X", "inicio": "ontem"},
                         {"nome": "X", "inicio": "2026-12-08", "fim": "2026-12-07"},
                         {"nome": "X", "inicio": "2026-12-08", "fim": "2036-12-07"}):
            self.assertEqual(self.enviar(invalido).status_code, 400, invalido)
        self.assertFalse(self.equipe.indisponibilidades.exists())

    def test_folga_individual_fica_fora_do_cronograma(self):
        folga = Indisponibilidade.objects.create(equipe=self.equipe, membro=self.vinculo, nome="Folga",
                                                 inicio=date(2026, 12, 8), fim=date(2026, 12, 8))
        dados = self.client.get(reverse("api_planejamento", args=[self.quadro.id])).json()
        self.assertEqual(dados["feriados"], [])
        self.assertEqual(self.enviar({"remover": folga.id}).status_code, 404)
