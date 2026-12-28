from django.test import SimpleTestCase, TestCase, override_settings
from django.urls import reverse

from .cronogramas import SEG_A_SEX
from .documentos import quadro_vazio, validar_modulos
from .models import Equipe, Membro, Pessoa, Quadro
from .test_planejamento_api import t
from .tests import HASHERS, SENHA
from .vinculos_quadro import fecha_ciclo, propor_ajuste, vinculos_do_quadro


class RegrasDeVinculoTestes(SimpleTestCase):
    def test_ciclo_considera_os_niveis(self):
        tarefas = [t("p", "", ""), t("x", "", "", pai="p"), t("y", "", "", predecessoras=["x"]), t("z", "", "")]
        for tarefa, chave, esperado in (
            ("z", "p", False), ("p", "z", False), ("x", "z", False), ("y", "p", False),
            ("x", "x", True), ("x", "y", True),  # ela mesma e quem já depende dela
            ("x", "p", True), ("p", "x", True),  # o pacote em que está e o que está dentro dele
            ("p", "y", True),  # y espera por x, que só começa depois do pacote
        ):
            with self.subTest(tarefa=tarefa, chave=chave):
                self.assertIs(fecha_ciclo(tarefas, tarefa, chave), esperado)
        # um ciclo antigo em outra parte do quadro não impede os vínculos novos
        antigas = [t("p", "", ""), t("x", "", "", pai="p", predecessoras=["p"]), t("y", "", ""), t("z", "", "")]
        self.assertFalse(fecha_ciclo(antigas, "y", "z"))
        self.assertTrue(fecha_ciclo(antigas, "p", "x"))

    def test_pendencia_diz_qual_cronograma_falta(self):
        tarefas = [t("a", "", ""), t("b", "", "", predecessoras=["a"])]
        _, pendencias = propor_ajuste(tarefas, "b", SEG_A_SEX)
        self.assertEqual([item["motivo"] for item in pendencias], ["Falta o cronograma desta tarefa.", "Falta o cronograma de “A”."])

    def test_ajuste_so_mexe_em_quem_depende_da_tarefa(self):
        tarefas = [
            t("a", "2026-12-07", "2026-12-09"),
            t("b", "2026-12-07", "2026-12-08", predecessoras=["a"]),
            t("c", "2026-12-07", "2026-12-07", predecessoras=["b"]),
            t("d", "2026-12-07", "2026-12-07", predecessoras=["a"]),  # também conflita, mas não depende de b
        ]
        ajuste, pendencias = propor_ajuste(tarefas, "b", SEG_A_SEX)
        self.assertEqual({item["id"]: (item["inicio"], item["fim"]) for item in ajuste},
                         {"b": ("2026-12-10", "2026-12-11"), "c": ("2026-12-14", "2026-12-14")})
        self.assertEqual(pendencias, [])
        self.assertEqual(tarefas[1]["inicio"], "2026-12-07")  # é só uma proposta
        conflitos = {k: v[0]["conflito"] for k, v in vinculos_do_quadro(tarefas, SEG_A_SEX).items()}
        self.assertEqual(conflitos, {"b": True, "c": True, "d": True})

    def test_subitem_que_anda_empurra_quem_depende_do_pacote(self):
        tarefas = [
            t("a", "2026-12-07", "2026-12-09"),
            t("p", "2026-12-07", "2026-12-08"),
            t("x", "2026-12-07", "2026-12-08", pai="p", predecessoras=["a"]),
            t("z", "2026-12-09", "2026-12-09", predecessoras=["p"]),
        ]
        ajuste, _ = propor_ajuste(tarefas, "x", SEG_A_SEX)
        # as datas do pacote não entram na lista: elas acompanham as dos subitens
        self.assertEqual({item["id"]: item["fim"] for item in ajuste}, {"x": "2026-12-11", "z": "2026-12-14"})

    def test_coluna_do_quadro_usa_o_proprio_tipo_como_id(self):
        aba = [{"id": "tabela", "tipo": "tabela", "nome": "Quadro"}]
        coluna = {"id": "depende", "tipo": "depende", "nome": "Depende de"}
        self.assertEqual(validar_modulos({"colunas": [coluna], "abas": aba})["colunas"], [coluna])


