"""Colunas com ajustes, votação, conversas, repetição, conexões, painel com vários quadros, regras de cor e transferência."""
import uuid
from copy import deepcopy
from datetime import date
from unittest.mock import patch

from django.core.exceptions import ValidationError
from django.test import Client, SimpleTestCase, TestCase, override_settings
from django.urls import reverse

from .conversas import EXCLUIDA
from .cronogramas import SEG_A_SEX
from .documentos import quadro_vazio, validar_documento, validar_modulos
from .models import Afazer, ArquivoQuadro, Equipe, EventoAuditoria, Membro, Notificacao, Pessoa, Quadro, VinculoAvanco
from .recorrencia import descrever, proxima_data, validar_recorrencia
from .tests import HASHERS, SENHA, gravar

HOJE = date(2027, 1, 13)  # quarta-feira


def t(chave, **extra):
    return {"id": chave, "grupo": "g1", "nome": f"Tarefa {chave}", "pessoa": "", "status": "nao", "inicio": "", "fim": "", "prazo": ""} | extra


def layout(*colunas, **aba):
    return {"colunas": list(colunas), "abas": [{"id": "tabela", "tipo": "tabela", "nome": "Quadro principal"} | aba]}


def coluna(chave, tipo, **extra):
    return {"id": chave, "tipo": tipo, "nome": extra.pop("nome", chave)} | extra


class AjustesTestes(SimpleTestCase):
    def test_guarda_formato_botao_e_conexao_e_descarta_o_que_nao_e_do_tipo(self):
        destino = str(uuid.uuid4())
        colunas = [
            coluna("valor", "numero", unidade="R$", lado="antes", casas=2, agregar="media", rotulo="x"),
            coluna("conta", "formula", formula='=SE({valor} > 10; "Alto"; "Baixo")', casas=9, agregar="soma"),
            coluna("acao", "botao", rotulo="Começar", alvo="status", valor="andamento", unidade="kg"),
            coluna("ligadas", "itens", quadro=destino.upper()),
            coluna("reflexo", "reflexo", conexao="ligadas", origem="prazo", agregar="max"),
            coluna("ruim", "itens", quadro="nada"),
        ]
        limpas = {c["id"]: c for c in validar_modulos(layout(*colunas))["colunas"]}
        self.assertEqual(limpas["valor"], coluna("valor", "numero", unidade="R$", lado="antes", casas=2, agregar="media"))
        self.assertEqual(limpas["conta"], coluna("conta", "formula", formula=colunas[1]["formula"]))
        self.assertEqual(limpas["acao"], coluna("acao", "botao", rotulo="Começar", alvo="status", valor="andamento"))
        self.assertEqual(limpas["ligadas"]["quadro"], destino)
        self.assertEqual(limpas["reflexo"], colunas[4])
        self.assertNotIn("quadro", limpas["ruim"])
        with self.assertRaises(ValidationError):
            validar_modulos(layout(coluna("c", "formula", formula="1" * 2001)))

    def test_regras_salvas_conferem_campo_operador_e_cor(self):
        boa = {"campo": "prazo", "op": "atrasado", "valor": "sobra"}
        salvo = validar_modulos(layout(
            coluna("c1", "texto"),
            avancado={"modo": "some", "regras": [boa, {"campo": "c1", "op": "contem", "valor": " NR-10 "}, {"campo": "saiu", "op": "vazio"}]},
            realce=[boa | {"cor": "#FF0000", "alvo": "celula"}, {"campo": "saiu", "op": "vazio", "cor": "#00ff00"}],
        ))["abas"][0]
        self.assertEqual(salvo["avancado"], {"modo": "some", "regras": [{"campo": "prazo", "op": "atrasado"}, {"campo": "c1", "op": "contem", "valor": "NR-10"}]})
        self.assertEqual(salvo["realce"], [{"campo": "prazo", "op": "atrasado", "cor": "#ff0000", "alvo": "celula"}])
        for ruim in ({"avancado": {"modo": "every", "regras": [{"campo": "prazo", "op": "apagar"}]}},
                     {"avancado": {"modo": "nunca", "regras": []}},
                     {"realce": [boa | {"cor": "red"}]}, {"realce": [boa | {"cor": "#ff0000"}] * 21}):
            with self.assertRaises(ValidationError):
                validar_modulos(layout(**ruim))

    def test_painel_guarda_os_quadros_sem_repetir(self):
        q = str(uuid.uuid4())
        base = layout()
        base["abas"].append({"id": "p", "tipo": "painel", "nome": "Painel", "quadros": [q, q]})
        self.assertEqual(validar_modulos(base)["abas"][1]["quadros"], [q])
        base["abas"][1]["quadros"] = ["outro"]
        with self.assertRaises(ValidationError):
            validar_modulos(base)


