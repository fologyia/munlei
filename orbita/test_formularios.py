"""Formulário do quadro: montar, responder pelo link, limites e o que a página nunca mostra."""
import json
import re
from datetime import timedelta
from io import BytesIO
from unittest.mock import patch
from uuid import uuid4

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone
from PIL import Image

from .formularios import MAX_ANEXOS, POR_PESSOA
from .models import AcessoQuadro, ArquivoQuadro, Automacao, Equipe, EventoAuditoria, Formulario, Limite, Membro, Notificacao, Pessoa, Quadro
from .test_automacoes import faz, quando
from .test_novidades import coluna, layout, t
from .tests import HASHERS, SENHA, operar

SEGREDO = "Obra-Sigilosa-7731"


def pergunta(campo, rotulo="", obrigatoria=False, **extra):
    return {"campo": campo, "rotulo": rotulo or f"Pergunta {campo}", "ajuda": "", "obrigatoria": obrigatoria} | extra


def png(nome="foto.png"):
    saida = BytesIO()
    Image.new("RGB", (4, 4), "red").save(saida, "PNG")
    return SimpleUploadedFile(nome, saida.getvalue(), "image/png")


@override_settings(PASSWORD_HASHERS=HASHERS)
class BaseFormulario(TestCase):
    def setUp(self):
        self.lia, self.rui, self.leo, self.fora = (Pessoa.objects.create_user(f"{n}@example.com", SENHA, first_name=n.title()) for n in ("lia", "rui", "leo", "fora"))
        self.equipe = Equipe.objects.create(nome=SEGREDO, dono=self.lia)
        for pessoa, papel in ((self.lia, "membro"), (self.rui, "membro"), (self.leo, "leitor")):
            Membro.objects.create(equipe=self.equipe, pessoa=pessoa, papel=papel)
        plano = layout(
            coluna("status", "status", nome="Status"), coluna("prazo", "prazo", nome="Prazo"), coluna("arquivos", "arquivos", nome="Arquivos"),
            coluna("tipo", "lista", nome="Tipo", opcoes=["Civil", "Elétrica"]), coluna("area", "tags", nome="Áreas", opcoes=["Norte", "Sul", "Leste"]),
            coluna("valor", "numero", nome="Valor"), coluna("mail", "email", nome="E-mail"), coluna("fone", "telefone", nome="Telefone"), coluna("site", "link", nome="Site"),
            coluna("urgente", "check", nome="Urgente"), coluna("nota", "avaliacao", nome="Nota"), coluna("quando", "hora", nome="Hora"), coluna("obs", "longo", nome="Obs"),
            coluna("prio", "prioridade", nome="Prioridade"), coluna("dono", "pessoa", nome="Dono"), coluna("conta", "formula", nome="Conta", formula="1"),
        )
        plano["abas"].append({"id": "f1", "tipo": "formulario", "nome": "Pedidos"})
        self.quadro = Quadro.objects.create(equipe=self.equipe, documento={
            "titulo": SEGREDO, "grupos": [{"id": "g1", "nome": SEGREDO, "cor": "azul"}, {"id": "g2", "nome": "Entrada", "cor": "verde"}],
            "tarefas": [t("a", nome=SEGREDO, pessoa=str(self.rui.id))], "layout": plano})
        self.client.force_login(self.lia)
        self.membro, self.leitor, self.anonimo = Client(), Client(), Client(headers={"X-Forwarded-For": "203.0.113.9"})
        self.membro.force_login(self.rui)
        self.leitor.force_login(self.leo)
        self.url = reverse("api_formulario", args=[self.quadro.id, "f1"])

    # ------------------------------------------------------------ apoio
    def mandar(self, dados, cliente=None, url=None):
        return (cliente or self.client).post(url or self.url, json.dumps(dados), content_type="application/json")

    def salvar(self, *perguntas, publico=True, aberto=True, **config):
        dados = {"titulo": "Pedido de projeto", "descricao": "", "grupo": "g2", "perguntas": [pergunta("nome", "O que precisa?"), *perguntas], "final": "", "avisar": True} | config
        return self.mandar({"acao": "salvar", "config": dados, "publico": publico, "aberto": aberto})

    def publicar(self, *perguntas, **extra):
        r = self.salvar(*perguntas, **extra)
        self.assertEqual(r.status_code, 200, r.content)
        self.formulario = Formulario.objects.get()
        self.link = reverse("responder", args=[self.formulario.token])
        return r.json()

    def enviar(self, cliente=None, operacao=None, **dados):
        dados = {"p_nome": "Escada nova"} | {f"p_{k}": v for k, v in dados.items() if k != "site_robo"} | ({"site": dados["site_robo"]} if "site_robo" in dados else {})
        return (cliente or self.anonimo).post(self.link, dados | {"operacao": operacao or str(uuid4())})

    def tarefas(self):
        self.quadro.refresh_from_db()
        return self.quadro.documento["tarefas"]


