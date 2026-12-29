"""A IA do Órbita com a OpenAI simulada: a conversa em passos, as permissões, a confirmação, o desfazer e cada ação."""
import json
from datetime import timedelta
from io import BytesIO
from unittest.mock import patch
from urllib.error import HTTPError
from uuid import uuid4

from django.test import Client, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from . import agente
from .agente_acoes import FERRAMENTAS, FORMATOS
from .models import AcessoQuadro, Afazer, Automacao, ConversaIA, Equipe, EventoAuditoria, Membro, Pessoa, Quadro
from .test_novidades import coluna, layout, t
from .tests import HASHERS, SENHA, historico, operar


def diz(texto):
    return {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": texto}]}


def usa(nome, /, **args):
    return {"type": "function_call", "id": f"fc_{uuid4().hex[:8]}", "call_id": f"c_{uuid4().hex[:8]}", "name": nome, "arguments": json.dumps(args)}


def nulos(nome, /, **args):
    """Os argumentos que o modo estrito obriga a mandar, com nulo no que não foi dito."""
    return dict.fromkeys(FERRAMENTAS[nome]["formato"]["parameters"]["properties"]) | args


def mudanca(tarefa, **campos):
    return {"tarefa": tarefa, "nome": None, "status": None, "responsaveis": None, "inicio": None, "fim": None, "prazo": None, "avanco": None,
            "horas_planejadas": None, "colunas": []} | campos


def nova(nome, **campos):
    return {"ref": None, "nome": nome, "grupo": None, "pai": None, "responsaveis": [], "status": None, "inicio": None, "fim": None, "prazo": None, "colunas": []} | campos


@override_settings(PASSWORD_HASHERS=HASHERS, OPENAI_API_KEY="chave-de-teste", ORB_OPENAI_MODEL="modelo", ORB_OPENAI_ESFORCO="low")
class AgenteTestes(TestCase):
    def setUp(self):
        self.lia, self.rui, self.ana = (Pessoa.objects.create_user(f"{n}@example.com", SENHA, first_name=n.title()) for n in ("lia", "rui", "ana"))
        self.equipe = Equipe.objects.create(nome="Obra", dono=self.lia)
        for pessoa in (self.lia, self.rui, self.ana):
            Membro.objects.create(equipe=self.equipe, pessoa=pessoa)
        self.colunas = [coluna("pessoa", "pessoa", nome="Responsável"), coluna("status", "status", nome="Status"), coluna("prazo", "prazo", nome="Prazo"),
                        coluna("tipo", "lista", nome="Tipo", opcoes=["Civil", "Elétrica"]), coluna("prio", "prioridade", nome="Prioridade"),
                        coluna("valor", "numero", nome="Valor"), coluna("visita", "prazo", nome="Visita"), coluna("obs", "texto", nome="Observação")]
        ontem = (timezone.localdate() - timedelta(days=1)).isoformat()
        self.quadro = Quadro.objects.create(equipe=self.equipe, documento={
            "titulo": "Ponte", "grupos": [{"id": "g1", "nome": "Projeto", "cor": "azul"}, {"id": "g2", "nome": "Entregues", "cor": "verde"}],
            "tarefas": [t("a", nome="Memorial", pessoa=str(self.rui.id), prazo=ontem), t("a1", nome="Cargas", pai="a"), t("b", nome="Desenho", campos={"tipo": "Civil"})],
            "layout": layout(*self.colunas)})
        self.client.force_login(self.lia)
        self.membro = Client()
        self.membro.force_login(self.rui)
        self.id = str(self.quadro.id)
        self.recebido = []

    # ------------------------------------------------------------ apoio
    def mandar(self, dados, cliente=None):
        return (cliente or self.client).post(reverse("api_ia"), json.dumps(dados), content_type="application/json")

    def pedir(self, *respostas, texto="Faça", cliente=None, conversa="", **extras):
        """Manda um pedido e segue os passos até a IA parar, com o modelo respondendo `respostas`, uma lista de itens por passo."""
        fila = list(respostas)

        def modelo(url, corpo, **_):
            self.recebido.append(json.loads(json.dumps(corpo)))
            return {"status": "completed", "output": fila.pop(0)}

        with patch("orbita.ia.solicitar_json", side_effect=modelo):
            r = self.mandar({"acao": "enviar", "texto": texto, "conversa": conversa} | extras, cliente)
            self.assertEqual(r.status_code, 200, r.content)
            while r.json()["continua"] and fila:
                r = self.mandar({"acao": "continuar", "conversa": r.json()["conversa"]} | extras, cliente)
                self.assertEqual(r.status_code, 200, r.content)
        return r.json()

    def fazer(self, nome, /, cliente=None, aceita=True, **args):
        """Uma ação só. Devolve (o que o modelo recebeu de volta, a tela)."""
        chamada = usa(nome, **nulos(nome, **args))
        tela = self.pedir([chamada], cliente=cliente)
        if tela["confirmar"]:
            r = self.mandar({"acao": "confirmar", "aceita": aceita, "conversa": tela["conversa"]}, cliente)
            self.assertEqual(r.status_code, 200, r.content)
            tela = r.json() | {"perguntou": tela["confirmar"]}
        itens = ConversaIA.objects.get(id=tela["conversa"]).itens
        saida = next(i["output"] for i in itens if i.get("type") == "function_call_output" and i["call_id"] == chamada["call_id"])
        return json.loads(saida), tela

    def desfazer(self, tela, cliente=None):
        acao = next(m for m in reversed(tela["mensagens"]) if m.get("desfazer"))
        r = self.mandar({"acao": "desfazer", "conversa": tela["conversa"], "mensagem": acao["id"]}, cliente)
        self.assertNotIn("erro", r.json())
        return r.json()

    def tarefas(self, quadro=None):
        return {x["id"]: x for x in Quadro.objects.get(id=(quadro or self.quadro).id).documento["tarefas"]}

    def doc(self):
        self.quadro.refresh_from_db()
        return self.quadro.documento

    # ------------------------------------------------------------ a conversa
    def test_formato_das_ferramentas_segue_o_modo_estrito(self):
        def conferir(esquema, onde):
            if "object" in (esquema["type"] if isinstance(esquema["type"], list) else [esquema["type"]]):
                self.assertIs(esquema["additionalProperties"], False, onde)
                self.assertEqual(set(esquema["required"]), set(esquema["properties"]), onde)
                for nome, campo in esquema["properties"].items():
                    conferir(campo, f"{onde}.{nome}")
            if "items" in esquema:
                conferir(esquema["items"], onde)
        for formato in FORMATOS:
            self.assertIs(formato["strict"], True)
            conferir(formato["parameters"], formato["name"])

    def test_pedido_em_passos_com_a_pagina_aberta_e_sem_guardar_na_openai(self):
        self.equipe.orientacoes_ia = "Use o código MET."
        self.equipe.save()
        tela = self.pedir(
            [{"type": "reasoning", "id": "rs_1", "summary": [], "encrypted_content": "x"}, usa("alterar_tarefas", quadro=self.id, mudancas=[mudanca("b", status="Feito")])],
            [diz("Pronto: **Desenho** está feito.")], texto="Conclua o desenho", quadro=self.id, tarefa="b")
        self.assertEqual([(m["de"], m["texto"]) for m in tela["mensagens"]],
                         [("eu", "Conclua o desenho"), ("acao", "Alterou “Desenho”: status"), ("ia", "Pronto: **Desenho** está feito.")])
        self.assertFalse(tela["continua"] or tela["ocupada"] or tela["confirmar"])
        self.assertEqual(self.tarefas()["b"]["status"], "feito")
        primeiro, segundo = self.recebido
        self.assertEqual((primeiro["model"], primeiro["store"], primeiro["reasoning"], len(primeiro["tools"])), ("modelo", False, {"effort": "low"}, len(FORMATOS)))
        self.assertIn("Lia", primeiro["instructions"])
        self.assertIn("Use o código MET.", primeiro["instructions"])
        self.assertIn('"nome_da_tarefa": "Desenho"', primeiro["input"][0]["content"])
        # o raciocínio e a chamada voltam ao modelo, na ordem, com o resultado depois
        self.assertEqual([i.get("type") for i in segundo["input"]], [None, "reasoning", "function_call", "function_call_output"])
        # a tela é de quem conversou, e continua lá depois de trocar de página
        self.assertEqual(len(self.client.get(reverse("api_ia"), {"conversa": tela["conversa"]}).json()["mensagens"]), 3)
        self.assertEqual(self.membro.get(reverse("api_ia"), {"conversa": tela["conversa"]}).json()["mensagens"], [])
        self.assertEqual(self.mandar({"acao": "continuar", "conversa": tela["conversa"]}, self.membro).status_code, 404)
        # o histórico guarda quem pediu, e que foi pela IA
        evento = EventoAuditoria.objects.get(alvo_id="b")
        self.assertEqual((evento.autor_id, evento.contexto["ia"]), (self.lia.id, True))
        self.assertTrue(historico(self.client, self.equipe)[0]["ia"])
        operar(self.client, self.quadro, {"tipo": "campo", "tarefa": "b", "campo": "nome", "antes": "Desenho", "valor": "Desenho final"})
        self.assertNotIn("ia", EventoAuditoria.objects.filter(alvo_id="b").latest("ocorrido_em").contexto)

    def test_sem_chave_sem_sessao_e_pedidos_invalidos(self):
        with override_settings(OPENAI_API_KEY=""):
            self.assertIs(self.client.get(reverse("api_ia")).json()["ligada"], False)
            r = self.mandar({"acao": "enviar", "texto": "Oi"})
            self.assertEqual((r.status_code, r.json()["codigo"]), (503, "sem_chave"))
        self.assertEqual(Client().get(reverse("api_ia")).status_code, 401)
        self.assertEqual(self.mandar({"acao": "enviar", "texto": "  "}).status_code, 400)
        self.assertEqual(self.mandar({"acao": "enviar", "texto": "x" * 4001}).status_code, 400)
        self.assertEqual(self.mandar({"acao": "outra"}).status_code, 400)
        self.assertEqual(self.mandar({"acao": "continuar", "conversa": str(uuid4())}).status_code, 404)
        self.assertFalse(ConversaIA.objects.exists())

    def test_falhas_da_openai_viram_mensagem_e_o_pedido_pode_ser_retomado(self):
        def recusar(codigo, corpo):
            return HTTPError("https://api.openai.com", codigo, "x", {}, BytesIO(json.dumps({"error": corpo}).encode()))
        casos = [(recusar(401, {"code": "invalid_api_key", "message": "sk-segredo"}), "recusou a chave"), (recusar(429, {"code": "insufficient_quota"}), "sem crédito"),
                 (recusar(429, {}), "limite de uso"), (recusar(503, {}), "instabilidade"), (TimeoutError(), "demorou demais"), (ValueError(), "não conseguiu ler")]
        for falha, trecho in casos:
            with self.subTest(trecho), patch("orbita.ia.solicitar_json", side_effect=falha), self.assertLogs("orbita.ia", "WARNING") as registro:
                r = self.mandar({"acao": "enviar", "texto": "Oi"})
                self.assertEqual(r.status_code, 502)
                self.assertIn(trecho, r.json()["erro"])
                self.assertTrue(r.json()["continua"])
                self.assertNotIn("sk-segredo", r.content.decode())
                if trecho == "recusou a chave":
                    self.assertNotIn("sk-segredo", registro.output[0])
        with patch("orbita.ia.solicitar_json", return_value={"output": [diz("Oi!")]}):
            self.assertEqual(self.mandar({"acao": "continuar", "conversa": r.json()["conversa"]}).json()["mensagens"][-1]["texto"], "Oi!")
        self.assertLessEqual(self.lia.conversas_ia.count(), agente.MAX_CONVERSAS)

    def test_resposta_cortada_argumento_invalido_e_limite_de_passos(self):
        with patch("orbita.ia.solicitar_json", return_value={"status": "incomplete", "output": [{"type": "reasoning", "id": "r"}]}):
            tela = self.mandar({"acao": "enviar", "texto": "Oi"}).json()
        self.assertIn("cortada", tela["mensagens"][-1]["texto"])
        self.assertNotIn("reasoning", [i.get("type") for i in ConversaIA.objects.get(id=tela["conversa"]).itens])
        ruim = usa("listar_quadros", inventado=1)
        tela = self.pedir([ruim, usa("nao_existe"), usa("listar_quadros", busca=None) | {"arguments": "{"}], [diz("Certo.")])
        self.assertEqual(sum("inválidos" in i["output"] for i in self.recebido[-1]["input"] if i.get("type") == "function_call_output"), 3)
        with patch.object(agente, "MAX_PASSOS", 2):
            tela = self.pedir([usa("listar_quadros", busca=None)], [usa("listar_quadros", busca=None)])
        self.assertFalse(tela["continua"])
        self.assertIn("continue", tela["mensagens"][-1]["texto"])

    def test_parar_no_meio_nao_faz_o_que_faltava(self):
        def modelo(*_, **__):
            conversa = ConversaIA.objects.get()
            self.assertEqual(self.mandar({"acao": "parar", "conversa": str(conversa.id)}).status_code, 200)
            return {"output": [usa("alterar_tarefas", quadro=self.id, mudancas=[mudanca("b", nome="X")])]}
        with patch("orbita.ia.solicitar_json", side_effect=modelo):
            tela = self.mandar({"acao": "enviar", "texto": "Renomeie"}).json()
        self.assertEqual((tela["continua"], self.tarefas()["b"]["nome"]), (False, "Desenho"))
        self.assertIn("Parei", tela["mensagens"][-1]["texto"])
        # duas ações no mesmo passo: a parada chega entre elas
        def parar_depois(acoes, **_):
            ConversaIA.objects.update(parar=True)
            return {"ok": True}
        with patch.dict(FERRAMENTAS["listar_quadros"], funcao=parar_depois):
            tela = self.pedir([usa("listar_quadros", busca=None), usa("alterar_tarefas", quadro=self.id, mudancas=[mudanca("b", nome="X")])], conversa=tela["conversa"])
        self.assertEqual((tela["continua"], self.tarefas()["b"]["nome"]), (False, "Desenho"))
        self.pedir([usa("alterar_tarefas", quadro=self.id, mudancas=[mudanca("b", nome="Y")])], [diz("Feito")], conversa=tela["conversa"])
        self.assertEqual(self.tarefas()["b"]["nome"], "Y")
        chamadas = {i["call_id"] for i in self.recebido[-1]["input"] if i.get("type") == "function_call"}
        self.assertEqual(chamadas, {i["call_id"] for i in self.recebido[-1]["input"] if i.get("type") == "function_call_output"})

    def test_a_tela_escolhe_o_id_da_conversa_nova_sem_tomar_a_de_outra_pessoa(self):
        chave = str(uuid4())
        self.assertEqual(self.pedir([diz("Oi")], conversa=chave)["conversa"], chave)
        do_rui = self.pedir([diz("Oi")], conversa=chave, cliente=self.membro)
        self.assertNotEqual(do_rui["conversa"], chave)
        self.assertEqual(ConversaIA.objects.get(id=chave).pessoa_id, self.lia.id)

    def test_um_pedido_por_vez_e_limite_por_hora(self):
        tela = self.pedir([diz("Oi")])
        ConversaIA.objects.update(ocupada_ate=timezone.now() + timedelta(seconds=60))
        r = self.mandar({"acao": "enviar", "texto": "Outra", "conversa": tela["conversa"]})
        self.assertEqual((r.status_code, r.json()["codigo"]), (409, "ocupada"))
        ConversaIA.objects.update(ocupada_ate=timezone.now() - timedelta(seconds=1))
        self.pedir([diz("Oi de novo")], conversa=tela["conversa"])
        with patch.object(agente, "PEDIDOS_POR_HORA", 2):
            r = self.mandar({"acao": "enviar", "texto": "Mais", "conversa": tela["conversa"]})
        self.assertEqual(r.status_code, 400)
        self.assertIn("nesta hora", r.json()["erro"])
        self.assertIsNone(ConversaIA.objects.get(id=tela["conversa"]).ocupada_ate)
        ConversaIA.objects.update(usada_em=timezone.now() - timedelta(days=8))
        self.assertEqual(self.client.get(reverse("api_ia"), {"conversa": tela["conversa"]}).json()["mensagens"], [])
        self.pedir([diz("Nova")])
        self.assertEqual(ConversaIA.objects.count(), 1)

    def test_conversa_longa_manda_so_os_pedidos_recentes_por_inteiro(self):
        conversa = ""
        for n in range(5):
            conversa = self.pedir([usa("listar_quadros", busca=None)], [diz(f"Resposta {n}")], texto=f"Pedido {n}", conversa=conversa)["conversa"]
        ultimo = self.recebido[-1]["input"]
        self.assertEqual([i["content"] for i in ultimo if i.get("role") == "assistant" and "type" not in i], ["Resposta 0"])
        self.assertEqual(sum(i.get("type") == "function_call" for i in ultimo), agente.TURNOS_INTEIROS + 1)
        chamadas = {i["call_id"] for i in ultimo if i.get("type") == "function_call"}
        self.assertEqual(chamadas, {i["call_id"] for i in ultimo if i.get("type") == "function_call_output"})

    # ------------------------------------------------------------ confirmação e desfazer
    def test_exclusao_espera_a_confirmacao_e_pode_ser_desfeita(self):
        chamada = usa("excluir_tarefas", quadro=self.id, tarefas=["a"])
        tela = self.pedir([chamada])
        self.assertEqual(tela["confirmar"], ["Excluir “Memorial” de «Ponte», com 1 subitem?"])
        self.assertEqual(len(self.tarefas()), 3)
        # escrever outra coisa vale como não
        tela = self.pedir([diz("Tudo bem, não excluí.")], texto="Deixa pra lá", conversa=tela["conversa"])
        self.assertEqual((len(self.tarefas()), tela["confirmar"]), (3, []))
        self.assertEqual(self.mandar({"acao": "confirmar", "aceita": True, "conversa": tela["conversa"]}).status_code, 400)
        _, tela = self.fazer("excluir_tarefas", quadro=self.id, tarefas=["a"], aceita=False)
        self.assertEqual((len(self.tarefas()), tela["mensagens"][-1].get("cancelada")), (3, True))
        antes = self.doc()["tarefas"]
        _, tela = self.fazer("excluir_tarefas", quadro=self.id, tarefas=["a"])
        self.assertEqual(set(self.tarefas()), {"b"})
        self.assertTrue(tela["continua"])
        tela = self.desfazer(tela)
        self.assertEqual([(x["id"], x["nome"], x.get("pai"), x["pessoa"], x["prazo"]) for x in self.doc()["tarefas"]], [(x["id"], x["nome"], x.get("pai"), x["pessoa"], x["prazo"]) for x in antes])
        self.assertTrue(next(m for m in tela["mensagens"] if m["de"] == "acao" and m["texto"].startswith("Excluiu"))["desfeita"])
        self.assertFalse(any(m.get("desfazer") for m in tela["mensagens"]))

    def test_desfazer_e_recusado_quando_alguem_mudou_depois(self):
        _, tela = self.fazer("alterar_tarefas", quadro=self.id, mudancas=[mudanca("b", nome="Desenho 2D", colunas=[{"coluna": "Valor", "valor": "1.234,5"}])])
        operar(self.membro, self.quadro, {"tipo": "campo", "tarefa": "b", "campo": "campos.valor", "antes": "1234.5", "valor": "9"})
        acao = next(m for m in tela["mensagens"] if m.get("desfazer"))
        r = self.mandar({"acao": "desfazer", "conversa": tela["conversa"], "mensagem": acao["id"]})
        self.assertEqual(r.status_code, 400)
        self.assertIn("já foi mudado", r.json()["erro"])
        self.assertEqual((self.tarefas()["b"]["nome"], self.tarefas()["b"]["campos"]["valor"]), ("Desenho 2D", "9"))

    # ------------------------------------------------------------ permissões
    def test_vale_o_acesso_de_quem_pede(self):
        fora = Quadro.objects.create(equipe=Equipe.objects.create(nome="Outra", dono=self.ana), documento=self.doc() | {"titulo": "Segredo"})
        Membro.objects.create(equipe=fora.equipe, pessoa=self.ana)
        for nome, args in (("ler_quadro", {}), ("ler_tarefa", {"tarefa": "a"}), ("mudar_quadro", {"acao": "renomear", "titulo": "X"}), ("ler_automacoes", {})):
            saida, _ = self.fazer(nome, quadro=str(fora.id), **args)
            self.assertIn("não existe ou esta pessoa não o vê", saida["erro"], nome)
        lista, _ = self.fazer("listar_quadros")
        self.assertNotIn("Segredo", json.dumps(lista, ensure_ascii=False))
        # quem não planeja não cria quadro, não muda responsável nem automação
        saida, _ = self.fazer("criar_quadro", self.membro, titulo="Novo", modelo="vazio", grupos=[], colunas=[])
        self.assertIn("não pode fazer isso", saida["erro"])
        saida, tela = self.fazer("alterar_tarefas", self.membro, quadro=self.id, mudancas=[mudanca("b", responsaveis=["Ana"])])
        self.assertIn("erro", saida)
        self.assertEqual((self.tarefas()["b"]["pessoa"], [m["de"] for m in tela["mensagens"]]), ("", ["eu"]))
        saida, _ = self.fazer("salvar_automacao", self.membro, quadro=self.id, nome="X", regra='{"quando":{"tipo":"criada"},"se":[],"entao":[{"tipo":"mover","grupo":"g2"}]}')
        self.assertIn("erro", saida)
        self.assertFalse(Automacao.objects.exists())
        # quem só vê o quadro lê, mas não altera
        self.quadro.privado = True
        self.quadro.save()
        AcessoQuadro.objects.create(quadro=self.quadro, pessoa=self.rui, nivel="ver")
        saida, _ = self.fazer("ler_quadro", self.membro, quadro=self.id)
        self.assertIs(saida.get("pode_alterar"), False)
        for nome, args in (("alterar_tarefas", {"mudancas": [mudanca("b", nome="X")]}), ("escrever_atualizacao", {"tarefa": "b", "texto": "Oi"}), ("excluir_tarefas", {"tarefas": ["b"]})):
            saida, tela = self.fazer(nome, self.membro, quadro=self.id, **args)
            self.assertIn("só pode ver", saida["erro"], nome)
            self.assertNotIn("perguntou", tela)

    # ------------------------------------------------------------ ler
    def test_leituras_trazem_nomes_e_contas_prontas(self):
        saida, _ = self.fazer("ler_quadro", quadro=self.id)
        memorial = saida["grupos"][0]["tarefas"][0]
        self.assertEqual((memorial["nome"], memorial["responsaveis"], memorial["atrasada"]), ("Memorial", ["Rui"], True))
        self.assertEqual((saida["tarefas_no_quadro"], saida["encontradas"], saida["pessoas"]), (3, 3, ["Ana", "Lia", "Rui"]))
        self.assertIn({"nome": "Tipo", "tipo": "lista", "opcoes": ["Civil", "Elétrica"]}, saida["colunas"])
        for filtro, nomes in (({"situacao": "atrasadas"}, ["Memorial"]), ({"responsavel": "Rui"}, ["Memorial"]), ({"busca": "civil"}, ["Desenho"]), ({"situacao": "sem_responsavel"}, ["Cargas", "Desenho"])):
            saida, _ = self.fazer("ler_quadro", quadro="Ponte", **filtro)
            self.assertEqual([x["nome"] for g in saida["grupos"] for x in g["tarefas"]], nomes, filtro)
        saida, _ = self.fazer("ler_quadro", quadro=self.id, responsavel="Zé")
        self.assertIn("Opções: Ana, Lia, Rui", saida["erro"])
        saida, _ = self.fazer("ler_tarefa", quadro=self.id, tarefa="Memorial")
        self.assertEqual([x["nome"] for x in saida["subitens"]], ["Cargas"])
        saida, _ = self.fazer("buscar", termo="desen")
        self.assertEqual([x["nome"] for x in saida["tarefas"]], ["Desenho"])
        saida, _ = self.fazer("analisar_quadros", agrupar="responsavel", so_principais=True)
        self.assertEqual(saida["geral"] | {}, {"total": 2, "abertas": 2, "atrasadas": 1, "sem_data": 1, "sem_responsavel": 1})
        self.assertEqual({x["nome"]: x["atrasadas"] for x in saida["por_responsavel"]}, {"Rui": 1, "Sem responsável": 0})
        saida, _ = self.fazer("minhas_atividades", self.membro, incluir_concluidas=False)
        self.assertEqual([(x["titulo"], x["atrasada"]) for x in saida["itens"]], [("Memorial", True)])
        _, tela = self.fazer("mostrar_link", pagina="carteira")
        self.assertEqual((tela["mensagens"][-1]["texto"], tela["mensagens"][-1]["url"]), ("Abrir Carteira", reverse("carteira", args=[self.equipe.id])))

    # ------------------------------------------------------------ tarefas
    def test_cria_projeto_com_subitens_e_desfaz(self):
        saida, tela = self.fazer("criar_tarefas", quadro=self.id, tarefas=[
            nova("Passarela", ref="p", grupo="Projeto", responsaveis=["eu", "Rui"], prazo="2027-03-01", colunas=[{"coluna": "Tipo", "valor": "eletrica"}, {"coluna": "Visita", "valor": "5/2/2027"}]),
            nova("Cálculo", pai="p", responsaveis=["Rui"], inicio="2027-01-04", fim="2027-01-08"), nova("Detalhe", pai="p"), nova("Escada", pai="a")])
        self.assertEqual(len(saida["criadas"]), 4)
        doc, ids = self.doc(), {x["nome"]: x["id"] for x in saida["criadas"]}
        self.assertEqual([x["nome"] for x in doc["tarefas"]], ["Memorial", "Cargas", "Escada", "Desenho", "Passarela", "Cálculo", "Detalhe"])
        mae = self.tarefas()[ids["Passarela"]]
        self.assertEqual((mae["pessoa"], mae["pessoas"], mae["campos"]["tipo"], mae["campos"]["visita"]), (str(self.lia.id), [str(self.lia.id), str(self.rui.id)], "Elétrica", "2027-02-05"))
        self.assertEqual(self.tarefas()[ids["Cálculo"]]["pai"], ids["Passarela"])
        self.desfazer(tela)
        self.assertEqual(set(self.tarefas()), {"a", "a1", "b"})
        for tarefas, trecho in (([nova("X", colunas=[{"coluna": "Tipo", "valor": "Naval"}])], "não existe em opções de Tipo"), ([nova("X", inicio="2027-01-04")], "início e término"),
                                ([nova("X", pai="zz")], "não existe em"), ([nova("X", prazo="amanhã")], "AAAA-MM-DD")):
            saida, _ = self.fazer("criar_tarefas", quadro=self.id, tarefas=tarefas)
            self.assertIn(trecho, saida["erro"])
        _, tela = self.fazer("criar_tarefas", quadro=self.id, tarefas=[nova(f"T{n}") for n in range(61)], aceita=False)
        self.assertEqual((tela["perguntou"], len(self.tarefas())), (["Criar 61 tarefas em «Ponte»?"], 3))

    def test_altera_move_e_desfaz(self):
        antes = self.tarefas()
        _, tela = self.fazer("alterar_tarefas", quadro=self.id, mudancas=[
            mudanca("b", status="Feito", responsaveis=["Ana", "Rui"], prazo="2027-02-10", avanco=100, horas_planejadas=12, colunas=[{"coluna": "Prioridade", "valor": "alta"}]),
            mudanca("a", nome="Memorial de cálculo", prazo="")])
        depois = self.tarefas()
        self.assertEqual((depois["b"]["status"], depois["b"]["pessoa"], depois["b"]["prazo"], depois["b"]["campos"]["prio"]), ("feito", str(self.ana.id), "2027-02-10", "Alta"))
        self.assertEqual((depois["a"]["nome"], depois["a"]["prazo"]), ("Memorial de cálculo", ""))
        self.desfazer(tela)
        voltou = self.tarefas()
        for chave in antes:
            for campo in ("nome", "status", "pessoa", "prazo", "campos"):
                self.assertEqual(voltou[chave].get(campo) or "", antes[chave].get(campo) or "", (chave, campo))
        saida, _ = self.fazer("alterar_tarefas", quadro=self.id, mudancas=[mudanca("a1")])
        self.assertEqual(saida["alteradas"], 0)
        _, tela = self.fazer("mover_tarefas", quadro=self.id, tarefas=["a"], grupo="Entregues")
        self.assertEqual({k: v["grupo"] for k, v in self.tarefas().items()}, {"a": "g2", "a1": "g2", "b": "g1"})
        self.desfazer(tela)
        self.assertEqual([(x["id"], x["grupo"]) for x in self.doc()["tarefas"]], [("a", "g1"), ("a1", "g1"), ("b", "g1")])
        self.fazer("mover_tarefas", quadro=self.id, tarefas=["b"], pai="a")
        self.assertEqual([(x["id"], x.get("pai") or "") for x in self.doc()["tarefas"]], [("a", ""), ("a1", "a"), ("b", "a")])
        self.fazer("mover_tarefas", quadro=self.id, tarefas=["a1"], grupo="Projeto")
        self.assertEqual([(x["id"], x.get("pai") or "") for x in self.doc()["tarefas"]], [("a", ""), ("b", "a"), ("a1", "")])
        saida, _ = self.fazer("mover_tarefas", quadro=self.id, tarefas=["a"], pai="b")
        self.assertIn("dentro dela mesma", saida["erro"])

    def test_atualizacao_arquivo_vinculo_e_etapas(self):
        self.fazer("escrever_atualizacao", quadro=self.id, tarefa="b", texto="Enviado para **revisão**")
        nota = next(m for m in self.tarefas()["b"]["conversa"] if m["tipo"] == "nota")
        self.assertEqual((nota["texto"], nota["autor"]), ("Enviado para **revisão**", "Lia"))
        _, tela = self.fazer("ligar_tarefas", quadro=self.id, tarefa="b", depende_de="a", tipo="TI", dias=2, remover=False)
        self.assertEqual(self.tarefas()["b"]["predecessoras"], ["a"])
        self.desfazer(tela)
        self.assertFalse(self.tarefas()["b"].get("predecessoras"))
        moldes, _ = self.fazer("ler_moldes", quadro=self.id)
        molde = next(m for m in moldes["moldes"] if m["nome"].startswith("Marcos"))
        saida, _ = self.fazer("criar_etapas", quadro=self.id, tarefa="b", molde=molde["molde"], pessoas=[])
        self.assertEqual(saida["criadas"], len(molde["etapas"]))
        self.assertEqual(sum(x.get("pai") == "b" for x in self.tarefas().values()), len(molde["etapas"]))
        _, tela = self.fazer("arquivar_tarefas", quadro=self.id, tarefas=["a", "a1"])
        self.assertEqual(tela["perguntou"], ["Arquivar “Memorial”, “Cargas” de «Ponte»?"])
        self.assertFalse({"a", "a1"} & set(self.tarefas()))

    def test_registra_le_e_resolve_pendencias(self):
        self.fazer("registrar_pendencia", quadro=self.id, tarefa="b", tipo="cliente", descricao="Carga do piso", com_quem="Cliente", prazo="2027-01-10", trava=True)
        self.fazer("registrar_pendencia", quadro=self.id, tarefa="b", tipo="informacao", descricao="Vão da porta", com_quem="eu", prazo=None, trava=False)
        saida, _ = self.fazer("ler_pendencias", quadro=self.id, tarefa=None)
        self.assertEqual([(t["id"], t["abertas"], t["travam"], t["mais_urgente"], t["quem"]) for t in saida["tarefas"]], [("b", 2, 1, "Resposta do cliente: Carga do piso", "Cliente")])
        itens = self.fazer("ler_pendencias", quadro=self.id, tarefa="b")[0]["pendencias"]
        self.assertEqual({p["quem"] for p in itens}, {"Cliente", "Lia"})
        carga = next(p for p in itens if p["descricao"] == "Carga do piso")
        _, tela = self.fazer("resolver_pendencia", quadro=self.id, tarefa="b", pendencia=carga["id"], como="500 kg/m²")
        self.assertIn("?pendencias=b", json.dumps(tela))
        self.assertEqual(self.fazer("ler_pendencias", quadro=self.id, tarefa=None)[0]["tarefas"][0]["travam"], 0)

    def test_transfere_para_outro_quadro_e_volta(self):
        outro = Quadro.objects.create(equipe=self.equipe, documento=self.doc() | {"titulo": "Túnel", "tarefas": []})
        _, tela = self.fazer("transferir_tarefas", quadro=self.id, tarefas=["a"], destino=str(outro.id), grupo="Entregues", copiar=False)
        self.assertEqual(tela["perguntou"], ["Mover 1 tarefa de «Ponte» para «Túnel»?"])
        self.assertEqual((set(self.tarefas()), sorted(x["nome"] for x in self.tarefas(outro).values())), ({"b"}, ["Cargas", "Memorial"]))
        self.desfazer(tela)
        self.assertEqual((len(self.tarefas()), len(self.tarefas(outro))), (3, 0))

    # ------------------------------------------------------------ quadros
    def test_cria_quadro_com_grupos_e_colunas_e_desfaz(self):
        saida, tela = self.fazer("criar_quadro", titulo="Barragem", modelo="vazio", grupos=["Estudos", "Obra"], colunas=[
            {"nome": "Disciplina", "tipo": "lista", "opcoes": ["Civil", "Mecânica"]}, {"nome": "Real", "tipo": "avanco", "opcoes": []}])
        quadro = Quadro.objects.get(id=saida["id"])
        self.assertEqual([g["nome"] for g in quadro.documento["grupos"]], ["Estudos", "Obra"])
        self.assertEqual([c["nome"] for c in quadro.documento["layout"]["colunas"]], ["Responsável", "Cronograma", "Status", "Prazo", "Arquivos", "Disciplina", "Real"])
        self.assertEqual([a["tipo"] for a in quadro.documento["layout"]["abas"]], ["tabela", "tabela", "kanban"])
        self.desfazer(tela)
        self.assertFalse(Quadro.objects.para(self.lia).filter(id=quadro.id).exists())
        saida, _ = self.fazer("criar_quadro", titulo="Ordens", modelo="os", grupos=[], colunas=[])
        self.assertIn("Coordenador", [c["nome"] for c in Quadro.objects.get(id=saida["id"]).documento["layout"]["colunas"]])

    def test_muda_quadro_grupos_colunas_e_visualizacoes(self):
        _, tela = self.fazer("mudar_quadro", quadro=self.id, acao="renomear", titulo="Ponte nova")
        self.assertEqual(self.doc()["titulo"], "Ponte nova")
        self.desfazer(tela)
        self.assertEqual(self.doc()["titulo"], "Ponte")
        saida, _ = self.fazer("mudar_quadro", quadro=self.id, acao="duplicar_sem_tarefas", titulo="Modelo de ponte")
        self.assertEqual(Quadro.objects.get(id=saida["id"]).documento["tarefas"], [])
        self.fazer("mudar_grupos", quadro=self.id, acao="criar", nome="Obra")
        _, tela = self.fazer("mudar_grupos", quadro=self.id, acao="renomear", grupo="Obra", nome="Campo")
        self.assertEqual([g["nome"] for g in self.doc()["grupos"]], ["Projeto", "Entregues", "Campo"])
        self.desfazer(tela)
        self.fazer("mudar_grupos", quadro=self.id, acao="excluir", grupo="Obra")
        self.assertEqual([g["nome"] for g in self.doc()["grupos"]], ["Projeto", "Entregues"])
        coluna_ = dict(quadro=self.id, opcoes=[])
        self.fazer("mudar_colunas", **coluna_ | {"acao": "criar", "nova": {"nome": "Fornecedor", "tipo": "texto", "opcoes": []}})
        self.fazer("mudar_colunas", **coluna_ | {"acao": "acrescentar_opcoes", "coluna": "Tipo", "opcoes": ["Naval", "Civil"]})
        _, tela = self.fazer("mudar_colunas", **coluna_ | {"acao": "ocultar", "coluna": "Fornecedor"})
        colunas = {c["nome"]: c for c in self.doc()["layout"]["colunas"]}
        self.assertEqual((colunas["Tipo"]["opcoes"], colunas["Fornecedor"]["oculta"]), (["Civil", "Elétrica", "Naval"], True))
        self.desfazer(tela)
        _, tela = self.fazer("mudar_colunas", **coluna_ | {"acao": "excluir", "coluna": "Tipo"})
        self.assertIn("valores de 1 tarefa", tela["perguntou"][0])
        self.assertNotIn("Tipo", [c["nome"] for c in self.doc()["layout"]["colunas"]])
        self.fazer("criar_visualizacao", quadro=self.id, tipo="tabela", nome="Do Rui", agrupar="Prioridade", filtro=[
            {"coluna": "responsavel", "condicao": "igual", "valor": "Rui"}, {"coluna": "Prioridade", "condicao": "igual", "valor": "Alta"}, {"coluna": "prazo", "condicao": "atrasado", "valor": None}])
        aba = self.doc()["layout"]["abas"][-1]
        self.assertEqual((aba["nome"], aba["agrupar"], aba["avancado"]["regras"]), ("Do Rui", "prio", [
            {"campo": "pessoa", "op": "igual", "valor": str(self.rui.id)}, {"campo": "prio", "op": "igual", "valor": "Alta"}, {"campo": "prazo", "op": "atrasado"}]))

    def test_automacao_mostra_a_frase_antes_de_ligar(self):
        campos_, _ = self.fazer("ler_automacoes", quadro=self.id)
        self.assertIn("status", [c["id"] for c in campos_["campos"]])
        regra = {"quando": {"tipo": "muda", "campo": "status", "valor": "feito"}, "se": [], "entao": [{"tipo": "mover", "grupo": "g2"}]}
        _, tela = self.fazer("salvar_automacao", quadro=self.id, nome="Entregar", regra=json.dumps(regra))
        self.assertIn("Entregues", tela["perguntou"][0])
        automacao = Automacao.objects.get()
        self.fazer("alterar_tarefas", quadro=self.id, mudancas=[mudanca("b", status="Feito")])
        self.assertEqual(self.tarefas()["b"]["grupo"], "g2")
        self.fazer("mudar_automacao", quadro=self.id, automacao=str(automacao.id), acao="desligar")
        self.assertFalse(Automacao.objects.get().ativa)
        self.fazer("mudar_automacao", quadro=self.id, automacao=str(automacao.id), acao="excluir")
        self.assertFalse(Automacao.objects.exists())
        for ruim in ("{", '{"quando":{"tipo":"muda","campo":"nada"},"se":[],"entao":[]}'):
            saida, tela = self.fazer("salvar_automacao", quadro=self.id, nome="X", regra=ruim)
            self.assertIn("erro", saida)
            self.assertNotIn("perguntou", tela)

    def test_to_do_pessoal(self):
        item = dict.fromkeys(("id", "titulo", "data", "hora", "prioridade", "status", "notas", "repete"))
        saida, tela = self.fazer("salvar_no_to_do", itens=[item | {"titulo": "Ligar para o cliente", "data": "2027-01-05", "hora": "09:30"}])
        feito = Afazer.objects.get()
        self.assertEqual((feito.pessoa_id, feito.titulo, feito.hora.isoformat()), (self.lia.id, "Ligar para o cliente", "09:30:00"))
        chave = saida["itens"][0]["id"]
        _, outra = self.fazer("salvar_no_to_do", itens=[item | {"id": chave, "data": "2027-01-06", "status": "feito"}])
        self.assertEqual(Afazer.objects.get().status, "feito")
        self.desfazer(outra)
        self.assertEqual((Afazer.objects.get().status, Afazer.objects.get().data.isoformat()), ("nao", "2027-01-05"))
        saida, _ = self.fazer("salvar_no_to_do", self.membro, itens=[item | {"id": chave, "titulo": "Meu"}])
        self.assertIn("não é do To Do pessoal", saida["erro"])
        self.desfazer(tela)
        self.assertFalse(Afazer.objects.exists())

    def test_erro_inesperado_numa_acao_nao_perde_a_conversa(self):
        with patch.dict(FERRAMENTAS["listar_quadros"], funcao=lambda *_, **__: 1 / 0), self.assertLogs("orbita.ia", "ERROR"):
            saida, tela = self.fazer("listar_quadros")
        self.assertIn("não foi concluída", saida["erro"])
        self.assertEqual(self.pedir([diz("Desculpe.")], conversa=tela["conversa"])["mensagens"][-1]["texto"], "Desculpe.")
