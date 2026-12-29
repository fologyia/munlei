"""O que a IA pode ler e fazer no Órbita, sempre como a pessoa que pediu.

Cada ação passa pelas mesmas rotas que as telas usam (`Acoes.chamar`): o porteiro, o papel na área, as colunas restritas, os
limites do Kanban, as automações, os avisos e o histórico valem igual. Aqui só se traduz: nomes em ids, etiquetas em chaves,
datas e números no formato do quadro. O que falha vira `Recusa`, com um texto que o modelo entende e corrige.

Uma ação pode pedir confirmação (`confirma` devolve a pergunta) e pode deixar guardado como se desfaz (`feito(desfazer=…)`).
Ficam de fora, de propósito: pessoas, convites, acessos, senhas e a exclusão de áreas.
"""
import json
from collections import Counter
from copy import deepcopy
from datetime import date, timedelta
from uuid import UUID, uuid4

from django.core.exceptions import PermissionDenied, ValidationError
from django.http import Http404, HttpRequest, QueryDict
from django.urls import resolve, reverse
from django.utils import timezone
from django.utils.http import urlencode

from .acesso import Porteiro, nivel_no_quadro
from .afazeres import PRIORIDADES_DO_QUADRO, prazo_da_tarefa, retrato
from .auditoria import PELA_IA
from .automacoes import Vizinhos, em_palavras, nomes_da_equipe
from .avanco import avanco_da_tarefa, descendentes
from .documentos import CARGOS, CORES, minhas_tarefas, responsaveis_da_tarefa
from .entre_quadros import COLUNAS_PADRAO, colunas_de, opcoes_por_chave
from .models import Afazer, Equipe, Membro, Pendencia, Quadro
from .operacoes import CAMPOS, _ler
from .planilhas import ler_data, ler_numero, normalizar
from .regras import campos as campos_de_regra
from .regras import frase, validar
from .status import ao_nascer, encerrada, etiqueta, rotulos
from .validacao import data_opcional
from .views import PAPEIS_PLANEJAMENTO, vistas_por

MAX_LIDAS, MAX_NOTAS_LIDAS, MAX_CRIAR, MAX_MUDAR = 120, 20, 150, 300
MUITAS_MUDANCAS, MUITAS_CRIADAS = 20, 60  # daqui para cima, a pessoa confirma antes
CONFLITO = "O quadro mudou enquanto a ação era feita. Leia o quadro de novo e repita só o que ainda faltar."
PREENCHIVEIS = {"texto", "longo", "numero", "prazo", "semana", "prioridade", "status", "lista", "check", "tags", "avaliacao", "telefone", "email", "hora", "local"}
CRIAVEIS = {
    "texto": "Texto", "longo": "Texto longo", "numero": "Números", "prazo": "Data", "lista": "Lista", "prioridade": "Prioridade", "status": "Status",
    "check": "Caixa de seleção", "tags": "Etiquetas", "link": "Link", "telefone": "Telefone", "email": "E-mail", "hora": "Hora", "semana": "Semana",
    "avaliacao": "Avaliação", "local": "Local", "avanco": "% real", "previsto": "% previsto", "desvio": "Desvio", "farol": "Farol", "pendencias": "Pendências", "hh": "Horas planejadas",
    "peso": "Peso", "conclusao": "Conclusão", "depende": "Depende de",
}
PROPRIAS = {"avanco", "previsto", "desvio", "farol", "pendencias", "hh", "peso", "conclusao", "depende"}  # uma por quadro, com o tipo como id
VISOES = {"tabela": "Tabela", "kanban": "Kanban", "gantt": "Gantt", "calendario": "Calendário", "grafico": "Gráfico", "painel": "Painel", "farol": "Farol"}
PAGINAS = {
    "meu_to_do": ("Meu To Do", "afazeres"), "minhas_atividades": ("Minhas atividades", "minhas_atividades"), "carteira": ("Carteira", "carteira"),
    "calendario": ("Calendário", "calendario"), "capacidade": ("Capacidade", "capacidade"), "metricas": ("Métricas", "metricas"),
    "atividade": ("Atividade", "atividade"), "automacoes": ("Automações", "automacoes"), "area": ("Pessoas e quadros da área", "equipe"),
    "arquivados": ("Arquivados e lixeira", "biblioteca_quadros"),
}


class Recusa(Exception):
    """A ação não foi feita; o texto explica o motivo ao modelo, que corrige ou conta à pessoa."""


def plural(n, um, varios):
    return f"{n} {um if n == 1 else varios}"


def data_br(iso):
    return f"{iso[8:10]}/{iso[5:7]}/{iso[:4]}" if iso else "sem data"


def achar_nome(procurado, pares, o_que):
    """A chave de quem tem o nome pedido: igual, ou o único que começa com ele ou o contém. `pares`: [(chave, nome)]."""
    alvo = normalizar(procurado)
    if exata := [chave for chave, _ in pares if str(chave) == procurado]:
        return exata[0]
    for combina in (lambda n: n == alvo, lambda n: n.startswith(alvo + " "), lambda n: alvo in n):
        iguais = [chave for chave, nome in pares if alvo and combina(normalizar(nome))]
        if len(iguais) == 1:
            return iguais[0]
        if iguais:
            raise Recusa(f"Há mais de um resultado para “{procurado}” em {o_que}. Pergunte à pessoa qual é.")
    nomes = ", ".join(nome for _, nome in pares[:40]) or "nenhum"
    raise Recusa(f"“{procurado}” não existe em {o_que}. Opções: {nomes}.")


class Alvo:
    """Um quadro aberto pela IA: o documento e os nomes para traduzir."""

    def __init__(self, quadro, pessoas):
        self.quadro, self.doc, self.id = quadro, quadro.documento, str(quadro.id)
        self.pessoas = pessoas
        self.nomes = {p["id"]: p["nome"] for p in pessoas}
        self.por_id = {t["id"]: t for t in self.doc["tarefas"]}

    titulo = property(lambda self: self.doc["titulo"])
    url = property(lambda self: reverse("quadro", args=[self.quadro.id]))

    def url_tarefa(self, chave):
        return f"{self.url}?{urlencode({'tarefa': chave, 'aba': 'campos'})}"

    def url_pendencias(self, chave):
        return f"{self.url}?{urlencode({'pendencias': chave})}"

    def tarefa(self, chave):
        if chave in self.por_id:
            return self.por_id[chave]
        iguais = [t for t in self.doc["tarefas"] if normalizar(t["nome"]) == normalizar(chave or "")]
        if len(iguais) == 1:
            return iguais[0]
        raise Recusa(f"A tarefa “{chave}” não existe em «{self.titulo}». Use o id que ler_quadro ou buscar devolveu.")

    def tarefas(self, chaves):
        if not chaves:
            raise Recusa("Informe pelo menos uma tarefa.")
        return list({t["id"]: t for t in map(self.tarefa, chaves)}.values())

    def grupo(self, nome):
        return achar_nome(nome, [(g["id"], g["nome"]) for g in self.doc["grupos"]], "grupos do quadro")

    def coluna(self, nome):
        colunas = colunas_de(self.doc) or [{"id": i, "tipo": i, "nome": n} for i, n in COLUNAS_PADRAO]
        chave = achar_nome(nome, [(c["id"], c["nome"]) for c in colunas], "colunas do quadro")
        return next(c for c in colunas if c["id"] == chave)

    def status(self, nome):
        return achar_nome(nome, list(rotulos(self.doc).items()), "status do quadro")

    def valor(self, coluna, bruto):
        """O texto que a célula guarda, no formato do tipo da coluna."""
        tipo, valor = coluna["tipo"], str(bruto).strip()
        if tipo not in PREENCHIVEIS or coluna["id"] in ("status", "prazo"):
            raise Recusa(f"A coluna {coluna['nome']} não é preenchida por aqui: use os campos próprios da tarefa ou peça para a pessoa preencher na tela.")
        if not valor:
            return ""
        try:
            if tipo == "numero":
                return f"{ler_numero(valor):f}"
            if tipo == "prazo":
                return ler_data(valor).isoformat()
            if tipo == "semana":
                dia = ler_data(valor)
                return (dia - timedelta(days=dia.weekday())).isoformat()
        except ValidationError as erro:
            raise Recusa(f"{coluna['nome']}: {erro.messages[0]}.") from None
        if tipo in ("status", "prioridade"):
            return achar_nome(valor, list(opcoes_por_chave(coluna).items()), f"opções de {coluna['nome']}")
        if tipo == "lista":
            return achar_nome(valor, [(o, o) for o in coluna.get("opcoes", ())], f"opções de {coluna['nome']} (mudar_colunas acrescenta uma opção)")
        if tipo == "check":
            return "sim" if normalizar(valor) in ("sim", "s", "true", "1", "marcado") else ""
        if tipo == "avaliacao" and valor not in "12345":
            raise Recusa(f"{coluna['nome']}: use um número de 1 a 5.")
        return valor[:4000]


