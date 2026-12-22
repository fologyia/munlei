from datetime import date

from django.test import SimpleTestCase, TestCase, override_settings
from django.urls import reverse

from . import cpm
from .cronogramas import SEG_A_SEX
from .documentos import quadro_vazio
from .models import Equipe, Membro, Pessoa, Quadro
from .tests import HASHERS, SENHA


def t(chave, inicio, fim, status="nao", **extra):
    return {"id": chave, "grupo": "g1", "nome": chave.upper(), "pessoa": "", "status": status,
            "inicio": inicio, "fim": fim, "prazo": "", **extra}


def vinculo(pred, tipo="TI", lag=0):
    return {"predecessoras": [pred], **({"tipos_vinculo": {pred: {"tipo": tipo, "defasagem": lag}}} if (tipo, lag) != ("TI", 0) else {})}


# 2026-12-07 é segunda-feira
class CalculoCpmTestes(SimpleTestCase):
    def test_indices_ignoram_fim_de_semana(self):
        sexta, segunda = date(2026, 12, 11), date(2026, 12, 14)
        self.assertEqual(SEG_A_SEX.indice(segunda) - SEG_A_SEX.indice(sexta), 1)
        self.assertEqual(SEG_A_SEX.data_do_indice(SEG_A_SEX.indice(sexta) + 1), segunda)

    def test_rede_simples_com_ramo_curto_tem_folga(self):
        tarefas = [
            t("a", "2026-12-07", "2026-12-08"),                              # 2 dias
            t("b", "2026-12-09", "2026-12-11", **vinculo("a")),              # 3 dias (ramo longo)
            t("c", "2026-12-09", "2026-12-09", **vinculo("a")),              # 1 dia (ramo curto)
            t("d", "2026-12-14", "2026-12-14", predecessoras=["b", "c"]),    # fim
        ]
        r = cpm.calcular(tarefas)
        self.assertEqual(r.fim_do_projeto, date(2026, 12, 14))
        self.assertEqual({k: n.folga for k, n in r.nos.items()}, {"a": 0, "b": 0, "c": 2, "d": 0})
        self.assertEqual([[r.nos[i].id for i in c] for c in r.caminhos], [["a", "b", "d"]])

    def test_ramos_paralelos_criticos_ficam_no_mesmo_caminho(self):
        tarefas = [
            t("a", "2026-12-07", "2026-12-08"),
            t("b", "2026-12-09", "2026-12-10", **vinculo("a")),
            t("c", "2026-12-09", "2026-12-10", **vinculo("a")),
            t("d", "2026-12-11", "2026-12-11", predecessoras=["b", "c"]),
        ]
        r = cpm.calcular(tarefas)
        self.assertEqual(len(r.caminhos), 1)  # a, b, c, d ligados: um conjunto crítico com ramos paralelos
        self.assertTrue(all(n.critica for n in r.nos.values()))

    def test_tarefas_independentes_formam_caminhos_separados(self):
        tarefas = [t("a", "2026-12-07", "2026-12-11"), t("b", "2026-12-07", "2026-12-11")]
        self.assertEqual(len(cpm.calcular(tarefas).caminhos), 2)

    def test_ii_com_defasagem(self):
        tarefas = [t("a", "2026-12-07", "2026-12-11"), t("b", "2026-12-07", "2026-12-08", **vinculo("a", "II", 3))]
        r = cpm.calcular(tarefas)
        self.assertEqual(SEG_A_SEX.data_do_indice(r.nos["b"].es), date(2026, 12, 10))
        self.assertTrue(r.nos["b"].violada)
        self.assertEqual(r.nos["b"].folga, 0)  # termina em 11/12, junto com o fim do quadro

    def test_tt_e_it(self):
        tarefas = [t("a", "2026-12-07", "2026-12-09"), t("b", "2026-12-07", "2026-12-08", **vinculo("a", "TT", 0))]
        r = cpm.calcular(tarefas)
        self.assertEqual(SEG_A_SEX.data_do_indice(r.nos["b"].ef), date(2026, 12, 9))
        tarefas = [t("a", "2026-12-14", "2026-12-15"), t("b", "2026-12-07", "2026-12-08", **vinculo("a", "IT", 0))]
        r = cpm.calcular(tarefas)
        self.assertTrue(r.nos["b"].violada)  # termina 08/12, antes do início de A
        self.assertEqual((SEG_A_SEX.data_do_indice(r.nos["b"].es), SEG_A_SEX.data_do_indice(r.nos["b"].ef)),
                         (date(2026, 12, 11), date(2026, 12, 14)))

    def test_ciclo_nunca_e_resolvido_em_silencio(self):
        tarefas = [t("a", "2026-12-07", "2026-12-08", predecessoras=["b"]), t("b", "2026-12-09", "2026-12-10", predecessoras=["a"])]
        r = cpm.calcular(tarefas)
        self.assertTrue(r.erro)
        self.assertEqual(r.nos, {})

    def test_sem_cronograma_e_pai_ficam_fora_com_aviso(self):
        tarefas = [t("p", "2026-12-07", "2026-12-11"), t("f", "2026-12-07", "2026-12-08", pai="p"),
                   t("s", "", "", predecessoras=["f"])]
        r = cpm.calcular(tarefas)
        self.assertEqual(set(r.nos), {"f"})
        self.assertTrue(any("não tem cronograma" in a for a in r.avisos))

    def test_lag_negativo_ti(self):
        tarefas = [t("a", "2026-12-07", "2026-12-09"), t("b", "2026-12-09", "2026-12-10", **vinculo("a", "TI", -1))]
        r = cpm.calcular(tarefas)
        self.assertFalse(r.nos["b"].violada)
        self.assertEqual(SEG_A_SEX.data_do_indice(r.nos["b"].es), date(2026, 12, 9))

    def test_concluida_nao_e_critica(self):
        r = cpm.calcular([t("a", "2026-12-07", "2026-12-08", "feito")])
        self.assertEqual(r.nos["a"].folga, 0)
        self.assertFalse(r.nos["a"].critica)


@override_settings(PASSWORD_HASHERS=HASHERS)
class GanttCriticoTestes(TestCase):
    def test_gantt_do_quadro_marca_tarefas_criticas(self):
        dono = Pessoa.objects.create_user("g@example.com", SENHA, first_name="G")
        equipe = Equipe.objects.create(nome="E", dono=dono)
        Membro.objects.create(equipe=equipe, pessoa=dono)
        quadro = Quadro.objects.create(equipe=equipe, documento=quadro_vazio("Q") | {"tarefas": [
            t("a", "2026-12-07", "2026-12-08"), t("b", "2026-12-09", "2026-12-11", **vinculo("a")),
            t("c", "2026-12-09", "2026-12-09", **vinculo("a"))]})
        self.client.force_login(dono)
        resposta = self.client.get(reverse("calendario", args=[equipe.id]), {"visao": "gantt", "quadro": quadro.id, "mes": "2026-12"})
        self.assertContains(resposta, "Caminho crítico")
        self.assertContains(resposta, 'class="orb-gantt__critica"', count=2)  # a e b; c tem folga
