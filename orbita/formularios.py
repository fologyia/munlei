"""Formulários do quadro: a pessoa monta as perguntas, manda o link, e cada resposta vira uma tarefa.

Cada pergunta grava numa coluna. O link traz um código que não se adivinha e pode ser trocado; aberto a qualquer pessoa ou
só a quem vê o quadro. A página de resposta mostra apenas o que o formulário pergunta: nunca o nome do quadro, as tarefas
ou as pessoas da equipe.

Uma pergunta pode aparecer só conforme a resposta de outra que vem antes: {"quando": {"campo", "valores"}}. A página esconde
as que não valem; quem decide o que é obrigatório e o que se grava é o servidor.
"""
import json
import logging
import re
from secrets import token_urlsafe
from uuid import uuid4

from django import forms
from django.conf import settings
from django.contrib.auth.models import AnonymousUser
from django.contrib.auth.views import redirect_to_login
from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Count, Max
from django.http import Http404, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.clickjacking import xframe_options_exempt
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from .acesso import nivel_no_quadro
from .arquivos import TIPOS_MIME, conferir_arquivo, registrar_arquivo
from .auditoria import Acao, Objeto, Sistema, registrar
from .automacoes import nomes_da_equipe, quem_recebe
from .avisos import aviso
from .documentos import validar_documento
from .limites import DIA, HORA, permitido
from .models import ArquivoQuadro, Equipe, Formulario, Notificacao, Quadro
from .planilhas import ler_numero
from .quadros import salvar_documento
from .regras import opcoes_da_coluna
from .seguranca import ip_cliente
from .status import ao_nascer
from .uploads import remover_do_armazenamento
from .validacao import texto
from .views import api_login, contexto_equipe, equipe_do_usuario, ler_json

log = logging.getLogger("orbita.formularios")
FORMULARIO = Sistema("Formulário")
# coluna do quadro → como se responde
RESPOSTAS = {
    "texto": "texto", "longo": "longo", "numero": "numero", "prazo": "data", "prioridade": "opcao", "status": "opcao", "lista": "opcao",
    "tags": "opcoes", "check": "check", "avaliacao": "nota", "telefone": "telefone", "email": "email", "hora": "hora", "local": "local", "link": "link",
}
# perguntas que criam a coluna ao salvar
NOVAS = {"texto": "Texto curto", "longo": "Texto longo", "lista": "Lista de opções", "tags": "Várias opções", "numero": "Número", "prazo": "Data",
         "check": "Caixa de confirmação", "email": "E-mail", "telefone": "Telefone", "avaliacao": "Nota de 1 a 5"}
MAX_PERGUNTAS, MAX_ANEXOS, MAX_OPCOES = 40, 5, 80
POR_PESSOA, POR_DIA, MB_POR_DIA = 30, 500, 500  # envios por endereço por hora, e envios e anexos (MB) por formulário por dia
FECHADO = "Este formulário não está recebendo respostas."
AUSENTE = "Este formulário não existe ou o link foi trocado. Peça o endereço atual a quem enviou."
CHEIO = "Este formulário recebeu respostas demais agora. Tente de novo mais tarde."


# ---------------------------------------------------------------- o que se pode perguntar
def perguntaveis(documento):
    """{campo: {nome, resposta, opcoes}}. O nome da tarefa e os arquivos existem em todo quadro; pessoas ficam de fora de propósito."""
    saida = {"nome": {"nome": "Nome da tarefa", "resposta": "nome"}, "prazo": {"nome": "Prazo", "resposta": "data"},
             "arquivos": {"nome": "Arquivos", "resposta": "arquivos"}}
    for coluna in documento.get("layout", {}).get("colunas", ()):
        if coluna["id"] in saida:
            saida[coluna["id"]]["nome"] = coluna["nome"]
        elif coluna["id"] != "status" and (resposta := RESPOSTAS.get(coluna["tipo"])):
            opcoes = [[valor, nome] for valor, nome, _ in opcoes_da_coluna(coluna)] if resposta == "opcao" else []
            if resposta == "opcoes":
                opcoes = [[nome, nome] for nome in coluna.get("opcoes", ())]
            saida[coluna["id"]] = {"nome": coluna["nome"], "resposta": resposta, "opcoes": opcoes}
    return saida