class Acoes:
    """As ferramentas de um pedido. `feitos` são os cartões que a conversa mostra."""

    def __init__(self, request):
        self.request, self.pessoa, self.hoje, self.feitos = request, request.user, timezone.localdate(), []

    # ------------------------------------------------------------ as rotas do próprio Órbita
    def chamar(self, rota, *args, dados=None, consulta=None, formulario=None, metodo=None):
        """O mesmo pedido que a tela faria, com a mesma pessoa. Devolve o JSON; o que a rota recusa vira `Recusa`."""
        url = reverse(rota, args=args)
        achado, pedido = resolve(url), HttpRequest()
        origem = self.request.META
        pedido.method = metodo or ("GET" if dados is None and formulario is None else "POST")
        pedido.path = pedido.path_info = url
        pedido.META = {k: origem[k] for k in ("SERVER_NAME", "SERVER_PORT", "REMOTE_ADDR", "HTTP_HOST", "HTTP_X_FORWARDED_FOR", "HTTP_X_FORWARDED_PROTO", "wsgi.url_scheme") if k in origem}
        pedido.META |= {"HTTP_ACCEPT": "application/json", "REQUEST_METHOD": pedido.method, "CONTENT_TYPE": "application/json"}
        pedido.content_type, pedido.content_params = "application/json", {}
        pedido._body = json.dumps(dados, ensure_ascii=False).encode() if dados is not None else b""
        pedido.GET = QueryDict(urlencode(consulta or {}))
        pedido.POST = QueryDict(urlencode(formulario or {}))
        pedido.user, pedido.session, pedido.resolver_match = self.pessoa, self.request.session, achado
        marca = PELA_IA.set(True)
        try:
            resposta = Porteiro(lambda _: None).process_view(pedido, achado.func, achado.args, achado.kwargs)
            resposta = resposta or achado.func(pedido, *achado.args, **achado.kwargs)
        except (Http404, PermissionDenied):
            raise Recusa("Não existe mais, ou esta pessoa não tem permissão para isso.") from None
        except ValidationError as erro:
            raise Recusa(erro.messages[0]) from None
        finally:
            PELA_IA.reset(marca)
        try:
            corpo = json.loads(resposta.content)
        except ValueError:
            raise Recusa("O Órbita não aceitou esta ação.") from None
        if resposta.status_code == 409:
            raise Recusa(corpo.get("erro") or CONFLITO)
        if resposta.status_code >= 400:
            raise Recusa(corpo.get("erro") or "O Órbita não aceitou esta ação.")
        return corpo

    # ------------------------------------------------------------ quadros e áreas
    def abrir(self, chave, *, editar=False):
        quadros = Quadro.objects.para(self.pessoa).select_related("equipe")
        try:
            quadro = quadros.filter(id=UUID(str(chave))).first()
        except ValueError:
            pares = [(i, t) for i, t in quadros.values_list("id", "documento__titulo")]
            quadro = quadros.get(id=achar_nome(str(chave), pares, "quadros"))
        if quadro is None:
            raise Recusa("Este quadro não existe ou esta pessoa não o vê. Use listar_quadros.")
        if editar and nivel_no_quadro(self.pessoa, quadro.id) != "editar":
            raise Recusa(f"Esta pessoa só pode ver «{quadro.documento['titulo']}», sem alterar.")
        from .views import pessoas_da_equipe
        return Alvo(quadro, vistas_por(self.pessoa, quadro, pessoas_da_equipe(quadro.equipe)))

    def pessoa_id(self, alvo, nome):
        if normalizar(nome) in ("eu", "mim", "me"):
            return str(self.pessoa.pk)
        return achar_nome(nome, list(alvo.nomes.items()), "pessoas da área")

    def areas(self):
        membros = Membro.objects.filter(pessoa=self.pessoa, equipe__estado=Equipe.Estado.ATIVA).select_related("equipe").order_by("equipe__nome")
        return [(m.equipe, m.equipe.dono_id == self.pessoa.pk or m.papel in PAPEIS_PLANEJAMENTO) for m in membros]

    def area(self, nome, *, planeja=False):
        areas = [(a, p) for a, p in self.areas() if p or not planeja]
        if not areas:
            raise Recusa("Esta pessoa não pode fazer isso em nenhuma área de trabalho.")
        if not nome:
            if len(areas) > 1:
                raise Recusa(f"Pergunte em qual área: {', '.join(a.nome for a, _ in areas)}.")
            return areas[0][0]
        chave = achar_nome(nome, [(str(a.id), a.nome) for a, _ in areas], "áreas de trabalho")
        return next(a for a, _ in areas if str(a.id) == chave)

    # ------------------------------------------------------------ gravar
    def feito(self, texto, *, alvo=None, url="", onde="", desfazer=None):
        self.feitos.append({"texto": texto, "onde": onde or (alvo.titulo if alvo else ""), "url": url or (alvo.url if alvo else ""),
                            "quadro": alvo.id if alvo else "", "desfazer": desfazer})

    def operar(self, alvo, operacoes):
        """Aplica operações de tarefa e devolve (documento novo, operações que desfazem). Sem volta se outra pessoa gravou no meio."""
        novo = self.chamar("api_operacoes", alvo.quadro.id, dados={"operacao": str(uuid4()), "operacoes": operacoes})
        volta = inverter(alvo.doc, novo["documento"]) if novo["revisao"] == alvo.quadro.revisao + 1 else []
        return novo["documento"], [{"quadro": alvo.id, "operacoes": volta}] if volta else None

    def gravar(self, alvo, mudar):
        """Mudanças de estrutura (grupos, colunas, visualizações, níveis): grava o documento inteiro sobre a versão lida."""
        doc = deepcopy(alvo.doc)
        mudar(doc)
        novo = self.chamar("api_quadro", alvo.quadro.id, metodo="PUT", dados={"documento": doc, "revisao": alvo.quadro.revisao, "operacao": str(uuid4())})
        return novo["documento"]

    def desfazer(self, passos):
        for passo in passos:
            if "operacoes" in passo:
                self.chamar("api_operacoes", UUID(passo["quadro"]), dados={"operacao": str(uuid4()), "operacoes": passo["operacoes"]})
            elif "transferencia" in passo:
                self.chamar("transferir", UUID(passo["quadro"]), dados={"desfazer": passo["transferencia"]})
            elif "afazeres" in passo:
                self.chamar("api_afazeres", dados={"itens": passo["afazeres"]})
            else:
                FERRAMENTAS[passo["ferramenta"]]["funcao"](self, **passo["args"])


def inverter(antes, depois):
    """As operações que levam as tarefas de `depois` de volta a `antes`. Cada uma confere se o valor ainda é o que a IA deixou."""
    velhas, novas = {t["id"]: t for t in antes["tarefas"]}, {t["id"]: t for t in depois["tarefas"]}
    volta = [{"tipo": "excluir", "tarefa": k} for k, t in novas.items() if k not in velhas and t.get("pai") not in novas.keys() - velhas.keys()]
    anterior = {}
    ultima = None
    for t in antes["tarefas"]:
        anterior[t["id"]], ultima = ultima, t["id"]
    for chave, velha in velhas.items():
        nova = novas.get(chave)
        if nova is None:
            volta.append({"tipo": "criar", "tarefa": velha, "depois": anterior[chave]})
            continue
        if nova["grupo"] != velha["grupo"]:
            volta.append({"tipo": "mover", "tarefa": chave, "grupo": velha["grupo"], "grupo_antes": nova["grupo"], "depois": anterior[chave]})
        colunas = (velha.get("campos", {}).keys() | nova.get("campos", {}).keys()) - {"status"}
        for campo in (*sorted(CAMPOS - {"status"}), *(f"campos.{c}" for c in sorted(colunas))):
            de, para = _ler(nova, campo), _ler(velha, campo)
            if de != para:
                volta.append({"tipo": "campo", "tarefa": chave, "campo": campo, "antes": de, "valor": para})
    return volta


# ---------------------------------------------------------------- o formato dos argumentos
TEXTO, LOGICO, NUMERO = {"type": "string"}, {"type": "boolean"}, {"type": "integer"}


def diz(tipo, descricao):
    return tipo | {"description": descricao}


def talvez(tipo, descricao=""):
    """Um argumento que pode vir nulo: no modo estrito da OpenAI todos precisam aparecer."""
    opcional = tipo | {"type": [tipo["type"], "null"]}
    if "enum" in tipo:
        opcional["enum"] = [*tipo["enum"], None]
    return opcional | ({"description": descricao} if descricao else {})


def objeto(**campos):
    return {"type": "object", "properties": campos, "required": list(campos), "additionalProperties": False}


def lista(item):
    return {"type": "array", "items": item}


def entre(*valores):
    return {"type": "string", "enum": list(valores)}


QUADRO = diz(TEXTO, "id do quadro")
IDS = diz(lista(TEXTO), "ids das tarefas")
DATA = "AAAA-MM-DD"
VALORES = lista(objeto(coluna=diz(TEXTO, "nome da coluna"), valor=diz(TEXTO, "valor; vazio apaga")))
FERRAMENTAS = {}


def ferramenta(nome, descricao, /, *, confirma=None, le=False, **campos):
    """Registra a função com o formato que o modelo recebe. `confirma(acoes, **args)`: a pergunta, ou None para fazer direto."""
    def registrar(funcao):
        FERRAMENTAS[nome] = {"funcao": funcao, "confirma": confirma, "le": le,
                             "formato": {"type": "function", "name": nome, "description": descricao, "parameters": objeto(**campos), "strict": True}}
        return funcao
    return registrar


# ---------------------------------------------------------------- ler
@ferramenta("listar_quadros", "Lista as áreas de trabalho e os quadros que a pessoa vê, com totais.", le=True, busca=talvez(TEXTO, "parte do nome; nulo traz todos"))
def listar_quadros(a, busca):
    alvo, areas = normalizar(busca or ""), []
    edita = set(Quadro.objects.para(a.pessoa, editar=True).values_list("id", flat=True))
    quadros = list(Quadro.objects.para(a.pessoa).order_by("documento__titulo", "id"))
    for area, planeja in a.areas():
        itens = [{"id": str(q.id), "titulo": q.documento["titulo"], "tarefas": len(q.documento["tarefas"]), "abertas": sum(not encerrada(t) for t in q.documento["tarefas"]),
                  "pode_alterar": q.id in edita} for q in quadros if q.equipe_id == area.id and alvo in normalizar(q.documento["titulo"])]
        areas.append({"area": area.nome, "pode_criar_quadros": planeja, "quadros": itens})
    return {"areas": areas}


