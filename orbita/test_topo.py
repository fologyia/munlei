"""Barra superior: busca em todos os quadros da pessoa e o sino de avisos."""
from django.test import Client, SimpleTestCase, TestCase, override_settings
from django.urls import reverse

from .busca import recortar, simplificar
from .documentos import quadro_vazio
from .models import Equipe, Membro, Notificacao, Pessoa, Quadro
from .status import rotulos
from .tests import HASHERS, SENHA, gravar, tarefa

COLUNAS = [
    {"id": "nti", "tipo": "texto", "nome": "NTI"},
    {"id": "horas", "tipo": "numero", "nome": "Horas"},
    {"id": "cliente", "tipo": "lista", "nome": "Cliente", "opcoes": ["Usina São João"]},
    {"id": "urgencia", "tipo": "prioridade", "nome": "Prioridade"},
]


def item(chave, nome, **extra):
    return tarefa() | {"id": chave, "nome": nome} | extra


class TextosDaBuscaTestes(SimpleTestCase):
    def test_simplificar_tira_acento_e_mantem_os_codigos(self):
        self.assertEqual(simplificar("Cálculo ESTRUTURAL ção 32.02-1/A"), "calculo estrutural cao 32.02-1/a")

    def test_recorte_mostra_o_trecho_em_volta_do_que_foi_achado(self):
        texto = "Memorial descritivo " * 6 + "CHAVE final " + "de obra " * 10
        trecho = recortar(texto, "chave")
        self.assertIn("CHAVE", trecho)
        self.assertTrue(trecho.startswith("…") and trecho.endswith("…"))
        self.assertLess(len(trecho), 65)
        self.assertEqual(recortar("  curto\n demais ", "curto"), "curto demais")

    def test_rotulos_usam_as_etiquetas_que_o_quadro_renomeou(self):
        documento = {"layout": {"colunas": [{"id": "status", "tipo": "status", "nome": "Status", "opcoes": ["Entregue", "Fazendo"]}]}}
        nomes = rotulos(documento)
        self.assertEqual((nomes["feito"], nomes["andamento"], nomes["parado"]), ("Entregue", "Fazendo", "Parado"))
        self.assertEqual(rotulos({})["nao"], "Não iniciado")