def respostas_possiveis(campo):
    """As respostas que podem decidir se outra pergunta aparece; vazio para o que se escreve."""
    if campo["resposta"] in ("opcao", "opcoes"):
        return [valor for valor, _ in campo.get("opcoes", ()) if valor]
    return {"check": ["sim", "nao"], "nota": list("12345")}.get(campo["resposta"], [])


def com_condicoes(perguntas, existentes):
    """As perguntas que ainda têm coluna, na ordem. A condição que perdeu a pergunta ou todas as opções sai: na dúvida, mostra."""
    prontas, antes = [], set()
    for pergunta in perguntas:
        if pergunta["campo"] not in existentes:
            continue
        pergunta, quando = pergunta.copy(), pergunta.get("quando")
        pergunta.pop("quando", None)
        if quando and quando["campo"] in antes:
            possiveis = respostas_possiveis(existentes[quando["campo"]])
            if valores := [v for v in quando["valores"] if v in possiveis]:
                pergunta["quando"] = {"campo": quando["campo"], "valores": valores}
        antes.add(pergunta["campo"])
        prontas.append(pergunta)
    return prontas


def achar_aba(documento, aba):
    return next((a for a in documento.get("layout", {}).get("abas", ()) if a["id"] == aba and a["tipo"] == "formulario"), None)


def inicial(documento, aba):
    """O formulário ainda não salvo, para a pessoa partir de algo pronto."""
    nome = (achar_aba(documento, aba) or {}).get("nome", "Formulário")
    return {
        "titulo": nome if nome != "Formulário" else "Novo pedido", "descricao": "", "grupo": documento["grupos"][0]["id"],
        "perguntas": [{"campo": "nome", "rotulo": "O que você precisa?", "ajuda": "", "obrigatoria": True},
                      {"campo": "prazo", "rotulo": "Para quando?", "ajuda": "", "obrigatoria": False}],
        "final": "", "avisar": True, "incorporar": False,
    }


# ---------------------------------------------------------------- salvar a configuração
def livre(valor, limite, nome):
    """Texto que pode ficar vazio."""
    return texto(valor, limite, nome) if isinstance(valor, str) and valor.strip() else ""


def criar_colunas(documento, perguntas):
    """As perguntas novas viram colunas do quadro. Devolve o documento e as perguntas já com o id da coluna."""
    colunas, saida = [], []
    for pergunta in perguntas:
        if isinstance(pergunta, dict) and isinstance(pergunta.get("nova"), dict):
            nova = pergunta["nova"]
            if nova.get("tipo") not in NOVAS:
                raise ValidationError("Escolha um tipo de resposta da lista.")
            coluna = {"id": f"c{uuid4().hex[:12]}", "tipo": nova["tipo"], "nome": texto(pergunta.get("rotulo"), 200, "Pergunta")[:80].strip()}
            if nova["tipo"] in ("lista", "tags"):
                opcoes = nova.get("opcoes")
                if not isinstance(opcoes, list) or not opcoes or len(opcoes) > MAX_OPCOES:
                    raise ValidationError(f"Escreva de 1 a {MAX_OPCOES} opções para “{coluna['nome']}”, uma por linha.")
                coluna["opcoes"] = list(dict.fromkeys(texto(opcao, 80, "Opção") for opcao in opcoes))
                if nova["tipo"] == "tags" and any("," in opcao for opcao in coluna["opcoes"]):
                    raise ValidationError("Em “Várias opções”, não use vírgula dentro de uma opção.")
            colunas.append(coluna)
            pergunta = pergunta | {"campo": coluna["id"]}
        saida.append(pergunta)
    if colunas:
        layout = documento["layout"]
        documento = documento | {"layout": layout | {"colunas": [*layout["colunas"], *colunas]}}
    return documento, saida


