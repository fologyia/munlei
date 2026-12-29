import json
import uuid
from datetime import date
from decimal import Decimal
from importlib import import_module

from django.apps import apps
from django.core.exceptions import ValidationError
from django.test import SimpleTestCase, TestCase
from django.urls import reverse

from . import avanco
from .documentos import quadro_vazio, validar_documento
from .models import Equipe, LinhaBase, Membro, Pessoa, Quadro
from .ordens_servico import carteira_vazia

HOJE = date(2027, 1, 13)  # quarta: 8 de 10 dias úteis de 04/01 a 15/01


def t(chave, inicio="", fim="", prazo="", **extra):
    return {"id": chave, "grupo": "g1", "nome": chave, "pessoa": "", "status": "nao", "inicio": inicio, "fim": fim, "prazo": prazo} | extra


class PrevistoTest(SimpleTestCase):
    def previstos(self, *tarefas, **extras):
        tarefas = list(tarefas)
        return avanco.previstos(tarefas, HOJE, consolidados=avanco.pacotes(tarefas), **extras)

    def test_linha_simples_e_cobrada_ate_o_prazo_original(self):
        lidos = self.previstos(
            t("a", "2027-01-04", "2027-01-15"), t("empurrada", "2027-01-04", "2027-03-31", "2027-01-15"), t("vencida", "2027-01-04", "2027-02-26", "2027-01-08"),
            t("futura", "2027-02-01", "2027-02-26"), t("inicio_depois_do_prazo", "2027-02-01", "2027-02-26", "2027-01-08"),
            t("so_prazo", prazo="2027-01-15"), t("cancelada", "2027-01-04", "2027-01-15", status="cancelado"))
        self.assertEqual({k: v["valor"] for k, v in lidos.items()}, {
            "a": 80, "empurrada": 80, "vencida": 100, "futura": 0, "inicio_depois_do_prazo": 100, "so_prazo": None, "cancelada": None})
        self.assertEqual((lidos["a"]["origem"], lidos["empurrada"]["origem"], lidos["empurrada"]["fim"]), ("previsao", "prazo", "2027-01-15"))

    def test_linha_de_base_vale_antes_das_datas_atuais(self):
        lido = self.previstos(t("a", "2027-01-11", "2027-02-26", "2027-02-26"), itens_base=[{"id": "a", "inicio": "2027-01-04", "fim": "2027-01-15"}])["a"]
        self.assertEqual((lido["valor"], lido["origem"]), (80, "linha_base"))

    def test_etapa_empurrada_pela_predecessora_continua_cobrada_pela_primeira_data(self):
        etapa = t("e", "2027-01-18", "2027-01-22", "2027-01-22", pai="p", dias=5)
        self.assertEqual(self.previstos(t("p"), etapa)["e"]["valor"], 0)
        lidos = self.previstos(t("p"), etapa, originais={"e": "2027-01-08"})
        self.assertEqual((lidos["e"]["valor"], lidos["e"]["origem"], lidos["p"]["valor"]), (100, "original", 100))
        # numa linha principal, o prazo novo foi combinado por alguém: vale ele
        self.assertEqual(self.previstos(etapa | {"pai": ""}, originais={"e": "2027-01-08"})["e"]["valor"], 0)

    def test_projeto_soma_as_etapas_com_o_peso_delas(self):
        etapas = [t("e1", "2027-01-04", "2027-01-08", pai="p", peso=30, dias=5), t("e2", "2027-01-11", "2027-01-15", pai="p", peso=70, dias=5)]
        lido = self.previstos(t("p", "2027-01-04", "2027-01-15"), *etapas)["p"]
        self.assertEqual((lido["valor"], lido["origem"], lido["inicio"], lido["fim"]), (Decimal(72), "etapas", "2027-01-04", "2027-01-15"))  # 30 + 60% de 70
        # etapa que já nasceu pronta, sem data, não adianta nem atrasa
        prontas = [etapas[0] | {"inicio": "", "fim": "", "status": "feito"}, etapas[1]]
        self.assertEqual(self.previstos(t("p"), *prontas)["p"]["valor"], 72)
        # falta data em alguma: vale o período do projeto
        sem_data = [etapas[0], etapas[1] | {"inicio": "", "fim": ""}]
        self.assertEqual(self.previstos(t("p", "2027-01-04", "2027-01-15"), *sem_data)["p"]["valor"], 80)
        self.assertIsNone(self.previstos(t("p"), *sem_data)["p"]["valor"])

    def test_peso_das_etapas_vale_mesmo_com_o_resto_do_quadro_por_duracao(self):
        tarefas = [t("p"), t("e1", pai="p", peso=10, dias=5, status="feito"), t("e2", pai="p", peso=90, dias=5), t("x", "2027-01-04", "2027-01-15")]
        do_quadro = avanco.resumo(tarefas, None, HOJE)["real"].base
        self.assertEqual(do_quadro, "dias")
        pacote = avanco.pacotes(tarefas, preferida=do_quadro)["p"]
        self.assertEqual((pacote.valor, pacote.base), (10, "peso"))
        self.assertEqual(avanco.pacotes(tarefas, "dias")["p"].valor, 50)  # escolhida por alguém, vale para todas


