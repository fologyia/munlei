from copy import deepcopy
from datetime import date, timedelta
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

from django.core.exceptions import ValidationError
from django.test import Client, SimpleTestCase, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from .auditoria import Acao, Objeto
from .dependencias import ajustar_dependencias, violada
from .documentos import quadro_vazio, validar_documento
from .metricas import inicio_do_dia
from .models import Equipe, Membro, Pessoa, Quadro
from .tests import HASHERS, SENHA, gravar, tarefa


def payload_passos(passos, iniciais=None):
    return {
        "passos-TOTAL_FORMS": len(passos),
        "passos-INITIAL_FORMS": len(passos) if iniciais is None else iniciais,
        **{f"passos-{i}-{campo}": valor for i, passo in enumerate(passos) for campo, valor in passo.items()},
    }


@override_settings(PASSWORD_HASHERS=HASHERS)
class PlanejamentoTestes(TestCase):
    def setUp(self):
        self.dono = Pessoa.objects.create_user("dono@example.com", SENHA, first_name="Dono")
        self.projetista = Pessoa.objects.create_user("projetista@example.com", SENHA, first_name="Projetista")
        pessoa_planejadora = Pessoa.objects.create_user("planejadora@example.com", SENHA, first_name="Planejadora")
        self.client.force_login(self.dono)
        self.membro = Client()
        self.membro.force_login(self.projetista)
        self.planejador = Client()
        self.planejador.force_login(pessoa_planejadora)
        self.equipe = Equipe.objects.create(nome="Engenharia", dono=self.dono)
        Membro.objects.bulk_create([Membro(equipe=self.equipe, pessoa=pessoa) for pessoa in (self.dono, self.projetista)])
        Membro.objects.create(equipe=self.equipe, pessoa=pessoa_planejadora, papel=Membro.Papel.PLANEJADOR)

    def rota(self, nome, *args):
        return reverse(nome, args=[self.equipe.id, *args])

    def criar_projeto(self):
        rota = self.rota("criar_projeto", "estrutura-metalica")
        operacao = str(uuid4())
        passos = [
            {"fase": "Cálculo", "nome": "Dimensionar", "cargo": "engenheiro_civil", "dias": 1, "ORDER": 2},
            {"fase": "Campo", "nome": "Medir", "cargo": "projetista_civil", "dias": 2, "ORDER": 1,
             "pessoa": str(self.projetista.id)},
        ]
        pedido = {"nome": "Estrutura do galpão", "inicio": "2026-11-27", "operacao": operacao} | payload_passos(passos)
        self.assertEqual(self.planejador.post(rota, pedido).status_code, 302)
        self.assertEqual(self.planejador.post(rota, pedido).status_code, 302)
        self.assertEqual(self.equipe.quadros.count(), 1)
        return self.equipe.quadros.get(id=operacao)

    def test_cria_projeto_em_ordem_e_preserva_molde_ao_atualizar_quadro(self):
        self.assertContains(self.membro.get(self.rota("moldes")), "Estrutura metálica")
        quadro = self.criar_projeto()
        primeira, segunda = quadro.documento["tarefas"]
        self.assertEqual([primeira["nome"], segunda["nome"]], ["Medir", "Dimensionar"])
        self.assertEqual((primeira["inicio"], primeira["fim"]), ("2026-11-27", "2026-11-30"))
        self.assertEqual(segunda["inicio"], "2026-12-01")
        self.assertEqual(primeira["pessoa"], str(self.projetista.id))
        primeira["status"] = "andamento"
        salvo = gravar(self.membro, quadro, quadro.documento).json()["documento"]
        self.assertEqual(salvo["molde"], "Estrutura metálica")
        self.assertEqual(salvo["tarefas"][0]["cargo"], "projetista_civil")
        self.assertEqual(salvo["tarefas"][0]["dias"], 2)
        self.assertEqual(self.equipe.eventos.filter(quadro_id=quadro.id, objeto=Objeto.QUADRO, acao=Acao.CRIACAO).count(), 1)

    def test_planejador_usa_molde_e_administrador_pode_editar(self):
        rota = self.rota("novo_molde")
        pedido = {"nome": "Revisão de entregáveis", "operacao": str(uuid4()), "revisao": 0} | payload_passos([
            {"fase": "Revisão", "nome": "Conferir entregáveis", "cargo": "engenheiro_mecanico", "dias": 3, "ORDER": 1}
        ])
        self.assertEqual(self.planejador.post(rota, pedido).status_code, 404)
        self.assertEqual(self.client.post(rota, pedido).status_code, 302)
        molde = self.equipe.moldes.get()
        self.assertContains(self.planejador.get(self.rota("criar_projeto", molde.id)), "Conferir entregáveis")
        self.assertContains(self.client.get(self.rota("auditoria")), "Revisão de entregáveis")
        self.assertEqual(self.planejador.get(self.rota("editar_molde", molde.id)).status_code, 404)

    def test_replanejamento_preserva_datas_concluidas_e_protege_versao(self):
        quadro = self.criar_projeto()
        quadro.documento["tarefas"][0]["status"] = "feito"
        self.assertEqual(gravar(self.client, quadro, quadro.documento).status_code, 200)
        quadro.refresh_from_db()
        primeira, segunda = quadro.documento["tarefas"]
        rota = reverse("replanejar", args=[quadro.id])
        self.assertContains(self.planejador.get(rota), "Dimensionar")
        pedido = {"inicio": "2026-11-26", "revisao": quadro.revisao} | payload_passos([
            {"tarefa_id": segunda["id"], "dias": 2, "cargo": "engenheiro_civil"}
        ])
        self.assertEqual(self.planejador.post(rota, pedido).status_code, 302)
        self.assertEqual(self.planejador.post(rota, pedido).status_code, 409)
        quadro.refresh_from_db()
        self.assertEqual(quadro.documento["tarefas"][0], primeira)
        self.assertEqual(quadro.documento["tarefas"][1]["prazo"], "2026-12-02")
        alteracao = self.equipe.eventos.get(acao=Acao.ALTERACAO, alvo_id=segunda["id"])
        self.assertEqual(alteracao.mudancas["dias"], {"antes": 1, "depois": 2})

    def test_calendario_e_atividade_por_responsavel_sem_dados_administrativos(self):
        quadro = self.criar_projeto()
        documento = quadro.documento
        documento["tarefas"][0]["status"] = "feito"
        instante = inicio_do_dia(date(2026, 11, 27)) + timedelta(hours=15)
        with patch("orbita.auditoria.timezone.now", return_value=instante):
            self.assertEqual(gravar(self.client, quadro, documento).status_code, 200)

        calendario = self.rota("calendario")
        resposta = self.membro.get(calendario, {"mes": "2026-11", "dia": "2026-11-27", "pessoa": self.projetista.id})
        self.assertContains(resposta, "Medir")
        self.assertEqual(len(resposta.context["atividades"]["conclusoes"]), 1)
        self.assertEqual(resposta.context["atividades"]["conclusoes"][0]["responsavel"], "Projetista")
        self.assertEqual(self.membro.get(calendario, {"mes": "2026-11", "dia": "2026-11-28"}).context["atividades"]["cronograma"], [])
        self.assertEqual(self.membro.get(calendario, {"mes": "2026-12", "dia": "2026-12-01"}).context["atividades"]["cronograma"][0]["nome"], "Dimensionar")

        self.client.post(self.rota("criar_convite"), {"email": "convite-privado@example.com"})
        atividade = self.membro.get(self.rota("atividade"), {"pessoa": self.projetista.id})
        self.assertContains(atividade, "Medir")
        self.assertNotContains(atividade, "convite-privado@example.com")
        self.assertNotContains(atividade, self.dono.email)
        self.assertEqual(self.membro.get(self.rota("auditoria")).status_code, 404)

        fora = Equipe.objects.create(nome="Outra", dono=self.projetista)
        self.assertEqual(self.client.get(reverse("atividade", args=[fora.id])).status_code, 404)
        self.assertEqual(self.client.get(reverse("calendario", args=[fora.id])).status_code, 404)

    def test_gantt_recorta_periodo_e_mostra_tarefa_com_apenas_prazo(self):
        quadro = self.criar_projeto()
        documento = quadro.documento
        documento["tarefas"][0].update(inicio="2026-10-29", fim="2026-12-03", prazo="2026-11-18", status="andamento")
        documento["tarefas"][1].update(inicio="", fim="", prazo="2026-11-20")
        self.assertEqual(gravar(self.client, quadro, documento).status_code, 200)

        parametros = {"mes": "2026-11", "visao": "gantt", "quadro": quadro.id}
        resposta = self.membro.get(self.rota("calendario"), parametros)
        tarefas = {tarefa["nome"]: tarefa for grupo in resposta.context["gantt_grupos"] for tarefa in grupo["tarefas"]}
        medir, dimensionar = tarefas["Medir"], tarefas["Dimensionar"]
        self.assertEqual((medir["coluna_inicial"], medir["coluna_final"], medir["coluna_prazo"]), (1, 31, 18))
        self.assertTrue(medir["continua_antes"] and medir["continua_depois"])
        self.assertIsNone(dimensionar["coluna_inicial"])
        self.assertEqual(dimensionar["coluna_prazo"], 20)
        self.assertContains(resposta, "Gráfico de Gantt de Novembro de 2026")

        filtrada = self.membro.get(
            self.rota("calendario"), parametros | {"status": "andamento", "pessoa": self.projetista.id},
        )
        self.assertEqual(len(filtrada.context["gantt_grupos"]), 1)
        self.assertEqual([t["nome"] for t in filtrada.context["gantt_grupos"][0]["tarefas"]], ["Medir"])
        filtros_calendario = parse_qs(urlsplit(filtrada.context["link_calendario"]).query)
        self.assertEqual(filtros_calendario["pessoa"], [str(self.projetista.id)])
        self.assertEqual(filtros_calendario["quadro"], [str(quadro.id)])
        self.assertEqual(filtros_calendario["status"], ["andamento"])
        self.assertEqual(parse_qs(urlsplit(filtrada.context["proximo"]).query)["visao"], ["gantt"])

    def test_calendario_aplica_status_ao_cronograma_e_as_conclusoes(self):
        quadro = self.criar_projeto()
        quadro.documento["tarefas"][0]["status"] = "feito"
        instante = inicio_do_dia(date(2026, 11, 27)) + timedelta(hours=15)
        with patch("orbita.auditoria.timezone.now", return_value=instante):
            self.assertEqual(gravar(self.client, quadro, quadro.documento).status_code, 200)

        filtros = {"mes": "2026-11", "dia": "2026-11-27", "status": "andamento"}
        resposta = self.membro.get(self.rota("calendario"), filtros)
        self.assertEqual(resposta.context["atividades"], {"cronograma": [], "conclusoes": []})
        resposta = self.membro.get(self.rota("calendario"), filtros | {"status": "feito"})
        self.assertEqual(len(resposta.context["atividades"]["cronograma"]), 1)
        self.assertEqual(len(resposta.context["atividades"]["conclusoes"]), 1)

    def quadro_com_vinculos(self):
        base = tarefa(str(self.projetista.id)) | {"status": "nao"}
        documento = quadro_vazio("Estrutura metálica") | {"tarefas": [
            base | {"id": "campo", "nome": "Levantamento", "inicio": "2026-11-27", "fim": "2026-11-27", "prazo": "2026-11-27", "dias": 1},
            base | {"id": "calculo", "nome": "Cálculo", "inicio": "2026-11-26", "fim": "2026-11-26", "prazo": "2026-11-26", "dias": 1},
            base | {"id": "desenho", "nome": "Desenho", "inicio": "2026-11-27", "fim": "2026-11-30", "prazo": "2026-12-04",
                    "dias": 2, "predecessoras": ["calculo"]},
            base | {"id": "revisao", "nome": "Revisão concluída", "inicio": "2026-11-30", "fim": "2026-11-30", "prazo": "2026-11-30",
                    "status": "feito", "predecessoras": ["desenho"]},
            base | {"id": "lista", "nome": "Lista de materiais", "inicio": "2026-11-26", "fim": "2026-11-27", "prazo": "2026-11-27"},
        ]}
        return Quadro.objects.create(equipe=self.equipe, documento=documento)

    def test_previa_do_gantt_reagenda_sucessoras_e_preserva_concluidas(self):
        quadro = self.quadro_com_vinculos()
        url = reverse("vinculos_gantt", args=[quadro.id], query={"tarefa": "calculo", "mes": "2026-11", "status": "nao"})
        self.assertEqual(self.membro.get(url).status_code, 404)
        pedido = {"revisao": 1, "predecessoras": ["campo"]}
        self.assertEqual(self.membro.post(url, pedido | {"acao": "prever"}).status_code, 404)
        resposta = self.planejador.post(url, pedido | {"acao": "prever"})
        self.assertContains(resposta, "Impacto no cronograma do quadro")
        previa = resposta.context["previa"]
        datas = {linha["nome"]: linha["depois"] for linha in previa["datas"]}
        self.assertEqual(set(datas), {"Cálculo", "Desenho"})
        self.assertEqual(datas["Cálculo"]["inicio"], date(2026, 11, 30))
        self.assertEqual(datas["Desenho"]["fim"], date(2026, 12, 2))
        self.assertEqual(datas["Desenho"]["prazo"], date(2026, 12, 4))
        self.assertIn("Revisão concluída", {nome for nome, _ in previa["pendencias"]})
        self.assertEqual(self.planejador.post(url, pedido | {"acao": "ajustar"}).status_code, 409)
        quadro.refresh_from_db()
        self.assertEqual(quadro.revisao, 1)
        antes = quadro.documento
        resposta = self.planejador.post(url, pedido | {"acao": "ajustar", "assinatura": previa["assinatura"]})
        self.assertEqual(resposta.status_code, 302)
        self.assertEqual(parse_qs(urlsplit(resposta.url).query)["status"], ["nao"])
        quadro.refresh_from_db()
        self.assertEqual(quadro.documento["tarefas"][1]["predecessoras"], ["campo"])
        self.assertEqual(quadro.documento["tarefas"][2]["inicio"], "2026-12-01")
        self.assertEqual(quadro.documento["tarefas"][3:], antes["tarefas"][3:])
        evento = self.equipe.eventos.get(acao=Acao.ALTERACAO, objeto=Objeto.TAREFA, alvo_id="calculo")
        self.assertEqual(evento.mudancas["predecessoras"]["depois"], [{"id": "campo", "nome": "Levantamento"}])

        rota = self.rota("calendario")
        gantt = self.membro.get(rota, {"mes": "2026-11", "visao": "gantt", "quadro": quadro.id})
        self.assertContains(gantt, f'data-gantt-origem="{quadro.id}:campo"')
        self.assertNotContains(gantt, "Editar dependências")

    def test_rejeita_ciclos_e_predecessoras_de_fora_do_quadro(self):
        quadro = self.quadro_com_vinculos()
        url = reverse("vinculos_gantt", args=[quadro.id], query={"tarefa": "calculo"})
        resposta = self.planejador.post(url, {"acao": "prever", "revisao": 1, "predecessoras": ["desenho"]})
        self.assertContains(resposta, "Esse vínculo cria um ciclo")
        resposta = self.planejador.post(url, {"acao": "prever", "revisao": 1, "predecessoras": ["fora"]})
        self.assertTrue(resposta.context["form"].errors["predecessoras"])
        quadro.refresh_from_db()
        self.assertEqual(quadro.revisao, 1)

    def test_edicao_normal_preserva_vinculos_e_exclusao_remove_referencias(self):
        quadro = self.quadro_com_vinculos()
        documento = deepcopy(quadro.documento)
        documento["tarefas"][2].pop("predecessoras")
        documento["tarefas"][2]["status"] = "andamento"
        salvo = gravar(self.membro, quadro, documento).json()["documento"]
        self.assertEqual(salvo["tarefas"][2]["predecessoras"], ["calculo"])
        documento["tarefas"] = [item for item in documento["tarefas"] if item["id"] != "calculo"]
        salvo = gravar(self.planejador, quadro, documento, revisao=2).json()["documento"]
        desenho = next(item for item in salvo["tarefas"] if item["id"] == "desenho")
        self.assertNotIn("predecessoras", desenho)
        evento = self.equipe.eventos.filter(objeto=Objeto.TAREFA, alvo_id="desenho").order_by("id").last()
        self.assertEqual(evento.mudancas["predecessoras"]["antes"], [{"id": "calculo", "nome": "Cálculo"}])

    def test_replanejamento_com_vinculos_exige_confirmar_a_previa(self):
        quadro = self.quadro_com_vinculos()
        rota = reverse("replanejar", args=[quadro.id])
        linhas = [{"tarefa_id": item["id"], "dias": 2} for item in quadro.documento["tarefas"] if item["status"] != "feito"]
        pedido = {"inicio": "2026-11-23", "revisao": 1} | payload_passos(linhas)
        resposta = self.planejador.post(rota, pedido)
        self.assertContains(resposta, "Aplicar cronograma")
        previa = resposta.context["previa"]
        quadro.refresh_from_db()
        self.assertEqual(quadro.revisao, 1)
        resposta = self.planejador.post(rota, pedido | {"acao": "aplicar", "assinatura": previa["assinatura"]})
        self.assertEqual(resposta.status_code, 302)
        quadro.refresh_from_db()
        tarefas = {item["id"]: item for item in quadro.documento["tarefas"]}
        self.assertLess(tarefas["calculo"]["fim"], tarefas["desenho"]["inicio"])
        self.assertEqual(tarefas["revisao"]["inicio"], "2026-11-30")


