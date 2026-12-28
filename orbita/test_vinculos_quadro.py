from datetime import date

from django.test import SimpleTestCase, TestCase, override_settings
from django.urls import reverse

from .avanco import consolidar_datas
from .cronogramas import SEG_A_SEX, Calendario
from .dependencias import acompanhar
from .documentos import quadro_vazio, validar_modulos
from .gestao_quadros import copiar
from .models import Automacao, Equipe, EventoAuditoria, Membro, Pessoa, Quadro
from .quadros import salvar_documento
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


class ModosTestes(SimpleTestCase):
    """Semana de 7/12/2026 (segunda) em diante."""
    A, B, C = t("a", "2026-12-07", "2026-12-08"), t("b", "2026-12-10", "2026-12-11", predecessoras=["a"]), t("c", "2026-12-15", "2026-12-15", predecessoras=["b"])

    def mover(self, modo, antes, *mudancas, dias=SEG_A_SEX):
        """{tarefa: "início fim"} de quem andou sozinho depois das mudanças ({id, ...})."""
        antes, novas = consolidar_datas(antes), {m["id"]: m for m in mudancas}
        copia = [x.copy() for x in antes]
        depois, seguiram = acompanhar(antes, [x | novas.get(x["id"], {}) for x in antes], modo, lambda: dias)
        self.assertEqual(antes, copia)  # a versão anterior não pode ser alterada
        return {x["id"]: f"{x['inicio'][8:]} {x['fim'][8:]}" for x in depois if x["id"] in seguiram}

    def test_flexivel_so_empurra_o_que_ficou_sobreposto(self):
        tarefas = [self.A, self.B, self.C]
        self.assertEqual(self.mover("flexivel", tarefas, {"id": "a", "fim": "2026-12-09"}), {})  # ainda cabe
        self.assertEqual(self.mover("flexivel", tarefas, {"id": "a", "fim": "2026-12-11"}), {"b": "14 15", "c": "16 16"})
        self.assertEqual(self.mover("flexivel", tarefas, {"id": "a", "inicio": "2026-12-01", "fim": "2026-12-02"}), {})  # adiantar não puxa
        # remarcar para antes do permitido volta ao primeiro dia possível
        self.assertEqual(self.mover("flexivel", tarefas, {"id": "b", "inicio": "2026-12-07", "fim": "2026-12-08"}), {"b": "09 10"})

    def test_restrito_mantem_o_intervalo_nos_dois_sentidos(self):
        tarefas = [self.A, self.B, self.C]
        self.assertEqual(self.mover("restrito", tarefas, {"id": "a", "fim": "2026-12-09"}), {"b": "11 14", "c": "16 16"})
        self.assertEqual(self.mover("restrito", tarefas, {"id": "a", "inicio": "2026-12-03", "fim": "2026-12-04"}), {"b": "08 09", "c": "11 11"})
        # quem a pessoa remarcou fica como ela deixou, e o novo intervalo passa a valer
        self.assertEqual(self.mover("restrito", tarefas, {"id": "a", "fim": "2026-12-09"}, {"id": "b", "inicio": "2026-12-14", "fim": "2026-12-15"}), {"c": "17 17"})
        self.assertEqual(self.mover("restrito", tarefas, {"id": "a", "inicio": "", "fim": ""}), {})

    def test_varias_predecessoras_vale_a_mais_para_a_frente(self):
        d = t("d", "2026-12-07", "2026-12-08")
        tarefas = [self.A, d, self.B | {"predecessoras": ["a", "d"]}]
        self.assertEqual(self.mover("restrito", tarefas, {"id": "a", "fim": "2026-12-09"}, {"id": "d", "fim": "2026-12-11"}), {"b": "15 16"})
        self.assertEqual(self.mover("restrito", tarefas, {"id": "a", "inicio": "2026-12-03", "fim": "2026-12-04"}), {})  # d não andou

    def test_feriado_e_tipo_do_vinculo(self):
        natal = Calendario([date(2026, 12, 25)])
        tarefas = [t("a", "2026-12-21", "2026-12-23"), t("b", "2026-12-24", "2026-12-28", predecessoras=["a"])]
        self.assertEqual(self.mover("flexivel", tarefas, {"id": "a", "fim": "2026-12-24"}, dias=natal), {"b": "28 01"})
        self.assertEqual(self.mover("restrito", tarefas, {"id": "a", "fim": "2026-12-24"}, dias=natal), {"b": "28 29"})
        juntas = [self.A, self.B | {"tipos_vinculo": {"a": {"tipo": "II", "defasagem": 0}}}]
        self.assertEqual(self.mover("restrito", juntas, {"id": "a", "fim": "2026-12-15"}), {})  # só o início conta
        self.assertEqual(self.mover("restrito", juntas, {"id": "a", "inicio": "2026-12-08", "fim": "2026-12-15"}), {"b": "11 14"})

    def test_concluida_cancelada_e_pacote_nao_andam(self):
        for modo in ("flexivel", "restrito"):
            for mudanca in ({"status": "feito"}, {"status": "cancelado"}):
                with self.subTest(modo=modo, mudanca=mudanca):
                    self.assertEqual(self.mover(modo, [self.A, self.B | mudanca], {"id": "a", "fim": "2026-12-15"}), {})
            self.assertEqual(self.mover(modo, [self.A | {"status": "cancelado"}, self.B], {"id": "a", "fim": "2026-12-15"}), {})
            pacote = [self.A, self.B, t("x", "2026-12-10", "2026-12-11", pai="b")]
            self.assertEqual(self.mover(modo, pacote, {"id": "a", "fim": "2026-12-15"}), {})

    def test_subitem_que_muda_leva_quem_depende_do_pacote(self):
        tarefas = [t("p", "", ""), t("x", "2026-12-07", "2026-12-08", pai="p"), t("z", "2026-12-10", "2026-12-10", predecessoras=["p"]), t("w", "2026-12-11", "2026-12-11", predecessoras=["z"])]
        self.assertEqual(self.mover("flexivel", tarefas, {"id": "x", "fim": "2026-12-10"}), {"z": "11 11", "w": "14 14"})
        self.assertEqual(self.mover("restrito", tarefas, {"id": "x", "fim": "2026-12-09"}), {"z": "11 11", "w": "14 14"})

    def test_conflito_antigo_longe_da_mudanca_fica_como_esta(self):
        antigas = [self.A, self.B, t("m", "2026-12-14", "2026-12-15"), t("n", "2026-12-07", "2026-12-08", predecessoras=["m"])]
        for modo in ("flexivel", "restrito"):
            self.assertEqual(self.mover(modo, antigas, {"id": "a", "nome": "Outro"}), {})
            self.assertEqual(self.mover(modo, antigas, {"id": "a", "fim": "2026-12-11"}).keys(), {"b"})
            self.assertEqual(self.mover(modo, antigas, {"id": "n", "predecessoras": []}), {})  # retirar um vínculo não move nada
            self.assertEqual(self.mover(modo, antigas, {"id": "a", "fim": "9999-12-30"}), {})  # não cabe no calendário

    def test_prazo_acompanha_so_quando_era_o_fim(self):
        for prazo, esperado in (("2026-12-11", "2026-12-14"), ("2026-12-31", "2026-12-31"), ("", "")):
            depois, _ = acompanhar([self.A, self.B | {"prazo": prazo}], [self.A | {"fim": "2026-12-09"}, self.B | {"prazo": prazo}], "restrito", lambda: SEG_A_SEX)
            self.assertEqual(depois[1]["prazo"], esperado)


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

    # ------------------------------------------------------------ modo do quadro
    def modo(self, valor):
        return self.client.post(reverse("api_dependencias", args=[self.quadro.id]), {"modo": valor}, content_type="application/json")

    def mudar_a(self, fim="2026-12-16"):
        self.quadro.refresh_from_db()
        tarefas = [x | {"fim": fim} if x["id"] == "b" else x for x in self.quadro.documento["tarefas"]]
        salvar_documento(self.quadro, self.quadro.documento | {"tarefas": tarefas}, self.dono, {})
        return self.tarefa("c")["inicio"]

    def test_so_o_planejamento_muda_o_modo(self):
        self.client.force_login(self.membro)
        self.assertEqual(self.modo("flexivel").status_code, 403)
        self.client.force_login(self.fora)
        self.assertEqual(self.modo("flexivel").status_code, 404)
        self.client.force_login(self.dono)
        self.assertEqual([self.modo(v).status_code for v in ("outro", None, ["flexivel"])], [400, 400, 400])
        self.quadro.refresh_from_db()
        self.assertEqual(self.quadro.dependencias, "")
        self.assertEqual(self.modo("flexivel").json(), {"dependencias": "flexivel"})
        self.assertEqual(self.client.get(reverse("api_planejamento", args=[self.quadro.id])).json()["dependencias"], "flexivel")
        self.assertEqual(self.tarefa()["inicio"], "2026-12-14")  # ligar não mexe no conflito que já existia
        evento = EventoAuditoria.objects.get()
        self.assertEqual(evento.mudancas["dependencias"], {"antes": "Nenhuma", "depois": "Flexível"})

    def test_sem_modo_nenhuma_data_muda_e_com_modo_quem_depende_anda(self):
        self.assertEqual(self.mudar_a(), "2026-12-14")
        self.client.force_login(self.dono)
        self.modo("flexivel")
        self.assertEqual(self.mudar_a("2026-12-17"), "2026-12-21")  # um dia útil de defasagem depois de sexta, dia 18
        evento = EventoAuditoria.objects.filter(alvo_id="c").latest("id")
        self.assertEqual(evento.contexto["automacoes"], ["dependências em modo flexível"])
        self.assertEqual(copiar(self.quadro, "Cópia", self.dono, estrutura=True, modelo=False).dependencias, "flexivel")

    def test_vinculo_novo_ja_ajusta_no_modo_flexivel(self):
        self.client.force_login(self.dono)
        self.modo("flexivel")
        dados = self.pedir({"id": "a"}, tarefa="b").json()
        self.assertEqual((dados["ajuste"], self.tarefa("b")["inicio"]), ([], "2026-12-09"))  # já cabia
        self.pedir({"id": "b", "defasagem": 3}).json()
        self.assertEqual(self.tarefa("c")["inicio"], "2026-12-17")

    def test_automacao_reage_a_data_que_andou_sozinha(self):
        Automacao.objects.create(quadro=self.quadro, nome="Marcar", quando="muda", regra={
            "quando": {"tipo": "muda", "campo": "inicio"}, "se": [], "entao": [{"tipo": "campo", "campo": "status", "valor": "parado"}]})
        self.client.force_login(self.dono)
        self.modo("restrito")
        self.mudar_a("2026-12-14")
        self.assertEqual((self.tarefa("c")["inicio"], self.tarefa("c")["status"], self.tarefa("b")["status"]), ("2026-12-16", "parado", "andamento"))  # a espera de um dia do vínculo também vale
        evento = EventoAuditoria.objects.filter(alvo_id="c").latest("id")
        self.assertEqual(evento.contexto["automacoes"], ["Marcar", "dependências em modo restrito"])

    def test_cria_a_predecessora_que_faltava(self):
        self.client.force_login(self.dono)
        dados = self.pedir({"nova": "  Comprar aço "}).json()
        self.quadro.refresh_from_db()
        tarefas = self.quadro.documento["tarefas"]
        self.assertEqual([x["nome"] for x in tarefas], ["A", "B", "Comprar aço", "C"])
        self.assertEqual((tarefas[2]["id"], tarefas[3]["predecessoras"]), (dados["nova"], ["b", dados["nova"]]))
        self.assertEqual([self.pedir({"nova": v}).status_code for v in ("", 5, "x" * 121)], [400, 400, 400])
        self.client.force_login(self.membro)
        self.assertEqual(self.pedir({"nova": "Outra"}).status_code, 403)

    def test_numero_no_lugar_do_texto_nao_escapa_da_checagem_de_ciclo(self):
        self.client.force_login(self.dono)
        self.quadro.documento["tarefas"].append(t("5", "", "", predecessoras=["a"]))
        self.quadro.save()
        self.assertEqual(self.pedir({"id": 5}, tarefa="a").status_code, 400)
        self.assertNotIn("predecessoras", self.tarefa("a"))
