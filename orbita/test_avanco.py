from datetime import date
from decimal import Decimal

from django.test import SimpleTestCase, TestCase, override_settings
from django.urls import reverse

from . import avanco
from .documentos import quadro_vazio
from .models import Equipe, LinhaBase, MedicaoAvanco, Membro, Pessoa, Quadro
from .tests import HASHERS, SENHA


def folha(chave, nome, dias, status, **extra):
    return {"id": chave, "grupo": "g1", "nome": nome, "pessoa": "", "status": status,
            "inicio": "", "fim": "", "prazo": "", "peso": dias, **extra}


EXEMPLO = [  # tabela da seção 06 da especificação
    folha("a", "Levantamento", 8, "feito"),
    folha("b", "Modelagem 3D", 40, "andamento", avanco=75),
    folha("c", "Memorial de cálculo", 24, "andamento", avanco=50),
    folha("d", "Desenhos de fabricação", 32, "andamento", avanco=20),
    folha("e", "Lista de materiais", 4, "nao"),
    folha("f", "Revisão e emissão", 12, "nao"),
]


class CalculoTestes(SimpleTestCase):
    def valores(self, tarefas):
        return {t["id"]: avanco.avanco_da_tarefa(t) for t in tarefas}

    def test_t03_rollup_da_especificacao_e_47_por_cento(self):
        resultado = avanco.rollup(EXEMPLO, self.valores(EXEMPLO))
        self.assertEqual(resultado.base, "peso")
        self.assertEqual(round(resultado.valor, 1), Decimal("47.0"))

    def test_pai_nao_conta_duas_vezes(self):
        tarefas = [folha("p", "Pacote", 100, "nao"), folha("x", "Sub", 10, "feito", pai="p")]
        self.assertEqual([t["id"] for t in avanco.folhas(tarefas)], ["x"])

    def test_t07_desconhecido_vira_nd_e_nao_zero(self):
        tarefas = [folha("a", "A", 10, "feito"), folha("b", "B", 10, "andamento")]
        resultado = avanco.rollup(tarefas, self.valores(tarefas))
        self.assertIsNone(resultado.valor)
        self.assertIn("sem %", resultado.motivo)

    def test_sem_peso_nem_duracao_e_nd_ate_escolher_media_simples(self):
        tarefas = [{"id": "a", "nome": "A", "status": "feito"}, {"id": "b", "nome": "B", "status": "nao"}]
        self.assertIsNone(avanco.rollup(tarefas, self.valores(tarefas)).valor)
        self.assertEqual(avanco.rollup(tarefas, self.valores(tarefas), "simples").valor, 50)

    def test_nao_mistura_bases(self):
        tarefas = [folha("a", "A", 10, "nao"), {"id": "b", "nome": "B", "status": "nao"}]
        self.assertIsNone(avanco.escolher_base(tarefas))

    def test_previsto_linear_em_dias_uteis(self):
        item = {"inicio": "2026-12-07", "fim": "2026-12-11"}  # seg a sex
        self.assertEqual(avanco.previsto_na_data(item, date(2026, 12, 4)), 0)
        self.assertEqual(avanco.previsto_na_data(item, date(2026, 12, 9)), 60)
        self.assertEqual(avanco.previsto_na_data(item, date(2026, 12, 14)), 100)

    def test_t04_desvio_de_prazo_preserva_a_linha_de_base(self):
        base = [{"id": "a", "nome": "A", "fim": "2026-12-11"}]
        atuais = [{"id": "a", "nome": "A", "fim": "2026-12-23"}]
        dias, atual, original = avanco.desvio_de_prazo(atuais, base)
        self.assertEqual((dias, atual, original), (12, "2026-12-23", "2026-12-11"))

    def test_escopo_novo_e_removido_aparece_sem_entrar_na_base(self):
        base = [{"id": "a", "nome": "A"}, {"id": "b", "nome": "B"}]
        atuais = [{"id": "a", "nome": "A"}, {"id": "c", "nome": "C"}]
        self.assertEqual(avanco.mudancas_de_escopo(atuais, base), {"novas": ["C"], "removidas": ["B"]})

    def test_resumo_desvio_fisico_no_mesmo_escopo(self):
        tarefas = [folha("a", "A", 1, "andamento", inicio="2026-12-07", fim="2026-12-11", avanco=47)]
        base = avanco.instantaneo(tarefas)
        resumo = avanco.resumo(tarefas, base, date(2026, 12, 9))
        self.assertEqual(resumo["previsto"].valor, 60)
        self.assertEqual(resumo["desvio"], Decimal(-13))
        self.assertEqual(resumo["saude"][0], "Atrasado")

    def test_sem_linha_de_base_saude_nao_avaliada(self):
        resumo = avanco.resumo(EXEMPLO, None, date(2026, 12, 9))
        self.assertEqual(resumo["saude"][0], "Não avaliado")
        self.assertIsNone(resumo["desvio"])


class CurvaSTestes(SimpleTestCase):
    def test_serie_prevista_acumula_ate_100(self):
        itens = [
            {"id": "a", "nome": "A", "inicio": "2026-12-07", "fim": "2026-12-11", "peso": 1},
            {"id": "b", "nome": "B", "inicio": "2026-12-14", "fim": "2026-12-18", "peso": 1},
        ]
        datas = avanco.datas_da_serie(date(2026, 12, 7), date(2026, 12, 18))
        self.assertEqual(datas, [date(2026, 12, 7), date(2026, 12, 14), date(2026, 12, 18)])
        base, serie = avanco.serie_prevista(itens, datas)
        valores = [v for _, v in serie]
        self.assertEqual(base, "peso")
        self.assertEqual(valores, [Decimal(10), Decimal(60), Decimal(100)])
        self.assertEqual(valores, sorted(valores))

    def test_sem_peso_nem_duracao_serie_nd(self):
        itens = [{"id": "a", "nome": "A", "inicio": "2026-12-07", "fim": "2026-12-07"}]
        # a duração em dias úteis vem das datas, então ainda é calculável
        base, serie = avanco.serie_prevista(itens, [date(2026, 12, 7)])
        self.assertEqual(base, "dias")
        self.assertEqual(serie[0][1], Decimal(100))
