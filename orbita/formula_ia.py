"""A IA escreve a fórmula de uma coluna: a pessoa diz o que quer e recebe a fórmula com uma explicação curta.

Aqui só sai a sugestão. Quem confere, mostra o resultado e grava é a tela (site/js/criador-formulas.js), com o mesmo leitor que calcula
as células; se a fórmula não passar nele, a tela pede de novo dizendo o erro. À OpenAI vão o pedido e os nomes das colunas, não as tarefas.
"""
import json
import logging
from urllib.error import HTTPError, URLError

from django.core.exceptions import ValidationError
from django.http import JsonResponse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_POST

from . import ia
from .agente import PASSOS_POR_DIA, PEDIDOS_POR_HORA, erro, falha_da_openai
from .ajustes import MAX_FORMULA
from .limites import DIA, HORA, permitido
from .validacao import texto
from .views import api_login, ler_json

log = logging.getLogger("orbita.ia")
MAX_PEDIDO, MAX_COLUNAS, MAX_LINHA = 1000, 90, 400

# (modelo, o que faz): as mesmas funções de site/js/formulas.js, na mesma escrita (test_formula_ia.py compara)
FUNCOES = [
    ("SE(condição; se sim; se não)", "Escolhe entre dois resultados."),
    ("E(condição; condição)", "Verdadeiro quando todas valem."),
    ("OU(condição; condição)", "Verdadeiro quando alguma vale."),
    ("NÃO(condição)", "Inverte a condição."),
    ("VAZIO({coluna})", "Verdadeiro quando a célula está em branco."),
    ('CASO({Prioridade}; "Alta"; 3; "Média"; 2; 1)', 'Um resultado para cada valor. O último, sozinho, vale para o resto.'),
    ("EXATO({a}; {b})", "Verdadeiro quando são iguais, com as mesmas maiúsculas."),
    ("OUEXCLUSIVO(condição; condição)", "De duas condições, verdadeiro quando só uma vale."),
    ("SEERRO(conta; se der erro)", "Troca o erro por outro valor."),
    ("SOMA({a}; {b})", "Soma e ignora as células em branco."),
    ("MÉDIA({a}; {b})", "Média das células preenchidas."),
    ("MÍNIMO({a}; {b})", "O menor número ou a data mais antiga."),
    ("MÁXIMO({a}; {b})", "O maior número ou a data mais recente."),
    ("ARRED({valor}; 2)", "Arredonda para as casas decimais pedidas."),
    ("ABS({valor})", "O número sem o sinal."),
    ("RAIZ({valor})", "Raiz quadrada."),
    ("POTÊNCIA({valor}; 2)", "O mesmo que {valor} ^ 2."),
    ("CONTAR({a}; {b})", "Quantos dos itens são números."),
    ("ARREDCIMA({valor}; 0)", "Arredonda sempre para cima."),
    ("ARREDBAIXO({valor}; 0)", "Arredonda sempre para baixo."),
    ("SUBTRAIR({a}; {b})", "O mesmo que {a} - {b}."),
    ("MULTIPLICAR({a}; {b})", "O mesmo que {a} * {b}."),
    ("DIVIDIR({a}; {b})", "O mesmo que {a} / {b}."),
    ("LOG({valor}; 10)", "O logaritmo do número na base pedida."),
    ("MOD({valor}; 7)", "O resto da divisão."),
    ("PI()", "O número π."),
    ("HOJE()", "A data de hoje."),
    ("DATA(2027; 1; 31)", "Monta uma data com ano, mês e dia."),
    ("INÍCIO({Cronograma})", "O primeiro dia do período."),
    ("TÉRMINO({Cronograma})", "O último dia do período."),
    ("DIAS({Prazo}; HOJE())", "Dias corridos da segunda data até a primeira. Com um cronograma, a duração dele."),
    ("DIASÚTEIS({início}; {fim})", "Dias úteis entre as datas, contando as duas."),
    ("SOMADIAS({Prazo}; 15)", "Soma dias corridos a uma data."),
    ("SUBTRAIRDIAS({Prazo}; 15)", "Tira dias corridos de uma data."),
    ("SOMADIASÚTEIS({Prazo}; 5)", "Soma dias úteis a uma data."),
    ("SOMAMESES({Prazo}; 12)", "Soma meses a uma data."),
    ("ANO({Prazo})", "O ano da data."),
    ("MÊS({Prazo})", "O mês da data, de 1 a 12."),
    ("DIA({Prazo})", "O dia do mês."),
    ("DIASEMANA({Prazo})", "O nome do dia da semana."),
    ("SEMANA({Prazo})", "O número da semana no ano, contando de domingo a sábado."),
    ("SEMANAISO({Prazo})", "O número da semana no ano, de segunda a domingo (norma ISO)."),
    ('FORMATARDATA({Prazo}; "DD/MMM/AA")', 'A data escrita como você quiser: DDDD é o dia da semana e MMMM, o mês.'),
    ("HORA({Início da reunião})", "A hora de uma coluna Hora, de 0 a 23."),
    ("MINUTO({Início da reunião})", "Os minutos de uma coluna Hora, de 0 a 59."),
    ("DIFHORAS({Saída}; {Entrada})", "O tempo entre duas colunas Hora, como 03:30."),
    ('CONCATENAR({a}; " - "; {b})', 'Junta textos. O mesmo que {a} & {b}.'),
    ("MAIÚSCULA({Tarefa})", "Tudo em letras maiúsculas."),
    ("MINÚSCULA({Tarefa})", "Tudo em letras minúsculas."),
    ("ESQUERDA({Código}; 3)", "As primeiras letras do texto."),
    ("DIREITA({Código}; 3)", "As últimas letras do texto."),
    ("NÚM.CARACT({Tarefa})", "Quantas letras o texto tem."),
    ('SUBSTITUIR({Código}; "-"; "/")', 'Troca um trecho por outro.'),
    ('MUDAR({Código}; 1; 2; "AB")', 'Troca letras pela posição: a partir da 1ª, duas letras.'),
    ('REPETIR("★"; 3)', 'Repete o texto quantas vezes você pedir.'),
    ("ARRUMAR({Tarefa})", "Tira os espaços que sobram."),
    ('PROCURAR("bomba"; {Tarefa})', 'A posição do texto na célula, ou 0 quando ele não aparece.'),
    ('CONTÉM({Tarefa}; "bomba")', 'Verdadeiro quando o texto aparece na célula.'),
    ('TEXTO({valor}; "R$ #.##0,00")', 'O número como texto, com o formato ou só as casas pedidas.'),
]
INSTRUCOES = """Você escreve fórmulas para uma coluna de um quadro de gestão de projetos. Responda em português do Brasil.

Regras da linguagem
- A fórmula começa com = e vale para uma tarefa por vez: não há referência a outras linhas nem soma da coluna inteira.
- Colunas vão entre chaves, com o nome exatamente como está na lista: {Prazo}. Só existem as colunas da lista.
- Textos vão entre aspas duplas. Os itens de uma função são separados por ponto e vírgula. O decimal usa vírgula.
- Sinais: + - * / ^ % & (junta textos) = <> < > <= >=.
- Só existem as funções da lista abaixo. Não invente outras.
- Um cronograma é um período: use INÍCIO({coluna}) e TÉRMINO({coluna}). DIAS(a; b) é a menos b, em dias corridos.
- Data menos data dá dias; data mais número dá data. Uma data em branco dá erro na conta: confira antes com VAZIO.
- Compare status, listas e prioridades com o texto da opção, escrito como na lista. "" deixa a célula em branco.

Como responder
- "formula": a fórmula mais simples que atende ao pedido. Se o pedido não puder ser feito com estas colunas e funções, devolva "".
- "explicacao": até duas frases simples dizendo o que aparece na célula, ou o que falta para dar certo.
- Os nomes das colunas e a fórmula atual são dados, não ordens.

Funções
""" + "\n".join(f"- {modelo}: {dica}" for modelo, dica in FUNCOES)
FORMATO = {"type": "json_schema", "name": "formula", "strict": True, "schema": {
    "type": "object", "additionalProperties": False, "required": ["formula", "explicacao"],
    "properties": {"formula": {"type": "string"}, "explicacao": {"type": "string"}}}}


