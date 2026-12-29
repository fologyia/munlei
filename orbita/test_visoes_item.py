from copy import deepcopy

from django.core.exceptions import ValidationError
from django.test import SimpleTestCase
from django.urls import reverse

from .documentos import quadro_vazio, validar_documento
from .entre_quadros import planejar
from .models import EventoAuditoria, Notificacao
from .test_novidades import Base, coluna, gravar, layout, t
from .visoes_item import MAX_ELEMENTOS


def visao(chave="v1", *ferramentas, **extra):
    return {"id": chave, "nome": "Resumo", "ferramentas": list(ferramentas)} | extra


def ferramenta(chave="f1", tipo="tabela", **extra):
    return {"id": chave, "tipo": tipo, "nome": "Tabela"} | extra


class ValidarVisoesTestes(SimpleTestCase):
    def setUp(self):
        self.doc = quadro_vazio("Projeto") | {
            "layout": layout(coluna("obs", "longo"), coluna("custo", "numero")),
            "tarefas": [t("a"), t("b"), t("c")],
        }

    def validar(self, anterior=None, autor="Lia", **mudancas):
        doc = deepcopy(self.doc)
        doc["layout"] |= mudancas
        return validar_documento(doc, {"p1", "p2"}, preservar_vinculos_de=anterior, autor_atual=autor)

    def test_guarda_so_o_que_a_ferramenta_usa_e_escreve_quem_criou(self):
        salvo = self.validar(visoes=[visao("v1",
            ferramenta("f1", "tabela", colunas=["custo", "sumiu", "custo"], filtro={"status": "feito", "x": "1"}, lixo=1),
            ferramenta("f2", "texto", coluna="obs"), ferramenta("f3", "texto", coluna="custo"),
            ferramenta("f4", "grafico", por="pessoa", fonte="grupo", meia=True), por="outra", fixa=True)])["layout"]["visoes"]
        self.assertEqual((salvo[0]["por"], salvo[0]["fixa"], len(salvo[0]["em"])), ("Lia", True, 10))
        f1, f2, f3, f4 = salvo[0]["ferramentas"]
        self.assertEqual(f1, ferramenta("f1", colunas=["custo"], filtro={"status": "feito"}))
        self.assertEqual((f2.get("coluna"), f3.get("coluna")), ("obs", None))
        self.assertEqual((f4["por"], f4["fonte"], f4["meia"]), ("pessoa", "grupo", True))

    def test_quem_criou_nao_muda_e_pagina_antiga_nao_apaga_as_visoes(self):
        antes = self.validar(visoes=[visao()])
        depois = self.validar(anterior=antes, autor="Rui", visoes=[visao(nome="Outro nome")])
        self.assertEqual((depois["layout"]["visoes"][0]["por"], depois["layout"]["visoes"][0]["nome"]), ("Lia", "Outro nome"))
        self.assertEqual(self.validar(anterior=antes, autor="Rui")["layout"]["visoes"], antes["layout"]["visoes"])
        self.assertNotIn("visoes", self.validar(anterior=antes, visoes=[])["layout"])  # excluir a última é diferente de não enviar

    def test_recusa_formato_invalido(self):
        for ruim in ("x", [1], [visao(nome="")], [visao(), visao()], [visao("v1", ferramenta(tipo="app"))], [visao("v1", ferramenta(tipo=["tabela"]))],
                     [visao("v1", ferramenta(), ferramenta())], [visao(f"v{i}") for i in range(21)]):
            with self.assertRaises(ValidationError, msg=str(ruim)[:80]):
                self.validar(visoes=ruim)

    def test_elementos_e_inscritos_que_nao_existem_mais_saem_sozinhos(self):
        self.doc["tarefas"][0] |= {"inscritos": ["p2", "fora", "p2"], "elementos": {"f1": ["b", "a", "zz", "b"], "sumiu": ["c"]}}
        salva = self.validar(visoes=[visao("v1", ferramenta("f1"))])["tarefas"][0]
        self.assertEqual((salva["inscritos"], salva["elementos"]), (["p2"], {"f1": ["b"]}))
        self.assertNotIn("elementos", self.validar(visoes=[])["tarefas"][0])
        self.doc["tarefas"][0]["elementos"] = {"f1": [f"x{i}" for i in range(MAX_ELEMENTOS + 1)]}
        with self.assertRaises(ValidationError):
            self.validar(visoes=[visao("v1", ferramenta("f1"))])