class ProximaDataTestes(SimpleTestCase):
    def seguinte(self, data, regra, hoje=date(2027, 1, 1)):
        return proxima_data(date.fromisoformat(data), regra, hoje, SEG_A_SEX)

    def test_mes_volta_para_o_dia_original_depois_de_fevereiro(self):
        regra = {"cada": 1, "unidade": "mes", "dia": 31}
        self.assertEqual(self.seguinte("2027-01-31", regra), date(2027, 2, 28))
        self.assertEqual(self.seguinte("2027-02-28", regra), date(2027, 3, 31))
        self.assertEqual(self.seguinte("2028-02-29", {"cada": 1, "unidade": "ano"}), date(2029, 2, 28))

    def test_pula_o_que_ja_passou_e_respeita_dias_uteis_e_o_limite(self):
        self.assertEqual(self.seguinte("2026-11-02", {"cada": 2, "unidade": "semana"}, HOJE), date(2027, 1, 25))
        self.assertEqual(self.seguinte("2027-01-15", {"cada": 1, "unidade": "util"}), date(2027, 1, 18))
        self.assertIsNone(self.seguinte("2027-01-15", {"cada": 1, "unidade": "semana", "ate": "2027-01-21"}))
        self.assertIsNone(proxima_data(date(9999, 12, 31), {"cada": 1, "unidade": "ano"}, HOJE, SEG_A_SEX))

    def test_regra_invalida_e_recusada(self):
        self.assertIsNone(validar_recorrencia(None))
        self.assertEqual(descrever(validar_recorrencia({"cada": 2, "unidade": "mes", "ate": "2027-12-31", "x": 1})), "A cada 2 meses, até 31/12/2027")
        for ruim in ({"cada": 0, "unidade": "dia"}, {"cada": True, "unidade": "dia"}, {"cada": 1, "unidade": "hora"}, {"cada": 1, "unidade": "dia", "ate": "logo"}, "dia"):
            with self.assertRaises(ValidationError):
                validar_recorrencia(ruim)


@override_settings(PASSWORD_HASHERS=HASHERS)
class Base(TestCase):
    def setUp(self):
        self.lia = Pessoa.objects.create_user("lia@example.com", SENHA, first_name="Lia")
        self.rui = Pessoa.objects.create_user("rui@example.com", SENHA, first_name="Rui")
        self.equipe = Equipe.objects.create(nome="Engenharia", dono=self.lia)
        Membro.objects.bulk_create([Membro(equipe=self.equipe, pessoa=p) for p in (self.lia, self.rui)])
        self.client.force_login(self.lia)
        self.do_rui = Client()
        self.do_rui.force_login(self.rui)
        for alvo in ("orbita.quadros.timezone.localdate", "orbita.afazeres.timezone.localdate"):
            p = patch(alvo, return_value=HOJE)
            p.start()
            self.addCleanup(p.stop)

    def quadro(self, *tarefas, titulo="Projeto", equipe=None, **extra):
        doc = quadro_vazio(titulo) | {"tarefas": list(tarefas)} | extra
        return Quadro.objects.create(equipe=equipe or self.equipe, documento=doc)

    def operar(self, quadro, *operacoes, cliente=None):
        return (cliente or self.client).post(reverse("api_operacoes", args=[quadro.id]),
                                             {"operacao": str(uuid.uuid4()), "operacoes": list(operacoes)}, content_type="application/json")

    def campo(self, quadro, tarefa, campo, antes, valor, cliente=None):
        r = self.operar(quadro, {"tipo": "campo", "tarefa": tarefa, "campo": campo, "antes": antes, "valor": valor}, cliente=cliente)
        self.assertEqual(r.status_code, 200, r.content)
        return self.tarefas(quadro)

    def tarefas(self, quadro):
        quadro.refresh_from_db()
        return {x["id"]: x for x in quadro.documento["tarefas"]}