def condicao(quando, pergunta, anteriores, existentes):
    """{"pergunta": posição, "valores"} → {"campo", "valores"}. A posição serve também para a pergunta que acabou de ganhar a coluna."""
    onde, valores = (quando.get("pergunta"), quando.get("valores")) if isinstance(quando, dict) else (None, None)
    if pergunta["campo"] == "nome":
        raise ValidationError("A pergunta que dá nome à tarefa aparece sempre.")
    if type(onde) is not int or not 0 <= onde < len(anteriores):
        raise ValidationError(f"“{pergunta['rotulo']}” só pode depender de uma pergunta que vem antes dela.")
    possiveis = respostas_possiveis(existentes[anteriores[onde]])
    if not possiveis:
        raise ValidationError(f"“{pergunta['rotulo']}” precisa depender de uma pergunta com opções para escolher.")
    if not isinstance(valores, list) or not any(v in possiveis for v in valores):
        raise ValidationError(f"Marque com qual resposta a pergunta “{pergunta['rotulo']}” aparece.")
    return {"campo": anteriores[onde], "valores": [v for v in possiveis if v in valores]}


def conferir(dados, perguntas, documento):
    if not perguntas or len(perguntas) > MAX_PERGUNTAS:
        raise ValidationError(f"Use de 1 a {MAX_PERGUNTAS} perguntas.")
    existentes, vistos, prontas = perguntaveis(documento), [], []
    for pergunta in perguntas:
        campo = pergunta.get("campo") if isinstance(pergunta, dict) else None
        if not isinstance(campo, str) or campo not in existentes:
            raise ValidationError("Uma pergunta usa uma coluna que não existe mais no quadro.")
        if campo in vistos:
            raise ValidationError(f"Use a coluna {existentes[campo]['nome']} em uma pergunta só.")
        pronta = {"campo": campo, "rotulo": texto(pergunta.get("rotulo"), 200, "Pergunta"), "ajuda": livre(pergunta.get("ajuda"), 300, "Explicação"),
                  "obrigatoria": campo == "nome" or pergunta.get("obrigatoria") is True}
        if pergunta.get("quando"):
            pronta["quando"] = condicao(pergunta["quando"], pronta, vistos, existentes)
        vistos.append(campo)
        prontas.append(pronta)
    if "nome" not in vistos:
        raise ValidationError("Mantenha a pergunta que dá nome à tarefa.")
    if dados.get("grupo") not in [g["id"] for g in documento["grupos"]]:
        raise ValidationError("Escolha o grupo que recebe as respostas.")
    return {"titulo": texto(dados.get("titulo"), 120, "Título"), "descricao": livre(dados.get("descricao"), 1000, "Descrição"), "grupo": dados["grupo"],
            "perguntas": prontas, "final": livre(dados.get("final"), 500, "Mensagem final"), "avisar": dados.get("avisar") is True}


def incorpora(formulario):
    """Outros sites podem mostrar o formulário dentro da página deles."""
    return formulario.publico and formulario.config.get("incorporar") is True


def situacao(formulario):
    if not formulario.aberto:
        return "Fechado"
    aberto = "Aberto a qualquer pessoa com o link" if formulario.publico else "Aberto a quem vê o quadro"
    return aberto + (" e dentro de outros sites" if incorpora(formulario) else "")


