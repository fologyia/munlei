import json
from io import BytesIO
from unittest.mock import patch
from zipfile import ZipFile

from django.core.exceptions import ValidationError
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, SimpleTestCase, TestCase, override_settings
from django.urls import reverse

from .documentos import quadro_vazio
from .models import Equipe, Membro, Pessoa, Quadro
from .planilhas import ler_data, ler_numero, ler_planilha
from .tests import HASHERS, SENHA, gravar

NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
CASO = """ID;EAP;Nome da tarefa;Grupo;Responsável;Início;Término;Duração;% concluída;HH;Predecessoras;Início baseline;Término baseline
10;1;Levantamento;Termoacústico;Ana;30/11/2026;04/12/2026;5 dias;100%;8;;30/11/2026;04/12/2026
20;2;Detalhada;Termoacústico;;;;;;;;;
21;2.1;Fabricação;Outro grupo;Ana;07/12/2026;;3;47,4%;1.032,5;10TI+1d;07/12/2026;09/12/2026
22;2.2;Memorial;Termoacústico;Zeca;10/12/2026;23/12/2026;;;24;21II+2;10/12/2026;11/12/2026
"""


def xlsx(linhas, extra=""):
    """Planilha mínima: str → texto compartilhado; (valor, estilo) → número."""
    textos, corpo = [], []
    for i, linha in enumerate(linhas, 1):
        celulas = []
        for j, valor in enumerate(linha):
            ref = f"{chr(65 + j)}{i}"
            if isinstance(valor, tuple):
                celulas.append(f'<c r="{ref}" s="{valor[1]}"><v>{valor[0]}</v></c>')
            elif valor:
                textos.append(valor)
                celulas.append(f'<c r="{ref}" t="s"><v>{len(textos) - 1}</v></c>')
        corpo.append(f'<row r="{i}">{"".join(celulas)}</row>')
    buffer = BytesIO()
    with ZipFile(buffer, "w") as z:
        z.writestr("xl/workbook.xml", f'<workbook {NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                                      '<sheets><sheet name="Plano" sheetId="1" r:id="rId1"/></sheets></workbook>')
        z.writestr("xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>')
        z.writestr("xl/sharedStrings.xml", f"<sst {NS}>" + "".join(f"<si><r><t>{t[:1]}</t></r><r><t>{t[1:]}</t></r></si>" for t in textos) + "</sst>")
        z.writestr("xl/styles.xml", f'<styleSheet {NS}><numFmts><numFmt numFmtId="170" formatCode="[$-416]dd/mm/yy;@"/></numFmts>'
                                    '<cellXfs><xf numFmtId="0"/><xf numFmtId="170"/><xf numFmtId="9"/></cellXfs></styleSheet>')
        z.writestr("xl/worksheets/sheet1.xml", f'{extra}<worksheet {NS}><sheetData>{"".join(corpo)}</sheetData></worksheet>')
    return buffer.getvalue()


class PlanilhaTestes(SimpleTestCase):
    def test_xlsx_converte_data_percentual_e_decimal(self):
        abas, aba, linhas = ler_planilha(xlsx([["Tarefa", "Início", "%", "HH"], ["Corte", (46363, 1), (0.47, 2), (12.5, 0)]]))
        self.assertEqual((abas, aba, linhas[1]), (["Plano"], "Plano", ["Corte", "2026-12-07", "47%", "12,5"]))

    def test_arquivos_ilegiveis_e_com_dtd(self):
        for conteudo in (b"PK\x03\x04lixo", b"\xd0\xcf\x11\xe0antigo", xlsx([["Tarefa"]], '<!DOCTYPE x [<!ENTITY a "b">]>')):
            with self.assertRaises(ValidationError):
                ler_planilha(conteudo)

    def test_csv_do_excel_em_cp1252(self):
        self.assertEqual(ler_planilha("Tarefa;Início\nVão;01/12/2026".encode("cp1252"))[2][1], ["Vão", "01/12/2026"])

    def test_datas_e_numeros_pt_br(self):
        for valor in ("2026-12-11", "11/12/2026", "Sex 11/12/26", "11.12.2026", "46367", "11/12/2026 17:00"):
            self.assertEqual(ler_data(valor).isoformat(), "2026-12-11", valor)
        for valor, esperado in (("1.234,5", "1234.5"), ("1.234", "1234"), ("12.5", "12.5"), ("40 h", "40"), ("5 dias?", "5"), ("47%", "47")):
            self.assertEqual(str(ler_numero(valor)), esperado, valor)
        for funcao, valor in ((ler_data, "31/02/2026"), (ler_data, "amanhã"), (ler_numero, "doze"), (ler_numero, "NaN")):
            with self.assertRaises(ValidationError):
                funcao(valor)


@override_settings(PASSWORD_HASHERS=HASHERS)
class ImportacaoTestes(TestCase):
    def setUp(self):
        self.dono = Pessoa.objects.create_user("dono@example.com", SENHA, first_name="Ana")
        self.rui = Pessoa.objects.create_user("rui@example.com", SENHA, first_name="Rui")
        self.equipe = Equipe.objects.create(dono=self.dono, nome="Engenharia")
        for pessoa in (self.dono, self.rui):
            Membro.objects.create(equipe=self.equipe, pessoa=pessoa)
        self.quadro = Quadro.objects.create(equipe=self.equipe, documento=quadro_vazio("Q"))
        self.client.force_login(self.dono)
        self.url = reverse("api_importar", args=[self.quadro.id])

    def enviar(self, conteudo, cliente=None, **dados):
        if isinstance(conteudo, str):
            conteudo = conteudo.encode()
        arquivo = SimpleUploadedFile("plano.csv", conteudo)
        return (cliente or self.client).post(reverse("api_importar", args=[self.quadro.id]), {"arquivo": arquivo, **dados})

    def importar(self, conteudo):
        previa = self.enviar(conteudo).json()
        resposta = self.enviar(conteudo, confirmar="1", revisao=previa["revisao"])
        self.assertEqual(resposta.status_code, 201, resposta.content)
        self.quadro.refresh_from_db()
        return {t["nome"]: t for t in self.quadro.documento["tarefas"]}, resposta.json()

    def test_caso_b_importa_eap_vinculos_avanco_e_linha_de_base(self):
        previa = self.enviar(CASO)
        self.assertEqual((previa.status_code, previa.json()["totais"]), (200, {"nova": 4, "atualizar": 0, "igual": 0, "erro": 0}))
        self.quadro.refresh_from_db()
        self.assertEqual(self.quadro.documento["tarefas"], [])  # a prévia não grava

        tarefas, resposta = self.importar(CASO)
        lev, det, fab, mem = (tarefas[n] for n in ("Levantamento", "Detalhada", "Fabricação", "Memorial"))
        self.assertEqual((lev["status"], lev["pessoa"], lev["dias"]), ("feito", str(self.dono.id), 5))
        self.assertEqual((fab["pai"], mem["pai"], fab["grupo"]), (det["id"], det["id"], det["grupo"]))
        self.assertEqual((fab["fim"], fab["avanco"], fab["status"], fab["hh"]), ("2026-12-09", 47, "andamento", 1032.5))
        self.assertEqual((fab["predecessoras"], fab["tipos_vinculo"]), ([lev["id"]], {lev["id"]: {"tipo": "TI", "defasagem": 1}}))
        self.assertEqual(mem["tipos_vinculo"], {fab["id"]: {"tipo": "II", "defasagem": 2}})
        avisos = {linha["nome"]: " ".join(linha["avisos"]) for linha in resposta["linhas"]}
        self.assertIn("Zeca", avisos["Memorial"])
        self.assertIn("arredondado", avisos["Fabricação"])
        self.assertEqual([g["nome"] for g in self.quadro.documento["grupos"]], ["Planejamento", "Termoacústico"])

        # T04: término da base 11/12, atual 23/12 → +12 dias corridos
        dados = self.client.get(reverse("api_planejamento", args=[self.quadro.id])).json()
        self.assertEqual((dados["linha_base"]["versao"], dados["resumo"]["prazo"]["dias"]), (1, 12))

    def test_t10_reimportar_nao_duplica_nem_apaga(self):
        self.importar(CASO)
        previa = self.enviar(CASO).json()
        self.assertEqual((previa["totais"], previa["linha_base"]), ({"nova": 0, "atualizar": 0, "igual": 4, "erro": 0}, 0))
        # uma gravação comum do quadro, sem a referência externa, não perde a ligação com a planilha
        documento = json.loads(json.dumps(self.quadro.documento))
        for tarefa in documento["tarefas"]:
            tarefa.pop("ref_externa")
        documento["tarefas"][0]["prazo"] = "2026-12-18"
        self.assertEqual(gravar(self.client, self.quadro, documento, revisao=self.quadro.revisao).status_code, 200)
        tarefas, resposta = self.importar(CASO.replace("Levantamento;", "Levantamento de campo;"))
        self.assertEqual(resposta["totais"]["atualizar"], 1)
        self.assertEqual(len(tarefas), 4)
        self.assertEqual(tarefas["Levantamento de campo"]["prazo"], "2026-12-18")

    def test_t10_erros_ficam_de_fora_e_o_resto_entra(self):
        ruim = ("ID;Tarefa;Início;Término;Avanço;Predecessoras\n1;Boa;01/12/2026;02/12/2026;;99\n2;Data ruim;31/02/2026;02/12/2026;;\n"
                "1;Repetida;;;;\n4;;;;;\n5;Ambígua;;;0,5;\n6;Invertida;05/12/2026;01/12/2026;;\n7;Sem fim;01/12/2026;;;\n;Sem id;;;;\n")
        tarefas, resposta = self.importar(ruim)
        self.assertEqual((list(tarefas), resposta["totais"]["erro"]), (["Boa"], 7))
        self.assertNotIn("predecessoras", tarefas["Boa"])
        self.assertIn("99", resposta["linhas"][0]["avisos"][0])

    def test_ciclo_na_planilha_impede_a_importacao(self):
        ciclo = "ID;Tarefa;Predecessoras\n1;A;2\n2;B;1\n"
        previa = self.enviar(ciclo).json()
        self.assertIn("ciclo", previa["erro_geral"])
        self.assertEqual(self.enviar(ciclo, confirmar="1", revisao=previa["revisao"]).status_code, 400)

    def test_id_com_hifen_nao_vira_defasagem(self):
        tarefas, _ = self.importar("ID;Tarefa;Predecessoras\n3774-1;A;\n3774-2;B;3774-1\n3774-3;C;3774-1TT-2 dias\n")
        self.assertEqual(tarefas["B"]["predecessoras"], [tarefas["A"]["id"]])
        self.assertEqual(tarefas["C"]["tipos_vinculo"], {tarefas["A"]["id"]: {"tipo": "TT", "defasagem": -2}})

    def test_revisao_antiga_permissao_e_mapeamento(self):
        self.assertEqual(self.enviar(CASO, confirmar="1", revisao="99").status_code, 409)
        membro, fora = Client(), Client()
        membro.force_login(self.rui)
        fora.force_login(Pessoa.objects.create_user("fora@example.com", SENHA, first_name="Fora"))
        self.assertEqual(self.enviar(CASO, membro).status_code, 403)
        self.assertEqual(self.enviar(CASO, fora).status_code, 404)
        for mapa in ("x", '{"nome": 99}', '{"nome": true}', '{"nome": 0, "id": 0}', '{"outro": 1}'):
            self.assertEqual(self.enviar(CASO, mapa=mapa).status_code, 400, mapa)
        resposta = self.enviar("Coisa;Quando\nCorte;01/12/2026\n").json()
        self.assertTrue(resposta["erro_geral"])
        resposta = self.enviar("Coisa;Quando\nCorte;01/12/2026\n", mapa='{"nome": 0, "prazo": 1}').json()
        self.assertEqual(resposta["totais"]["nova"], 1)

    def test_duracao_zero_vira_marco_e_reimporta_igual(self):
        planilha = "ID;EAP;Tarefa;Início;Término;Duração;HH\n1;1;Pacote;01/01/2026;02/01/2026;;\n2;1.1;Corte;01/12/2026;02/12/2026;2;8\n3;1.2;Entrega;04/12/2026;;0;\n"
        tarefas, _ = self.importar(planilha)
        self.assertTrue(tarefas["Entrega"]["marco"])
        self.assertEqual((tarefas["Entrega"]["inicio"], tarefas["Entrega"]["fim"]), ("2026-12-04", "2026-12-04"))
        self.assertEqual((tarefas["Pacote"]["inicio"], tarefas["Pacote"]["fim"]), ("2026-12-01", "2026-12-04"))
        self.assertEqual(self.enviar(planilha).json()["totais"]["igual"], 3)
        tarefas, _ = self.importar(planilha.replace("04/12/2026;;0;", "04/12/2026;;2;"))
        self.assertNotIn("marco", tarefas["Entrega"])
        self.assertEqual(tarefas["Entrega"]["fim"], "2026-12-07")

    # ------------------------------------------------------------ mapear colunas e tratar as que já existem
    def enviar_opcoes(self, texto, nome="Lista de obras.csv", confirmar=False, **opcoes):
        dados = {k: json.dumps(v) if isinstance(v, dict) else v for k, v in opcoes.items()}
        dados["arquivo"] = SimpleUploadedFile(nome, texto.encode())
        if confirmar:
            self.quadro.refresh_from_db()
            dados |= {"confirmar": "1", "revisao": self.quadro.revisao}
        resposta = self.client.post(self.url, dados)
        self.quadro.refresh_from_db()
        return resposta.status_code, resposta.json()

    def tarefas(self):
        return self.quadro.documento["tarefas"]

    def test_analise_sugere_tipos_e_destino(self):
        _, r = self.enviar_opcoes("Tarefa;Custo;Entrega;Setor;Código;Pronto\n" + "\n".join(
            f"T{i};{i},5;0{i}/03/2027;{'Norte' if i % 2 else 'Sul'};00{i};Sim" for i in range(1, 9)), analisar="1")
        self.assertEqual(r["tipos"], ["texto", "numero", "prazo", "lista", "texto", "check"])
        self.assertEqual((r["linhas"], r["novo_grupo"], r["amostras"][1]), ([], "Lista de obras", ["1,5", "2,5", "3,5"]))

    def test_cria_colunas_novas_no_grupo_novo(self):
        texto = "Tarefa;Custo;Setor\nCorte;47%;Norte\nSolda;12%;Sul\n"
        novas = {"1": "numero", "2": "lista"}
        self.assertEqual(self.enviar_opcoes(texto, novas=novas, destino="novo")[1]["totais"]["nova"], 2)
        self.assertNotIn("layout", self.quadro.documento)  # a prévia não grava
        status, r = self.enviar_opcoes(texto, novas=novas, destino="novo", chave="auto", confirmar=True)
        self.assertEqual((status, r["chave"]), (201, "nome"), r)
        custo, setor = self.quadro.documento["layout"]["colunas"][-2:]
        self.assertEqual((custo["nome"], custo["unidade"], setor["opcoes"]), ("Custo", "%", ["Norte", "Sul"]))
        grupo = self.quadro.documento["grupos"][-1]
        self.assertEqual((grupo["nome"], {t["grupo"] for t in self.tarefas()[-2:]}), ("Lista de obras", {grupo["id"]}))
        self.assertEqual(self.tarefas()[-2]["campos"][custo["id"]], "47")
        for ruim in ({"9": "texto"}, {"1": "formula"}, {"0": "texto"}):
            self.assertEqual(self.enviar_opcoes(texto, novas=ruim)[0], 400)

    def test_pular_atualizar_e_adicionar_pelo_nome(self):
        gravou, _ = self.enviar_opcoes("Tarefa;Prazo\nCorte;01/03/2027\n", confirmar=True, chave="nome")
        self.assertEqual(gravou, 201)
        total, texto = len(self.tarefas()), "Tarefa;Prazo\ncorte;05/03/2027\nPintura;06/03/2027\n"
        self.assertEqual(self.enviar_opcoes(texto, chave="nome", modo="pular")[1]["totais"], {"nova": 1, "atualizar": 0, "igual": 0, "erro": 0, "pular": 1})
        self.assertEqual(self.enviar_opcoes(texto, chave="nome", modo="novas")[1]["totais"]["nova"], 2)
        # destino "novo": a tarefa que já existe é achada em qualquer grupo e continua no dela
        _, r = self.enviar_opcoes(texto, chave="nome", modo="atualizar", destino="novo", confirmar=True)
        self.assertEqual((r["totais"]["atualizar"], r["totais"]["nova"], len(self.tarefas())), (1, 1, total + 1))
        corte = next(t for t in self.tarefas() if t["nome"].lower() == "corte")
        self.assertEqual((corte["prazo"], corte["grupo"]), ("2027-03-05", self.quadro.documento["grupos"][0]["id"]))
        self.enviar_opcoes(texto, chave="nome", modo="novas", confirmar=True)
        self.assertEqual(sum(t["nome"].lower() == "corte" for t in self.tarefas()), 2)
        _, r = self.enviar_opcoes(texto, chave="nome", modo="atualizar")
        self.assertIn("2 tarefas do quadro têm este nome", r["linhas"][0]["erros"][0])

    def test_reconhece_por_coluna_do_quadro_e_sem_o_nome(self):
        texto = "Tarefa;Custo;Lote\nCorte;12,5;A-1\nSolda;30;A-2\n"
        self.enviar_opcoes(texto, novas={"1": "numero", "2": "texto"}, chave="nome", confirmar=True)
        custo, lote = (c["id"] for c in self.quadro.documento["layout"]["colunas"][-2:])
        _, r = self.enviar_opcoes("Custo;Lote\n99;a-1\n5;A-9\n", chave=f"col:{lote}", modo="atualizar", confirmar=True)
        self.assertEqual((r["totais"]["atualizar"], r["totais"]["erro"]), (1, 1))  # sem nome, a que não existe fica de fora
        self.assertEqual(next(t for t in self.tarefas() if t["nome"] == "Corte")["campos"][custo], "99")
        _, r = self.enviar_opcoes("Tarefa;Custo\nOutro nome;99,0\n", chave=f"col:{custo}")
        self.assertEqual(r["totais"]["atualizar"], 1)

    def test_planilha_exportada_volta_pelo_id_da_tarefa(self):
        self.enviar_opcoes("EAP;Tarefa;Início;Término;Avanço\n1;Projeto;;;\n1.1;Corte;01/03/2027;05/03/2027;50%\n", chave="eap", confirmar=True)
        pai, filha = self.tarefas()[-2:]
        # só a filha saiu no filtro: continua dentro da principal, e a principal não ganha datas próprias
        exportada = f"EAP;Tarefa;Avanço;ID da tarefa\n1.1;Corte novo;50%;{filha['id']}\n"
        _, r = self.enviar_opcoes(exportada, confirmar=True, chave="tarefa")
        self.assertEqual((r["chave"], r["totais"]["atualizar"]), ("tarefa", 1))
        nova = next(t for t in self.tarefas() if t["id"] == filha["id"])
        self.assertEqual((nova["nome"], nova["pai"], nova["ref_externa"]), ("Corte novo", pai["id"], "eap:1.1"))
        inteira = f"EAP;Tarefa;Início;Término;Avanço;ID da tarefa\n1;Projeto;01/03/2027;05/03/2027;50%;{pai['id']}\n1.1;Corte novo;01/03/2027;05/03/2027;50%;{filha['id']}\n"
        self.assertEqual(self.enviar_opcoes(inteira, chave="tarefa")[1]["totais"]["igual"], 2)

    def test_avanco_que_vem_da_situacao_nao_conta_como_mudanca(self):
        self.enviar_opcoes("Tarefa;Status\nPronta;Feito\nNova;Não iniciado\n", chave="nome", confirmar=True)
        r = self.enviar_opcoes("Tarefa;Status;% real\nPronta;Feito;100%\nNova;Não iniciado;0%\n", chave="nome")[1]
        self.assertEqual(r["totais"]["igual"], 2)
        r = self.enviar_opcoes("Tarefa;Status;% real\nNova;Em andamento;40%\n", chave="nome", confirmar=True)[1]
        self.assertEqual((r["totais"]["atualizar"], self.tarefas()[-1]["avanco"]), (1, 40))

    def test_opcoes_invalidas(self):
        for opcoes in ({"modo": "apagar"}, {"chave": "col:x"}, {"destino": "outro"}):
            self.assertEqual(self.enviar_opcoes("Tarefa\nA\n", **opcoes)[0], 400, opcoes)
        self.assertEqual(self.enviar_opcoes("Tarefa\nA\n", destino="grupo:nada")[0], 409)

    def test_copia_por_email_vai_so_para_a_propria_pessoa(self):
        url, planilha = reverse("api_enviar_planilha", args=[self.quadro.id]), xlsx([["Tarefa"], ["A"]])
        enviar = lambda conteudo: self.client.post(url, {"arquivo": SimpleUploadedFile("a.xlsx", conteudo), "para": "outra@exemplo.com"})
        with override_settings(EMAIL_ATIVO=False):
            self.assertEqual(enviar(planilha).status_code, 503)
        with override_settings(EMAIL_ATIVO=True), patch("orbita.correio.em_segundo_plano") as envio:
            self.assertEqual(enviar(b"texto").status_code, 400)
            self.assertEqual(enviar(planilha).status_code, 202)
            mensagem = envio.call_args.args[0]
            self.assertEqual((mensagem.to, mensagem.attachments[0][1]), ([self.dono.email], planilha))
            self.client.logout()
            self.assertEqual(enviar(planilha).status_code, 401)
