from datetime import date, timedelta
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from django.test import Client, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from .auditoria import Acao, Objeto
from .documentos import quadro_vazio
from .metricas import conclusoes_do_periodo, inicio_do_dia
from .models import Convite, Equipe, EventoAuditoria, Membro, Pessoa, Quadro
from .tests import HASHERS, SENHA, gravar, mudar_equipe, tarefa


@override_settings(PASSWORD_HASHERS=HASHERS)
class AuditoriaTestes(TestCase):
    def setUp(self):
        self.dono = Pessoa.objects.create_user("dono@example.com", SENHA, first_name="Dono")
        self.pessoa = Pessoa.objects.create_user("membro@example.com", SENHA, first_name="Rui")
        self.client.force_login(self.dono)
        self.membro = Client()
        self.membro.force_login(self.pessoa)
        self.client.post(reverse("app"), {"nome": "Engenharia"})
        self.equipe = Equipe.objects.get(dono=self.dono)
        Membro.objects.create(equipe=self.equipe, pessoa=self.pessoa)
        self.client.post(self.rota("criar_quadro"), {"nome": "Plataforma"})
        self.quadro = self.equipe.quadros.get()

    def rota(self, nome, *args):
        return reverse(nome, args=[self.equipe.id, *args])

    def test_painel_so_para_dono_e_administrador_da_equipe(self):
        visitante = Pessoa.objects.create_user("outro@example.com", SENHA, first_name="Visitante", is_staff=True)
        fora = Client()
        fora.force_login(visitante)
        for nome in ("metricas", "auditoria"):
            self.assertEqual(self.client.get(self.rota(nome)).status_code, 200)
            self.assertEqual(self.membro.get(self.rota(nome)).status_code, 404)
            self.assertEqual(fora.get(self.rota(nome)).status_code, 404)
        self.assertNotContains(self.membro.get(self.rota("equipe")), self.rota("metricas"))

        def papel(cliente, novo):
            return mudar_equipe(cliente, self.equipe, "papel", id=str(self.pessoa.id), papel=novo).status_code
        self.assertEqual(papel(self.membro, "admin"), 403)
        self.assertEqual(papel(self.client, "admin"), 200)
        self.assertContains(self.membro.get(self.rota("equipe")), self.rota("metricas"))
        for nome in ("metricas", "auditoria"):
            self.assertEqual(self.membro.get(self.rota(nome)).status_code, 200)
        self.assertEqual(mudar_equipe(self.membro, self.equipe, "convidar", email="outro@example.com").status_code, 403)
        self.assertEqual(papel(self.membro, "membro"), 403)
        self.assertEqual(papel(self.client, "membro"), 200)
        self.assertEqual(self.membro.get(self.rota("metricas")).status_code, 404)
        papeis = list(self.equipe.eventos.filter(objeto=Objeto.MEMBRO, acao=Acao.ALTERACAO).order_by("id"))
        self.assertEqual([evento.mudancas["papel"]["depois"] for evento in papeis], ["Administrador", "Membro"])

    def test_registra_edicao_autor_e_ordem_sem_duplicar_reenvios(self):
        documento = quadro_vazio("Plataforma")
        documento["tarefas"] = [tarefa(str(self.pessoa.id)), tarefa() | {"id": "t2", "nome": "Revisar API"}]
        self.assertEqual(gravar(self.client, self.quadro, documento).status_code, 200)
        documento["titulo"] = "Plataforma interna"
        documento["grupos"][0]["nome"] = "Entrega"
        documento["tarefas"][0].update(status="feito", prazo="2026-10-11")
        documento["tarefas"].reverse()
        pedido = gravar(self.membro, self.quadro, documento, revisao=2)
        self.assertEqual(pedido.status_code, 200)
        self.quadro.refresh_from_db()
        eventos = self.equipe.eventos.filter(acao=Acao.ALTERACAO)
        self.assertEqual(eventos.count(), 3)
        self.assertEqual(eventos.get(objeto=Objeto.QUADRO).mudancas["ordem_tarefas"]["depois"][0]["id"], "t2")
        evento = eventos.get(objeto=Objeto.TAREFA)
        self.assertEqual(evento.autor_id, self.pessoa.id)
        self.assertEqual(evento.autor_email, self.pessoa.email)
        self.assertEqual(evento.mudancas["status"], {"antes": "andamento", "depois": "feito"})
        self.assertEqual(evento.contexto["responsavel"]["id"], str(self.pessoa.id))

        repetido = gravar(self.membro, self.quadro, documento, revisao=2, operacao=self.quadro.ultima_operacao)
        self.assertEqual(repetido.status_code, 200)
        self.assertEqual(gravar(self.client, self.quadro, documento, revisao=2).status_code, 409)
        self.assertEqual(eventos.count(), 3)

        resposta = self.client.get(self.rota("auditoria"), {"autor": self.pessoa.id, "objeto": "tarefa", "acao": "alteracao"})
        self.assertContains(resposta, "Preparar agenda")
        self.assertContains(resposta, "Em andamento")
        self.assertNotContains(resposta, "Revisar API")
        documento["tarefas"].pop()
        self.assertEqual(gravar(self.client, self.quadro, documento, revisao=3).status_code, 200)
        excluida = self.equipe.eventos.get(acao=Acao.EXCLUSAO, objeto=Objeto.TAREFA)
        self.assertEqual(excluida.mudancas["nome"], {"antes": "Preparar agenda", "depois": None})

    def test_atividade_por_dia_com_pesquisa_e_paginacao(self):
        documento = quadro_vazio("Plataforma")
        documento["tarefas"] = [tarefa(str(self.pessoa.id)) | {"id": f"t{i}", "nome": f"Desenho {i}"} for i in range(27)]
        self.assertEqual(gravar(self.client, self.quadro, documento).status_code, 200)
        url = self.rota("atividade")
        filtros = {"busca": "DESENHO", "objeto": "tarefa", "acao": "criacao", "pessoa": str(self.pessoa.id)}
        resposta = self.membro.get(url, filtros)
        self.assertContains(resposta, "Hoje, ")
        self.assertContains(resposta, 'class="at-evento"', count=25)
        self.assertContains(resposta, "busca=DESENHO&amp;objeto=tarefa&amp;acao=criacao&amp;pessoa=" + filtros["pessoa"] + "&amp;pagina=2")
        self.assertContains(resposta, reverse("quadro", args=[self.quadro.id]) + "?tarefa=t26&amp;aba=campos")
        self.assertNotContains(resposta, self.dono.email)
        segunda = self.membro.get(url, filtros | {"pagina": 2})
        self.assertContains(segunda, 'class="at-evento"', count=2)
        self.assertContains(segunda, "Desenho 0")
        self.assertNotContains(segunda, "Desenho 26")
        self.assertContains(self.membro.get(url, filtros | {"acao": "alteracao"}), "Nenhuma alteração")

    def test_atividade_nao_permite_consultar_registros_administrativos(self):
        mudar_equipe(self.client, self.equipe, "convidar", email="reservado@example.com")
        for filtro in ({"objeto": "convite"}, {"acao": "aceitacao"}, {"fim": "2024-01-01", "inicio": "2024-02-01"}):
            resposta = self.membro.get(self.rota("atividade"), filtro)
            self.assertTrue(resposta.context["form"].errors)
            self.assertNotContains(resposta, 'class="at-evento"')
            self.assertNotContains(resposta, "reservado@example.com")

    def test_auditoria_e_gravacao_fazem_parte_da_mesma_transacao(self):
        eventos = self.equipe.eventos.count()
        with patch("orbita.quadros.registrar_quadro", side_effect=RuntimeError("Auditoria indisponível")):
            with self.assertRaises(RuntimeError):
                gravar(self.membro, self.quadro, quadro_vazio("Alteração não confirmada"))
        self.quadro.refresh_from_db()
        self.assertEqual(self.quadro.revisao, 1)
        self.assertEqual(self.quadro.documento["titulo"], "Plataforma")
        self.assertEqual(self.equipe.eventos.count(), eventos)

    def test_convites_e_remocao_registram_acontecimentos_sem_credenciais(self):
        resposta = mudar_equipe(self.client, self.equipe, "convidar", email="nova@example.com")
        caminho = urlsplit(resposta.json()["link"]).path
        convidada = Client()
        self.assertEqual(convidada.post(caminho, {"first_name": "Ana", "password1": SENHA, "password2": SENHA}).status_code, 302)
        ana = Pessoa.objects.get(email="nova@example.com")
        convite = Convite.objects.get(email=ana.email)
        registros = self.equipe.eventos.filter(objeto=Objeto.CONVITE, alvo_id=str(convite.id))
        self.assertEqual(registros.get(acao=Acao.ACEITACAO).autor_id, ana.id)
        self.assertNotIn(convite.assinatura, str(list(registros.values_list("mudancas", flat=True))))
        self.assertNotIn(caminho, str(list(registros.values_list("mudancas", flat=True))))

        documento = quadro_vazio("Plataforma")
        documento["tarefas"] = [tarefa(str(ana.id))]
        self.assertEqual(gravar(self.client, self.quadro, documento).status_code, 200)
        self.assertEqual(mudar_equipe(self.client, self.equipe, "remover", id=str(ana.id)).status_code, 200)
        evento = self.equipe.eventos.get(acao=Acao.ALTERACAO, objeto=Objeto.TAREFA)
        self.assertEqual(evento.autor_id, self.dono.id)
        self.assertEqual(evento.mudancas["pessoa"], {"antes": {"id": str(ana.id), "nome": "Ana"}, "depois": None})

    def test_calcula_metricas_por_periodo_responsavel_e_quadro(self):
        hoje = timezone.localdate()
        antes = hoje - timedelta(days=3)
        prazo = hoje - timedelta(days=1)
        documento = quadro_vazio("Plataforma")
        documento["tarefas"] = [
            tarefa(str(self.pessoa.id)) | {"prazo": prazo.isoformat()},
            tarefa() | {"id": "t2", "status": "parado", "prazo": prazo.isoformat()},
            tarefa() | {"id": "t3", "status": "feito"},
        ]
        for revisao, (dia, status) in enumerate(((antes, "andamento"), (antes + timedelta(days=1), "parado"), (prazo, "feito")), 1):
            documento["tarefas"][0]["status"] = status
            with patch("orbita.auditoria.timezone.now", return_value=inicio_do_dia(dia) + timedelta(hours=10)):
                self.assertEqual(gravar(self.client, self.quadro, documento, revisao=revisao).status_code, 200)

        painel = self.client.get(self.rota("metricas")).context["painel"]
        self.assertEqual(painel["concluidas"], 1)
        self.assertEqual(painel["atrasadas"], 1)
        self.assertEqual(painel["no_prazo"], 100)
        self.assertEqual(painel["ciclo"], "2d")
        self.assertEqual(sum(semana["entregas"] for semana in painel["semanas"]), 1)
        self.assertEqual(next(pessoa["concluidas"] for pessoa in painel["pessoas"] if pessoa["nome"] == "Rui"), 1)

        anterior = self.client.get(self.rota("metricas"), {"inicio": hoje.isoformat(), "fim": hoje.isoformat()})
        self.assertEqual(anterior.context["painel"]["concluidas"], 0)
        self.assertEqual(anterior.context["painel"]["atrasadas"], 1)
        outro_quadro = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Infraestrutura"))
        outro = self.client.get(self.rota("metricas"), {"quadro": outro_quadro.id})
        self.assertEqual(outro.context["painel"]["concluidas"], 0)
        self.assertEqual(outro.context["painel"]["atrasadas"], 0)

        documento["tarefas"][0]["status"] = "andamento"
        self.assertEqual(gravar(self.client, self.quadro, documento, revisao=4).status_code, 200)
        documento["tarefas"][0].update(status="feito", pessoa=str(self.dono.id))
        self.assertEqual(gravar(self.client, self.quadro, documento, revisao=5).status_code, 200)
        painel = self.client.get(self.rota("metricas")).context["painel"]
        self.assertEqual(painel["concluidas"], 1)
        self.assertEqual(painel["no_prazo"], 0)
        self.assertEqual(painel["pessoas"][0]["nome"], "Dono")

    def test_leitura_do_periodo_preserva_primeiro_inicio_e_separa_quadros(self):
        inicio = date(2026, 11, 23)
        outro_quadro = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Outro"))

        def evento(quadro, dias, status, *, alvo="compartilhado", acao=Acao.ALTERACAO):
            return EventoAuditoria(
                equipe=self.equipe, quadro_id=quadro.id, quadro_nome=quadro.documento["titulo"], alvo_id=alvo,
                alvo_nome=alvo, objeto=Objeto.TAREFA, acao=acao, autor_id=self.dono.id, autor_nome="Dono",
                autor_email=self.dono.email, ocorrido_em=inicio_do_dia(inicio + timedelta(days=dias)) + timedelta(hours=12),
                mudancas={"status": {"depois": status}}, contexto={"quadro": str(quadro.id)},
            )

        EventoAuditoria.objects.bulk_create([
            evento(self.quadro, -10, "andamento"),
            evento(self.quadro, 0, "feito"),
            evento(self.quadro, 1, "andamento"),
            evento(self.quadro, 1, "parado"),
            evento(self.quadro, 2, "andamento"),
            evento(self.quadro, 3, "feito"),
            evento(outro_quadro, -20, "andamento"),
            evento(outro_quadro, -5, "andamento", acao=Acao.IMPORTACAO),
            evento(outro_quadro, -2, "andamento"),
            evento(outro_quadro, 0, "feito"),
            *[evento(self.quadro, -20, "andamento", alvo=f"outra-{i}") for i in range(50)],
        ])
        with self.assertNumQueries(2):
            entregas = list(conclusoes_do_periodo(self.equipe.eventos, inicio, inicio + timedelta(days=3)))
        self.assertEqual(
            {dados["quadro"]: (dia, minutos) for dia, dados, minutos in entregas},
            {str(self.quadro.id): (inicio + timedelta(days=3), 2880), str(outro_quadro.id): (inicio, 2880)},
        )
        with self.assertNumQueries(1):
            self.assertEqual(list(conclusoes_do_periodo(self.equipe.eventos, inicio - timedelta(days=10),
                                                        inicio - timedelta(days=1))), [])

    def test_painel_de_graficos_salva_formato_e_ordem_por_conta(self):
        rota = self.rota("graficos")
        hoje = timezone.localdate().isoformat()
        filtros = {"quadro": str(self.quadro.id), "inicio": hoje, "fim": hoje}
        resposta = self.client.get(rota, filtros)
        self.assertContains(resposta, "Adicionar gráfico")
        self.assertEqual([grafico["formato"] for grafico in resposta.context["graficos"]], ["linha", "rosca", "barras", "colunas"])

        url = reverse("graficos", args=[self.equipe.id], query=filtros)
        dados = {"acao": "adicionar", "metrica": "atrasos", "formato": "colunas"}
        resposta = self.client.post(url, dados)
        self.assertEqual(resposta.status_code, 302)
        destino = urlsplit(resposta.url)
        self.assertEqual(parse_qs(destino.query), {campo: [valor] for campo, valor in filtros.items()})
        self.assertEqual(self.client.post(url, dados).url, resposta.url)
        identificador = destino.fragment.removeprefix("grafico-")
        self.assertEqual(self.client.post(url, {"acao": "formato", "grafico": identificador, "formato": "barras"}).status_code, 302)
        self.assertEqual(self.client.post(url, {"acao": "anterior", "grafico": identificador}).status_code, 302)
        dispo = self.client.get(rota).context["graficos"]
        self.assertEqual((len(dispo), dispo[-2]["id"], dispo[-2]["formato"]), (5, identificador, "barras"))

        Membro.objects.filter(equipe=self.equipe, pessoa=self.pessoa).update(papel=Membro.Papel.ADMIN)
        self.assertEqual(len(self.membro.get(rota).context["graficos"]), 4)
        for grafico in dispo:
            self.assertEqual(self.client.post(url, {"acao": "remover", "grafico": grafico["id"]}).status_code, 302)
        self.assertContains(self.client.get(rota), "Seu painel está vazio")
        self.assertEqual(len(self.membro.get(rota).context["graficos"]), 4)

    def test_graficos_respeitam_permissoes_filtros_e_valores_das_metricas(self):
        rota = self.rota("graficos")
        invalido = {"acao": "adicionar", "metrica": "carga", "formato": "pizza"}
        for papel in (Membro.Papel.MEMBRO, Membro.Papel.PLANEJADOR):
            Membro.objects.filter(equipe=self.equipe, pessoa=self.pessoa).update(papel=papel)
            self.assertEqual(self.membro.get(rota).status_code, 404)
            self.assertEqual(self.membro.post(rota, invalido).status_code, 404)
        self.assertContains(self.client.post(rota, invalido), "formato compatível", status_code=400)

        documento = quadro_vazio("Plataforma") | {"tarefas": [tarefa(str(self.pessoa.id))]}
        self.assertEqual(gravar(self.client, self.quadro, documento).status_code, 200)
        documento["tarefas"][0].update(status="feito", prazo=timezone.localdate().isoformat())
        self.assertEqual(gravar(self.client, self.quadro, documento, revisao=2).status_code, 200)
        resposta = self.client.get(rota)
        graficos = {grafico["metrica"]: grafico for grafico in resposta.context["graficos"]}
        self.assertEqual(graficos["entregas"]["total"], 1)
        self.assertEqual(graficos["status"]["total"], 1)
        self.assertEqual([linha["valor"] for linha in graficos["pontualidade"]["linhas"]], [1, 0])
        outro = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Vazio"))
        filtrados = self.client.get(rota, {"quadro": outro.id}).context["graficos"]
        self.assertTrue(all(grafico["total"] == 0 for grafico in filtrados))