def mudar(quadro, aba, autor, dados):
    """{"acao": "salvar", "config", "publico", "aberto"} | {"acao": "abrir", "aberto"} | {"acao": "trocar_link"}."""
    if not achar_aba(quadro.documento, aba):
        raise ValidationError("Esta visualização não existe mais no quadro.")
    formulario, acao = quadro.formularios.filter(aba=aba).first(), dados.get("acao")
    antes = {"situacao": situacao(formulario)} if formulario else {}
    if acao == "salvar" and isinstance(dados.get("config"), dict) and type(dados.get("publico")) is bool and type(dados.get("aberto")) is bool:
        pedidas = dados["config"].get("perguntas")
        documento, perguntas = criar_colunas(quadro.documento, pedidas if isinstance(pedidas, list) else [])
        config = conferir(dados["config"], perguntas, documento) | {"incorporar": dados["publico"] and dados["config"].get("incorporar") is True}
        if documento is not quadro.documento:
            nomes = nomes_da_equipe(quadro.equipe)
            documento = validar_documento(documento, set(nomes), preservar_vinculos_de=quadro.documento)
            salvar_documento(quadro, documento, autor, nomes)
        novo = formulario is None
        formulario = formulario or Formulario(quadro=quadro, aba=aba, token=token_urlsafe(24), criado_por=autor)
        formulario.config, formulario.publico, formulario.aberto = config, dados["publico"], dados["aberto"]
        formulario.save()
        registrar(quadro.equipe, autor, Acao.CRIACAO if novo else Acao.ALTERACAO, Objeto.CONFIG, formulario.id, f"Formulário: {config['titulo']}",
                  antes=antes, depois={"situacao": situacao(formulario)}, quadro=quadro)
        return
    if not formulario or acao not in ("abrir", "trocar_link") or (acao == "abrir" and type(dados.get("aberto")) is not bool):
        raise ValidationError("A mudança enviada é inválida.")
    if acao == "abrir":
        formulario.aberto, depois = dados["aberto"], {}
    else:
        formulario.token, depois = token_urlsafe(24), {"descricao": "Link trocado: o endereço antigo parou de funcionar"}
    formulario.save(update_fields=["aberto", "token"])
    registrar(quadro.equipe, autor, Acao.ALTERACAO, Objeto.CONFIG, formulario.id, f"Formulário: {formulario.config['titulo']}",
              antes=antes, depois={"situacao": situacao(formulario)} | depois, quadro=quadro)


def retrato(quadro, aba, planeja):
    formulario = quadro.formularios.filter(aba=aba).annotate(respostas=Count("envios"), ultima=Max("envios__em")).first()
    link = reverse("responder", args=[formulario.token]) if formulario and (formulario.aberto or planeja) else ""
    if not planeja:
        return {"planeja": False, "aberto": bool(link), "link": link, "titulo": formulario.config["titulo"] if link else ""}
    config = formulario.config if formulario else inicial(quadro.documento, aba)
    campos = perguntaveis(quadro.documento)
    return {
        "planeja": True, "existe": bool(formulario), "aberto": bool(formulario and formulario.aberto), "publico": formulario.publico if formulario else True,
        "link": link, "incorporado": reverse("responder_incorporado", args=[formulario.token]) if formulario and incorpora(formulario) else "", "respostas": formulario.respostas if formulario else 0, "ultima": formulario.ultima if formulario else None,
        # as perguntas de colunas que saíram do quadro não aparecem para quem responde nem para quem edita
        "config": config | {"perguntas": com_condicoes(config["perguntas"], campos)},
        "campos": [{"id": chave, "decide": respostas_possiveis(campo)} | campo for chave, campo in campos.items()], "grupos": [[g["id"], g["nome"]] for g in quadro.documento["grupos"]],
        "novas": list(NOVAS.items()), "max_anexos": MAX_ANEXOS,
    }


@never_cache
@require_http_methods(["GET", "POST"])
def api_formulario(request, quadro_id, aba):
    if not request.user.is_authenticated:
        return api_login()
    base = get_object_or_404(Quadro.objects.para(request.user).only("equipe_id"), id=quadro_id)
    muda = request.method == "POST"
    try:
        with transaction.atomic():
            equipe = equipe_do_usuario(request.user, base.equipe_id, planejador=muda, bloquear=muda)
            quadro = get_object_or_404(equipe.quadros, id=quadro_id)
            if muda:
                mudar(quadro, aba, request.user, ler_json(request))
            return JsonResponse(retrato(quadro, aba, contexto_equipe(request, equipe)["planejador"]))
    except ValidationError as erro:
        return JsonResponse({"erro": erro.messages[0]}, status=400)


def copiar_formularios(origem, destino, autor):
    """A cópia do quadro leva os formulários fechados e com outro link: o original continua recebendo no quadro dele."""
    Formulario.objects.bulk_create(
        Formulario(quadro=destino, aba=f.aba, token=token_urlsafe(24), aberto=False, publico=f.publico, config=f.config, criado_por=autor)
        for f in origem.formularios.all())