class VotacaoTestes(Base):
    def setUp(self):
        super().setUp()
        self.q = self.quadro(t("t1"), layout=layout(coluna("voto", "votacao"), coluna("obs", "texto")))
        self.a, self.b = str(self.lia.id), str(self.rui.id)

    def voto(self):
        return self.tarefas(self.q)["t1"].get("campos", {}).get("voto", "")

    def test_votos_ao_mesmo_tempo_se_somam_e_cada_um_tira_so_o_seu(self):
        self.campo(self.q, "t1", "campos.voto", "", self.a)
        self.campo(self.q, "t1", "campos.voto", "", self.b, cliente=self.do_rui)  # ainda não tinha visto o voto da Lia
        self.assertEqual(self.voto(), f"{self.a},{self.b}")
        self.campo(self.q, "t1", "campos.voto", f"{self.a},{self.b}", "", cliente=self.do_rui)
        self.assertEqual(self.voto(), self.a)

    def test_gravacao_inteira_nao_vota_pelos_outros(self):
        doc = deepcopy(self.q.documento)
        doc["tarefas"][0]["campos"] = {"voto": f"{self.a},{self.b}"}
        doc["tarefas"].append(t("t2", campos={"voto": self.b, "obs": "ok"}))
        self.assertEqual(gravar(self.client, self.q, doc).status_code, 200)
        tarefas = self.tarefas(self.q)
        self.assertEqual(tarefas["t1"]["campos"], {"voto": self.a})
        self.assertEqual(tarefas["t2"]["campos"], {"obs": "ok"})


