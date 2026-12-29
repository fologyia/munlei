import json
from importlib import import_module

from django.apps import apps
from django.test import TestCase
from django.urls import reverse

from .avanco import descendentes, pacotes
from .documentos import minhas_tarefas, quadro_vazio, validar_documento
from .models import Equipe, Membro, Pessoa, Quadro, VinculoAvanco
from .ordens_servico import carteira_vazia


def tarefa(chave, **extras):
    return {"id": chave, "grupo": "g1", "nome": chave, "pessoa": "", "status": "nao", "inicio": "", "fim": "", "prazo": ""} | extras


class EtapasTest(TestCase):
    def setUp(self):
        self.lia = Pessoa.objects.create_user("lia@example.com", "senha-de-teste-1", first_name="Lia")
        self.rui = Pessoa.objects.create_user("rui@example.com", "senha-de-teste-1", first_name="Rui")
        self.equipe = Equipe.objects.create(nome="Projetos", dono=self.lia)
        for pessoa in (self.lia, self.rui):
            Membro.objects.create(equipe=self.equipe, pessoa=pessoa)
        self.client.force_login(self.lia)

    def quadro(self, *tarefas, documento=None):
        return Quadro.objects.create(equipe=self.equipe, documento=(documento or carteira_vazia("Carteira")) | {"tarefas": list(tarefas)})

    def criar(self, quadro, chave="p", **dados):
        return self.client.post(reverse("api_etapas", args=[quadro.id, chave]), json.dumps(dados), content_type="application/json")

    def lidas(self, quadro):
        quadro.refresh_from_db()
        return {t["id"]: t for t in quadro.documento["tarefas"]}

    def test_marcos_com_peso_somam_o_percentual_do_projeto(self):
        quadro = self.quadro(tarefa("p", status="andamento", avanco=45), tarefa("outra"))
        moldes = self.client.get(reverse("api_etapas", args=[quadro.id, "p"])).json()["moldes"]
        marcos = next(m for m in moldes if m["chave"] == "marcos-medicao")
        self.assertEqual(sum(p["peso"] for p in marcos["passos"]), 100)
        resposta = self.criar(quadro, molde="marcos-medicao", situacoes=["feita", "feita", "", "", "", "", ""],
                              pessoas={"projetista": str(self.rui.id)})
        self.assertEqual(resposta.status_code, 200, resposta.content)
        lidas = self.lidas(quadro)
        self.assertEqual([t["id"] for t in quadro.documento["tarefas"]], ["p", *resposta.json()["criadas"], "outra"])
        etapas = [lidas[c] for c in resposta.json()["criadas"]]
        self.assertEqual({t["pai"] for t in etapas}, {"p"})
        self.assertEqual([t["pessoa"] == str(self.rui.id) for t in etapas], [False, True, False, True, False, True, False])
        self.assertFalse(any(t["inicio"] or t.get("predecessoras") for t in etapas))
        self.assertEqual(pacotes(quadro.documento["tarefas"])["p"].valor, 30)
        # etapa em andamento sem % vale 0: o projeto não fica N/D
        etapas[2]["status"] = "andamento"
        self.assertEqual(pacotes(quadro.documento["tarefas"])["p"].valor, 30)
        etapas[2]["status"] = "feito"
        self.assertEqual(pacotes(quadro.documento["tarefas"])["p"].valor, 60)
        self.assertEqual(lidas["p"]["avanco"], 45)  # volta a valer se as etapas forem retiradas

    def test_projeto_agrupa_fases_e_encadeia_dias_uteis(self):
        quadro = self.quadro(tarefa("p"))
        passos = 19
        resposta = self.criar(quadro, molde="projeto-engenharia", inicio="2027-01-04", situacoes=["feita", *[""] * (passos - 2), "fora"])
        self.assertEqual(resposta.status_code, 200, resposta.content)
        lidas, criadas = self.lidas(quadro), resposta.json()["criadas"]
        diretas = [lidas[c] for c in criadas if lidas[c]["pai"] == "p"]
        self.assertEqual([t["nome"] for t in diretas], ["Levantamento de campo", "Engenharia conceitual", "Engenharia detalhada"])
        self.assertEqual(len(criadas), passos - 1 + 2)
        folhas = [lidas[c] for c in criadas if lidas[c].get("dias")]
        self.assertEqual((folhas[0]["status"], folhas[0]["inicio"]), ("feito", ""))
        self.assertEqual((folhas[1]["inicio"], folhas[1]["fim"]), ("2027-01-04", "2027-01-08"))
        self.assertNotIn("predecessoras", folhas[1])
        self.assertEqual(folhas[2]["predecessoras"], [folhas[1]["id"]])
        self.assertEqual(folhas[2]["inicio"], "2027-01-11")
        self.assertEqual((lidas["p"]["inicio"], lidas["p"]["fim"]), ("2027-01-04", folhas[-1]["fim"]))
        # o quadro não usava duração: ela entra oculta, sem reexibir as colunas que já estavam ocultas
        tabela = quadro.documento["layout"]["abas"][0]
        self.assertIn("dias", tabela["ocultas"])
        self.assertIn("complexidade", tabela["ocultas"])
        validar_documento(quadro.documento, {str(self.lia.id), str(self.rui.id)})

    def test_varios_moldes_no_mesmo_projeto_cada_um_no_seu_subitem(self):
        quadro = self.quadro(tarefa("p"), tarefa("outra"))
        for molde, nome in (("projeto-mecanico", "Projeto  mecânico "), ("projeto-eletrico", "Projeto elétrico")):
            self.assertEqual(self.criar(quadro, molde=molde, pacote=nome, inicio="2027-01-04").status_code, 200)
        lidas = self.lidas(quadro)
        self.assertEqual([t["nome"] for t in lidas.values() if t.get("pai") == "p"], ["Projeto mecânico", "Projeto elétrico"])
        for pacote in [t["id"] for t in lidas.values() if t.get("pai") == "p"]:
            self.assertGreater(len(descendentes(quadro.documento["tarefas"], pacote)), 3)
        self.assertEqual(quadro.documento["tarefas"][-1]["id"], "outra")
        validar_documento(quadro.documento, {str(self.lia.id), str(self.rui.id)})
        self.assertEqual(self.criar(quadro, molde="projeto-civil", pacote="x" * 121).status_code, 400)
        self.assertEqual(self.criar(quadro, molde="projeto-civil", pacote=["x"]).status_code, 400)

    def test_o_prazo_original_nao_muda_com_as_etapas(self):
        combinado = {"inicio": "2027-01-04", "fim": "2027-06-30", "prazo": "2027-06-30"}
        quadro = self.quadro(tarefa("p", **combinado), tarefa("s", pai="p", **combinado))
        self.assertEqual(self.criar(quadro, "s", molde="projeto-mecanico", inicio="2027-01-04", pacote="Mecânico").status_code, 200)
        lidas = self.lidas(quadro)
        self.assertEqual({lidas[i]["prazo"] for i in "ps"}, {"2027-06-30"})
        self.assertTrue(all(lidas[i]["fim"] < "2027-06-30" for i in "ps"))

    def test_destinos_do_molde(self):
        origem = self.quadro(tarefa("x", nome="Origem"))
        documento = carteira_vazia("Carteira")
        documento["titulo"] = "Obras do pátio"
        codigo = next(c["id"] for c in documento["layout"]["colunas"] if c.get("chave"))
        fundo = [tarefa("n1"), *(tarefa(f"n{i}", pai=f"n{i - 1}") for i in range(2, 7))]
        quadro = self.quadro(tarefa("p", nome="Suporte da bomba", campos={codigo: "T0042"}), tarefa("s", nome="Bomba reserva", pai="p"),
                             tarefa("fim", nome="Bomba antiga", status="feito"), tarefa("ligada", nome="Bomba ligada"), *fundo, documento=documento)
        VinculoAvanco.objects.create(quadro=quadro, tarefa_id="ligada", origem=origem, origem_tarefa_id="x")
        url = reverse("api_destinos_molde", args=[self.equipe.id])
        ler = lambda q="": [t["id"] for t in self.client.get(url, {"q": q}).json()["tarefas"]]
        self.assertEqual(set(ler()), {"p", "n1", "x"})  # só as principais, em aberto e com % próprio
        self.assertEqual(ler("bomba"), ["s", "p"])
        self.assertEqual(ler("t0042"), ["p"])
        self.assertEqual(set(ler("obras")), {"p", "n1"})
        self.assertNotIn("n6", ler("n"))  # no último nível não cabe mais nada
        linha = self.client.get(url, {"q": "reserva"}).json()["tarefas"][0]
        self.assertEqual((linha["dentro_de"], linha["quadro"], linha["url"]), ("Suporte da bomba", "Obras do pátio", reverse("quadro", args=[quadro.id])))
        self.assertEqual({c["nome"] for c in self.client.get(url, {"q": "nada disso"}).json()["carteiras"]}, {"Carteira", "Obras do pátio"})
        self.assertContains(self.client.get(reverse("moldes", args=[self.equipe.id])), "Adicionar a um projeto")
        self.client.force_login(self.rui)
        self.assertEqual(self.client.get(url).status_code, 403)
        self.assertNotContains(self.client.get(reverse("moldes", args=[self.equipe.id])), "Adicionar a um projeto")
        self.client.force_login(Pessoa.objects.create_user("fora@example.com", "senha-de-teste-1", first_name="Fora"))
        self.assertEqual(self.client.get(url).status_code, 404)

    def test_etapa_feita_usa_a_etiqueta_que_conclui_no_quadro(self):
        documento = carteira_vazia("Carteira")
        status = next(c for c in documento["layout"]["colunas"] if c["id"] == "status")
        status["concluidos"] = ["aprovacao"]
        quadro = self.quadro(tarefa("p"), documento=documento)
        criadas = self.criar(quadro, molde="marcos-medicao", situacoes=["feita", *["fora"] * 6]).json()["criadas"]
        etapa = self.lidas(quadro)[criadas[0]]
        self.assertEqual((etapa["status"], etapa["campos"]["status"]), ("feito", "aprovacao"))

    def test_recusas_nao_mudam_o_quadro(self):
        origem = self.quadro(tarefa("x"))
        fundo = [tarefa("n1"), *(tarefa(f"n{i}", pai=f"n{i - 1}") for i in range(2, 7))]
        quadro = self.quadro(tarefa("p"), tarefa("fim", status="feito"), tarefa("ligada"), *fundo)
        VinculoAvanco.objects.create(quadro=quadro, tarefa_id="ligada", origem=origem, origem_tarefa_id="x")
        antes = quadro.documento
        for chave, dados in (
            ("p", {"molde": "nao-existe"}), ("p", {}), ("fim", {"molde": "marcos-medicao"}), ("ligada", {"molde": "marcos-medicao"}),
            ("n6", {"molde": "marcos-medicao"}), ("n5", {"molde": "projeto-engenharia"}),
            ("p", {"molde": "marcos-medicao", "situacoes": ["feita"]}), ("p", {"molde": "marcos-medicao", "situacoes": ["fora"] * 7}),
            ("p", {"molde": "marcos-medicao", "pessoas": {"projetista": "ninguem"}}), ("p", {"molde": "marcos-medicao", "inicio": "ontem"}),
            ("p", {"molde": "marcos-medicao", "inicio": "9999-12-31"}),
        ):
            with self.subTest(chave=chave, dados=dados):
                self.assertEqual(self.criar(quadro, chave, **dados).status_code, 400)
        self.assertEqual(self.criar(quadro, "sumiu", molde="marcos-medicao").status_code, 404)
        self.client.force_login(self.rui)  # quem só executa não monta as etapas
        self.assertEqual(self.criar(quadro, molde="marcos-medicao").status_code, 403)
        quadro.refresh_from_db()
        self.assertEqual(quadro.documento, antes)

    def test_molde_da_equipe_guarda_o_peso(self):
        dados = {"nome": "Meu molde", "operacao": "7a1c7a1e-0000-4000-8000-000000000001", "revisao": "0",
                 "passos-TOTAL_FORMS": "2", "passos-INITIAL_FORMS": "0", "passos-MIN_NUM_FORMS": "1", "passos-MAX_NUM_FORMS": "100"}
        for i, (nome, peso) in enumerate((("Desenho", "70"), ("Entrega", ""))):
            dados |= {f"passos-{i}-fase": "F", f"passos-{i}-nome": nome, f"passos-{i}-cargo": "", f"passos-{i}-dias": "2",
                      f"passos-{i}-peso": peso, f"passos-{i}-ORDER": str(i + 1)}
        self.assertEqual(self.client.post(reverse("novo_molde", args=[self.equipe.id]), dados).status_code, 302)
        self.assertEqual(self.equipe.moldes.get().passos, [
            {"fase": "F", "nome": "Desenho", "cargo": "", "dias": 2, "peso": 70}, {"fase": "F", "nome": "Entrega", "cargo": "", "dias": 2}])


