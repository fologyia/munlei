"""Leitura de CSV e XLSX como texto, e conversão de datas e números em pt-BR (sem acesso ao banco)."""
import csv
import re
import unicodedata
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from io import BytesIO, StringIO
from xml.etree import ElementTree
from zipfile import BadZipFile, ZipFile

from django.core.exceptions import ValidationError

MAX_BYTES = 5 * 1024 * 1024
MAX_DESCOMPACTADO = 60 * 1024 * 1024
MAX_LINHAS = 2000
MAX_COLUNAS = 100
NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
NS_REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
ILEGIVEL = "Não foi possível ler a planilha. Envie um arquivo CSV ou XLSX sem senha."


def normalizar(valor):
    sem_acento = unicodedata.normalize("NFKD", str(valor)).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9%]+", " ", sem_acento.lower()).strip()


# ---------------------------------------------------------------- arquivos

def ler_planilha(conteudo, aba=None):
    """Devolve (nomes das abas, aba lida, linhas de textos)."""
    if len(conteudo) > MAX_BYTES:
        raise ValidationError("A planilha passa do limite de 5 MB.")
    if conteudo[:4] == b"PK\x03\x04":
        try:
            return ler_xlsx(conteudo, aba)
        except (BadZipFile, ElementTree.ParseError, KeyError, ValueError, IndexError, OverflowError, NotImplementedError, RuntimeError):
            raise ValidationError(ILEGIVEL) from None
    if conteudo[:4] == b"\xd0\xcf\x11\xe0":  # .xls do Excel 97-2003, ou .xlsx com senha
        raise ValidationError("Este arquivo é do formato antigo do Excel (.xls) ou tem senha. No Excel, use Salvar como → Pasta de Trabalho do Excel (.xlsx), sem senha.")
    if b"\x00" in conteudo[:4096]:
        raise ValidationError(ILEGIVEL)
    try:
        texto = conteudo.decode("utf-8-sig")
    except UnicodeDecodeError:
        texto = conteudo.decode("cp1252", errors="replace")
    amostra = "\n".join(texto.splitlines()[:10])
    separador = max(";\t,", key=amostra.count)
    try:
        return [], "", limitar(csv.reader(StringIO(texto, newline=""), delimiter=separador))
    except csv.Error:
        raise ValidationError(ILEGIVEL) from None


def limitar(linhas):
    resultado = []
    for linha in linhas:
        if len(resultado) > MAX_LINHAS + 20:
            raise ValidationError(f"Importe até {MAX_LINHAS} linhas por vez.")
        resultado.append([str(valor).strip() for valor in linha[:MAX_COLUNAS]])
    while resultado and not any(resultado[-1]):
        resultado.pop()
    return resultado


def ler_xlsx(conteudo, aba=None):
    with ZipFile(BytesIO(conteudo)) as pacote:
        if sum(item.file_size for item in pacote.infolist()) > MAX_DESCOMPACTADO:
            raise ValidationError("A planilha é grande demais depois de descompactada.")

        def xml(nome):
            bruto = pacote.read(nome)
            if b"<!DOCTYPE" in bruto or b"<!ENTITY" in bruto:
                raise ValueError("XML com DTD")
            return ElementTree.fromstring(bruto)

        nomes = set(pacote.namelist())
        livro = xml("xl/workbook.xml")
        propriedades = livro.find(f"{NS}workbookPr")
        base1904 = propriedades is not None and propriedades.get("date1904") in ("1", "true")
        folhas = [(s.get("name"), s.get(f"{NS_REL}id")) for s in livro.iter(f"{NS}sheet") if s.get("state", "visible") == "visible"]
        abas = [nome for nome, _ in folhas]
        aba = aba if aba in abas else abas[0]
        destinos = {r.get("Id"): r.get("Target") for r in xml("xl/_rels/workbook.xml.rels")}
        alvo = destinos[dict(folhas)[aba]]
        alvo = alvo.lstrip("/") if alvo.startswith("/") else f"xl/{alvo}"
        textos = []
        if "xl/sharedStrings.xml" in nomes:
            textos = [texto_rico(si) for si in xml("xl/sharedStrings.xml").iter(f"{NS}si")]
        formatos = ler_formatos(xml("xl/styles.xml")) if "xl/styles.xml" in nomes else []
        linhas = []
        for linha in xml(alvo).iter(f"{NS}row"):
            numero = int(linha.get("r") or len(linhas) + 1)
            if numero > MAX_LINHAS + 21:
                if any(c.find(f"{NS}v") is not None for c in linha):
                    raise ValidationError(f"Importe até {MAX_LINHAS} linhas por vez.")
                continue
            while len(linhas) < numero:
                linhas.append([])
            valores = linhas[numero - 1]
            for celula in linha.iter(f"{NS}c"):
                coluna = indice_da_coluna(celula.get("r")) if celula.get("r") else len(valores)
                if coluna >= MAX_COLUNAS:
                    continue
                while len(valores) <= coluna:
                    valores.append("")
                valores[coluna] = valor_da_celula(celula, textos, formatos, base1904)
    return abas, aba, limitar(linhas)