# ---------------------------------------------------------------- quem responde
class Numero(forms.CharField):
    def clean(self, valor):
        valor = super().clean(valor)
        if not valor:
            return ""
        try:
            numero = ler_numero(valor)
        except ValidationError:
            raise ValidationError("Escreva só o número, como 1.500 ou 2,5.") from None
        if abs(numero) >= 10 ** 15:
            raise ValidationError("Este número é grande demais.")
        saida = format(numero, "f")
        return saida.rstrip("0").rstrip(".") if "." in saida else saida


class Telefone(forms.CharField):
    FORMATO = re.compile(r"[+(\d][\d\s().\-/]*(?:\s*(?:ramal|r\.?)\s*\d{1,6})?", re.I)  # a mesma regra de colunas-extras.js

    def clean(self, valor):
        valor = super().clean(valor)
        if valor and (not self.FORMATO.fullmatch(valor) or len(re.sub(r"\D", "", valor)) < 8):
            raise ValidationError("Confira o telefone, com DDD.")
        return valor


class Link(forms.CharField):
    def clean(self, valor):
        valor = super().clean(valor)
        if not valor:
            return ""
        if not re.match(r"https?://", valor, re.I):
            valor = f"https://{valor}"
        return forms.URLField(max_length=2000, assume_scheme="https", error_messages={"invalid": "Informe um endereço, como empresa.com/arquivo."}).clean(valor)


class VariosArquivos(forms.FileInput):
    allow_multiple_selected = True


class Arquivos(forms.FileField):
    """Até MAX_ANEXOS arquivos, com a mesma conferência dos anexos do quadro. O valor limpo traz (arquivo, dados)."""

    def __init__(self, **extra):
        super().__init__(widget=VariosArquivos(attrs={"accept": ",".join("." + extensao for extensao in TIPOS_MIME)}), **extra)

    def clean(self, enviados, inicial=None):
        enviados = [e for e in enviados or [] if e]
        if not enviados:
            super().clean(None, inicial)
            return []
        if len(enviados) > MAX_ANEXOS:
            raise ValidationError(f"Envie até {MAX_ANEXOS} arquivos.")
        prontos = []
        for enviado in enviados:
            try:
                prontos.append((enviado, conferir_arquivo(super().clean(enviado, inicial))))
            except ValidationError as erro:
                raise ValidationError(f"{enviado.name[:80]}: {erro.messages[0]}") from None
        return prontos


def campo_da_resposta(tipo, opcoes, **geral):
    escolha = [(valor, nome) for valor, nome in opcoes or () if valor]
    curto = {"max_length": 300, "widget": forms.TextInput(attrs={"autocomplete": "off"})}
    match tipo:
        case "nome":
            return forms.CharField(max_length=120, widget=forms.TextInput(attrs={"autocomplete": "off"}), **geral)
        case "longo":
            return forms.CharField(max_length=4000, widget=forms.Textarea(attrs={"rows": 5}), **geral)
        case "numero":
            return Numero(max_length=40, widget=forms.TextInput(attrs={"inputmode": "decimal", "autocomplete": "off"}), **geral)
        case "data":
            return forms.DateField(widget=forms.DateInput(format="%Y-%m-%d", attrs={"type": "date", "max": "2999-12-31"}), input_formats=["%Y-%m-%d"], **geral)
        case "hora":
            return forms.TimeField(widget=forms.TimeInput(format="%H:%M", attrs={"type": "time"}), input_formats=["%H:%M"], **geral)
        case "opcao" if len(escolha) <= 6:
            return forms.ChoiceField(choices=escolha, widget=forms.RadioSelect, **geral)
        case "opcao":
            return forms.ChoiceField(choices=[("", "Escolha…"), *escolha], **geral)
        case "opcoes" if escolha:
            return forms.MultipleChoiceField(choices=escolha, widget=forms.CheckboxSelectMultiple, **geral)
        case "nota":
            return forms.ChoiceField(choices=[(str(n), str(n)) for n in range(1, 6)], widget=forms.RadioSelect, **geral)
        case "check":
            return forms.BooleanField(**geral)
        case "email":
            return forms.EmailField(max_length=254, widget=forms.EmailInput(attrs={"autocomplete": "email"}), error_messages={"invalid": "Confira o e-mail, como nome@empresa.com."}, **geral)
        case "telefone":
            return Telefone(max_length=60, widget=forms.TextInput(attrs={"type": "tel", "autocomplete": "tel"}), **geral)
        case "link":
            return Link(max_length=2000, widget=forms.TextInput(attrs={"inputmode": "url", "placeholder": "https://", "autocomplete": "off"}), **geral)
        case "arquivos":
            return Arquivos(**geral)
    return forms.CharField(**(curto | geral))