@override_settings(PASSWORD_HASHERS=HASHERS)
class ApiVinculosTestes(TestCase):
    def setUp(self):
        self.dono, self.membro, self.fora = (
            Pessoa.objects.create_user(f"{nome}@example.com", SENHA, first_name=nome) for nome in ("dono", "membro", "fora"))
        self.equipe = Equipe.objects.create(nome="Eng", dono=self.dono)
        for pessoa in (self.dono, self.membro):
            Membro.objects.create(equipe=self.equipe, pessoa=pessoa)
        self.quadro = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Q") | {"tarefas": [
            t("a", "2026-12-07", "2026-12-08"), t("b", "2026-12-09", "2026-12-11"),
            t("c", "2026-12-14", "2026-12-15", predecessoras=["b"], tipos_vinculo={"b": {"tipo": "TI", "defasagem": 1}})]})

    def pedir(self, dados=None, tarefa="c"):
        url = reverse("api_vinculos", args=[self.quadro.id, tarefa])
        return self.client.get(url) if dados is None else self.client.post(url, dados, content_type="application/json")

    def tarefa(self, chave="c"):
        self.quadro.refresh_from_db()
        return next(x for x in self.quadro.documento["tarefas"] if x["id"] == chave)

    def test_cria_altera_e_remove_um_vinculo_por_vez(self):
        self.client.force_login(self.dono)
        self.pedir({"id": "a"})
        self.assertEqual((self.tarefa()["predecessoras"], self.tarefa()["tipos_vinculo"]), (["b", "a"], {"b": {"tipo": "TI", "defasagem": 1}}))
        dados = self.pedir({"id": "b", "tipo": "II", "defasagem": 0}).json()
        self.assertEqual([v["tipo"] for v in dados["vinculos"]["c"]], ["II", "TI"])
        self.pedir({"id": "b", "remover": True})
        self.assertEqual((self.tarefa()["predecessoras"], "tipos_vinculo" in self.tarefa()), (["a"], False))
        self.assertEqual(self.pedir({"id": "a", "remover": True}).json(), {"vinculos": {}, "ajuste": [], "pendencias": []})
        self.assertNotIn("predecessoras", self.tarefa())

    def test_membro_le_e_so_o_planejamento_muda(self):
        self.client.force_login(self.membro)
        dados = self.pedir().json()
        self.assertEqual(dados["vinculos"]["c"], [{"id": "b", "tipo": "TI", "defasagem": 1, "conflito": True}])
        self.assertEqual([item["id"] for item in dados["ajuste"]], ["c"])
        self.assertEqual(self.pedir({"id": "a"}).status_code, 403)
        self.client.force_login(self.fora)
        self.assertEqual((self.pedir().status_code, self.pedir({"id": "a"}).status_code), (404, 404))
        self.assertEqual(self.tarefa()["predecessoras"], ["b"])

    def test_tarefa_que_nao_existe_e_corpo_invalido(self):
        self.client.force_login(self.dono)
        self.assertEqual(self.pedir({"id": "a"}, tarefa="nada").status_code, 404)
        self.assertEqual(self.pedir([1]).status_code, 400)
        self.assertEqual(self.pedir({"id": ["a"]}).status_code, 400)
        self.assertEqual(self.pedir({"id": ["a"], "remover": True}).status_code, 200)  # nada a remover, nada muda
        self.tarefa()
        self.assertEqual(self.quadro.revisao, 1)

    def test_numero_no_lugar_do_texto_nao_escapa_da_checagem_de_ciclo(self):
        self.client.force_login(self.dono)
        self.quadro.documento["tarefas"].append(t("5", "", "", predecessoras=["a"]))
        self.quadro.save()
        self.assertEqual(self.pedir({"id": 5}, tarefa="a").status_code, 400)
        self.assertNotIn("predecessoras", self.tarefa("a"))
