import json
from datetime import timedelta
from unittest.mock import patch

from django.test import Client, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from .capacidade import criar_periodos, remover_periodos
from .documentos import quadro_vazio
from .models import Equipe, Membro, Pessoa, Quadro
from .tests import HASHERS, SENHA, gravar, mudar_equipe


def t(chave, **extra):
    return {"id": chave, "grupo": "g1", "nome": chave.upper(), "pessoa": "", "status": "nao",
            "inicio": "", "fim": "", "prazo": "", **extra}


@override_settings(PASSWORD_HASHERS=HASHERS)
class HistoricoTestes(TestCase):
    """O que as telas Atividade e Histórico de alterações recebem: uma linha por gravação, com o antes e o depois."""

    def setUp(self):
        self.dono = Pessoa.objects.create_user("dono@example.com", SENHA, first_name="Dono")
        self.rui = Pessoa.objects.create_user("rui@example.com", SENHA, first_name="Rui")
        self.equipe = Equipe.objects.create(dono=self.dono, nome="Engenharia")
        for pessoa in (self.dono, self.rui):
            Membro.objects.create(equipe=self.equipe, pessoa=pessoa)
        self.client.force_login(self.dono)
        self.membro = Client()
        self.membro.force_login(self.rui)
        self.url = reverse("api_atividade", args=[self.equipe.id])

    def quadro(self, *tarefas, titulo="Galpão", **extra):
        documento = quadro_vazio(titulo) | {"tarefas": list(tarefas)} | extra
        documento["grupos"] = [documento["grupos"][0] | {"id": "g1", "nome": "Projeto"}, documento["grupos"][0] | {"id": "g2", "nome": "Obra"}]
        return Quadro.objects.create(equipe=self.equipe, documento=documento)

    def salvar(self, quadro, tarefas, cliente=None):
        resposta = gravar(cliente or self.client, quadro, quadro.documento | {"tarefas": tarefas}, quadro.revisao)
        self.assertEqual(resposta.status_code, 200, resposta.content)
        quadro.refresh_from_db()

    def editar(self, quadro, chaves, cliente=None, **campos):
        """Muda os mesmos campos em uma ou mais tarefas, em uma gravação só."""
        self.salvar(quadro, [x | campos if x["id"] in chaves.split() else x for x in quadro.documento["tarefas"]], cliente)

    def ler(self, cliente=None, **filtros):
        resposta = (cliente or self.client).get(self.url, filtros)
        self.assertEqual(resposta.status_code, 200, resposta.content)
        return resposta.json()

    def itens(self, cliente=None, **filtros):
        return [evento for lote in self.ler(cliente, **filtros)["lotes"] for evento in lote["eventos"]]

    def linhas(self, **filtros):
        """O que mudou no registro mais novo, por nome do campo."""
        return {linha.pop("nome"): linha for linha in self.itens(**filtros)[0]["mudancas"]}

    # ------------------------------------------------------------ uma linha por gravação
    def test_cada_gravacao_e_um_lote_e_o_grande_vem_resumido(self):
        quadro = self.quadro(*(t(x, status="andamento") for x in "abcd"), t("e"))
        self.editar(quadro, "a", status="feito")
        lote, = self.ler()["lotes"]
        self.assertEqual((lote["n"], "resumo" in lote, lote["autor"]["nome"]), (1, False, "Dono"))
        self.assertEqual(lote["eventos"][0]["mudancas"], [{
            "campo": "status", "nome": "Status", "antes": {"nome": "Em andamento", "cor": "var(--st-andamento)"},
            "depois": {"nome": "Feito", "cor": "var(--st-feito)"}}])

        self.editar(quadro, "a b c d", status="parado")
        lote = self.ler()["lotes"][0]
        self.assertEqual((lote["n"], lote["resumo"], lote["quadro_nome"]), (4, "4 tarefas alteradas", "Galpão"))
        self.assertEqual([e["nome"] for e in lote["eventos"]], ["A", "B", "C", "D"])
        # o depois é igual em todas; o antes, que varia, fica na linha de cada uma
        self.assertEqual(lote["comum"], [{"campo": "status", "nome": "Status", "depois": {"nome": "Parado", "cor": "var(--st-parado)"}}])

        self.salvar(quadro, [x | {"nome": x["nome"] * 2} if x["id"] in "bcd" else x for x in quadro.documento["tarefas"][1:]] + [t("f")])
        lote = self.ler()["lotes"][0]
        self.assertEqual((lote["resumo"], lote["comum"]), ("1 tarefa criada · 3 tarefas alteradas · 1 tarefa excluída", []))

    def test_a_ordem_do_quadro_so_aparece_quando_e_tudo_o_que_mudou(self):
        quadro = self.quadro(t("a"), t("b"), t("c"))
        a, b, c = quadro.documento["tarefas"]
        self.salvar(quadro, [b, c, a | {"grupo": "g2"}])
        self.assertEqual(self.equipe.eventos.count(), 2)
        lote, = self.ler()["lotes"]
        self.assertEqual((lote["n"], lote["eventos"][0]["nome"]), (1, "A"))
        self.assertEqual(lote["eventos"][0]["mudancas"], [{"campo": "grupo", "nome": "Grupo", "antes": "Projeto", "depois": "Obra"}])

        b, c, a = quadro.documento["tarefas"]
        self.salvar(quadro, [c, b, a])
        self.assertEqual(self.linhas(), {"Ordem das tarefas": {"campo": "ordem_tarefas", "texto": "B mudou de lugar"}})

    def test_feriados_incluidos_de_uma_vez_formam_um_lote(self):
        itens = [{"nome": f"Feriado {dia}", "inicio": f"2027-02-0{dia}", "fim": f"2027-02-0{dia}"} for dia in range(1, 6)]
        ids = criar_periodos(self.equipe, self.dono, {"itens": itens})
        remover_periodos(self.equipe, self.dono, {"ids": ids})
        self.assertEqual([lote["resumo"] for lote in self.ler(tudo=1)["lotes"]],
                         ["5 feriados e folgas excluídos", "5 feriados e folgas criados"])

    @patch.multiple("orbita.historico", LOTES=2, POR_LOTE=3, RESTO=2)
    def test_paginas_novidades_e_o_resto_de_um_lote(self):
        quadro = self.quadro(*(t(f"t{i}") for i in range(7)))
        self.editar(quadro, "t0 t1 t2 t3 t4 t5 t6", avanco=50)
        for status in ("andamento", "parado", "feito"):
            self.editar(quadro, "t0", status=status)
        pagina = self.ler()
        self.assertEqual((len(pagina["lotes"]), pagina["mais"], pagina["total"]), (2, True, 10))
        self.assertEqual(pagina["ultimo"], pagina["lotes"][0]["id"])

        resto = self.ler(ate=pagina["lotes"][-1]["id"])
        self.assertEqual((resto["mais"], [lote["n"] for lote in resto["lotes"]]), (False, [1, 7]))
        grande = resto["lotes"][-1]
        self.assertEqual((grande["resumo"], len(grande["eventos"])), ("7 tarefas alteradas", 3))
        vistos = [e["nome"] for e in grande["eventos"]]
        apos, mais = grande["eventos"][-1]["id"], True
        while mais:
            parte = self.ler(lote=grande["id"], apos=apos)
            vistos += [e["nome"] for e in parte["eventos"]]
            apos, mais = parte["eventos"][-1]["id"], parte["mais"]
        self.assertEqual(vistos, [f"T{i}" for i in range(7)])

        self.assertEqual(self.ler(depois=pagina["ultimo"])["lotes"], [])
        self.editar(quadro, "t1", status="feito", cliente=self.membro)
        nova, = self.ler(depois=pagina["ultimo"])["lotes"]
        self.assertEqual((nova["autor"]["nome"], nova["eventos"][0]["nome"]), ("Rui", "T1"))
        self.assertEqual(self.ler(ate=999999), {"lotes": [], "mais": False})

        tarefas = quadro.documento["tarefas"]
        self.salvar(quadro, [])
        self.salvar(quadro, tarefas)
        self.assertEqual([lote["resumo"] for lote in self.ler()["lotes"]], ["7 tarefas restauradas", "7 tarefas excluídas"])

    # ------------------------------------------------------------ filtros
    def test_filtros(self):
        quadro = self.quadro(t("a", nome="Memória de cálculo"), t("b", nome="Vistoria", pessoa=str(self.rui.id)))
        outro = self.quadro(t("a", nome="Fundação"), titulo="Ponte")
        self.editar(quadro, "a", status="feito")
        self.editar(quadro, "b", prazo="2026-12-30", nome="Vistoria final")
        self.editar(outro, "a", avanco=10, cliente=self.membro)

        def nomes(**filtros):
            return [e["nome"] for e in self.itens(**filtros)]
        self.assertEqual(nomes(), ["Fundação", "Vistoria final", "Memória de cálculo"])
        self.assertEqual(nomes(busca="  MEMORIA   calculo "), ["Memória de cálculo"])  # sem acento, em qualquer ordem
        self.assertEqual(nomes(busca="ponte"), ["Fundação"])
        self.assertEqual(nomes(busca="50% (a+b)"), [])
        self.assertEqual(nomes(quadro=quadro.id), ["Vistoria final", "Memória de cálculo"])
        self.assertEqual(nomes(acao="status"), ["Memória de cálculo"])
        self.assertEqual(nomes(acao="datas,avanco"), ["Fundação", "Vistoria final"])
        self.assertEqual(nomes(acao="criacao"), [])
        self.assertEqual(nomes(objeto="quadro"), [])
        # na Atividade, a pessoa que mudou ou a que é responsável; no Histórico, só quem mudou
        self.assertEqual(nomes(pessoa=self.rui.id), ["Fundação", "Vistoria final"])
        self.assertEqual(nomes(tudo=1, autor=self.rui.id), ["Fundação"])

        hoje = timezone.localdate()
        self.assertEqual(len(nomes(inicio=hoje.isoformat(), fim=hoje.isoformat())), 3)
        self.equipe.eventos.filter(alvo_nome="Fundação").update(ocorrido_em=timezone.now() - timedelta(days=3))
        self.assertEqual(nomes(fim=(hoje - timedelta(days=1)).isoformat()), ["Fundação"])
        self.assertEqual([lote["dia"] for lote in self.ler()["lotes"]],
                         [hoje.isoformat()] * 2 + [(hoje - timedelta(days=3)).isoformat()])

    def test_pedido_invalido_nao_vira_erro_do_servidor(self):
        invalidos = (
            {"quadro": "x"}, {"pessoa": "1"}, {"acao": "aceitacao"}, {"acao": "tudo"}, {"objeto": "convite"}, {"inicio": "2026-13-01"},
            {"inicio": "0001-01-01"}, {"inicio": "2026-02-01", "fim": "2026-01-01"}, {"ate": "x"}, {"ate": "9" * 30}, {"ate": "²"},
            {"depois": "-1"}, {"lote": "1"}, {"lote": "1", "apos": ""}, {"objeto": ",".join(["tarefa"] * 61)},
        )
        for pedido in invalidos:
            with self.subTest(pedido=pedido):
                resposta = self.client.get(self.url, pedido)
                self.assertEqual(resposta.status_code, 400)
                self.assertTrue(resposta.json()["erro"])
        self.assertEqual(self.ler(busca="\x00 " + "palavra " * 400)["lotes"], [])

    def test_a_tela_abre_com_os_filtros_do_endereco(self):
        quadro = self.quadro(t("a"), t("b"))
        self.editar(quadro, "a", status="feito")
        self.editar(quadro, "b", prazo="2026-12-30")
        for nome, pessoa in (("atividade", "pessoa"), ("auditoria", "autor")):
            url = reverse(nome, args=[self.equipe.id])
            dados = self.client.get(url, {"acao": "status", "quadro": quadro.id, pessoa: self.dono.id}).context["dados"]
            self.assertEqual((dados["total"], dados["lotes"][0]["eventos"][0]["nome"]), (1, "A"))
            self.assertEqual((dados["filtros"]["quadro"], dados["filtros"]["pessoa"]), ([quadro.id], [self.dono.id]))
            # o que não existe mais sai do filtro; um endereço estragado abre a lista inteira
            self.assertEqual(self.client.get(url, {"quadro": self.equipe.id}).context["dados"]["filtros"]["quadro"], [])
            self.assertEqual(self.client.get(url, {"acao": "status", "fim": "ontem"}).context["dados"]["total"], 2)
            self.assertEqual(self.client.get(url).context["dados"]["eu"], str(self.dono.id))

    # ------------------------------------------------------------ quem pode ver
    def test_quem_nao_administra_so_ve_o_trabalho(self):
        quadro = self.quadro(t("a"))
        self.editar(quadro, "a", status="feito")
        mudar_equipe(self.client, self.equipe, "convidar", email="reservado@example.com")
        resposta = self.membro.get(self.url, {"opcoes": 1})
        self.assertNotContains(resposta, "@example.com")
        dados = resposta.json()
        self.assertEqual(dados["total"], 1)
        self.assertEqual({o["id"] for o in dados["objetos"]}, {"tarefa", "grupo", "quadro", "arquivo", "molde"})
        self.assertNotIn("aceitacao", {a["id"] for a in dados["acoes"]})
        self.assertEqual([(p["nome"], p["nota"]) for p in dados["pessoas"]], [("Dono", ""), ("Rui", "")])
        self.assertEqual(self.membro.get(self.url, {"tudo": 1}).status_code, 404)
        self.assertEqual(self.membro.get(reverse("auditoria", args=[self.equipe.id])).status_code, 404)
        pagina = self.membro.get(reverse("atividade", args=[self.equipe.id]))
        self.assertNotContains(pagina, reverse("auditoria", args=[self.equipe.id]))
        self.assertNotIn("@example.com", json.dumps(pagina.context["dados"], default=str))

        completo = self.ler(tudo=1, opcoes=1)
        self.assertEqual({e["tipo"] for lote in completo["lotes"] for e in lote["eventos"]}, {"Tarefa", "Convite"})
        self.assertEqual((completo["lotes"][0]["autor"]["email"], completo["pessoas"][0]["nota"]), ("dono@example.com",) * 2)

    def test_so_a_equipe_le_a_propria_atividade(self):
        fora = Pessoa.objects.create_user("fora@example.com", SENHA, first_name="Fora")
        outra = Equipe.objects.create(dono=fora, nome="Outra")
        Membro.objects.create(equipe=outra, pessoa=fora)
        visitante = Client()
        self.assertEqual(visitante.get(self.url).status_code, 401)
        visitante.force_login(fora)
        for rota in ("api_atividade", "atividade", "auditoria"):
            self.assertEqual(visitante.get(reverse(rota, args=[self.equipe.id])).status_code, 404)
        # o registro de outra equipe não serve de marco
        quadro = self.quadro(t("a"))
        self.editar(quadro, "a", status="feito")
        evento = self.equipe.eventos.get()
        url = reverse("api_atividade", args=[outra.id])
        self.assertEqual(visitante.get(url, {"lote": evento.id, "apos": 0}).json(), {"eventos": [], "mais": False})
        self.assertEqual(visitante.get(url, {"ate": evento.id}).json(), {"lotes": [], "mais": False})

    # ------------------------------------------------------------ como cada valor aparece
    def test_valores_das_tarefas(self):
        quadro = self.quadro(t("a", inicio="2026-12-01", fim="2026-12-04"), t("b"), layout={"colunas": [
            {"id": "status", "tipo": "status", "nome": "Status", "opcoes": ["Entregue", "Fazendo", "Travado", "A fazer"]},
            {"id": "c1", "tipo": "numero", "nome": "Peso (t)"}, {"id": "c2", "tipo": "check", "nome": "Conferido"},
        ], "abas": [{"id": "tabela", "tipo": "tabela", "nome": "Quadro principal"}]})
        vazia = self.ler()
        self.assertEqual((vazia["lotes"], vazia["total"], vazia["ultimo"]), ([], 0, 0))
        self.editar(quadro, "a", inicio="2026-12-07", fim="2026-12-10")
        self.assertEqual(self.linhas(), {"Cronograma": {
            "campo": "datas", "antes": {"de": "2026-12-01", "ate": "2026-12-04"}, "depois": {"de": "2026-12-07", "ate": "2026-12-10"}}})
        self.editar(quadro, "a", fim="2026-12-11")
        self.assertEqual(self.linhas(), {"Término": {"campo": "fim", "antes": {"de": "2026-12-10"}, "depois": {"de": "2026-12-11"}}})
        self.editar(quadro, "a", status="feito")
        self.assertEqual(self.linhas()["Status"]["depois"]["nome"], "Entregue")  # a etiqueta que a equipe escolheu
        self.editar(quadro, "a", hh=12.5, avanco=40)
        self.assertEqual({nome: (m["antes"], m["depois"]) for nome, m in self.linhas().items()},
                         {"Avanço": (None, "40%"), "Horas planejadas": (None, "12,5 h")})
        rui, dono = str(self.rui.id), str(self.dono.id)
        self.editar(quadro, "a", pessoa=rui, pessoas=[rui, dono])
        self.assertEqual(self.linhas(), {"Responsáveis": {"campo": "pessoa", "mais": ["Rui", "Dono"], "menos": []}})
        self.assertEqual(self.itens()[0]["responsavel"], "")  # já está na mudança
        self.editar(quadro, "a", pessoa=dono, pessoas=[dono])
        self.assertEqual(self.linhas(), {"Responsáveis": {"campo": "pessoa", "mais": [], "menos": ["Rui"]}})
        self.editar(quadro, "a", campos={"c1": "1.5", "c2": "1"})
        self.assertEqual({nome: (m["antes"], m["depois"]) for nome, m in self.linhas().items()},
                         {"Conferido": ("Não", "Sim"), "Peso (t)": (None, "1,5")})
        self.assertEqual(self.itens()[0]["responsavel"], "Dono")

    def test_criacao_e_exclusao_mostram_so_o_que_estava_preenchido(self):
        quadro = self.quadro()
        self.salvar(quadro, [t("a", nome="Corte", prazo="2026-12-30")])
        criada = self.itens()[0]
        self.assertEqual((criada["etiqueta"], criada["nome"], criada["tarefa"]), ("Criada", "Corte", "a"))
        self.assertEqual(criada["url"], reverse("quadro", args=[quadro.id]) + "?tarefa=a&aba=campos")
        self.assertEqual(criada["mudancas"], [{"campo": "prazo", "nome": "Prazo", "valor": {"de": "2026-12-30"}},
                                              {"campo": "grupo", "nome": "Grupo", "valor": "Projeto"}])
        self.salvar(quadro, [])
        excluida = self.itens()[0]
        self.assertEqual((excluida["etiqueta"], excluida["mudancas"]), ("Excluída", criada["mudancas"]))
        self.assertNotIn("url", excluida)
        quadro.delete()
        self.assertNotIn("url_quadro", self.itens()[0])  # sem o quadro, não há link

    def test_consultas_nao_crescem_com_a_lista(self):
        quadro = self.quadro(*(t(f"t{i}") for i in range(12)))
        self.editar(quadro, "t0", status="feito")
        with self.assertNumQueries(8):
            self.ler()
        for i in range(1, 12):
            self.editar(quadro, f"t{i}", status="feito")
        with self.assertNumQueries(8):
            self.assertEqual(len(self.ler()["lotes"]), 12)