def resumo_tarefa(alvo, t, hoje, nomes_status, colunas):
    vence = prazo_da_tarefa(t)
    dados = {
        "id": t["id"], "nome": t["nome"], "pai": t.get("pai"), "status": nomes_status.get(etiqueta(t), t["status"]),
        "responsaveis": [alvo.nomes.get(p, "Ex-membro") for p in responsaveis_da_tarefa(t)], "inicio": t.get("inicio"), "fim": t.get("fim"),
        "prazo": t.get("prazo"), "avanco": avanco_da_tarefa(t), "atrasada": bool(vence and vence < hoje and not encerrada(t)),
        "marco": t.get("marco"), "horas_planejadas": t.get("hh"), "conclusao": t.get("conclusao"),
        "colunas": {colunas[k]["nome"]: str(v)[:300] for k, v in t.get("campos", {}).items() if k in colunas and k != "status"},
    }
    return {k: v for k, v in dados.items() if v not in (None, "", [], {}, False, 0)}


@ferramenta(
    "ler_quadro", f"Lê a estrutura de um quadro (grupos, colunas, status, pessoas) e as tarefas, até {MAX_LIDAS} por vez. Leia antes de alterar. Os filtros se somam.", le=True,
    quadro=QUADRO, busca=talvez(TEXTO, "palavras do nome da tarefa ou de uma coluna"), grupo=talvez(TEXTO), responsavel=talvez(TEXTO, "nome da pessoa, ou 'eu'"), status=talvez(TEXTO),
    situacao=talvez(entre("abertas", "concluidas", "atrasadas", "sem_responsavel", "sem_data")), a_partir=talvez(NUMERO, "quantas pular, para continuar a leitura"),
)
def ler_quadro(a, quadro, busca, grupo, responsavel, status, situacao, a_partir):
    alvo, hoje = a.abrir(quadro), a.hoje.isoformat()
    doc, nomes = alvo.doc, rotulos(alvo.doc)
    colunas = {c["id"]: c for c in colunas_de(doc)}
    grupo_id, quem = grupo and alvo.grupo(grupo), responsavel and a.pessoa_id(alvo, responsavel)
    chave, palavras = status and alvo.status(status), normalizar(busca or "").split()
    vencida = lambda t: bool(prazo_da_tarefa(t)) and prazo_da_tarefa(t) < hoje and not encerrada(t)  # noqa: E731
    testes = {"abertas": lambda t: not encerrada(t), "concluidas": lambda t: t["status"] == "feito", "atrasadas": vencida,
              "sem_responsavel": lambda t: not responsaveis_da_tarefa(t), "sem_data": lambda t: not prazo_da_tarefa(t)}

    def serve(t):
        textos = normalizar(" ".join((t["nome"], *map(str, t.get("campos", {}).values())))) if palavras else ""
        return ((not grupo_id or t["grupo"] == grupo_id) and (not quem or quem in responsaveis_da_tarefa(t)) and (not chave or etiqueta(t) == chave)
                and (not situacao or testes[situacao](t)) and all(p in textos for p in palavras))

    achadas, inicio = [t for t in doc["tarefas"] if serve(t)], max(a_partir or 0, 0)
    pagina = achadas[inicio:inicio + MAX_LIDAS]
    por_grupo = [{"grupo": g["nome"], "tarefas": [resumo_tarefa(alvo, t, hoje, nomes, colunas) for t in pagina if t["grupo"] == g["id"]]} for g in doc["grupos"]]
    saida = {
        "id": alvo.id, "titulo": alvo.titulo, "area": alvo.quadro.equipe.nome, "pode_alterar": nivel_no_quadro(a.pessoa, alvo.quadro.id) == "editar",
        "status": list(nomes.values()), "pessoas": list(alvo.nomes.values()),
        "colunas": [{"nome": c["nome"], "tipo": c["tipo"]} | ({"descricao": c["descricao"][:300]} if c.get("descricao") else {}) | ({"opcoes": list(opcoes_por_chave(c).values()) if c["tipo"] != "lista" else c.get("opcoes", [])}
                    if c["tipo"] in ("lista", "prioridade", "status") else {}) for c in colunas.values()],
        "visualizacoes": [{"nome": v["nome"], "tipo": v["tipo"]} for v in (doc.get("layout") or {}).get("abas", ())],
        "tarefas_no_quadro": len(doc["tarefas"]), "encontradas": len(achadas), "grupos": por_grupo,
    }
    if inicio + len(pagina) < len(achadas):
        saida["continua_em"] = inicio + len(pagina)
    return saida


@ferramenta("ler_tarefa", "Lê uma tarefa inteira: campos, subitens, dependências e as últimas atualizações.", le=True, quadro=QUADRO, tarefa=diz(TEXTO, "id da tarefa"))
def ler_tarefa(a, quadro, tarefa):
    alvo, hoje = a.abrir(quadro), a.hoje.isoformat()
    t, nomes, colunas = alvo.tarefa(tarefa), rotulos(alvo.doc), {c["id"]: c for c in colunas_de(alvo.doc)}
    curto = lambda x: resumo_tarefa(alvo, x, hoje, nomes, colunas)  # noqa: E731
    notas = [m for m in t.get("conversa", ()) if m["tipo"] == "nota" and not m.get("excluida")]
    return curto(t) | {
        "grupo": next(g["nome"] for g in alvo.doc["grupos"] if g["id"] == t["grupo"]), "cargo": CARGOS.get(t.get("cargo"), ""), "dias_uteis": t.get("dias"),
        "subitens": [curto(f) for f in descendentes(alvo.doc["tarefas"], t["id"])][:MAX_LIDAS],
        "depende_de": [{"id": p, "nome": alvo.por_id[p]["nome"]} for p in t.get("predecessoras", ()) if p in alvo.por_id],
        "total_de_atualizacoes": len(notas), "atualizacoes": [{"autor": m["autor"], "data": m["data"][:16], "texto": m["texto"][:1500]} for m in notas[-MAX_NOTAS_LIDAS:]],
        "referencias": [r["nome"] for r in t.get("referencias", ())],
    }


@ferramenta("buscar", "Procura quadros e tarefas em tudo o que a pessoa vê, pelo nome ou por colunas de texto (códigos, por exemplo).", le=True, termo=TEXTO)
def buscar(a, termo):
    achados = a.chamar("api_busca", consulta={"q": termo})
    return {"quadros": [{"id": q["id"], "titulo": q["titulo"]} for q in achados["quadros"]], "total_de_tarefas": achados["total"],
            "tarefas": [{"id": t["id"], "nome": t["nome"], "status": t["status_nome"], "quadro": t["quadro"], "titulo_do_quadro": t["titulo"], "achado_em": t["trecho"]} for t in achados["tarefas"]]}


@ferramenta(
    "analisar_quadros", "Conta as tarefas já somadas pelo Órbita: use sempre que a pergunta for sobre quantidades, atrasos ou carga, em vez de contar.", le=True,
    quadros=talvez(lista(TEXTO), "ids; nulo soma todos os que a pessoa vê"), agrupar=diz(TEXTO, "'status', 'responsavel', 'grupo', 'quadro' ou o nome de uma coluna"),
    so_principais=diz(LOGICO, "true ignora os subitens"),
)
def analisar_quadros(a, quadros, agrupar, so_principais):
    alvos = [a.abrir(q) for q in quadros] if quadros else [a.abrir(q) for q in Quadro.objects.para(a.pessoa).order_by("documento__titulo").values_list("id", flat=True)]
    hoje, semana, modo = a.hoje.isoformat(), (a.hoje + timedelta(days=7)).isoformat(), normalizar(agrupar)
    linhas, total = {}, Counter()
    for alvo in alvos:
        nomes, grupos = rotulos(alvo.doc), {g["id"]: g["nome"] for g in alvo.doc["grupos"]}
        coluna = next((c for c in colunas_de(alvo.doc) if normalizar(c["nome"]) == modo and c["tipo"] in PREENCHIVEIS), None)
        for t in alvo.doc["tarefas"]:
            if so_principais and t.get("pai"):
                continue
            if modo == "responsavel":
                chaves = [alvo.nomes.get(p, "Ex-membro") for p in responsaveis_da_tarefa(t)] or ["Sem responsável"]
            elif modo in ("status", "grupo", "quadro"):
                chaves = [{"status": nomes.get(etiqueta(t), t["status"]), "grupo": grupos[t["grupo"]], "quadro": alvo.titulo}[modo]]
            elif coluna:
                valor = t.get("campos", {}).get(coluna["id"], "")
                chaves = [opcoes_por_chave(coluna).get(valor, valor) if coluna["tipo"] in ("status", "prioridade") else valor or "Sem valor"]
            else:
                chaves = [f"Quadro sem a coluna {agrupar}"]
            vence, aberta = prazo_da_tarefa(t), not encerrada(t)
            conta = Counter(total=1, abertas=aberta, concluidas=t["status"] == "feito", atrasadas=aberta and bool(vence) and vence < hoje,
                            vencem_em_7_dias=aberta and hoje <= vence <= semana, sem_data=aberta and not vence, sem_responsavel=aberta and not responsaveis_da_tarefa(t))
            total += conta
            for chave in chaves:
                linhas.setdefault(chave or "Sem valor", Counter()).update(conta)
    limpa = lambda c: {k: n for k, n in c.items() if n or k in ("total", "abertas", "atrasadas")}  # noqa: E731
    ordem = sorted(linhas.items(), key=lambda par: -par[1]["total"])
    return {"quadros": len(alvos), "geral": limpa(total), f"por_{modo or 'valor'}": [{"nome": k} | limpa(c) for k, c in ordem[:60]],
            "aviso": "Uma tarefa com duas pessoas conta nas duas." if modo == "responsavel" else ""}