class PrevistoNoQuadroTest(TestCase):
    def setUp(self):
        self.lia = Pessoa.objects.create_user("lia@example.com", "senha-de-teste-1", first_name="Lia")
        self.rui = Pessoa.objects.create_user("rui@example.com", "senha-de-teste-1", first_name="Rui")
        self.equipe = Equipe.objects.create(nome="Projetos", dono=self.lia)
        for pessoa in (self.lia, self.rui):
            Membro.objects.create(equipe=self.equipe, pessoa=pessoa)

    def quadro(self, *tarefas):
        return Quadro.objects.create(equipe=self.equipe, documento=carteira_vazia("Carteira") | {"tarefas": list(tarefas)})

    def operar(self, quadro, *operacoes):
        quadro.refresh_from_db()
        return self.client.post(reverse("api_operacoes", args=[quadro.id]), json.dumps({
            "revisao": quadro.revisao, "operacao": str(uuid.uuid4()), "operacoes": list(operacoes)}), content_type="application/json")

    def lido(self, quadro):
        return self.client.get(reverse("api_planejamento", args=[quadro.id])).json()["previstos"]

    def test_projetista_preenche_datas_e_avanco_e_a_reprogramacao_nao_esconde_o_atraso(self):
        quadro = self.quadro(t("p", pessoa=str(self.lia.id)), t("e", pai="p", pessoa=str(self.rui.id)))
        self.client.force_login(self.rui)
        self.assertIsNone(self.lido(quadro)["e"]["valor"])

        def datas(antes, depois):
            return [{"tipo": "campo", "tarefa": "e", "campo": c, "antes": a, "valor": d} for c, a, d in zip(("inicio", "fim", "prazo"), antes, depois)]
        primeiras = ("2020-01-06", "2020-01-10", "2020-01-10")
        resposta = self.operar(quadro, *datas(("", "", ""), primeiras), {"tipo": "campo", "tarefa": "e", "campo": "avanco", "antes": "", "valor": 50})
        self.assertEqual(resposta.status_code, 200, resposta.content)
        self.assertEqual({k: v["valor"] for k, v in self.lido(quadro).items()}, {"p": 100, "e": 100})
        self.operar(quadro, *datas(primeiras, ("2020-01-06", "2090-01-10", "2090-01-10")))
        self.assertEqual((self.lido(quadro)["e"]["valor"], self.lido(quadro)["e"]["origem"]), (100, "original"))
        # a versão nova da linha de base assume as datas novas
        quadro.refresh_from_db()
        LinhaBase.objects.create(quadro=quadro, versao=1, motivo="Novo acordo", autor_nome="Lia", itens=avanco.instantaneo(quadro.documento["tarefas"]))
        self.assertLess(self.lido(quadro)["e"]["valor"], 50)

    def test_colunas_sao_calculadas_unicas_e_sem_restricao(self):
        documento = carteira_vazia("Carteira")
        ids = [c["id"] for c in documento["layout"]["colunas"]]
        self.assertEqual(ids[ids.index("previsto"):][:3], ["previsto", "avanco", "desvio"])
        validado = validar_documento(documento, set())
        minhas = next(a for a in validado["layout"]["abas"] if a["id"] == "minhas")
        self.assertEqual([i for i in ids if i not in minhas["ocultas"]], ["nti", "pessoa", "status", "pendencias", "crono", "previsto", "avanco", "desvio"])
        self.assertLessEqual({"cargo", "dias"}, set(minhas["ocultas"]))
        documento["layout"]["colunas"].append({"id": "outra", "tipo": "desvio", "nome": "Outro"})
        with self.assertRaises(ValidationError):
            validar_documento(documento, set())

    def test_migracao_so_mexe_nas_carteiras_e_respeita_a_aba_ajustada(self):
        def antiga(**minhas):
            doc = carteira_vazia("Antiga")
            doc["layout"]["colunas"] = [c for c in doc["layout"]["colunas"] if c["id"] not in ("previsto", "desvio", "pendencias")]
            aba = next(a for a in doc["layout"]["abas"] if a["id"] == "minhas")
            del aba["ocultas"]
            aba.update(minhas)
            return Quadro.objects.create(equipe=self.equipe, documento=doc)
        intacta, ajustada = antiga(), antiga(ocultas=["mm"])
        simples = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Simples") | {"layout": {
            "colunas": [{"id": "avanco", "tipo": "avanco", "nome": "Avanço"}], "abas": [{"id": "tabela", "tipo": "tabela", "nome": "T"}]}})
        antes = simples.documento
        for _ in range(2):
            for migracao in ("0034_previsto_e_desvio", "0038_coluna_pendencias"):  # na ordem em que rodam, chegam ao quadro de hoje
                import_module(f"orbita.migrations.{migracao}").acrescentar(apps, None)
        for quadro in (intacta, ajustada, simples):
            quadro.refresh_from_db()
        self.assertEqual(simples.documento, antes)
        modelo = carteira_vazia("Antiga")["layout"]
        self.assertEqual(intacta.documento["layout"], modelo)
        self.assertEqual(ajustada.documento["layout"]["colunas"], modelo["colunas"])
        self.assertEqual(next(a for a in ajustada.documento["layout"]["abas"] if a["id"] == "minhas")["ocultas"], ["mm"])
        validar_documento(intacta.documento, set())
