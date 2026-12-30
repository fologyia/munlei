import uuid
from datetime import date, timedelta
from unittest.mock import patch

from django.db import connection
from django.test import Client, SimpleTestCase, TestCase, override_settings
from django.test.utils import CaptureQueriesContext
from django.urls import reverse
from django.utils import timezone

from . import afazeres
from .afazeres import faixas, grupo_de, resumo
from .documentos import quadro_vazio
from .models import Afazer, Equipe, EventoAuditoria, Membro, MudancaAfazer, Notificacao, Pessoa, Projeto, Quadro
from .test_cpm import t
from .tests import HASHERS, SENHA

QUARTA = date(2026, 12, 23)


class FaixasTestes(SimpleTestCase):
    def grupos(self, hoje):
        return {g["chave"]: g for g in faixas(hoje)}

    def test_a_semana_vai_ate_domingo_e_a_proxima_comeca_na_segunda(self):
        g = self.grupos(QUARTA)
        self.assertEqual([*g], ["atrasadas", "hoje", "amanha", "semana", "proxima", "depois", "sem"])
        self.assertEqual([g["semana"][c] for c in ("de", "ate", "cair")], ["2026-12-25", "2026-12-27", "2026-12-25"])
        self.assertEqual([g["proxima"][c] for c in ("de", "ate", "cair")], ["2026-12-28", "2027-01-03", "2026-12-28"])
        self.assertEqual(g["depois"]["cair"], "2027-01-04")
        self.assertEqual([g["sem"][c] for c in ("de", "ate", "cair")], ["", "", ""])

    def test_cada_dia_cai_em_um_grupo_so(self):
        for n in range(14):
            hoje = date(2026, 12, 21) + timedelta(n)
            grupos = faixas(hoje)
            for d in range(-10, 25):
                dia = (hoje + timedelta(d)).isoformat()
                donos = [g["chave"] for g in grupos if (g["de"] or g["ate"]) and g["de"] <= dia and (not g["ate"] or dia <= g["ate"])]
                self.assertEqual(len(donos), 1, f"{dia} em {hoje}")
            for g in grupos:  # o que é criado num grupo aparece nele
                if g["cair"]:
                    self.assertEqual(grupo_de(g["cair"], grupos), g["chave"], hoje)

    def test_no_fim_de_semana_nao_sobra_dia_para_esta_semana(self):
        self.assertNotIn("semana", self.grupos(date(2026, 12, 26)))
        domingo = self.grupos(date(2026, 12, 27))
        self.assertNotIn("semana", domingo)
        self.assertEqual(domingo["proxima"]["de"], "2026-12-29")  # segunda já é "Amanhã"