class FormularioTestes(BaseFormulario):
    # ------------------------------------------------------------ montar
    def test_antes_de_publicar_sugere_um_formulario_e_nada_fica_aberto(self):
        dados = self.client.get(self.url).json()
        self.assertEqual((dados["existe"], dados["aberto"], dados["link"], dados["config"]["titulo"]), (False, False, "", "Pedidos"))
        campos = {c["id"]: c for c in dados["campos"]}
        self.assertEqual({"nome", "prazo", "arquivos", "tipo", "area", "valor", "mail", "fone", "site", "urgente", "nota", "quando", "obs", "prio"}, set(campos))
        self.assertEqual(campos["area"]["opcoes"], [["Norte", "Norte"], ["Sul", "Sul"], ["Leste", "Leste"]])
        self.assertEqual(self.membro.get(self.url).json(), {"planeja": False, "aberto": False, "link": "", "titulo": ""})

    def test_publicar_fechar_e_trocar_o_link(self):
        dados = self.publicar(pergunta("tipo", "Qual tipo?"))
        self.assertTrue(dados["link"].endswith(self.link))
        self.assertGreaterEqual(len(self.formulario.token), 32)
        self.assertEqual(self.membro.get(self.url).json()["link"], dados["link"])
        self.assertContains(self.anonimo.get(self.link), "Qual tipo?")
        self.mandar({"acao": "abrir", "aberto": False})
        self.assertContains(self.anonimo.get(self.link), "não está recebendo respostas", status_code=404)
        self.assertEqual(self.membro.get(self.url).json()["link"], "")
        novo = self.mandar({"acao": "trocar_link"}).json()["link"]
        self.mandar({"acao": "abrir", "aberto": True})
        self.assertEqual(self.anonimo.get(self.link).status_code, 404)
        self.assertEqual(self.anonimo.get(novo.removeprefix("http://testserver")).status_code, 200)
        self.assertEqual([e.mudancas.get("situacao", {}).get("depois") for e in EventoAuditoria.objects.order_by("id")],
                         ["Aberto a qualquer pessoa com o link", "Fechado", None, "Aberto a qualquer pessoa com o link"])

    def test_pergunta_nova_cria_a_coluna(self):
        nova = {"campo": "", "rotulo": "Qual é o seu setor?", "nova": {"tipo": "lista", "opcoes": ["Obra", " Projeto ", "Obra"]}}
        dados = self.publicar(nova, {"rotulo": "E o ramal?", "nova": {"tipo": "texto"}, "obrigatoria": True})
        self.quadro.refresh_from_db()
        criadas = self.quadro.documento["layout"]["colunas"][-2:]
        self.assertEqual([(c["tipo"], c["nome"], c.get("opcoes")) for c in criadas], [("lista", "Qual é o seu setor?", ["Obra", "Projeto"]), ("texto", "E o ramal?", None)])
        self.assertEqual([p["campo"] for p in dados["config"]["perguntas"]], ["nome", *[c["id"] for c in criadas]])
        self.assertEqual(self.quadro.revisao, 2)
        self.enviar(**{criadas[0]["id"]: "Projeto", criadas[1]["id"]: "12"})
        self.assertEqual(self.tarefas()[-1]["campos"], {criadas[0]["id"]: "Projeto", criadas[1]["id"]: "12"})

    def test_recusas_ao_montar(self):
        casos = [
            {"perguntas": []}, {"perguntas": [pergunta("tipo")]}, {"perguntas": [pergunta("nome"), pergunta("nome")]}, {"perguntas": [pergunta("nome"), pergunta("dono")]},
            {"perguntas": [pergunta("nome"), pergunta("status")]}, {"perguntas": [pergunta("nome"), "x"]}, {"perguntas": "x"}, {"perguntas": [pergunta("nome", rotulo="x" * 201)]},
            {"perguntas": [pergunta("nome"), {"rotulo": "x", "nova": {"tipo": "formula"}}]}, {"perguntas": [pergunta("nome"), {"rotulo": "x", "nova": {"tipo": "lista"}}]},
            {"perguntas": [pergunta("nome"), {"rotulo": "x", "nova": {"tipo": "tags", "opcoes": ["a, b"]}}]}, {"grupo": "g9"}, {"titulo": ""},
        ]
        for caso in casos:
            self.assertEqual(self.salvar(**caso).status_code, 400, caso)
        self.assertEqual(self.mandar({"acao": "salvar", "config": [], "publico": True, "aberto": True}).status_code, 400)
        self.assertEqual(self.mandar({"acao": "abrir", "aberto": True}).status_code, 400)  # ainda não existe
        self.assertEqual(self.mandar({"acao": "salvar"}, url=reverse("api_formulario", args=[self.quadro.id, "tabela"])).status_code, 400)
        self.quadro.refresh_from_db()
        self.assertEqual((self.quadro.revisao, Formulario.objects.count()), (1, 0))

    def test_so_quem_planeja_monta(self):
        for cliente, codigo in ((self.membro, 404), (self.leitor, 403), (Client(), 401)):
            self.assertEqual(self.mandar({"acao": "trocar_link"}, cliente).status_code, codigo)
        self.assertEqual(Client().get(self.url).status_code, 401)

    # ------------------------------------------------------------ responder
    def test_resposta_completa_vira_tarefa(self):
        self.publicar(*[pergunta(c) for c in ("prazo", "tipo", "area", "valor", "mail", "fone", "site", "urgente", "nota", "quando", "obs", "prio")])
        pagina = self.anonimo.get(self.link)
        self.assertEqual(pagina.status_code, 200)
        r = self.enviar(prazo="2027-02-01", tipo="Civil", area=["Norte", "Leste"], valor="1.234,50", mail="ana@empresa.com", fone="(11) 98888-7777", site="empresa.com/pedido",
                        urgente="on", nota="4", quando="09:30", obs="linha 1\r\nlinha 2", prio="Alta")
        self.assertRedirects(r, f"{self.link}?enviado=1")
        self.assertContains(self.anonimo.get(r.url), "Resposta enviada")
        nova = self.tarefas()[-1]
        self.assertEqual((nova["nome"], nova["grupo"], nova["pessoa"], nova["status"], nova["prazo"]), ("Escada nova", "g2", "", "nao", "2027-02-01"))
        self.assertEqual(nova["campos"], {"tipo": "Civil", "area": "Norte, Leste", "valor": "1234.5", "mail": "ana@empresa.com", "fone": "(11) 98888-7777", "site": "https://empresa.com/pedido",
                                          "urgente": "sim", "nota": "4", "quando": "09:30", "obs": "linha 1\nlinha 2", "prio": "Alta"})
        evento = EventoAuditoria.objects.filter(objeto="tarefa").get()
        self.assertEqual((evento.autor_nome, evento.acao), ("Formulário", "criacao"))
        aviso = Notificacao.objects.get()
        self.assertEqual((aviso.destinatario.pessoa_id, aviso.tipo, aviso.tarefa, aviso.mensagem), (self.lia.id, "formulario", nova["id"], "Nova resposta em «Pedido de projeto»: Escada nova"))
        self.assertEqual(self.client.get(self.url).json()["respostas"], 1)
        # a tarefa segue editável como qualquer outra
        self.assertEqual(operar(self.client, self.quadro, {"tipo": "campo", "tarefa": nova["id"], "campo": "nome", "antes": "Escada nova", "valor": "Escada"}).status_code, 200)

    def test_respostas_erradas_voltam_com_o_que_foi_escrito(self):
        self.publicar(pergunta("prazo"), pergunta("tipo", obrigatoria=True), pergunta("valor"), pergunta("mail"), pergunta("fone"), pergunta("site"), pergunta("urgente", obrigatoria=True))
        r = self.enviar(nome="", prazo="31/02/2027", tipo="Naval", valor="mil", mail="ana@", fone="abc", site="isto não é")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(set(r.context["form"].errors), {f"p_{c}" for c in ("nome", "prazo", "tipo", "valor", "mail", "fone", "site", "urgente")})
        self.assertContains(r, 'value="ana@"', status_code=400)
        self.assertContains(r, 'aria-invalid="true"', status_code=400)
        self.assertEqual(len(self.tarefas()), 1)
        self.assertEqual(self.anonimo.post(self.link, {"p_nome": "x", "p_tipo": "Civil", "p_urgente": "on"}).status_code, 404)  # sem a marca da página

    def test_pagina_nao_mostra_nada_do_quadro(self):
        self.publicar(pergunta("tipo"), pergunta("arquivos"))
        for r in (self.anonimo.get(self.link), self.enviar(nome=""), self.anonimo.get(f"{self.link}?enviado=1"), self.anonimo.get(reverse("responder", args=["x" * 32]))):
            corpo = r.content.decode()
            for proibido in (SEGREDO, "Rui", "Lia", str(self.quadro.id), str(self.equipe.id), "Entrada", "Prioridade"):
                self.assertNotIn(proibido, corpo)

    def test_texto_perigoso_sai_escapado(self):
        self.publicar(descricao="<script>alert(1)</script>", final="<b>ok</b>")
        self.assertNotContains(self.anonimo.get(self.link), "<script>alert")
        self.assertContains(self.anonimo.get(f"{self.link}?enviado=1"), "&lt;b&gt;ok")
        self.assertContains(self.enviar(nome='"><img src=x>' * 20), "&lt;img", status_code=400)

    def test_clique_duplo_cria_uma_tarefa_so(self):
        self.publicar()
        for _ in range(2):
            self.assertEqual(self.enviar(operacao="6f0c5b0e-7b0a-4d28-9d8e-3f3f0f6f7a11").status_code, 302)
        self.assertEqual(len(self.tarefas()), 2)

    def test_robo_acha_que_enviou(self):
        self.publicar()
        self.assertEqual(self.enviar(site_robo="http://spam").status_code, 302)
        self.assertEqual(len(self.tarefas()), 1)

    def test_limite_por_endereco_nao_vale_para_quem_e_da_equipe(self):
        self.publicar()
        Limite.objects.all().delete()
        with patch("orbita.formularios.POR_PESSOA", 2):
            self.assertEqual([self.enviar().status_code for _ in range(3)], [302, 302, 429])
            self.assertEqual(self.enviar(Client(headers={"X-Forwarded-For": "203.0.113.10"})).status_code, 302)
            self.assertEqual([self.enviar(self.membro).status_code for _ in range(4)], [302] * 4)
        with patch("orbita.formularios.POR_DIA", 3):
            self.assertEqual(self.enviar(Client(headers={"X-Forwarded-For": "203.0.113.11"})).status_code, 429)
        self.assertGreater(POR_PESSOA, 10)
        self.assertNotIn("203.0.113", str(list(Limite.objects.values())))

    # ------------------------------------------------------------ quem pode
    def test_so_quem_ve_o_quadro(self):
        self.publicar(publico=False)
        r = self.anonimo.get(self.link)
        self.assertRedirects(r, f"{reverse('entrar')}?next={self.link}")
        estranho = Client()
        estranho.force_login(self.fora)
        self.assertEqual((estranho.get(self.link).status_code, self.enviar(estranho).status_code), (404, 404))
        self.assertEqual(self.enviar().status_code, 302)
        self.assertEqual(len(self.tarefas()), 1)
        self.assertRedirects(self.enviar(self.leitor), f"{self.link}?enviado=1")  # quem só lê também pode pedir
        self.assertEqual((len(self.tarefas()), EventoAuditoria.objects.get(objeto="tarefa").autor_nome), (2, "Leo"))
        self.enviar(self.client)
        self.assertEqual(Notificacao.objects.count(), 1)  # quem enviou não recebe aviso do próprio pedido
        Quadro.objects.update(privado=True)
        self.assertEqual(self.membro.get(self.link).status_code, 404)
        AcessoQuadro.objects.create(quadro=self.quadro, pessoa=self.rui, nivel="ver")
        self.assertEqual(self.membro.get(self.link).status_code, 200)

    def test_para_quando_o_quadro_sai_do_ar(self):
        self.publicar()
        for campos in ({"estado": "arquivado"}, {"estado": "lixeira"}, {"modelo_quadro": True}):
            Quadro.todos.filter(id=self.quadro.id).update(**campos)
            self.assertEqual((self.anonimo.get(self.link).status_code, self.enviar().status_code), (404, 404), campos)
            Quadro.todos.filter(id=self.quadro.id).update(estado="ativo", modelo_quadro=False)
        self.assertEqual(self.anonimo.get(self.link).status_code, 200)
        doc = self.quadro.documento
        doc["layout"]["abas"].pop()
        Quadro.objects.update(documento=doc)
        self.assertEqual(self.anonimo.get(self.link).status_code, 404)

    # ------------------------------------------------------------ quadro que mudou
    def test_coluna_e_grupo_removidos_nao_quebram_o_link(self):
        self.publicar(pergunta("tipo", obrigatoria=True), pergunta("valor"))
        self.quadro.refresh_from_db()
        doc = self.quadro.documento
        doc["layout"]["colunas"] = [c for c in doc["layout"]["colunas"] if c["id"] != "tipo"]
        doc["grupos"].pop()
        self.quadro.save()
        self.assertNotContains(self.anonimo.get(self.link), "Pergunta tipo")
        self.assertEqual(self.enviar(valor="3").status_code, 302)
        self.assertEqual((self.tarefas()[-1]["grupo"], self.tarefas()[-1]["campos"]), ("g1", {"valor": "3"}))
        self.assertEqual([p["campo"] for p in self.client.get(self.url).json()["config"]["perguntas"]], ["nome", "valor"])

    def test_limite_do_kanban_nao_perde_pedido_e_automacao_roda(self):
        self.publicar(avisar=False)
        self.quadro.refresh_from_db()
        self.quadro.documento["layout"]["abas"].append({"id": "k", "tipo": "kanban", "nome": "Fluxo", "limites": {"status": {"nao": 1}}})
        self.quadro.save()
        q = quando("criada")
        Automacao.objects.create(quadro=self.quadro, nome="Triagem", quando="criada", regra={"quando": q, "se": [], "entao": [faz("pessoa", modo="trocar", pessoa=str(self.rui.id))]})
        self.assertEqual(self.enviar().status_code, 302)
        self.assertEqual(self.tarefas()[-1]["pessoa"], str(self.rui.id))
        self.assertEqual([n.tipo for n in Notificacao.objects.all()], ["atribuicao"])

    def test_quadro_cheio_recusa_sem_perder_a_resposta(self):
        self.publicar()
        with override_settings(DATA_UPLOAD_MAX_MEMORY_SIZE=len(json.dumps(self.quadro.documento))):
            r = self.enviar()
        self.assertContains(r, "Escada nova", status_code=409)
        self.assertEqual(len(self.tarefas()), 1)

    # ------------------------------------------------------------ anexos
    def test_anexos_entram_na_tarefa(self):
        self.publicar(pergunta("arquivos", obrigatoria=True))
        self.assertEqual(self.enviar().status_code, 400)
        self.assertEqual(self.enviar(arquivos=[png(), png("planta 2.png")]).status_code, 302)
        nova = self.tarefas()[-1]
        arquivos = ArquivoQuadro.objects.order_by("nome")
        self.assertEqual([(a.nome, a.categoria, a.tarefa_id, a.tarefa_nome, a.autor_nome, a.enviado_por) for a in arquivos],
                         [("foto.png", "imagem", nova["id"], "Escada nova", "Formulário", None), ("planta 2.png", "imagem", nova["id"], "Escada nova", "Formulário", None)])
        baixado = self.client.get(reverse("baixar_arquivo", args=[self.quadro.id, arquivos[0].id]))
        self.assertTrue(b"".join(baixado.streaming_content).startswith(b"\x89PNG"))
        self.assertEqual(self.client.get(reverse("arquivos_quadro", args=[self.quadro.id])).status_code, 200)
        self.assertEqual(self.anonimo.get(reverse("baixar_arquivo", args=[self.quadro.id, arquivos[0].id])).status_code, 302)

    def test_anexos_recusados_nao_criam_tarefa_nem_sobram_no_disco(self):
        self.publicar(pergunta("arquivos"))
        falso = SimpleUploadedFile("conta.pdf", b"MZ isto e um programa")
        for arquivos, erro in (([falso], "conta.pdf"), ([SimpleUploadedFile("x.exe", b"MZ")], "x.exe"), ([png() for _ in range(MAX_ANEXOS + 1)], f"até {MAX_ANEXOS}")):
            self.assertContains(self.enviar(arquivos=arquivos), erro, status_code=400)
        with override_settings(LIMITE_ARQUIVO_BYTES=20):
            self.assertEqual(self.enviar(arquivos=[png()]).status_code, 413)
        apagados = []
        with patch("orbita.formularios.salvar_documento", side_effect=OSError), patch("orbita.formularios.remover_do_armazenamento", side_effect=lambda s, n: (apagados.append(n), s.delete(n))):
            self.assertEqual(self.enviar(arquivos=[png(), png()]).status_code, 503)
        self.assertEqual((len(apagados), len(self.tarefas()), ArquivoQuadro.objects.count()), (2, 1, 0))
        with patch("orbita.formularios.MB_POR_DIA", 1):
            Limite.objects.all().delete()
            self.assertEqual([self.enviar(arquivos=[png()]).status_code for _ in range(2)], [302, 429])

    # ------------------------------------------------------------ cópia
    def test_copia_do_quadro_leva_o_formulario_fechado_com_outro_link(self):
        self.publicar()
        r = self.client.post(reverse("gerir_quadro", args=[self.equipe.id, self.quadro.id]), json.dumps({"acao": "duplicar", "nome": "Cópia", "revisao": 1}), content_type="application/json")
        self.assertEqual(r.status_code, 200, r.content)
        copia = Formulario.objects.exclude(id=self.formulario.id).get()
        self.assertFalse(copia.aberto)
        self.assertNotEqual(copia.token, self.formulario.token)
        self.assertTrue(re.fullmatch(r"[\w-]{32}", copia.token))

    def test_limite_por_peso(self):
        from .limites import permitido
        uso = {"usos": 10, "janela": timedelta(hours=1)}
        self.assertEqual([permitido("x", peso=p, **uso) for p in (6, 5, 4, 1)], [True, False, True, False])
        Limite.objects.update(expira_em=timezone.now() - timedelta(seconds=1))
        self.assertTrue(permitido("x", peso=10, **uso))


