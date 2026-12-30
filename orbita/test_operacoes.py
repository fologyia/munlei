import json
import uuid
from copy import deepcopy

from django.core.exceptions import ValidationError
from django.test import Client, SimpleTestCase, TestCase, override_settings
from django.urls import reverse

from .documentos import quadro_vazio, validar_documento
from .models import EventoAuditoria, Membro, Notificacao, Pessoa, Quadro
from .operacoes import ConflitoOperacao, aplicar_operacoes
from .tests import HASHERS, SENHA, mudar_equipe


def tarefa(chave, **extra):
    return {"id": chave, "grupo": "g1", "nome": f"Tarefa {chave}", "pessoa": "", "status": "nao",
            "inicio": "", "fim": "", "prazo": ""} | extra


class AplicarOperacoesTestes(SimpleTestCase):
    def setUp(self):
        self.documento = quadro_vazio("Projeto")
        self.documento["tarefas"] = [tarefa("t1"), tarefa("t2"), tarefa("s1", pai="t1")]

    def test_celulas_diferentes_nao_conflitam(self):
        remoto = aplicar_operacoes(self.documento, [{"tipo": "campo", "tarefa": "t1", "campo": "status",
                                                     "antes": "nao", "valor": "feito"}])
        local = aplicar_operacoes(remoto, [{"tipo": "campo", "tarefa": "t1", "campo": "nome",
                                            "antes": "Tarefa t1", "valor": "Medir"}])
        self.assertEqual((local["tarefas"][0]["status"], local["tarefas"][0]["nome"]), ("feito", "Medir"))

    def test_mesma_celula_alterada_dos_dois_lados_conflita(self):
        remoto = aplicar_operacoes(self.documento, [{"tipo": "campo", "tarefa": "t1", "campo": "status",
                                                     "antes": "nao", "valor": "feito"}])
        with self.assertRaises(ConflitoOperacao):
            aplicar_operacoes(remoto, [{"tipo": "campo", "tarefa": "t1", "campo": "status",
                                        "antes": "nao", "valor": "parado"}])
        # o mesmo valor final dos dois lados não é conflito
        mesmo = aplicar_operacoes(remoto, [{"tipo": "campo", "tarefa": "t1", "campo": "status",
                                            "antes": "nao", "valor": "feito"}])
        self.assertEqual(mesmo, remoto)

    def test_criar_mover_excluir_e_varias_pessoas(self):
        novo = aplicar_operacoes(self.documento, [
            {"tipo": "criar", "tarefa": tarefa("t3"), "depois": "t1"},
            {"tipo": "mover", "tarefa": "t2", "grupo": "g1", "grupo_antes": "g1", "depois": None},
            {"tipo": "excluir", "tarefa": "t1"},
            {"tipo": "campo", "tarefa": "t3", "campo": "pessoas", "antes": [], "valor": ["a", "b"]},
            {"tipo": "campo", "tarefa": "t3", "campo": "campos.c1", "antes": "", "valor": "12"},
        ])
        self.assertEqual([t["id"] for t in novo["tarefas"]], ["t2", "t3"])  # subitem saiu junto
        self.assertEqual((novo["tarefas"][1]["pessoa"], novo["tarefas"][1]["pessoas"]), ("a", ["a", "b"]))
        self.assertEqual(novo["tarefas"][1]["campos"], {"c1": "12"})
        self.assertEqual(self.documento["tarefas"][0]["id"], "t1")  # o original não muda

    def test_tarefa_excluida_por_outra_pessoa_conflita_e_operacao_invalida_e_recusada(self):
        with self.assertRaises(ConflitoOperacao):
            aplicar_operacoes(self.documento, [{"tipo": "campo", "tarefa": "zz", "campo": "nome",
                                                "antes": "x", "valor": "y"}])
        for invalida in ([], [{"tipo": "apagar_tudo"}], [{"tipo": "campo", "tarefa": "t1", "campo": "grupo"}]):
            with self.assertRaises(ValidationError):
                aplicar_operacoes(self.documento, invalida)

    def test_validacao_de_varias_pessoas_e_larguras(self):
        documento = deepcopy(self.documento)
        documento["tarefas"][1]["pessoas"] = ["p1", "p2"]
        documento["layout"] = {
            "colunas": [{"id": "c1", "tipo": "numero", "nome": "Custo", "largura": 220},
                        {"id": "c2", "tipo": "texto", "nome": "Nota", "largura": 5}],
            "abas": [{"id": "tabela", "tipo": "tabela", "nome": "Principal", "largura_tarefa": 420}],
        }
        salvo = validar_documento(documento, {"p1", "p2"})
        self.assertEqual((salvo["tarefas"][1]["pessoa"], salvo["tarefas"][1]["pessoas"]), ("p1", ["p1", "p2"]))
        self.assertEqual([c.get("largura") for c in salvo["layout"]["colunas"]], [220, None])
        self.assertEqual(salvo["layout"]["abas"][0]["largura_tarefa"], 420)
        # cliente antigo envia só "pessoa": os demais responsáveis continuam
        antigo = deepcopy(salvo)
        del antigo["tarefas"][1]["pessoas"]
        self.assertEqual(validar_documento(antigo, {"p1", "p2"}, preservar_vinculos_de=salvo)["tarefas"][1]["pessoas"],
                         ["p1", "p2"])
        documento["tarefas"][1]["pessoas"] = ["p1", "p1"]
        with self.assertRaises(ValidationError):
            validar_documento(documento, {"p1", "p2"})


