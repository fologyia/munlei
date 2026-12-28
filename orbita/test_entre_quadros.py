"""Automações entre quadros, Desfazer da transferência, repetição por calendário e colunas restritas."""
from datetime import datetime, timedelta

from django.test import TestCase
from django.urls import reverse
from django.utils import timezone

from .automacoes import rodar_agendadas
from .models import AcessoQuadro, Automacao, EventoAuditoria, ExecucaoAutomacao, Membro, Notificacao, Pessoa, Quadro, Transferencia
from .recorrencia import rodar_repeticoes, validar_recorrencia
from .test_novidades import HOJE, Base, coluna, layout, t

STATUS = {"id": "status", "tipo": "status", "nome": "Status"}
FEITO = {"tipo": "muda", "campo": "status", "valor": "feito"}


def regra(quadro, quando, *entao, autor=None, se=(), nome="Regra", **extra):
    return Automacao.objects.create(quadro=quadro, nome=nome, quando=quando["tipo"], autoriza=autor, criada_por=autor,
                                    regra={"quando": quando, "se": list(se), "entao": list(entao)}, **extra)


class EntreQuadrosTestes(Base):
    def setUp(self):
        super().setUp()
        self.os = self.quadro(titulo="OS do projetista", grupos=[{"id": "g9", "nome": "Entrada", "cor": "azul"}],
                              layout=layout(STATUS, coluna("k7", "texto", nome="NTI")))
        self.carteira = self.quadro(
            t("nti", pessoa=str(self.rui.id), prazo="2027-02-10", campos={"cod": "0001"}), t("e1", pai="nti"), t("e2", pai="nti"), titulo="Carteira",
            layout=layout(STATUS, coluna("cod", "texto", nome="NTI"), coluna("elo", "itens", nome="OS", quadro=str(self.os.id))))

    def cria(self, **extra):
        return {"tipo": "criar_fora", "quadro": str(self.os.id), "grupo": "g9", "nome": "OS de {tarefa}", "pessoa": "", "levar": True} | extra

    def ligadas(self, quadro, valor="feito"):
        return {"tipo": "ligadas", "quadro": str(quadro.id), "campo": "status", "valor": valor}

    def test_cria_a_os_com_os_dados_e_liga_as_duas(self):
        regra(self.carteira, {"tipo": "muda", "campo": "status", "valor": "andamento"}, self.cria(), autor=self.lia)
        origem = self.campo(self.carteira, "nti", "status", "nao", "andamento", cliente=self.do_rui)
        nova, = self.tarefas(self.os).values()
        self.assertEqual((nova["nome"], nova["grupo"], nova["status"], nova["prazo"], nova["pessoa"], nova["campos"]),
                         ("OS de Tarefa nti", "g9", "nao", "2027-02-10", str(self.rui.id), {"k7": "0001"}))
        self.assertEqual(origem["nti"]["campos"]["elo"], nova["id"])
        self.assertIn("«OS do projetista»", ExecucaoAutomacao.objects.get().resumo)
        # voltar ao mesmo status não cria outra enquanto a primeira está aberta
        self.campo(self.carteira, "nti", "status", "andamento", "nao")
        self.campo(self.carteira, "nti", "status", "nao", "andamento")
        self.assertEqual(len(self.tarefas(self.os)), 1)

    def test_a_corrente_chega_na_carteira_e_conclui_a_nti(self):
        """Projetista conclui a OS → a etapa ligada conclui na carteira → todas as etapas prontas concluem a NTI."""
        doc = self.carteira.documento
        doc["tarefas"][1]["campos"], doc["tarefas"][2]["campos"] = {"elo": "a"}, {"elo": "b"}
        self.carteira.save()
        self.os.documento["tarefas"] = [t("a", grupo="g9"), t("b", grupo="g9")]
        self.os.save()
        regra(self.os, FEITO, self.ligadas(self.carteira), autor=self.lia)
        regra(self.carteira, {"tipo": "subitens"}, {"tipo": "campo", "campo": "status", "valor": "feito"})
        self.campo(self.os, "a", "status", "nao", "feito", cliente=self.do_rui)
        self.assertEqual({k: v["status"] for k, v in self.tarefas(self.carteira).items()}, {"nti": "nao", "e1": "feito", "e2": "nao"})
        self.campo(self.os, "b", "status", "nao", "feito", cliente=self.do_rui)
        carteira = self.tarefas(self.carteira)
        self.assertEqual({v["status"] for v in carteira.values()}, {"feito"})
        self.assertTrue(carteira["nti"]["conclusao"])

    def test_ida_e_volta_entre_dois_quadros_nao_entra_em_ciclo(self):
        self.carteira.documento["tarefas"][0]["campos"] = {"elo": "a"}
        self.carteira.save()
        self.os.documento["tarefas"] = [t("a", grupo="g9")]
        self.os.save()
        regra(self.os, FEITO, self.ligadas(self.carteira), autor=self.lia)
        regra(self.carteira, FEITO, self.ligadas(self.os), autor=self.lia, nome="Volta")
        self.campo(self.os, "a", "status", "nao", "feito")
        self.assertEqual(self.tarefas(self.carteira)["nti"]["status"], "feito")
        self.assertFalse(ExecucaoAutomacao.objects.exclude(erro="").exists())
        # uma volta que mudaria de novo o primeiro quadro é recusada, e a edição da pessoa fica
        Automacao.objects.filter(nome="Volta").delete()
        regra(self.carteira, {"tipo": "muda", "campo": "status", "valor": "nao"}, self.ligadas(self.os, "parado"), autor=self.lia)
        regra(self.os, {"tipo": "muda", "campo": "status", "valor": "andamento"}, self.ligadas(self.carteira, "nao"), autor=self.lia)
        self.campo(self.os, "a", "status", "feito", "andamento")
        self.assertEqual((self.tarefas(self.os)["a"]["status"], self.tarefas(self.carteira)["nti"]["status"]), ("andamento", "nao"))
        self.assertEqual(ExecucaoAutomacao.objects.exclude(erro="").count(), 1)

    def test_move_com_subitens_arquivos_e_aviso_no_lugar_novo(self):
        self.carteira.apontamentos.create(tarefa_id="e1", pessoa=self.rui, pessoa_nome="Rui", data=HOJE, horas=2)
        regra(self.carteira, FEITO, {"tipo": "avisar", "quem": [str(self.rui.id)], "texto": "Foi"},
              {"tipo": "mover_fora", "quadro": str(self.os.id), "grupo": "g9"}, autor=self.lia)
        self.assertEqual(self.campo(self.carteira, "nti", "status", "nao", "feito"), {})
        destino = self.tarefas(self.os)
        self.assertEqual((destino["e1"]["pai"], destino["nti"]["conclusao"], self.os.apontamentos.get().tarefa_id), ("nti", HOJE.isoformat(), "e1"))
        self.assertEqual(self.carteira.excluidas, [])
        aviso = Notificacao.objects.get(tipo="automacao")
        self.assertEqual((aviso.quadro_id, aviso.tarefa), (self.os.id, "nti"))
        textos = set(EventoAuditoria.objects.filter(objeto="tarefa", contexto__has_key="transferida").values_list("contexto__transferida", flat=True))
        self.assertEqual(textos, {"Movida para «OS do projetista»", "Movida de «Carteira»"})

    def test_so_roda_enquanto_quem_salvou_edita_o_outro_quadro(self):
        Membro.objects.filter(pessoa=self.rui).update(papel=Membro.Papel.PLANEJADOR)
        regra(self.carteira, FEITO, self.cria(), autor=self.rui)
        Quadro.objects.filter(pk=self.os.pk).update(privado=True)  # a dona continua vendo; Rui não está na lista
        self.campo(self.carteira, "e1", "status", "nao", "feito")
        self.assertEqual(self.tarefas(self.os), {})
        self.assertIn("não está mais disponível", self.client.get(reverse("api_regras", args=[self.carteira.id])).json()["automacoes"][0]["problema"])

    def test_nome_de_quadro_privado_nao_vaza_no_historico(self):
        Quadro.objects.filter(pk=self.os.pk).update(privado=True)
        AcessoQuadro.objects.create(quadro=self.os, pessoa=self.lia, nivel=AcessoQuadro.Nivel.EDITAR)
        regra(self.carteira, FEITO, self.cria(), autor=self.lia)
        self.campo(self.carteira, "nti", "status", "nao", "feito")
        self.assertEqual(len(self.tarefas(self.os)), 1)
        self.assertNotIn("projetista", ExecucaoAutomacao.objects.get().resumo)

    def test_salvar_pela_tela_confere_o_destino(self):
        url = reverse("api_regras", args=[self.carteira.id])
        dados = self.client.get(url).json()
        self.assertEqual([q["nome"] for q in dados["quadros"]], ["OS do projetista"])

        def salvar(*entao):
            return self.client.post(url, {"acao": "salvar", "regra": {"quando": FEITO, "se": [], "entao": list(entao)}}, content_type="application/json")
        self.assertEqual(salvar(self.cria()).status_code, 200)
        self.assertEqual(Automacao.objects.get().autoriza, self.lia)
        self.assertEqual(salvar(self.cria(grupo="zz")).status_code, 400)
        self.assertEqual(salvar(self.cria(quadro=str(self.carteira.id))).status_code, 400)
        move = {"tipo": "mover_fora", "quadro": str(self.os.id), "grupo": "g9"}
        self.assertEqual(salvar(move, {"tipo": "campo", "campo": "status", "valor": "nao"}).status_code, 400)

    def test_por_horario_tambem_cria_em_outro_quadro(self):
        cedo = timezone.make_aware(datetime(2027, 1, 4, 7))
        regra(self.carteira, {"tipo": "agenda", "cada": "dia", "hora": 8}, self.cria(nome="Rotina", levar=False), autor=self.lia, ativada_em=cedo)
        self.assertEqual(rodar_agendadas(cedo + timedelta(hours=2)), 1)
        rodar_agendadas(cedo + timedelta(hours=3))
        self.assertEqual([x["nome"] for x in self.tarefas(self.os).values()], ["Rotina"])


