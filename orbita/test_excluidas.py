import json
import uuid
from copy import deepcopy
from datetime import timedelta

from django.test import Client, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from .documentos import quadro_vazio
from .models import Equipe, EventoAuditoria, Membro, Notificacao, Pessoa, Quadro
from .tests import HASHERS, SENHA, gravar, historico


def t(chave, **extra):
    return {"id": chave, "grupo": "g1", "nome": chave.upper(), "pessoa": "", "status": "nao",
            "inicio": "2026-12-01", "fim": "2026-12-04", "prazo": "", **extra}


@override_settings(PASSWORD_HASHERS=HASHERS)
class DesfazerExclusaoTestes(TestCase):
    """O navegador desfaz recriando a tarefa com o mesmo id, sem mandar vínculos."""

    def setUp(self):
        self.dono = Pessoa.objects.create_user("dono@example.com", SENHA, first_name="Dono")
        self.rui = Pessoa.objects.create_user("rui@example.com", SENHA, first_name="Rui")
        self.equipe = Equipe.objects.create(dono=self.dono, nome="Engenharia")
        for pessoa in (self.dono, self.rui):
            Membro.objects.create(equipe=self.equipe, pessoa=pessoa)
        self.client.force_login(self.dono)
        self.nota = {"tipo": "nota", "texto": f"Veja @[Dono]{{{self.dono.id}}} e @[Rui]{{{self.rui.id}}}", "autor": "Rui",
                     "data": "2026-12-01T10:00:00Z"}
        documento = quadro_vazio("Obra") | {"tarefas": [
            t("a"), t("b", predecessoras=["a"], pessoa=str(self.rui.id), conversa=[self.nota]),
            t("c", predecessoras=["b"], tipos_vinculo={"b": {"tipo": "II", "defasagem": 2}}),
        ]}
        self.quadro = Quadro.objects.create(equipe=self.equipe, documento=documento)

    def enviado(self, *, sem=(), com=()):
        """Documento como o navegador manda: sem os vínculos, que só o servidor guarda."""
        tarefas = [x for x in deepcopy(self.quadro.documento["tarefas"]) if x["id"] not in sem] + list(com)
        for x in tarefas:
            x.pop("predecessoras", None)
            x.pop("tipos_vinculo", None)
        return self.quadro.documento | {"tarefas": tarefas}

    def salvar(self, documento):
        resposta = gravar(self.client, self.quadro, documento, self.quadro.revisao)
        self.assertEqual(resposta.status_code, 200, resposta.content)
        self.quadro.refresh_from_db()
        return {x["id"]: x for x in self.quadro.documento["tarefas"]}

    def operar(self, *operacoes, cliente=None):
        resposta = (cliente or self.client).post(
            reverse("api_operacoes", args=[self.quadro.id]),
            json.dumps({"operacao": str(uuid.uuid4()), "operacoes": operacoes}), content_type="application/json")
        self.quadro.refresh_from_db()
        return resposta

    def test_tarefa_que_volta_sem_cargo_e_duracao_recupera_os_que_tinha(self):
        antiga = self.quadro.documento["tarefas"][0]
        antiga |= {"cargo": "projetista_civil", "dias": 4, "ordem_planejada": 2}
        self.quadro.save(update_fields=["documento"])
        self.assertEqual(self.operar({"tipo": "excluir", "tarefa": "a"}).status_code, 200)
        resposta = self.operar({"tipo": "criar", "tarefa": t("a"), "depois": None})
        self.assertEqual(resposta.status_code, 200, resposta.content)
        volta = self.quadro.documento["tarefas"][0]
        self.assertEqual((volta["id"], volta["cargo"], volta["dias"], volta["ordem_planejada"]), ("a", "projetista_civil", 4, 2))

    def test_vinculos_voltam_nos_dois_sentidos_e_o_autor_da_atualizacao_continua(self):
        antes = deepcopy(self.quadro.documento["tarefas"])
        copia = {k: v for k, v in antes[1].items() if k != "predecessoras"}
        depois = self.salvar(self.enviado(sem={"b"}))
        self.assertNotIn("predecessoras", depois["c"])
        volta = self.salvar(self.enviado(com=[copia]))
        self.assertEqual(volta["b"]["predecessoras"], ["a"])
        self.assertEqual((volta["c"]["predecessoras"], volta["c"]["tipos_vinculo"]), (["b"], antes[2]["tipos_vinculo"]))
        self.assertEqual(volta["b"]["conversa"], [self.nota])
        self.assertEqual(self.quadro.excluidas, [])

    def test_vale_para_operacoes_e_para_varias_tarefas_de_uma_vez(self):
        copias = [{k: v for k, v in x.items() if k not in ("predecessoras", "tipos_vinculo")}
                  for x in deepcopy(self.quadro.documento["tarefas"][1:])]
        self.assertEqual(self.operar({"tipo": "excluir", "tarefa": "b"}, {"tipo": "excluir", "tarefa": "c"}).status_code, 200)
        self.assertEqual([x["id"] for x in self.quadro.documento["tarefas"]], ["a"])
        self.assertEqual(self.operar({"tipo": "criar", "tarefa": copias[0], "depois": "a"},
                                     {"tipo": "criar", "tarefa": copias[1], "depois": "b"}).status_code, 200)
        volta = {x["id"]: x for x in self.quadro.documento["tarefas"]}
        self.assertEqual((volta["b"]["predecessoras"], volta["c"]["predecessoras"]), (["a"], ["b"]))
        self.assertEqual(volta["c"]["tipos_vinculo"], {"b": {"tipo": "II", "defasagem": 2}})

    def test_desfazer_nao_avisa_de_novo_e_aparece_no_historico(self):
        copia = deepcopy(self.quadro.documento["tarefas"][1])
        self.salvar(self.enviado(sem={"b"}))
        self.salvar(self.enviado(com=[copia]))
        self.assertFalse(Notificacao.objects.exists())
        evento = EventoAuditoria.objects.filter(alvo_id="b", acao="criacao").get()
        self.assertTrue(evento.contexto["restaurada"])
        voltou, = historico(self.client, self.equipe, acao="restaurada")
        self.assertEqual((voltou["id"], voltou["etiqueta"], voltou["tarefa"]), (evento.id, "Restaurada", "b"))
        self.assertEqual(historico(self.client, self.equipe, acao="criacao"), [])
        excluida, = historico(self.client, self.equipe, acao="exclusao")
        self.assertNotIn("url", excluida)  # não há mais o que abrir, só o quadro
        self.assertEqual(excluida["url_quadro"], reverse("quadro", args=[self.quadro.id]))

    def test_conversa_antiga_ou_falsificada_nao_substitui_a_guardada(self):
        copia = deepcopy(self.quadro.documento["tarefas"][1]) | {"conversa": [self.nota | {"texto": "Outro texto"}]}
        self.salvar(self.enviado(sem={"b"}))
        self.assertEqual(self.salvar(self.enviado(com=[copia]))["b"]["conversa"], [self.nota])
        # o que vem depois das atualizações guardadas é de quem está gravando
        copia["conversa"] = [self.nota, self.nota | {"texto": "Nova"}]
        self.salvar(self.enviado(sem={"b"}))
        self.assertEqual([m["autor"] for m in self.salvar(self.enviado(com=[copia]))["b"]["conversa"]], ["Rui", "Dono"])

    def test_vinculo_que_fecharia_um_ciclo_fica_de_fora(self):
        copia = deepcopy(self.quadro.documento["tarefas"][1])
        self.salvar(self.enviado(sem={"b"}))
        documento = deepcopy(self.quadro.documento)
        documento["tarefas"][0]["predecessoras"] = ["c"]  # c → a, feito com b fora do quadro
        Quadro.objects.filter(pk=self.quadro.pk).update(documento=documento)
        self.quadro.refresh_from_db()
        volta = self.salvar(self.enviado(com=[copia]))
        self.assertEqual((volta["a"]["predecessoras"], "predecessoras" in volta["b"], "predecessoras" in volta["c"]),
                         (["c"], False, False))

    def test_memoria_vence_em_um_dia_e_nao_vai_para_o_navegador(self):
        copia = deepcopy(self.quadro.documento["tarefas"][1])
        self.salvar(self.enviado(sem={"b"}))
        self.assertNotIn("excluidas", self.client.get(reverse("api_quadro", args=[self.quadro.id])).json())
        self.quadro.excluidas[0]["em"] = (timezone.now() - timedelta(days=2)).isoformat()
        self.quadro.save(update_fields=["excluidas"])
        self.salvar(self.enviado() | {"titulo": "Obra 2"})
        self.assertEqual(self.quadro.excluidas, [])
        self.assertNotIn("predecessoras", self.salvar(self.enviado(com=[copia]))["b"])

    def test_membro_continua_sem_poder_recriar_tarefa(self):
        copia = deepcopy(self.quadro.documento["tarefas"][1])
        self.salvar(self.enviado(sem={"b"}))
        membro = Client()
        membro.force_login(self.rui)
        self.assertEqual(self.operar({"tipo": "criar", "tarefa": copia, "depois": "a"}, cliente=membro).status_code, 403)
        self.assertEqual(len(self.quadro.excluidas), 1)
