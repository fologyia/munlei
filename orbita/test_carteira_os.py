import json
from datetime import date, timedelta

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, SimpleTestCase, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from .documentos import quadro_vazio, validar_documento
from .farol import farol
from .models import Equipe, Membro, Pessoa, Quadro
from .ordens_servico import carteira_vazia
from .quadros import salvar_documento
from .tests import HASHERS, SENHA, gravar, historico

HOJE = date(2026, 12, 22)
CABECALHO = ("Gerência Área;MM;NTI;Solicitante;RESP.;Projeto;Projetista;Prazo OS;Data emissão OS;Data prevista OS (PO);"
             "Data Prevista Real (CRO);Data conclusão;STATUS;Farol;CUSTO ENGENHARIA;Engenharia solicitada;Fase do processo;"
             "Prioridade;%Real;Valor previsto OS")
OS = """Usina;MM 7;NTI 10;Bia;Caio;Ponte rolante;Projetista A;30;01/10/2026;30/10/2026;20/11/2026;18/11/2026;Concluído;3;OPEX;"Detalhada";Concluído Detalhada;Alta;100%;R$ 1.000,00
Usina;MM 10;NTI 11;Bia;Caio;Galpão de insumos;Projetista A;45;01/12/2026;10/12/2026;20/12/2026;;Em andamento atrasada;1;opex;Detalhada;Desenvolvimento;Moderada;40%;R$ 2.000,00
Porto;;;Davi;Lia;Estudo do cais;Projetista B;;;;;;Aguard. Cliente iniciar a demanda - TDP;;;"Estudo";Aguard. TDP;Baixa;0%;
Porto;MM 9;NTI 12;Davi;Lia;Rampa norte;Projetista B;20;05/12/2026;30/12/2026;;;Em andamento - Fase inicial;;Capital;Básica;Análise;Altíssima;0%;
Porto;MM 8;NTI 13;Davi;Lia;Muro sul;Projetista B;20;05/12/2026;01/12/2026;01/12/2026;;On-Hold;;;Básica;On-Hold;Baixa;0%;
"""


def t(chave="a", **extra):
    return {"id": chave, "grupo": "g1", "nome": chave.upper(), "pessoa": "", "status": "nao",
            "inicio": "", "fim": "", "prazo": "", **extra}


class FarolTestes(SimpleTestCase):
    def test_farol_segue_a_data_de_hoje_e_nao_o_status(self):
        casos = [
            (t(status="andamento", fim="2026-12-20", prazo="2027-01-30"), ["vencida", 2]),
            (t(status="nao", prazo="2026-12-21"), ["vencida", 1]),
            (t(status="andamento", fim="2027-01-20", prazo="2027-01-10"), ["depois_prazo", 10]),
            (t(status="andamento", fim="2026-12-22", prazo="2026-12-22"), ["vence", 0]),
            (t(status="parado", fim="2026-12-29"), ["vence", 7]),
            (t(status="andamento", fim="2026-12-30", prazo="2026-12-30"), ["no_prazo", 8]),
            (t(status="andamento"), ["sem_data", None]),
            (t(status="feito", prazo="2026-12-10", conclusao="2026-12-15"), ["entregue_atraso", 5]),
            (t(status="feito", prazo="2026-12-10", conclusao="2026-12-10"), ["entregue_prazo", 0]),
            (t(status="feito", prazo="2026-12-10"), ["entregue", None]),
            (t(status="cancelado", fim="2026-01-01"), ["cancelada", None]),
        ]
        for tarefa, esperado in casos:
            with self.subTest(esperado=esperado):
                self.assertEqual(farol(tarefa, HOJE), esperado)

    def test_conclusao_so_existe_em_tarefa_concluida(self):
        def ler(tarefa):
            return validar_documento(quadro_vazio("Q") | {"tarefas": [tarefa]}, set())["tarefas"][0].get("conclusao")
        self.assertEqual(ler(t(status="feito", conclusao="2026-12-01")), "2026-12-01")
        self.assertIsNone(ler(t(status="andamento", conclusao="2026-12-01")))


