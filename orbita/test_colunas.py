from django.test import TestCase, override_settings
from django.urls import reverse

from .documentos import quadro_vazio
from .importacao import colunas_importaveis, ler_colunas
from .models import Equipe, Membro, Pessoa, Quadro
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
