import json
import uuid
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from threading import Barrier
from urllib.parse import urlsplit

from django.db import connections
from django.test import Client, TestCase, TransactionTestCase, override_settings, skipUnlessDBFeature
from django.test.utils import CaptureQueriesContext
from django.urls import reverse
from django.utils import timezone

from .auditoria import Acao, Objeto
from .documentos import quadro_vazio
from .models import Convite, Equipe, Membro, Pessoa, Quadro
from .quadros import RevisaoDesatualizada, salvar_documento

SENHA = "Cores-que-voam!462"
HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]


def gravar(cliente, quadro, documento, revisao=1, operacao=None):
    return cliente.put(
        reverse("api_quadro", args=[quadro.id]),
        json.dumps({"documento": documento, "revisao": revisao, "operacao": str(operacao or uuid.uuid4())}),
        content_type="application/json",
    )


def operar(cliente, quadro, *operacoes, operacao=None):
    """Uma edição como as telas mandam: só o que mudou em cada tarefa."""
    return cliente.post(reverse("api_operacoes", args=[quadro.id]), json.dumps({"operacao": str(operacao or uuid.uuid4()), "operacoes": operacoes}),
                        content_type="application/json")


def mudar_equipe(cliente, equipe, acao, **dados):
    """Uma mudança da tela Pessoas e quadros."""
    return cliente.post(reverse("api_pessoas", args=[equipe.id]), json.dumps({"acao": acao} | dados), content_type="application/json")


def historico(cliente, equipe, **filtros):
    """O que a tela Histórico de alterações lista com esses filtros."""
    resposta = cliente.get(reverse("api_atividade", args=[equipe.id]), {"tudo": 1} | filtros)
    return [evento for lote in resposta.json()["lotes"] for evento in lote["eventos"]]


def tarefa(pessoa=""):
    return {
        "id": "t1", "grupo": "g1", "nome": "Preparar agenda", "pessoa": pessoa,
        "status": "andamento", "inicio": "2026-10-05", "fim": "2026-10-09", "prazo": "2026-10-10",
    }