@ferramenta("minhas_atividades", "O que está com a pessoa: tarefas dos quadros, projetos e os itens do Meu To Do dela, por data.", le=True, incluir_concluidas=LOGICO)
def minhas_atividades(a, incluir_concluidas):
    tudo = retrato(a.pessoa, a.hoje)
    titulos = {q["id"]: q["titulo"] for q in tudo["quadros"]}
    itens = sorted((i for i in tudo["itens"] if incluir_concluidas or i["status"] not in ("feito", "cancelado")), key=lambda i: i["data"] or "9999")
    return {"total": len(itens), "hoje": a.hoje.isoformat(), "itens": [
        {k: v for k, v in {"id": i["id"], "origem": i["origem"], "titulo": i["titulo"], "data": i["data"], "hora": i["hora"], "prioridade": i["prioridade"], "status": i["status"],
                           "quadro": i.get("quadro"), "onde": titulos.get(i.get("quadro")) or i.get("onde"), "atrasada": bool(i["data"]) and i["data"] < a.hoje.isoformat()}.items() if v}
        for i in itens[:MAX_LIDAS]]}


@ferramenta("ler_automacoes", "As automações de um quadro e o que elas podem usar (ids de campos, opções, pessoas, grupos e outros quadros). Leia antes de salvar_automacao.", le=True, quadro=QUADRO)
def ler_automacoes(a, quadro):
    dados = a.chamar("api_regras", a.abrir(quadro).quadro.id)
    return {"automacoes": [{k: v for k, v in x.items() if k in ("id", "nome", "ativa", "regra", "frase", "problema", "usos", "falhas")} for x in dados["automacoes"]],
            "campos": dados["campos"], "pessoas": [p[:2] for p in dados["pessoas"]], "outros_quadros": dados["quadros"]}


@ferramenta("ler_moldes", "Os moldes de etapas (marcos de medição, projeto de engenharia e os da área) que criar_etapas aceita.", le=True, quadro=QUADRO)
def ler_moldes(a, quadro):
    alvo = a.abrir(quadro)
    if not alvo.doc["tarefas"]:
        raise Recusa("O quadro ainda não tem tarefas.")
    dados = a.chamar("api_etapas", alvo.quadro.id, alvo.doc["tarefas"][0]["id"])
    return {"moldes": [{"molde": m["chave"], "nome": m["nome"], "etapas": [p["nome"] for p in m["passos"]], "cargos": sorted({p["cargo"] for p in m["passos"] if p.get("cargo")})} for m in dados["moldes"]],
            "cargos": dados["cargos"]}


@ferramenta(
    "ler_pendencias", "O que está travando os projetos de um quadro: falta de informação, resposta do cliente, material… com quem está e até quando.", le=True,
    quadro=QUADRO, tarefa=talvez(TEXTO, "id de um projeto ou etapa; nulo traz a mais urgente de cada um"),
)
def ler_pendencias(a, quadro, tarefa):
    alvo = a.abrir(quadro)
    if tarefa:
        t = alvo.tarefa(tarefa)
        itens = a.chamar("api_pendencias", alvo.quadro.id, t["id"])["itens"]
        return {"tarefa": t["nome"], "pendencias": [{k: p[k] for k in ("id", "tipo_nome", "descricao", "trava", "quem", "prazo", "vencida", "resolvida_em", "solucao", "etapa") if p.get(k) not in ("", None)} for p in itens]}
    total = a.chamar("api_planejamento", alvo.quadro.id)["pendencias"]["tarefas"]
    return {"tarefas": [{"id": t["id"], "nome": t["nome"], "abertas": p["n"], "travam": p["travam"], "vencidas": p["vencidas"],
                         "mais_urgente": f"{p['tipo_nome']}: {p['texto']}", "quem": p["quem"], "prazo": p["prazo"]}
                        for t in alvo.doc["tarefas"] if (p := total.get(t["id"])) and p["n"]]}


# ---------------------------------------------------------------- tarefas
def datas(texto, campo):
    try:
        return data_opcional(texto)
    except ValidationError:
        raise Recusa(f"{campo}: use uma data no formato {DATA}.") from None


@ferramenta(
    "criar_tarefas", "Cria tarefas e subitens num quadro. Para subitens, use em `pai` o id de uma tarefa que já existe ou a `ref` de outra desta mesma lista, que precisa vir antes.",
    confirma=lambda a, quadro, tarefas: f"Criar {len(tarefas)} tarefas em «{a.abrir(quadro).titulo}»?" if len(tarefas) > MUITAS_CRIADAS else None,
    quadro=QUADRO, tarefas=lista(objeto(
        ref=talvez(TEXTO, "apelido para usar em `pai`"), nome=TEXTO, grupo=talvez(TEXTO, "nome do grupo; nulo usa o do pai ou o primeiro"), pai=talvez(TEXTO),
        responsaveis=lista(TEXTO), status=talvez(TEXTO), inicio=talvez(TEXTO, DATA), fim=talvez(TEXTO, DATA), prazo=talvez(TEXTO, DATA), colunas=VALORES)),
)
def criar_tarefas(a, quadro, tarefas):
    alvo = a.abrir(quadro, editar=True)
    if not 1 <= len(tarefas) <= MAX_CRIAR:
        raise Recusa(f"Crie de 1 a {MAX_CRIAR} tarefas por vez.")
    refs, novas, operacoes = {}, {}, []
    for pedida in tarefas:
        inicial, valores = ao_nascer(alvo.doc)
        pai = pedida["pai"] and (refs.get(pedida["pai"]) or alvo.tarefa(pedida["pai"])["id"])
        mae = pai and (novas.get(pai) or alvo.por_id[pai])
        nova = {"id": uuid4().hex, "nome": pedida["nome"], "grupo": mae["grupo"] if mae else alvo.grupo(pedida["grupo"]) if pedida["grupo"] else alvo.doc["grupos"][0]["id"],
                "status": inicial, "inicio": datas(pedida["inicio"] or "", "Início"), "fim": datas(pedida["fim"] or "", "Término"), "prazo": datas(pedida["prazo"] or "", "Prazo")}
        if bool(nova["inicio"]) != bool(nova["fim"]):
            raise Recusa(f"“{pedida['nome']}”: informe início e término juntos, ou só o prazo.")
        pessoas = [a.pessoa_id(alvo, nome) for nome in pedida["responsaveis"]]
        nova |= {"pessoa": pessoas[0] if pessoas else "", "pessoas": list(dict.fromkeys(pessoas))} | ({"pai": pai} if pai else {})
        for celula in pedida["colunas"]:
            coluna = alvo.coluna(celula["coluna"])
            valores[coluna["id"]] = alvo.valor(coluna, celula["valor"])
        if pedida["status"]:
            valores["status"] = alvo.status(pedida["status"])
        nova["campos"] = {k: v for k, v in valores.items() if v}
        if pedida["ref"]:
            refs[pedida["ref"]] = nova["id"]
        novas[nova["id"]] = nova
        # um subitem entra depois dos irmãos; uma tarefa principal, no fim do grupo
        irmaos = descendentes([*alvo.doc["tarefas"], *(n for n in novas.values() if n is not nova)], pai) if pai else []
        operacoes.append({"tipo": "criar", "tarefa": nova, "depois": irmaos[-1]["id"] if irmaos else pai or "fim-do-grupo"})
    _, volta = a.operar(alvo, operacoes)
    primeira = next(iter(novas))
    texto = f"Criou “{novas[primeira]['nome']}”" if len(novas) == 1 else f"Criou {len(novas)} tarefas"
    a.feito(texto, alvo=alvo, url=alvo.url_tarefa(primeira) if len(novas) == 1 else "", desfazer=volta)
    return {"criadas": [{"id": k, "nome": n["nome"]} for k, n in novas.items()]}


MUDANCA = objeto(
    tarefa=diz(TEXTO, "id"), nome=talvez(TEXTO), status=talvez(TEXTO), responsaveis=talvez(lista(TEXTO), "lista completa, a pessoa principal primeiro; [] tira todos"),
    inicio=talvez(TEXTO, f"{DATA}; vazio apaga"), fim=talvez(TEXTO, f"{DATA}; vazio apaga"), prazo=talvez(TEXTO, f"{DATA}; vazio apaga"),
    avanco=talvez(NUMERO, "0 a 100"), horas_planejadas=talvez({"type": "number"}), colunas=VALORES)


