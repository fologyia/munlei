/* Monta um arquivo .xlsx no navegador, sem biblioteca: pastas com texto, número, data, cor e linhas agrupadas.

   montar([{ nome, colunas: [largura], linhas: [{ nivel, altura, celulas: [célula ou null] }], congelar: [linhas, colunas], filtro: 'A4:K20' }])
   Célula: { v, tipo: 'texto' | 'numero' | 'data' | 'datahora', formato, negrito, tamanho, cor, fundo, alinhar, recuo, quebra, borda }.
   Um texto é sempre gravado como texto: "=SOMA(...)" escrito numa tarefa nunca vira fórmula no Excel. */
(function (raiz) {
  'use strict';
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const RELACOES = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const CABECALHO = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const MAX_TEXTO = 32767; // o limite de uma célula do Excel
  const FORMATOS = { data: 'dd/mm/yyyy', datahora: 'dd/mm/yyyy hh:mm' };

  /** Sem os caracteres de controle que o XML proíbe e que fariam o Excel recusar o arquivo. */
  const limpo = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
  const esc = (s) => limpo(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const letra = (i) => (i < 26 ? '' : letra(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));

  /** "2027-03-01" ou "2027-03-01T14:30" no número de dias que o Excel usa; null quando não é data. */
  function serial(texto) {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(texto || '');
    if (!m) return null;
    const dias = Date.UTC(m[1], m[2] - 1, m[3]) / 86400000 + 25569;
    return dias > 60 ? dias + (m[4] ? (Number(m[4]) * 60 + Number(m[5])) / 1440 : 0) : null;
  }
  function nomeDaPasta(nome, usados) {
    const base = limpo(nome).replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Planilha';
    let livre = base;
    for (let i = 2; usados.has(livre.toLowerCase()); i++) livre = `${base.slice(0, 31 - String(i).length - 1)} ${i}`;
    usados.add(livre.toLowerCase());
    return livre;
  }

  /** Junta os estilos iguais: o arquivo guarda cada um uma vez e a célula aponta para ele. */
  function criarEstilos() {
    const lista = (primeiros) => {
      const itens = [...primeiros];
      return { itens, de: (x) => { const i = itens.indexOf(x); return i < 0 ? itens.push(x) - 1 : i; } };
    };
    const fonte = (c) => `<font>${c.negrito ? '<b/>' : ''}<sz val="${c.tamanho || 11}"/><color rgb="FF${(c.cor || '#323338').slice(1).toUpperCase()}"/><name val="Calibri"/><family val="2"/></font>`;
    const fontes = lista([fonte({})]);
    const fundos = lista(['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>']);
    const lado = (n) => `<${n} style="thin"><color rgb="FFD0D4E4"/></${n}>`;
    const bordas = lista(['<border><left/><right/><top/><bottom/><diagonal/></border>', `<border>${['left', 'right', 'top', 'bottom'].map(lado).join('')}<diagonal/></border>`]);
    const numeros = lista([]), xfs = lista(['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>']), prontos = new Map();
    return {
      de(c) {
        const formato = c.formato || FORMATOS[c.tipo] || '';
        const chave = [formato, c.negrito, c.tamanho, c.cor, c.fundo, c.alinhar, c.recuo, c.quebra, c.borda].join('|');
        if (!prontos.has(chave)) {
          const fundo = c.fundo ? fundos.de(`<fill><patternFill patternType="solid"><fgColor rgb="FF${c.fundo.slice(1).toUpperCase()}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
          const alinhar = ` horizontal="${c.alinhar || (c.recuo ? 'left' : 'general')}"${c.recuo ? ` indent="${c.recuo}"` : ''}${c.quebra ? ' wrapText="1"' : ''}`;
          prontos.set(chave, xfs.de(`<xf numFmtId="${formato ? 164 + numeros.de(formato) : 0}" fontId="${fontes.de(fonte(c))}" fillId="${fundo}" borderId="${c.borda ? 1 : 0}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"${alinhar}/></xf>`));
        }
        return prontos.get(chave);
      },
      xml() {
        const bloco = (nome, itens) => (itens.length ? `<${nome} count="${itens.length}">${itens.join('')}</${nome}>` : '');
        return `${CABECALHO}<styleSheet xmlns="${NS}">${bloco('numFmts', numeros.itens.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(f)}"/>`))}${bloco('fonts', fontes.itens)}${bloco('fills', fundos.itens)}${bloco('borders', bordas.itens)}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${bloco('cellXfs', xfs.itens)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
      },
    };
  }

  function celula(c, ref, estilos) {
    if (!c) return '';
    const s = estilos.de(c), n = c.tipo === 'data' || c.tipo === 'datahora' ? serial(c.v) : c.tipo === 'numero' ? c.v : null;
    if (typeof n === 'number' && Number.isFinite(n)) return `<c r="${ref}" s="${s}"><v>${n}</v></c>`;
    const texto = limpo(c.v).slice(0, MAX_TEXTO);
    return texto ? `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(texto)}</t></is></c>` : `<c r="${ref}" s="${s}"/>`;
  }
  function xmlDaPasta(p, estilos) {
    const [l, c] = p.congelar || [0, 0], niveis = Math.max(0, ...p.linhas.map((x) => x.nivel || 0));
    const painel = l || c ? `<pane${c ? ` xSplit="${c}"` : ''}${l ? ` ySplit="${l}"` : ''} topLeftCell="${letra(c)}${l + 1}" activePane="${l && c ? 'bottomRight' : l ? 'bottomLeft' : 'topRight'}" state="frozen"/>` : '';
    const linhas = p.linhas.map((x, i) => `<row r="${i + 1}"${x.altura ? ` ht="${x.altura}" customHeight="1"` : ''}${x.nivel ? ` outlineLevel="${x.nivel}"` : ''}>${x.celulas.map((k, j) => celula(k, letra(j) + (i + 1), estilos)).join('')}</row>`);
    return `${CABECALHO}<worksheet xmlns="${NS}"><sheetPr><outlinePr summaryBelow="0"/><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView showGridLines="0" workbookViewId="0">${painel}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"${niveis ? ` outlineLevelRow="${niveis}"` : ''}/><cols>${p.colunas.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${linhas.join('')}</sheetData>${p.filtro ? `<autoFilter ref="${p.filtro}"/>` : ''}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/></worksheet>`;
  }

  // ---------------------------------------------------------------- zip
  const TABELA = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n; });
  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = TABELA[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  async function comprimir(bytes) {
    try {
      const fluxo = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(fluxo).arrayBuffer());
    } catch { return null; } // navegador antigo: vai sem compressão
  }
  async function zipar(arquivos) {
    const partes = [], indice = [], texto = new TextEncoder();
    let posicao = 0;
    const registro = (assinatura, campos) => {
      const b = new Uint8Array(4 + campos.reduce((n, [t]) => n + t, 0)), v = new DataView(b.buffer);
      v.setUint32(0, assinatura, true);
      let p = 4;
      for (const [t, n] of campos) { if (t === 2) v.setUint16(p, n, true); else v.setUint32(p, n, true); p += t; }
      return b;
    };
    for (const [nome, conteudo] of arquivos) {
      const rotulo = texto.encode(nome), bruto = texto.encode(conteudo), menor = await comprimir(bruto), dados = menor || bruto;
      // versão, opções, método, hora e data fixas (01/01/1980), crc, tamanhos e tamanho do nome
      const comum = [[2, 20], [2, 0], [2, menor ? 8 : 0], [2, 0], [2, 33], [4, crc32(bruto)], [4, dados.length], [4, bruto.length], [2, rotulo.length], [2, 0]];
      partes.push(registro(0x04034b50, comum), rotulo, dados);
      indice.push(registro(0x02014b50, [[2, 20], ...comum, [2, 0], [2, 0], [2, 0], [4, 0], [4, posicao]]), rotulo);
      posicao += 30 + rotulo.length + dados.length;
    }
    const tamanho = indice.reduce((n, b) => n + b.length, 0);
    partes.push(...indice, registro(0x06054b50, [[2, 0], [2, 0], [2, arquivos.length], [2, arquivos.length], [4, tamanho], [4, posicao], [2, 0]]));
    const tudo = new Uint8Array(partes.reduce((n, b) => n + b.length, 0));
    let p = 0;
    for (const b of partes) { tudo.set(b, p); p += b.length; }
    return tudo;
  }

  async function montar(pastas) {
    const estilos = criarEstilos(), usados = new Set(), nomes = pastas.map((p) => nomeDaPasta(p.nome, usados));
    const folhas = pastas.map((p) => xmlDaPasta(p, estilos));
    const tipo = (parte, qual) => `<Override PartName="/xl/${parte}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${qual}+xml"/>`;
    const relacao = (id, qual, alvo) => `<Relationship Id="${id}" Type="${RELACOES}/${qual}" Target="${alvo}"/>`;
    const relacoes = (corpo) => `${CABECALHO}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${corpo}</Relationships>`;
    return zipar([
      ['[Content_Types].xml', `${CABECALHO}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${tipo('workbook', 'sheet.main')}${tipo('styles', 'styles')}${folhas.map((_, i) => tipo(`worksheets/sheet${i + 1}`, 'worksheet')).join('')}</Types>`],
      ['_rels/.rels', relacoes(relacao('rId1', 'officeDocument', 'xl/workbook.xml'))],
      ['xl/workbook.xml', `${CABECALHO}<workbook xmlns="${NS}" xmlns:r="${RELACOES}"><sheets>${nomes.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels', relacoes(folhas.map((_, i) => relacao(`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`)).join('') + relacao(`rId${folhas.length + 1}`, 'styles', 'styles.xml'))],
      ['xl/styles.xml', estilos.xml()],
      ...folhas.map((xml, i) => [`xl/worksheets/sheet${i + 1}.xml`, xml]),
    ]);
  }

  const api = { montar, serial, letra, TIPO: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.orbitaExcel = api;
})(typeof window === 'undefined' ? globalThis : window);