class DesfazerTransferenciaTestes(Base):
    def setUp(self):
        super().setUp()
        self.a = self.quadro(t("x"), t("t1", campos={"so": "abc"}, predecessoras=["x"]), t("s1", pai="t1"), t("y", predecessoras=["t1"]), titulo="Origem",
                             layout=layout(STATUS, coluna("so", "texto", nome="Só aqui")))
        self.b = self.quadro(t("t1"), titulo="Destino")
        self.url = reverse("transferir", args=[self.a.id])

    def enviar(self, cliente=None, **corpo):
        return (cliente or self.client).post(self.url, corpo, content_type="application/json")

    def levar(self, **extra):
        r = self.enviar(tarefas=["t1"], destino=str(self.b.id), grupo="g1", **extra)
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()

    def test_mover_volta_ao_lugar_com_valores_vinculos_e_horas(self):
        antes = self.a.documento
        self.a.apontamentos.create(tarefa_id="s1", pessoa=self.rui, pessoa_nome="Rui", data=HOJE, horas=2)
        feito = self.levar()
        self.assertEqual([*self.tarefas(self.a)], ["x", "y"])
        r = self.enviar(desfazer=feito["desfazer"])
        self.assertEqual(r.status_code, 200, r.content)
        agora = self.tarefas(self.a)
        self.assertEqual([*agora], ["x", "t1", "s1", "y"])
        self.assertEqual((agora["t1"]["campos"], agora["t1"]["predecessoras"], agora["y"]["predecessoras"]), ({"so": "abc"}, ["x"], ["t1"]))
        self.assertEqual(agora["s1"]["pai"], antes["tarefas"][2]["pai"])
        self.assertEqual((self.a.apontamentos.get().tarefa_id, [*self.tarefas(self.b)]), ("s1", ["t1"]))
        self.assertEqual(self.enviar(desfazer=feito["desfazer"]).status_code, 409)

    def test_copia_sai_do_destino_e_a_origem_nao_muda(self):
        feito, revisao = self.levar(copiar=True), Quadro.objects.get(pk=self.a.pk).revisao
        self.assertEqual(self.enviar(desfazer=feito["desfazer"]).status_code, 200)
        self.assertEqual([*self.tarefas(self.b)], ["t1"])
        self.a.refresh_from_db()
        self.assertEqual(self.a.revisao, revisao)

    def test_nao_desfaz_por_cima_do_trabalho_de_outra_pessoa(self):
        feito = self.levar()
        nova = feito["ids"]["t1"]
        self.campo(self.b, nova, "status", "nao", "andamento", cliente=self.do_rui)
        r = self.enviar(desfazer=feito["desfazer"])
        self.assertEqual((r.status_code, nova in self.tarefas(self.b)), (409, True))
        self.assertEqual([*self.tarefas(self.a)], ["x", "y"])

    def test_so_quem_transferiu_e_por_um_dia(self):
        ana = Pessoa.objects.create_user("ana@example.com", "x", first_name="Ana")
        Membro.objects.create(equipe=self.equipe, pessoa=ana, papel=Membro.Papel.PLANEJADOR)
        da_ana = self.client_class()
        da_ana.force_login(ana)
        feito = self.levar()
        self.assertEqual(self.enviar(da_ana, desfazer=feito["desfazer"]).status_code, 409)
        self.assertEqual(self.enviar(self.do_rui, desfazer=feito["desfazer"]).status_code, 404)
        Transferencia.objects.update(em=timezone.now() - timedelta(days=2))
        self.assertEqual(self.enviar(desfazer=feito["desfazer"]).status_code, 409)
        self.assertEqual(self.enviar(desfazer="nada").status_code, 409)


