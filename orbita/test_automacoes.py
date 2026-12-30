"""Automações do quadro: o motor (orbita.regras), a gravação, os horários e a API."""
import json
from copy import deepcopy
from datetime import date, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

from django.core.exceptions import ValidationError
from django.test import Client, SimpleTestCase, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from .automacoes import MAX_POR_QUADRO, rodar_agendadas
from .cronogramas import SEG_A_SEX
from .documentos import validar_documento
from .models import AcessoQuadro, Automacao, Equipe, EventoAuditoria, ExecucaoAutomacao, Membro, Notificacao, Pessoa, Quadro
from .regras import Motor, campos, chegou_a_data, e_dia_da_agenda, frase, valendo, validar
from .test_novidades import coluna, layout, t
from .tests import HASHERS, SENHA, operar

HOJE = date(2027, 1, 13)  # quarta-feira
PESSOAS = {"p1": "Lia", "p2": "Rui"}
COLUNAS = [
    coluna("status", "status", nome="Situação", opcoes=["Pronto", "Fazendo", "Parado", "A fazer", "Verificar", "Aprovar", "Corrigir", "Cancelado", "Entregue"],
           extras=["e_entregue"], concluidos=["feito", "e_entregue"]),
    coluna("prio", "prioridade", nome="Prioridade"), coluna("tipo", "lista", nome="Tipo", opcoes=["Civil", "Elétrica"]),
    coluna("ok", "check", nome="Conferido"), coluna("obs", "texto", nome="Observação"), coluna("valor", "numero", nome="Valor"),
    coluna("visita", "prazo", nome="Visita"), coluna("conta", "formula", nome="Conta", formula="1"), coluna("etiq", "tags", nome="Etiquetas"),
]
GRUPOS = [{"id": "g1", "nome": "Projeto", "cor": "azul"}, {"id": "g2", "nome": "Concluídas", "cor": "verde"}]


def documento(*tarefas, colunas=COLUNAS, **aba):
    return {"titulo": "Obra", "grupos": deepcopy(GRUPOS), "tarefas": list(tarefas), "layout": layout(*deepcopy(colunas), **aba)}


def regra(quando, *entao, se=(), nome="Regra"):
    dados = {"quando": quando, "se": list(se), "entao": list(entao)}
    return SimpleNamespace(id=uuid4(), nome=nome, dados=validar(dados, campos(documento(), PESSOAS), PESSOAS))


def quando(tipo, **extra):
    return {"tipo": tipo} | extra


def faz(tipo, **extra):
    return {"tipo": tipo} | extra


FEITO, AVISA = quando("muda", campo="status", valor="feito"), faz("avisar", quem=["responsaveis"])