def texto_rico(elemento):
    """Junta os trechos do texto, sem a transcrição fonética (rPh)."""
    partes = [elemento.findtext(f"{NS}t") or ""]
    partes += [trecho.findtext(f"{NS}t") or "" for trecho in elemento.findall(f"{NS}r")]
    return "".join(partes)


def indice_da_coluna(referencia):
    indice = 0
    for letra in re.match(r"[A-Z]+", referencia).group():
        indice = indice * 26 + ord(letra) - 64
    return indice - 1


def ler_formatos(estilos):
    """Tipo de cada estilo de célula: "data", "pct" ou ""."""
    codigos = {int(f.get("numFmtId")): f.get("formatCode", "") for f in estilos.iter(f"{NS}numFmt")}

    def tipo(numero):
        if 14 <= numero <= 17 or numero == 22:
            return "data"
        if numero in (9, 10):
            return "pct"
        codigo = re.sub(r'"[^"]*"|\\.|\[[^\]]*\]', "", codigos.get(numero, "")).lower()
        return "pct" if "%" in codigo else "data" if re.search(r"[dy]", codigo) else ""
    xfs = estilos.find(f"{NS}cellXfs")
    return [tipo(int(xf.get("numFmtId", 0))) for xf in xfs] if xfs is not None else []


def valor_da_celula(celula, textos, formatos, base1904):
    tipo, valor = celula.get("t", "n"), celula.findtext(f"{NS}v")
    if tipo == "inlineStr":
        interno = celula.find(f"{NS}is")
        return texto_rico(interno) if interno is not None else ""
    if valor is None or tipo == "e":
        return ""
    if tipo == "s":
        return textos[int(valor)]
    if tipo == "b":
        return "Sim" if valor == "1" else "Não"
    if tipo != "n":
        return valor
    estilo = int(celula.get("s", 0))
    formato = formatos[estilo] if estilo < len(formatos) else ""
    numero = float(valor)
    if formato == "data":
        return data_serial(numero, base1904).isoformat()
    if formato == "pct":
        return f"{numero * 100:.10g}%".replace(".", ",")
    return f"{numero:.12g}".replace(".", ",")


def data_serial(numero, base1904=False):
    return (date(1904, 1, 1) if base1904 else date(1899, 12, 30)) + timedelta(days=int(numero))


# ---------------------------------------------------------------- valores

def ler_data(valor):
    """AAAA-MM-DD, DD/MM/AAAA, DD/MM/AA (com dia da semana ou hora opcionais) ou número de série do Excel."""
    texto = valor.strip()
    try:
        if achado := re.search(r"(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)", texto):
            data = date(*map(int, achado.groups()))
        elif achado := re.search(r"(?<!\d)(\d{1,2})[/.](\d{1,2})[/.](\d{4}|\d{2})(?!\d)", texto):
            dia, mes, ano = map(int, achado.groups())
            data = date(ano + 2000 if ano < 100 else ano, mes, dia)
        elif re.fullmatch(r"\d{5}", texto):
            data = data_serial(int(texto))
        else:
            raise ValueError
        if data.year < 1900:
            raise ValueError
        return data
    except ValueError:
        raise ValidationError(f"data inválida: “{valor[:40]}”") from None


def ler_numero(valor):
    """Número em pt-BR, com unidade opcional (h, dias, %)."""
    texto = re.sub(r"\s*(%|horas?|hrs?|hh|h|dias?|d)\s*\??$", "", valor.strip().lower()).replace("\u00a0", "").replace(" ", "")
    if "," in texto:
        texto = texto.replace(".", "").replace(",", ".")
    elif re.fullmatch(r"[+-]?\d{1,3}(\.\d{3})+", texto):
        texto = texto.replace(".", "")
    try:
        if not re.fullmatch(r"[+-]?\d+(\.\d+)?", texto):
            raise InvalidOperation
        return Decimal(texto)
    except InvalidOperation:
        raise ValidationError(f"número inválido: “{valor[:40]}”") from None