class RepeticaoPorCalendarioTestes(Base):
    def em(self, dia):
        return timezone.make_aware(datetime(2027, 1, dia, 9))

    def test_nasce_no_dia_mesmo_sem_concluir_e_uma_vez_so(self):
        q = self.quadro(t("a", prazo="2027-01-11", status="andamento", recorrencia={"cada": 1, "unidade": "semana", "modo": "data"}), t("s", pai="a"), t("z"))
        self.assertEqual(rodar_repeticoes(self.em(10)), 0)
        self.assertEqual(rodar_repeticoes(self.em(11)), 1)
        self.assertEqual(rodar_repeticoes(self.em(11)), 0)
        tarefas = [*self.tarefas(q).values()]
        self.assertEqual([x["nome"] for x in tarefas], ["Tarefa a", "Tarefa s", "Tarefa a", "Tarefa s", "Tarefa z"])
        self.assertEqual((tarefas[0]["status"], "recorrencia" in tarefas[0], "proxima" in tarefas[0]), ("andamento", False, False))
        self.assertEqual((tarefas[2]["prazo"], tarefas[2]["status"], tarefas[2]["recorrencia"]["modo"]), ("2027-01-18", "nao", "data"))
        # serviço parado por semanas: nasce só a próxima que ainda não passou
        self.assertEqual(rodar_repeticoes(self.em(30)), 1)
        self.assertEqual([*self.tarefas(q).values()][4]["prazo"], "2027-02-01")

    def test_concluir_antes_nao_cria_e_cancelar_interrompe(self):
        r = {"cada": 1, "unidade": "mes", "modo": "data"}
        q = self.quadro(t("a", prazo="2027-01-20", recorrencia=r), t("b", prazo="2027-01-20", recorrencia=r, status="cancelado"))
        self.assertEqual(len(self.campo(q, "a", "status", "nao", "feito")), 2)
        self.assertEqual(rodar_repeticoes(self.em(20)), 1)
        self.assertEqual(sorted(x["prazo"] for x in self.tarefas(q).values()), ["2027-01-20", "2027-01-20", "2027-02-20"])

    def test_limite_encerra_e_modo_desconhecido_e_ignorado(self):
        q = self.quadro(t("a", prazo="2027-01-11", recorrencia={"cada": 1, "unidade": "semana", "modo": "data", "ate": "2027-01-15"}))
        rodar_repeticoes(self.em(12))
        self.assertEqual([("recorrencia" in x) for x in self.tarefas(q).values()], [False])
        self.assertEqual(validar_recorrencia({"cada": 1, "unidade": "dia", "modo": "x"}), {"cada": 1, "unidade": "dia"})