class MotorTestes(SimpleTestCase):
    def rodar(self, antes, depois, *regras, doc=documento):
        motor = Motor(doc(*antes), doc(*depois), pessoas=PESSOAS, hoje=HOJE, calendario=lambda: SEG_A_SEX)
        motor.rodar(regras)
        # o que as automações gravam precisa passar pela mesma conferência das edições
        final = doc(*motor.tarefas)
        self.assertEqual(validar_documento(final, set(PESSOAS), preservar_vinculos_de=final)["tarefas"], motor.tarefas)
        return motor

    def uma(self, mudanca, *entao, se=(), q=FEITO, **antes):
        """A tarefa "a" depois de receber `mudanca` com uma regra só."""
        motor = self.rodar([t("a", **antes)], [t("a", **antes | mudanca)], regra(q, *entao, se=se))
        return motor.tarefas[0], motor

    # ------------------------------------------------------------ ações
    def test_cada_acao(self):
        a, m = self.uma({"status": "feito"}, faz("campo", campo="prio", valor="Alta"), faz("campo", campo="obs", valor="ok"), faz("campo", campo="ok", valor="sim"),
                        faz("campo", campo="valor", valor="1,5"), faz("mover", grupo="g2"))
        self.assertEqual((a["campos"], a["grupo"]), ({"prio": "Alta", "obs": "ok", "ok": "sim", "valor": "1,5"}, "g2"))
        self.assertEqual(m.tocadas, {"a": ["Regra"]})
        a, _ = self.uma({"status": "feito"}, faz("campo", campo="obs", valor=""), faz("pessoa", modo="somar", pessoa="p2"), faz("data", campo="visita", dias=0),
                        faz("data", campo="prazo", dias=3, uteis=True), pessoa="p1", campos={"obs": "x"})
        self.assertEqual((a["pessoa"], a["pessoas"], a["prazo"], a["campos"]), ("p1", ["p1", "p2"], "2027-01-18", {"visita": "2027-01-13"}))
        a, _ = self.uma({"status": "feito"}, faz("pessoa", pessoa="p2"), faz("data", campo="prazo", dias=3), pessoa="p1", pessoas=["p1", "p2"])
        self.assertEqual((a["pessoa"], "pessoas" in a, a["prazo"]), ("p2", False, "2027-01-16"))
        a, _ = self.uma({"status": "feito"}, faz("pessoa", modo="tirar"), pessoa="p1")
        self.assertEqual(a["pessoa"], "")

    def test_status_proprio_do_quadro_e_reabertura(self):
        a, _ = self.uma({"campos": {"ok": "sim"}}, faz("campo", campo="status", valor="e_entregue"), q=quando("muda", campo="ok", valor="sim"))
        self.assertEqual((a["status"], a["campos"]["status"]), ("feito", "e_entregue"))
        a, _ = self.uma({"campos": {}}, faz("campo", campo="status", valor="andamento"), q=quando("muda", campo="ok", valor=""),
                        status="feito", conclusao="2027-01-01", campos={"ok": "sim", "status": "e_entregue"})
        self.assertEqual((a["status"], "campos" in a, "conclusao" in a), ("andamento", False, False))

    def test_mover_leva_os_subitens_e_subitem_nao_sai_sozinho(self):
        sub = t("b", pai="a")
        m = self.rodar([t("a"), sub, t("c")], [t("a", status="feito"), sub | {"status": "feito"}, t("c")], regra(FEITO, faz("mover", grupo="g2")))
        self.assertEqual([(x["id"], x["grupo"]) for x in m.tarefas], [("c", "g1"), ("a", "g2"), ("b", "g2")])
        m = self.rodar([t("a"), sub], [t("a"), sub | {"status": "feito"}], regra(FEITO, faz("mover", grupo="g2")))
        self.assertEqual((m.execucoes, m.tarefas[1]["grupo"]), ([], "g1"))

    def test_criar_subitem_e_tarefa_com_o_nome_da_origem(self):
        m = self.rodar([t("a", marco=True, inicio="2027-01-10", fim="2027-01-10"), t("z")], [t("a", status="feito", marco=True, inicio="2027-01-10", fim="2027-01-10"), t("z")],
                       regra(FEITO, faz("subitem", nome="Revisar {tarefa}", pessoa="p2"), faz("criar", nome="Entregar {tarefa} {nada}", grupo="g2")))
        self.assertEqual([(x["nome"], x.get("pai"), x["grupo"], x["pessoa"]) for x in m.tarefas],
                         [("Tarefa a", None, "g1", ""), ("Revisar Tarefa a", "a", "g1", "p2"), ("Tarefa z", None, "g1", ""), ("Entregar Tarefa a {nada}", None, "g2", "")])
        self.assertNotIn("marco", m.tarefas[0])
        # voltar ao status não repete o subitem que ainda está aberto
        antes = [m.tarefas[0] | {"status": "nao"}, m.tarefas[1]]
        self.assertEqual(self.rodar(antes, [m.tarefas[0], m.tarefas[1]], regra(FEITO, faz("subitem", nome="Revisar {tarefa}"))).execucoes, [])

    def test_aviso_usa_os_responsaveis_e_preenche_o_texto(self):
        _, m = self.uma({"status": "feito"}, faz("pessoa", modo="somar", pessoa="p2"), faz("avisar", quem=["responsaveis", "p1"], texto="{tarefa} está {status} ({responsavel}, {prazo})"),
                        pessoa="p1", nome="Vala {status}")
        self.assertEqual(m.avisos, [{"quem": ["responsaveis", "p1"], "responsaveis": ["p1", "p2"], "tarefa": "a", "texto": "Vala {status} está Pronto (Lia, Rui, sem prazo)"}])

    # ------------------------------------------------------------ gatilhos
    def test_gatilhos_de_mudanca(self):
        def rodou(q, antes, depois):
            return bool(self.rodar(antes, depois, regra(q, AVISA)).execucoes)
        a = t("a")
        self.assertTrue(rodou(FEITO, [a], [a | {"status": "feito"}]))
        self.assertFalse(rodou(FEITO, [a], [a | {"status": "parado"}]))
        self.assertFalse(rodou(FEITO, [a | {"status": "feito"}], [a | {"status": "feito", "nome": "Outro"}]))
        self.assertFalse(rodou(FEITO, [], [a | {"status": "feito"}]))  # nasceu assim: não mudou
        self.assertTrue(rodou(quando("muda", campo="status"), [a], [a | {"status": "parado"}]))
        self.assertTrue(rodou(quando("muda", campo="valor"), [a], [a | {"campos": {"valor": "2"}}]))
        self.assertTrue(rodou(quando("muda", campo="grupo", valor="g2"), [a], [a | {"grupo": "g2"}]))
        de_para = quando("muda", campo="status", de="parado", valor="feito")
        self.assertTrue(rodou(de_para, [a | {"status": "parado"}], [a | {"status": "feito"}]))
        self.assertFalse(rodou(de_para, [a], [a | {"status": "feito"}]))
        self.assertFalse(rodou(de_para, [a | {"status": "parado"}], [a | {"status": "andamento"}]))
        self.assertTrue(rodou(quando("muda", campo="status", de="parado"), [a | {"status": "parado"}], [a | {"status": "andamento"}]))
        self.assertTrue(rodou(quando("muda", campo="ok", de=""), [a], [a | {"campos": {"ok": "sim"}}]))
        self.assertTrue(rodou(quando("criada"), [], [a]))
        self.assertFalse(rodou(quando("criada", nivel="subitem"), [], [a]))
        self.assertTrue(rodou(quando("criada", nivel="subitem"), [a], [a, t("b", pai="a")]))
        self.assertFalse(rodou(quando("criada", nivel="principal"), [a], [a, t("b", pai="a")]))
        self.assertTrue(rodou(quando("atribuida"), [a], [a | {"pessoa": "p1"}]))
        self.assertTrue(rodou(quando("atribuida", pessoa="p2"), [a | {"pessoa": "p1"}], [a | {"pessoa": "p1", "pessoas": ["p1", "p2"]}]))
        self.assertFalse(rodou(quando("atribuida", pessoa="p2"), [a], [a | {"pessoa": "p1"}]))
        self.assertFalse(rodou(quando("atribuida"), [a | {"pessoa": "p1"}], [a]))

    def test_subitens_concluidos_fecham_a_principal(self):
        r = regra(quando("subitens"), faz("campo", campo="status", valor="feito"))
        a, b, c = t("a"), t("b", pai="a", status="feito"), t("c", pai="a")
        self.assertEqual(self.rodar([a, b, c], [a, b, c | {"status": "feito"}], r).tarefas[0]["status"], "feito")
        self.assertEqual(self.rodar([a, b, c], [a, b, c | {"status": "cancelado"}], r).tarefas[0]["status"], "feito")
        self.assertEqual(self.rodar([a, b, c], [a, b, c | {"status": "andamento"}], r).tarefas[0]["status"], "nao")
        self.assertEqual(self.rodar([a, c], [a, c | {"status": "cancelado"}], r).tarefas[0]["status"], "nao")

    def test_condicoes(self):
        def vale(campo, op, valor=None, **tarefa):
            c = {"campo": campo, "op": op} | ({} if valor is None else {"valor": valor})
            return bool(self.uma({"status": "feito"}, AVISA, se=[c], **tarefa)[1].execucoes)
        for espera, dados in (
            (True, ("grupo", "igual", "g1")), (False, ("grupo", "diferente", "g1")), (True, ("status", "igual", "feito")),
            (True, ("nome", "contem", "TAREFA")), (False, ("nome", "exclui", "tarefa")), (True, ("obs", "vazio")), (False, ("obs", "preenchido")),
            (True, ("ok", "igual", "")), (False, ("ok", "igual", "sim")), (True, ("obs", "diferente", "x")), (False, ("valor", "maior", "1")),
        ):
            self.assertEqual(vale(*dados), espera, dados)
        for espera, dados, campos_ in (
            (True, ("valor", "maior", "9"), {"valor": "10,5"}), (False, ("valor", "menor", "9"), {"valor": "10"}), (True, ("valor", "igual", "10"), {"valor": "10.0"}),
            (True, ("obs", "contem", "eletrica"), {"obs": "Parte Elétrica"}), (True, ("etiq", "contem", "nr"), {"etiq": "civil, NR-10"}), (True, ("visita", "hoje"), {"visita": "2027-01-13"}),
        ):
            self.assertEqual(vale(*dados, campos=campos_), espera, dados)
        self.assertTrue(vale("pessoa", "igual", "p2", pessoa="p1", pessoas=["p1", "p2"]))
        self.assertFalse(vale("pessoa", "diferente", "p2", pessoa="p1", pessoas=["p1", "p2"]))
        self.assertTrue(vale("prazo", "menor", "2027-02-01", prazo="2027-01-31"))
        self.assertTrue(vale("prazo", "semana", prazo="2027-01-20"))

    # ------------------------------------------------------------ encadeamento e falhas
    def test_uma_automacao_dispara_a_outra_sem_ciclo(self):
        ida = regra(quando("muda", campo="status", valor="feito"), faz("campo", campo="status", valor="parado"), nome="Ida")
        volta = regra(quando("muda", campo="status", valor="parado"), faz("campo", campo="status", valor="feito"), nome="Volta")
        m = self.rodar([t("a")], [t("a", status="feito")], ida, volta)
        self.assertEqual((len(m.execucoes), m.tarefas[0]["status"], m.tocadas), (2, "feito", {"a": ["Ida", "Volta"]}))

    def test_tarefa_criada_por_automacao_nao_cria_outras(self):
        r = regra(quando("criada"), *[faz("criar", nome=f"N{i}", grupo="g1") for i in range(5)])
        self.assertEqual(len(self.rodar([], [t("a")], r).tarefas), 6)
        m = self.rodar([], [t(f"a{i}") for i in range(70)], r)  # colar uma planilha com a regra ligada
        self.assertEqual(len(m.tarefas), 70 + 300)
        self.assertEqual(sum(bool(e["erro"]) for e in m.execucoes), 10)

    def test_acao_que_nao_cabe_nao_barra_a_edicao(self):
        def com_limite(*tarefas):
            doc = documento(*tarefas)
            doc["layout"]["abas"].append({"id": "k", "tipo": "kanban", "nome": "Fluxo", "limites": {"status": {"parado": 1}}})
            return doc
        r = regra(quando("muda", campo="ok", valor="sim"), faz("campo", campo="obs", valor="x"), faz("campo", campo="status", valor="parado"), AVISA)
        m = self.rodar([t("a"), t("b", status="parado")], [t("a", campos={"ok": "sim"}), t("b", status="parado")], r, doc=com_limite)
        self.assertEqual((m.tarefas[0]["status"], m.tarefas[0]["campos"], m.avisos), ("nao", {"ok": "sim"}, []))
        self.assertIn("Limite de 1", m.execucoes[0]["erro"])
        # um limite que já estava estourado não trava as regras que não mexem nele
        cheias = [t("a"), t("b", status="parado"), t("c", status="parado")]
        m = self.rodar(cheias, [t("a", campos={"ok": "sim"}), *cheias[1:]], regra(quando("muda", campo="ok", valor="sim"), faz("campo", campo="obs", valor="x")), doc=com_limite)
        self.assertEqual(m.tarefas[0]["campos"], {"ok": "sim", "obs": "x"})
        # quatro níveis abaixo da principal ainda cabem mais um; depois do sexto, não
        fila = [t("n0"), *[t(f"n{i}", pai=f"n{i - 1}") for i in range(1, 6)]]
        m = self.rodar(fila, [*fila[:5], fila[5] | {"status": "feito"}], regra(FEITO, faz("subitem", nome="Mais um")))
        self.assertIn("níveis", m.execucoes[0]["erro"])

    def test_nada_a_fazer_nao_vira_historico(self):
        _, m = self.uma({"status": "feito"}, faz("campo", campo="obs", valor="x"), campos={"obs": "x"})
        self.assertEqual((m.execucoes, m.tocadas), ([], {}))

    # ------------------------------------------------------------ data e horário
    def test_quando_a_data_chega(self):
        def valeu(dias, prazo, desde=date(2027, 1, 1), **extra):
            return bool(chegou_a_data({"campo": "prazo", "dias": dias}, t("a", prazo=prazo, **extra), HOJE, desde))
        self.assertEqual([valeu(-3, p) for p in ("2027-01-17", "2027-01-16", "2027-01-13", "2027-01-12")], [False, True, True, False])
        self.assertEqual([valeu(0, p) for p in ("2027-01-14", "2027-01-13", "2027-01-11", "2027-01-10")], [False, True, True, False])
        self.assertEqual([valeu(2, p) for p in ("2027-01-12", "2027-01-11")], [False, True])
        self.assertFalse(valeu(0, "2027-01-12", desde=HOJE))  # ligada depois: não volta no tempo
        self.assertFalse(valeu(0, "2027-01-13", status="feito"))
        self.assertFalse(valeu(0, ""))

    def test_dias_da_agenda(self):
        util = SEG_A_SEX.util
        self.assertTrue(e_dia_da_agenda({"cada": "dia"}, HOJE, util))
        self.assertTrue(e_dia_da_agenda({"cada": "util"}, HOJE, util))
        self.assertFalse(e_dia_da_agenda({"cada": "util"}, date(2027, 1, 16), util))
        self.assertTrue(e_dia_da_agenda({"cada": "semana", "dia": 2}, HOJE, util))
        self.assertTrue(e_dia_da_agenda({"cada": "mes", "dia": 31}, date(2027, 2, 28), util))
        self.assertFalse(e_dia_da_agenda({"cada": "mes", "dia": 31}, date(2027, 1, 30), util))

    # ------------------------------------------------------------ conferência e palavras
    def test_recusa_o_que_nao_existe_no_quadro(self):
        existentes = campos(documento(), PESSOAS)
        self.assertNotIn("conta", existentes)  # fórmula não muda por escolha de ninguém
        boa = {"quando": FEITO, "se": [], "entao": [faz("mover", grupo="g2")]}
        self.assertEqual(validar(boa | {"lixo": 1}, existentes, PESSOAS), boa)
        ruins = [
            {}, {"quando": quando("nunca")}, {"quando": quando("muda", campo="saiu")}, {"quando": quando("muda", campo="status", valor="x")},
            {"quando": quando("muda", campo="status", de="x")}, {"quando": quando("muda", campo="status", de="parado", valor="parado")},
            {"quando": quando("atribuida", pessoa="p9")}, {"quando": quando("prazo", campo="obs", dias=1)}, {"quando": quando("prazo", campo="prazo", dias=61)},
            {"quando": quando("prazo", campo="prazo", dias=True)}, {"quando": quando("agenda", cada="semana", dia=7)},
            {"se": [{"campo": "status", "op": "maior", "valor": "feito"}]}, {"se": [{"campo": "valor", "op": "maior", "valor": "abc"}]}, {"se": ["x"]}, {"se": [{"campo": "obs", "op": "vazio"}] * 6},
            {"entao": []}, {"entao": [AVISA] * 6}, {"entao": [faz("apagar")]}, {"entao": [faz("mover", grupo="g9")]}, {"entao": [faz("campo", campo="status", valor="")]},
            {"entao": [faz("campo", campo="prazo", valor="2027-01-01")]}, {"entao": [faz("campo", campo="nome", valor="x")]}, {"entao": [faz("campo", campo="etiq", valor="x")]},
            {"entao": [faz("pessoa", pessoa="p9")]}, {"entao": [faz("pessoa")]}, {"entao": [faz("data", campo="prazo", dias=-1)]}, {"entao": [faz("subitem", nome="")]},
            {"entao": [faz("avisar", quem=[])]}, {"entao": [faz("avisar", quem=["p9"])]}, {"entao": [faz("avisar", quem=[["p1"]])]},
            {"quando": quando("agenda", cada="dia")}, {"quando": quando("agenda", cada="dia"), "entao": [faz("avisar", quem=["p1"])]},
            {"quando": quando("agenda", cada="dia"), "entao": [faz("avisar", quem=["responsaveis"], texto="x")]},
            {"quando": quando("agenda", cada="dia"), "se": [{"campo": "obs", "op": "vazio"}], "entao": [faz("avisar", quem=["p1"], texto="x")]},
        ]
        for ruim in ruins:
            with self.assertRaises(ValidationError, msg=ruim):
                validar(boa | ruim if ruim else [], existentes, PESSOAS)

    def test_frases(self):
        existentes = campos(documento(), PESSOAS)

        def diz(q, *entao, se=()):
            return frase(validar({"quando": q, "se": list(se), "entao": list(entao)}, existentes, PESSOAS), existentes, PESSOAS)
        self.assertEqual(diz(quando("muda", campo="status", valor="e_entregue"), faz("mover", grupo="g2"), AVISA, se=[{"campo": "prio", "op": "igual", "valor": "Alta"}, {"campo": "prazo", "op": "menor", "valor": "2027-02-01"}]),
                         {"quando": "Quando Situação mudar para Entregue", "se": "Prioridade for Alta e Prazo for antes de 01/02/2027", "entao": "mover para o grupo Concluídas; avisar os responsáveis"})
        for q, espera in (
            (quando("muda", campo="grupo", valor="g2"), "Quando a tarefa for para o grupo Concluídas"), (quando("criada", nivel="principal"), "Quando uma tarefa for criada (só tarefas principais)"),
            (quando("muda", campo="status", de="parado", valor="feito"), "Quando Situação mudar de Parado para Pronto"), (quando("muda", campo="status", de="parado"), "Quando Situação mudar de Parado"),
            (quando("muda", campo="grupo", de="g1", valor="g2"), "Quando a tarefa sair do grupo Projeto e for para o grupo Concluídas"), (quando("muda", campo="grupo", de="g1"), "Quando a tarefa sair do grupo Projeto"),
            (quando("atribuida", pessoa="p1"), "Quando Lia receber a tarefa"), (quando("prazo", campo="prazo", dias=-1), "Quando faltar 1 dia para Prazo"),
            (quando("prazo", campo="prazo", dias=0), "Quando chegar o dia de Prazo"), (quando("prazo", campo="prazo", dias=2), "Quando passarem 2 dias de Prazo"),
        ):
            self.assertEqual(diz(q, AVISA)["quando"], espera)
        for q, espera in ((quando("agenda", cada="semana", dia=0), "Toda segunda, às 8h"), (quando("agenda", cada="mes", dia=5, hora=17), "Todo dia 5, às 17h")):
            self.assertEqual(diz(q, faz("criar", nome="Relatório", grupo="g1", pessoa="p2")), {"quando": espera, "se": "", "entao": "criar a tarefa «Relatório» em Projeto para Rui"})
        self.assertEqual(diz(FEITO, faz("data", campo="prazo", dias=5, uteis=True), faz("pessoa", modo="somar", pessoa="p1"), faz("campo", campo="ok", valor=""), faz("campo", campo="obs", valor=""))["entao"],
                         "mudar Prazo para daqui a 5 dias úteis; incluir Lia entre os responsáveis; mudar Conferido para Desmarcado; limpar Observação")