class VinculosTipadosTestes(SimpleTestCase):
    """Calendário seg-sex; 2026-12-07 é segunda-feira."""

    def par(self, tipo, defasagem, inicio_a="2026-12-07", fim_a="2026-12-09", inicio_b="2026-12-07", fim_b="2026-12-08"):
        a = {"id": "a", "nome": "A", "inicio": inicio_a, "fim": fim_a, "prazo": fim_a, "status": "nao"}
        b = {"id": "b", "nome": "B", "inicio": inicio_b, "fim": fim_b, "prazo": fim_b, "status": "nao",
             "predecessoras": ["a"]}
        if (tipo, defasagem) != ("TI", 0):
            b["tipos_vinculo"] = {"a": {"tipo": tipo, "defasagem": defasagem}}
        return [a, b]

    def ajustar(self, *args, **kwargs):
        tarefas = self.par(*args, **kwargs)
        pendencias = ajustar_dependencias(tarefas)
        return tarefas[1]["inicio"], tarefas[1]["fim"], pendencias

    def test_ti_padrao_comeca_no_dia_util_seguinte(self):
        self.assertEqual(self.ajustar("TI", 0)[:2], ("2026-12-10", "2026-12-11"))

    def test_ti_com_defasagem_positiva_e_negativa(self):
        self.assertEqual(self.ajustar("TI", 2)[:2], ("2026-12-14", "2026-12-15"))
        self.assertEqual(self.ajustar("TI", -1)[:2], ("2026-12-09", "2026-12-10"))

    def test_ii_inicio_junto_com_defasagem(self):
        self.assertEqual(self.ajustar("II", 0)[:2], ("2026-12-07", "2026-12-08"))  # já respeita
        self.assertEqual(self.ajustar("II", 3)[:2], ("2026-12-10", "2026-12-11"))

    def test_tt_termino_nao_antes_do_termino_da_predecessora(self):
        # A termina quarta; B de 2 dias deve terminar quarta ou depois: começa terça
        self.assertEqual(self.ajustar("TT", 0, inicio_b="2026-12-07", fim_b="2026-12-08")[:2], ("2026-12-08", "2026-12-09"))
        # com 2 dias de defasagem termina sexta e começa quinta
        self.assertEqual(self.ajustar("TT", 2)[:2], ("2026-12-10", "2026-12-11"))

    def test_it_termino_depois_do_inicio_da_predecessora(self):
        self.assertEqual(self.ajustar("IT", 0)[:2], ("2026-12-07", "2026-12-08"))  # fim já ≥ início de A
        # A começa segunda 14; B (2 dias) deve terminar em 14 ou depois: começa sexta 11
        self.assertEqual(
            self.ajustar("IT", 0, inicio_a="2026-12-14", fim_a="2026-12-15")[:2], ("2026-12-11", "2026-12-14"))

    def test_multiplas_predecessoras_usam_a_mais_restritiva(self):
        tarefas = self.par("TI", 0)
        tarefas.insert(1, {"id": "c", "nome": "C", "inicio": "2026-12-14", "fim": "2026-12-16", "prazo": "", "status": "nao"})
        tarefas[2]["predecessoras"] = ["a", "c"]
        ajustar_dependencias(tarefas)
        self.assertEqual(tarefas[2]["inicio"], "2026-12-17")

    def test_sem_cronograma_vira_pendencia(self):
        tarefas = self.par("II", 0, inicio_a="", fim_a="")
        self.assertTrue(ajustar_dependencias(tarefas))
        self.assertEqual(tarefas[1]["inicio"], "2026-12-07")

    def test_violada_para_cada_tipo(self):
        a, b = self.par("TI", 0)
        self.assertTrue(violada(a, b, "TI", 0))
        self.assertFalse(violada(a, b, "II", 0))
        self.assertFalse(violada(a, b, "TT", -1))
        self.assertTrue(violada(a, b, "TT", 0))
        self.assertFalse(violada(a, b, "IT", 0))

    def test_ciclo_e_rejeitado_com_tipos(self):
        a, b = self.par("II", 0)
        a["predecessoras"] = ["b"]
        with self.assertRaises(ValidationError):
            ajustar_dependencias([a, b])

    def test_validacao_do_documento(self):
        doc = quadro_vazio("Q") | {"tarefas": [
            {"id": "a", "grupo": "g1", "nome": "A", "pessoa": "", "status": "nao", "inicio": "", "fim": "", "prazo": ""},
            {"id": "b", "grupo": "g1", "nome": "B", "pessoa": "", "status": "nao", "inicio": "", "fim": "", "prazo": "",
             "predecessoras": ["a"], "tipos_vinculo": {"a": {"tipo": "II", "defasagem": -2}}}]}
        limpo = validar_documento(doc, set())
        self.assertEqual(limpo["tarefas"][1]["tipos_vinculo"], {"a": {"tipo": "II", "defasagem": -2}})
        for invalido in ({"a": {"tipo": "XX", "defasagem": 0}}, {"a": {"tipo": "II", "defasagem": 1.5}},
                         {"z": {"tipo": "II", "defasagem": 0}}, {"a": {"tipo": "II", "defasagem": 999}}):
            doc["tarefas"][1]["tipos_vinculo"] = invalido
            with self.assertRaises(ValidationError):
                validar_documento(doc, set())
        doc["tarefas"][1]["tipos_vinculo"] = {"a": {"tipo": "II", "defasagem": 1}}
        antigo = validar_documento(doc, set())
        doc["tarefas"][1].pop("tipos_vinculo")
        doc["tarefas"][1].pop("predecessoras")
        mantido = validar_documento(doc, set(), preservar_vinculos_de=antigo)  # cliente antigo não reenvia vínculos
        self.assertEqual(mantido["tarefas"][1]["tipos_vinculo"], {"a": {"tipo": "II", "defasagem": 1}})