class ConversaTestes(Base):
    def setUp(self):
        super().setUp()
        antiga = {"tipo": "nota", "texto": "De antes", "autor": "Lia", "data": "2026-12-01T10:00:00Z"}
        self.q = self.quadro(t("t1", conversa=[antiga]))
        self.antiga = antiga

    def notas(self):
        return self.tarefas(self.q)["t1"]["conversa"]

    def acao(self, nota, acao, cliente=None, **extra):
        return self.operar(self.q, {"tipo": "conversa", "tarefa": "t1", "nota": nota, "acao": acao, **extra}, cliente=cliente)

    def publicar(self, texto="Primeira"):
        doc = deepcopy(self.q.documento)
        doc["tarefas"][0]["conversa"].append({"tipo": "nota", "texto": texto, "autor": "Outra pessoa", "data": "2027-01-13T10:00:00Z",
                                              "autor_id": str(self.rui.id), "fixada": True, "reacoes": {"👍": [str(self.rui.id)]}})
        self.assertEqual(gravar(self.client, self.q, doc).status_code, 200)
        return self.notas()[-1]

    def test_nota_nova_recebe_autor_e_id_do_servidor(self):
        nota = self.publicar()
        self.assertEqual((nota["autor"], nota["autor_id"]), ("Lia", str(self.lia.id)))
        self.assertTrue(uuid.UUID(nota["id"]))
        self.assertFalse({"fixada", "reacoes"} & set(nota))
        self.assertEqual(self.notas()[0], self.antiga)

    def test_responder_avisa_o_autor_e_vai_para_a_mesma_conversa(self):
        nota = self.publicar()
        self.assertEqual(self.acao(nota["id"], "responder", self.do_rui, texto="Resposta").status_code, 200)
        resposta = self.notas()[-1]
        self.assertEqual((resposta["resposta"], resposta["autor"]), (nota["id"], "Rui"))
        aviso = Notificacao.objects.get(destinatario__pessoa=self.lia)
        self.assertEqual((aviso.tipo, aviso.mensagem), ("mencao", "Rui respondeu à sua atualização na tarefa «Tarefa t1»."))
        # resposta de resposta fica no mesmo fio
        self.assertEqual(self.acao(resposta["id"], "responder", texto="E mais").status_code, 200)
        self.assertEqual(self.notas()[-1]["resposta"], nota["id"])

    def test_editar_so_o_proprio_texto_e_o_historico_guarda_o_anterior(self):
        nota = self.publicar()
        self.assertEqual(self.acao(nota["id"], "editar", self.do_rui, texto="Trocado").status_code, 400)
        self.assertEqual(self.acao(nota["id"], "editar", texto="Corrigida").status_code, 200)
        self.assertEqual((self.notas()[-1]["texto"], self.notas()[-1]["editada"]), ("Corrigida", True))
        evento = EventoAuditoria.objects.filter(objeto="tarefa").latest("id")
        self.assertEqual(evento.mudancas["conversa_editada"], {"antes": "Primeira", "depois": "Corrigida"})
        # nota de antes desta versão não diz de quem é: ninguém edita
        self.assertEqual(self.acao(self.antiga["data"], "editar", texto="x").status_code, 400)

    def test_excluir_guarda_o_lugar_e_quem_planeja_pode_excluir_a_dos_outros(self):
        nota = self.publicar()
        self.assertEqual(self.acao(nota["id"], "excluir", self.do_rui).status_code, 400)
        self.assertEqual(self.acao(self.antiga["data"], "excluir").status_code, 200)
        primeira, segunda = self.notas()
        self.assertEqual((primeira["texto"], primeira["excluida"], segunda["texto"]), (EXCLUIDA, True, "Primeira"))
        self.assertEqual(self.acao(primeira["id"], "reagir", emoji="👍").status_code, 400)

    def test_reagir_e_fixar(self):
        nota = self.publicar()["id"]
        self.assertEqual(self.acao(nota, "reagir", emoji="👍").status_code, 200)
        self.assertEqual(self.acao(nota, "reagir", self.do_rui, emoji="👍").status_code, 200)
        self.assertEqual(self.notas()[-1]["reacoes"], {"👍": [str(self.lia.id), str(self.rui.id)]})
        self.assertEqual(self.acao(nota, "reagir", emoji="👍", ligar=False).status_code, 200)
        self.assertEqual(self.notas()[-1]["reacoes"], {"👍": [str(self.rui.id)]})
        self.assertEqual(self.acao(nota, "reagir", emoji="💣").status_code, 400)
        self.assertEqual(self.acao(nota, "fixar", self.do_rui).status_code, 200)
        self.assertTrue(self.notas()[-1]["fixada"])
        self.assertEqual(self.acao(nota, "fixar", ligar=False).status_code, 200)
        self.assertNotIn("fixada", self.notas()[-1])

    def test_aba_antiga_do_navegador_nao_apaga_o_que_o_servidor_guarda(self):
        nota = self.publicar()["id"]
        self.acao(nota, "fixar")
        self.q.refresh_from_db()
        doc = deepcopy(self.q.documento)
        for m in doc["tarefas"][0]["conversa"]:
            for campo in set(m) - {"tipo", "texto", "autor", "data"}:
                del m[campo]
        doc["tarefas"][0]["nome"] = "Outro nome"
        self.assertEqual(gravar(self.client, self.q, doc, self.q.revisao).status_code, 200)
        self.assertEqual((self.notas()[-1]["id"], self.notas()[-1]["fixada"]), (nota, True))