@ferramenta(
    "alterar_tarefas", "Muda campos de tarefas que já existem. Nulo mantém o valor atual. O avanço e as datas de uma tarefa com subitens vêm deles.",
    confirma=lambda a, quadro, mudancas: f"Alterar {len(mudancas)} tarefas em «{a.abrir(quadro).titulo}»?" if len(mudancas) > MUITAS_MUDANCAS else None,
    quadro=QUADRO, mudancas=lista(MUDANCA),
)
def alterar_tarefas(a, quadro, mudancas):
    alvo, operacoes, mudadas = a.abrir(quadro, editar=True), [], {}
    if not 1 <= len(mudancas) <= MAX_MUDAR:
        raise Recusa(f"Altere de 1 a {MAX_MUDAR} tarefas por vez.")
    for pedida in mudancas:
        t, novos = alvo.tarefa(pedida["tarefa"]), {}
        for campo in ("nome", "avanco"):
            if pedida[campo] is not None:
                novos[campo] = pedida[campo]
        if pedida["horas_planejadas"] is not None:
            novos["hh"] = pedida["horas_planejadas"] or ""
        for campo, rotulo in (("inicio", "Início"), ("fim", "Término"), ("prazo", "Prazo")):
            if pedida[campo] is not None:
                novos[campo] = datas(pedida[campo], rotulo)
        if bool(novos.get("inicio", t.get("inicio"))) != bool(novos.get("fim", t.get("fim"))):
            raise Recusa(f"“{t['nome']}”: o cronograma precisa de início e término. Informe os dois, ou mude só o prazo.")
        if pedida["status"]:
            novos["etiqueta"] = alvo.status(pedida["status"])
        if pedida["responsaveis"] is not None:
            novos["pessoas"] = list(dict.fromkeys(a.pessoa_id(alvo, nome) for nome in pedida["responsaveis"]))
        for celula in pedida["colunas"]:
            coluna = alvo.coluna(celula["coluna"])
            novos[f"campos.{coluna['id']}"] = alvo.valor(coluna, celula["valor"])
        for campo, valor in novos.items():
            antes = _ler(t, campo)
            if antes != valor:
                operacoes.append({"tipo": "campo", "tarefa": t["id"], "campo": campo, "antes": antes, "valor": valor})
                mudadas[t["id"]] = t
    if not operacoes:
        return {"alteradas": 0, "aviso": "As tarefas já estavam assim."}
    novo, volta = a.operar(alvo, operacoes)
    nome = next(iter(mudadas.values()))["nome"]
    texto = f"Alterou “{nome}”: {o_que_mudou(alvo, operacoes)}" if len(mudadas) == 1 else f"Alterou {len(mudadas)} tarefas: {o_que_mudou(alvo, operacoes)}"
    a.feito(texto, alvo=alvo, url=alvo.url_tarefa(next(iter(mudadas))) if len(mudadas) == 1 else "", desfazer=volta)
    return {"alteradas": len(mudadas)}


ROTULOS = {"nome": "nome", "avanco": "avanço", "hh": "horas", "inicio": "início", "fim": "término", "prazo": "prazo", "etiqueta": "status", "pessoas": "responsáveis"}


def o_que_mudou(alvo, operacoes):
    colunas = {c["id"]: c["nome"] for c in colunas_de(alvo.doc)}
    return ", ".join(dict.fromkeys(ROTULOS.get(o["campo"]) or colunas.get(o["campo"].removeprefix("campos."), "coluna") for o in operacoes))


@ferramenta(
    "mover_tarefas", "Leva tarefas, com os subitens, para outro grupo do mesmo quadro, ou para dentro de outra tarefa.",
    confirma=lambda a, quadro, tarefas, grupo, pai: f"Mover {len(tarefas)} tarefas em «{a.abrir(quadro).titulo}»?" if len(tarefas) > MUITAS_MUDANCAS else None,
    quadro=QUADRO, tarefas=IDS, grupo=talvez(TEXTO, "nome do grupo de destino"), pai=talvez(TEXTO, "id da tarefa que vai receber estas como subitens"),
)
def mover_tarefas(a, quadro, tarefas, grupo, pai):
    alvo = a.abrir(quadro, editar=True)
    if bool(grupo) == bool(pai):
        raise Recusa("Informe o grupo ou a tarefa que recebe, e só um dos dois.")
    movidas = alvo.tarefas(tarefas)
    mae = alvo.tarefa(pai) if pai else None
    destino = mae["grupo"] if mae else alvo.grupo(grupo)
    familias = {t["id"]: [t, *descendentes(alvo.doc["tarefas"], t["id"])] for t in movidas}
    if mae and any(mae["id"] == f["id"] for familia in familias.values() for f in familia):
        raise Recusa("Uma tarefa não pode ficar dentro dela mesma.")
    topo = [t for t in movidas if not any(t["id"] != raiz and any(f["id"] == t["id"] for f in familia) for raiz, familia in familias.items())]
    nome_destino = mae["nome"] if mae else next(g["nome"] for g in alvo.doc["grupos"] if g["id"] == destino)
    volta = None
    if mae or any(t.get("pai") for t in topo):
        def mudar(doc):
            saem, blocos = {f["id"] for t in topo for f in familias[t["id"]]}, []
            for t in topo:
                for f in familias[t["id"]]:
                    copia = f | {"grupo": destino}
                    if f["id"] == t["id"]:
                        copia["pai"] = mae["id"] if mae else ""
                    blocos.append(copia)
            ficam = [t for t in doc["tarefas"] if t["id"] not in saem]
            ultimas = {mae["id"]} | {t["id"] for t in descendentes(ficam, mae["id"])} if mae else {t["id"] for t in ficam if t["grupo"] == destino}
            posicao = max((i + 1 for i, t in enumerate(ficam) if t["id"] in ultimas), default=len(ficam))
            doc["tarefas"] = [*ficam[:posicao], *blocos, *ficam[posicao:]]
        a.gravar(alvo, mudar)
    else:
        ordem = [f for t in topo for f in familias[t["id"]]]
        _, volta = a.operar(alvo, [{"tipo": "mover", "tarefa": f["id"], "grupo": destino, "grupo_antes": f["grupo"], "depois": "fim-do-grupo"} for f in ordem])
    quais = f"“{topo[0]['nome']}”" if len(topo) == 1 else f"{len(topo)} tarefas"
    a.feito(f"Moveu {quais} para “{nome_destino}”", alvo=alvo, desfazer=volta)
    return {"movidas": len(topo)}


@ferramenta("escrever_atualizacao", "Publica uma atualização na conversa de uma tarefa, em nome da pessoa.", quadro=QUADRO, tarefa=diz(TEXTO, "id"), texto=diz(TEXTO, "aceita **negrito**, *itálico* e listas com -"))
def escrever_atualizacao(a, quadro, tarefa, texto):
    alvo = a.abrir(quadro, editar=True)
    t = alvo.tarefa(tarefa)
    nota = {"tipo": "nota", "texto": texto[:4000], "autor": a.pessoa.first_name or "Membro", "data": timezone.now().isoformat()}
    a.operar(alvo, [{"tipo": "nota", "tarefa": t["id"], "nota": nota}])
    a.feito(f"Escreveu uma atualização em “{t['nome']}”", alvo=alvo, url=alvo.url_tarefa(t["id"]).replace("aba=campos", "aba=conversa"))
    return {"ok": True}


def pergunta_de_saida(verbo):
    def perguntar(a, quadro, tarefas):
        alvo = a.abrir(quadro, editar=True)
        escolhidas = alvo.tarefas(tarefas)
        todas = {t["id"] for t in escolhidas} | {f["id"] for t in escolhidas for f in descendentes(alvo.doc["tarefas"], t["id"])}
        nomes = ", ".join(f"“{t['nome']}”" for t in escolhidas[:5]) + (f" e mais {len(escolhidas) - 5}" if len(escolhidas) > 5 else "")
        extras = len(todas) - len(escolhidas)
        return f"{verbo} {nomes} de «{alvo.titulo}»{f', com {plural(extras, 'subitem', 'subitens')}' if extras else ''}?"
    return perguntar


@ferramenta("excluir_tarefas", "Exclui tarefas e os subitens delas. Prefira arquivar quando a pessoa só quiser tirar da vista.", confirma=pergunta_de_saida("Excluir"), quadro=QUADRO, tarefas=IDS)
def excluir_tarefas(a, quadro, tarefas):
    alvo = a.abrir(quadro, editar=True)
    escolhidas = alvo.tarefas(tarefas)
    _, volta = a.operar(alvo, [{"tipo": "excluir", "tarefa": t["id"]} for t in escolhidas])
    a.feito(f"Excluiu “{escolhidas[0]['nome']}”" if len(escolhidas) == 1 else f"Excluiu {len(escolhidas)} tarefas", alvo=alvo, desfazer=volta)
    return {"excluidas": len(escolhidas)}


@ferramenta("arquivar_tarefas", "Tira tarefas do quadro e guarda no arquivo, de onde podem ser restauradas.", confirma=pergunta_de_saida("Arquivar"), quadro=QUADRO, tarefas=IDS)
def arquivar_tarefas(a, quadro, tarefas):
    alvo, feitas = a.abrir(quadro, editar=True), 0
    escolhidas = alvo.tarefas(tarefas)
    for t in escolhidas:
        agora = a.abrir(alvo.id, editar=True)
        if t["id"] in agora.por_id:  # um subitem já foi junto com a principal
            a.chamar("api_operacoes", agora.quadro.id, dados={"operacao": str(uuid4()), "operacoes": [{"tipo": "arquivar", "tarefa": t["id"], "revisao": agora.quadro.revisao}]})
            feitas += 1
    a.feito(f"Arquivou “{escolhidas[0]['nome']}”" if feitas == 1 else f"Arquivou {feitas} tarefas", alvo=alvo)
    return {"arquivadas": feitas}


def pergunta_transferir(a, quadro, tarefas, destino, grupo, copiar):
    if copiar and len(tarefas) <= MUITAS_MUDANCAS:
        return None
    de, para = a.abrir(quadro, editar=True), a.abrir(destino, editar=True)
    return f"{'Copiar' if copiar else 'Mover'} {plural(len(tarefas), 'tarefa', 'tarefas')} de «{de.titulo}» para «{para.titulo}»?"


@ferramenta("transferir_tarefas", "Move ou copia tarefas, com os subitens, para outro quadro da mesma área.", confirma=pergunta_transferir,
            quadro=QUADRO, tarefas=IDS, destino=diz(TEXTO, "id do quadro que recebe"), grupo=talvez(TEXTO, "grupo do destino; nulo usa o primeiro"), copiar=LOGICO)