class Resposta(forms.Form):
    """As perguntas de um formulário. Cada campo se chama p_<coluna>; `site` é a armadilha: só robôs preenchem."""
    use_required_attribute = True
    operacao = forms.UUIDField(widget=forms.HiddenInput)
    site = forms.CharField(required=False, max_length=200, widget=forms.TextInput(attrs={"autocomplete": "off", "tabindex": "-1"}))

    def __init__(self, *args, config, documento, **extra):
        super().__init__(*args, label_suffix="", auto_id="%s", **extra)
        existentes = perguntaveis(documento)
        self.perguntas, self.condicoes, self.ocultas = {}, {}, set()
        for pergunta in com_condicoes(config["perguntas"], existentes):
            existente, chave = existentes[pergunta["campo"]], f"p_{pergunta['campo']}"
            campo = campo_da_resposta(existente["resposta"], existente.get("opcoes"), label=pergunta["rotulo"], help_text=pergunta["ajuda"], required=pergunta["obrigatoria"])
            campo.error_messages |= {"required": "Responda a esta pergunta.", "invalid_choice": "Escolha uma das opções."}
            self.fields[chave] = campo
            self.perguntas[chave] = existente["resposta"]
            if quando := pergunta.get("quando"):
                nomes = dict(existentes[quando["campo"]].get("opcoes") or ()) | {"sim": "Sim", "nao": "Não"}
                self.condicoes[chave] = {
                    "de": f"p_{quando['campo']}", "valores": quando["valores"], "pergunta": self.fields[f"p_{quando['campo']}"].label,
                    "respostas": " ou ".join(nomes.get(v, v) for v in quando["valores"]), "exige": campo.widget.use_required_attribute("") and campo.required,
                }
                # sem o JavaScript a pergunta aparece sempre: o navegador não pode exigir uma resposta que não cabe
                campo.widget.use_required_attribute = lambda inicial: False

    def quais_ocultas(self):
        """As perguntas que não valem para o que foi respondido; quem depende de uma oculta também se oculta."""
        ocultas = set()
        for chave, quando in self.condicoes.items():
            de, tipo = quando["de"], self.perguntas[quando["de"]]
            valor = self.fields[de].widget.value_from_datadict(self.data, self.files, self.add_prefix(de))
            respostas = ("sim" if valor else "nao",) if tipo == "check" else valor if isinstance(valor, list) else (valor,)
            if de in ocultas or not any(v in quando["valores"] for v in respostas):
                ocultas.add(chave)
        return ocultas

    def full_clean(self):
        """O que está oculto não é exigido nem conferido, e o que veio nele se perde."""
        todos = self.fields
        self.ocultas = self.quais_ocultas() if self.is_bound else set()
        self.fields = {chave: campo for chave, campo in todos.items() if chave not in self.ocultas}
        try:
            super().full_clean()
        finally:
            self.fields = todos

    @property
    def em_ordem(self):
        for chave, tipo in self.perguntas.items():
            campo = self[chave]
            yield {"campo": campo, "tipo": tipo, "varios": campo.use_fieldset, "quando": self.condicoes.get(chave)}

    def valores(self):
        """({campo: texto da célula}, arquivos)."""
        saida, arquivos = {}, []
        for chave, tipo in self.perguntas.items():
            if chave in self.ocultas:
                continue
            valor = self.cleaned_data[chave]
            if tipo == "arquivos":
                arquivos = valor
                continue
            if tipo == "check":
                valor = "sim" if valor else ""
            elif tipo == "opcoes" and isinstance(valor, list):
                valor = ", ".join(valor)
            elif tipo == "data":
                valor = valor.isoformat() if valor else ""
            elif tipo == "hora":
                valor = valor.strftime("%H:%M") if valor else ""
            if valor:
                saida[chave.removeprefix("p_")] = valor.replace("\r\n", "\n")
        return saida, arquivos


