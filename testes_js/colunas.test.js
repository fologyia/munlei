'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../site/js/colunas-extras.js');

test('números com unidade, casas e resumo', () => {
  assert.equal(C.formatarNumero({ unidade: 'R$', lado: 'antes', casas: 2 }, -1234.5), '-R$ 1.234,50');
  assert.equal(C.formatarNumero({ unidade: 'kg' }, 0.1 + 0.2), '0,3 kg');
  assert.equal(C.formatarNumero({ unidade: '%' }, 12), '12%');
  assert.equal(C.agregar('soma', [0.1, 0.2, null, NaN]), 0.3);
  assert.equal(C.agregar('mediana', [9, 1, 4]), 4);
  assert.equal(C.agregar('mediana', [1, 2, 3, 4]), 2.5);
  assert.equal(C.agregar('contar', [0, 0]), 2);
  assert.equal(C.agregar('media', []), null);
  assert.equal(C.agregar('nenhum', [1]), null);
});

test('cronômetro soma as sessões', () => {
  const contando = C.alternarCronometro('60', 10_000);
  assert.equal(contando, '60|10000');
  assert.equal(C.segundosDe(contando, 40_000), 90);
  assert.equal(C.alternarCronometro(contando, 40_000), '90');
  assert.equal(C.segundosDe(contando, 0), 60); // relógio adiantado não tira tempo
  assert.equal(C.segundosDe('lixo', 0), 0);
  assert.equal(C.duracao(3 * 3600 + 5), '03:00:05');
  assert.deepEqual(['1:30', '1h30', '1,5 h', '45 min', '2'].map(C.lerDuracao), [5400, 5400, 5400, 2700, 7200]);
  assert.equal(C.lerDuracao('1:75'), null);
});

test('texto colado vira valor ou explica o erro', () => {
  const v = (tipo, texto) => C.ler(tipo, texto).valor;
  assert.equal(v('hora', '9h'), '09:00');
  assert.equal(v('hora', '1430'), '14:30');
  assert.ok(C.ler('hora', '25:00').erro);
  assert.equal(v('avaliacao', '★★★'), '3');
  assert.equal(v('avaliacao', '0'), '');
  assert.ok(C.ler('avaliacao', '6').erro);
  assert.equal(v('email', 'mailto:ana@exemplo.com'), 'ana@exemplo.com');
  assert.ok(C.ler('email', 'ana@exemplo').erro);
  assert.equal(v('telefone', '(31) 3333-0000 ramal 12'), '(31) 3333-0000 ramal 12');
  assert.equal(C.discar('+55 (31) 3333-0000 ramal 12'), '+553133330000,12');
  assert.ok(C.ler('telefone', 'ligar depois').erro);
  assert.equal(v('pais', 'brasil'), 'BR');
  assert.equal(v('cor', '#00FF00'), '#00ff00');
  assert.ok(C.ler('cor', 'verde').erro);
  assert.equal(v('fuso', 'America/Sao_Paulo'), 'America/Sao_Paulo');
  assert.ok(C.ler('votacao', 'x').erro);
  assert.equal(v('local', '  Rua  A '), 'Rua A');
});