@override_settings(PASSWORD_HASHERS=HASHERS)
class AplicativoTestes(TestCase):
    def setUp(self):
        self.dono = Pessoa.objects.create_user("dona@example.com", SENHA, first_name="Lia")
        self.client.force_login(self.dono)
        resposta = self.client.post(reverse("app"), {"nome": "Planejamento"})
        self.equipe = Equipe.objects.get(dono=self.dono)
        self.assertRedirects(resposta, reverse("equipe", args=[self.equipe.id]))
        resposta = self.client.post(reverse("criar_quadro", args=[self.equipe.id]), {"nome": "Projeto"})
        self.quadro = self.equipe.quadros.get()
        self.assertRedirects(resposta, reverse("quadro", args=[self.quadro.id]))
        self.api = reverse("api_quadro", args=[self.quadro.id])

    def convidar(self, email):
        resposta = mudar_equipe(self.client, self.equipe, "convidar", email=email)
        self.assertEqual(resposta.status_code, 200)
        self.assertEqual(resposta.headers["Referrer-Policy"], "same-origin")
        return urlsplit(resposta.json()["link"]).path

    def novo_membro(self):
        pessoa = Pessoa.objects.create_user("membro@example.com", SENHA, first_name="Rui")
        Membro.objects.create(pessoa=pessoa, equipe=self.equipe)
        cliente = Client()
        cliente.force_login(pessoa)
        return pessoa, cliente

    def test_atalho_do_painel_aponta_para_o_quadro_atual(self):
        url = reverse("quadro", args=[self.quadro.id])
        painel = url + "?visao=painel"
        _, membro = self.novo_membro()
        for cliente in (self.client, membro):
            self.assertContains(cliente.get(url), f'href="{painel}" data-painel-quadro')
            self.assertContains(cliente.get(painel), 'id="qd-painel-modular"')
        self.assertEqual(Client().get(painel).status_code, 302)

    def test_login_sem_cadastro_aberto(self):
        anonimo = Client()
        self.assertRedirects(anonimo.get(reverse("app")), "/entrar/?next=/app/")
        self.assertEqual(anonimo.get(self.api).status_code, 401)
        self.assertContains(anonimo.get(reverse("inicio")), 'href="/app/"')
        resposta = anonimo.post(reverse("entrar"), {"username": "DONA@example.com", "password": SENHA})
        destino = reverse("app") + "?abrir=1"
        self.assertRedirects(resposta, destino, target_status_code=302)
        self.assertRedirects(anonimo.get(destino), reverse("quadro", args=[self.quadro.id]))

    def test_responsaveis_sem_email_podem_ser_atribuidos_sem_acesso_a_conta(self):
        caminho = reverse("criar_responsavel", args=[self.equipe.id])
        resposta = self.client.post(caminho, {"nome": "  Ana Silva  "}, HTTP_ACCEPT="application/json")
        self.assertEqual(resposta.status_code, 201)
        responsavel = resposta.json()
        self.assertEqual(responsavel["nome"], "Ana Silva")
        self.assertTrue(responsavel["sem_acesso"])
        pessoa = Pessoa.objects.get(pk=responsavel["id"])
        self.assertIsNone(pessoa.email)
        self.assertFalse(pessoa.is_active)
        self.assertFalse(pessoa.has_usable_password())
        self.assertIn(responsavel, self.client.get(self.api).json()["pessoas"])
        documento = deepcopy(self.quadro.documento)
        documento["tarefas"] = [tarefa(responsavel["id"])]
        self.assertEqual(gravar(self.client, self.quadro, documento).status_code, 200)
        self.assertEqual(self.client.post(caminho, {"nome": "Outro nome"}, HTTP_ACCEPT="application/json").status_code, 201)
        self.assertEqual(self.client.post(caminho, {"nome": "   "}, HTTP_ACCEPT="application/json").status_code, 400)
        _, cliente = self.novo_membro()
        self.assertEqual(cliente.post(caminho, {"nome": "Sem permissão"}).status_code, 404)

    def test_convite_cria_conta_e_so_pode_ser_usado_uma_vez(self):
        caminho = self.convidar("nova@example.com")
        anonimo = Client()
        self.assertContains(anonimo.get(caminho), "Criar conta e entrar na equipe")
        dados = {"first_name": "Cris", "password1": SENHA, "password2": SENHA}
        self.assertRedirects(anonimo.post(caminho, dados), reverse("equipe", args=[self.equipe.id]))
        self.assertEqual(anonimo.get(caminho).status_code, 410)
        self.assertEqual(self.equipe.membros.get(pessoa__email="nova@example.com").pessoa.first_name, "Cris")
        self.assertEqual(anonimo.get(self.api).status_code, 200)

    def test_convite_existente_exige_a_conta_correta(self):
        pessoa = Pessoa.objects.create_user("existente@example.com", SENHA, first_name="Bia")
        caminho = self.convidar(pessoa.email)
        self.assertEqual(self.client.post(caminho).status_code, 403)
        outro = Client()
        self.assertContains(outro.get(caminho), "Entrar para aceitar")
        outro.force_login(pessoa)
        self.assertRedirects(outro.post(caminho), reverse("equipe", args=[self.equipe.id]))

    def test_convite_vencido_e_revogado(self):
        caminho = self.convidar("vence@example.com")
        Convite.objects.filter(email="vence@example.com").update(expira_em=timezone.now())
        self.assertEqual(Client().get(caminho).status_code, 410)
        caminho = self.convidar("revogado@example.com")
        convite = Convite.objects.get(email="revogado@example.com")
        self.assertEqual(mudar_equipe(self.client, self.equipe, "revogar", convite=convite.id).status_code, 200)
        self.assertEqual(Client().post(caminho).status_code, 410)

    def test_isolamento_e_administracao_da_equipe(self):
        membro, cliente = self.novo_membro()
        outra = Pessoa.objects.create_user("outra@example.com", SENHA, first_name="Outra pessoa")
        fora = Client()
        fora.force_login(outra)
        self.assertEqual(cliente.get(self.api).status_code, 200)
        self.assertEqual(mudar_equipe(cliente, self.equipe, "convidar", email=outra.email).status_code, 403)
        self.assertEqual(mudar_equipe(fora, self.equipe, "convidar", email=outra.email).status_code, 404)
        self.assertEqual(fora.get(self.api).status_code, 404)
        self.assertEqual(gravar(fora, self.quadro, quadro_vazio("Outro título")).status_code, 404)
        self.assertEqual(fora.get(reverse("quadro", args=[self.quadro.id])).status_code, 404)

        documento = quadro_vazio("Quadro em uso")
        documento["tarefas"] = [tarefa(str(membro.id))]
        self.assertEqual(gravar(self.client, self.quadro, documento).status_code, 200)
        self.assertEqual(mudar_equipe(self.client, self.equipe, "remover", id=str(membro.id)).status_code, 200)
        self.assertEqual(cliente.get(self.api).status_code, 404)
        self.assertEqual(gravar(cliente, self.quadro, documento, revisao=2).status_code, 404)
        estado = self.client.get(self.api).json()
        self.assertEqual(estado["revisao"], 3)
        self.assertEqual(estado["documento"]["tarefas"], [tarefa()])

    def test_gravacao_rejeita_revision_antiga_e_pode_ser_repetida(self):
        _, cliente = self.novo_membro()
        operacao = uuid.uuid4()
        documento = quadro_vazio("Primeira alteração")
        self.assertEqual(gravar(self.client, self.quadro, documento, operacao=operacao).json()["revisao"], 2)
        self.assertEqual(gravar(self.client, self.quadro, documento, operacao=operacao).json()["revisao"], 2)
        conflito = gravar(cliente, self.quadro, quadro_vazio("Alteração concorrente"))
        self.assertEqual(conflito.status_code, 409)
        self.assertEqual(conflito.json()["documento"], documento)
        self.assertEqual(cliente.get(self.api).json()["documento"], documento)

    def test_consulta_condicional_evita_leitura_do_documento_e_reconhece_atualizacoes(self):
        membro, cliente = self.novo_membro()
        acesso = cliente.get(self.api)
        etiqueta = acesso["ETag"]
        with CaptureQueriesContext(connections["default"]) as capturadas:
            resposta = cliente.get(self.api, headers={"If-None-Match": etiqueta})
        self.assertEqual(resposta.status_code, 304)
        self.assertEqual(resposta.content, b"")
        self.assertEqual(resposta["ETag"], etiqueta)
        self.assertIn("no-store", resposta["Cache-Control"])
        self.assertFalse(any('"orbita_quadro"."documento"' in consulta["sql"] for consulta in capturadas))

        Pessoa.objects.filter(pk=membro.pk).update(first_name="Rui Silva")
        pessoas_atualizadas = cliente.get(self.api, headers={"If-None-Match": etiqueta})
        self.assertEqual(pessoas_atualizadas.status_code, 200)
        self.assertEqual(pessoas_atualizadas.json()["revisao"], acesso.json()["revisao"])
        self.assertIn("Rui Silva", {pessoa["nome"] for pessoa in pessoas_atualizadas.json()["pessoas"]})

        edicao = gravar(self.client, self.quadro, quadro_vazio("Novo título"))
        atual = cliente.get(self.api, headers={"If-None-Match": pessoas_atualizadas["ETag"]})
        self.assertEqual(atual.json(), edicao.json())
        self.assertEqual(atual["ETag"], edicao["ETag"])
        self.assertEqual(mudar_equipe(self.client, self.equipe, "remover", id=str(membro.id)).status_code, 200)
        self.assertEqual(cliente.get(self.api, headers={"If-None-Match": atual["ETag"]}).status_code, 404)

    def test_servico_de_quadro_rejeita_revisao_desatualizada_e_ignora_envio_sem_mudanca(self):
        documento = deepcopy(self.quadro.documento)
        total_eventos = self.equipe.eventos.count()
        edicao = gravar(self.client, self.quadro, documento)
        self.assertEqual(edicao.status_code, 200)
        self.assertEqual(edicao.json()["revisao"], 1)
        self.assertEqual(self.equipe.eventos.count(), total_eventos)

        novo = quadro_vazio("Versão atual")
        self.assertEqual(gravar(self.client, self.quadro, novo).status_code, 200)
        with self.assertRaises(RevisaoDesatualizada):
            salvar_documento(self.quadro, quadro_vazio("Revisão antiga"), self.dono, {})
        self.quadro.refresh_from_db()
        self.assertEqual(self.quadro.documento, novo)
        self.assertEqual(self.equipe.eventos.count(), total_eventos + 1)

    def test_campos_invalidos_e_csrf_preservam_o_quadro(self):
        documento = quadro_vazio("Inválido")
        for campos in ({"status": "constructor"}, {"pessoa": str(uuid.uuid4())}, {"prazo": "2026-02-30"}, {"grupo": "outro"}):
            with self.subTest(campos=campos):
                documento["tarefas"] = [tarefa() | campos]
                self.assertEqual(gravar(self.client, self.quadro, documento).status_code, 400)
        seguro = Client(enforce_csrf_checks=True)
        seguro.force_login(self.dono)
        self.assertEqual(gravar(seguro, self.quadro, quadro_vazio("Sem CSRF")).status_code, 403)
        self.assertEqual(self.client.get(self.api).json()["revisao"], 1)

    def test_importacao_preserva_documento_e_cria_quadro_separado(self):
        dados = quadro_vazio("Importado")
        dados["tarefas"] = [tarefa("demo-1"), tarefa("demo-2") | {"id": "t2", "status": "feito"}]
        operacao = str(uuid.uuid4())
        rota = reverse("importar_quadro", args=[self.equipe.id])
        pedido = {"documento": dados, "operacao": operacao}
        self.assertEqual(self.client.post(rota, pedido, content_type="application/json").status_code, 201)
        self.assertEqual(self.client.post(rota, pedido, content_type="application/json").status_code, 200)
        self.assertEqual(self.equipe.quadros.count(), 2)
        importado = Quadro.objects.get(id=operacao)
        self.assertEqual(importado.documento["tarefas"], [tarefa(), tarefa() | {"id": "t2", "status": "feito"}])
        self.assertEqual(self.client.get(self.api).json()["documento"]["tarefas"], [])

    def test_planejador_cadastra_tarefa_visivel_ao_responsavel_e_registra_auditoria(self):
        pessoa, executor = self.novo_membro()
        planejadora = Pessoa.objects.create_user("planejadora@example.com", SENHA, first_name="Sara")
        Membro.objects.create(pessoa=planejadora, equipe=self.equipe)
        cliente = Client()
        cliente.force_login(planejadora)
        rota = reverse("planejar_tarefas", args=[self.equipe.id])
        self.assertEqual(cliente.get(rota).status_code, 404)
        self.assertEqual(mudar_equipe(self.client, self.equipe, "papel", id=str(planejadora.id), papel="planejador").status_code, 200)
        self.assertEqual(cliente.get(rota).status_code, 200)
        self.assertEqual(cliente.get(reverse("auditoria", args=[self.equipe.id])).status_code, 404)
        self.assertEqual(cliente.get(reverse("metricas", args=[self.equipe.id])).status_code, 404)
        self.assertEqual(executor.get(rota).status_code, 404)

        criar = {"tipo": "criar", "depois": "fim", "tarefa": {
            "id": "n1", "nome": "Detalhar ligações", "grupo": "g1", "status": "nao", "pessoa": str(pessoa.id),
            "inicio": "", "fim": "", "prazo": "2026-11-27", "dias": 2, "cargo": "projetista_civil",
        }}
        self.assertEqual(operar(executor, self.quadro, criar).status_code, 403)
        operacao = uuid.uuid4()
        for _ in range(2):  # a segunda é o navegador insistindo, sem ter visto a resposta
            self.assertEqual(operar(cliente, self.quadro, criar, operacao=operacao).status_code, 200)
        estado = executor.get(self.api).json()
        self.assertEqual(estado["revisao"], 2)
        self.assertEqual(len(estado["documento"]["tarefas"]), 1)
        registro = estado["documento"]["tarefas"][0]
        self.assertEqual((registro["pessoa"], registro["dias"], registro["cargo"]), (str(pessoa.id), 2, "projetista_civil"))
        evento = self.equipe.eventos.get(objeto=Objeto.TAREFA, acao=Acao.CRIACAO, alvo_id=registro["id"])
        self.assertEqual(evento.autor_id, planejadora.id)
        self.assertEqual(evento.contexto["responsavel"]["id"], str(pessoa.id))
        mudanca_perfil = self.equipe.eventos.get(objeto=Objeto.MEMBRO, acao=Acao.ALTERACAO)
        self.assertEqual(mudanca_perfil.mudancas["papel"]["depois"], "Planejador")
        agenda = executor.get(reverse("api_agenda", args=[self.equipe.id])).json()
        self.assertEqual([t["nome"] for t in agenda["quadros"][0]["tarefas"]], ["Detalhar ligações"])
        self.assertEqual(mudar_equipe(self.client, self.equipe, "papel", id=str(planejadora.id), papel="membro").status_code, 200)
        outra = criar | {"tarefa": criar["tarefa"] | {"id": "n2"}}
        self.assertEqual(operar(cliente, self.quadro, outra).status_code, 403)

    def test_cadastro_valida_quadro_etapa_e_responsavel_da_equipe(self):
        membro, _ = self.novo_membro()
        visitante = Pessoa.objects.create_user("visitante@example.com", SENHA, first_name="Visitante")
        outra_equipe = Equipe.objects.create(nome="Outro time", dono=visitante)
        Membro.objects.create(equipe=outra_equipe, pessoa=visitante)
        outro_quadro = Quadro.objects.create(equipe=outra_equipe, documento=quadro_vazio("Outro projeto"))
        nova = {"id": "n1", "nome": "Visitar obra", "grupo": "g1", "status": "nao", "pessoa": str(membro.id), "inicio": "", "fim": "", "prazo": ""}
        criar = lambda **campos: {"tipo": "criar", "depois": "fim", "tarefa": nova | campos}
        self.assertEqual(operar(self.client, outro_quadro, criar()).status_code, 404)
        for campo, valor in (("grupo", "ausente"), ("pessoa", str(visitante.id)), ("cargo", "chefe"), ("dias", 0), ("dias", 367)):
            with self.subTest(campo=campo, valor=valor):
                self.assertEqual(operar(self.client, self.quadro, criar(**{campo: valor})).status_code, 400)
        self.quadro.refresh_from_db()
        self.assertEqual(self.quadro.revisao, 1)
        self.assertEqual(self.quadro.documento["tarefas"], [])

    def test_membro_atualiza_tarefa_sem_cadastrar_excluir_ou_reatribuir(self):
        pessoa, cliente = self.novo_membro()
        documento = quadro_vazio("Projeto") | {"tarefas": [tarefa(str(pessoa.id))]}
        self.assertEqual(gravar(self.client, self.quadro, documento).status_code, 200)
        casos = [
            [*documento["tarefas"], tarefa() | {"id": "nova"}],
            [],
            [tarefa(str(self.dono.id))],
        ]
        for tarefas in casos:
            with self.subTest(tarefas=tarefas):
                resposta = gravar(cliente, self.quadro, documento | {"tarefas": tarefas}, revisao=2)
                self.assertEqual(resposta.status_code, 403)
                self.assertEqual(resposta.json()["codigo"], "planejamento_restrito")
        revisado = deepcopy(documento)
        revisado["tarefas"][0].update(status="feito")
        self.assertEqual(gravar(cliente, self.quadro, revisado, revisao=2).status_code, 200)
        revisado["tarefas"][0]["conclusao"] = timezone.localdate().isoformat()
        self.assertEqual(cliente.get(self.api).json()["documento"], revisado)
        for nome, args in (
            ("criar_projeto", [self.equipe.id, "estrutura-metalica"]),
            ("criar_quadro", [self.equipe.id]),
            ("importar_quadro", [self.equipe.id]),
            ("replanejar", [self.quadro.id]),
        ):
            with self.subTest(nome=nome):
                self.assertEqual(cliente.post(reverse(nome, args=args)).status_code, 404)