class RepeticaoTestes(Base):
    def test_concluir_cria_a_proxima_e_reabrir_desfaz(self):
        q = self.quadro(t("t1", inicio="2027-01-11", fim="2027-01-13", prazo="2027-01-13", avanco=50, recorrencia={"cada": 1, "unidade": "semana"},
                          campos={"obs": "igual", "ok": "1"}, conversa=[{"tipo": "nota", "texto": "oi", "autor": "Lia", "data": "x"}]),
                        t("s1", pai="t1", status="feito", prazo="2027-01-12"), t("t2"),
                        layout=layout(coluna("obs", "texto"), coluna("ok", "check")))
        tarefas = self.campo(q, "t1", "status", "nao", "feito")
        nova = tarefas[tarefas["t1"]["proxima"]]
        self.assertNotIn("recorrencia", tarefas["t1"])
        self.assertEqual((nova["status"], nova["prazo"], nova["recorrencia"]), ("nao", "2027-01-20", {"cada": 1, "unidade": "semana"}))
        self.assertEqual(nova["campos"], {"obs": "igual"})
        self.assertFalse({"conversa", "avanco", "conclusao"} & set(nova))
        sub = next(x for x in tarefas.values() if x.get("pai") == nova["id"])
        self.assertEqual((sub["status"], sub["prazo"]), ("nao", "2027-01-19"))
        self.assertEqual([*tarefas], ["t1", "s1", nova["id"], sub["id"], "t2"])
        tarefas = self.campo(q, "t1", "status", "feito", "andamento")
        self.assertEqual([*tarefas], ["t1", "s1", "t2"])
        self.assertEqual(tarefas["t1"]["recorrencia"], {"cada": 1, "unidade": "semana"})

    def test_a_proxima_ja_mexida_continua_quando_a_anterior_reabre(self):
        q = self.quadro(t("t1", prazo="2027-01-13", recorrencia={"cada": 1, "unidade": "mes"}))
        nova = self.campo(q, "t1", "status", "nao", "feito")["t1"]["proxima"]
        self.campo(q, nova, "status", "nao", "andamento")
        tarefas = self.campo(q, "t1", "status", "feito", "nao")
        self.assertEqual(tarefas[nova]["recorrencia"], {"cada": 1, "unidade": "mes", "dia": 13})
        self.assertFalse({"proxima", "recorrencia"} & set(tarefas["t1"]))

    def test_termina_no_limite_e_sem_data_conta_de_hoje(self):
        q = self.quadro(t("t1", prazo="2027-01-13", recorrencia={"cada": 1, "unidade": "mes", "ate": "2027-02-01"}),
                        t("t2", recorrencia={"cada": 3, "unidade": "util"}))
        self.assertEqual(len(self.campo(q, "t1", "status", "nao", "feito")), 2)
        tarefas = self.campo(q, "t2", "status", "nao", "feito")
        self.assertEqual(tarefas[tarefas["t2"]["proxima"]]["prazo"], "2027-01-18")

    def test_so_quem_planeja_define_a_repeticao_mas_qualquer_um_conclui(self):
        q = self.quadro(t("t1", pessoa=str(self.rui.id), prazo="2027-01-13"))
        op = {"tipo": "campo", "tarefa": "t1", "campo": "recorrencia", "antes": "", "valor": {"cada": 1, "unidade": "dia"}}
        self.assertEqual(self.operar(q, op, cliente=self.do_rui).status_code, 403)
        self.assertEqual(self.operar(q, op).status_code, 200)
        self.assertEqual(len(self.campo(q, "t1", "status", "nao", "feito", cliente=self.do_rui)), 2)

    def test_status_padrao_que_conclui_nao_repete_sem_fim(self):
        q = self.quadro(t("t1", prazo="2027-01-13", recorrencia={"cada": 1, "unidade": "dia"}),
                        layout=layout({"id": "status", "tipo": "status", "nome": "Status", "padrao": "feito"}))
        tarefas = self.campo(q, "t1", "status", "nao", "feito")
        self.assertEqual(sorted(x["status"] for x in tarefas.values()), ["feito", "nao"])

    def test_meu_to_do_repete_e_desfaz(self):
        url, chave = reverse("api_afazeres"), str(uuid.uuid4())

        def enviar(**campos):
            r = self.client.post(url, {"itens": [{"id": chave, **campos}]}, content_type="application/json")
            self.assertEqual(r.status_code, 200, r.content)

        enviar(novo=True, titulo="Relatório", data="2027-01-31", hora="09:00", repete="mes")
        enviar(status="feito")
        atual, proximo = Afazer.objects.get(id=chave), Afazer.objects.exclude(id=chave).get()
        self.assertEqual((atual.repete, proximo.repete, proximo.data, str(proximo.hora)), ("", "mes", date(2027, 2, 28), "09:00:00"))
        self.assertEqual(proximo.repete_dia, 31)
        enviar(status="nao")
        self.assertEqual((Afazer.objects.count(), Afazer.objects.get().repete), (1, "mes"))