def transferir_tarefas(a, quadro, tarefas, destino, grupo, copiar):
    alvo, para = a.abrir(quadro, editar=True), a.abrir(destino, editar=True)
    escolhidas = alvo.tarefas(tarefas)
    resposta = a.chamar("transferir", alvo.quadro.id, dados={"destino": para.id, "grupo": para.grupo(grupo) if grupo else para.doc["grupos"][0]["id"],
                                                          "tarefas": [t["id"] for t in escolhidas], "copiar": copiar})
    volta = [{"quadro": alvo.id, "transferencia": str(resposta["desfazer"])}]
    a.feito(f"{'Copiou' if copiar else 'Moveu'} {plural(resposta['tarefas'], 'tarefa', 'tarefas')} para «{para.titulo}»", alvo=alvo, url=para.url, desfazer=volta)
    return {"tarefas": resposta["tarefas"], "novos_ids": resposta["ids"], "colunas_que_ficaram_de_fora": resposta["sem_par"]}


@ferramenta(
    "ligar_tarefas", "Cria, muda ou remove a dependência entre duas tarefas do mesmo quadro. TI: começa depois que a outra termina; II: começam juntas; TT: terminam juntas; IT: termina depois que a outra começa.",
    quadro=QUADRO, tarefa=diz(TEXTO, "id de quem depende"), depende_de=diz(TEXTO, "id de quem vem antes"), tipo=entre("TI", "II", "TT", "IT"), dias=diz(NUMERO, "folga em dias úteis, normalmente 0"), remover=LOGICO,
)
def ligar_tarefas(a, quadro, tarefa, depende_de, tipo, dias, remover):
    alvo = a.abrir(quadro, editar=True)
    t, antes = alvo.tarefa(tarefa), alvo.tarefa(depende_de)
    resposta = a.chamar("api_vinculos", alvo.quadro.id, t["id"], dados={"id": antes["id"]} | ({"remover": True} if remover else {"tipo": tipo, "defasagem": dias}))
    args = {"quadro": alvo.id, "tarefa": t["id"], "depende_de": antes["id"], "tipo": tipo, "dias": dias, "remover": not remover}
    nova = antes["id"] not in t.get("predecessoras", ())
    a.feito(f"{'Tirou a dependência de' if remover else 'Ligou'} “{t['nome']}” {'com' if remover else 'depois de'} “{antes['nome']}”", alvo=alvo, url=alvo.url_tarefa(t["id"]),
            desfazer=[{"ferramenta": "ligar_tarefas", "args": args}] if nova and not remover else None)
    return {"datas_que_os_vinculos_pedem": resposta["ajuste"], "pendencias": resposta["pendencias"]}


@ferramenta(
    "criar_etapas", "Cria as etapas de um molde dentro de uma tarefa; o % real dela passa a vir das etapas. Leia os moldes antes.",
    quadro=QUADRO, tarefa=diz(TEXTO, "id"), molde=diz(TEXTO, "valor de `molde` em ler_moldes"), inicio=talvez(TEXTO, f"{DATA}; nulo cria sem datas"),
    pessoas=lista(objeto(cargo=diz(TEXTO, "chave do cargo"), pessoa=diz(TEXTO, "nome"))),
)
def criar_etapas(a, quadro, tarefa, molde, inicio, pessoas):
    alvo = a.abrir(quadro, editar=True)
    t = alvo.tarefa(tarefa)
    moldes = a.chamar("api_etapas", alvo.quadro.id, t["id"])["moldes"]
    chave = achar_nome(molde, [(m["chave"], m["nome"]) for m in moldes], "moldes")
    passos = next(m for m in moldes if m["chave"] == chave)["passos"]
    resposta = a.chamar("api_etapas", alvo.quadro.id, t["id"], dados={
        "molde": chave, "situacoes": [""] * len(passos), "inicio": inicio or "", "pessoas": {p["cargo"]: a.pessoa_id(alvo, p["pessoa"]) for p in pessoas}})
    atual = a.abrir(alvo.id)
    volta = [{"quadro": alvo.id, "operacoes": inverter(alvo.doc, atual.doc)}] if atual.quadro.revisao == alvo.quadro.revisao + 1 else None
    a.feito(f"Criou {len(resposta['criadas'])} etapas em “{t['nome']}”", alvo=alvo, url=alvo.url_tarefa(t["id"]), desfazer=volta)
    return {"criadas": len(resposta["criadas"])}


# ---------------------------------------------------------------- quadros
@ferramenta(
    "registrar_pendencia", "Registra o que falta para um projeto ou etapa andar. Enquanto não for resolvida, ele aparece como travado.",
    quadro=QUADRO, tarefa=diz(TEXTO, "id"), tipo=entre(*Pendencia.Tipo.values), descricao=diz(TEXTO, "o que falta, em uma frase"),
    com_quem=talvez(TEXTO, "nome de quem precisa resolver: alguém da área ou de fora (cliente, fornecedor)"), prazo=talvez(TEXTO, DATA), trava=diz(LOGICO, "falso só se o projeto pode andar sem isso"),
)
def registrar_pendencia(a, quadro, tarefa, tipo, descricao, com_quem, prazo, trava):
    alvo = a.abrir(quadro, editar=True)
    t, dados = alvo.tarefa(tarefa), {"tipo": tipo, "descricao": descricao, "prazo": prazo or "", "trava": trava}
    if com_quem:
        try:
            dados["responsavel"] = a.pessoa_id(alvo, com_quem)
        except Recusa:  # não é da área: fica só o nome
            dados["quem"] = com_quem
    a.chamar("api_pendencias", alvo.quadro.id, t["id"], dados=dados)
    a.feito(f"Registrou uma pendência em “{t['nome']}”: {descricao}", alvo=alvo, url=alvo.url_pendencias(t["id"]))
    return {"registrada": True}


@ferramenta(
    "resolver_pendencia", "Marca uma pendência como resolvida. Leia ler_pendencias da tarefa antes, para achar o id.",
    quadro=QUADRO, tarefa=diz(TEXTO, "id"), pendencia=diz(NUMERO, "id em ler_pendencias"), como=talvez(TEXTO, "como foi resolvida"),
)
def resolver_pendencia(a, quadro, tarefa, pendencia, como):
    alvo = a.abrir(quadro, editar=True)
    t = alvo.tarefa(tarefa)
    a.chamar("api_pendencias", alvo.quadro.id, t["id"], dados={"resolver": pendencia, "solucao": como or ""})
    a.feito(f"Resolveu uma pendência de “{t['nome']}”", alvo=alvo, url=alvo.url_pendencias(t["id"]))
    return {"resolvida": True}


COLUNA_NOVA = objeto(nome=TEXTO, tipo=diz(entre(*CRIAVEIS), "; ".join(f"{k}: {v}" for k, v in CRIAVEIS.items())), opcoes=diz(lista(TEXTO), "só para `lista`; [] nas outras"))


def acrescentar_colunas(doc, novas):
    layout = doc.setdefault("layout", {"colunas": [{"id": i, "tipo": i, "nome": n} for i, n in COLUNAS_PADRAO],
                                       "abas": [{"id": "tabela", "tipo": "tabela", "nome": "Quadro principal"}, minhas_tarefas(), {"id": "kanban", "tipo": "kanban", "nome": "Kanban"}]})
    criadas = []
    for nova in novas:
        tipo = nova["tipo"]
        if any(normalizar(c["nome"]) == normalizar(nova["nome"]) for c in layout["colunas"]):
            raise Recusa(f"A coluna {nova['nome']} já existe.")
        if tipo in PROPRIAS and any(c["id"] == tipo for c in layout["colunas"]):
            raise Recusa(f"O quadro já tem a coluna {CRIAVEIS[tipo]}, com outro nome ou oculta.")
        coluna = {"id": tipo if tipo in PROPRIAS else f"c{uuid4().hex[:12]}", "tipo": tipo, "nome": nova["nome"]}
        if tipo == "lista":
            coluna["opcoes"] = list(dict.fromkeys(o.strip() for o in nova["opcoes"] if o.strip()))
        layout["colunas"].append(coluna)
        criadas.append(coluna)
    return criadas


@ferramenta(
    "criar_quadro", "Cria um quadro numa área de trabalho. O modelo `os` é a carteira de ordens de serviço, já com colunas; em `vazio`, informe os grupos e as colunas extras (Responsável, Cronograma, Status, Prazo e Arquivos já vêm).",
    area=talvez(TEXTO, "nome da área; nulo quando só há uma"), titulo=TEXTO, modelo=entre("vazio", "os"), grupos=diz(lista(TEXTO), "nomes; [] deixa o padrão"), colunas=lista(COLUNA_NOVA),
)
def criar_quadro(a, area, titulo, modelo, grupos, colunas):
    equipe = a.area(area, planeja=True)
    resposta = a.chamar("criar_quadro", equipe.id, formulario={"nome": titulo, "modelo": "os" if modelo == "os" else ""})
    alvo = a.abrir(resposta["url"].rstrip("/").split("/")[-1], editar=True)

    def montar(doc):
        if grupos:
            cores = sorted(CORES)
            doc["grupos"] = [{"id": doc["grupos"][0]["id"] if i == 0 else f"g{uuid4().hex[:10]}", "nome": nome, "cor": cores[i % len(cores)]} for i, nome in enumerate(grupos)]
        if colunas:
            acrescentar_colunas(doc, colunas)
    try:
        if grupos or colunas:
            a.gravar(alvo, montar)
    finally:  # o quadro já existe, mesmo que uma coluna tenha sido recusada
        a.feito(f"Criou o quadro «{titulo}»", alvo=alvo, onde=equipe.nome, desfazer=[{"ferramenta": "mudar_quadro", "args": {"quadro": alvo.id, "acao": "excluir", "titulo": None}}])
    return {"id": alvo.id, "titulo": titulo, "grupos": grupos or [g["nome"] for g in alvo.doc["grupos"]]}