@override_settings(PASSWORD_HASHERS=HASHERS)
class OperacoesApiTestes(TestCase):
    def setUp(self):
        self.dono = Pessoa.objects.create_user("dona@example.com", SENHA, first_name="Lia")
        self.client.force_login(self.dono)
        self.client.post(reverse("app"), {"nome": "Planejamento"})
        self.equipe = self.dono.equipes_criadas.get()
        self.membro = Pessoa.objects.create_user("rui@example.com", SENHA, first_name="Rui")
        Membro.objects.create(pessoa=self.membro, equipe=self.equipe)
        documento = quadro_vazio("Projeto")
        documento["tarefas"] = [tarefa("t1"), tarefa("t2")]
        self.quadro = Quadro.objects.create(equipe=self.equipe, documento=documento)
        self.outro = Client()
        self.outro.force_login(self.membro)
        self.url = reverse("api_operacoes", args=[self.quadro.id])

    def enviar(self, cliente, operacoes, operacao=None):
        return cliente.post(self.url, json.dumps({"operacao": str(operacao or uuid.uuid4()), "operacoes": operacoes}),
                            content_type="application/json")

    def preparar_kanban(self, limites, agrupar="status"):
        self.quadro.documento["layout"] = {
            "colunas": [{"id": "prio", "nome": "Prioridade", "tipo": "prioridade"}],
            "abas": [{"id": "tabela", "tipo": "tabela", "nome": "Principal"},
                     {"id": "k", "tipo": "kanban", "nome": "Fila", "agrupar": agrupar,
                      "limites": limites, "filtros": {"nome": "valor:Não aparece"}}],
        }
        self.quadro.save(update_fields=["documento"])

    def test_ultima_vaga_e_disputada_sem_ultrapassar_limite_mesmo_com_filtro(self):
        self.preparar_kanban({"status": {"andamento": 1}})
        op = {"tipo": "campo", "campo": "etiqueta", "antes": "nao", "valor": "andamento"}
        self.assertEqual(self.enviar(self.client, [op | {"tarefa": "t1"}]).status_code, 200)
        resposta = self.enviar(self.outro, [op | {"tarefa": "t2"}])
        self.assertEqual(resposta.status_code, 400)
        self.assertEqual(resposta.json()["codigo"], "limite_kanban")
        self.quadro.refresh_from_db()
        self.assertEqual([t["status"] for t in self.quadro.documento["tarefas"]], ["andamento", "nao"])

    def test_coluna_acima_do_limite_permite_editar_e_sair_mas_nao_adicionar(self):
        self.preparar_kanban({"prio": {"": 1}, "status": {"feito": 1}}, "prio")
        criar = {"tipo": "criar", "tarefa": tarefa("t3")}
        self.assertEqual(self.enviar(self.client, [criar]).status_code, 400)
        op = {"tipo": "campo", "tarefa": "t1", "campo": "nome", "antes": "Tarefa t1", "valor": "Novo"}
        self.assertEqual(self.enviar(self.client, [op]).status_code, 200)
        sair = {"tipo": "campo", "campo": "campos.prio", "antes": "", "valor": "Alta"}
        self.assertEqual(self.enviar(self.client, [sair | {"tarefa": "t1"}, sair | {"tarefa": "t2"}]).status_code, 200)
        self.assertEqual(self.enviar(self.client, [criar]).status_code, 200)

    def test_limites_invalidos_e_responsavel_principal(self):
        for invalido in [0, -1, 1.5, True, "1", 100000]:
            self.preparar_kanban({"pessoa": {"": invalido}}, "pessoa")
            with self.subTest(valor=invalido), self.assertRaises(ValidationError):
                validar_documento(self.quadro.documento, set())
        pessoa_id = str(self.membro.pk)
        self.preparar_kanban({"pessoa": {pessoa_id: 1}}, "pessoa")
        atribuir = {"tipo": "campo", "campo": "pessoas", "antes": [], "valor": [pessoa_id]}
        resposta = self.enviar(self.client, [atribuir | {"tarefa": "t1"}, atribuir | {"tarefa": "t2"}])
        self.assertEqual(resposta.status_code, 400)
        self.quadro.refresh_from_db()
        self.assertTrue(all(not t["pessoa"] for t in self.quadro.documento["tarefas"]))

    def test_arquivar_grupo_restaura_tarefas_posicao_cor_e_vinculos(self):
        doc = self.quadro.documento
        doc["grupos"].append({"id": "g2", "nome": "Entrega", "cor": "verde"})
        doc["tarefas"] = [tarefa("t1"), tarefa("s", pai="t1"), tarefa("t3", grupo="g2", predecessoras=["s"]), tarefa("t2")]
        self.quadro.save(update_fields=["documento"])
        op = {"tipo": "arquivar_grupo", "tarefa": "g1", "revisao": self.quadro.revisao}
        self.assertEqual(self.enviar(self.outro, [op]).status_code, 403)
        self.assertEqual(self.enviar(self.client, [op | {"revisao": 0}]).status_code, 409)
        r = self.enviar(self.client, [op])
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["documento"]["grupos"], doc["grupos"][1:])
        self.assertEqual(r.json()["documento"]["tarefas"], [tarefa("t3", grupo="g2")])
        item, = r.json()["arquivadas"]
        self.assertTrue(item["grupo"])
        self.assertEqual(item["total"], 3)
        voltar = {"tipo": "restaurar_arquivo", "tarefa": item["id"], "revisao": r.json()["revisao"]}
        r = self.enviar(self.client, [voltar])
        self.assertEqual(r.status_code, 200, r.content)
        self.assertNotIn("arquivadas", r.json())
        self.assertEqual(r.json()["documento"], doc)

    def test_arquivo_duravel_restaura_bloco_e_vinculos_com_limite_e_permissoes(self):
        doc = self.quadro.documento
        doc["tarefas"] = [tarefa("t1"), tarefa("filho", pai="t1"), tarefa("t2", predecessoras=["filho"])]
        self.preparar_kanban({"status": {"nao": 3}})
        op = {"tipo": "arquivar", "tarefa": "t1", "revisao": self.quadro.revisao}
        self.assertEqual(self.enviar(self.outro, [op]).status_code, 403)
        self.assertEqual(self.enviar(self.client, [op | {"revisao": 0}]).status_code, 409)
        r = self.enviar(self.client, [op])
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["arquivadas"], [{"id": "t1", "nome": "Tarefa t1", "total": 2}])
        self.assertEqual(r.json()["documento"]["tarefas"], [tarefa("t2")])
        self.quadro.refresh_from_db()
        for item in self.quadro.excluidas:
            item["em"] = "2020-01-01T00:00:00+00:00"
        self.quadro.save(update_fields=["excluidas"])
        self.assertEqual(self.enviar(self.client, [{"tipo": "criar", "tarefa": tarefa("t1")}]).status_code, 400)
        r = self.enviar(self.client, [{"tipo": "criar", "tarefa": tarefa("t3")}])
        self.assertEqual(len(r.json()["arquivadas"]), 1)
        voltar = op | {"tipo": "restaurar_arquivo", "revisao": r.json()["revisao"]}
        self.assertEqual(self.enviar(self.client, [voltar]).status_code, 400)
        r = self.enviar(self.client, [{"tipo": "excluir", "tarefa": "t3"}])
        r = self.enviar(self.client, [voltar | {"revisao": r.json()["revisao"]}])
        self.assertEqual(r.status_code, 200, r.content)
        self.assertNotIn("arquivadas", r.json())
        self.assertEqual(r.json()["documento"]["tarefas"], doc["tarefas"])

    def test_cargo_e_duracao_sao_celulas_de_quem_planeja(self):
        def campo(nome, antes, valor):
            return {"tipo": "campo", "tarefa": "t1", "campo": nome, "antes": antes, "valor": valor}

        resposta = self.enviar(self.client, [campo("cargo", "", "engenheiro_civil"), campo("dias", "", 5)])
        self.assertEqual(resposta.status_code, 200, resposta.content)
        self.quadro.refresh_from_db()
        salva = self.quadro.documento["tarefas"][0]
        self.assertEqual((salva["cargo"], salva["dias"]), ("engenheiro_civil", 5))
        for mudanca in (campo("cargo", "engenheiro_civil", ""), campo("dias", 5, 8)):
            with self.subTest(campo=mudanca["campo"]):
                self.assertEqual(self.enviar(self.outro, [mudanca]).status_code, 403)
        self.assertEqual(self.enviar(self.client, [campo("dias", 3, 8)]).status_code, 409)  # outra pessoa já mudou
        self.assertEqual(self.enviar(self.client, [campo("dias", 5, ""), campo("cargo", "engenheiro_civil", "")]).status_code, 200)
        self.quadro.refresh_from_db()
        salva = self.quadro.documento["tarefas"][0]
        self.assertFalse(salva.get("dias") or salva.get("cargo"))

    def test_duas_pessoas_editam_celulas_diferentes_sem_conflito(self):
        primeira = self.enviar(self.client, [{"tipo": "campo", "tarefa": "t1", "campo": "status",
                                              "antes": "nao", "valor": "feito"}])
        segunda = self.enviar(self.outro, [{"tipo": "campo", "tarefa": "t2", "campo": "nome",
                                            "antes": "Tarefa t2", "valor": "Desenhar"}])
        self.assertEqual((primeira.status_code, segunda.status_code), (200, 200))
        tarefas = segunda.json()["documento"]["tarefas"]
        self.assertEqual((tarefas[0]["status"], tarefas[1]["nome"]), ("feito", "Desenhar"))
        self.assertEqual(segunda.json()["revisao"], 3)
        conflito = self.enviar(self.outro, [{"tipo": "campo", "tarefa": "t1", "campo": "status",
                                             "antes": "nao", "valor": "parado"}])
        self.assertEqual(conflito.status_code, 409)
        self.assertEqual(conflito.json()["documento"]["tarefas"][0]["status"], "feito")

    def test_reenvio_da_mesma_operacao_e_idempotente(self):
        chave = uuid.uuid4()
        operacoes = [{"tipo": "criar", "tarefa": tarefa("t3"), "depois": "t2"}]
        self.assertEqual(self.enviar(self.client, operacoes, chave).status_code, 200)
        self.assertEqual(self.enviar(self.client, operacoes, chave).status_code, 200)
        self.quadro.refresh_from_db()
        self.assertEqual((self.quadro.revisao, len(self.quadro.documento["tarefas"])), (2, 3))

    def test_lote_e_atomico_e_auditado(self):
        resposta = self.enviar(self.client, [
            {"tipo": "campo", "tarefa": "t1", "campo": "status", "antes": "nao", "valor": "feito"},
            {"tipo": "campo", "tarefa": "t2", "campo": "status", "antes": "nao", "valor": "feito"},
            {"tipo": "campo", "tarefa": "t2", "campo": "inicio", "antes": "", "valor": "2026-02-30"},
        ])
        self.assertEqual(resposta.status_code, 400)
        self.quadro.refresh_from_db()
        self.assertEqual(self.quadro.revisao, 1)
        self.enviar(self.client, [{"tipo": "excluir", "tarefa": "t1"}, {"tipo": "excluir", "tarefa": "t2"}])
        self.assertEqual(EventoAuditoria.objects.filter(objeto="tarefa", acao="exclusao").count(), 2)

    def test_membro_sem_planejamento_nao_reatribui_e_responsavel_extra_e_avisado(self):
        membro = str(self.membro.id)
        negado = self.enviar(self.outro, [{"tipo": "campo", "tarefa": "t1", "campo": "pessoas",
                                           "antes": [], "valor": [membro]}])
        self.assertEqual(negado.status_code, 403)
        ok = self.enviar(self.client, [{"tipo": "campo", "tarefa": "t1", "campo": "pessoas",
                                        "antes": [], "valor": [str(self.dono.id), membro]}])
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(ok.json()["documento"]["tarefas"][0]["pessoas"], [str(self.dono.id), membro])
        self.assertTrue(Notificacao.objects.filter(destinatario__pessoa=self.membro, tipo="atribuicao").exists())
        # ao sair da equipe, a pessoa deixa de ser responsável
        mudar_equipe(self.client, self.equipe, "remover", id=str(self.membro.id))
        self.quadro.refresh_from_db()
        self.assertNotIn("pessoas", self.quadro.documento["tarefas"][0])

    def test_presenca_lista_quem_esta_no_quadro(self):
        url = reverse("api_presenca", args=[self.quadro.id])
        self.outro.post(url, json.dumps({"foco": "status:t1"}), content_type="application/json")
        resposta = self.client.post(url, json.dumps({}), content_type="application/json")
        self.assertEqual(resposta.json()["pessoas"], [{"id": str(self.membro.id), "nome": "Rui", "foco": "status:t1"}])
        self.assertEqual(Client().post(url, "{}", content_type="application/json").status_code, 401)
