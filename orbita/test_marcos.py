from datetime import date
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.test import Client, SimpleTestCase, TestCase, override_settings
from django.urls import reverse

from . import avanco, cpm
from .capacidade import calcular_capacidade
from .dependencias import ajustar_dependencias, violada
from .documentos import quadro_vazio, validar_documento
from .models import Equipe, Membro, Pessoa, Quadro
from .test_horas import t
from .tests import HASHERS, SENHA, gravar


def doc(*tarefas):
    return quadro_vazio("Q") | {"tarefas": list(tarefas)}


def marco(chave, dia, **extra):
    return t(chave, marco=True, inicio=dia, fim=dia, **extra)


class MarcoTestes(SimpleTestCase):
    def test_t05_marco_nao_consome_dia_entre_tarefas(self):
        # sexta + 2 dias úteis termina segunda; o marco cabe na segunda e a sucessora começa terça
        tarefas = [
            t("a", inicio="2026-12-04", fim="2026-12-07"),
            marco("m", "2026-12-07", predecessoras=["a"]),
            t("b", inicio="2026-12-08", fim="2026-12-08", predecessoras=["m"]),
        ]
        self.assertFalse(violada(tarefas[0], tarefas[1]) or violada(tarefas[1], tarefas[2]))
        r = cpm.calcular(tarefas)
        self.assertEqual((r.fim_do_projeto, r.nos["m"].duracao), (date(2026, 12, 8), 0))
        self.assertTrue(all(n.critica and not n.violada for n in r.nos.values()))
        self.assertEqual(r.caminhos, [["a", "m", "b"]])

    def test_ajuste_move_o_marco_e_concorda_com_o_caminho_critico(self):
        for tipo in ("TI", "II", "TT", "IT"):
            for lag in (-1, 0, 2):
                vinculo = {"tipo": tipo, "defasagem": lag}
                tarefas = [
                    t("a", inicio="2026-12-10", fim="2026-12-14"),
                    marco("m", "2026-11-02", predecessoras=["a"], tipos_vinculo={"a": vinculo}),
                    t("b", inicio="2026-11-03", fim="2026-11-04", predecessoras=["m"], tipos_vinculo={"m": vinculo}),
                ]
                ajustar_dependencias(tarefas)
                self.assertEqual(tarefas[1]["inicio"], tarefas[1]["fim"])
                r = cpm.calcular(tarefas)
                self.assertFalse(any(n.violada for n in r.nos.values()), (tipo, lag))
                # um dia útil antes já violaria: o ajuste é o mínimo
                antes = [tarefas[0], tarefas[1] | dict.fromkeys(("inicio", "fim"), avanco.SEG_A_SEX.somar(date.fromisoformat(tarefas[1]["fim"]), -1).isoformat())]
                self.assertTrue(cpm.calcular(antes).nos["m"].violada, (tipo, lag))
                self.assertTrue(violada(antes[0], antes[1], tipo, lag), (tipo, lag))

    def test_t07_marco_sem_peso_nao_altera_o_denominador(self):
        tarefas = [t("a", dias=2, status="feito"), t("b", dias=2), marco("m", "2026-12-07", status="andamento")]
        for base in (None, "dias", "simples"):
            self.assertEqual(avanco.rollup(tarefas, {x["id"]: avanco.avanco_da_tarefa(x) for x in tarefas}, base).valor, Decimal(50), base)
        pesadas = [t("a", peso=3, status="feito"), marco("m", "2026-12-07", peso=1)]
        r = avanco.resumo(pesadas, None, date(2026, 12, 1))["real"]
        self.assertEqual((r.base, r.valor), ("peso", Decimal(75)))
        self.assertIsNone(avanco.resumo([marco("m", "2026-12-07")], None, date(2026, 12, 1))["real"].valor)

    def test_previsto_do_marco_e_degrau(self):
        base = avanco.instantaneo([marco("m", "2026-12-07", peso=1)])
        self.assertTrue(base[0]["marco"])
        serie = avanco.serie_prevista(base, [date(2026, 12, d) for d in (4, 6, 7, 8)])[1]
        self.assertEqual([v for _, v in serie], [0, 0, 100, 100])

    def test_validacao_normaliza_marco(self):
        valido = validar_documento(doc(t("m", marco=True, inicio="2026-12-01", fim="2026-12-07", dias=5, hh=8)), set())["tarefas"][0]
        self.assertEqual((valido["inicio"], valido["fim"]), ("2026-12-07", "2026-12-07"))
        self.assertNotIn("dias", valido)
        self.assertNotIn("hh", valido)
        with self.assertRaises(ValidationError):
            validar_documento(doc(t("m", marco="sim")), set())
        pai = validar_documento(doc(marco("p", "2026-12-07"), t("f", pai="p")), set())["tarefas"][0]
        self.assertNotIn("marco", pai)
        # cliente antigo, que não envia o campo, não desfaz o marco
        anterior = doc(marco("m", "2026-12-07"))
        self.assertTrue(validar_documento(doc(t("m", inicio="2026-12-07", fim="2026-12-07")), set(), preservar_vinculos_de=anterior)["tarefas"][0]["marco"])


