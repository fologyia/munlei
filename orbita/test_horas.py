import json
from datetime import date, timedelta
from decimal import Decimal

from django.test import Client, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from . import avanco
from .auditoria import Acao, Objeto
from .capacidade import calcular_capacidade
from .documentos import quadro_vazio
from .models import Equipe, Membro, Pessoa, Quadro
from .tests import HASHERS, SENHA, gravar, historico


def t(chave, **extra):
    return {"id": chave, "grupo": "g1", "nome": chave.upper(), "pessoa": "", "status": "nao",
            "inicio": "", "fim": "", "prazo": "", **extra}


@override_settings(PASSWORD_HASHERS=HASHERS)
class HorasTestes(TestCase):
    def setUp(self):
        self.dono = Pessoa.objects.create_user("dono@example.com", SENHA, first_name="Dono")
        self.rui = Pessoa.objects.create_user("rui@example.com", SENHA, first_name="Rui")
        self.equipe = Equipe.objects.create(dono=self.dono, nome="Engenharia")
        for pessoa in (self.dono, self.rui):
            Membro.objects.create(equipe=self.equipe, pessoa=pessoa)
        self.quadro = self.criar([t("a", hh=8, status="feito"), t("b", hh=40, status="andamento", avanco=75)])
        self.client.force_login(self.dono)
        self.membro = Client()
        self.membro.force_login(self.rui)
        self.hoje = timezone.localdate()

    def criar(self, tarefas):
        return Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Q") | {"tarefas": tarefas})

    def enviar(self, dados, cliente=None, tarefa="a", quadro=None):
        url = reverse("api_apontamentos", args=[(quadro or self.quadro).id, tarefa])
        return (cliente or self.client).post(url, json.dumps(dados), content_type="application/json")

    def lancar(self, horas, cliente=None, **extra):
        return self.enviar({"horas": horas, "data": self.hoje.isoformat(), **extra}, cliente)

    def test_lanca_soma_e_remove_sem_mudar_o_avanco(self):
        self.assertEqual(self.lancar("2.5", self.membro, descricao="Medição").status_code, 201)
        resposta = self.lancar("3").json()
        self.assertEqual([(i["horas"], i["pessoa"]) for i in resposta["itens"]], [(3.0, "Dono"), (2.5, "Rui")])
        hh = resposta["hh"]
        self.assertEqual((hh["tarefas"], hh["planejado"], hh["realizado"], hh["ganho"], hh["restante"]),
                         ({"a": 5.5}, 48, 5.5, 38, 10))
        self.quadro.refresh_from_db()
        self.assertEqual(self.quadro.revisao, 1)
        self.assertEqual(self.enviar({"remover": resposta["itens"][0]["id"]}).json()["hh"]["realizado"], 2.5)
        acoes = self.equipe.eventos.filter(objeto=Objeto.APONTAMENTO).order_by("id").values_list("acao", flat=True)
        self.assertEqual(list(acoes), [Acao.CRIACAO, Acao.CRIACAO, Acao.EXCLUSAO])
        linhas = [(e["tipo"], e["etiqueta"]) for e in historico(self.client, self.equipe, objeto=Objeto.APONTAMENTO)]
        self.assertEqual(linhas, [("Apontamento de horas", x) for x in ("Excluído", "Lançado", "Lançado")])

    def test_membro_so_mexe_nas_proprias_horas(self):
        do_dono = self.lancar("1").json()["itens"][0]["id"]
        self.assertEqual(self.enviar({"remover": do_dono}, self.membro).status_code, 403)
        self.assertEqual(self.lancar("1", self.membro, pessoa=str(self.dono.id)).status_code, 403)
        do_rui = self.lancar("1", pessoa=str(self.rui.id))
        self.assertEqual(do_rui.status_code, 201)
        chave = next(i["id"] for i in do_rui.json()["itens"] if i["pessoa"] == "Rui")
        self.assertEqual(self.enviar({"remover": chave}, self.membro).status_code, 200)

    def test_acesso_e_valores_invalidos(self):
        fora = Client()
        fora.force_login(Pessoa.objects.create_user("fora@example.com", SENHA, first_name="Fora"))
        self.assertEqual(self.lancar("1", fora).status_code, 404)
        self.assertEqual(fora.get(reverse("api_apontamentos", args=[self.quadro.id, "a"])).status_code, 404)
        self.assertEqual(self.enviar({"horas": 1, "data": self.hoje.isoformat()}, tarefa="nada").status_code, 404)
        amanha = (self.hoje + timedelta(days=1)).isoformat()
        for dados in ({"horas": "0"}, {"horas": "-1"}, {"horas": "25"}, {"horas": "NaN"}, {"horas": "1", "data": amanha},
                      {"horas": "1", "data": "x"}, {"horas": "1", "pessoa": "x"}, {"horas": "1", "pessoa": 7}):
            self.assertEqual(self.enviar({"data": self.hoje.isoformat()} | dados).status_code, 400, dados)

    def test_dia_tem_24_horas_somando_os_quadros_da_equipe(self):
        self.assertEqual(self.lancar("20").status_code, 201)
        outro = self.criar([t("a")])
        dados = {"data": self.hoje.isoformat(), "horas": "4.5"}
        self.assertEqual(self.enviar(dados, quadro=outro).status_code, 400)
        self.assertEqual(self.enviar(dados | {"horas": "4"}, quadro=outro).status_code, 201)

    def test_indicadores_nd_subitens_e_tarefa_excluida(self):
        self.lancar("2")
        documento = quadro_vazio("Q") | {"tarefas": [t("p", hh=99), t("x", pai="p", hh=10, status="andamento")]}
        self.assertEqual(gravar(self.client, self.quadro, documento).status_code, 200)
        hh = self.client.get(reverse("api_planejamento", args=[self.quadro.id])).json()["hh"]
        self.assertEqual((hh["planejado"], hh["ganho"], hh["restante"], hh["sem_avanco"]), (10, None, None, 1))
        self.assertEqual((hh["realizado"], hh["excluidas"], hh["tarefas"]), (2, 2, {}))

    def test_so_planejamento_muda_horas_planejadas(self):
        documento = self.quadro.documento | {"tarefas": [t("a", hh=9, status="feito"), self.quadro.documento["tarefas"][1]]}
        self.assertEqual(gravar(self.membro, self.quadro, documento).status_code, 403)
        self.assertEqual(gravar(self.client, self.quadro, documento).status_code, 200)
        documento["tarefas"][0]["hh"] = 0
        self.assertEqual(gravar(self.client, self.quadro, documento, revisao=2).status_code, 400)

    def test_hh_como_base_e_so_por_escolha(self):
        tarefas = self.quadro.documento["tarefas"]
        self.assertIsNone(avanco.escolher_base(tarefas))
        valores = {x["id"]: avanco.avanco_da_tarefa(x) for x in tarefas}
        self.assertEqual(round(avanco.rollup(tarefas, valores, "hh").valor, 2), Decimal("79.17"))

    def test_t08_capacidade_divide_hh_entre_responsaveis(self):
        dono, rui = str(self.dono.id), str(self.rui.id)
        semana = {"inicio": "2026-12-07", "fim": "2026-12-11"}
        self.criar([t("a", hh=80, pessoa=dono, pessoas=[dono, rui], **semana), t("b", hh=8, pessoa=dono, **semana)])
        pessoas = {p["nome"]: p for p in calcular_capacidade(self.equipe, date(2026, 12, 7))["pessoas"]}
        self.assertEqual({nome: (p["planejadas"], p["capacidade"]) for nome, p in pessoas.items()}, {"Dono": (48, 40), "Rui": (40, 40)})
        self.assertEqual([carga["horas"] for carga in pessoas["Rui"]["cargas"]], [8] * 5)