@override_settings(PASSWORD_HASHERS=HASHERS)
class ConcorrenciaTestes(TransactionTestCase):
    @skipUnlessDBFeature("has_select_for_update")
    def test_dois_membros_salvando_na_mesma_revisao_tem_um_conflito(self):
        dono = Pessoa.objects.create_user("dono@example.com", SENHA, first_name="Dono")
        membro = Pessoa.objects.create_user("membro@example.com", SENHA, first_name="Membro")
        equipe = Equipe.objects.create(dono=dono, nome="Equipe")
        Membro.objects.bulk_create([Membro(equipe=equipe, pessoa=pessoa) for pessoa in (dono, membro)])
        quadro = Quadro.objects.create(equipe=equipe, documento=quadro_vazio("Título inicial"))
        barreira = Barrier(2, timeout=10)

        def editar(pessoa):
            try:
                cliente = Client()
                cliente.force_login(pessoa)
                barreira.wait()
                return gravar(cliente, quadro, quadro_vazio(pessoa.first_name)).status_code
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as executor:
            codigos = list(executor.map(editar, [dono, membro]))
        self.assertCountEqual(codigos, [200, 409])
        quadro.refresh_from_db()
        self.assertEqual(quadro.revisao, 2)
        self.assertEqual(quadro.documento["titulo"], dono.first_name if codigos[0] == 200 else membro.first_name)
