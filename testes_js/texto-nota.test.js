'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const T = require('../site/js/texto-nota.js');

test('marcas viram HTML e o resto é escapado', () => {
  assert.equal(T.formatar('**a** _b_ __c__ ~~d~~'), '<strong>a</strong> <em>b</em> <u>c</u> <s>d</s>');
  assert.equal(T.formatar('**_a_**'), '<strong><em>a</em></strong>');
  assert.equal(T.formatar('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(T.formatar('`<b>**x**`'), '<code>&lt;b&gt;**x**</code>');
  assert.equal(T.formatar('nome_do_arquivo_final.dwg e 2 ** 3 ** 4'), 'nome_do_arquivo_final.dwg e 2 ** 3 ** 4');
});

test('links e menções não são relidos como marcas', () => {
  const link = (u) => `<a target="_blank" rel="noopener" href="${u}">${u}</a>`;
  assert.equal(T.formatar('https://x.com/a_b_c__d__'), link('https://x.com/a_b_c__d') + '__');
  assert.equal(T.formatar('**https://x.com/a**.'), `<strong>${link('https://x.com/a')}</strong>.`);
  assert.equal(T.formatar('veja https://x.com/a_(b).'), `veja ${link('https://x.com/a_(b)')}.`);
  assert.equal(T.formatar('https://x.com/"onclick="y'), link('https://x.com/&quot;onclick=&quot;y'));
  assert.equal(T.formatar('@[Ana_B_]{a1} \uE0000\uE001'), '<mark class="qi-mention">@Ana_B_</mark> 0');
});

test('linhas: listas, subtítulo e citação', () => {
  const b = (t) => `<span class="qi-bullet">${t}</span>`;
  assert.equal(T.formatar('- a\n1. b\n- [ ] c\n- [x] d'), [b('• a'), b('1. b'), b('☐ c'), b('☑ d')].join('\n'));
  assert.equal(T.formatar('## T\n> cita'), '<strong class="qi-subtitulo">T</strong>\n<span class="qi-citacao">cita</span>');
});

test('a barra põe e tira a mesma marca', () => {
  const posto = T.envolver('um dois', 3, 7, '**');
  assert.deepEqual(posto, { texto: 'um **dois**', inicio: 5, fim: 9 });
  assert.deepEqual(T.envolver(posto.texto, posto.inicio, posto.fim, '**'), { texto: 'um dois', inicio: 3, fim: 7 });
  assert.equal(T.prefixar('a\nb\nc', 0, 3, '1. ').texto, '1. a\n2. b\nc');
  assert.equal(T.prefixar('1. a\n2. b', 0, 9, '- ').texto, '- a\n- b');
  assert.equal(T.prefixar('- a\n- b', 0, 7, '- ').texto, 'a\nb');
  assert.deepEqual(T.prefixar('', 0, 0, '- '), { texto: '- ', inicio: 2, fim: 2 });
});