class CondicoesTestes(BaseFormulario):
    """Perguntas que só aparecem conforme outra resposta."""

    def com_condicoes(self, **extra):
        return self.publicar(
            pergunta("tipo", "Qual tipo?", True), pergunta("fone", "Ramal da elétrica?", True, quando={"pergunta": 1, "valores": ["Elétrica"]}),
            pergunta("urgente", "É urgente?", quando={"pergunta": 1, "valores": ["Elétrica"]}), pergunta("mail", "Quem autorizou?", True, quando={"pergunta": 3, "valores": ["sim"]}), **extra)

    def test_guarda_a_condicao_pela_coluna(self):
        perguntas = {p["campo"]: p for p in self.com_condicoes()["config"]["perguntas"]}
        self.assertEqual(perguntas["fone"]["quando"], {"campo": "tipo", "valores": ["Elétrica"]})
        self.assertEqual(perguntas["mail"]["quando"], {"campo": "urgente", "valores": ["sim"]})
        self.assertNotIn("quando", perguntas["tipo"])

    def test_pergunta_nova_pode_decidir(self):
        dados = self.publicar({"rotulo": "Setor?", "nova": {"tipo": "lista", "opcoes": ["Obra", "Projeto"]}}, pergunta("obs", quando={"pergunta": 1, "valores": ["Obra"]}))
        nova, obs = dados["config"]["perguntas"][1:]
        self.assertEqual(obs["quando"], {"campo": nova["campo"], "valores": ["Obra"]})

    def test_oculta_nao_e_exigida_nem_gravada(self):
        self.com_condicoes()
        self.assertEqual(self.enviar(tipo="Civil", fone="lixo", urgente="on", mail="x").status_code, 302)
        self.assertEqual(self.tarefas()[-1]["campos"], {"tipo": "Civil"})

    def test_a_que_aparece_e_exigida_e_a_cadeia_vale(self):
        self.com_condicoes()
        r = self.enviar(tipo="Elétrica")
        self.assertEqual((r.status_code, set(r.context["form"].errors)), (400, {"p_fone"}))
        r = self.enviar(tipo="Elétrica", fone="11 5555-1234", urgente="on")
        self.assertEqual((r.status_code, set(r.context["form"].errors)), (400, {"p_mail"}))
        self.assertContains(r, 'data-quando="p_urgente"', status_code=400)
        self.assertEqual(self.enviar(tipo="Elétrica", fone="11 5555-1234", urgente="on", mail="a@b.com").status_code, 302)
        self.assertEqual(self.tarefas()[-1]["campos"], {"tipo": "Elétrica", "fone": "11 5555-1234", "urgente": "sim", "mail": "a@b.com"})

    def test_varias_opcoes_nota_e_nao_marcada(self):
        self.publicar(pergunta("area", "Áreas?"), pergunta("valor", "Custo?", True, quando={"pergunta": 1, "valores": ["Sul", "Leste"]}),
                      pergunta("nota", "Nota?"), pergunta("obs", "O que faltou?", True, quando={"pergunta": 3, "valores": ["1", "2"]}),
                      pergunta("urgente", "Aceita?"), pergunta("site", "Por quê?", True, quando={"pergunta": 5, "valores": ["nao"]}))
        self.assertEqual(set(self.enviar(area=["Norte", "Sul"], nota="2").context["form"].errors), {"p_valor", "p_obs", "p_site"})
        self.assertEqual(self.enviar(area=["Norte"], nota="5", urgente="on").status_code, 302)

    def test_recusas(self):
        casos = [{"pergunta": 2, "valores": ["Civil"]}, {"pergunta": 3, "valores": ["Civil"]}, {"pergunta": -1, "valores": ["Civil"]}, {"pergunta": True, "valores": ["Civil"]},
                 {"pergunta": 1, "valores": ["Outra"]}, {"pergunta": 1, "valores": []}, {"pergunta": 1}, {"pergunta": 0, "valores": ["x"]}, "x"]
        for caso in casos:
            self.assertEqual(self.salvar(pergunta("tipo"), pergunta("fone", quando=caso)).status_code, 400, caso)
        self.assertEqual(self.salvar(perguntas=[pergunta("tipo"), pergunta("nome", quando={"pergunta": 0, "valores": ["Civil"]})]).status_code, 400)

    def test_condicao_sem_a_pergunta_ou_sem_a_opcao_deixa_de_valer(self):
        self.com_condicoes()
        self.quadro.refresh_from_db()
        colunas = self.quadro.documento["layout"]["colunas"]
        next(c for c in colunas if c["id"] == "tipo")["opcoes"] = ["Civil", "Mecânica"]
        self.quadro.save()
        self.assertEqual(set(self.enviar(tipo="Civil").context["form"].errors), {"p_fone"})
        self.quadro.documento["layout"]["colunas"] = [c for c in colunas if c["id"] != "tipo"]
        self.quadro.save()
        self.assertEqual(self.anonimo.get(self.link).status_code, 200)
        self.assertNotIn("quando", {p["campo"]: p for p in self.client.get(self.url).json()["config"]["perguntas"]}["fone"])

    def test_pagina_diz_quando_responder_sem_javascript(self):
        self.com_condicoes()
        pagina = self.anonimo.get(self.link)
        self.assertContains(pagina, "Responda só se “Qual tipo?” for Elétrica.")
        self.assertNotRegex(pagina.content.decode(), r'name="p_fone"[^>]*required')


