'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { formatar } = require('../site/js/ia-texto.js');

test('parágrafos, ênfase e código, com o resto escapado', () => {
  assert.equal(formatar('Olá, **Lia**.\nVeja *isto* e _aquilo_: `a*b`\n\nFim'), '<p>Olá, <strong>Lia</strong>.<br>Veja <em>isto</em> e <em>aquilo</em>: <code>a*b</code></p><p>Fim</p>');
  assert.equal(formatar('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>');
  assert.equal(formatar('2 * 3 * 4 e nome_do_arquivo'), '<p>2 * 3 * 4 e nome_do_arquivo</p>');
});

test('só links do próprio Órbita são clicáveis', () => {
  assert.equal(formatar('[Quadro](/app/quadros/1/)'), '<p><a href="/app/quadros/1/">Quadro</a></p>');
  for (const url of ['https://mal.com/?d=1', '//mal.com', 'javascript:alert(1)', '/sair/']) assert.ok(!formatar(`[Veja](${url})`).includes('<a'), url);
  assert.ok(!formatar('[x](/app/"onclick="y)').includes('"onclick'));
});

test('listas, títulos e tabelas', () => {
  assert.equal(formatar('Itens:\n- a\n- **b**\n1. c\n## T'), '<p>Itens:</p><ul><li>a</li><li><strong>b</strong></li></ul><ol><li>c</li></ol><h4>T</h4>');
  assert.equal(formatar('| A | B |\n|---|:--:|\n| 1 | <b> |\n| 2 |\nfim'),
    '<div class="ia-tabela"><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>&lt;b&gt;</td></tr><tr><td>2</td><td></td></tr></tbody></table></div><p>fim</p>');
  assert.equal(formatar('a | b'), '<p>a | b</p>');
  assert.equal(formatar(''), '');
});
