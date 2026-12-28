from tempfile import TemporaryDirectory

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.urls import reverse

from .documentos import quadro_vazio
from .models import ArquivoQuadro, Equipe, EventoAuditoria, Membro, Pessoa, Projeto, Quadro, VinculoAvanco
from .ordens_servico import carteira_vazia
from .test_projetos import tarefa
from .tests import HASHERS, SENHA
from .vinculos_avanco import aplicar_vinculos, vinculos_json


@override_settings(PASSWORD_HASHERS=HASHERS)
class GestaoQuadrosTestes(TestCase):
    def setUp(self):
        self.dono = Pessoa.objects.create_user("dono@example.com", SENHA, first_name="Dono")
        self.membro = Pessoa.objects.create_user("membro@example.com", SENHA, first_name="Membro")
        self.fora = Pessoa.objects.create_user("fora@example.com", SENHA, first_name="Fora")
        self.equipe = Equipe.objects.create(nome="Eng", dono=self.dono)
        Membro.objects.create(equipe=self.equipe, pessoa=self.dono)
        self.participacao = Membro.objects.create(equipe=self.equipe, pessoa=self.membro)
        self.doc = quadro_vazio("Bombas") | {"tarefas": [
            tarefa("t1", pessoa=str(self.membro.id)), tarefa("t2", pai="t1"),
        ]}
        self.q = Quadro.objects.create(equipe=self.equipe, documento=self.doc)
        self.api = self.url(self.q.id)
        self.biblioteca = reverse("biblioteca_quadros", args=[self.equipe.id])
        self.client.force_login(self.dono)

    def url(self, pk):
        return reverse("gerir_quadro", args=[self.equipe.id, pk])

    def gravar(self, acao, *, status=200, pk=None, **dados):
        pk = pk or self.q.id
        dados.setdefault("revisao", Quadro.todos.get(pk=pk).revisao)
        r = self.client.post(self.url(pk), {"acao": acao, **dados}, content_type="application/json")
        self.assertEqual(r.status_code, status, r.content[:200])
        if status == 200:
            return r.json()["id"]

    def test_arquivar_excluir_restaurar_com_arquivos_e_historico(self):
        with TemporaryDirectory() as pasta, self.settings(MEDIA_ROOT=pasta):
            arquivo = ArquivoQuadro.objects.create(
                quadro=self.q, nome="anexo.pdf", categoria="pdf", extensao="pdf", tamanho=4,
                conteudo=SimpleUploadedFile("anexo.pdf", b"abcd"))
            download = reverse("baixar_arquivo", args=[self.q.id, arquivo.id])
            self.assertEqual(self.client.get(self.api).json()["arquivos"], 1)
            for acao, aba in [("arquivar", "arquivados"), ("excluir", "lixeira")]:
                self.gravar(acao)
                self.assertFalse(self.equipe.quadros.exists())
                self.assertContains(self.client.get(self.biblioteca, {"aba": aba}), "Bombas")
                painel = self.client.get(reverse("painel_equipe", args=[self.equipe.id]))
                self.assertEqual(painel.context["painel"]["quadros"], [])
                for link in (download, reverse("quadro", args=[self.q.id]), reverse("api_quadro", args=[self.q.id])):
                    self.assertEqual(self.client.get(link).status_code, 404)
                self.gravar("renomear", nome="Inativo", status=400)
            self.gravar("excluir", status=400)
            self.gravar("restaurar")
            self.assertEqual(self.equipe.quadros.get().documento, self.doc)
            self.assertEqual(b"".join(self.client.get(download).streaming_content), b"abcd")
            self.assertTrue(self.equipe.eventos.filter(acao=EventoAuditoria.Acao.EXCLUSAO, quadro_id=self.q.id).exists())

    def test_previa_somente_quando_solicitada_e_ativa(self):
        self.assertNotIn("linhas", self.client.get(self.api).json())
        linhas = self.client.get(self.api, {"previa": 1}).json()["linhas"]
        self.assertEqual([t["id"] for t in linhas], ["t1", "t2"])
        self.assertEqual(linhas[0]["pessoas"], "Membro")
        self.gravar("arquivar")
        self.assertNotIn("linhas", self.client.get(self.api, {"previa": 1}).json())

    def test_acesso_e_revisao(self):
        self.client.force_login(self.fora)
        self.assertEqual(self.client.get(self.api).status_code, 404)
        self.gravar("renomear", nome="Invasão", status=404)
        self.client.force_login(self.membro)
        self.assertEqual(self.client.get(self.biblioteca).status_code, 404)
        self.assertNotContains(self.client.get(reverse("quadro", args=[self.q.id])), 'data-gerir="excluir"')
        for acao in ["excluir", "arquivar", "duplicar", "modelo", "tipo", "mover", "restaurar"]:
            self.gravar(acao, nome="Cópia", status=404)
        self.gravar("renomear", nome=" ", status=400)
        self.gravar("renomear", nome=" Novo ")
        self.participacao.papel = Membro.Papel.PLANEJADOR
        self.participacao.save()
        self.gravar("excluir", revisao=1, status=409)
        self.assertEqual(Quadro.objects.get().documento["titulo"], "Novo")
        self.gravar("excluir")
        self.participacao.papel = Membro.Papel.MEMBRO
        self.participacao.save()
        self.assertEqual(self.client.get(self.api).status_code, 404)
        self.assertEqual(self.client.get(self.biblioteca + "?aba=lixeira").status_code, 404)

    def test_destino_da_mesma_equipe_e_retirada_do_projeto(self):
        outra = Equipe.objects.create(nome="Outra", dono=self.fora)
        p = Projeto.objects.create(equipe=outra, titulo="Externo")
        self.gravar("mover", projeto=str(p.id), status=404)
        p = Projeto.objects.create(equipe=self.equipe, titulo="Antigo", estado=Projeto.Estado.ARQUIVADO)
        self.gravar("mover", projeto=str(p.id), status=404)
        p = Projeto.objects.create(equipe=self.equipe, titulo="Adequação")
        self.gravar("mover", projeto=str(p.id))
        self.assertEqual(p.quadros.get(), self.q)
        self.gravar("arquivar")
        self.assertFalse(p.quadros.exists())
        self.gravar("restaurar")
        self.assertEqual(p.quadros.get(), self.q)
        self.gravar("mover", projeto="")
        self.assertIsNone(Quadro.objects.get().projeto)

    def test_modelo_reutilizavel_separado_das_copias(self):
        doc = carteira_vazia("Exemplo") | {"tarefas": [tarefa("t1", conversa=[{"texto": "ola"}],
                                                            ref_externa="123", referencias=["foto"])]}
        doc["layout"]["abas"].append({"id": "doc", "tipo": "doc", "nome": "Ata", "conteudo": "Reunião"})
        Quadro.objects.filter(pk=self.q.pk).update(documento=doc)
        modelo = self.gravar("modelo", nome="Modelo OS")
        self.assertEqual(self.equipe.quadros.count(), 1)
        self.assertEqual(self.client.get(reverse("quadro", args=[modelo])).status_code, 404)
        self.assertContains(self.client.get(self.biblioteca + "?aba=modelos"), "Modelo OS")
        self.gravar("excluir", pk=modelo)
        self.gravar("usar", pk=modelo, nome="Tentativa", status=400)
        self.gravar("restaurar", pk=modelo)
        novo = Quadro.objects.get(pk=self.gravar("usar", pk=modelo, nome="Novo"))
        self.assertTrue(novo.conta_projetos)
        self.assertEqual(novo.documento["tarefas"], [])
        self.assertNotIn("conteudo", novo.documento["layout"]["abas"][-1])
        copia = Quadro.objects.get(pk=self.gravar("duplicar", nome="Cópia"))
        self.assertEqual(copia.documento["tarefas"], [tarefa("t1")])
        self.assertEqual(copia.documento["layout"], doc["layout"])
        vazio = self.gravar("duplicar", nome="Só estrutura", estrutura=True)
        self.assertEqual(Quadro.objects.get(pk=vazio).documento["tarefas"], [])
        self.assertEqual(Quadro.objects.get(pk=self.q.id).documento, doc)

    def test_tipo_explicito_conta_so_a_linha_principal_e_preserva_os_campos(self):
        url = reverse("carteira", args=[self.equipe.id])
        self.gravar("tipo", tipo="desconhecido", status=400)
        self.assertEqual(self.client.get(url).context["carteiras"]["itens"], [])
        self.gravar("tipo", tipo="projetos")
        itens = self.client.get(url).context["carteiras"]["itens"]
        self.assertEqual([i["id"] for i in itens], ["t1"])
        api = reverse("definir_disciplina", args=[self.equipe.id, self.q.id])
        r = self.client.post(api, {"valor": "Civil", "antes": {"t1": ""}}, content_type="application/json")
        self.assertEqual(r.status_code, 200, r.content)
        doc = Quadro.objects.get().documento
        self.assertEqual(self.client.get(url).context["carteiras"]["itens"][0]["disciplina"], "Civil")
        self.gravar("tipo", tipo="tarefas")
        self.assertEqual(self.client.get(url).context["carteiras"]["itens"], [])
        self.assertEqual(Quadro.objects.get().documento, doc)

    def test_origem_inativa_e_saida_de_responsavel(self):
        outro = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Obra"))
        VinculoAvanco.objects.create(quadro=outro, tarefa_id="x", origem=self.q, origem_tarefa_id="t1")
        self.gravar("arquivar")
        tarefas = [tarefa("x", avanco=48)]
        self.assertEqual(aplicar_vinculos(outro, tarefas), tarefas)
        self.assertFalse(vinculos_json(outro)["x"]["existe"])
        self.participacao.delete()
        self.gravar("restaurar")
        self.q.refresh_from_db()
        self.assertEqual(self.q.documento["tarefas"][0]["pessoa"], "")
