"""Pendências: quem registra e resolve, o que fica travado e quem é avisado."""
import json
from datetime import date, timedelta
from importlib import import_module

from django.apps import apps
from django.test import TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from .avisos import enfileirar_prazos
from .models import AcessoQuadro, Equipe, Membro, Notificacao, Pendencia, Pessoa, Quadro
from .ordens_servico import carteira_vazia
from .pendencias import MAX_ABERTAS, totais
from .quadros import salvar_documento
from .tests import HASHERS, SENHA, tarefa


@override_settings(PASSWORD_HASHERS=HASHERS)
class PendenciasTestes(TestCase):
    def setUp(self):
        self.dona, self.ana, self.rui, self.leo = (
            Pessoa.objects.create_user(f"{n.lower()}@example.com", SENHA, first_name=n) for n in ("Dona", "Ana", "Rui", "Leo"))
        self.equipe = Equipe.objects.create(nome="Engenharia", dono=self.dona)
        for pessoa, papel in ((self.dona, "membro"), (self.ana, "membro"), (self.rui, "membro"), (self.leo, "leitor")):
            Membro.objects.create(equipe=self.equipe, pessoa=pessoa, papel=papel)
        self.hoje = timezone.localdate()
        doc = carteira_vazia("Carteira")
        self.quadro = Quadro.objects.create(equipe=self.equipe, documento=doc)
        base = {"grupo": "g1", "pessoa": str(self.ana.id)}
        doc = doc | {"tarefas": [
            tarefa(str(self.ana.id)) | base | {"id": "p", "nome": "Escada nova", "campos": {"nti": "101", "coordenador": "Lia"}},
            tarefa("") | {"grupo": "g1", "id": "e1", "pai": "p", "nome": "Desenho"},
            tarefa("") | {"grupo": "g1", "id": "e2", "pai": "p", "nome": "Memorial"},
            tarefa(str(self.ana.id)) | base | {"id": "q", "nome": "Guarda-corpo"},
        ]}
        salvar_documento(self.quadro, doc, self.dona, {str(self.ana.id): "Ana"})
        Notificacao.objects.all().delete()
        self.client.force_login(self.ana)

    def enviar(self, chave="p", por=None, **dados):
        if por:
            self.client.force_login(por)
        return self.client.post(reverse("api_pendencias", args=[self.quadro.id, chave]), json.dumps(dados), content_type="application/json")

    def registrar(self, chave="p", por=None, **dados):
        resposta = self.enviar(chave, por, **({"tipo": "cliente", "descricao": "Falta a carga do piso"} | dados))
        self.assertEqual(resposta.status_code, 200, resposta.content)
        return resposta.json()

    def resumo(self):
        return self.client.get(reverse("api_planejamento", args=[self.quadro.id])).json()["pendencias"]["tarefas"]

    def mudar_tarefa(self, chave, **campos):
        self.quadro.refresh_from_db()
        doc = self.quadro.documento
        salvar_documento(self.quadro, doc | {"tarefas": [t | campos if t["id"] == chave else t for t in doc["tarefas"]]}, self.dona, {})

    # ------------------------------------------------------------ registrar, corrigir e resolver
    def test_a_pendencia_da_etapa_trava_o_projeto_ate_ser_resolvida(self):
        ontem = (self.hoje - timedelta(days=1)).isoformat()
        dados = self.registrar("e1", descricao="  Falta a   carga do piso ", quem="Cliente", prazo=ontem)
        item = dados["itens"][0]
        self.assertEqual((item["descricao"], item["quem"], item["responsavel"], item["vencida"], item["trava"]),
                         ("Falta a carga do piso", "Cliente", "", True, True))
        resumo = self.resumo()
        self.assertEqual(set(resumo), {"e1", "p"})
        self.assertEqual({k: resumo["p"][k] for k in ("n", "travam", "vencidas", "resolvidas", "tipo", "quem", "prazo")},
                         {"n": 1, "travam": 1, "vencidas": 1, "resolvidas": 0, "tipo": "cliente", "quem": "Cliente", "prazo": ontem})
        # a linha do projeto mostra de que etapa é, e resolve dali mesmo
        self.assertEqual(self.client.get(reverse("api_pendencias", args=[self.quadro.id, "p"])).json()["itens"][0]["etapa"], "Desenho")
        resolvida = self.enviar("p", resolver=item["id"], solucao="Carga de 500 kg/m²").json()
        self.assertEqual(resolvida["pendencias"]["tarefas"]["p"], {"n": 0, "travam": 0, "vencidas": 0, "resolvidas": 1})
        self.assertEqual((resolvida["itens"][0]["solucao"], resolvida["itens"][0]["resolvida_por"]), ("Carga de 500 kg/m²", "Ana"))
        self.assertEqual(self.enviar("p", resolver=item["id"]).status_code, 409)
        self.assertEqual(self.enviar("p", id=item["id"], tipo="outro", descricao="x").status_code, 409)
        self.assertEqual(self.enviar("p", reabrir=item["id"]).json()["pendencias"]["tarefas"]["p"]["travam"], 1)
        frases = [e.mudancas["pendencia"] for e in self.equipe.eventos.filter(alvo_id="e1", mudancas__has_key="pendencia").order_by("id")]
        self.assertEqual(frases[1]["depois"], "Resolvida: Carga de 500 kg/m²")
        self.assertEqual(frases[0], {"antes": "", "depois": f"Resposta do cliente: Falta a carga do piso · com Cliente · até {self.hoje - timedelta(days=1):%d/%m/%Y}"})

    def test_quem_so_registrou_corrige_e_os_outros_resolvem(self):
        item = self.registrar("p", por=self.ana)["itens"][0]
        self.assertTrue(item["pode_editar"])
        mudanca = {"id": item["id"], "tipo": "material", "descricao": "Chapa de 1/4", "trava": False}
        self.assertEqual(self.enviar("p", por=self.rui, **mudanca).status_code, 403)
        self.assertEqual(self.enviar("p", remover=item["id"]).status_code, 403)
        self.assertFalse(self.client.get(reverse("api_pendencias", args=[self.quadro.id, "p"])).json()["itens"][0]["pode_editar"])
        corrigida = self.enviar("p", por=self.dona, **mudanca).json()
        self.assertEqual((corrigida["itens"][0]["tipo_nome"], corrigida["pendencias"]["tarefas"]["p"]["travam"]), ("Material", 0))
        self.assertEqual(self.enviar("p", por=self.rui, resolver=item["id"]).status_code, 200)
        self.assertEqual(self.enviar("p", por=self.ana, remover=item["id"]).json()["itens"], [])
        self.assertEqual(self.enviar("p", por=self.leo, tipo="outro", descricao="x").status_code, 403)
        self.assertEqual(self.client.get(reverse("api_pendencias", args=[self.quadro.id, "p"])).status_code, 200)

    def test_pedidos_errados_nao_gravam(self):
        for dados in ({"tipo": "x", "descricao": "a"}, {"tipo": "outro", "descricao": "  "}, {"tipo": "outro", "descricao": "a" * 301},
                      {"tipo": "outro", "descricao": "a", "prazo": "31/12/2026"}, {"tipo": "outro", "descricao": "a", "trava": "sim"},
                      {"tipo": "outro", "descricao": "a", "responsavel": "nao-existe"}, {"tipo": "outro", "descricao": "a", "responsavel": [1]},
                      {"tipo": "outro", "descricao": "a", "quem": "n" * 61}, {"tipo": "outro", "descricao": ["a"]}):
            self.assertEqual(self.enviar("p", **dados).status_code, 400, dados)
        self.assertEqual(self.enviar("sumiu", tipo="outro", descricao="a").status_code, 404)
        self.assertEqual(self.enviar("p", resolver="1").status_code, 404)
        self.assertEqual(Pendencia.objects.count(), 0)
        item = self.registrar("q")["itens"][0]
        self.assertEqual(self.enviar("p", resolver=item["id"]).status_code, 404)  # é de outra linha
        Pendencia.objects.bulk_create(Pendencia(quadro=self.quadro, tarefa_id="q", tipo="outro", descricao="x") for _ in range(MAX_ABERTAS - 1))
        self.assertEqual(self.enviar("q", tipo="outro", descricao="mais uma").status_code, 400)

    def test_responsavel_precisa_ver_o_quadro(self):
        self.quadro.privado = True
        self.quadro.save(update_fields=["privado"])
        AcessoQuadro.objects.create(quadro=self.quadro, pessoa=self.ana, nivel="editar")
        self.assertEqual(self.enviar("p", tipo="outro", descricao="a", responsavel=str(self.rui.id)).status_code, 400)
        item = self.registrar("p", responsavel=str(self.ana.id))["itens"][0]
        AcessoQuadro.objects.filter(pessoa=self.ana).delete()
        # quem perdeu o acesso continua como responsável até alguém trocar
        mantida = self.enviar("p", por=self.dona, id=item["id"], tipo="outro", descricao="b", responsavel=str(self.ana.id))
        self.assertEqual((mantida.status_code, mantida.json()["itens"][0]["quem"]), (200, "Ana"))

    # ------------------------------------------------------------ somas
    def test_etapa_encerrada_e_pendencia_que_nao_trava_nao_travam_o_projeto(self):
        self.registrar("e1")
        self.registrar("e2", trava=False, descricao="Conferir a norma")
        self.assertEqual({k: self.resumo()["p"][k] for k in ("n", "travam", "texto")}, {"n": 2, "travam": 1, "texto": "Falta a carga do piso"})
        self.mudar_tarefa("e1", status="feito")
        resumo = self.resumo()
        self.assertEqual((resumo["p"]["n"], resumo["p"]["travam"], resumo["e1"]["travam"]), (2, 0, 0))

    def test_a_mais_urgente_aparece_primeiro(self):
        def p(i, **campos):
            return Pendencia(**({"id": i, "tarefa_id": "a", "tipo": "outro", "descricao": str(i), "criado_em": timezone.now()} | campos))
        linhas = [{"id": "a", "status": "nao"}, {"id": "b", "pai": "a", "status": "feito"}]
        registros = [p(1, trava=False, prazo=date(2026, 1, 1)), p(2), p(3, prazo=date(2026, 3, 1)), p(4, tarefa_id="b", prazo=date(2026, 2, 1)), p(5, tarefa_id="sumiu")]
        soma = totais(linhas, registros, date(2026, 2, 15))
        self.assertEqual((soma["a"]["texto"], soma["a"]["n"], soma["a"]["travam"], soma["a"]["vencidas"]), ("3", 4, 2, 1))
        self.assertEqual((soma["b"]["texto"], soma["b"]["travam"]), ("4", 0))

    # ------------------------------------------------------------ carteira, minhas atividades e avisos
    def test_carteira_e_minhas_atividades_mostram_o_que_trava(self):
        ontem = self.hoje - timedelta(days=1)
        self.registrar("e1", quem="Cliente", prazo=ontem.isoformat())
        self.mudar_tarefa("q", status="parado")
        dados = self.client.get(reverse("carteira", args=[self.equipe.id]) + "?visao=coordenador").context["carteiras"]["itens"]
        por_nome = {i["nome"]: i["travado"] for i in dados}
        self.assertEqual(por_nome, {"Escada nova": {"texto": f"Resposta do cliente: Falta a carga do piso · com Cliente · venceu em {ontem:%d/%m/%Y}", "vencida": True},
                                    "Guarda-corpo": {"texto": "", "vencida": False}})
        minhas = self.client.get(reverse("minhas_atividades") + "?filtro=bloqueadas")
        self.assertEqual({l["tarefa"]["id"] for l in minhas.context["linhas"] if l["visivel"]}, {"p", "q"})
        self.assertEqual(minhas.context["pendencias"], [])
        self.mudar_tarefa("p", status="cancelado")
        dados = self.client.get(reverse("carteira", args=[self.equipe.id])).context["carteiras"]["itens"]
        self.assertIsNone(next(i for i in dados if i["id"] == "p")["travado"])

    def test_pendencias_com_a_pessoa(self):
        self.registrar("e1", responsavel=str(self.rui.id), descricao="Medir o vão", prazo=(self.hoje - timedelta(days=1)).isoformat())
        self.registrar("q", responsavel=str(self.rui.id), descricao="Foto do local")
        self.client.force_login(self.rui)
        pagina = self.client.get(reverse("minhas_atividades"))
        self.assertEqual([(l["pendencia"].descricao, l["projeto"], l["vencida"]) for l in pagina.context["pendencias"]],
                         [("Medir o vão", "Escada nova", True), ("Foto do local", "", False)])
        self.assertContains(pagina, "?pendencias=e1")
        self.mudar_tarefa("q", status="feito")
        self.assertEqual(len(self.client.get(reverse("minhas_atividades")).context["pendencias"]), 1)

    def avisos(self, pessoa):
        return list(Notificacao.objects.filter(destinatario__pessoa=pessoa, tipo="pendencia").order_by("id").values_list("mensagem", flat=True))

    def test_avisa_quem_precisa_saber_uma_vez(self):
        self.registrar("p", por=self.rui, responsavel=str(self.leo.id))
        self.assertEqual(self.avisos(self.leo), ["Pendência com você em «Escada nova»: Falta a carga do piso"])
        travada = ["«Escada nova» está travada: Falta a carga do piso"]
        self.assertEqual((self.avisos(self.ana), self.avisos(self.dona), self.avisos(self.rui)), (travada, travada, []))
        item = Pendencia.objects.get()
        self.enviar("p", id=item.id, tipo="outro", descricao="Outro texto", responsavel=str(self.leo.id))
        self.assertEqual(len(self.avisos(self.leo)), 1)
        self.enviar("p", por=self.ana, resolver=item.id)
        self.assertEqual(self.avisos(self.rui), ["Ana resolveu a pendência de «Escada nova»: Outro texto"])
        self.assertEqual(len(self.avisos(self.ana)), 1)
        aviso = self.client.get(reverse("api_avisos")).json()["avisos"][0]
        self.assertTrue(aviso["url"].endswith(f"{self.quadro.id}/?pendencias=p"), aviso["url"])

    def test_avisos_desligados_na_area(self):
        Equipe.objects.update(avisar_atribuicao=False, avisar_bloqueio=False, avisar_prazo=False)
        self.registrar("p", por=self.rui, responsavel=str(self.leo.id), prazo=self.hoje.isoformat())
        enfileirar_prazos(self.hoje)
        self.assertEqual(Notificacao.objects.filter(tipo="pendencia").count(), 0)

    def test_avisa_o_responsavel_quando_o_prazo_chega_e_quando_passa(self):
        prazo = self.hoje + timedelta(days=10)
        self.registrar("e1", responsavel=str(self.rui.id), prazo=prazo.isoformat())
        self.registrar("e2", quem="Cliente", prazo=prazo.isoformat())
        Notificacao.objects.all().delete()
        for dia in (self.hoje, prazo, prazo, prazo + timedelta(days=1), prazo + timedelta(days=2)):
            enfileirar_prazos(dia)
        self.assertEqual(self.avisos(self.rui), [f"A pendência de «Desenho» {quando} {prazo:%d/%m/%Y}: Falta a carga do piso" for quando in ("vence em", "venceu em")])
        self.assertEqual(Notificacao.objects.filter(tipo="pendencia").count(), 2)

    # ------------------------------------------------------------ coluna, transferência e quadros antigos
    def test_mover_a_tarefa_leva_as_pendencias(self):
        self.registrar("e1")
        destino = Quadro.objects.create(equipe=self.equipe, documento=carteira_vazia("Outra"))
        self.client.force_login(self.dona)
        resposta = self.client.post(reverse("transferir", args=[self.quadro.id]), json.dumps(
            {"tarefas": ["p"], "destino": str(destino.id), "grupo": "g1"}), content_type="application/json")
        self.assertEqual(resposta.status_code, 200, resposta.content)
        self.assertEqual(Pendencia.objects.get().quadro_id, destino.id)
        destino.refresh_from_db()
        self.assertIn(Pendencia.objects.get().tarefa_id, {t["id"] for t in destino.documento["tarefas"]})

    def test_a_migracao_poe_a_coluna_so_nas_carteiras(self):
        doc = carteira_vazia("Antiga")
        doc["layout"]["colunas"] = [c for c in doc["layout"]["colunas"] if c["id"] != "pendencias"]
        antiga = Quadro.objects.create(equipe=self.equipe, documento=doc)
        comum = Quadro.objects.create(equipe=self.equipe, documento={"titulo": "Comum", "grupos": [], "tarefas": []})
        import_module("orbita.migrations.0038_coluna_pendencias").acrescentar(apps, None)
        antiga.refresh_from_db(), comum.refresh_from_db(), self.quadro.refresh_from_db()
        ids = [c["id"] for c in antiga.documento["layout"]["colunas"]]
        self.assertEqual(ids[ids.index("farol") + 1], "pendencias")
        self.assertNotIn("layout", comum.documento)
        self.assertEqual([c["id"] for c in self.quadro.documento["layout"]["colunas"]].count("pendencias"), 1)
