"""A fórmula escrita pela IA e a descrição das colunas."""
import json
import re
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

from django.conf import settings
from django.core.exceptions import ValidationError
from django.test import Client, SimpleTestCase, TestCase, override_settings
from django.urls import reverse

from .agente import PEDIDOS_POR_HORA
from .documentos import quadro_vazio, validar_modulos
from .formula_ia import FORMATO, FUNCOES
from .models import Equipe, Membro, Pessoa, Quadro
from .permissao_colunas import conferir_colunas
from .test_novidades import coluna, layout
from .tests import HASHERS, SENHA


class DescricaoTestes(SimpleTestCase):
    def test_a_descricao_e_limpa_e_tem_limite(self):
        limpas = validar_modulos(layout(coluna("a", "texto", descricao="  O que é\nisto  "), coluna("b", "texto", descricao="  ")))["colunas"]
        self.assertEqual(limpas, [coluna("a", "texto", descricao="O que é\nisto"), coluna("b", "texto")])
        for ruim in ("x" * 1001, "a\x00b"):
            with self.subTest(ruim[:3]), self.assertRaises(ValidationError):
                validar_modulos(layout(coluna("a", "texto", descricao=ruim)))

    def test_descrever_nao_e_mudar_uma_coluna_restrita(self):
        antes, depois = ({"layout": layout(coluna("a", "texto", editores=[], **extra)), "tarefas": []} for extra in ({}, {"descricao": "Nova"}))
        conferir_colunas(antes, depois, "alguém")


class FuncoesTestes(SimpleTestCase):
    def test_a_ia_conhece_as_mesmas_funcoes_da_tela(self):
        js = (Path(settings.BASE_DIR) / "site/js/formulas.js").read_text(encoding="utf-8")
        self.assertEqual(re.findall(r"'([A-ZÀ-Ú.]+\([^']*\))', '([^']*)'", js), FUNCOES)


@override_settings(PASSWORD_HASHERS=HASHERS, OPENAI_API_KEY="chave-de-teste", ORB_OPENAI_MODEL="modelo", ORB_OPENAI_ESFORCO="low")
class FormulaTestes(TestCase):
    def setUp(self):
        self.lia, self.leo, self.fora = (Pessoa.objects.create_user(f"{n}@example.com", SENHA) for n in ("lia", "leo", "fora"))
        self.equipe = Equipe.objects.create(nome="Obra", dono=self.lia)
        Membro.objects.create(equipe=self.equipe, pessoa=self.lia)
        Membro.objects.create(equipe=self.equipe, pessoa=self.leo, papel="leitor")
        self.quadro = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Ponte"))
        self.client.force_login(self.lia)

    def pedir(self, resposta=None, cliente=None, **dados):
        corpo = {"pedido": "Diga se atrasou", "colunas": ["{Prazo}: Data", '{Status}: Status, com as opções "Feito"']} | dados
        falha = {"side_effect": resposta} if isinstance(resposta, Exception) else {
            "return_value": {"status": "completed", "output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(resposta)}]}]}}
        with patch("orbita.ia.solicitar_json", **falha) as self.modelo:
            return (cliente or self.client).post(reverse("api_formula", args=[self.quadro.id]), json.dumps(corpo), content_type="application/json")

    def test_devolve_a_sugestao_e_so_manda_o_necessario(self):
        r = self.pedir({"formula": " =DIAS({Prazo}; HOJE()) ", "explicacao": "Dias até o prazo."}, atual="={Prazo}", recusada="=X", erro="A função X não existe aqui.")
        self.assertEqual(r.json(), {"formula": "=DIAS({Prazo}; HOJE())", "explicacao": "Dias até o prazo."})
        enviado = self.modelo.call_args.args[1]
        self.assertEqual(enviado["text"], {"format": FORMATO})
        self.assertFalse(enviado["store"])
        for trecho in ("{Prazo}: Data", '"Feito"', "Diga se atrasou", "={Prazo}", "A função X não existe aqui."):
            self.assertIn(trecho, enviado["input"])
        self.assertNotIn("Ponte", enviado["input"])

    def test_recusa_pedidos_invalidos(self):
        for dados in ({"pedido": ""}, {"pedido": "x" * 1001}, {"colunas": []}, {"colunas": "Prazo"}, {"colunas": [1]}, {"colunas": ["a"] * 91}, {"atual": ["x"]}):
            with self.subTest(dados):
                self.assertEqual(self.pedir({}, **dados).status_code, 400)
                self.modelo.assert_not_called()

    def test_so_quem_edita_o_quadro_pede(self):
        for pessoa, codigo in ((self.leo, 403), (self.fora, 404)):
            cliente = Client()
            cliente.force_login(pessoa)
            self.assertEqual(self.pedir({}, cliente).status_code, codigo)
        self.assertEqual(self.pedir({}, Client()).status_code, 401)

    def test_falhas_viram_mensagens(self):
        with self.assertLogs("orbita.ia", "WARNING"):
            r = self.pedir(HTTPError("u", 429, "x", {}, BytesIO(b'{"error":{"code":"insufficient_quota"}}')))
        self.assertEqual((r.status_code, r.json()["erro"]), (502, "A conta da OpenAI está sem crédito."))
        for ruim in ({"formula": "=1"}, ["=1"], {"formula": None, "explicacao": ""}):
            with self.subTest(ruim), self.assertLogs("orbita.ia", "WARNING"):
                self.assertEqual(self.pedir(ruim).status_code, 502)
        with override_settings(OPENAI_API_KEY=""):
            self.assertEqual(self.pedir({}).status_code, 503)

    def test_conta_no_mesmo_limite_da_conversa(self):
        with patch("orbita.formula_ia.permitido", side_effect=lambda assunto, *a, **k: assunto != "ia"):
            r = self.pedir({})
        self.assertEqual(r.status_code, 429)
        self.assertIn(str(PEDIDOS_POR_HORA), r.json()["erro"])
