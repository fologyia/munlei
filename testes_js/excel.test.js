/* node --test testes_js/*.test.js */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const X = require('../site/js/excel.js');

/** Abre o zip pelo índice do fim, como o Excel faz. */
function abrir(bytes) {
  const b = Buffer.from(bytes), fim = b.lastIndexOf(Buffer.from('504b0506', 'hex')), arquivos = {};
  for (let i = 0, p = b.readUInt32LE(fim + 16); i < b.readUInt16LE(fim + 10); i++) {
    const [metodo, crc, tamanho, original, nome, inicio] = [b.readUInt16LE(p + 10), b.readUInt32LE(p + 16), b.readUInt32LE(p + 20), b.readUInt32LE(p + 24), b.readUInt16LE(p + 28), b.readUInt32LE(p + 42)];
    const rotulo = b.toString('utf8', p + 46, p + 46 + nome), dados = b.subarray(inicio + 30 + nome, inicio + 30 + nome + tamanho);
    const texto = metodo === 8 ? zlib.inflateRawSync(dados) : dados;
    assert.equal(b.readUInt32LE(inicio), 0x04034b50);
    assert.equal(texto.length, original);
    assert.equal(zlib.crc32(texto), crc);
    arquivos[rotulo] = texto.toString('utf8');
    p += 46 + nome;
  }
  return arquivos;
}
const pasta = (celulas, extra = {}) => ({ nome: 'Obra', colunas: celulas.map(() => 12), linhas: [{ celulas }], ...extra });

test('texto, número, data e cor', async () => {
  const z = abrir(await X.montar([pasta([{ v: 'Vão & <aço> "1"\u0007' }, { v: 12.5, tipo: 'numero', formato: '#,##0.0" h"' }, { v: '2026-12-07', tipo: 'data' }, { v: '=SOMA(A1)', fundo: '#00c875' }, null, { v: 'sem data', tipo: 'data' }])]));
  const folha = z['xl/worksheets/sheet1.xml'];
  assert.match(folha, /Vão &amp; &lt;aço&gt; &quot;1&quot;<\/t>/);
  assert.match(folha, /<c r="B1" s="\d+"><v>12\.5<\/v>/);
  assert.match(folha, /<c r="C1" s="\d+"><v>46363<\/v>/);
  assert.match(folha, /<c r="D1" s="\d+" t="inlineStr"><is><t xml:space="preserve">=SOMA\(A1\)/);
  assert.doesNotMatch(folha, /<f>/);
  assert.match(folha, /<c r="F1"[^>]*t="inlineStr"/);
  assert.match(z['xl/styles.xml'], /formatCode="#,##0\.0&quot; h&quot;".*formatCode="dd\/mm\/yyyy".*FF00C875/s);
});
test('nomes de pasta válidos e sem repetir', async () => {
  const z = abrir(await X.montar([pasta([{ v: 1 }], { nome: 'NTI/OS: [2027] com um nome comprido demais' }), pasta([{ v: 1 }], { nome: 'Obra' }), pasta([{ v: 1 }], { nome: 'obra' })]));
  const nomes = [...z['xl/workbook.xml'].matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(nomes[0].length <= 31 && !/[[\]:*?/\\]/.test(nomes[0]));
  assert.deepEqual(nomes.slice(1), ['Obra', 'obra 2']);
});
test('subitens agrupados, painel fixo e filtro', async () => {
  const folha = abrir(await X.montar([{ nome: 'A', colunas: [10], congelar: [1, 1], filtro: 'A1:A2', linhas: [{ celulas: [{ v: 'a' }] }, { nivel: 1, celulas: [{ v: 'b', recuo: 1 }] }] }]))['xl/worksheets/sheet1.xml'];
  assert.match(folha, /<pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"\/>/);
  assert.match(folha, /<row r="2" outlineLevel="1">/);
  assert.match(folha, /<autoFilter ref="A1:A2"\/>/);
});
test('letras das colunas e datas do Excel', () => {
  assert.deepEqual([0, 25, 26, 51, 52, 701, 702].map(X.letra), ['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA']);
  assert.deepEqual(['2027-01-01T12:00', '1800-01-01', '', 'ontem'].map(X.serial), [46388.5, null, null, null]);
});
