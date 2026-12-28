"""Convidado, leitor e quadro privado: quem não pode ver um quadro não o encontra em tela nenhuma."""
import json
import re
from datetime import timedelta
from unittest.mock import patch

from django.test import Client, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from . import urls
from .avisos import enfileirar_prazos
from .models import AcessoQuadro, Convite, Equipe, Membro, Notificacao, Pessoa, Projeto, Quadro
from .quadros import salvar_documento
from .tests import HASHERS, SENHA, gravar, mudar_equipe, operar, tarefa

SEGREDO = "Aquisicao-Confidencial-9417"
# rotas que não pertencem a um quadro ou a uma área, ou que ficam abertas por natureza (a conexão de eventos não termina)
FORA = {"sair", "eventos_quadro", "aceitar_convite", "primeira_conta", "entrar"}


def postar(cliente, rota, dados, *args):
    return cliente.post(reverse(rota, args=args), json.dumps(dados), content_type="application/json")


@override_settings(PASSWORD_HASHERS=HASHERS)
class AcessoTestes(TestCase):
    def setUp(self):
        self.dona, self.admin, self.membro, self.leitor, self.convidada, self.fora = (
            Pessoa.objects.create_user(f"{nome.lower()}@example.com", SENHA, first_name=nome)
            for nome in ("Dona", "Ana", "Rui", "Leo", "Cris", "Fora"))
        self.equipe = Equipe.objects.create(nome="Engenharia", dono=self.dona)
        papeis = {self.dona: "membro", self.admin: "admin", self.membro: "membro", self.leitor: "leitor", self.convidada: "convidado"}
        Membro.objects.bulk_create(Membro(equipe=self.equipe, pessoa=p, papel=papel) for p, papel in papeis.items())
        self.projeto = Projeto.objects.create(equipe=self.equipe, titulo="Projeto comum")
        self.aberto = self.quadro("Quadro comum", self.membro)
        self.privado = self.quadro(SEGREDO, self.membro, privado=True, projeto=self.projeto)

    def quadro(self, titulo, responsavel, **campos):
        ontem = (timezone.localdate() - timedelta(days=1)).isoformat()
        doc = {"titulo": titulo, "grupos": [{"id": "g1", "nome": titulo, "cor": "azul"}], "tarefas": []}
        q = Quadro.objects.create(equipe=self.equipe, documento=doc, **campos)
        nova = tarefa(str(responsavel.id)) | {"nome": f"{titulo} tarefa", "prazo": ontem}
        salvar_documento(q, doc | {"tarefas": [nova]}, self.dona, {str(responsavel.id): responsavel.first_name})
        return q

    def cliente(self, pessoa):
        cliente = Client()
        cliente.force_login(pessoa)
        return cliente

    def liberar(self, pessoa, quadro, nivel):
        AcessoQuadro.objects.update_or_create(quadro=quadro, pessoa=pessoa, defaults={"nivel": nivel})

    def enderecos(self, quadro):
        """Todas as rotas que se consegue montar para este quadro e esta área."""
        valores = {"equipe_id": self.equipe.id, "quadro_id": quadro.id, "projeto_id": self.projeto.id, "tarefa_id": "t1",
                   "outro_id": quadro.id, "arquivo_id": quadro.id, "chave": "x", "token": "x" * 43, "uidb64": "x", "aba": "x"}
        for rota in urls.urlpatterns:
            if not rota.name or rota.name in FORA:
                continue
            nomes = rota.pattern.converters if hasattr(rota.pattern, "converters") else {}
            yield rota.name, reverse(rota.name, kwargs={n: valores[n] for n in nomes} | rota.default_args), set(nomes)

    # ------------------------------------------------------------ leitura
    def test_quadro_privado_nao_aparece_em_nenhuma_rota_para_quem_nao_esta_na_lista(self):
        for pessoa in (self.admin, self.membro, self.leitor, self.convidada):
            cliente, vistas = self.cliente(pessoa), 0
            for nome, url, args in self.enderecos(self.privado):
                sufixos = ("", f"?quadro={self.privado.id}&quadros={self.privado.id}&q=aquisicao&tudo=1&visao=pessoa&situacao=todas")
                for sufixo in sufixos:
                    resposta = cliente.get(url + sufixo, headers={"X-Orbita-Painel": "1"})
                    corpo = b"".join(resposta.streaming_content) if resposta.streaming else resposta.content
                    self.assertNotIn(SEGREDO.encode(), corpo, (pessoa.first_name, nome, sufixo))
                    if "quadro_id" in args:
                        self.assertEqual(resposta.status_code, 404, (pessoa.first_name, nome))
                    vistas += resposta.status_code == 200
            self.assertGreater(vistas, 3 if pessoa is self.convidada else 20)

    def test_a_varredura_enxerga_o_segredo_quando_a_pessoa_pode_ver(self):
        """Sem isto, a varredura acima passaria mesmo com telas quebradas."""
        cliente, achados = self.cliente(self.dona), set()
        for nome, url, _ in self.enderecos(self.privado):
            resposta = cliente.get(f"{url}?q=aquisicao&visao=pessoa&tudo=1&quadros={self.privado.id}", headers={"X-Orbita-Painel": "1"})
            if not resposta.streaming and SEGREDO.encode() in resposta.content:
                achados.add(nome)
        self.assertLessEqual({"app", "equipe", "api_pessoas", "quadro", "api_quadro", "api_agenda", "calendario", "api_busca",
                              "api_atividade", "carteira", "projeto", "metricas", "biblioteca_quadros"} - {"app"}, achados)

    def test_convidado_ve_so_os_quadros_partilhados_e_os_nomes_de_quem_esta_neles(self):
        cliente = self.cliente(self.convidada)
        self.assertEqual(cliente.get(reverse("quadro", args=[self.aberto.id])).status_code, 404)
        self.liberar(self.convidada, self.privado, "ver")
        resposta = cliente.get(reverse("api_quadro", args=[self.privado.id]))
        self.assertEqual(resposta.status_code, 200)
        self.assertEqual({p["nome"] for p in resposta.json()["pessoas"]}, {"Dona", "Rui", "Cris"})
        pagina = cliente.get(reverse("app")).content.decode()
        self.assertIn(SEGREDO, pagina)
        self.assertNotIn("Quadro comum", pagina)
        for rota in ("calendario", "carteira", "atividade", "api_pessoas", "api_agenda", "assistente"):
            self.assertEqual(cliente.get(reverse(rota, args=[self.equipe.id])).status_code, 404, rota)
        self.assertRedirects(cliente.get(reverse("equipe", args=[self.equipe.id])), reverse("app"))
        self.assertEqual(cliente.get(reverse("projeto", args=[self.projeto.id])).status_code, 404)

    def test_quem_nao_e_da_area_nao_entra_nem_estando_na_lista(self):
        self.liberar(self.fora, self.privado, "editar")
        self.assertEqual(self.cliente(self.fora).get(reverse("api_quadro", args=[self.privado.id])).status_code, 404)

    # ------------------------------------------------------------ escrita
    def test_so_leitura_nao_grava_por_nenhuma_rota(self):
        self.liberar(self.convidada, self.aberto, "ver")
        self.liberar(self.membro, self.privado, "ver")
        for pessoa, quadro in ((self.leitor, self.aberto), (self.convidada, self.aberto), (self.membro, self.privado)):
            cliente, antes = self.cliente(pessoa), Quadro.objects.get(id=quadro.id).documento
            self.assertEqual(cliente.get(reverse("quadro", args=[quadro.id])).status_code, 200)
            for nome, url, args in self.enderecos(quadro):
                if "quadro_id" not in args or nome == "api_presenca":
                    continue
                for metodo in (cliente.post, cliente.put, cliente.patch, cliente.delete):
                    resposta = metodo(url, "{}", content_type="application/json")
                    self.assertEqual(resposta.status_code, 403, (pessoa.first_name, nome))
            resposta = operar(cliente, quadro, {"tipo": "campo", "tarefa": "t1", "campo": "status", "antes": "andamento", "valor": "feito"})
            self.assertEqual(resposta.json()["codigo"], "so_leitura")
            self.assertEqual(Quadro.objects.get(id=quadro.id).documento, antes)
            self.assertEqual(postar(cliente, "api_presenca", {}, quadro.id).status_code, 200)

    def test_leitor_nao_muda_nada_da_area(self):
        cliente = self.cliente(self.leitor)
        for nome, url, args in self.enderecos(self.aberto):
            if "quadro_id" in args or not {"equipe_id", "projeto_id"} & args or nome == "assistente":
                continue
            self.assertEqual(cliente.post(url, "{}", content_type="application/json").status_code, 403, nome)

    def test_convidado_que_pode_editar_muda_status_mas_nao_planeja(self):
        self.liberar(self.convidada, self.aberto, "editar")
        cliente = self.cliente(self.convidada)
        feito = operar(cliente, self.aberto, {"tipo": "campo", "tarefa": "t1", "campo": "status", "antes": "andamento", "valor": "feito"})
        self.assertEqual(feito.status_code, 200, feito.content)
        self.aberto.refresh_from_db()
        self.assertEqual(self.aberto.documento["tarefas"][0]["status"], "feito")
        self.assertEqual(operar(cliente, self.aberto, {"tipo": "excluir", "tarefa": "t1"}).status_code, 403)

    def test_transferir_so_para_quadro_que_a_pessoa_edita(self):
        self.liberar(self.admin, self.privado, "ver")
        cliente = self.cliente(self.admin)
        self.assertEqual(cliente.get(reverse("transferir", args=[self.aberto.id])).json()["quadros"], [])
        envio = {"destino": str(self.privado.id), "grupo": "g1", "tarefas": ["t1"], "copiar": True}
        self.assertEqual(postar(cliente, "transferir", envio, self.aberto.id).status_code, 404)
        self.liberar(self.admin, self.privado, "editar")
        resposta = postar(cliente, "transferir", envio, self.aberto.id)
        self.assertEqual(resposta.status_code, 200, resposta.content)

    # ------------------------------------------------------------ avisos
    def test_avisos_so_chegam_a_quem_ve_o_quadro(self):
        Notificacao.objects.all().delete()
        enfileirar_prazos()
        self.assertEqual(list(Notificacao.objects.values_list("quadro__documento__titulo", flat=True)), ["Quadro comum"])
        self.liberar(self.membro, self.privado, "ver")
        enfileirar_prazos()
        self.assertEqual(Notificacao.objects.filter(quadro=self.privado, destinatario__pessoa=self.membro).count(), 1)
        cliente = self.cliente(self.membro)
        self.assertEqual(cliente.get(reverse("api_avisos")).content.count(SEGREDO.encode()) > 0, True)
        AcessoQuadro.objects.all().delete()  # quem perde o acesso perde também os avisos antigos
        self.assertNotIn(SEGREDO.encode(), cliente.get(reverse("api_avisos")).content)

    # ------------------------------------------------------------ partilhar
    def test_fechar_o_quadro_mantem_quem_fechou_e_deixa_registro(self):
        cliente = self.cliente(self.admin)
        with patch("orbita.tempo_real.avisar_quadro") as aviso:
            dados = postar(cliente, "api_acesso", {"privado": True}, self.aberto.id).json()
        self.assertTrue(dados["privado"] and aviso.called)
        self.assertEqual({p["nome"] for p in dados["pessoas"]}, {"Dona", "Ana"})
        self.assertEqual({p["nome"] for p in dados["candidatos"]}, {"Rui", "Leo", "Cris"})
        self.assertEqual(self.cliente(self.membro).get(reverse("api_quadro", args=[self.aberto.id])).status_code, 404)
        dados = postar(cliente, "api_acesso", {"pessoa": str(self.membro.id), "nivel": "editar"}, self.aberto.id).json()
        self.assertEqual({p["nome"]: p["nivel"] for p in dados["pessoas"]}["Rui"], "editar")
        self.assertEqual(self.cliente(self.membro).get(reverse("api_quadro", args=[self.aberto.id])).status_code, 200)
        self.assertEqual(self.equipe.eventos.filter(mudancas__has_key="acesso").count(), 2)

    def test_leitor_na_lista_continua_so_lendo(self):
        dados = postar(self.cliente(self.dona), "api_acesso", {"pessoa": str(self.leitor.id), "nivel": "editar"}, self.privado.id).json()
        self.assertEqual({p["nome"]: p["nivel"] for p in dados["pessoas"]}["Leo"], "ver")
        self.assertEqual(operar(self.cliente(self.leitor), self.privado, {"tipo": "campo", "tarefa": "t1", "campo": "status", "antes": "andamento", "valor": "feito"}).status_code, 403)

    def test_partilhar_recusa_pedidos_invalidos(self):
        cliente = self.cliente(self.dona)
        for dados in ({"pessoa": str(self.fora.id), "nivel": "ver"}, {"pessoa": "x", "nivel": "ver"}, {"pessoa": str(self.membro.id), "nivel": "tudo"},
                      {"pessoa": str(self.dona.id), "nivel": ""}, {}):
            self.assertEqual(postar(cliente, "api_acesso", dados, self.privado.id).status_code, 400, dados)
        self.assertEqual(self.cliente(self.membro).get(reverse("api_acesso", args=[self.aberto.id])).status_code, 404)
        self.liberar(self.admin, self.privado, "editar")
        self.assertEqual(postar(self.cliente(self.admin), "api_acesso", {"pessoa": str(self.admin.id), "nivel": ""}, self.privado.id).status_code, 400)

    def test_convite_de_convidado_abre_o_quadro_escolhido(self):
        dona = self.cliente(self.dona)
        for quadro, nivel in ((self.privado, "ver"), (self.aberto, "editar")):
            resposta = mudar_equipe(dona, self.equipe, "convidar", email="cliente@example.com", papel="convidado", quadro=str(quadro.id), nivel=nivel)
        self.assertEqual(Convite.objects.filter(email="cliente@example.com", encerrado_em=None).count(), 1)
        cliente = Client()
        caminho = "/" + resposta.json()["link"].split("/", 3)[3]
        entrou = cliente.post(caminho, {"first_name": "Cliente", "password1": SENHA, "password2": SENHA}, follow=True)
        self.assertEqual(entrou.status_code, 200)
        pessoa = Pessoa.objects.get(email="cliente@example.com")
        self.assertEqual(pessoa.participacoes.get().papel, "convidado")
        self.assertEqual(set(pessoa.acessos.values_list("quadro", "nivel")), {(self.privado.id, "ver"), (self.aberto.id, "editar")})
        mudar_equipe(dona, self.equipe, "remover", id=str(pessoa.id))
        self.assertFalse(pessoa.acessos.exists())

    def test_convite_sem_quadro_valido_e_recusado(self):
        for extra in ({"papel": "dono"}, {"quadro": "x", "nivel": "ver"}, {"quadro": str(self.aberto.id), "nivel": "x"}):
            self.assertEqual(mudar_equipe(self.cliente(self.dona), self.equipe, "convidar", email="a@example.com", **extra).status_code, 400, extra)

    def test_copia_de_quadro_privado_continua_privada(self):
        self.liberar(self.admin, self.privado, "editar")
        cliente = self.cliente(self.admin)
        url = reverse("gerir_quadro", args=[self.equipe.id, self.privado.id])
        self.privado.refresh_from_db()
        copia = cliente.post(url, json.dumps({"acao": "duplicar", "nome": "Copia", "revisao": self.privado.revisao}), content_type="application/json").json()
        nova = Quadro.objects.get(id=copia["id"])
        self.assertTrue(nova.privado)
        self.assertEqual(self.cliente(self.membro).get(reverse("api_quadro", args=[nova.id])).status_code, 404)

    def test_salvar_pela_api_antiga_tambem_respeita_o_acesso(self):
        self.aberto.refresh_from_db()
        doc = json.loads(json.dumps(self.aberto.documento))
        doc["tarefas"][0]["status"] = "feito"
        self.assertEqual(gravar(self.cliente(self.leitor), self.aberto, doc, self.aberto.revisao).status_code, 403)
        resposta = gravar(self.cliente(self.membro), self.aberto, doc, self.aberto.revisao)
        self.assertEqual(resposta.status_code, 200, resposta.content)

    def test_paginas_do_leitor_dizem_que_e_so_leitura(self):
        pagina = self.cliente(self.leitor).get(reverse("quadro", args=[self.aberto.id])).content.decode()
        self.assertTrue(re.search(r'data-edita="nao"', pagina))
        self.assertIn('data-edita="sim"', self.cliente(self.membro).get(reverse("quadro", args=[self.aberto.id])).content.decode())