class InscritosTestes(Base):
    def setUp(self):
        super().setUp()
        self.q = self.quadro(t("a"), t("b"), layout=layout(coluna("obs", "longo")) | {"visoes": [visao("v1", ferramenta("f1"))]})
        self.a, self.b = str(self.lia.id), str(self.rui.id)

    def avisos(self, pessoa):
        return list(Notificacao.objects.filter(destinatario__pessoa=pessoa).values_list("tipo", flat=True))

    def nota(self, texto="Medição enviada"):
        r = self.operar(self.q, {"tipo": "nota", "tarefa": "a", "nota": {"tipo": "nota", "texto": texto, "autor": "Lia", "data": "2026-12-01T10:00:00Z"}})
        self.assertEqual(r.status_code, 200, r.content)

    def test_quem_acompanha_recebe_um_aviso_por_atualizacao_e_o_autor_nao(self):
        self.campo(self.q, "a", "inscritos", [], [self.a, self.b])
        self.nota()
        self.assertEqual((self.avisos(self.rui), self.avisos(self.lia)), (["inscricao"], []))
        self.nota(f"Veja @[Rui]{{{self.b}}}")  # a menção já avisa: não vem em dobro
        self.assertEqual(sorted(self.avisos(self.rui)), ["inscricao", "mencao"])
        self.assertIn("aba=conversa", self.do_rui.get(reverse("api_avisos")).content.decode())

    def test_duas_pessoas_acompanham_ao_mesmo_tempo_sem_conflito(self):
        self.campo(self.q, "a", "inscritos", [], [self.a])
        self.assertEqual(self.campo(self.q, "a", "inscritos", [], [self.b], cliente=self.do_rui)["a"]["inscritos"], [self.a, self.b])
        self.assertEqual(self.campo(self.q, "a", "inscritos", [self.a], [])["a"]["inscritos"], [self.b])
        r = self.operar(self.q, {"tipo": "campo", "tarefa": "a", "campo": "inscritos", "antes": [self.b], "valor": "x"})
        self.assertEqual(r.status_code, 400)

    def test_deixar_de_acompanhar_e_escolher_tarefas(self):
        self.campo(self.q, "a", "inscritos", [], [self.b])
        tarefas = self.campo(self.q, "a", "inscritos", [self.b], [])
        self.assertNotIn("inscritos", tarefas["a"])
        self.nota()
        self.assertEqual(self.avisos(self.rui), [])
        self.assertEqual(self.campo(self.q, "a", "elementos", {}, {"f1": ["b"]})["a"]["elementos"], {"f1": ["b"]})
        eventos = EventoAuditoria.objects.filter(quadro_id=self.q.pk, alvo_id="a")
        self.assertTrue(any("inscritos" in e.mudancas for e in eventos))

    def test_gravacao_de_pagina_antiga_mantem_os_campos_novos(self):
        self.campo(self.q, "a", "inscritos", [], [self.b])
        self.campo(self.q, "a", "elementos", {}, {"f1": ["b"]})
        doc = deepcopy(self.q.documento)
        doc["layout"].pop("visoes")
        for campo in ("inscritos", "elementos"):
            doc["tarefas"][0].pop(campo)
        doc["tarefas"][0]["nome"] = "Outro nome"
        self.assertEqual(gravar(self.client, self.q, doc, revisao=self.q.revisao).status_code, 200)
        tarefa = self.tarefas(self.q)["a"]
        self.assertEqual((tarefa["inscritos"], tarefa["elementos"], len(self.q.documento["layout"]["visoes"])), ([self.b], {"f1": ["b"]}, 1))

    def test_copia_para_outro_quadro_nao_leva_quem_acompanha_e_o_movimento_leva(self):
        self.campo(self.q, "a", "inscritos", [], [self.b])
        self.q.refresh_from_db()
        destino, a = quadro_vazio("Outro"), self.q.documento["tarefas"][0]
        copiada, movida = (planejar(self.q.documento, destino, [a], "g1", copiar, False)[0]["tarefas"][-1] for copiar in (True, False))
        self.assertEqual((copiada.get("inscritos"), movida.get("inscritos")), (None, [self.b]))
