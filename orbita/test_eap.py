from datetime import date
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.test import Client, SimpleTestCase, TestCase, override_settings
from django.urls import reverse

from . import avanco
from .capacidade import calcular_capacidade
from .documentos import MAX_NIVEIS, quadro_vazio, validar_documento
from .models import Equipe, Membro, Pessoa, Quadro
from .operacoes import aplicar_operacoes
from .test_horas import t
from .tests import HASHERS, SENHA, gravar


def doc(*tarefas):
    return quadro_vazio("Q") | {"tarefas": list(tarefas)}


class HierarquiaTestes(SimpleTestCase):
    def test_aceita_varios_niveis_ate_o_limite(self):
        cadeia = [t("n1")] + [t(f"n{i}", pai=f"n{i - 1}") for i in range(2, MAX_NIVEIS + 1)]
        self.assertEqual(validar_documento(doc(*cadeia), set())["tarefas"][-1]["pai"], f"n{MAX_NIVEIS - 1}")
        with self.assertRaisesMessage(ValidationError, "níveis"):
            validar_documento(doc(*cadeia, t("fundo", pai=f"n{MAX_NIVEIS}")), set())

    def test_t03_recusa_ciclo_e_pai_invalido(self):
        for tarefas in ([t("a", pai="a")], [t("a", pai="c"), t("b", pai="a"), t("c", pai="b")], [t("a", pai="nada")]):
            with self.assertRaises(ValidationError):
                validar_documento(doc(*tarefas), set())
        documento = doc(t("a"), t("b", pai="a", grupo="g2"))
        documento["grupos"].append({"id": "g2", "nome": "Outro", "cor": "roxo"})
        with self.assertRaises(ValidationError):
            validar_documento(documento, set())

    def test_t03_rollup_do_exemplo_so_com_folhas_em_tres_niveis(self):
        exemplo = [("lev", 8, 100), ("mod", 40, 75), ("mem", 24, 50), ("des", 32, 20), ("mat", 4, 0), ("rev", 12, 0)]
        folhas = [t(k, hh=hh, avanco=av, status="andamento", pai="det" if k in ("mod", "mem", "des") else "raiz") for k, hh, av in exemplo]
        # pais com valores próprios, que não podem contar
        tarefas = [t("raiz", hh=999, avanco=1, status="andamento"), t("det", pai="raiz", hh=500, avanco=2, status="andamento"), *folhas]
        pacotes = avanco.pacotes(tarefas, "hh")
        self.assertEqual(round(pacotes["raiz"].valor, 1), Decimal("47.0"))
        self.assertEqual(round(pacotes["det"].valor, 2), Decimal("50.42"))
        self.assertEqual(avanco.resumo(tarefas, None, date(2026, 12, 1), "hh")["real"].valor, pacotes["raiz"].valor)

    def test_excluir_leva_todos_os_niveis(self):
        antes = doc(t("a"), t("b", pai="a"), t("c", pai="b"), t("d"))
        depois = aplicar_operacoes(antes, [{"tipo": "excluir", "tarefa": "a"}])
        self.assertEqual([x["id"] for x in depois["tarefas"]], ["d"])


@override_settings(PASSWORD_HASHERS=HASHERS)
class PacotesNoQuadroTestes(TestCase):
    def setUp(self):
        self.dono = Pessoa.objects.create_user("dono@example.com", SENHA, first_name="Dono")
        self.rui = Pessoa.objects.create_user("rui@example.com", SENHA, first_name="Rui")
        self.equipe = Equipe.objects.create(dono=self.dono, nome="Engenharia")
        for pessoa in (self.dono, self.rui):
            Membro.objects.create(equipe=self.equipe, pessoa=pessoa)
        self.client.force_login(self.dono)

    def criar(self, *tarefas):
        return Quadro.objects.create(equipe=self.equipe, documento=doc(*tarefas))

    def test_api_consolida_e_so_planejamento_muda_o_nivel(self):
        quadro = self.criar(t("a"), t("b", dias=1, status="feito"), t("c", dias=3))
        novo = quadro.documento | {"tarefas": [t("a"), t("b", dias=1, status="feito", pai="a"), t("c", dias=3, pai="a")]}
        membro = Client()
        membro.force_login(self.rui)
        self.assertEqual(gravar(membro, quadro, novo).status_code, 403)
        self.assertEqual(gravar(self.client, quadro, novo).status_code, 200)
        dados = self.client.get(reverse("api_planejamento", args=[quadro.id])).json()
        self.assertEqual((dados["pacotes"]["a"]["valor"], dados["pacotes"]["a"]["base"]), (25.0, "dias"))

    def test_capacidade_nao_soma_o_pacote_e_os_subitens(self):
        semana = {"inicio": "2026-12-07", "fim": "2026-12-11", "pessoa": str(self.dono.id)}
        self.criar(t("a", **semana), t("b", pai="a", **semana))
        pessoas = {p["nome"]: p for p in calcular_capacidade(self.equipe, date(2026, 12, 7))["pessoas"]}
        self.assertEqual(pessoas["Dono"]["planejadas"], 40)
