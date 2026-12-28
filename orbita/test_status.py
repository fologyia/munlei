from datetime import date, timedelta
from decimal import Decimal

from django.test import SimpleTestCase, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from . import avanco, cpm
from .capacidade import calcular_capacidade
from .carteira import linha_da_carteira, minhas_atividades
from .cronogramas import SEG_A_SEX
from .dependencias import ajustar_dependencias, violada
from .documentos import quadro_vazio, validar_documento
from .metricas import painel_da_equipe
from .models import Equipe, Membro, Pessoa, Quadro
from .quadros import salvar_documento
from .status import CATEGORIA, STATUS
from .test_horas import t
from .tests import HASHERS, SENHA


def doc(*tarefas):
    return quadro_vazio("Q") | {"tarefas": list(tarefas)}


class CanceladaForaDoEscopoTestes(SimpleTestCase):
    def test_todo_status_tem_categoria_e_e_aceito(self):
        self.assertEqual(set(STATUS), set(CATEGORIA))
        for codigo in STATUS:
            self.assertEqual(validar_documento(doc(t("a", status=codigo)), set())["tarefas"][0]["status"], codigo)

    def test_real_e_previsto_usam_o_mesmo_escopo(self):
        antes = [t("a", inicio="2026-12-01", fim="2026-12-02"), t("b", inicio="2026-12-01", fim="2026-12-02"),
                 t("c", inicio="2026-12-14", fim="2026-12-18")]
        base = avanco.instantaneo(antes)
        atuais = [antes[0] | {"status": "feito"}, antes[1], antes[2] | {"status": "cancelado"}]
        r = avanco.resumo(atuais, base, date(2026, 12, 4))
        self.assertEqual((r["real"].valor, r["previsto"].valor, r["desvio"]), (Decimal(50), Decimal(100), Decimal(-50)))
        self.assertEqual(r["escopo"], {"novas": [], "removidas": [], "canceladas": ["C"]})
        self.assertEqual(r["prazo"]["atual"], "2026-12-02")
        self.assertEqual([i["id"] for i in avanco.instantaneo(atuais)], ["a", "b"])

    def test_tudo_cancelado_e_nd_e_verificacao_sem_percentual_tambem(self):
        self.assertIsNone(avanco.resumo([t("a", status="cancelado", dias=1)], None, date(2026, 12, 1))["real"].valor)
        self.assertIsNone(avanco.avanco_da_tarefa(t("a", status="verificacao")))
        self.assertEqual(avanco.avanco_da_tarefa(t("a", status="aprovacao", avanco=95)), 95)

    def test_pacote_caminho_critico_e_vinculos_ignoram_a_cancelada(self):
        tarefas = [t("p"), t("a", pai="p", inicio="2026-12-01", fim="2026-12-02"),
                   t("x", pai="p", status="cancelado", inicio="2026-12-03", fim="2026-12-31"),
                   t("b", inicio="2026-12-03", fim="2026-12-04", predecessoras=["x"])]
        self.assertEqual(avanco.consolidar_datas(tarefas)[0]["fim"], "2026-12-02")
        r = cpm.calcular(tarefas)
        self.assertEqual((set(r.nos), r.fim_do_projeto), ({"a", "b"}, date(2026, 12, 4)))
        self.assertFalse(violada(tarefas[2], tarefas[3]))
        self.assertEqual(ajustar_dependencias(tarefas), [])
        self.assertEqual(tarefas[3]["inicio"], "2026-12-03")


@override_settings(PASSWORD_HASHERS=HASHERS)
class StatusNasTelasTestes(TestCase):
    def setUp(self):
        self.ana = Pessoa.objects.create_user("ana@example.com", SENHA, first_name="Ana")
        self.equipe = Equipe.objects.create(dono=self.ana, nome="Engenharia")
        Membro.objects.create(equipe=self.equipe, pessoa=self.ana)
        self.hoje = timezone.localdate()
        ontem = (self.hoje - timedelta(days=1)).isoformat()
        segunda = (self.hoje - timedelta(days=self.hoje.weekday())).isoformat()
        self.quadro = Quadro.objects.create(equipe=self.equipe, documento=doc(*(
            t(codigo, status=codigo, pessoa=str(self.ana.id), prazo=ontem, inicio=segunda, fim=segunda, dias=1) for codigo in STATUS)))
        self.client.force_login(self.ana)

    def test_encerradas_nao_atrasam_nem_ocupam(self):
        abertas = len(STATUS) - 2
        self.assertEqual(len(minhas_atividades([self.quadro], str(self.ana.id), "atrasadas", self.hoje)), abertas)
        linha = linha_da_carteira(self.quadro, None, self.hoje, SEG_A_SEX)
        self.assertEqual((linha["total"], linha["abertas"], linha["atrasadas"]), (len(STATUS) - 1, abertas, abertas))
        painel = painel_da_equipe(self.equipe, None, self.hoje, self.hoje, self.hoje)
        self.assertEqual((painel["andamento"], painel["atrasadas"]), (4, abertas))
        segunda = self.hoje - timedelta(days=self.hoje.weekday())
        self.assertEqual(len(calcular_capacidade(self.equipe, segunda)["pessoas"][0]["tarefas"]), abertas)

    def test_ciclo_comeca_em_qualquer_status_ativo_e_cancelar_nao_e_entrega(self):
        def mudar(codigo):
            documento = self.quadro.documento | {"tarefas": [x | {"status": codigo} if x["id"] == "nao" else x for x in self.quadro.documento["tarefas"]]}
            salvar_documento(self.quadro, documento, self.ana, {str(self.ana.id): "Ana"})
        mudar("verificacao")
        mudar("cancelado")
        self.assertEqual(painel_da_equipe(self.equipe, None, self.hoje, self.hoje, self.hoje)["concluidas"], 0)
        mudar("correcao")
        mudar("feito")
        painel = painel_da_equipe(self.equipe, None, self.hoje, self.hoje, self.hoje)
        self.assertEqual((painel["concluidas"], painel["contagem_ciclo"]), (1, 1))

    def test_telas_abrem_com_todos_os_status(self):
        for url in (reverse("minhas_atividades"), reverse("quadro", args=[self.quadro.id]),
                    reverse("metricas", args=[self.equipe.id]), reverse("graficos", args=[self.equipe.id])):
            resposta = self.client.get(url)
            self.assertEqual(resposta.status_code, 200, url)
            self.assertContains(resposta, "Em aprovação", msg_prefix=url)
        agenda = self.client.get(reverse("api_agenda", args=[self.equipe.id])).json()
        self.assertEqual(agenda["status"]["aprovacao"], "Em aprovação")
        self.assertEqual({t["status"] for t in agenda["quadros"][0]["tarefas"]}, set(STATUS))