@override_settings(PASSWORD_HASHERS=HASHERS)
class AutomacaoTestes(TestCase):
    def setUp(self):
        self.lia, self.rui, self.ana = (Pessoa.objects.create_user(f"{n}@example.com", SENHA, first_name=n.title()) for n in ("lia", "rui", "ana"))
        self.equipe = Equipe.objects.create(nome="Obra", dono=self.lia)
        for pessoa in (self.lia, self.rui, self.ana):
            Membro.objects.create(equipe=self.equipe, pessoa=pessoa)
        self.quadro = Quadro.objects.create(equipe=self.equipe, documento=documento(t("a", pessoa=str(self.rui.id)), t("b")))
        self.client.force_login(self.lia)
        self.membro = Client()
        self.membro.force_login(self.rui)
        self.url = reverse("api_regras", args=[self.quadro.id])

    def criar(self, q, *entao, se=(), quadro=None, nome="Regra", **extra):
        return Automacao.objects.create(quadro=quadro or self.quadro, nome=nome, quando=q["tipo"], regra={"quando": q, "se": list(se), "entao": list(entao)}, **extra)

    def mandar(self, dados, cliente=None):
        return (cliente or self.client).post(self.url, json.dumps(dados), content_type="application/json")

    def status(self, valor, tarefa="a", antes="nao", cliente=None):
        r = operar(cliente or self.membro, self.quadro, {"tipo": "campo", "tarefa": tarefa, "campo": "status", "antes": antes, "valor": valor})
        self.assertEqual(r.status_code, 200, r.content)
        self.quadro.refresh_from_db()
        return {x["id"]: x for x in r.json()["documento"]["tarefas"]}

    # ------------------------------------------------------------ na gravação
    def test_roda_na_gravacao_com_historico_aviso_e_data_de_conclusao(self):
        ana = str(self.ana.id)
        self.criar(quando("muda", campo="ok", valor="sim"), faz("campo", campo="status", valor="feito"), faz("pessoa", pessoa=ana), faz("avisar", quem=["planejamento", ana], texto="Veja {tarefa}"), nome="Fechar")
        r = operar(self.membro, self.quadro, {"tipo": "campo", "tarefa": "a", "campo": "campos.ok", "antes": "", "valor": "sim"})
        tarefa = r.json()["documento"]["tarefas"][0]
        # quem não planeja pode disparar o que o planejamento combinou
        self.assertEqual((tarefa["status"], tarefa["pessoa"], tarefa["conclusao"]), ("feito", ana, timezone.localdate().isoformat()))
        self.assertEqual({(n.destinatario.pessoa_id, n.tipo, n.mensagem) for n in Notificacao.objects.all()},
                         {(self.lia.id, "automacao", "Veja Tarefa a"), (self.ana.id, "automacao", "Veja Tarefa a"), (self.ana.id, "atribuicao", "Você recebeu a tarefa «Tarefa a».")})
        evento = EventoAuditoria.objects.get(objeto="tarefa")
        self.assertEqual((evento.autor_nome, evento.contexto["automacoes"], evento.mudancas["pessoa"]["depois"]["nome"]), ("Rui", ["Fechar"], "Ana"))
        self.assertEqual(ExecucaoAutomacao.objects.get().tarefa_nome, "Tarefa a")
        lote = self.client.get(reverse("api_atividade", args=[self.equipe.id])).json()["lotes"][0]
        self.assertEqual(lote["eventos"][0]["automacoes"], ["Fechar"])

    def test_nao_roda_ao_desfazer_exclusao_importar_ou_desligada(self):
        self.criar(quando("criada"), faz("campo", campo="obs", valor="nova"))
        self.criar(FEITO, faz("mover", grupo="g2"), ativa=False)
        self.assertEqual(self.status("feito")["a"]["grupo"], "g1")
        antiga = self.quadro.documento["tarefas"][1]
        operar(self.client, self.quadro, {"tipo": "excluir", "tarefa": "b"})
        operar(self.client, self.quadro, {"tipo": "criar", "tarefa": antiga, "depois": "a"})
        operar(self.client, self.quadro, {"tipo": "criar", "tarefa": t("c"), "depois": "a"})
        self.quadro.refresh_from_db()
        self.assertEqual({x["id"]: x.get("campos") for x in self.quadro.documento["tarefas"]}, {"a": None, "b": None, "c": {"obs": "nova"}})

    def test_conclui_por_automacao_e_a_repeticao_cria_a_proxima(self):
        doc = self.quadro.documento
        doc["tarefas"][0] |= {"prazo": "2027-01-10", "recorrencia": {"cada": 1, "unidade": "mes"}}
        self.quadro.save()
        self.criar(quando("muda", campo="ok", valor="sim"), faz("campo", campo="status", valor="feito"))
        r = operar(self.membro, self.quadro, {"tipo": "campo", "tarefa": "a", "campo": "campos.ok", "antes": "", "valor": "sim"})
        self.assertEqual(len(r.json()["documento"]["tarefas"]), 3)

    def test_regra_com_coluna_removida_e_pulada_e_a_tela_diz(self):
        self.criar(FEITO, faz("campo", campo="saiu", valor="x"))
        self.criar(FEITO, faz("mover", grupo="g2"))
        self.assertEqual(self.status("feito")["a"]["grupo"], "g2")
        problemas = [a["problema"] for a in self.client.get(self.url).json()["automacoes"]]
        self.assertEqual(problemas, ["Uma coluna usada nesta automação não existe mais no quadro.", ""])

    def test_quadro_sem_automacao_faz_uma_consulta_a_mais_so(self):
        self.criar(quando("prazo", campo="prazo", dias=0, hora=8), AVISA)
        with self.assertNumQueries(1):
            from .automacoes import rodar
            self.assertIsNone(rodar(self.quadro, self.quadro.documento, self.quadro.documento))

    # ------------------------------------------------------------ serviço
    def em(self, dia, hora=9, minuto=0):
        return timezone.make_aware(datetime(2027, 1, dia, hora, minuto))

    def test_data_roda_uma_vez_por_tarefa_e_prazo(self):
        doc = self.quadro.documento
        doc["tarefas"][0]["prazo"], doc["tarefas"][1]["prazo"] = "2027-01-16", "2027-03-01"
        self.quadro.save()
        self.criar(quando("prazo", campo="prazo", dias=-3, hora=8), faz("campo", campo="prio", valor="Urgente"), faz("avisar", quem=["responsaveis"], texto="{tarefa} vence em {prazo}"), ativada_em=self.em(1))
        self.assertEqual(rodar_agendadas(self.em(13, 7, 59)), 0)
        self.assertEqual(rodar_agendadas(self.em(13)), 1)
        self.assertEqual((rodar_agendadas(self.em(13)), rodar_agendadas(self.em(14))), (0, 0))
        self.quadro.refresh_from_db()
        self.assertEqual((self.quadro.revisao, self.quadro.documento["tarefas"][0]["campos"]), (2, {"prio": "Urgente"}))
        aviso = Notificacao.objects.get()
        self.assertEqual((aviso.destinatario.pessoa_id, aviso.mensagem), (self.rui.id, "Tarefa a vence em 16/01/2027"))
        evento = EventoAuditoria.objects.get()
        self.assertEqual((evento.autor_nome, evento.contexto["automacoes"]), ("Automação", ["Regra"]))
        lote = self.client.get(reverse("api_atividade", args=[self.equipe.id])).json()["lotes"][0]
        self.assertEqual(lote["autor"]["nome"], "Automação")
        self.quadro.documento["tarefas"][0]["prazo"] = "2027-01-17"  # prazo novo, aviso novo
        self.quadro.save()
        self.assertEqual(rodar_agendadas(self.em(14)), 1)

    def test_horario_cria_a_tarefa_e_dispara_as_de_evento(self):
        self.criar(quando("agenda", cada="semana", dia=2, hora=8), faz("criar", nome="Relatório {data}", grupo="g2"), ativada_em=self.em(1))
        self.criar(quando("criada"), faz("pessoa", pessoa=str(self.ana.id)))
        for quando_, total in ((self.em(12), 0), (self.em(13), 1), (self.em(13, 18), 0), (self.em(14), 0), (self.em(20), 1)):
            self.assertEqual(rodar_agendadas(quando_), total, quando_)
        self.quadro.refresh_from_db()
        self.assertEqual([(x["nome"], x["pessoa"]) for x in self.quadro.documento["tarefas"][2:]], [(f"Relatório {d}/01/2027", str(self.ana.id)) for d in (13, 20)])

    def test_horario_ligado_depois_da_hora_espera_o_proximo_dia(self):
        self.criar(quando("agenda", cada="dia", hora=8), faz("avisar", quem=[str(self.rui.id)], texto="Bom dia"), ativada_em=self.em(13, 10))
        self.assertEqual((rodar_agendadas(self.em(13, 11)), rodar_agendadas(self.em(14))), (0, 1))
        self.quadro.refresh_from_db()
        self.assertEqual(self.quadro.revisao, 1)  # só avisou: o quadro não muda

    def test_agendadas_ignoram_quadro_arquivado_e_desligadas(self):
        q = quando("agenda", cada="dia", hora=8)
        self.criar(q, faz("criar", nome="X", grupo="g1"), ativada_em=self.em(1), ativa=False)
        fora = Quadro.objects.create(equipe=self.equipe, documento=documento(), estado="arquivado")
        self.criar(q, faz("criar", nome="X", grupo="g1"), ativada_em=self.em(1), quadro=fora)
        self.assertEqual(rodar_agendadas(self.em(13)), 0)

    def test_historico_antigo_sai(self):
        a = self.criar(FEITO, AVISA)
        a.execucoes.create(em=self.em(13) - timedelta(days=91))
        a.execucoes.create(em=self.em(13) - timedelta(days=89))
        rodar_agendadas(self.em(13))
        self.assertEqual(a.execucoes.count(), 1)

    # ------------------------------------------------------------ aviso só para quem vê
    def test_aviso_nao_sai_de_quadro_privado(self):
        Quadro.objects.update(privado=True)
        AcessoQuadro.objects.create(quadro=self.quadro, pessoa=self.rui, nivel="editar")
        self.criar(FEITO, faz("avisar", quem=[str(self.ana.id), str(self.rui.id)]))
        self.status("feito")
        self.assertEqual([n.destinatario.pessoa_id for n in Notificacao.objects.all()], [self.rui.id])
        pessoas = {p[1]: p[2] for p in self.client.get(self.url).json()["pessoas"]}
        self.assertEqual(pessoas, {"Lia": True, "Rui": True, "Ana": False})

    # ------------------------------------------------------------ API
    def test_criar_mudar_ligar_e_excluir_pela_api(self):
        dados = {"quando": FEITO, "se": [], "entao": [faz("mover", grupo="g2")]}
        criada = self.mandar({"acao": "salvar", "regra": dados}).json()["automacoes"][0]
        self.assertEqual((criada["nome"], criada["frase"]["quando"], criada["ativa"], criada["autor"]), ("Mover para o grupo Concluídas", "Quando Situação mudar para Pronto", True, "Lia"))
        editada = self.mandar({"acao": "salvar", "id": criada["id"], "nome": "Arrumar", "regra": dados | {"quando": quando("criada")}}).json()["automacoes"][0]
        self.assertEqual((editada["id"], editada["nome"], editada["regra"]["quando"]), (criada["id"], "Arrumar", {"tipo": "criada"}))
        self.assertEqual(Automacao.objects.get().quando, "criada")
        self.assertFalse(self.mandar({"acao": "ligar", "id": criada["id"], "ativa": False}).json()["automacoes"][0]["ativa"])
        self.assertEqual(self.mandar({"acao": "excluir", "id": criada["id"]}).json()["automacoes"], [])
        self.assertEqual([e.acao for e in EventoAuditoria.objects.order_by("id")], ["criacao", "alteracao", "alteracao", "exclusao"])

    # ------------------------------------------------------------ executar agora
    def executar(self, automacao, acao="executar"):
        r = self.mandar({"acao": acao, "id": str(automacao.id)})
        self.assertEqual(r.status_code, 200, r.content)
        self.quadro.refresh_from_db()
        return r.json()["execucao"]

    def com_tarefas(self, *tarefas):
        self.quadro.documento["tarefas"] = list(tarefas)
        self.quadro.save()

    def test_executar_agora_age_nas_que_ja_estao_assim(self):
        self.com_tarefas(t("a", status="feito"), t("b"), t("c", status="feito", grupo="g2"))
        a = self.criar(FEITO, faz("mover", grupo="g2"), ativa=False)
        previa = self.executar(a, "conferir")
        self.assertEqual((previa["total"], previa["tarefas"], self.quadro.revisao, a.execucoes.count()), (1, ["Tarefa a"], 1, 0))
        self.assertEqual(self.executar(a)["total"], 1)
        self.assertEqual({x["id"]: x["grupo"] for x in self.quadro.documento["tarefas"]}, {"a": "g2", "b": "g1", "c": "g2"})
        self.assertEqual((self.executar(a)["total"], self.quadro.revisao, a.execucoes.count()), (0, 2, 1))  # nada mais a fazer
        self.assertEqual(self.mandar({"acao": "executar", "id": str(a.id)}, self.membro).status_code, 404)

    def test_executar_agora_dispara_as_outras_mas_nao_ela_mesma(self):
        a = self.criar(quando("criada"), faz("criar", nome="Nova", grupo="g2"))
        self.assertEqual(self.executar(a)["total"], 2)
        self.assertEqual(len(self.quadro.documento["tarefas"]), 4)
        fecha = self.criar(quando("atribuida"), faz("campo", campo="status", valor="feito"))
        self.criar(FEITO, faz("campo", campo="obs", valor="fim"))
        self.executar(fecha)
        tarefa = self.quadro.documento["tarefas"][0]
        self.assertEqual((tarefa["status"], tarefa["campos"], tarefa["conclusao"]), ("feito", {"obs": "fim"}, timezone.localdate().isoformat()))

    def test_executar_agora_por_data_nao_repete_no_servico(self):
        hoje = timezone.localdate()
        dia = lambda n: (hoje + timedelta(days=n)).isoformat()
        self.com_tarefas(t("a", prazo=dia(-1)), t("b", prazo=dia(-30)), t("c", prazo=dia(3)), t("d", prazo=dia(-1), status="feito"))
        a = self.criar(quando("prazo", campo="prazo", dias=1, hora=0), faz("avisar", quem=["planejamento"], texto="{tarefa}"), ativada_em=timezone.now() - timedelta(days=9))
        self.assertEqual(self.executar(a)["total"], 2)
        self.assertEqual({n.mensagem for n in Notificacao.objects.all()}, {"Tarefa a", "Tarefa b"})
        self.assertEqual(rodar_agendadas(), 0)
        self.assertEqual(self.executar(a)["total"], 2)  # pedir de novo avisa de novo

    def test_executar_agora_por_horario_e_com_problema(self):
        a = self.criar(quando("agenda", cada="mes", dia=1, hora=8), faz("criar", nome="Relatório", grupo="g2"))
        self.assertEqual((self.executar(a)["total"], self.quadro.documento["tarefas"][-1]["nome"]), (1, "Relatório"))
        ruim = self.criar(FEITO, faz("mover", grupo="g9"))
        r = self.mandar({"acao": "executar", "id": str(ruim.id)})
        self.assertEqual((r.status_code, "grupo" in r.json()["erro"]), (400, True))

    def test_o_que_vale_agora(self):
        tarefas = [t("a", status="feito", pessoa="p1"), t("b", pai="a", status="feito"), t("c", campos={"ok": "sim"}), t("d", prazo="2027-01-14")]
        for q, espera in (
            (FEITO, ["a", "b"]), (quando("muda", campo="status", valor="feito", nivel="principal"), ["a"]), (quando("muda", campo="status", de="feito"), ["c", "d"]),
            (quando("muda", campo="ok"), ["c"]), (quando("muda", campo="ok", valor=""), ["a", "b", "d"]), (quando("criada", nivel="subitem"), ["b"]),
            (quando("atribuida"), ["a"]), (quando("atribuida", pessoa="p2"), []), (quando("subitens"), ["a"]),
            (quando("prazo", campo="prazo", dias=-1), ["d"]), (quando("prazo", campo="prazo", dias=0), []),
        ):
            self.assertEqual(valendo(q, tarefas, HOJE), espera, q)

    def test_recusas_da_api(self):
        regra_ = {"quando": FEITO, "se": [], "entao": [faz("mover", grupo="g9")]}
        for dados, codigo in (({"acao": "salvar", "regra": regra_}, 400), ({"acao": "x"}, 400), ({"acao": "excluir", "id": "x"}, 404), ({"acao": "excluir", "id": str(uuid4())}, 404)):
            self.assertEqual(self.mandar(dados).status_code, codigo, dados)
        quebrada = self.criar(FEITO, faz("mover", grupo="g9"), ativa=False)
        self.assertEqual(self.mandar({"acao": "ligar", "id": str(quebrada.id), "ativa": True}).status_code, 400)
        Automacao.objects.bulk_create(Automacao(quadro=self.quadro, nome="x", quando="muda", regra={}) for _ in range(MAX_POR_QUADRO))
        self.assertIn("até 50", self.mandar({"acao": "salvar", "regra": regra_ | {"entao": [AVISA]}}).json()["erro"])

    def test_so_quem_planeja_ve_e_muda(self):
        self.assertEqual(self.membro.get(self.url).status_code, 404)
        self.assertEqual(self.mandar({"acao": "salvar", "regra": {}}, self.membro).status_code, 404)
        self.assertEqual(Client().get(self.url).status_code, 401)
        outro = Quadro.objects.create(equipe=Equipe.objects.create(nome="Outra", dono=self.rui), documento=documento())
        a = self.criar(FEITO, AVISA, quadro=outro)
        self.assertEqual(self.mandar({"acao": "excluir", "id": str(a.id)}).status_code, 404)
        self.assertEqual(self.client.get(self.url, {"historico": a.id}).status_code, 404)

    def test_historico_de_uma_automacao(self):
        a = self.criar(FEITO, faz("mover", grupo="g2"))
        self.status("feito")
        linhas = self.client.get(self.url, {"historico": a.id}).json()["historico"]
        self.assertEqual([(x["tarefa"], x["tarefa_nome"], x["resumo"], x["erro"]) for x in linhas], [("a", "Tarefa a", "mover para o grupo Concluídas", "")])
        resumo = self.client.get(self.url).json()["automacoes"][0]
        self.assertEqual((resumo["usos"], resumo["falhas"], bool(resumo["ultima"])), (1, 0, True))
        self.assertEqual(self.client.get(self.url, {"historico": "x"}).status_code, 404)

    def test_historico_de_todas_e_quando_foi_mudada(self):
        self.criar(FEITO, faz("mover", grupo="g2"), nome="Arrumar")
        self.criar(FEITO, faz("mover", grupo="g9"), nome="Quebrada")
        self.criar(FEITO, AVISA, nome="Avisar", quadro=Quadro.objects.create(equipe=self.equipe, documento=documento()))
        self.status("feito")
        linhas = self.client.get(self.url, {"historico": "todas"}).json()["historico"]
        self.assertEqual([(x["nome"], x["resumo"]) for x in linhas if not x["erro"]], [("Arrumar", "mover para o grupo Concluídas")])
        lista = self.client.get(self.url).json()["automacoes"]
        self.assertEqual({a["nome"] for a in lista}, {"Arrumar", "Quebrada"})
        self.assertTrue(all(a["atualizada"] for a in lista))
        arrumar = Automacao.objects.get(nome="Arrumar")
        self.mandar({"acao": "ligar", "id": str(arrumar.id), "ativa": False})
        self.assertEqual(Automacao.objects.get(id=arrumar.id).atualizada_em, arrumar.atualizada_em)  # ligar e desligar não muda a regra
        self.mandar({"acao": "salvar", "id": str(arrumar.id), "nome": "Arrumar", "regra": {"quando": FEITO, "se": [], "entao": [AVISA]}})
        self.assertGreater(Automacao.objects.get(id=arrumar.id).atualizada_em, arrumar.atualizada_em)
        self.assertEqual(self.membro.get(self.url, {"historico": "todas"}).status_code, 404)

    def test_copia_do_quadro_leva_as_automacoes(self):
        self.criar(FEITO, faz("mover", grupo="g2"), nome="Arrumar", ativa=False)
        r = self.client.post(reverse("gerir_quadro", args=[self.equipe.id, self.quadro.id]), json.dumps({"acao": "duplicar", "nome": "Cópia", "revisao": 1}), content_type="application/json")
        self.assertEqual(r.status_code, 200, r.content)
        copia = Quadro.objects.exclude(id=self.quadro.id).get()
        self.assertEqual([(a.nome, a.ativa) for a in copia.automacoes.all()], [("Arrumar", False)])

    def test_pagina_da_area_lista_os_quadros(self):
        self.criar(FEITO, AVISA)
        self.criar(FEITO, AVISA, ativa=False)
        dados = self.client.get(reverse("api_automacoes", args=[self.equipe.id])).json()["quadros"]
        self.assertEqual([(q["titulo"], q["total"], q["ativas"]) for q in dados], [("Obra", 2, 1)])
