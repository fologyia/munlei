from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4
from zipfile import ZipFile

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase, override_settings
from django.urls import reverse
from PIL import Image

from .auditoria import Acao, Objeto
from .documentos import quadro_vazio
from .models import ArquivoQuadro, Equipe, Membro, Pessoa, Quadro
from .tests import HASHERS, SENHA, gravar, tarefa


def imagem(formato):
    buffer = BytesIO()
    Image.new("RGB", (16, 16), "#294b78").save(buffer, format=formato)
    return buffer.getvalue()


def pacote_office(parte):
    buffer = BytesIO()
    with ZipFile(buffer, "w") as pacote:
        pacote.writestr("[Content_Types].xml", "<Types/>")
        pacote.writestr(parte, "<Document/>")
    return buffer.getvalue()


@override_settings(PASSWORD_HASHERS=HASHERS)
class ArquivosTestes(TestCase):
    def setUp(self):
        pasta = TemporaryDirectory()
        self.addCleanup(pasta.cleanup)
        self.pasta = Path(pasta.name)
        self.enterContext(override_settings(MEDIA_ROOT=self.pasta))
        self.dono = Pessoa.objects.create_user("dono@example.com", SENHA, first_name="Dono")
        self.pessoa = Pessoa.objects.create_user("autora@example.com", SENHA, first_name="Regular")
        self.equipe = Equipe.objects.create(dono=self.dono, nome="Engenharia")
        Membro.objects.create(equipe=self.equipe, pessoa=self.dono)
        Membro.objects.create(equipe=self.equipe, pessoa=self.pessoa)
        self.quadro = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Estrutura") | {"tarefas": [tarefa()]})
        self.client.force_login(self.dono)
        self.membro = Client()
        self.membro.force_login(self.pessoa)
        self.rota = reverse("arquivos_quadro", args=[self.quadro.id])

    def enviar(self, nome, conteudo, *, operacao=None, tarefa_id="", cliente=None):
        return (cliente or self.membro).post(self.rota, {
            "operacao": operacao or uuid4(), "tarefa": tarefa_id,
            "conteudo": SimpleUploadedFile(nome, conteudo, content_type="application/octet-stream"),
        })

    def test_anexos_da_tarefa_atualizam_contagem_sem_alterar_revisao_do_quadro(self):
        rota_tarefa = reverse("arquivos_tarefa", args=[self.quadro.id, "t1"])
        rota_resumo = reverse("arquivos_resumo", args=[self.quadro.id])
        api = reverse("api_quadro", args=[self.quadro.id])
        etiqueta = self.client.get(api)["ETag"]
        self.assertEqual(self.client.get(rota_resumo).json(), {"revisao": 0, "por_tarefa": {}})
        self.assertContains(self.client.get(reverse("quadro", args=[self.quadro.id])), 'id="qd-arquivos-tarefa"')

        operacao = uuid4()
        for _ in range(2):
            resposta = self.membro.post(rota_tarefa, {
                "operacao": operacao, "tarefa": "outra",
                "conteudo": SimpleUploadedFile("Levantamento.png", imagem("PNG")),
            })
            self.assertEqual(resposta.status_code, 201)
        self.assertEqual(self.client.get(rota_resumo).json(), {"revisao": 1, "por_tarefa": {"t1": 1}})
        condicional = self.client.get(api, headers={"If-None-Match": etiqueta})
        self.assertEqual((condicional.status_code, condicional["X-Orbita-Arquivos-Revisao"]), (304, "1"))

        arquivo = self.client.get(rota_tarefa).json()["arquivos"][0]
        self.assertEqual((arquivo["nome"], arquivo["autor"]), ("Levantamento.png", self.pessoa.first_name))
        self.assertIn("visualizar=1", arquivo["visualizar"])
        self.assertEqual(ArquivoQuadro.objects.get(pk=operacao).tarefa_id, "t1")
        self.assertEqual(self.client.post(arquivo["remover"], headers={"Accept": "application/json"}).status_code, 204)
        self.assertEqual(self.membro.get(rota_tarefa).json()["total"], 0)
        self.assertEqual(self.membro.get(rota_resumo).json(), {"revisao": 2, "por_tarefa": {}})
        self.assertEqual(self.equipe.eventos.filter(objeto=Objeto.ARQUIVO).count(), 2)

    def test_anexos_embutidos_exigem_acesso_ao_quadro_e_tarefa_existente(self):
        url = reverse("arquivos_tarefa", args=[self.quadro.id, "t1"])
        rota_resumo = reverse("arquivos_resumo", args=[self.quadro.id])
        self.assertEqual(self.enviar("geral.png", imagem("PNG")).status_code, 302)
        self.assertEqual(self.client.get(url).json()["arquivos"], [])
        colega = Pessoa.objects.create_user("colega-anexos@example.com", SENHA, first_name="Colega")
        visitante = Client()
        visitante.force_login(colega)
        self.assertEqual(visitante.get(url).status_code, 404)
        self.assertEqual(visitante.get(rota_resumo).status_code, 404)
        Membro.objects.create(equipe=self.equipe, pessoa=colega)
        self.assertEqual(self.enviar("tarefa.png", imagem("PNG"), tarefa_id="t1").status_code, 302)
        self.assertIsNone(visitante.get(url).json()["arquivos"][0]["remover"])
        self.assertEqual(gravar(self.client, self.quadro, quadro_vazio("Estrutura")).status_code, 200)
        self.assertEqual(self.membro.get(url).status_code, 404)
        self.assertEqual(self.membro.post(url, {"operacao": uuid4()}).status_code, 404)

    @override_settings(FILE_UPLOAD_MAX_MEMORY_SIZE=16)
    def test_arquivos_persistem_no_quadro_e_nao_se_repetem_em_reenvio(self):
        foto = imagem("PNG")
        operacao = uuid4()
        for _ in range(2):
            self.assertEqual(self.enviar("Medição em campo.png", foto, operacao=operacao, tarefa_id="t1").status_code, 302)
        arquivo = ArquivoQuadro.objects.get()
        self.assertEqual(arquivo.tarefa_id, "t1")
        self.assertEqual(len(list(self.pasta.rglob("*.png"))), 1)
        self.assertNotIn("Medição", arquivo.conteudo.name)
        evento = self.equipe.eventos.get(objeto=Objeto.ARQUIVO, acao=Acao.CRIACAO)
        self.assertEqual((evento.quadro_id, evento.autor_id), (self.quadro.id, self.pessoa.id))
        self.assertEqual(evento.mudancas["arquivo_tarefa"]["depois"], "Preparar agenda")
        self.assertContains(self.client.get(self.rota, {"tarefa": "t1", "categoria": "imagem"}), arquivo.nome)
        self.assertNotContains(self.client.get(self.rota, {"categoria": "pdf"}), arquivo.nome)

        url = reverse("baixar_arquivo", args=[self.quadro.id, arquivo.id])
        resposta = self.client.get(url, {"visualizar": "1"})
        self.assertEqual(resposta["Content-Type"], "image/png")
        self.assertTrue(resposta["Content-Disposition"].startswith("inline"))
        self.assertEqual(resposta["X-Content-Type-Options"], "nosniff")
        self.assertIn("no-store", resposta["Cache-Control"])
        self.assertEqual(b"".join(resposta.streaming_content), foto)
        outra = Pessoa.objects.create_user("fora@example.com", SENHA, first_name="Outra")
        fora = Client()
        fora.force_login(outra)
        self.assertEqual(fora.get(url).status_code, 404)
        self.assertEqual(fora.get(self.rota).status_code, 404)
        self.assertEqual(self.enviar("foto.png", foto, cliente=fora).status_code, 404)
        self.assertEqual(self.client.get(f"/arquivos/{arquivo.conteudo.name}").status_code, 404)

    def test_formatos_e_conteudo_sao_validados(self):
        for nome, conteudo in (
            ("croqui.pdf", imagem("PDF")),
            ("relatorio.docx", pacote_office("word/document.xml")),
            ("materiais.xlsx", pacote_office("xl/workbook.xml")),
            ("projeto.pptx", pacote_office("ppt/presentation.xml")),
        ):
            with self.subTest(nome=nome):
                self.assertEqual(self.enviar(nome, conteudo).status_code, 302)
                arquivo = self.quadro.arquivos.get(nome=nome)
                url = reverse("baixar_arquivo", args=[self.quadro.id, arquivo.id])
                resposta = self.client.get(url, {"visualizar": "1"})
                tipo_entrega = "inline" if nome.endswith(".pdf") else "attachment"
                self.assertTrue(resposta["Content-Disposition"].startswith(tipo_entrega))
                self.assertEqual(b"".join(resposta.streaming_content), conteudo)

        for nome, conteudo in (
            ("pagina.svg", b"<svg/>"),
            ("imagem.png", b"<html>"),
            ("documento.docx", pacote_office("xl/workbook.xml")),
            ("arquivo.pdf", b"%PDF-1.4\n"),
        ):
            with self.subTest(nome=nome):
                resposta = self.enviar(nome, conteudo)
                self.assertTrue(resposta.context["form"].errors["conteudo"])
        resposta = self.enviar("foto.png", imagem("PNG"), tarefa_id="outro")
        self.assertTrue(resposta.context["form"].errors["tarefa"])
        self.assertEqual(self.quadro.arquivos.count(), 4)

    @override_settings(LIMITE_ARQUIVO_BYTES=30)
    def test_upload_grande_nao_grava_metadados_nem_conteudo(self):
        resposta = self.enviar("grande.png", imagem("PNG"))
        self.assertContains(resposta, "excede o limite", status_code=413)
        self.assertFalse(ArquivoQuadro.objects.exists())
        self.assertEqual(list(self.pasta.rglob("*")), [])

    def test_rollback_e_remocao_limpam_o_conteudo(self):
        foto = imagem("PNG")
        with patch("orbita.arquivos.registrar_arquivo", side_effect=RuntimeError("Falha no histórico")):
            with self.assertRaises(RuntimeError):
                self.enviar("falha.png", foto)
        self.assertFalse(ArquivoQuadro.objects.exists())
        self.assertEqual(list(self.pasta.rglob("*.png")), [])
        self.assertEqual(self.enviar("registro.png", foto, tarefa_id="t1").status_code, 302)
        arquivo = self.quadro.arquivos.get()
        self.assertEqual(gravar(self.client, self.quadro, quadro_vazio("Estrutura")).status_code, 200)
        self.assertContains(self.client.get(self.rota), "Tarefa removida")

        terceira = Pessoa.objects.create_user("outra@example.com", SENHA, first_name="Colega")
        Membro.objects.create(equipe=self.equipe, pessoa=terceira)
        colega = Client()
        colega.force_login(terceira)
        remover = reverse("excluir_arquivo", args=[self.quadro.id, arquivo.id])
        self.assertEqual(colega.post(remover).status_code, 404)
        self.assertTrue(arquivo.conteudo.storage.exists(arquivo.conteudo.name))
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.client.post(remover).status_code, 302)
        self.assertFalse(arquivo.conteudo.storage.exists(arquivo.conteudo.name))
        self.assertFalse(ArquivoQuadro.objects.exists())
        self.assertTrue(self.equipe.eventos.filter(objeto=Objeto.ARQUIVO, acao=Acao.EXCLUSAO, quadro_id=self.quadro.id).exists())