@override_settings(PASSWORD_HASHERS=HASHERS)
class AfazeresTestes(TestCase):
    def setUp(self):
        self.ana = Pessoa.objects.create_user("ana@example.com", SENHA, first_name="Ana")
        self.rui = Pessoa.objects.create_user("rui@example.com", SENHA, first_name="Rui")
        self.equipe = Equipe.objects.create(nome="Engenharia", dono=self.rui)
        Membro.objects.bulk_create([Membro(equipe=self.equipe, pessoa=p) for p in (self.ana, self.rui)])
        self.client.force_login(self.ana)
        self.do_rui = Client()
        self.do_rui.force_login(self.rui)
        self.url = reverse("api_afazeres")

    def enviar(self, *itens, cliente=None):
        return (cliente or self.client).post(self.url, {"itens": list(itens)}, content_type="application/json")

    def novo(self, titulo="Ligar para o fornecedor", **campos):
        chave = str(uuid.uuid4())
        self.assertEqual(self.enviar({"id": chave, "novo": True, "titulo": titulo, **campos}).status_code, 200)
        return chave

    def itens(self, cliente=None):
        return {i["id"]: i for i in (cliente or self.client).get(self.url).json()["itens"]}

    def criar_quadro(self, nome, tarefas, colunas=(), equipe=None, projeto=None):
        documento = quadro_vazio(nome) | {"tarefas": tarefas} | ({"layout": {"colunas": list(colunas)}} if colunas else {})
        return Quadro.objects.create(equipe=equipe or self.equipe, documento=documento, projeto=projeto)

    # ------------------------------------------------------------ itens pessoais
    def test_exige_entrar(self):
        visita = Client()
        self.assertEqual(visita.get(self.url).status_code, 401)
        self.assertEqual(self.enviar({"id": str(uuid.uuid4()), "novo": True, "titulo": "X"}, cliente=visita).status_code, 401)
        self.assertRedirects(visita.get(reverse("afazeres")), f"{reverse('entrar')}?next={reverse('afazeres')}")
        self.assertFalse(Afazer.objects.exists())

    def test_cria_muda_conclui_reabre_e_exclui(self):
        chave = self.novo("  Reunião   de projeto ", tipo="reuniao", prioridade="alta", data="2026-12-23", hora="14:30")
        self.assertEqual(self.itens()[chave], {
            "origem": "pessoal", "id": chave, "titulo": "Reunião de projeto", "tipo": "reuniao", "prioridade": "alta",
            "status": "nao", "data": "2026-12-23", "hora": "14:30", "notas": "", "repete": "",
        })
        self.enviar({"id": chave, "status": "feito"})
        item = Afazer.objects.get(id=chave)
        self.assertTrue(item.concluido_em)
        self.assertEqual(item.titulo, "Reunião de projeto")  # só o campo enviado muda
        self.enviar({"id": chave, "status": "andamento", "prioridade": ""})
        item.refresh_from_db()
        self.assertEqual((item.concluido_em, item.prioridade), (None, ""))
        self.assertEqual(self.enviar({"id": chave, "excluir": True}).json(), {"itens": []})
        self.assertFalse(self.itens())

    def registro(self, chave, cliente=None):
        return (cliente or self.client).get(self.url, {"registro": chave})

    def test_registro_mostra_a_criacao_e_cada_mudanca(self):
        chave = self.novo(data="2026-12-23")
        criado = Afazer.objects.get(id=chave).criado_em
        self.assertEqual(self.registro(chave).json(), {"criado_em": criado.isoformat(timespec="milliseconds").replace("+00:00", "Z"), "mudancas": []})
        self.enviar({"id": chave, "status": "andamento", "hora": "14:30"})
        self.enviar({"id": chave, "status": "andamento"})  # nada mudou
        self.enviar({"id": chave, "data": ""})
        dados = self.registro(chave).json()["mudancas"]
        self.assertEqual([m["mudancas"] for m in dados], [{"data": ["2026-12-23", ""], "hora": ["14:30", ""]}, {"status": ["nao", "andamento"], "hora": ["", "14:30"]}])
        self.assertTrue(all(m["em"] for m in dados))
        for resposta in (self.registro(chave, self.do_rui), self.registro("x"), self.registro(str(uuid.uuid4()))):
            self.assertEqual(resposta.status_code, 404)

    def test_desfazer_a_exclusao_mantem_a_criacao_e_o_registro(self):
        chave = self.novo()
        antigo = timezone.now() - timedelta(days=9)
        Afazer.objects.filter(id=chave).update(criado_em=antigo)
        self.enviar({"id": chave, "prioridade": "alta"})
        self.enviar({"id": chave, "excluir": True})
        self.assertEqual(self.registro(chave).status_code, 404)
        self.enviar({"id": chave, "novo": True, "titulo": "Ligar"})
        self.assertEqual(Afazer.objects.get(id=chave).criado_em, antigo)
        self.assertEqual([m["tipo"] for m in self.registro(chave).json()["mudancas"]], ["restauracao", "alteracao"])
        # o registro do que foi excluído de vez sai depois de um dia; o de quem voltou fica
        self.enviar({"id": (outro := self.novo()), "excluir": True})
        MudancaAfazer.objects.update(em=timezone.now() - timedelta(days=2))
        self.enviar({"id": self.novo(), "excluir": True})
        self.assertFalse(MudancaAfazer.objects.filter(afazer=outro).exists())
        self.assertEqual(len(self.registro(chave).json()["mudancas"]), 2)

    def test_repetir_um_envio_nao_duplica_nem_falha(self):
        pedido = {"id": str(uuid.uuid4()), "novo": True, "titulo": "Conferir medidas"}
        for _ in range(2):
            self.assertEqual(self.enviar(pedido).status_code, 200)
        self.assertEqual(Afazer.objects.count(), 1)
        for _ in range(2):
            self.assertEqual(self.enviar({"id": pedido["id"], "excluir": True}).status_code, 200)
        self.enviar(pedido)  # desfazer a exclusão
        self.assertEqual([*self.itens()], [pedido["id"]])

    def test_so_a_propria_pessoa_le_e_muda(self):
        chave = self.novo("Assunto particular", notas="Segredo")
        # Rui é quem administra a equipe, e mesmo assim não vê nem altera
        self.assertFalse(self.itens(self.do_rui))
        self.assertNotContains(self.do_rui.get(reverse("afazeres")), "Assunto particular")
        self.assertNotContains(self.do_rui.get(self.url, {"resumo": 1}), "Assunto particular")
        for pedido in ({"titulo": "Outro"}, {"excluir": True}, {"novo": True, "titulo": "Meu"}):
            self.assertEqual(self.enviar({"id": chave, **pedido}, cliente=self.do_rui).status_code, 404)
        item = Afazer.objects.get()
        self.assertEqual((item.pessoa, item.titulo), (self.ana, "Assunto particular"))

    def test_nada_aparece_para_a_equipe(self):
        self.novo("Assunto particular", data=timezone.localdate().isoformat())
        self.assertFalse(EventoAuditoria.objects.exists() or Notificacao.objects.exists())
        for cliente in (self.client, self.do_rui):
            self.assertNotContains(cliente.get(reverse("api_busca"), {"q": "particular"}), "Assunto particular")
            self.assertNotContains(cliente.get(reverse("api_agenda", args=[self.equipe.id])), "Assunto particular")

    def test_recusa_dados_invalidos_sem_gravar_nada(self):
        chave, outra = self.novo(data="2026-12-23", hora="09:00"), str(uuid.uuid4())
        for campos in (
            {"titulo": ""}, {"titulo": "   "}, {"titulo": "x" * 201}, {"tipo": "festa"}, {"prioridade": "max"}, {"status": "cancelado"},
            {"data": "2026-02-30"}, {"data": "0001-01-01"}, {"hora": "25:00"}, {"notas": "x" * 2001}, {"titulo": None}, {"titulo": ["a"]},
            {"pessoa": str(self.rui.id)}, {"concluido_em": ""}, {"data": "", "hora": "10:00"},
        ):
            with self.subTest(campos):
                resposta = self.enviar({"id": outra, "novo": True, "titulo": "Entra junto"}, {"id": chave, **campos})
                self.assertEqual(resposta.status_code, 400)
                self.assertTrue(resposta.json()["erro"])
        self.assertEqual([*self.itens()], [chave])
        for corpo in ({}, {"itens": []}, {"itens": "x"}, {"itens": [1]}, {"itens": [{"id": "x"}]}, {"itens": [{"titulo": "sem id"}]},
                      {"itens": [{"id": str(uuid.uuid4()), "novo": True, "titulo": "a"}] * 201}):
            self.assertEqual(self.client.post(self.url, corpo, content_type="application/json").status_code, 400, corpo)
        self.assertEqual(self.enviar({"id": outra, "titulo": "Não existe"}).status_code, 404)

    def test_tirar_o_dia_tira_o_horario(self):
        chave = self.novo(data="2026-12-23", hora="09:00")
        self.assertEqual(self.enviar({"id": chave, "data": ""}).status_code, 200)
        self.assertEqual((self.itens()[chave]["data"], self.itens()[chave]["hora"]), ("", ""))

    def test_concluidos_ficam_por_trinta_dias(self):
        recente, antigo = self.novo("Recente", status="feito"), self.novo("Antigo", status="feito")
        Afazer.objects.filter(id=antigo).update(concluido_em=timezone.now() - timedelta(days=31))
        self.assertEqual([*self.itens()], [recente])

    def test_ha_um_limite_de_itens_abertos(self):
        with patch.object(afazeres, "MAX_ABERTOS", 2):
            self.novo("Um"), self.novo("Dois"), self.novo("Feito", status="feito")
            resposta = self.enviar({"id": str(uuid.uuid4()), "novo": True, "titulo": "Três"})
            self.assertEqual(resposta.status_code, 400)
        self.assertEqual(Afazer.objects.count(), 3)

    # ------------------------------------------------------------ o que vem dos quadros e projetos
    def test_traz_as_tarefas_que_estao_comigo(self):
        ana, rui = str(self.ana.id), str(self.rui.id)
        hoje = timezone.localdate()
        colunas = [{"id": "os", "nome": "OS", "tipo": "texto", "chave": True},
                   {"id": "p", "nome": "Prioridade", "tipo": "prioridade", "opcoes": ["Já", "Logo", "Depois", "Um dia"]}]
        quadro = self.criar_quadro("Galpão", [
            t("a", "2026-12-07", "2026-12-08", pessoa=ana, prazo="2026-12-10", campos={"os": "OS-7", "p": "Alta"}),
            t("b", "2026-12-07", "2026-12-08", pessoa=ana, campos={"os": "8"}),
            t("c", "2026-12-07", "2026-12-08", pessoa=rui),
            t("feita", "", "", "feito", pessoa=ana, conclusao=hoje.isoformat()),
            t("antiga", "", "", "feito", pessoa=ana, conclusao=(hoje - timedelta(days=40)).isoformat()),
            t("fora", "", "", "cancelado", pessoa=ana),
        ], colunas)
        dados = self.client.get(self.url).json()
        itens = {i["id"]: i for i in dados["itens"]}
        self.assertEqual(sorted(itens), ["a", "b", "feita"])
        self.assertEqual({c: itens["a"][c] for c in ("origem", "tipo", "data", "prioridade", "codigo", "com")}, {
            "origem": "quadro", "tipo": "tarefa", "data": "2026-12-10", "prioridade": "alta", "codigo": "OS-7", "com": ""})
        self.assertEqual(itens["b"]["data"], "2026-12-08")  # sem prazo, vale o término
        self.assertEqual(itens["b"]["codigo"], "OS 8")  # o nome da coluna só entra quando o valor não o traz
        self.assertEqual(itens["a"]["url"], f"{reverse('quadro', args=[quadro.id])}?tarefa=a&aba=campos")
        self.assertEqual(dados["quadros"][0]["prioridade"], {
            "campo": "campos.p", "nomes": {"urgente": "Já", "alta": "Logo", "media": "Depois", "baixa": "Um dia"}})

    def test_resumo_aceita_prioridade_do_quadro_com_nome_e_cor(self):
        coluna = {"id": "p", "tipo": "prioridade", "nome": "Urgência", "extras": ["e_max"],
                  "opcoes": ["Urgente", "Alta", "Média", "Baixa", "Parada"], "cores": ["#667788"] * 5}
        hoje = timezone.localdate().isoformat()
        self.criar_quadro("Obra", [t("a", hoje, hoje, pessoa=str(self.ana.id), campos={"p": "e_max"})], [coluna])
        resumo = self.client.get(self.url, {"resumo": "1"}).json()
        item = next(i for g in resumo["grupos"] for i in g["itens"] if i["tarefa"] == "a")
        self.assertEqual((item["nome_prioridade"], item["cor_prioridade"]), ("Parada", "#667788"))

    def test_acompanhar_mostra_o_quadro_inteiro_so_para_quem_escolheu(self):
        rui = str(self.rui.id)
        colunas = [{"id": "farol", "nome": "Farol", "tipo": "farol"}]
        quadro = self.criar_quadro("Carteira", [
            t("os1", "", "2026-12-30", pessoa=rui), t("os2", "", "2026-12-31"), t("pai", "", ""), t("sub", "", "", pai="pai", pessoa=rui),
        ], colunas)
        self.assertFalse(self.itens())
        resposta = self.client.post(self.url, {"acompanhar": [str(quadro.id)]}, content_type="application/json").json()
        itens = {i["id"]: i for i in resposta["itens"]}
        self.assertEqual(sorted(itens), ["os1", "os2", "sub"])  # o pacote é representado pelos subitens
        self.assertEqual([itens["os1"][c] for c in ("tipo", "com", "data")], ["projeto", "com Rui", "2026-12-30"])
        self.assertEqual(itens["os2"]["com"], "sem responsável")
        self.assertTrue(resposta["quadros"][0]["acompanhado"])
        self.assertEqual(sorted(self.itens(self.do_rui)), ["os1", "sub"])  # para Rui, só as dele
        self.client.post(self.url, {"acompanhar": []}, content_type="application/json")
        self.assertFalse(self.itens())

    def test_so_quadros_das_minhas_equipes(self):
        outra = Equipe.objects.create(nome="Outra", dono=self.rui)
        Membro.objects.create(equipe=outra, pessoa=self.rui)
        alheio = self.criar_quadro("Sigiloso", [t("x", "", "2026-12-30", pessoa=str(self.ana.id))], equipe=outra)
        meu = self.criar_quadro("Galpão", [t("y", "", "2026-12-30", pessoa=str(self.rui.id))])
        resposta = self.client.post(self.url, {"acompanhar": [str(alheio.id), str(meu.id)]}, content_type="application/json")
        self.assertNotContains(resposta, "Sigiloso")
        self.assertEqual([*self.itens()], ["y"])
        for corpo in ({"acompanhar": "x"}, {"acompanhar": [1]}, {"acompanhar": None}):
            self.assertEqual(self.client.post(self.url, corpo, content_type="application/json").status_code, 400)
        self.equipe.membros.get(pessoa=self.ana).delete()  # saiu da equipe: deixa de ver, mesmo tendo escolhido acompanhar
        self.assertFalse(self.itens())

    def test_projetos_sob_minha_responsabilidade(self):
        projeto = Projeto.objects.create(equipe=self.equipe, titulo="Ponte", codigo="P-1", responsavel=self.ana, prioridade="critica")
        Projeto.objects.create(equipe=self.equipe, titulo="Encerrado", responsavel=self.ana, estado="concluido")
        Projeto.objects.create(equipe=self.equipe, titulo="Do Rui", responsavel=self.rui)
        self.criar_quadro("Civil", [t("a", "2026-12-07", "2026-12-20"), t("b", "", "2027-01-15"), t("c", "", "2027-03-01", "feito")], projeto=projeto)
        [item] = self.itens().values()
        self.assertEqual([item[c] for c in ("origem", "titulo", "data", "prioridade", "onde")], ["projeto", "Ponte", "2027-01-15", "urgente", "Engenharia"])

    def test_as_consultas_nao_crescem_com_os_quadros(self):
        def consultas():
            with CaptureQueriesContext(connection) as c:
                self.assertEqual(self.client.get(self.url).status_code, 200)
            return len(c)
        ids = [str(self.criar_quadro("Um", [t("a", "", "2026-12-30", pessoa=str(self.rui.id))]).id)]
        self.client.post(self.url, {"acompanhar": ids}, content_type="application/json")
        antes = consultas()
        ids += [str(self.criar_quadro(f"Q{n}", [t("a", "", "2026-12-30", pessoa=str(self.rui.id))]).id) for n in range(5)]
        self.client.post(self.url, {"acompanhar": ids}, content_type="application/json")
        self.assertEqual(consultas(), antes)

    # ------------------------------------------------------------ resumo do dia
    def test_resumo_separa_os_dias_e_poe_o_mais_importante_primeiro(self):
        self.novo("Sem pressa", data="2026-12-23")
        self.novo("Reunião da tarde", tipo="reuniao", prioridade="alta", data="2026-12-23", hora="15:00")
        self.novo("Reunião da manhã", tipo="reuniao", prioridade="alta", data="2026-12-23", hora="09:00")
        self.novo("Entregar", prioridade="urgente", data="2026-12-23")
        self.novo("Venceu", data="2026-12-20")
        self.novo("Amanhã", data="2026-12-24")
        self.novo("Domingo", data="2026-12-27")
        self.novo("Segunda", data="2026-12-28")
        self.novo("Um dia")
        self.novo("Já fiz", data="2026-12-23", status="feito")
        dados = resumo(self.ana, QUARTA)
        grupos = {g["chave"]: g for g in dados["grupos"]}
        self.assertEqual([*grupos], ["atrasadas", "hoje", "amanha", "semana"])
        self.assertEqual([i["titulo"] for i in grupos["hoje"]["itens"]], ["Entregar", "Reunião da manhã", "Reunião da tarde", "Sem pressa"])
        self.assertEqual([grupos[c]["total"] for c in ("atrasadas", "hoje", "amanha", "semana")], [1, 4, 1, 1])
        self.assertEqual((dados["nome"], dados["sem_data"]), ("Ana", 1))
        # na sexta-feira a segunda já interessa
        sexta = {g["chave"]: g["total"] for g in resumo(self.ana, date(2026, 12, 25))["grupos"]}
        self.assertEqual((sexta["semana"], sexta["proxima"]), (1, 1))

    def test_resumo_mostra_poucos_e_conta_todos(self):
        for n in range(9):
            self.novo(f"Item {n}", data="2026-12-23")
        [hoje] = [g for g in resumo(self.ana, QUARTA)["grupos"] if g["chave"] == "hoje"]
        self.assertEqual((hoje["total"], len(hoje["itens"])), (9, afazeres.MAX_NO_RESUMO))
        self.assertTrue(hoje["itens"][0]["url"].startswith(f"{reverse('afazeres')}?item="))

    def test_o_resumo_acompanha_todas_as_paginas_de_quem_entrou(self):
        quadro = self.criar_quadro("Galpão", [])
        for rota, args in (("app", []), ("afazeres", []), ("minhas_atividades", []), ("equipe", [self.equipe.id]), ("quadro", [quadro.id])):
            resposta = self.client.get(reverse(rota, args=args))
            self.assertContains(resposta, f'data-pessoa="{self.ana.id}"')
            self.assertContains(resposta, "<span>Meu To Do</span>")
        self.assertNotContains(Client().get(reverse("entrar")), "resumo-dia.js")