class ColunaRestritaTestes(Base):
    def setUp(self):
        super().setUp()
        self.q = self.quadro(t("a", campos={"custo": "10"}), layout=layout({**STATUS}, coluna("custo", "numero", nome="Custo", editores=[]), coluna("obs", "texto", nome="Obs"),
                                                                          coluna("conclusao", "conclusao", nome="Conclusão", editores=[])))

    def muda(self, campo, antes, valor, cliente=None):
        return self.operar(self.q, {"tipo": "campo", "tarefa": "a", "campo": campo, "antes": antes, "valor": valor}, cliente=cliente or self.do_rui)

    def test_membro_nao_altera_e_quem_planeja_ou_foi_escolhido_sim(self):
        r = self.muda("campos.custo", "10", "11")
        self.assertEqual((r.status_code, r.json()["codigo"]), (400, "coluna_restrita"))
        self.assertEqual(self.tarefas(self.q)["a"]["campos"]["custo"], "10")
        self.assertEqual(self.muda("campos.obs", "", "oi").status_code, 200)
        self.assertEqual(self.muda("campos.custo", "10", "11", cliente=self.client).status_code, 200)
        self.q.refresh_from_db()
        self.q.documento["layout"]["colunas"][1]["editores"] = [str(self.rui.id)]
        self.q.save()
        self.assertEqual(self.muda("campos.custo", "11", "12").status_code, 200)

    def test_mudar_o_status_nao_esbarra_na_data_de_conclusao_restrita(self):
        self.assertEqual(self.muda("status", "nao", "feito").status_code, 200)
        self.assertEqual(self.muda("conclusao", self.tarefas(self.q)["a"]["conclusao"], "2026-01-01").status_code, 400)
        self.assertEqual(self.muda("status", "feito", "andamento").status_code, 200)

    def test_status_restrito(self):
        self.q.documento["layout"]["colunas"][0]["editores"] = []
        self.q.save()
        self.assertEqual(self.muda("status", "nao", "feito").status_code, 400)
        self.assertEqual(self.muda("status", "nao", "feito", cliente=self.client).status_code, 200)

    def test_membro_nao_tira_a_restricao_nem_a_coluna_pelo_documento(self):
        def gravar(mudar):
            self.q.refresh_from_db()
            doc = self.q.documento
            mudar(doc["layout"]["colunas"])
            return self.do_rui.put(reverse("api_quadro", args=[self.q.id]), {"documento": doc, "revisao": self.q.revisao, "operacao": "11111111-1111-4111-8111-%012d" % self.q.revisao},
                                   content_type="application/json").status_code
        self.assertEqual(gravar(lambda c: c[1].pop("editores")), 400)
        self.assertEqual(gravar(lambda c: c[1].update(editores=[str(self.rui.id)])), 400)
        self.assertEqual(gravar(lambda c: c.pop(1)), 400)
        self.assertEqual(gravar(lambda c: c[2].update(editores=[])), 400)
        self.assertEqual(gravar(lambda c: c[1].update(tipo="texto")), 400)
        self.assertEqual(gravar(lambda c: c[1].update(largura=200)), 200)

    def test_automacao_combinada_pelo_planejamento_preenche(self):
        regra(self.q, FEITO, {"tipo": "campo", "campo": "custo", "valor": "99"})
        self.assertEqual(self.muda("status", "nao", "feito").status_code, 200)
        self.assertEqual(self.tarefas(self.q)["a"]["campos"]["custo"], "99")