@override_settings(PASSWORD_HASHERS=HASHERS)
class CarteiraOSTestes(TestCase):
    def setUp(self):
        self.dono = Pessoa.objects.create_user("dono@example.com", SENHA, first_name="Dono")
        self.rui = Pessoa.objects.create_user("rui@example.com", SENHA, first_name="Rui")
        self.equipe = Equipe.objects.create(dono=self.dono, nome="Engenharia")
        for pessoa in (self.dono, self.rui):
            Membro.objects.create(equipe=self.equipe, pessoa=pessoa)
        self.client.force_login(self.dono)
        self.membro = Client()
        self.membro.force_login(self.rui)
        self.hoje = timezone.localdate()

    def carteira(self, *tarefas):
        return Quadro.objects.create(equipe=self.equipe, documento=carteira_vazia("OS") | {"tarefas": list(tarefas)})

    def mudar(self, quadro, **campos):
        """Grava pela API, como a tela, mudando campos da primeira tarefa."""
        quadro.refresh_from_db()
        documento = quadro.documento | {"tarefas": [quadro.documento["tarefas"][0] | campos, *quadro.documento["tarefas"][1:]]}
        resposta = gravar(self.client, quadro, documento, quadro.revisao)
        self.assertEqual(resposta.status_code, 200, resposta.content)
        quadro.refresh_from_db()
        return quadro.documento["tarefas"][0]

    def plano(self, quadro, cliente=None):
        return (cliente or self.client).get(reverse("api_planejamento", args=[quadro.id])).json()

    def importar(self, quadro, texto, **dados):
        arquivo = SimpleUploadedFile("os.csv", texto.encode())
        return self.client.post(reverse("api_importar", args=[quadro.id]), {"arquivo": arquivo, **dados})

    # ------------------------------------------------------------ modelo e conclusão
    def test_cria_quadro_com_o_modelo_de_os(self):
        self.client.post(reverse("criar_quadro", args=[self.equipe.id]), {"nome": "Carteira", "modelo": "os"})
        self.client.post(reverse("criar_quadro", args=[self.equipe.id]), {"nome": "Comum"})
        carteira, comum = (Quadro.objects.get(documento__titulo=n).documento for n in ("Carteira", "Comum"))
        self.assertIn("farol", [c["id"] for c in carteira["layout"]["colunas"]])
        self.assertNotIn("layout", comum)
        # o modelo passa pela mesma validação de qualquer quadro, sem perder nada
        self.assertEqual(validar_documento(carteira, set()), carteira)

    def test_painel_da_equipe_separa_os_e_tarefas_e_respeita_acesso(self):
        p = str(self.rui.id)
        ontem = (self.hoje - timedelta(days=1)).isoformat()
        self.carteira(t("a", pessoa=p, prazo=ontem, campos={"predominancia": "Civil"}),
                      t("b", pai="a"), t("c", status="cancelado"))
        Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Obras") | {
            "tarefas": [t("d", prazo=ontem, status="feito")]})
        url = reverse("painel_equipe", args=[self.equipe.pk])
        resposta = self.membro.get(url)
        self.assertContains(resposta, "Todos os projetos")
        quadros = {q["nome"]: q for q in resposta.context["painel"]["quadros"]}
        self.assertEqual(set(quadros), {"OS", "Obras"})
        self.assertTrue(quadros["OS"]["os"])
        self.assertFalse(quadros["Obras"]["os"])
        item, cancelado = quadros["OS"]["itens"]
        self.assertTrue(cancelado["cancelado"])
        self.assertFalse(cancelado["feito"])
        self.assertEqual((item["disciplina"], item["pessoa"], item["atraso"]), ("Civil", p, True))
        self.assertFalse(quadros["Obras"]["itens"][0]["atraso"])
        self.assertEqual(Client().get(url).status_code, 302)
        self.equipe.membros.filter(pessoa=self.rui).delete()
        self.assertEqual(self.membro.get(url).status_code, 404)

    def test_carteiras_incluem_linhas_sem_nti_uma_vez_por_responsavel_principal(self):
        a, b = str(self.dono.id), str(self.rui.id)
        self.carteira(t("a", pessoa=a, pessoas=[a, b], campos={"nti": "NTI 10", "predominancia": "Civil"}),
                      t("sub", pai="a", pessoa=b), t("b", pessoa=a, status="feito"),
                      t("c", pessoa=b, status="cancelado"), t("d"))
        Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Etapas") | {"tarefas": [t("e", pessoa=b)]})
        Membro.objects.filter(pessoa=self.dono).update(disciplina="mecanica")
        url = reverse("carteira", args=[self.equipe.id])
        dados = self.membro.get(url).context["carteiras"]
        self.assertFalse(dados["edita"])
        linhas = {i["id"]: i for i in dados["itens"]}
        self.assertEqual(len(dados["itens"]), 4)
        self.assertEqual({k: i["pessoa"] for k, i in linhas.items()}, {"a": a, "b": a, "c": b, "d": ""})
        self.assertEqual([linhas[k]["situacao"] for k in "abc"], ["aberto", "feito", "cancelado"])
        self.assertEqual(linhas["a"]["disciplina"], "Civil")
        self.assertEqual(linhas["b"]["disciplina"], "")
        self.assertIsNone(self.client.get(url, {"visao": "quadros"}).context["carteiras"])

    def test_carteira_por_coordenador_reune_quadros_e_grafias(self):
        ontem, amanha = ((self.hoje + timedelta(days=d)).isoformat() for d in (-1, 1))
        self.carteira(t("a", prazo=ontem, campos={"coordenador": "José"}), t("b", prazo=amanha), t("sub", pai="a"),
                      t("f", prazo=ontem, status="feito", campos={"coordenador": "José"}))
        outro = self.carteira(t("c", campos={"x": "jose "}), t("d", campos={"x": str(self.rui.id)}))
        colunas = [c for c in outro.documento["layout"]["colunas"] if c["id"] != "coordenador"]
        for tipo, esperado in (("texto", {"c": "José", "d": str(self.rui.id)}), ("pessoa", {"c": "", "d": "Rui"})):
            outro.documento["layout"]["colunas"] = colunas + [{"id": "x", "tipo": tipo, "nome": "Coordenação"}]
            outro.save()
            resposta = self.membro.get(reverse("carteira", args=[self.equipe.id]), {"visao": "coordenador"})
            self.assertContains(resposta, 'data-carteiras="coordenador"')
            itens = {i["id"]: i for i in resposta.context["carteiras"]["itens"]}
            self.assertEqual({k: i["coordenador"] for k, i in itens.items()}, {"a": "José", "b": "", "f": "José"} | esperado)
        self.assertEqual([itens[k]["atrasado"] for k in "abf"], [True, False, False])
        self.assertTrue(resposta.context["carteiras"]["tem_coordenador"])

    def test_disciplina_em_lote_no_quadro_antigo_preserva_dados_e_detecta_conflito(self):
        quadro = self.carteira(t("a", campos={"engenharia": "Básica"}), t("b"), t("sub", pai="b"))
        colunas = quadro.documento["layout"]["colunas"]
        colunas.remove(next(c for c in colunas if c["id"] == "predominancia"))
        quadro.save()
        api = reverse("definir_disciplina", args=[self.equipe.id, quadro.id])

        def editar(antes, valor, cliente=self.client):
            return cliente.post(api, {"antes": antes, "valor": valor}, content_type="application/json")

        self.assertEqual(editar({"a": ""}, "Civil", self.membro).status_code, 404)
        self.assertEqual(editar({"a": ""}, "Inexistente").status_code, 400)
        self.assertEqual(editar({"a": "", "b": ""}, "Elétrica").status_code, 200)
        self.assertEqual(editar({"a": "Elétrica", "b": ""}, "Civil").status_code, 409)
        self.assertEqual(editar({"sub": ""}, "Civil").status_code, 409)
        quadro.refresh_from_db()
        a, b, sub = quadro.documento["tarefas"]
        self.assertEqual(a["campos"], {"engenharia": "Básica", "predominancia": "Elétrica"})
        self.assertEqual(b["campos"], {"predominancia": "Elétrica"})
        self.assertNotIn("campos", sub)
        self.assertEqual(quadro.revisao, 2)
        self.assertEqual(self.equipe.eventos.filter(objeto="tarefa").count(), 2)
        self.assertEqual(editar({"a": "Elétrica"}, "").status_code, 200)
        quadro.refresh_from_db()
        self.assertEqual(quadro.documento["tarefas"][0]["campos"], {"engenharia": "Básica"})
        self.assertEqual(sum(c["id"] == "predominancia" for c in quadro.documento["layout"]["colunas"]), 1)

    def test_concluir_registra_a_data_e_reabrir_retira(self):
        quadro = self.carteira(t(status="andamento"), t("b", status="feito"))
        self.assertEqual(self.mudar(quadro, status="feito")["conclusao"], self.hoje.isoformat())
        self.assertNotIn("conclusao", quadro.documento["tarefas"][1])  # já estava concluída: data desconhecida
        self.assertEqual(self.mudar(quadro, conclusao="2026-01-05")["conclusao"], "2026-01-05")
        self.assertNotIn("conclusao", self.mudar(quadro, status="andamento"))

    # ------------------------------------------------------------ reprogramações
    def test_mudanca_de_data_pede_motivo(self):
        quadro = self.carteira(t(status="andamento"))
        self.mudar(quadro, inicio="2026-12-01", fim="2026-12-20")
        self.assertEqual(self.plano(quadro)["reprogramacoes"]["tarefas"], {})  # a primeira data não conta
        self.mudar(quadro, fim="2026-12-28")
        self.mudar(quadro, fim="2026-12-30")  # ajuste seguido: a mesma mudança
        self.assertEqual(self.plano(quadro)["reprogramacoes"]["tarefas"], {"a": {"n": 1, "pendentes": 1, "dias": 10}})
        url = reverse("api_reprogramacoes", args=[quadro.id, "a"])

        def enviar(cliente, **dados):
            return cliente.post(url, json.dumps(dados), content_type="application/json")
        self.assertEqual(enviar(self.client, motivo="chuva").status_code, 400)
        resposta = enviar(self.membro, motivo="cliente", observacao="Escopo revisto")
        self.assertEqual(resposta.status_code, 200)
        item = resposta.json()["itens"][0]
        self.assertEqual((item["de"], item["para"], item["motivo_nome"]), ("2026-12-20", "2026-12-30", "Cliente"))
        self.assertEqual(resposta.json()["reprogramacoes"]["motivos"], [{"codigo": "cliente", "nome": "Cliente", "n": 1, "dias": 10}])
        self.assertEqual(enviar(self.membro, motivo="verba").status_code, 409)  # nada pendente
        self.assertEqual(enviar(self.membro, id=item["id"], motivo="verba").status_code, 403)  # já informado por outra pessoa
        self.assertEqual(enviar(self.client, id=item["id"], motivo="verba").status_code, 200)
        self.assertIn("Motivo da reprogramação", [m["nome"] for e in historico(self.client, self.equipe) for m in e["mudancas"]])
        self.mudar(quadro, fim="2027-01-10")  # depois do motivo, é outra mudança
        self.assertEqual(self.plano(quadro)["reprogramacoes"]["tarefas"]["a"], {"n": 2, "pendentes": 1, "dias": 21})

    def test_desfazer_e_retirar_a_data(self):
        quadro = self.carteira(t(status="andamento", inicio="2026-12-01", fim="2026-12-20"))
        self.mudar(quadro, fim="2026-12-28")
        self.mudar(quadro, fim="2026-12-20")
        self.assertFalse(quadro.reprogramacoes.exists())
        self.mudar(quadro, inicio="", fim="")
        self.mudar(quadro, inicio="2026-12-01", fim="2027-01-20")  # retirar e recolocar não esconde a mudança
        registro = quadro.reprogramacoes.get()
        self.assertEqual((registro.de, registro.para), (date(2026, 12, 20), date(2027, 1, 20)))
        self.mudar(quadro, status="feito")
        self.mudar(quadro, fim="2027-01-25")  # encerrada
        self.assertEqual(quadro.reprogramacoes.count(), 1)

    def test_quadro_sem_a_coluna_nao_registra(self):
        quadro = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Q") | {
            "tarefas": [t(inicio="2026-12-01", fim="2026-12-20")]})
        self.mudar(quadro, fim="2026-12-28")
        self.assertFalse(quadro.reprogramacoes.exists())
        self.assertIsNone(self.plano(quadro)["reprogramacoes"])

    # ------------------------------------------------------------ avanço do cronograma
    def ligar(self, alvo, cliente=None, /, **dados):
        return (cliente or self.client).post(reverse("api_vinculo_avanco", args=[alvo.id, "a"]), json.dumps(dados),
                                             content_type="application/json")

    def test_avanco_vem_da_linha_do_cronograma(self):
        carteira = self.carteira(t(status="andamento", avanco=5))
        cronograma = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Cronograma") | {"tarefas": [
            t("p"), t("x", pai="p", status="feito", peso=1), t("y", pai="p", status="andamento", avanco=20, peso=3)]})
        self.assertEqual(self.ligar(carteira, self.membro, quadro=str(cronograma.id), tarefa="p").status_code, 403)
        opcoes = self.client.get(reverse("api_vinculo_avanco", args=[carteira.id, "a"]), {"quadro": str(cronograma.id)}).json()
        self.assertEqual(opcoes["quadros"], [[str(cronograma.id), "Cronograma"]])
        self.assertEqual(opcoes["tarefas"][0], ["p", "P", 40])
        resposta = self.ligar(carteira, quadro=str(cronograma.id), tarefa="p")
        self.assertEqual(resposta.json()["ligados"]["a"]["avanco"], 40)
        self.assertEqual(resposta.json()["ligados"]["a"]["tarefa"], "p")  # é o que o Desfazer usa para religar
        carteira.refresh_from_db()
        self.assertEqual(carteira.documento["tarefas"][0]["avanco"], 40)
        self.assertEqual(self.mudar(carteira, avanco=90)["avanco"], 40)  # o cronograma manda

        # mudar o cronograma atualiza a carteira na mesma gravação
        tarefas = cronograma.documento["tarefas"]
        documento = cronograma.documento | {"tarefas": [*tarefas[:2], tarefas[2] | {"avanco": 60}]}
        gravar(self.client, cronograma, documento, 1)
        carteira.refresh_from_db()
        self.assertEqual(carteira.documento["tarefas"][0]["avanco"], 70)
        # sem % no cronograma, a OS também fica sem valor
        gravar(self.client, cronograma, cronograma.documento | {"tarefas": [*tarefas[:2], tarefas[2] | {"avanco": None}]}, 2)
        carteira.refresh_from_db()
        self.assertNotIn("avanco", carteira.documento["tarefas"][0])

        outra = self.carteira(t(status="andamento"))
        self.assertEqual(self.ligar(outra, quadro=str(carteira.id), tarefa="a").status_code, 400)  # sem cadeia
        self.assertEqual(self.client.get(reverse("api_vinculo_avanco", args=[cronograma.id, "p"])).status_code, 400)
        self.ligar(carteira, remover=True)
        self.assertEqual(self.mudar(carteira, avanco=90)["avanco"], 90)

    def test_outra_equipe_nao_aparece_nem_liga(self):
        alheia = Equipe.objects.create(dono=self.rui, nome="Outra")
        Membro.objects.create(equipe=alheia, pessoa=self.rui)
        secreto = Quadro.objects.create(equipe=alheia, documento=quadro_vazio("Secreto") | {"tarefas": [t("s")]})
        carteira = self.carteira(t())
        url = reverse("api_vinculo_avanco", args=[carteira.id, "a"])
        self.assertEqual(self.client.get(url, {"quadro": str(secreto.id)}).json(), {"quadros": [], "tarefas": []})
        self.assertEqual(self.ligar(carteira, quadro=str(secreto.id), tarefa="s").status_code, 400)
        self.assertEqual(self.client.get(reverse("api_reprogramacoes", args=[secreto.id, "s"])).status_code, 404)

    # ------------------------------------------------------------ importação
    def test_importa_a_carteira_e_atualiza_sem_duplicar(self):
        quadro = self.carteira()
        previa = self.importar(quadro, f"{CABECALHO}\n{OS}").json()
        self.assertEqual(previa["totais"], {"nova": 4, "atualizar": 0, "igual": 0, "erro": 1})
        self.assertEqual(previa["fora"], ["Farol", "Valor previsto OS"])
        self.assertEqual(previa["pessoas_fora"], ["Caio", "Lia"])
        self.assertIn("anterior ao início", previa["linhas"][4]["erros"][0])
        self.assertFalse(Pessoa.objects.filter(first_name="Caio").exists())  # a prévia não cadastra ninguém

        resposta = self.importar(quadro, f"{CABECALHO}\n{OS}", confirmar="1", revisao="1", criar_pessoas="1")
        self.assertEqual(resposta.status_code, 201, resposta.content)
        quadro.refresh_from_db()
        ponte, galpao, cais, rampa = quadro.documento["tarefas"]
        caio = Pessoa.objects.get(first_name="Caio")
        self.assertFalse(caio.is_active)
        self.assertEqual((ponte["pessoa"], ponte["status"], ponte["conclusao"], ponte["prazo"], ponte["fim"], ponte["avanco"]),
                         (str(caio.id), "feito", "2026-11-18", "2026-10-30", "2026-11-20", 100))
        self.assertEqual((ponte["ref_externa"], ponte["campos"]["mm"], ponte["campos"]["prazo_os"], ponte["campos"]["engenharia"]),
                         ("id:NTI 10", "MM 7", "30", "Detalhada"))
        # MM 10 e NTI 10 são projetos diferentes
        self.assertEqual((galpao["ref_externa"], galpao["status"], galpao["campos"]["fonte"], galpao["campos"]["prioridade_os"]),
                         ("id:NTI 11", "andamento", "OPEX", "Média"))
        self.assertEqual((cais["status"], cais["ref_externa"]), ("nao", "nome:ordens de servico/estudo do cais"))
        self.assertEqual((rampa["fim"], "prioridade_os" in rampa["campos"]), ("2026-12-30", False))
        opcoes = {c["id"]: c.get("opcoes") for c in quadro.documento["layout"]["colunas"]}
        self.assertEqual(opcoes["projetista"], ["Projetista A", "Projetista B"])
        self.assertNotIn("1.000", json.dumps(quadro.documento))  # valores ficam de fora
        self.assertFalse(quadro.reprogramacoes.exists())

        self.assertEqual(self.importar(quadro, f"{CABECALHO}\n{OS}").json()["totais"], {"nova": 0, "atualizar": 0, "igual": 4, "erro": 1})
        # a data muda na planilha e o cais ganha uma NTI: mesmas tarefas, com a mudança registrada
        nova = OS.replace("10/12/2026;20/12/2026", "10/12/2026;28/12/2026").replace("Porto;;;Davi", "Porto;MM 1;NTI 20;Davi")
        resposta = self.importar(quadro, f"{CABECALHO}\n{nova}", confirmar="1", revisao="2")
        self.assertEqual(resposta.json()["totais"], {"nova": 0, "atualizar": 2, "igual": 2, "erro": 1})
        quadro.refresh_from_db()
        self.assertEqual(quadro.documento["tarefas"][2]["ref_externa"], "id:NTI 20")
        self.assertEqual(quadro.documento["tarefas"][2]["id"], cais["id"])
        self.assertEqual([(r.tarefa_id, r.motivo) for r in quadro.reprogramacoes.all()], [(galpao["id"], "")])

    def test_importacao_nao_inventa_data_de_conclusao(self):
        quadro = self.carteira()
        self.importar(quadro, "NTI;Projeto;STATUS;Data conclusão\nNTI 1;A;Concluído;\nNTI 2;B;Em andamento;01/12/2026\n", confirmar="1", revisao="1")
        quadro.refresh_from_db()
        a, b = quadro.documento["tarefas"]
        self.assertEqual((a["status"], "conclusao" in a, "conclusao" in b), ("feito", False, False))

    def test_avanco_da_planilha_nao_troca_o_do_cronograma(self):
        carteira = self.carteira(t(status="andamento", ref_externa="id:NTI 1"))
        cronograma = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("C") | {"tarefas": [t("p", status="andamento", avanco=30)]})
        carteira.vinculos_avanco.create(tarefa_id="a", origem=cronograma, origem_tarefa_id="p")
        previa = self.importar(carteira, "NTI;Projeto;%Real\nNTI 1;A;80%\n").json()
        self.assertIn("cronograma ligado", previa["linhas"][0]["avisos"][0])
        salvar_documento(carteira, carteira.documento, self.dono, {})
        self.assertEqual(carteira.documento["tarefas"][0]["avanco"], 30)

    def test_prazos_relativos_no_plano(self):
        quadro = self.carteira(t(status="andamento", inicio="2026-01-01", fim=(self.hoje - timedelta(days=3)).isoformat()))
        self.assertEqual(self.plano(quadro, self.membro)["farol"], {"a": ["vencida", 3]})
