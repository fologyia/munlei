from uuid import uuid4

from django.core.exceptions import ValidationError
from django.test import TestCase, override_settings
from django.urls import reverse

from .avanco import avanco_da_tarefa
from .cronogramas import SEG_A_SEX
from .documentos import quadro_vazio, validar_modulos
from .importacao import colunas_importaveis, ler_colunas, planejar
from .models import Equipe, Membro, Pessoa, Quadro
from .status import ORDEM_ETIQUETAS, STATUS, encerrada, etiqueta, rotulos
from .tests import HASHERS, SENHA, gravar, tarefa


@override_settings(PASSWORD_HASHERS=HASHERS)
class ColunasTestes(TestCase):
    def setUp(self):
        self.dona = Pessoa.objects.create_user("dona@example.com", SENHA, first_name="Dona")
        self.membro = Pessoa.objects.create_user("membro@example.com", SENHA, first_name="Rui")
        self.equipe = Equipe.objects.create(nome="Engenharia", dono=self.dona)
        Membro.objects.create(equipe=self.equipe, pessoa=self.dona)
        Membro.objects.create(equipe=self.equipe, pessoa=self.membro)
        self.q = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Projetos"))
        self.api = reverse("dados_colunas", args=[self.q.id])
        tipos = ["tags", "longo", "semana", "identificador", "sequencia", "criacao",
                 "atualizacao", "progresso", "quadro", "espelho"]
        self.doc = quadro_vazio("Projetos") | {
            "layout": {
                "colunas": [{"id": tipo, "nome": tipo, "tipo": tipo} for tipo in tipos],
                "abas": [{"id": "tabela", "tipo": "tabela", "nome": "Quadro principal"}],
            },
            "tarefas": [tarefa() | {"campos": {"tags": "Campo, Pintura", "longo": "Linha 1\nLinha 2", "semana": "2026-12-21"}}],
        }
        self.client.force_login(self.dona)

    def test_historico_de_autores_e_busca_por_tag(self):
        res = gravar(self.client, self.q, self.doc)
        self.assertEqual(res.status_code, 200, res.content)
        self.q.refresh_from_db()
        self.assertEqual(self.q.documento["tarefas"][0]["campos"], self.doc["tarefas"][0]["campos"])
        self.client.force_login(self.membro)
        self.doc["tarefas"][0]["status"] = "feito"
        self.assertEqual(gravar(self.client, self.q, self.doc, self.q.revisao).status_code, 200)
        r = self.client.get(self.api)
        log = r.json()["historico"]["t1"]
        self.assertEqual(log["criacao"][1], "Dona")
        self.assertEqual(log["atualizacao"][1], "Rui")
        self.assertNotContains(r, "@example.com")
        busca = self.client.get(reverse("api_busca"), {"q": "pintura"}).json()
        self.assertEqual(busca["tarefas"][0]["id"], "t1")

    def test_espelho_considera_apenas_linhas_principais_ativas_da_mesma_area(self):
        destino = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Obra") | {"tarefas": [
            tarefa() | {"status": "feito"}, tarefa() | {"id": "t2", "pai": "t1"},
            tarefa() | {"id": "t3", "status": "cancelado"}, tarefa() | {"id": "t4"},
        ]})
        outra = Equipe.objects.create(nome="Externa", dono=self.dona)
        externo = Quadro.objects.create(equipe=outra, documento=quadro_vazio("Externo"))
        self.doc["tarefas"] = [tarefa() | {"id": f"t{i}", "campos": {"quadro": str(k)}}
                               for i, k in enumerate([destino.id, externo.id, self.q.id, "antigo"])]
        self.assertEqual(gravar(self.client, self.q, self.doc).status_code, 200)
        self.assertEqual(self.client.get(self.api).json()["espelhos"], {
            str(destino.id): {"nome": "Obra", "feitas": 1, "total": 2},
        })
        destino.estado = Quadro.Estado.ARQUIVADO
        destino.save()
        self.assertEqual(self.client.get(self.api).json()["espelhos"], {})
        self.equipe.membros.filter(pessoa=self.membro).delete()
        self.client.force_login(self.membro)
        self.assertEqual(self.client.get(self.api).status_code, 404)

    def test_planilha_reconhece_campos_e_converte_semana_para_segunda(self):
        colunas = colunas_importaveis(self.doc)
        self.assertEqual([c["id"] for c in colunas], ["tags", "longo", "semana"])
        campos, avisos = ler_colunas({"col:tags": "Mina, Parada", "col:semana": "01/01/2027"}, colunas)
        self.assertEqual(avisos, [])
        self.assertEqual(campos, {"tags": "Mina, Parada", "semana": "2026-12-28"})

    def configurar_status(self):
        coluna = {
            "id": "status", "nome": "Situação", "tipo": "status",
            "opcoes": [STATUS[k] for k in ORDEM_ETIQUETAS] + ["Aceito", "Em campo"],
            "extras": ["e_aceito", "e_campo"], "concluidos": ["feito", "e_aceito"],
            "cores": ["#123456"] * 8 + ["#ff0000", "#aabbcc"],
        }
        self.doc["layout"]["colunas"].append(coluna)
        return coluna

    def alterar_etiqueta(self, antes, nova):
        return self.client.post(reverse("api_operacoes", args=[self.q.pk]), {
            "operacao": str(uuid4()), "operacoes": [
                {"tipo": "campo", "tarefa": "t1", "campo": "etiqueta", "antes": antes, "valor": nova},
            ],
        }, content_type="application/json")

    def test_status_extra_tem_categoria_data_e_controle_de_concorrencia(self):
        self.configurar_status()
        self.assertEqual(gravar(self.client, self.q, self.doc).status_code, 200)
        self.client.force_login(self.membro)
        self.assertEqual(self.alterar_etiqueta("andamento", "e_campo").status_code, 200)
        self.assertEqual(self.alterar_etiqueta("andamento", "feito").status_code, 409)
        self.assertEqual(self.alterar_etiqueta("e_campo", "e_aceito").status_code, 200)
        self.q.refresh_from_db()
        t = self.q.documento["tarefas"][0]
        self.assertTrue(encerrada(t))
        self.assertEqual(avanco_da_tarefa(t), 100)
        self.assertTrue(t["conclusao"])
        self.assertEqual(rotulos(self.q.documento)[etiqueta(t)], "Aceito")
        self.assertEqual(self.alterar_etiqueta("e_aceito", "nao").status_code, 200)
        self.q.refresh_from_db()
        t = self.q.documento["tarefas"][0]
        self.assertFalse(encerrada(t))
        self.assertNotIn("conclusao", t)
        self.assertNotIn("status", t.get("campos", {}))

    def test_reclassificar_status_recalcula_existentes_sem_perder_etiqueta(self):
        c = self.configurar_status()
        self.assertEqual(gravar(self.client, self.q, self.doc).status_code, 200)
        c["concluidos"] = ["andamento", "e_campo"]
        self.assertEqual(gravar(self.client, self.q, self.doc, 2).status_code, 200)
        self.q.refresh_from_db()
        t = self.q.documento["tarefas"][0]
        self.assertEqual((t["status"], etiqueta(t)), ("feito", "andamento"))
        self.assertTrue(t.get("conclusao"))
        self.q.documento["layout"]["colunas"][-1]["concluidos"] = ["feito"]
        self.assertEqual(gravar(self.client, self.q, self.q.documento, 3).status_code, 200)
        self.q.refresh_from_db()
        t = self.q.documento["tarefas"][0]
        self.assertEqual(t["status"], "andamento")
        self.assertNotIn("conclusao", t)

    def test_ordem_e_padroes_para_novas_tarefas(self):
        c = self.configurar_status()
        c.update(ordem=["e_campo", *ORDEM_ETIQUETAS, "e_aceito"], padrao="e_aceito")
        self.doc["layout"]["colunas"].extend([
            {"id": "prio", "tipo": "prioridade", "nome": "Prioridade", "padrao": "Baixa",
             "ordem": ["Baixa", "Média", "Alta", "Urgente"]},
            {"id": "revisao", "tipo": "status", "nome": "Revisão", "padrao": "verificacao"},
        ])
        self.assertEqual(gravar(self.client, self.q, self.doc).status_code, 200)
        nova = tarefa() | {"id": "t2"}
        del nova["status"]
        explicita = tarefa() | {"id": "t3", "status": "parado", "campos": {"prio": "Alta"}}
        resposta = self.client.post(reverse("api_operacoes", args=[self.q.pk]), {
            "operacao": str(uuid4()), "operacoes": [
                {"tipo": "criar", "tarefa": nova, "depois": "t1"},
                {"tipo": "criar", "tarefa": explicita, "depois": "t2"},
            ],
        }, content_type="application/json")
        self.assertEqual(resposta.status_code, 200, resposta.content)
        self.q.refresh_from_db()
        doc = self.q.documento
        self.assertEqual(list(rotulos(doc)), c["ordem"])
        self.assertEqual(rotulos(doc)["e_campo"], "Em campo")
        self.assertEqual(doc["layout"]["colunas"][-3], c)
        original, criada, escolhida = doc["tarefas"]
        self.assertEqual(etiqueta(original), "andamento")
        self.assertNotIn("prio", original["campos"])
        self.assertEqual(criada["campos"], {"status": "e_aceito", "prio": "Baixa", "revisao": "verificacao"})
        self.assertEqual(criada["status"], "feito")
        self.assertTrue(criada["conclusao"])
        self.assertEqual(etiqueta(escolhida), "parado")
        self.assertEqual(escolhida["campos"]["prio"], "Alta")

    def test_importacao_respeita_escolhas_e_nao_reaplica_padroes(self):
        self.configurar_status()["padrao"] = "e_campo"
        self.doc["layout"]["colunas"].append({
            "id": "prio", "nome": "Prioridade", "tipo": "prioridade", "padrao": "Média",
        })
        linhas = [["ID", "Nome", "Status", "Prioridade"], ["1", "Teste"], ["2", "Inspeção", "Parado", "Alta"]]
        mapa = {"id": 0, "nome": 1, "status": 2, "col:prio": 3}
        doc, _, _ = planejar(self.doc, linhas, 0, mapa, [], SEG_A_SEX)
        _, nova, explicita = doc["tarefas"]
        self.assertEqual((etiqueta(nova), nova["campos"]["prio"]), ("e_campo", "Média"))
        self.assertEqual((etiqueta(explicita), explicita["campos"]["prio"]), ("parado", "Alta"))
        doc["layout"]["colunas"][-1]["padrao"] = "Urgente"
        doc["layout"]["colunas"][-2]["padrao"] = "feito"
        salvo, _, _ = planejar(doc, linhas, 0, mapa, [], SEG_A_SEX)
        self.assertEqual(salvo["tarefas"], doc["tarefas"])

    def test_ordem_incompleta_duplicada_ou_padrao_inexistente(self):
        c = {"id": "prio", "tipo": "prioridade", "nome": "Urgência"}
        for mudanca in ({"ordem": ["Alta"]}, {"ordem": ["Alta", "Média", "Alta", "Baixa"]},
                        {"ordem": ["Alta", "Média", "Baixa", "Outra"]}, {"ordem": "Baixa"},
                        {"padrao": "e_removida"}, {"padrao": []}):
            with self.subTest(mudanca=mudanca), self.assertRaises(ValidationError):
                validar_modulos(self.doc["layout"] | {"colunas": [c | mudanca]})

    def test_configuracao_de_status_invalida(self):
        c = self.configurar_status()
        for mudanca in ({"extras": ["e_1", "e_1"]}, {"extras": ["e_1", "feito"]},
                        {"concluidos": []}, {"concluidos": ["cancelado"]}, {"concluidos": ["e_inexistente"]}):
            with self.subTest(mudanca=mudanca), self.assertRaises(ValidationError):
                validar_modulos(self.doc["layout"] | {"colunas": [c | mudanca]})

    def test_prioridade_personalizada_prevalece_sobre_sinonimo_na_importacao(self):
        c = {"id": "p", "tipo": "prioridade", "nome": "Prioridade", "extras": ["e_critica"],
             "opcoes": ["Urgente", "Alta", "Média", "Baixa", "Crítica"], "cores": ["#003399"] * 5}
        self.doc["layout"]["colunas"].append(c)
        self.assertEqual(validar_modulos(self.doc["layout"])["colunas"][-1], c)
        self.assertEqual(ler_colunas({"col:p": "Crítica"}, [c]), ({"p": "e_critica"}, []))