def recebe(formulario):
    quadro = formulario.quadro
    return (formulario.aberto and quadro.estado == Quadro.Estado.ATIVO and not quadro.modelo_quadro
            and quadro.equipe.estado == Equipe.Estado.ATIVA and achar_aba(quadro.documento, formulario.aba) is not None)


def criar_tarefa(formulario, form, autor):
    """Grava a resposta: a tarefa, os anexos e o aviso, tudo ou nada. Repetir o mesmo envio não cria outra tarefa."""
    valores, enviados = form.valores()
    guardados, pronto, tarefa_id = [], False, uuid4().hex
    try:
        for enviado, dados in enviados:  # antes da trava: gravar o arquivo pode demorar
            arquivo = ArquivoQuadro(quadro_id=formulario.quadro_id, tarefa_id=tarefa_id, tarefa_nome=valores["nome"], tamanho=enviado.size,
                                    enviado_por=None if autor is FORMULARIO else autor, autor_nome=autor.first_name, **dados)
            guardados.append(arquivo)
            arquivo.conteudo.save(f"{formulario.quadro_id}/{uuid4().hex}.{arquivo.extensao}", enviado, save=False)
        with transaction.atomic():
            equipe = Equipe.objects.select_for_update().get(id=formulario.quadro.equipe_id)
            formulario = Formulario.objects.select_related("quadro__equipe").get(id=formulario.id)
            if formulario.envios.filter(chave=form.cleaned_data["operacao"]).exists():
                return
            if not recebe(formulario):
                raise ValidationError(FECHADO)
            quadro = formulario.quadro
            quadro.equipe = equipe
            documento, grupos = quadro.documento, [g["id"] for g in quadro.documento["grupos"]]
            status, campos = ao_nascer(documento)
            grupo = formulario.config["grupo"]
            tarefa = {"id": tarefa_id, "grupo": grupo if grupo in grupos else grupos[0], "nome": valores.pop("nome"), "pessoa": "", "status": status,
                      "inicio": "", "fim": "", "prazo": valores.pop("prazo", ""), "campos": campos | valores}
            novo, nomes = documento | {"tarefas": [*documento["tarefas"], tarefa]}, nomes_da_equipe(equipe)
            if len(json.dumps(novo)) > settings.DATA_UPLOAD_MAX_MEMORY_SIZE:
                log.warning("O quadro %s chegou ao limite e o formulário %s não recebe mais respostas.", quadro.id, formulario.id)
                raise ValidationError(FECHADO)
            # comparado com ele mesmo: um pedido que chega não pode se perder pelo limite de cartões do Kanban
            salvar_documento(quadro, validar_documento(novo, set(nomes), preservar_vinculos_de=novo), autor, nomes)
            for arquivo in guardados:
                arquivo.quadro = quadro
                arquivo.save()
                registrar_arquivo(quadro, autor, Acao.CRIACAO, arquivo)
            formulario.envios.create(chave=form.cleaned_data["operacao"], tarefa=tarefa_id)
            if formulario.config["avisar"]:
                membros, planejam = quem_recebe(quadro)
                mensagem = f"Nova resposta em «{formulario.config['titulo']}»: {tarefa['nome']}"[:254]
                Notificacao.objects.bulk_create(
                    aviso(membros[p].id, quadro.id, tarefa_id, Notificacao.Tipo.FORMULARIO, str(uuid4()), mensagem) for p in planejam if p != str(autor.id))
        pronto = True
    finally:
        if not pronto:
            for arquivo in guardados:
                if arquivo.conteudo.name:
                    remover_do_armazenamento(arquivo.conteudo.storage, arquivo.conteudo.name)


