import json
from datetime import date
from unittest.mock import patch
from uuid import uuid4

from django.test import Client, TestCase, override_settings
from django.urls import reverse

from .auditoria import Acao, Objeto
from .documentos import quadro_vazio
from .models import Equipe, Membro, Pessoa, Quadro
from .tests import HASHERS, SENHA, mudar_equipe, tarefa


@override_settings(PASSWORD_HASHERS=HASHERS)
class PessoasTestes(TestCase):
    def setUp(self):
        self.dona, self.dona_web = self.pessoa("dona@example.com", "Lia")
        self.equipe = Equipe.objects.create(nome="Engenharia", dono=self.dona)
        Membro.objects.create(equipe=self.equipe, pessoa=self.dona)
        self.sara, self.planejadora = self.pessoa("sara@example.com", "Sara")
        Membro.objects.create(equipe=self.equipe, pessoa=self.sara, papel=Membro.Papel.PLANEJADOR)
        self.rui, self.membro = self.pessoa("rui@example.com", "Rui")
        self.no_time = Membro.objects.create(equipe=self.equipe, pessoa=self.rui)
        self.api = reverse("api_pessoas", args=[self.equipe.id])

    def pessoa(self, email, nome):
        pessoa, cliente = Pessoa.objects.create_user(email, SENHA, first_name=nome), Client()
        cliente.force_login(pessoa)
        return pessoa, cliente

    def quadro(self, *tarefas, titulo="Galpão"):
        base = tarefa() | {"status": "nao", "inicio": "", "fim": "", "prazo": ""}
        return Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio(titulo) | {
            "tarefas": [base | {"id": f"t{n}"} | t for n, t in enumerate(tarefas, 1)]})

    def ver(self, cliente, nome=None):
        dados = cliente.get(self.api).json()
        return next(p for p in dados["pessoas"] if p["nome"] == nome) if nome else dados

    def mudar(self, cliente, acao, **dados):
        return mudar_equipe(cliente, self.equipe, acao, **dados)

    def test_cada_papel_recebe_so_o_que_pode_ver(self):
        self.mudar(self.dona_web, "convidar", email="nova@example.com")
        dona, planejadora, membro = (self.ver(c) for c in (self.dona_web, self.planejadora, self.membro))
        self.assertEqual([p["nome"] for p in dona["pessoas"]], ["Lia", "Rui", "Sara"])
        self.assertEqual([c["email"] for c in dona["convites"]], ["nova@example.com"])
        self.assertEqual(dona["pessoas"][1]["email"], "rui@example.com")
        self.assertEqual((planejadora["pessoas"][2]["papel"], planejadora["pessoas"][2]["horas"]), ("planejador", 40))
        self.assertEqual((membro["dono"], membro["administrador"], membro["planejador"]), (False, False, False))
        self.assertNotIn("papel", membro["pessoas"][0])
        for dados in (planejadora, membro):
            self.assertEqual(dados["convites"], [])
            self.assertNotIn("@example.com", json.dumps(dados))
        pagina = self.membro.get(reverse("equipe", args=[self.equipe.id]))
        self.assertEqual(json.loads(json.dumps(pagina.context["dados"])), membro)
        self.assertNotContains(pagina, "Convidar pessoa")
        self.assertContains(self.dona_web.get(reverse("equipe", args=[self.equipe.id])), "Convidar pessoa")

    def test_perfil_papel_e_nomes_mudam_no_lugar_e_ficam_no_historico(self):
        chave = str(self.rui.id)
        self.assertEqual(self.mudar(self.dona_web, "papel", id=chave, papel="admin").json(), {})
        self.assertEqual(self.mudar(self.planejadora, "perfil", id=chave, horas_semanais=37.5).json(), {})
        self.assertEqual(self.mudar(self.planejadora, "perfil", id=chave, disciplina="civil").json(), {})
        self.assertEqual(self.mudar(self.planejadora, "perfil", id=chave, disciplina="civil").json(), {})  # repetido: não registra
        rui = self.ver(self.dona_web, "Rui")
        self.assertEqual((rui["papel"], rui["horas"], rui["disciplina"]), ("admin", 37.5, "civil"))
        mudancas = [e.mudancas for e in self.equipe.eventos.filter(objeto=Objeto.MEMBRO, acao=Acao.ALTERACAO).order_by("id")]
        self.assertEqual([list(m) for m in mudancas], [["papel"], ["horas_semanais"], ["disciplina"]])

        self.assertEqual(self.mudar(self.dona_web, "equipe", nome="  Projetos civis ").status_code, 200)
        self.equipe.refresh_from_db()
        self.assertEqual(self.equipe.nome, "Projetos civis")
        self.assertEqual(self.equipe.eventos.get(objeto=Objeto.EQUIPE).mudancas["nome"], {"antes": "Engenharia", "depois": "Projetos civis"})

    def test_permissoes_por_acao(self):
        chave = str(self.rui.id)
        so_do_dono = [("papel", {"id": chave, "papel": "admin"}), ("remover", {"id": chave}), ("equipe", {"nome": "Outra"}),
                      ("convidar", {"email": "x@example.com"}), ("revogar", {"convite": 1})]
        de_quem_planeja = [("adicionar", {"id": str(uuid4()), "nome": "Ana"}), ("perfil", {"id": chave, "horas_semanais": 10}),
                           ("nome", {"id": chave, "nome": "Outro"})]
        for acao, dados in so_do_dono:
            with self.subTest(acao=acao):
                self.assertEqual(self.mudar(self.planejadora, acao, **dados).status_code, 403)
        _, fora = self.pessoa("fora@example.com", "Fora")
        for acao, dados in so_do_dono + de_quem_planeja:
            with self.subTest(acao=acao):
                self.assertEqual(self.mudar(self.membro, acao, **dados).status_code, 403)
                self.assertEqual(self.mudar(fora, acao, **dados).status_code, 404)
                self.assertEqual(self.mudar(Client(), acao, **dados).status_code, 401)
        self.assertEqual((fora.get(self.api).status_code, Client().get(self.api).status_code), (404, 401))
        self.assertEqual(self.equipe.eventos.count(), 0)
        self.assertEqual(self.equipe.membros.count(), 3)

    def test_recusa_valores_invalidos(self):
        rui, dona, ana = str(self.rui.id), str(self.dona.id), str(uuid4())
        self.assertEqual(self.mudar(self.dona_web, "adicionar", id=ana, nome="Ana").status_code, 200)
        casos = [
            ("papel", {"id": rui, "papel": "chefe"}), ("papel", {"id": dona, "papel": "membro"}), ("papel", {"id": ana, "papel": "admin"}),
            ("perfil", {"id": rui, "horas_semanais": 81}), ("perfil", {"id": rui, "horas_semanais": -1}), ("perfil", {"id": rui, "horas_semanais": "x"}),
            ("perfil", {"id": rui, "disciplina": "naval"}), ("perfil", {"id": "x"}), ("perfil", {}), ("nome", {"id": rui, "nome": "Outro"}),
            ("nome", {"id": ana, "nome": "  "}), ("equipe", {"nome": ""}), ("remover", {"id": dona}), ("convidar", {"email": "sem-arroba"}),
            ("convidar", {"email": "RUI@example.com"}), ("revogar", {"convite": "1"}), ("outra", {}), (["papel"], {}),
        ]
        antes = self.ver(self.dona_web)
        for acao, dados in casos:
            with self.subTest(acao=acao, dados=dados):
                resposta = self.mudar(self.dona_web, acao, **dados)
                self.assertEqual(resposta.status_code, 400)
                self.assertTrue(resposta.json()["erro"])
        self.assertEqual(self.mudar(self.dona_web, "perfil", id=str(uuid4()), horas_semanais=10).status_code, 404)
        self.assertEqual(self.ver(self.dona_web), antes)

    def test_adicionar_pode_ser_repetido_e_nao_diz_nada_de_outra_equipe(self):
        chave = str(uuid4())
        for _ in range(2):
            self.assertEqual(self.mudar(self.planejadora, "adicionar", id=chave, nome=" Ana Silva ").json(), {})
        ana = self.ver(self.planejadora, "Ana Silva")
        self.assertTrue(ana["sem_acesso"])
        self.assertEqual(self.equipe.eventos.filter(objeto=Objeto.MEMBRO, acao=Acao.CRIACAO).count(), 1)
        self.assertEqual(self.mudar(self.planejadora, "nome", id=chave, nome="Ana Souza").json(), {})
        self.assertEqual(self.ver(self.planejadora, "Ana Souza")["id"], chave)
        de_fora, _ = self.pessoa("fora@example.com", "Fora")
        recusa = self.mudar(self.planejadora, "adicionar", id=str(de_fora.id), nome="Fora")
        self.assertEqual(recusa.status_code, 400)
        self.assertNotIn("equipe", recusa.json()["erro"])

    def test_conta_as_tarefas_abertas_e_atrasadas_pelas_partes(self):
        rui, sara = str(self.rui.id), str(self.sara.id)
        self.quadro(
            {"id": "pacote", "pessoa": rui, "prazo": "2026-01-01"},
            {"id": "parte", "pai": "pacote", "pessoa": rui, "pessoas": [rui, sara], "status": "andamento", "prazo": "2026-12-22"},
            {"pessoa": rui, "prazo": "2026-12-23"}, {"pessoa": sara, "status": "feito", "prazo": "2026-12-01"},
            {"pessoa": sara, "status": "cancelado", "prazo": "2026-12-01"},
        )
        self.quadro(titulo="Ponte")
        with patch("orbita.pessoas.timezone.localdate", return_value=date(2026, 12, 23)):
            dados = self.ver(self.membro)
        galpao, ponte = dados["quadros"]
        self.assertEqual((galpao["titulo"], galpao["total"], galpao["atrasadas"]), ("Galpão", 3, 1))
        self.assertEqual(galpao["status"], {"andamento": 1, "nao": 1, "feito": 1})
        self.assertEqual((ponte["total"], ponte["status"]), (0, {}))
        cargas = {p["nome"]: (p["abertas"], p["atrasadas"]) for p in dados["pessoas"]}
        self.assertEqual(cargas, {"Lia": ({}, 0), "Rui": ({"andamento": 1, "nao": 1}, 1), "Sara": ({"andamento": 1}, 1)})

    def test_quem_sai_deixa_as_tarefas_para_o_proximo_responsavel(self):
        rui, sara = str(self.rui.id), str(self.sara.id)
        quadro = self.quadro({"pessoa": rui, "pessoas": [rui, sara]}, {"pessoa": rui}, {"pessoa": sara})
        for _ in range(2):  # o envio repetido não é erro
            self.assertEqual(self.mudar(self.dona_web, "remover", id=rui).json(), {})
        quadro.refresh_from_db()
        self.assertEqual([t["pessoa"] for t in quadro.documento["tarefas"]], [sara, "", sara])
        self.assertNotIn("pessoas", quadro.documento["tarefas"][0])
        self.assertEqual(self.membro.get(self.api).status_code, 404)
        self.assertEqual(self.equipe.eventos.filter(objeto=Objeto.MEMBRO, acao=Acao.EXCLUSAO).count(), 1)

    def test_convite_novo_substitui_o_anterior_e_o_link_nao_volta(self):
        primeiro = self.mudar(self.dona_web, "convidar", email="Nova@Example.com").json()
        self.assertEqual(primeiro["convite"]["email"], "nova@example.com")
        segundo = self.mudar(self.dona_web, "convidar", email="nova@example.com").json()
        self.assertEqual((Client().get(primeiro["link"]).status_code, Client().get(segundo["link"]).status_code), (410, 200))
        retrato = self.dona_web.get(self.api)
        self.assertEqual([c["id"] for c in retrato.json()["convites"]], [segundo["convite"]["id"]])
        self.assertNotIn(segundo["link"].rstrip("/").rsplit("/", 1)[1], retrato.content.decode())
        self.assertEqual(self.mudar(self.dona_web, "revogar", convite=segundo["convite"]["id"]).json(), {})
        self.assertEqual(self.ver(self.dona_web)["convites"], [])
        self.assertEqual(Client().get(segundo["link"]).status_code, 410)

    def test_criar_quadro_sem_sair_da_tela(self):
        rota = reverse("criar_quadro", args=[self.equipe.id])
        resposta = self.planejadora.post(rota, {"nome": "Ponte", "modelo": ""}, HTTP_ACCEPT="application/json")
        self.assertEqual(resposta.status_code, 201)
        self.assertEqual(resposta.json(), {"url": reverse("quadro", args=[self.equipe.quadros.get().id])})
        recusa = self.planejadora.post(rota, {"nome": " "}, HTTP_ACCEPT="application/json")
        self.assertEqual(recusa.status_code, 400)
        self.assertTrue(recusa.json()["erro"])
        self.assertEqual(self.equipe.quadros.count(), 1)

    def test_lista_de_equipes_conta_quadros_e_pessoas(self):
        self.quadro(titulo="Um")
        self.quadro(titulo="Dois")
        outra = Equipe.objects.create(nome="Ferramentas", dono=self.dona)
        Membro.objects.create(equipe=outra, pessoa=self.dona)
        pagina = self.dona_web.get(reverse("app"))
        self.assertContains(pagina, "2 quadros · 3 pessoas")
        self.assertContains(pagina, "0 quadros · 1 pessoa")
        self.assertNotContains(self.membro.get(reverse("app")), "Ferramentas")
        self.assertContains(self.dona_web.post(reverse("app"), {"nome": ""}), 'role="alert"')