class ConexoesTestes(Base):
    def setUp(self):
        super().setUp()
        self.b = self.quadro(t("x1", prazo="2027-02-01", campos={"custo": "10"}, conversa=[{"tipo": "nota", "texto": "segredo", "autor": "L", "data": "x"}]),
                             t("x2"), titulo="Compras", layout=layout(coluna("custo", "numero")))
        externa = Equipe.objects.create(nome="Externa", dono=self.rui)
        Membro.objects.create(equipe=externa, pessoa=self.rui)
        self.fora = self.quadro(t("z1"), titulo="Fora", equipe=externa)
        self.q = self.quadro(t("t1", campos={"lig": "x1,sumiu", "lig2": "z1"}),
                             layout=layout(coluna("lig", "itens", quadro=str(self.b.id)), coluna("lig2", "itens", quadro=str(self.fora.id))))

    def test_traz_so_as_tarefas_ligadas_da_mesma_equipe(self):
        dados = self.client.get(reverse("dados_colunas", args=[self.q.id])).json()["conexoes"]
        self.assertEqual([*dados], [str(self.b.id)])
        self.assertEqual([x["id"] for x in dados[str(self.b.id)]["tarefas"]], ["x1"])
        self.assertNotIn("conversa", dados[str(self.b.id)]["tarefas"][0])
        self.assertEqual(dados[str(self.b.id)]["colunas"][0]["id"], "custo")

    def test_escolha_e_painel_ficam_dentro_da_equipe(self):
        r = self.client.get(reverse("tarefas_para_conectar", args=[self.q.id, self.b.id])).json()
        self.assertEqual([(x["id"], x["grupo"], x["status"]) for x in r["tarefas"]], [("x1", "Planejamento", "Não iniciado"), ("x2", "Planejamento", "Não iniciado")])
        self.assertEqual(self.client.get(reverse("tarefas_para_conectar", args=[self.q.id, self.fora.id])).status_code, 404)
        painel = reverse("dados_painel", args=[self.q.id])
        r = self.client.get(painel, {"quadros": f"{self.b.id},{self.fora.id},lixo,{self.q.id}"}).json()["quadros"]
        self.assertEqual([*r], [str(self.b.id)])
        self.assertEqual(len(r[str(self.b.id)]["tarefas"]), 2)
        self.assertEqual((r[str(self.b.id)]["avancos"], r[str(self.b.id)]["arquivos"], r[str(self.b.id)]["anexos"]), ({}, {}, {}))
        visita = Pessoa.objects.create_user("v@example.com", SENHA)
        self.client.force_login(visita)
        self.assertEqual(self.client.get(painel, {"quadros": str(self.b.id)}).status_code, 404)


class PainelComOutrosQuadrosTestes(Base):
    def test_traz_o_avanco_dos_pacotes_e_os_arquivos(self):
        fora = self.quadro(
            t("p", inicio="2027-01-04", fim="2027-01-29"), t("a", pai="p", status="feito", peso=3), t("b", pai="p", status="andamento", avanco=20, peso=1),
            t("s", referencias=[{"tipo": "link", "nome": "Norma", "valor": "https://example.com"}]), titulo="Campo")
        aqui = self.quadro(t("x"), titulo="Aqui")
        ArquivoQuadro.objects.create(quadro=fora, tarefa_id="s", autor_nome="Lia", nome="a.pdf", categoria="pdf", extensao="pdf", tamanho=1, conteudo="a.pdf")
        ArquivoQuadro.objects.create(quadro=aqui, tarefa_id="x", autor_nome="Lia", nome="b.pdf", categoria="pdf", extensao="pdf", tamanho=1, conteudo="b.pdf")
        r = self.client.get(reverse("dados_painel", args=[aqui.id]), {"quadros": str(fora.id)}).json()["quadros"][str(fora.id)]
        self.assertEqual((r["avancos"], r["arquivos"], r["anexos"]), ({"p": 80.0}, {"s": 1}, {"s": ["Norma"]}))
        self.assertNotIn("referencias", next(x for x in r["tarefas"] if x["id"] == "s"))