class DatasDoPacoteTestes(SimpleTestCase):
    def test_consolida_folhas_em_varios_niveis(self):
        tarefas = [
            t("p", inicio="2026-01-01", fim="2026-01-02", prazo="2026-01-02"), t("q", pai="p", prazo="2026-12-31"),
            t("a", pai="q", inicio="2026-12-03", fim="2026-12-04"), t("b", pai="q", inicio="2026-12-01", fim="2026-12-02"),
            marco("m", "2026-12-10", pai="p"), t("sem", pai="p"),
        ]
        p, q = avanco.consolidar_datas(tarefas)[:2]
        self.assertEqual((p["inicio"], p["fim"], p["prazo"]), ("2026-12-01", "2026-12-10", "2026-12-10"))
        self.assertEqual((q["inicio"], q["fim"], q["prazo"]), ("2026-12-01", "2026-12-04", "2026-12-31"))
        self.assertEqual(tarefas[0]["inicio"], "2026-01-01")  # não altera a lista recebida

    def test_sem_datas_nos_subitens_mantem_as_do_pacote(self):
        tarefas = [t("p", inicio="2026-12-01", fim="2026-12-02"), t("a", pai="p")]
        self.assertEqual(avanco.consolidar_datas(tarefas), tarefas)

    def test_ajuste_nao_move_o_pacote_direto(self):
        tarefas = [t("x", inicio="2026-12-07", fim="2026-12-08"), t("p", inicio="2026-12-01", fim="2026-12-02", predecessoras=["x"]),
                   t("a", pai="p", inicio="2026-12-01", fim="2026-12-02")]
        self.assertIn("subitens", ajustar_dependencias(tarefas)[0][1])
        self.assertEqual(tarefas[1]["inicio"], "2026-12-01")


@override_settings(PASSWORD_HASHERS=HASHERS)
class MarcosNoQuadroTestes(TestCase):
    def setUp(self):
        self.dono = Pessoa.objects.create_user("dono@example.com", SENHA, first_name="Dono")
        self.rui = Pessoa.objects.create_user("rui@example.com", SENHA, first_name="Rui")
        self.equipe = Equipe.objects.create(dono=self.dono, nome="Engenharia")
        for pessoa in (self.dono, self.rui):
            Membro.objects.create(equipe=self.equipe, pessoa=pessoa)
        self.quadro = Quadro.objects.create(equipe=self.equipe, documento=doc(
            t("p"), t("a", pai="p", inicio="2026-12-01", fim="2026-12-02"), t("s", inicio="2026-12-07", fim="2026-12-07", hh=8)))
        self.client.force_login(self.dono)
        self.membro = Client()
        self.membro.force_login(self.rui)

    def operar(self, cliente, *campos):
        import uuid
        resposta = cliente.post(reverse("api_operacoes", args=[self.quadro.id]), {
            "operacao": str(uuid.uuid4()),
            "operacoes": [{"tipo": "campo", "tarefa": k, "campo": c, "antes": a, "valor": v} for k, c, a, v in campos],
        }, content_type="application/json")
        self.quadro.refresh_from_db()
        return resposta, {x["id"]: x for x in self.quadro.documento["tarefas"]}

    def test_membro_muda_data_do_subitem_e_o_pacote_acompanha(self):
        resposta, tarefas = self.operar(self.membro, ("a", "fim", "2026-12-02", "2026-12-09"))
        self.assertEqual(resposta.status_code, 200, resposta.content)
        self.assertEqual((tarefas["p"]["inicio"], tarefas["p"]["fim"]), ("2026-12-01", "2026-12-09"))

    def test_so_planejamento_cria_marco_e_ele_nao_ocupa_ninguem(self):
        self.assertEqual(self.operar(self.membro, ("s", "marco", "", True))[0].status_code, 403)
        resposta, tarefas = self.operar(self.client, ("s", "marco", "", True), ("s", "pessoas", [], [str(self.rui.id)]))
        self.assertEqual(resposta.status_code, 200, resposta.content)
        self.assertTrue(tarefas["s"]["marco"])
        self.assertNotIn("hh", tarefas["s"])
        pessoas = calcular_capacidade(self.equipe, date(2026, 12, 7))["pessoas"]
        self.assertEqual({p["planejadas"] for p in pessoas}, {0})
        self.assertEqual(self.client.get(reverse("api_planejamento", args=[self.quadro.id])).json()["cpm"]["tarefas"]["s"]["cedo"],
                         ["2026-12-07", "2026-12-07"])
        self.assertNotIn("marco", self.operar(self.client, ("s", "marco", True, ""))[1]["s"])

    def test_gravar_documento_inteiro_com_nulo_remove_o_marco(self):
        self.operar(self.client, ("s", "marco", "", True))
        novo = self.quadro.documento | {"tarefas": [x | {"marco": None} for x in self.quadro.documento["tarefas"]]}
        self.assertEqual(gravar(self.client, self.quadro, novo, revisao=self.quadro.revisao).status_code, 200)
        self.quadro.refresh_from_db()
        self.assertFalse(any("marco" in x for x in self.quadro.documento["tarefas"]))
