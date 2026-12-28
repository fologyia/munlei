from datetime import date, datetime, timedelta
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4

from django.test import Client, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from .avisos import enfileirar_prazos, tarefas_com_prazo
from .capacidade import calcular_capacidade
from .documentos import quadro_vazio
from .ia import responder
from .models import Equipe, Membro, Notificacao, Pessoa, Quadro
from .tests import HASHERS, SENHA, gravar, mudar_equipe, tarefa


@override_settings(PASSWORD_HASHERS=HASHERS)
class OperacaoTestes(TestCase):
    def setUp(self):
        self.dono = Pessoa.objects.create_user("dono@example.com", SENHA, first_name="Dono")
        self.pessoa = Pessoa.objects.create_user("membro@example.com", SENHA, first_name="Rui")
        self.planejador = Pessoa.objects.create_user("planejador@example.com", SENHA, first_name="Cris")
        self.equipe = Equipe.objects.create(dono=self.dono, nome="Engenharia")
        Membro.objects.create(equipe=self.equipe, pessoa=self.dono)
        Membro.objects.create(equipe=self.equipe, pessoa=self.planejador, papel=Membro.Papel.PLANEJADOR)
        self.vinculo = Membro.objects.create(equipe=self.equipe, pessoa=self.pessoa)
        self.quadro = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Estrutura"))
        self.client.force_login(self.dono)
        self.membro = Client()
        self.membro.force_login(self.pessoa)
        self.planejamento = Client()
        self.planejamento.force_login(self.planejador)

    def rota(self, nome, *args, query=None):
        return reverse(nome, args=[self.equipe.id, *args], query=query)

    def mudar_folgas(self, acao, cliente=None, **dados):
        return (cliente or self.planejamento).post(self.rota("api_capacidade"), {"acao": acao, **dados}, content_type="application/json")

    def test_capacidade_distribui_esforco_e_desconta_folgas_sem_dupla_contagem(self):
        self.assertEqual(mudar_equipe(self.planejamento, self.equipe, "perfil", id=str(self.pessoa.id), disciplina="mecanica", horas_semanais=30).status_code, 200)
        feriado = {"nome": "Feriado", "inicio": "2026-11-24", "fim": "2026-11-24"}
        folga = feriado | {"pessoa": str(self.pessoa.id), "nome": "Folga", "fim": "2026-11-25"}
        self.assertEqual(self.mudar_folgas("criar", self.membro, itens=[folga]).status_code, 404)
        self.assertEqual(len(self.mudar_folgas("criar", itens=[feriado, folga, folga]).json()["ids"]), 2)
        self.assertEqual(self.mudar_folgas("criar", itens=[folga]).json()["ids"], [])
        self.assertEqual(self.equipe.indisponibilidades.count(), 2)
        documento = quadro_vazio("Estrutura") | {"tarefas": [
            tarefa(str(self.pessoa.id)) | {"inicio": "2026-11-20", "fim": "2026-11-25", "dias": 4},
            tarefa(str(self.pessoa.id)) | {"id": "t2", "inicio": "", "fim": "", "dias": 2},
            tarefa(str(self.pessoa.id)) | {"id": "t3", "status": "feito", "inicio": "2026-11-23", "fim": "2026-11-27"},
        ]}
        self.assertEqual(gravar(self.client, self.quadro, documento).status_code, 200)
        # 32 h em 3 dias úteis (20, 23 e 25): o feriado de 24 não recebe carga
        rui = {p["nome"]: p for p in calcular_capacidade(self.equipe, date(2026, 11, 23))["pessoas"]}["Rui"]
        self.assertEqual((rui["capacidade"], round(rui["planejadas"], 6), rui["disciplina"]), (18, round(Decimal(64) / 3, 6), "mecanica"))
        self.assertEqual((rui["sem_cronograma"], rui["conflitos"]), (1, 1))
        resposta = self.planejamento.get(self.rota("capacidade"), {"semana": "2026-11-26", "disciplina": "mecanica"})
        dados = resposta.context["dados"]
        self.assertEqual((dados["visao"], dados["semana"], len(dados["colunas"])), ("carga", "2026-11-23", 5))
        self.assertEqual(dados["colunas"][1]["feriados"], ["Feriado"])
        rui = next(p for p in dados["pessoas"] if p["nome"] == "Rui")
        self.assertEqual([(c["horas"], c["dias"], c["ausencia"]) for c in rui["cargas"]],
                         [(10.67, 1, ""), (0, 0, "Feriado"), (10.67, 0, "Folga"), (0, 1, ""), (0, 1, "")])
        self.assertEqual([(t["id"], t["pessoas"], t["estimada"], t["horas"]) for t in rui["tarefas"]],
                         [("t1", [str(self.pessoa.id)], True, [10.67, 0, 10.67, 0, 0])])
        # em semanas, cada coluna soma os seus dias
        semanas = self.planejamento.get(self.rota("api_capacidade"), {"semana": "2026-11-18", "semanas": 2}).json()
        rui = next(p for p in semanas["pessoas"] if p["nome"] == "Rui")
        self.assertEqual([(c["horas"], c["dias"]) for c in rui["cargas"]], [(10.67, 5), (21.33, 3)])
        self.assertEqual([(c["inicio"], c["fim"]) for c in semanas["colunas"]], [("2026-11-16", "2026-11-20"), ("2026-11-23", "2026-11-27")])
        self.assertEqual(self.membro.get(self.rota("capacidade")).status_code, 404)
        self.assertEqual(self.planejamento.get(self.rota("configurar_capacidade")).context["dados"]["visao"], "ausencias")

    def test_feriados_e_folgas_mudam_no_lugar_com_registro(self):
        rui, folga = str(self.pessoa.id), {"nome": "Férias", "inicio": "2026-12-01", "fim": "2026-12-10"}
        dados = self.mudar_folgas("criar", itens=[folga | {"pessoa": rui}], semana="2026-12-07", semanas=1).json()
        chave, = dados["ids"]
        self.assertEqual(dados["ausencias"], [folga | {"id": chave, "pessoa": rui}])
        self.assertEqual([c["dias"] for c in next(p for p in dados["pessoas"] if p["id"] == rui)["cargas"]], [0, 0, 0, 0, 1])
        mudou = self.mudar_folgas("mudar", id=chave, **folga | {"fim": "2026-12-08", "pessoa": ""})
        self.assertEqual(mudou.json()["ausencias"], [folga | {"id": chave, "pessoa": "", "fim": "2026-12-08"}])
        self.assertEqual(self.mudar_folgas("mudar", id=chave, **folga | {"fim": "2026-12-08"}).status_code, 200)  # igual: nada a registrar
        for ruim in ({"nome": " "}, {"fim": "2026-11-30"}, {"fim": "2028-01-01"}, {"inicio": 5}, {"inicio": ""}, {"pessoa": str(uuid4())}, {"pessoa": "x"}):
            with self.subTest(ruim):
                resposta = self.mudar_folgas("mudar", id=chave, **folga | ruim)
                self.assertEqual(resposta.status_code, 400)
                self.assertTrue(resposta.json()["erro"])
        self.assertEqual(self.mudar_folgas("remover", ids=[chave, 99999]).json()["ausencias"], [])
        self.assertEqual(self.mudar_folgas("mudar", id=chave, **folga).json()["erro"], "Este período não existe mais.")
        self.assertEqual(list(self.equipe.eventos.filter(objeto="ausencia").order_by("id").values_list("acao", flat=True)), ["criacao", "alteracao", "exclusao"])
        mudancas = self.equipe.eventos.get(objeto="ausencia", acao="alteracao").mudancas
        self.assertEqual(mudancas["pessoa_ausencia"], {"antes": "Rui", "depois": "Toda a equipe"})
        for corpo in ({"acao": "outra"}, {"acao": ["criar"]}, {"acao": "criar"}, {"acao": "criar", "itens": []}, {"acao": "criar", "itens": ["x"]},
                      {"acao": "remover", "ids": ["1"]}, {"acao": "remover", "ids": 1}, {"acao": "mudar", "id": True}):
            with self.subTest(corpo):
                self.assertEqual(self.planejamento.post(self.rota("api_capacidade"), corpo, content_type="application/json").status_code, 400)
        self.assertEqual(Client().get(self.rota("api_capacidade")).status_code, 401)

    def test_capacidade_aceita_qualquer_periodo_no_endereco(self):
        hoje = timezone.localdate()
        segunda = (hoje - timedelta(days=hoje.weekday())).isoformat()
        for query, semana, semanas in (({}, segunda, 1), ({"semana": "x", "semanas": "y"}, segunda, 1), ({"semana": "0001-01-01"}, segunda, 1),
                                       ({"semana": "2026-12-27", "semanas": "99"}, "2026-12-21", 12), ({"semana": "2026-12-28", "semanas": "-3"}, "2026-12-28", 1)):
            with self.subTest(query):
                dados = self.planejamento.get(self.rota("api_capacidade"), query).json()
                self.assertEqual((dados["semana"], dados["semanas"], len(dados["colunas"])), (semana, semanas, 5 if semanas == 1 else semanas))

    def test_notificacoes_sao_individuais_e_automacoes_respeitam_configuracao(self):
        documento = quadro_vazio("Estrutura") | {"tarefas": [
            tarefa(str(self.pessoa.id)) | {"prazo": "2026-11-24"},
        ]}
        operacao = uuid4()
        self.assertEqual(gravar(self.client, self.quadro, documento, operacao=operacao).status_code, 200)
        self.assertEqual(gravar(self.client, self.quadro, documento, operacao=operacao).status_code, 200)
        aviso = Notificacao.objects.get(tipo=Notificacao.Tipo.ATRIBUICAO)
        self.assertEqual(aviso.destinatario, self.vinculo)
        avisos = reverse("api_avisos")
        self.assertEqual(self.membro.get(avisos).json()["avisos"][0]["titulo"], "Nova atribuição")
        for cliente, restam in ((self.planejamento, 1), (self.membro, 0)):  # só o destinatário marca como lido
            self.assertEqual(cliente.post(avisos, {"ids": [aviso.id]}, content_type="application/json").status_code, 200)
            self.assertEqual(self.membro.get(avisos, {"contar": 1}).json()["pendentes"], restam)

        documento["tarefas"][0]["status"] = "parado"
        self.assertEqual(gravar(self.client, self.quadro, documento, revisao=2).status_code, 200)
        # o planejador é avisado; a dona, que parou a tarefa, não
        self.assertEqual(Notificacao.objects.get(tipo=Notificacao.Tipo.BLOQUEIO).destinatario.pessoa, self.planejador)
        self.assertEqual(enfileirar_prazos(date(2026, 11, 23)), 1)
        self.assertEqual(enfileirar_prazos(date(2026, 11, 23)), 0)
        self.assertEqual(enfileirar_prazos(date(2026, 11, 25)), 1)
        self.assertEqual(enfileirar_prazos(date(2026, 11, 26)), 0)

        desligar = {"avisar_atribuicao": False, "avisar_bloqueio": False, "avisar_prazo": False}
        self.assertEqual(self.mudar_regras(self.planejamento, desligar).status_code, 404)
        self.assertEqual(self.mudar_regras(self.client, desligar).status_code, 200)
        documento["tarefas"].append(tarefa(str(self.pessoa.id)) | {"id": "t2", "prazo": "2026-11-24", "status": "parado"})
        self.assertEqual(gravar(self.client, self.quadro, documento, revisao=3).status_code, 200)
        self.assertEqual(enfileirar_prazos(date(2026, 11, 25)), 0)
        self.assertEqual(Notificacao.objects.count(), 4)

    def mudar_regras(self, cliente, dados):
        return cliente.post(self.rota("api_automacoes"), dados, content_type="application/json")

    def test_automacoes_mudam_uma_regra_de_cada_vez_e_mostram_o_uso(self):
        dados = self.client.get(self.rota("api_automacoes")).json()
        self.assertEqual(dados["regras"], {"avisar_atribuicao": True, "avisar_bloqueio": True, "avisar_prazo": True, "antecedencia_prazo": 2})
        self.assertEqual(([p["nome"] for p in dados["planejam"]], dados["usos"]), (["Cris", "Dono"], {}))

        documento = quadro_vazio("Estrutura") | {"tarefas": [tarefa(str(self.pessoa.id)) | {"id": f"t{n}"} for n in range(3)]}
        self.assertEqual(gravar(self.client, self.quadro, documento).status_code, 200)
        Notificacao.objects.filter(tarefa="t0").update(criada_em=timezone.now() - timedelta(days=31))
        uso = self.mudar_regras(self.client, {"avisar_bloqueio": False}).json()["usos"]["atribuicao"]
        self.assertEqual(uso["total"], 2)
        self.assertEqual(datetime.fromisoformat(uso["ultimo"]).date(), timezone.now().date())

        self.assertEqual(self.mudar_regras(self.client, {"antecedencia_prazo": 5}).json()["regras"],
                         {"avisar_atribuicao": True, "avisar_bloqueio": False, "avisar_prazo": True, "antecedencia_prazo": 5})
        self.mudar_regras(self.client, {"antecedencia_prazo": 5})  # repetido: não registra de novo
        eventos = self.equipe.eventos.filter(objeto="config").order_by("id")
        self.assertEqual([e.mudancas for e in eventos], [
            {"avisar_bloqueio": {"antes": True, "depois": False}}, {"antecedencia_prazo": {"antes": 2, "depois": 5}}])
        self.assertEqual(self.client.get(self.rota("automacoes")).context["dados"]["regras"]["antecedencia_prazo"], 5)

    def test_automacoes_recusam_valores_invalidos_e_quem_nao_administra(self):
        for dados in ({}, {"outra": True}, {"avisar_prazo": "sim"}, {"avisar_prazo": 1}, {"antecedencia_prazo": True},
                      {"antecedencia_prazo": -1}, {"antecedencia_prazo": 31}, {"antecedencia_prazo": 2.5}, {"dono": str(self.pessoa.id)}):
            with self.subTest(dados=dados):
                self.assertEqual(self.mudar_regras(self.client, dados).status_code, 400)
        for cliente, codigo in ((self.membro, 404), (self.planejamento, 404), (Client(), 401)):
            self.assertEqual(cliente.get(self.rota("api_automacoes")).status_code, codigo)
            self.assertEqual(self.mudar_regras(cliente, {"avisar_prazo": False}).status_code, codigo)
        self.assertEqual(self.membro.get(self.rota("automacoes")).status_code, 404)
        self.equipe.refresh_from_db()
        self.assertTrue(self.equipe.avisar_prazo)

    def test_prazos_validam_a_revisao_e_deduplicam_avisos_em_lotes(self):
        documento = quadro_vazio("Estrutura") | {"tarefas": [
            tarefa(str(self.pessoa.id)) | {"id": f"t{i}", "prazo": "2026-11-24"} for i in range(5)
        ]}
        self.assertEqual(gravar(self.client, self.quadro, documento).status_code, 200)
        terminal = documento | {"tarefas": [item | {"status": "feito"} for item in documento["tarefas"]]}
        verificadas = 0

        def antes_do_bloqueio(*args):
            nonlocal verificadas
            verificadas += 1
            if verificadas == 1:
                Quadro.objects.filter(pk=self.quadro.id).update(documento=terminal, revisao=3)
            return tarefas_com_prazo(*args)

        hoje = date(2026, 11, 23)
        with patch("orbita.avisos.tarefas_com_prazo", side_effect=antes_do_bloqueio):
            self.assertEqual(enfileirar_prazos(hoje), 0)
        self.assertEqual(gravar(self.client, self.quadro, documento, revisao=3).status_code, 200)
        with patch("orbita.avisos.LOTE_AVISOS", 2):
            self.assertEqual(enfileirar_prazos(hoje), 5)
            self.assertEqual(enfileirar_prazos(hoje), 0)
        self.assertEqual(Notificacao.objects.filter(tipo=Notificacao.Tipo.PRAZO).count(), 5)

    @patch("orbita.assistente.responder", return_value="Confira <script> a aba Planejamento.")
    def test_assistente_respeita_equipe_e_envio_opcional_de_contexto(self, provedor):
        orientacao = {"orientacoes_ia": "Use o código MET no projeto mecânico."}
        self.assertEqual(self.membro.post(self.rota("orientar_assistente"), orientacao).status_code, 404)
        self.assertEqual(self.client.post(self.rota("orientar_assistente"), orientacao).status_code, 302)
        url = self.rota("assistente")
        pergunta = "Como criar um projeto?"
        dados = {"modo": "online", "pergunta": pergunta}
        resposta = self.membro.post(url, dados)
        self.assertContains(resposta, "&lt;script&gt;")
        provedor.assert_called_once_with(pergunta, "online", "")

        provedor.reset_mock()
        sem_consentimento = self.membro.post(url, dados | {"quadro": self.quadro.id})
        self.assertContains(sem_consentimento, "Autorize o envio")
        provedor.assert_not_called()
        self.membro.post(url, dados | {"quadro": self.quadro.id, "enviar_contexto": "on"})
        self.assertIn("Use o código MET", provedor.call_args.args[2])
        self.assertIn("Estrutura", provedor.call_args.args[2])

        provedor.reset_mock()
        outra = Equipe.objects.create(dono=self.dono, nome="Outra equipe")
        quadro = Quadro.objects.create(equipe=outra, documento=quadro_vazio("Outro projeto"))
        self.membro.post(url, dados | {"modo": "local", "quadro": quadro.id})
        provedor.assert_not_called()
        self.assertEqual(self.membro.get(reverse("assistente", args=[outra.id])).status_code, 404)

    @override_settings(OPENAI_API_KEY="chave-de-teste", ORB_OPENAI_MODEL="modelo-online",
                       ORB_OLLAMA_URL="http://127.0.0.1:11434", ORB_OLLAMA_MODEL="modelo-local")
    @patch("orbita.ia.solicitar_json")
    def test_contratos_independentes_dos_provedores(self, solicitar):
        solicitar.return_value = {"output": [{"type": "message", "content": [{"type": "output_text", "text": "Resposta online"}]}]}
        self.assertEqual(responder("Pergunta", "online"), "Resposta online")
        self.assertEqual(solicitar.call_args.args[0], "https://api.openai.com/v1/responses")
        self.assertIs(solicitar.call_args.args[1]["store"], False)
        self.assertEqual(solicitar.call_args.kwargs["cabecalhos"]["Authorization"], "Bearer chave-de-teste")
        solicitar.return_value = {"message": {"content": "Resposta local"}}
        self.assertEqual(responder("Pergunta", "local", "Contexto"), "Resposta local")
        self.assertEqual(solicitar.call_args.args[0], "http://127.0.0.1:11434/api/chat")
        self.assertEqual(solicitar.call_args.kwargs, {"local": True})