class TransferenciaTestes(Base):
    def setUp(self):
        super().setUp()
        self.a = self.quadro(
            t("t1", pessoa=str(self.rui.id), status="andamento", predecessoras=["t3"], conversa=[
                {"tipo": "nota", "texto": f"Veja @[Rui]{{{self.rui.id}}}", "autor": "Lia", "data": "x", "autor_id": str(self.lia.id), "id": "n1"}],
              campos={"status": "e_revisar", "custo": "10", "so_aqui": "abc", "prio": "e_max"}),
            t("s1", pai="t1", predecessoras=[]), t("t2", predecessoras=["t1"]), t("t3"), titulo="Origem",
            layout=layout(
                {"id": "status", "tipo": "status", "nome": "Status", "opcoes": ["Feito", "Em andamento", "Parado", "Não iniciado", "Em verificação", "Em aprovação", "Em correção", "Cancelado", "Revisar"], "extras": ["e_revisar"]},
                coluna("custo", "numero", nome="Custo"), coluna("so_aqui", "texto", nome="Só aqui"),
                coluna("prio", "prioridade", nome="Prioridade", opcoes=["Urgente", "Alta", "Média", "Baixa", "Máxima"], extras=["e_max"])))
        self.b = self.quadro(
            t("t1"), titulo="Destino", grupos=[{"id": "g9", "nome": "Entrada", "cor": "azul"}, {"id": "g1", "nome": "Outro", "cor": "roxo"}],
            layout=layout(
                {"id": "status", "tipo": "status", "nome": "Situação", "opcoes": ["Feito", "Em andamento", "Parado", "Não iniciado", "Em verificação", "Em aprovação", "Em correção", "Cancelado", "revisar"], "extras": ["e_outro"]},
                coluna("k7", "numero", nome="custo"),
                coluna("p2", "prioridade", nome="Prioridade")))
        self.url = reverse("transferir", args=[self.a.id])

    def enviar(self, *ids, cliente=None, **extra):
        corpo = {"tarefas": list(ids), "destino": str(self.b.id), "grupo": "g9"} | extra
        return (cliente or self.client).post(self.url, corpo, content_type="application/json")

    def test_previa_mostra_o_que_nao_tem_par_e_nao_grava(self):
        r = self.enviar("t1", previa=True).json()
        self.assertEqual((r["tarefas"], r["sem_par"]), (2, [{"id": "so_aqui", "nome": "Só aqui", "tarefas": 1}]))
        self.assertEqual((len(self.tarefas(self.a)), len(self.tarefas(self.b)), self.a.revisao), (4, 1, 1))

    def test_mover_leva_subitens_conversa_arquivos_e_horas(self):
        ArquivoQuadro.objects.create(quadro=self.a, tarefa_id="t1", tarefa_nome="Tarefa t1", autor_nome="Lia", nome="a.pdf",
                                     categoria="pdf", extensao="pdf", tamanho=1, conteudo="anexos/a.pdf")
        self.a.apontamentos.create(tarefa_id="s1", pessoa=self.rui, pessoa_nome="Rui", data=HOJE, horas=2)
        r = self.enviar("t1")
        self.assertEqual(r.status_code, 200, r.content)
        ids = r.json()["ids"]
        self.assertNotEqual(ids["t1"], "t1")  # o destino já tinha um "t1"
        self.assertEqual(ids["s1"], "s1")
        origem, destino = self.tarefas(self.a), self.tarefas(self.b)
        self.assertEqual([*origem], ["t2", "t3"])
        self.assertNotIn("predecessoras", origem["t2"])
        nova = destino[ids["t1"]]
        self.assertEqual((nova["grupo"], nova["status"], nova["campos"]), ("g9", "andamento", {"status": "e_outro", "k7": "10"}))
        self.assertEqual(nova["conversa"][0]["id"], "n1")
        self.assertNotIn("predecessoras", nova)
        self.assertEqual(destino["s1"]["pai"], ids["t1"])
        self.assertEqual((self.b.arquivos.get().tarefa_id, self.b.apontamentos.get().tarefa_id), (ids["t1"], "s1"))
        self.assertEqual(self.a.excluidas, [])  # desfazer na origem não cria uma segunda cópia
        self.assertFalse(Notificacao.objects.exists())  # nem menção nem atribuição de novo
        textos = {e.quadro_id: e.contexto["transferida"] for e in EventoAuditoria.objects.filter(objeto="tarefa", alvo_id__in=[*ids, *ids.values()])}
        self.assertEqual(textos, {self.a.id: "Movida para «Destino»", self.b.id: "Movida de «Origem»"})

    def test_copiar_deixa_o_original_e_pode_criar_as_colunas_que_faltam(self):
        r = self.enviar("t1", "t3", copiar=True, criar_colunas=True).json()
        self.assertEqual(r["sem_par"], [])
        self.assertEqual(len(self.tarefas(self.a)), 4)
        destino = self.tarefas(self.b)
        nova = destino[r["ids"]["t1"]]
        criada = next(c for c in self.b.documento["layout"]["colunas"] if c["nome"] == "Só aqui")
        self.assertEqual(nova["campos"][criada["id"]], "abc")
        self.assertEqual(nova["predecessoras"], [r["ids"]["t3"]])
        self.assertNotIn("conversa", nova)

    def test_recusa_quem_nao_planeja_outra_equipe_grupo_errado_e_avanco_ligado(self):
        self.assertEqual(self.enviar("t1", cliente=self.do_rui).status_code, 404)
        self.assertEqual(self.enviar("t1", grupo="zz").status_code, 400)
        self.assertEqual(self.enviar("nada").status_code, 400)
        externa = Equipe.objects.create(nome="Externa", dono=self.lia)
        Membro.objects.create(equipe=externa, pessoa=self.lia)
        fora = self.quadro(titulo="Fora", equipe=externa)
        self.assertEqual(self.enviar("t1", destino=str(fora.id)).status_code, 404)
        self.assertEqual(self.enviar("t1", destino=str(self.a.id)).status_code, 404)
        self.assertEqual([q["titulo"] for q in self.client.get(self.url).json()["quadros"]], ["Destino"])
        VinculoAvanco.objects.create(quadro=self.a, tarefa_id="s1", origem=self.b, origem_tarefa_id="t1")
        self.assertEqual(self.enviar("t1").status_code, 400)
        self.assertEqual(self.enviar("t1", copiar=True).status_code, 200)

    def test_respeita_o_limite_do_kanban_do_destino(self):
        doc = self.b.documento
        doc["layout"]["abas"].append({"id": "k", "tipo": "kanban", "nome": "K", "limites": {"status": {"nao": 1}}})
        self.b.save()
        self.assertEqual(self.enviar("t3").status_code, 400)
        self.assertIn("t3", self.tarefas(self.a))


class DocumentoTestes(SimpleTestCase):
    def test_importar_arquivo_solta_pessoas_e_repeticao_invalida(self):
        doc = quadro_vazio("Q") | {"tarefas": [t("t1", proxima="t9", conversa=[
            {"tipo": "nota", "texto": "a", "autor": "b", "data": "c", "autor_id": "p1", "reacoes": {"👍": ["p1"]}, "id": "n1"}])]}
        limpa = validar_documento(doc, set(), importacao=True)["tarefas"][0]
        self.assertEqual(limpa["conversa"], [{"tipo": "nota", "texto": "a", "autor": "b", "data": "c", "id": "n1"}])
        self.assertNotIn("proxima", limpa)