def cabe(request, formulario, form):
    """Limites de quem responde sem entrar no Órbita."""
    megas = sum(-(-enviado.size // (1024 * 1024)) for enviado, _ in form.valores()[1])
    return (permitido("formulario-ip", ip_cliente(request), formulario.id, usos=POR_PESSOA, janela=HORA)
            and permitido("formulario", formulario.id, usos=POR_DIA, janela=DIA)
            and (not megas or permitido("formulario-mb", formulario.id, usos=MB_POR_DIA, janela=DIA, peso=megas)))


@never_cache
@require_http_methods(["GET", "POST"])
def responder(request, token):
    formulario = Formulario.objects.select_related("quadro__equipe").filter(token=token).first()
    dentro = bool(formulario and request.user.is_authenticated and nivel_no_quadro(request.user, formulario.quadro_id))
    if formulario and not formulario.publico and not request.user.is_authenticated:
        return redirect_to_login(request.get_full_path(), reverse("entrar"))
    if not formulario or not (formulario.publico or dentro):
        return render(request, "orbita/erro.html", {"mensagem": AUSENTE, "sem_volta": not request.user.is_authenticated}, status=404)
    return atender(request, formulario, dentro)


@never_cache
@csrf_exempt  # sem sessão nem permissão em jogo: quem responde por aqui é sempre anônimo, e o navegador nem manda os cookies
@xframe_options_exempt
@require_http_methods(["GET", "POST"])
def responder_incorporado(request, token):
    """O mesmo formulário dentro da página de outro site. Só vale para os abertos a qualquer pessoa em que isso foi permitido."""
    request.user = AnonymousUser()
    formulario = Formulario.objects.select_related("quadro__equipe").filter(token=token).first()
    if not formulario or not incorpora(formulario):
        return render(request, "orbita/erro.html", {"mensagem": AUSENTE, "sem_volta": True, "incorporado": True}, status=404)
    return atender(request, formulario, dentro=False, incorporado=True)


def atender(request, formulario, dentro, incorporado=False):
    if not recebe(formulario):
        return render(request, "orbita/erro.html", {"mensagem": FECHADO, "sem_volta": not request.user.is_authenticated, "incorporado": incorporado}, status=404)

    def pagina(form=None, erro="", status=200):
        return render(request, "orbita/responder.html", {
            "config": formulario.config, "form": form, "erro": erro, "enviado": form is None, "limite_mb": settings.LIMITE_ARQUIVO_BYTES // (1024 * 1024),
            "max_anexos": MAX_ANEXOS, "incorporado": incorporado,
        }, status=status)

    dados = {"config": formulario.config, "documento": formulario.quadro.documento}
    if request.method == "GET":
        return pagina() if "enviado" in request.GET else pagina(Resposta(initial={"operacao": uuid4()}, **dados))
    form = Resposta(request.POST, request.FILES, **dados)
    if getattr(request, "upload_excedeu_limite", False):
        return pagina(form, f"Os arquivos passam de {settings.LIMITE_ARQUIVO_BYTES // (1024 * 1024)} MB no total. Escolha arquivos menores.", 413)
    if not form.is_valid():
        if "operacao" in form.errors:
            raise Http404
        return pagina(form, "Confira as respostas marcadas abaixo.", 400)
    if form.cleaned_data["site"]:
        return redirect(f"{request.path}?enviado=1")  # um robô: responde como se tivesse dado certo
    if not dentro and not cabe(request, formulario, form):
        return pagina(form, CHEIO, 429)
    try:
        criar_tarefa(formulario, form, request.user if dentro else FORMULARIO)
    except ValidationError as erro:
        return pagina(form, erro.messages[0], 409)
    except OSError:
        log.exception("Falha ao guardar um anexo de formulário")
        return pagina(form, "Não foi possível guardar os arquivos agora. Tente de novo em alguns minutos.", 503)
    return redirect(f"{request.path}?enviado=1")
