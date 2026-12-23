from copy import deepcopy
from email.message import EmailMessage

from django.conf import settings
from django.core.exceptions import ValidationError
from django.test import SimpleTestCase, TestCase, override_settings
from django.urls import reverse

from .documentos import quadro_vazio, validar_documento
from .email_tarefa import publicar_email
from .models import Equipe, Pessoa, Quadro


class ModulosDoQuadroTestes(SimpleTestCase):
    def setUp(self):
        self.documento = quadro_vazio("Projetos")
        self.documento["layout"] = {
            "colunas": [{"id": "c1", "tipo": "numero", "nome": "Orçamento"}],
            "abas": [
                {"id": "tabela", "tipo": "tabela", "nome": "Principal"},
                {"id": "p1", "tipo": "painel", "nome": "Relatório", "widgets": [
                    {"id": "w1", "tipo": "total", "nome": "Todas as tarefas"},
                ]},
            ],
        }
        self.documento["tarefas"].append({
            "id": "t1", "grupo": "g1", "nome": "Contratar", "pessoa": "", "status": "nao",
            "inicio": "", "fim": "", "prazo": "", "campos": {"c1": "225.50"},
            "referencias": [{"tipo": "link", "nome": "Proposta", "valor": "https://exemplo.com/p"}],
        })

    def test_cliente_anterior_preserva_layout_valores_e_anexos(self):
        antigo = deepcopy(self.documento)
        del antigo["layout"]
        del antigo["tarefas"][0]["referencias"]
        del antigo["tarefas"][0]["campos"]
        antigo["tarefas"][0]["status"] = "feito"
        salvo = validar_documento(antigo, set(), preservar_vinculos_de=self.documento)
        self.assertEqual(salvo["layout"], self.documento["layout"])
        self.assertEqual(salvo["tarefas"][0], self.documento["tarefas"][0] | {"status": "feito"})

    def test_remocao_explicita_nao_ressuscita_dados_antigos(self):
        editado = deepcopy(self.documento)
        editado["layout"]["colunas"].clear()
        editado["tarefas"][0]["referencias"].clear()
        salvo = validar_documento(editado, set(), preservar_vinculos_de=self.documento)
        self.assertNotIn("campos", salvo["tarefas"][0])
        self.assertNotIn("referencias", salvo["tarefas"][0])

    def test_tabela_pode_ocultar_colunas_do_planejamento(self):
        self.documento["layout"]["abas"][0]["ocultas"] = ["cargo", "dias", "c1", "inexistente"]
        salvo = validar_documento(self.documento, set())
        self.assertEqual(salvo["layout"]["abas"][0]["ocultas"], ["cargo", "dias", "c1"])

    def test_recusa_ids_duplicados_e_links_invalidos(self):
        repetido = deepcopy(self.documento)
        repetido["layout"]["abas"] *= 2
        with self.assertRaises(ValidationError):
            validar_documento(repetido, set())
        self.documento["tarefas"][0]["referencias"][0]["valor"] = "endereço inválido"
        with self.assertRaises(ValidationError):
            validar_documento(self.documento, set())

    def test_subitem_tem_pai_principal_no_mesmo_grupo(self):
        item = self.documento["tarefas"][0]
        self.documento["tarefas"].append(item | {"id": "t2", "pai": "t1"})
        resultado = validar_documento(self.documento, set())
        self.assertEqual(resultado["tarefas"][1]["pai"], "t1")
        item["pai"] = "t2"
        with self.assertRaises(ValidationError):
            validar_documento(self.documento, set())

    def test_demonstracao_publica_carrega_os_estilos_do_quadro(self):
        pagina = (settings.SITE / "index.html").read_text(encoding="utf-8")
        for folha in ("modulos-quadro", "quadro-tema", "planejamento-quadro"):
            self.assertIn(f'href="css/{folha}.css"', pagina)


@override_settings(ORB_EMAIL_ATUALIZACOES="atualizacoes@example.org")
class PublicacaoEmailTestes(TestCase):
    def test_publicacao_valida_uma_vez_e_preserva_nas_edicoes(self):
        from .tests import gravar, tarefa

        pessoa = Pessoa.objects.create_user("autora@example.org", "Senha-teste-987!", first_name="Ana")
        self.client.force_login(pessoa)
        self.client.post(reverse("app"), {"nome": "Equipe de teste"})
        equipe = Equipe.objects.get(dono=pessoa)
        quadro = Quadro.objects.create(
            equipe=equipe, documento=quadro_vazio("Projetos") | {"tarefas": [tarefa(str(pessoa.id))]},
        )
        url = reverse("link_email_tarefa", args=[quadro.id, "t1"])
        resposta = self.client.get(url)
        mensagem = EmailMessage()
        mensagem["To"] = resposta.json()["destino"]
        mensagem["Subject"] = resposta.json()["assunto"]
        mensagem["From"] = "outra@example.org"
        mensagem.set_content("Revisão concluída.")
        with self.assertRaises(ValueError):
            publicar_email(mensagem.as_bytes())
        mensagem.replace_header("From", pessoa.email)
        self.assertTrue(publicar_email(mensagem.as_bytes()))
        self.assertFalse(publicar_email(mensagem.as_bytes()))
        quadro.refresh_from_db()
        quadro.documento["tarefas"][0]["status"] = "feito"
        salvo = gravar(self.client, quadro, quadro.documento, revisao=quadro.revisao)
        self.assertEqual(salvo.status_code, 200, salvo.content)
        self.assertFalse(publicar_email(mensagem.as_bytes()))
        quadro.refresh_from_db()
        notas = quadro.documento["tarefas"][0]["conversa"]
        self.assertEqual([(n["texto"], n["autor"]) for n in notas], [("Revisão concluída.", "Ana")])
