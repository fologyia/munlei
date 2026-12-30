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

    def test_subcolunas_independentes_por_tabela_preservam_valores(self):
        doc = self.documento
        doc["tarefas"].append(doc["tarefas"][0] | {"id": "t2", "pai": "t1", "campos": {"c1": "75"}})
        abas = doc["layout"]["abas"]
        abas[0].update(ocultas=["c1"], subcolunas=["dias", "c1", "removida", "cargo"])
        abas.append({"id": "outra", "tipo": "tabela", "nome": "Outra", "subcolunas": []})
        salvo = validar_documento(doc, set())
        principal, painel, outra = salvo["layout"]["abas"]
        self.assertEqual(principal["subcolunas"], ["dias", "c1", "cargo"])
        self.assertEqual(principal["ocultas"], ["c1"])
        self.assertNotIn("subcolunas", painel)
        self.assertEqual(outra["subcolunas"], [])
        self.assertEqual(salvo["tarefas"], doc["tarefas"])

    def test_subvista_isola_medidas_filtros_e_ordenacao(self):
        abas = self.documento["layout"]["abas"]
        sub = {"larguras": {"nome": 275, "c1": 180}, "altura": 64, "nome_tarefa": "Etapa",
               "ordenar": "c1", "desc": True, "agrupar": "c1", "filtros": {"c1": "valor:75"}}
        abas[0].update(largura_tarefa=480, subvista=sub)
        abas.append({"id": "outra", "tipo": "tabela", "nome": "Outra"})
        salvo = validar_documento(self.documento, set())["layout"]
        self.assertEqual(salvo["abas"], abas)
        self.assertNotIn("largura", salvo["colunas"][0])
        sub["larguras"]["removida"] = 240
        self.assertNotIn("removida", validar_documento(self.documento, set())["layout"]["abas"][0]["subvista"]["larguras"])

    def test_subvista_valida_tamanhos(self):
        for config in ([], {"larguras": []}, {"larguras": {"nome": 159}}, {"larguras": {"c1": 801}},
                       {"larguras": {"c1": True}}, {"altura": 20}, {"altura": 145}, {"filtros": "texto"}):
            with self.subTest(config=config), self.assertRaises(ValidationError):
                self.documento["layout"]["abas"][0]["subvista"] = config
                validar_documento(self.documento, set())

    def test_subcolunas_recusa_formato_invalido_e_repeticoes(self):
        aba = self.documento["layout"]["abas"][0]
        for valor in (None, "c1", [1], [{}], ["c1", "c1"], [str(i) for i in range(83)]):
            with self.subTest(valor=valor), self.assertRaises(ValidationError):
                aba["subcolunas"] = valor
                validar_documento(self.documento, set())

    def test_kanban_guarda_agrupamento_cartoes_filtros_e_ordem_por_aba(self):
        layout = self.documento["layout"]
        layout["colunas"].append({"id": "p", "tipo": "prioridade", "nome": "Criticidade"})
        layout["abas"].extend([
            {"id": "k1", "tipo": "kanban", "nome": "Equipe", "agrupar": "pessoa", "cartao": []},
            {"id": "k2", "tipo": "kanban", "nome": "Fila", "agrupar": "p", "vazios": False,
             "cartao": ["status", "@grupo", "c1", "p", "crono", "@notas", "@sub"],
             "filtros": {"status": "valor:nao"}, "ordens": [{"coluna": "nome", "desc": True}]},
            {"id": "k3", "tipo": "kanban", "nome": "Original"},
        ])
        salvo = validar_documento(self.documento, set())
        self.assertEqual(salvo["layout"], layout)
        self.assertEqual(salvo["tarefas"], self.documento["tarefas"])

    def test_kanban_descarta_referencias_removidas_e_recusa_campos_invalidos(self):
        aba = {"id": "k", "tipo": "kanban", "nome": "Quadro", "agrupar": "c1",
               "cartao": ["c1", "status", "removida"]}
        self.documento["layout"]["abas"].append(aba)
        salvo = validar_documento(self.documento, set())["layout"]["abas"][-1]
        self.assertNotIn("agrupar", salvo)
        self.assertEqual(salvo["cartao"], ["c1", "status"])
        for invalido in ("status", [1], ["pessoa", "pessoa"], [{}], list(map(str, range(91)))):
            aba["cartao"] = invalido
            with self.subTest(campos=invalido), self.assertRaises(ValidationError):
                validar_documento(self.documento, set())

    def test_kanban_ordem_independente_por_aba_e_agrupamento(self):
        layout = self.documento["layout"]
        layout["colunas"].append({"id": "p", "tipo": "prioridade", "nome": "Prioridade"})
        tarefas = self.documento["tarefas"]
        tarefas.extend([tarefas[0] | {"id": "t2", "pai": "t1"}, tarefas[0] | {"id": "t3"}])
        layout["abas"].extend([
            {"id": "k1", "tipo": "kanban", "nome": "Fila", "ordem_cartoes": {
                "status": ["t2", "t3", "t1"], "pessoa": ["t3", "t2", "t1"], "p": ["t2", "t1"]}},
            {"id": "k2", "tipo": "kanban", "nome": "Equipe", "ordem_cartoes": {"status": ["t3", "t1", "t2"]}},
        ])
        salvo = validar_documento(self.documento, set())
        self.assertEqual(salvo["layout"], layout)
        self.assertEqual(salvo["tarefas"], tarefas)
        tarefas.pop()
        layout["colunas"].pop()
        salvo = validar_documento(self.documento, set())
        self.assertEqual(salvo["layout"]["abas"][-2]["ordem_cartoes"],
                         {"status": ["t2", "t1"], "pessoa": ["t2", "t1"]})

    def test_kanban_valida_identificadores_da_ordem_manual(self):
        aba = {"id": "k", "tipo": "kanban", "nome": "Fila"}
        self.documento["layout"]["abas"].append(aba)
        for invalido in (None, [], {"status": "t1"}, {"status": ["t1", "t1"]},
                         {"pessoa": [1]}, {"status": ["<script>"]}):
            aba["ordem_cartoes"] = invalido
            with self.subTest(invalido=invalido), self.assertRaises(ValidationError):
                validar_documento(self.documento, set())
        aba["ordem_cartoes"] = {"status": ["removida"]}
        self.assertNotIn("ordem_cartoes", validar_documento(self.documento, set())["layout"]["abas"][-1])

    def test_cores_e_nomes_das_colunas_acompanham_a_configuracao(self):
        layout = self.documento["layout"]
        layout["abas"][0]["nome_tarefa"] = "Projeto"
        for tipo in ("status", "prioridade", "lista", "tags"):
            layout["colunas"].append({
                "id": tipo, "nome": tipo, "tipo": tipo, "largura": 190,
                "cor": "#32a7c1", "opcoes": ["A", "B"], "cores": ["#0022AA", "#DDAA22"],
            })
        salvo = validar_documento(self.documento, set())
        self.assertEqual(salvo["layout"], layout)

    def test_cor_deve_ser_hexadecimal_e_corresponder_a_uma_opcao(self):
        coluna = {"id": "fase", "nome": "Fase", "tipo": "lista", "opcoes": ["Obra"]}
        for dados in ({"cor": "red"}, {"cor": 1}, {"cores": ["#fffffe; display:none"]},
                      {"cores": [None]}, {"cores": ["#000000", "#111111"]}, {"cores": "#112233"}):
            with self.subTest(dados=dados), self.assertRaises(ValidationError):
                self.documento["layout"]["colunas"] = [coluna | dados]
                validar_documento(self.documento, set())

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

    def test_calendario_guarda_de_onde_vem_a_data_e_a_cor(self):
        self.documento["layout"]["colunas"] += [
            {"id": "c2", "tipo": "prazo", "nome": "Entrega"}, {"id": "c3", "tipo": "crono", "nome": "Obra"},
        ]
        aba = {"id": "cal", "tipo": "calendario", "nome": "Calendário"}
        self.documento["layout"]["abas"].append(aba)
        for data in ("crono", "crono:fim", "c2", "c3", "c3:fim"):
            aba |= {"data": data, "cor": "grupo"}
            self.assertEqual(validar_documento(self.documento, set())["layout"]["abas"][2], aba)
        for data in ("c1", "c2:fim", "inexistente", ["c2"], None):
            aba |= {"data": data, "cor": "#fff"}
            salvo = validar_documento(self.documento, set())["layout"]["abas"][2]
            self.assertEqual(salvo, {"id": "cal", "tipo": "calendario", "nome": "Calendário"})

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

    def test_demonstracao_publica_carrega_os_arquivos_do_quadro(self):
        pagina = (settings.SITE / "index.html").read_text(encoding="utf-8")
        for folha in ("modulos-quadro", "quadro-tema", "planejamento-quadro", "calendario", "gantt"):
            self.assertIn(f'href="css/{folha}.css"', pagina)
        for roteiro in ("calendario", "gantt", "vistas-quadro", "modulos-quadro", "painel-item", "edicao-quadro", "sections/10-quadro"):
            self.assertIn(f'src="js/{roteiro}.js"', pagina)

    def test_pagina_publica_versiona_os_arquivos(self):
        pagina = self.client.get(reverse("inicio")).content.decode()
        self.assertRegex(pagina, r'src="/static/js/calendario\.js\?v=[0-9a-f]+"')
        self.assertRegex(pagina, r'href="/static/css/calendario\.css\?v=[0-9a-f]+"')
        self.assertNotRegex(pagina, r'(?:href|src)="(?:css|js|img)/')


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