class IncorporadoTestes(BaseFormulario):
    """O formulário dentro da página de outro site."""

    def incorporar(self, **extra):
        dados = self.publicar(pergunta("tipo"), incorporar=True, **extra)
        self.site = reverse("responder_incorporado", args=[self.formulario.token])
        return dados

    def test_so_quando_permitido_e_publico(self):
        self.assertEqual(self.incorporar()["incorporado"], self.site)
        pagina = self.anonimo.get(self.site)
        self.assertEqual(pagina.status_code, 200)
        self.assertNotIn("X-Frame-Options", pagina.headers)
        self.assertNotIn("csrftoken", pagina.cookies)
        self.assertNotContains(pagina, "orb-topo")
        self.assertEqual(self.anonimo.get(self.link).headers["X-Frame-Options"], "SAMEORIGIN")
        for extra in ({"publico": False, "incorporar": True}, {"incorporar": False}):
            self.assertEqual(self.salvar(pergunta("tipo"), **extra).json()["incorporado"], "")
            self.assertEqual(self.anonimo.get(self.site).status_code, 404)

    def test_envia_sem_cookies_e_sempre_como_anonimo(self):
        self.incorporar()
        fora = Client(enforce_csrf_checks=True, headers={"X-Forwarded-For": "203.0.113.20", "Origin": "https://outro.example"})
        fora.force_login(self.lia)
        r = fora.post(self.site, {"p_nome": "Do site", "operacao": str(uuid4())})
        self.assertRedirects(r, f"{self.site}?enviado=1")
        self.assertNotIn("X-Frame-Options", r.headers)
        self.assertEqual(self.tarefas()[-1]["nome"], "Do site")
        self.assertEqual(EventoAuditoria.objects.order_by("id").last().autor_nome, "Formulário")
        self.assertEqual(fora.post(self.link, {"p_nome": "x", "operacao": str(uuid4())}).status_code, 403)

    def test_fechar_e_trocar_o_link_param_o_incorporado(self):
        self.incorporar()
        self.mandar({"acao": "abrir", "aberto": False})
        self.assertEqual(self.anonimo.get(self.site).status_code, 404)
        self.mandar({"acao": "abrir", "aberto": True})
        novo = self.mandar({"acao": "trocar_link"}).json()["incorporado"]
        self.assertEqual((self.anonimo.get(self.site).status_code, self.anonimo.get(novo).status_code), (404, 200))