def pergunta_quadro(a, quadro, acao, titulo):
    if acao not in ("arquivar", "excluir"):
        return None
    alvo = a.abrir(quadro)
    quantas = plural(len(alvo.doc["tarefas"]), "tarefa", "tarefas")
    return f"Arquivar o quadro «{alvo.titulo}», com {quantas}?" if acao == "arquivar" else f"Mandar o quadro «{alvo.titulo}», com {quantas}, para a lixeira?"


@ferramenta("mudar_quadro", "Renomeia, duplica, arquiva ou manda um quadro para a lixeira.", confirma=pergunta_quadro,
            quadro=QUADRO, acao=entre("renomear", "duplicar", "duplicar_sem_tarefas", "arquivar", "excluir"), titulo=talvez(TEXTO, "nome novo ou nome da cópia"))
def mudar_quadro(a, quadro, acao, titulo):
    alvo = a.abrir(quadro, editar=acao == "renomear")
    copia = acao.startswith("duplicar")
    if (copia or acao == "renomear") and not titulo:
        raise Recusa("Informe o nome.")
    resposta = a.chamar("gerir_quadro", alvo.quadro.equipe_id, alvo.quadro.id, dados={
        "acao": "duplicar" if copia else acao, "nome": titulo or "", "estrutura": acao == "duplicar_sem_tarefas", "revisao": alvo.quadro.revisao})
    volta = [{"ferramenta": "mudar_quadro", "args": {"quadro": alvo.id, "acao": "renomear", "titulo": alvo.titulo}}] if acao == "renomear" else \
        [{"ferramenta": "mudar_quadro", "args": {"quadro": str(resposta["id"]), "acao": "excluir", "titulo": None}}] if copia else None
    texto = {"renomear": f"Renomeou «{alvo.titulo}» para «{titulo}»", "arquivar": f"Arquivou o quadro «{alvo.titulo}»", "excluir": f"Mandou «{alvo.titulo}» para a lixeira"}
    a.feito(texto.get(acao, f"Duplicou «{alvo.titulo}»"), onde=alvo.quadro.equipe.nome, url=resposta["url"] if copia or acao == "renomear" else "", desfazer=volta)
    return {"id": str(resposta["id"]), "titulo": resposta["nome"]}


def pergunta_grupo(a, quadro, acao, grupo, nome):
    if acao != "excluir":
        return None
    alvo = a.abrir(quadro, editar=True)
    chave = alvo.grupo(grupo or "")
    quantas = sum(t["grupo"] == chave for t in alvo.doc["tarefas"])
    titulo = next(g["nome"] for g in alvo.doc["grupos"] if g["id"] == chave)
    return f"Excluir o grupo “{titulo}” de «{alvo.titulo}»{f', com {plural(quantas, 'tarefa', 'tarefas')}' if quantas else ''}?"


@ferramenta("mudar_grupos", "Cria, renomeia ou exclui um grupo do quadro. Excluir leva junto as tarefas dele.", confirma=pergunta_grupo,
            quadro=QUADRO, acao=entre("criar", "renomear", "excluir"), grupo=talvez(TEXTO, "grupo atual, para renomear ou excluir"), nome=talvez(TEXTO, "nome novo"))
def mudar_grupos(a, quadro, acao, grupo, nome):
    alvo = a.abrir(quadro, editar=True)
    if acao != "excluir" and not nome:
        raise Recusa("Informe o nome do grupo.")
    chave = None if acao == "criar" else alvo.grupo(grupo or "")
    atual = next((g["nome"] for g in alvo.doc["grupos"] if g["id"] == chave), "")

    def mudar(doc):
        if acao == "criar":
            cores = sorted(CORES)
            doc["grupos"].append({"id": f"g{uuid4().hex[:10]}", "nome": nome, "cor": cores[len(doc["grupos"]) % len(cores)]})
        elif acao == "renomear":
            next(g for g in doc["grupos"] if g["id"] == chave)["nome"] = nome
        else:
            if len(doc["grupos"]) == 1:
                raise Recusa("O quadro precisa ter pelo menos um grupo.")
            doc["grupos"] = [g for g in doc["grupos"] if g["id"] != chave]
            doc["tarefas"] = [t for t in doc["tarefas"] if t["grupo"] != chave]
    a.gravar(alvo, mudar)
    volta = [{"ferramenta": "mudar_grupos", "args": {"quadro": alvo.id, "acao": "renomear", "grupo": chave, "nome": atual}}] if acao == "renomear" else None
    a.feito({"criar": f"Criou o grupo “{nome}”", "renomear": f"Renomeou o grupo “{atual}” para “{nome}”", "excluir": f"Excluiu o grupo “{atual}”"}[acao], alvo=alvo, desfazer=volta)
    return {"ok": True}


def pergunta_coluna(a, quadro, acao, coluna, nova, nome, opcoes):
    if acao != "excluir":
        return None
    alvo = a.abrir(quadro, editar=True)
    c = alvo.coluna(coluna or "")
    cheias = sum(bool(t.get("campos", {}).get(c["id"])) for t in alvo.doc["tarefas"])
    return f"Excluir a coluna “{c['nome']}” de «{alvo.titulo}»{f' e os valores de {plural(cheias, 'tarefa', 'tarefas')}' if cheias else ''}? Não dá para desfazer."


@ferramenta("mudar_colunas", "Cria, renomeia, oculta, mostra ou exclui uma coluna, ou acrescenta opções a uma coluna de lista.", confirma=pergunta_coluna,
            quadro=QUADRO, acao=entre("criar", "renomear", "ocultar", "mostrar", "acrescentar_opcoes", "excluir"), coluna=talvez(TEXTO, "nome atual"),
            nova=talvez(COLUNA_NOVA, "só para criar"), nome=talvez(TEXTO, "nome novo, para renomear"), opcoes=diz(lista(TEXTO), "só para acrescentar_opcoes"))
def mudar_colunas(a, quadro, acao, coluna, nova, nome, opcoes):
    alvo, volta = a.abrir(quadro, editar=True), None
    if acao == "criar":
        if not nova:
            raise Recusa("Descreva a coluna nova.")
        a.gravar(alvo, lambda doc: acrescentar_colunas(doc, [nova]))
        a.feito(f"Criou a coluna “{nova['nome']}”", alvo=alvo)
        return {"ok": True}
    c = alvo.coluna(coluna or "")
    if acao == "renomear" and not nome:
        raise Recusa("Informe o nome novo.")
    if acao == "acrescentar_opcoes" and (c["tipo"] != "lista" or not opcoes):
        raise Recusa("Só colunas de lista recebem opções por aqui, e é preciso dizer quais.")

    def mudar(doc):
        acrescentar_colunas(doc, [])
        atual = next(x for x in doc["layout"]["colunas"] if x["id"] == c["id"])
        if acao == "renomear":
            atual["nome"] = nome
        elif acao == "excluir":
            doc["layout"]["colunas"].remove(atual)
        elif acao == "acrescentar_opcoes":
            atual["opcoes"] = list(dict.fromkeys([*atual.get("opcoes", []), *(o.strip() for o in opcoes if o.strip())]))
        else:
            esconder = acao == "ocultar"
            atual["oculta"] = esconder
            for aba in doc["layout"]["abas"]:  # cada tabela pode ter a própria lista de ocultas
                if aba["tipo"] == "tabela" and "ocultas" in aba:
                    aba["ocultas"] = [k for k in aba["ocultas"] if k != c["id"]] + ([c["id"]] if esconder else [])
    a.gravar(alvo, mudar)
    base = {"quadro": alvo.id, "nova": None, "nome": None, "opcoes": []}
    if acao == "renomear":
        volta = [{"ferramenta": "mudar_colunas", "args": base | {"acao": "renomear", "coluna": c["id"], "nome": c["nome"]}}]
    elif acao in ("ocultar", "mostrar"):
        volta = [{"ferramenta": "mudar_colunas", "args": base | {"acao": "mostrar" if acao == "ocultar" else "ocultar", "coluna": c["id"]}}]
    texto = {"renomear": f"Renomeou a coluna “{c['nome']}” para “{nome}”", "ocultar": f"Ocultou a coluna “{c['nome']}”", "mostrar": f"Mostrou a coluna “{c['nome']}”",
             "acrescentar_opcoes": f"Acrescentou opções em “{c['nome']}”: {', '.join(opcoes)}", "excluir": f"Excluiu a coluna “{c['nome']}”"}
    a.feito(texto[acao], alvo=alvo, desfazer=volta)
    return {"ok": True}