@override_settings(PASSWORD_HASHERS=HASHERS)
class TopoTestes(TestCase):
    def setUp(self):
        self.dona = Pessoa.objects.create_user("dona@example.com", SENHA, first_name="Lia")
        self.rui = Pessoa.objects.create_user("rui@example.com", SENHA, first_name="Rui")
        self.equipe = Equipe.objects.create(dono=self.dona, nome="Engenharia")
        Membro.objects.create(equipe=self.equipe, pessoa=self.dona)
        self.vinculo = Membro.objects.create(equipe=self.equipe, pessoa=self.rui)
        self.galpao = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Galpão") | {
            "layout": {"colunas": COLUNAS, "abas": [{"id": "tabela", "tipo": "tabela", "nome": "Quadro"}]},
            "tarefas": [
                item("t1", "Cálculo da cobertura", campos={"nti": "3202-A", "horas": "12.5"}),
                item("t2", "Revisar cálculo", status="feito"),
                item("t3", "Fabricação", campos={"cliente": "Usina São João", "urgencia": "Alta"}),
            ],
        })
        self.ponte = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Ponte") | {
            "tarefas": [item("t1", "Calculo dos pilares"), item("t2", "Sondagem")],
        })
        alheia = Equipe.objects.create(dono=self.rui, nome="Outra")
        Membro.objects.create(equipe=alheia, pessoa=self.rui)
        self.sigilo = Quadro.objects.create(equipe=alheia, documento=quadro_vazio("Cálculo sigiloso") | {
            "tarefas": [item("t1", "Cálculo secreto")],
        })
        self.client.force_login(self.dona)
        self.membro = Client()
        self.membro.force_login(self.rui)

    def buscar(self, termo, cliente=None, **extra):
        resposta = (cliente or self.client).get(reverse("api_busca"), {"q": termo} | extra)
        self.assertEqual(resposta.status_code, 200)
        return resposta.json()

    def nomes(self, termo, **extra):
        return [t["nome"] for t in self.buscar(termo, **extra)["tarefas"]]

    def test_acha_em_todos_os_quadros_da_pessoa_sem_acento_e_por_relevancia(self):
        # começa com o termo, depois uma palavra do meio; a concluída fica por último
        self.assertEqual(self.nomes("CALCULO"), ["Cálculo da cobertura", "Calculo dos pilares", "Revisar cálculo"])
        self.assertEqual(self.nomes("cobertura calculo"), ["Cálculo da cobertura"])
        self.assertEqual(self.nomes("calculo inexistente"), [])
        achada = self.buscar("cobertura")["tarefas"][0]
        self.assertEqual((achada["quadro"], achada["titulo"], achada["status_nome"], achada["trecho"]),
                         (str(self.galpao.id), "Galpão", "Em andamento", None))
        self.assertEqual(achada["url"], f"{reverse('quadro', args=[self.galpao.id])}?tarefa=t1&aba=campos")

    def test_acha_por_codigo_e_mostra_a_coluna(self):
        achada, = self.buscar("3202-a")["tarefas"]
        self.assertEqual((achada["nome"], achada["trecho"]), ("Cálculo da cobertura", {"coluna": "NTI", "valor": "3202-A"}))
        self.assertEqual(self.nomes("12,5"), ["Cálculo da cobertura"])
        self.assertEqual(self.nomes("usina sao joao"), ["Fabricação"])
        self.assertEqual(self.nomes("alta"), [])  # prioridade é filtro, não texto procurado

    def test_titulo_do_quadro_ajuda_mas_nao_traz_todas_as_tarefas(self):
        self.assertEqual(self.nomes("ponte calculo"), ["Calculo dos pilares"])
        dados = self.buscar("galpao")
        self.assertEqual([q["titulo"] for q in dados["quadros"]], ["Galpão"])
        self.assertEqual(dados["tarefas"], [])

    def test_tarefas_do_quadro_aberto_vem_primeiro_e_o_total_diz_quantas_sobraram(self):
        self.assertEqual(self.nomes("calculo", quadro=str(self.ponte.id))[0], "Calculo dos pilares")
        self.assertEqual(self.nomes("calculo", quadro="invalido")[0], "Cálculo da cobertura")
        self.ponte.documento["tarefas"] = [item(f"p{i}", f"Pilar {i:02}") for i in range(30)]
        self.ponte.save()
        dados = self.buscar("pilar")
        self.assertEqual((len(dados["tarefas"]), dados["total"]), (20, 30))

    def test_so_mostra_o_que_a_pessoa_pode_abrir(self):
        self.assertNotIn("Cálculo secreto", self.nomes("calculo"))
        dados = self.buscar("calculo", self.membro)
        self.assertIn("Cálculo secreto", [t["nome"] for t in dados["tarefas"]])
        self.assertEqual([q["titulo"] for q in dados["quadros"]], ["Cálculo sigiloso"])
        # quem está em mais de uma equipe vê de qual é cada resultado
        self.assertEqual({t["equipe"] for t in dados["tarefas"]}, {"Engenharia", "Outra"})
        self.assertEqual({t["equipe"] for t in self.buscar("calculo")["tarefas"]}, {""})
        self.assertEqual(Client().get(reverse("api_busca"), {"q": "calculo"}).status_code, 401)

    def test_sem_texto_traz_os_quadros_mexidos_ha_pouco(self):
        self.assertEqual(gravar(self.client, self.galpao, self.galpao.documento | {"titulo": "Galpão novo"}).status_code, 200)
        dados = self.buscar("  ")
        self.assertEqual([q["titulo"] for q in dados["quadros"]], ["Galpão novo", "Ponte"])
        self.assertEqual(dados["tarefas"], [])

    # ------------------------------------------------------------ sino
    def avisos(self, cliente=None, **consulta):
        return (cliente or self.membro).get(reverse("api_avisos"), consulta).json()

    def marcar(self, corpo, cliente=None):
        return (cliente or self.membro).post(reverse("api_avisos"), corpo, content_type="application/json")

    def test_aviso_leva_a_tarefa_e_so_o_destinatario_ve(self):
        documento = self.ponte.documento
        documento["tarefas"][1]["pessoa"] = str(self.rui.id)
        self.assertEqual(gravar(self.client, self.ponte, documento).status_code, 200)
        dados = self.avisos()
        aviso, = dados["avisos"]
        self.assertEqual((dados["pendentes"], aviso["tipo"], aviso["lida"], aviso["tarefa"]), (1, "atribuicao", False, "t2"))
        self.assertEqual((aviso["quadro_titulo"], aviso["equipe"]), ("Ponte", "Engenharia"))
        self.assertEqual(aviso["url"], f"{reverse('quadro', args=[self.ponte.id])}?tarefa=t2&aba=campos")
        self.assertEqual(self.avisos(self.client)["avisos"], [])
        self.assertEqual(self.marcar({"ids": [aviso["id"]]}, self.client).json()["ids"], [])
        self.assertEqual(self.avisos()["pendentes"], 1)
        self.assertEqual(Client().get(reverse("api_avisos")).status_code, 401)

    def test_ninguem_recebe_aviso_do_que_acabou_de_fazer(self):
        documento = self.ponte.documento
        documento["tarefas"][0] |= {"pessoa": str(self.dona.id), "pessoas": [str(self.dona.id), str(self.rui.id)], "status": "parado"}
        self.assertEqual(gravar(self.client, self.ponte, documento).status_code, 200)
        self.assertEqual(self.avisos(self.client)["avisos"], [])
        self.assertEqual([a["tipo"] for a in self.avisos()["avisos"]], ["atribuicao"])

    def test_mencao_abre_a_conversa(self):
        documento = self.ponte.documento
        documento["tarefas"][0]["conversa"] = [{"tipo": "nota", "texto": f"Veja isto @[Rui]{{{self.rui.id}}}", "autor": "Lia", "data": "2026-12-01T10:00:00Z"}]
        resposta = gravar(self.client, self.ponte, documento)
        self.assertEqual(resposta.status_code, 200, resposta.content)
        aviso, = self.avisos(filtro="mencao")["avisos"]
        self.assertTrue(aviso["url"].endswith("?tarefa=t1&aba=conversa"))

    def criar_avisos(self, total, **extra):
        return Notificacao.objects.bulk_create([
            Notificacao(destinatario=self.vinculo, quadro=self.ponte, tipo="prazo", chave=f"c{i}", mensagem=f"Aviso {i}", **extra)
            for i in range(total)
        ])

    def test_marcar_como_lido_nao_lido_e_todos_com_volta(self):
        primeiro, *_ = self.criar_avisos(3)
        self.assertEqual(self.marcar({"ids": [primeiro.id]}).json(), {"pendentes": 2, "ids": [primeiro.id]})
        self.assertEqual(len(self.avisos(filtro="pendentes")["avisos"]), 2)
        self.assertEqual(self.marcar({"ids": [primeiro.id], "lida": False}).json()["pendentes"], 3)
        mudaram = self.marcar({"todas": True}).json()
        self.assertEqual((mudaram["pendentes"], len(mudaram["ids"])), (0, 3))
        self.assertEqual(self.marcar({"ids": mudaram["ids"], "lida": False}).json()["pendentes"], 3)
        for corpo in ({}, {"ids": "1"}, {"ids": [True]}, {"ids": [1], "lida": "sim"}, {"ids": list(range(201))}):
            self.assertEqual(self.marcar(corpo).status_code, 400, corpo)
        self.assertEqual(self.avisos(contar="1"), {"pendentes": 3})

    def test_lista_vem_em_partes_da_mais_nova_para_a_mais_antiga(self):
        self.criar_avisos(23)
        primeira = self.avisos()
        self.assertEqual((len(primeira["avisos"]), primeira["mais"], primeira["avisos"][0]["mensagem"]), (20, True, "Aviso 22"))
        segunda = self.avisos(antes=primeira["avisos"][-1]["id"])
        self.assertEqual(([a["mensagem"] for a in segunda["avisos"]], segunda["mais"]), (["Aviso 2", "Aviso 1", "Aviso 0"], False))
        self.assertEqual(len(self.avisos(antes="x")["avisos"]), 20)

    def test_barra_aparece_em_todas_as_paginas_e_o_endereco_antigo_abre_o_sino(self):
        self.criar_avisos(2)
        for rota, args in (("app", []), ("minhas_atividades", []), ("equipe", [self.equipe.id]), ("quadro", [self.ponte.id]),
                           ("calendario", [self.equipe.id]), ("carteira", [self.equipe.id])):
            resposta = self.membro.get(reverse(rota, args=args))
            self.assertContains(resposta, 'data-busca-geral="/api/v1/busca/"', msg_prefix=rota)
            self.assertRegex(resposta.content.decode(), r"data-contador-avisos aria-hidden=\"true\">2</span>")
        self.assertNotContains(Client().get(reverse("entrar")), "data-sino")
        antiga = reverse("notificacoes", args=[self.equipe.id])
        self.assertRedirects(self.membro.get(antiga), f"{reverse('equipe', args=[self.equipe.id])}?avisos=1")
        estranho = Client()
        estranho.force_login(Pessoa.objects.create_user("x@example.com", SENHA, first_name="Xis"))
        self.assertEqual(estranho.get(antiga).status_code, 404)