class AbaMinhasTarefasTest(TestCase):
    def test_migracao_acrescenta_uma_vez_e_o_quadro_continua_valido(self):
        equipe = Equipe.objects.create(nome="E", dono=Pessoa.objects.create_user("a@example.com", "senha-de-teste-1", first_name="A"))
        antigo = carteira_vazia("Antigo")
        antigo["layout"]["abas"] = [a for a in antigo["layout"]["abas"] if a["id"] != "minhas"]
        com_layout = Quadro.objects.create(equipe=equipe, documento=antigo)
        sem_layout = Quadro.objects.create(equipe=equipe, documento=quadro_vazio("Simples"))
        migracao = import_module("orbita.migrations.0033_aba_minhas_tarefas")
        for _ in range(2):
            migracao.acrescentar(apps, None)
        com_layout.refresh_from_db()
        sem_layout.refresh_from_db()
        self.assertEqual([a["id"] for a in com_layout.documento["layout"]["abas"]], ["tabela", "minhas", "farol", "gantt", "kanban"])
        self.assertEqual(com_layout.documento["layout"]["abas"][1], minhas_tarefas())
        self.assertNotIn("layout", sem_layout.documento)
        self.assertEqual(validar_documento(com_layout.documento, set())["layout"]["abas"][1], minhas_tarefas())