@ferramenta(
    "criar_visualizacao", "Cria uma visualização (aba) no quadro, para todos. O filtro mostra só as tarefas que combinam com todas as regras.",
    quadro=QUADRO, tipo=entre(*VISOES), nome=TEXTO, agrupar=talvez(TEXTO, "coluna para agrupar, só em tabela e kanban"),
    filtro=lista(objeto(coluna=diz(TEXTO, "nome da coluna, ou 'status' e 'responsavel'"), condicao=entre("igual", "diferente", "contem", "atrasado", "semana", "vazio", "preenchido"), valor=talvez(TEXTO))),
)
def criar_visualizacao(a, quadro, tipo, nome, agrupar, filtro):
    alvo = a.abrir(quadro, editar=True)
    regras = []
    for r in filtro:
        fixa = {"status": "status", "responsavel": "pessoa", "grupo": "grupo", "nome": "nome", "prazo": "prazo"}.get(normalizar(r["coluna"]))
        c = {"id": fixa, "tipo": fixa} if fixa else alvo.coluna(r["coluna"])
        regra = {"campo": "fim" if c["id"] == "crono" else c["id"], "op": r["condicao"]}
        if r["condicao"] not in ("atrasado", "semana", "vazio", "preenchido"):
            valor = r["valor"] or ""
            regra["valor"] = (alvo.status(valor) if c["id"] == "status" else a.pessoa_id(alvo, valor) if c["id"] == "pessoa" else alvo.grupo(valor) if c["id"] == "grupo"
                              else valor if r["condicao"] == "contem" or fixa else alvo.valor(c, valor))
        regras.append(regra)
    aba = {"id": f"v{uuid4().hex[:12]}", "tipo": tipo, "nome": nome}
    if regras:
        aba["avancado"] = {"modo": "every", "regras": regras}
    if agrupar and tipo in ("tabela", "kanban"):
        aba["agrupar"] = "pessoa" if normalizar(agrupar) == "responsavel" else alvo.coluna(agrupar)["id"]

    def mudar(doc):
        acrescentar_colunas(doc, [])
        doc["layout"]["abas"].append(aba)
    a.gravar(alvo, mudar)
    a.feito(f"Criou a visualização “{nome}”", alvo=alvo)
    return {"ok": True}


# ---------------------------------------------------------------- automações
def regra_enviada(regra):
    try:
        return json.loads(regra)
    except ValueError:
        raise Recusa("`regra` precisa ser um JSON válido.") from None


def pergunta_automacao(a, quadro, nome, regra):
    alvo = a.abrir(quadro, editar=True)
    pessoas = nomes_da_equipe(alvo.quadro.equipe)
    existentes, vizinhos = campos_de_regra(alvo.doc, pessoas), Vizinhos(alvo.quadro, pessoas)
    try:
        limpa = validar(regra_enviada(regra), existentes, pessoas, vizinhos.para(a.pessoa.pk))
    except ValidationError as erro:
        raise Recusa(erro.messages[0]) from None
    return f"Ligar esta automação em «{alvo.titulo}»? {em_palavras(frase(limpa, existentes, pessoas, vizinhos.vistos_por(a.pessoa)))}."


FORMATO_REGRA = (
    'JSON {"quando":{…},"se":[…],"entao":[…]} com os ids de ler_automacoes. '
    'quando: {"tipo":"muda","campo":id,"valor":opção?,"de":opção?} | {"tipo":"criada"} | {"tipo":"atribuida","pessoa":id?} | {"tipo":"subitens"} (todos concluídos) | '
    '{"tipo":"prazo","campo":id de data,"dias":-3 (antes) a 60,"hora":0-23} | {"tipo":"agenda","cada":"dia"|"util"|"semana"|"mes","dia":0-6 (0 é segunda) ou 1-31,"hora":0-23}. '
    'Em muda, criada, atribuida e prazo cabe "nivel":"principal"|"subitem". '
    'se: [{"campo":id,"op":"igual"|"diferente"|"contem"|"exclui"|"maior"|"menor"|"hoje"|"semana"|"atrasado"|"vazio"|"preenchido","valor":…}]. '
    'entao (1 a 5): {"tipo":"campo","campo":id,"valor":…} | {"tipo":"mover","grupo":id} | {"tipo":"pessoa","modo":"trocar"|"somar"|"tirar","pessoa":id} | '
    '{"tipo":"data","campo":id,"dias":0-366,"uteis":bool} | {"tipo":"subitem","nome":texto,"pessoa":id ou ""} | {"tipo":"criar","nome":texto,"grupo":id,"pessoa":id ou ""} | '
    '{"tipo":"avisar","quem":["responsaveis"|"planejamento"|id],"texto":texto} | {"tipo":"criar_fora","quadro":id,"grupo":id,"nome":texto,"pessoa":"","levar":bool} | '
    '{"tipo":"mover_fora","quadro":id,"grupo":id} | {"tipo":"ligadas","quadro":id,"campo":id,"valor":…}. Nos textos valem {tarefa}, {status}, {prazo} e {data}.'
)


@ferramenta("salvar_automacao", "Cria uma automação no quadro.", confirma=pergunta_automacao, quadro=QUADRO, nome=TEXTO, regra=diz(TEXTO, FORMATO_REGRA))
def salvar_automacao(a, quadro, nome, regra):
    alvo = a.abrir(quadro, editar=True)
    a.chamar("api_regras", alvo.quadro.id, dados={"acao": "salvar", "nome": nome[:80], "regra": regra_enviada(regra)})
    a.feito(f"Ligou a automação “{nome}”", alvo=alvo)
    return {"ok": True}


def pergunta_mudar_automacao(a, quadro, automacao, acao):
    nome = nome_da_automacao(a, quadro, automacao)
    return {"excluir": f"Excluir a automação “{nome}”? Não dá para desfazer.", "ligar": f"Ligar a automação “{nome}”?"}.get(acao)


def nome_da_automacao(a, quadro, automacao):
    for x in a.chamar("api_regras", a.abrir(quadro, editar=True).quadro.id)["automacoes"]:
        if str(x["id"]) == automacao:
            return x["nome"]
    raise Recusa("Esta automação não existe. Use ler_automacoes.")


@ferramenta("mudar_automacao", "Liga, desliga ou exclui uma automação do quadro.", confirma=pergunta_mudar_automacao, quadro=QUADRO, automacao=diz(TEXTO, "id"), acao=entre("ligar", "desligar", "excluir"))
def mudar_automacao(a, quadro, automacao, acao):
    alvo, nome = a.abrir(quadro, editar=True), nome_da_automacao(a, quadro, automacao)
    a.chamar("api_regras", alvo.quadro.id, dados={"acao": "excluir", "id": automacao} if acao == "excluir" else {"acao": "ligar", "id": automacao, "ativa": acao == "ligar"})
    a.feito(f"{dict(ligar='Ligou', desligar='Desligou', excluir='Excluiu')[acao]} a automação “{nome}”", alvo=alvo)
    return {"ok": True}


# ---------------------------------------------------------------- To Do pessoal e caminhos
@ferramenta(
    "salvar_no_to_do", "Cria itens no Meu To Do, a lista pessoal que só a pessoa vê, ou muda os que já existem (com `id`). Nulo mantém.",
    itens=lista(objeto(
        id=talvez(TEXTO, "id de minhas_atividades com origem pessoal; nulo cria"), titulo=talvez(TEXTO), data=talvez(TEXTO, DATA), hora=talvez(TEXTO, "HH:MM"),
        prioridade=talvez(entre(*PRIORIDADES_DO_QUADRO.values())), status=talvez(entre(*Afazer.Status.values)), notas=talvez(TEXTO),
        repete=talvez(entre(*Afazer.Repete.values)))),
)
def salvar_no_to_do(a, itens):
    enviados, volta, atuais = [], [], {str(i.id): i for i in a.pessoa.afazeres.filter(id__in=[i["id"] for i in itens if i["id"] and e_uuid(i["id"])])}
    for item in itens:
        campos = {k: v for k, v in item.items() if v is not None and k != "id"}
        if item["id"]:
            if item["id"] not in atuais:
                raise Recusa("Este item não é do To Do pessoal. Tarefas de quadro mudam com alterar_tarefas.")
            antigo = atuais[item["id"]]
            era = {k: v.isoformat() if isinstance(v, date) else v.strftime("%H:%M") if hasattr(v, "strftime") else v or "" for k in campos for v in [getattr(antigo, k)]}
            enviados.append({"id": item["id"]} | campos)
            volta.append({"id": item["id"]} | era)
        else:
            if not campos.get("titulo"):
                raise Recusa("Informe o título do item.")
            novo = str(uuid4())
            enviados.append({"id": novo, "novo": True} | campos)
            volta.append({"id": novo, "excluir": True})
    gravados = a.chamar("api_afazeres", dados={"itens": enviados})["itens"]
    a.feito(f"Salvou “{gravados[0]['titulo']}” no Meu To Do" if len(gravados) == 1 else f"Salvou {len(gravados)} itens no Meu To Do", url=reverse("afazeres"), desfazer=[{"afazeres": volta}])
    return {"itens": [{"id": i["id"], "titulo": i["titulo"], "data": i["data"]} for i in gravados]}


def e_uuid(valor):
    try:
        return bool(UUID(valor))
    except ValueError:
        return False


@ferramenta("mostrar_link", "Põe na conversa um botão que abre um quadro, uma tarefa ou uma página do Órbita. Use quando a pessoa pedir para abrir algo ou quando ela mesma precisa terminar numa tela.", le=True,
            quadro=talvez(TEXTO, "id"), tarefa=talvez(TEXTO, "id"), pagina=talvez(entre(*PAGINAS)), area=talvez(TEXTO, "nome da área, para páginas de área"))
def mostrar_link(a, quadro, tarefa, pagina, area):
    if quadro:
        alvo = a.abrir(quadro)
        t = alvo.tarefa(tarefa) if tarefa else None
        a.feito(f"Abrir “{t['nome']}”" if t else f"Abrir «{alvo.titulo}»", onde=alvo.titulo if t else alvo.quadro.equipe.nome, url=alvo.url_tarefa(t["id"]) if t else alvo.url)
    elif pagina:
        nome, rota = PAGINAS[pagina]
        pessoal = pagina in ("meu_to_do", "minhas_atividades")
        equipe = None if pessoal else a.area(area)
        a.feito(f"Abrir {nome}", onde="" if pessoal else equipe.nome, url=reverse(rota, args=[] if pessoal else [equipe.id]))
    else:
        raise Recusa("Diga o quadro ou a página.")
    a.feitos[-1]["link"] = True
    return {"ok": True}


FORMATOS = [f["formato"] for f in FERRAMENTAS.values()]