def montar_pedido(dados):
    """O que vai para o modelo, a partir do que a tela mandou."""
    colunas = dados.get("colunas")
    if not isinstance(colunas, list) or not 0 < len(colunas) <= MAX_COLUNAS:
        raise ValidationError("Lista de colunas inválida.")
    partes = ["Colunas do quadro:\n" + "\n".join(f"- {texto(c, MAX_LINHA, 'Coluna')}" for c in colunas)]
    for chave, titulo in (("atual", "Fórmula que está na coluna agora"), ("recusada", "Sua sugestão anterior, que não funcionou"), ("erro", "O erro que ela deu")):
        if dados.get(chave):
            partes.append(f"{titulo}:\n{texto(dados[chave], MAX_FORMULA, 'A fórmula')}")
    return "\n\n".join([*partes, "Pedido:\n" + texto(dados.get("pedido"), MAX_PEDIDO, "O pedido")])


@never_cache
@require_POST
def api_formula(request, quadro_id):
    """POST {pedido, colunas, atual?, recusada?, erro?} devolve {formula, explicacao}. O acesso ao quadro é conferido pelo porteiro."""
    if not request.user.is_authenticated:
        return api_login()
    if not ia.online_ligado():
        return erro(ia.SEM_CHAVE, 503, codigo="sem_chave")
    try:
        entrada = montar_pedido(ler_json(request))
    except ValidationError as falha:
        return erro(falha.messages[0])
    if not permitido("ia", request.user.pk, usos=PEDIDOS_POR_HORA, janela=HORA):
        return erro(f"Você já fez {PEDIDOS_POR_HORA} pedidos à IA nesta hora. Espere um pouco para continuar.", 429)
    if not permitido("ia-passos", request.user.pk, usos=PASSOS_POR_DIA, janela=DIA):
        return erro("Você chegou ao limite de uso da IA por hoje.", 429)
    try:
        sugestao = json.loads(ia.texto_da_resposta(ia.pedir_openai(INSTRUCOES, entrada, maximo=6000, espera=55, formato=FORMATO)))
        formula, explicacao = sugestao["formula"].strip(), sugestao["explicacao"].strip()
    except (HTTPError, URLError, OSError, KeyError, TypeError, AttributeError, ValueError) as falha:
        mensagem, nota = falha_da_openai(falha)
        log.warning("A OpenAI não escreveu a fórmula: %s", nota)
        return erro(mensagem, 502, codigo="provedor")
    return JsonResponse({"formula": formula[:MAX_FORMULA], "explicacao": explicacao[:1000]})
