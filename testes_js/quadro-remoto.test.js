// Rode com: node --test "testes_js/*.test.js"
const test = require('node:test');
const assert = require('node:assert/strict');

globalThis.window = globalThis;
require('../site/js/quadro-remoto.js');
const combinar = globalThis.combinarQuadros;

const quadro = (abas, colunas = ['status']) => ({
  titulo: 'Q', grupos: [{ id: 'g1', nome: 'G' }], tarefas: [],
  layout: { colunas: colunas.map((id) => ({ id, tipo: id, nome: id })), abas: [{ id: 'tabela', tipo: 'tabela', nome: 'Quadro' }, ...abas] },
});
const aba = (tipo, mais = {}) => ({ id: tipo, tipo, nome: tipo, ...mais });
const abas = (q) => q.layout.abas.map((a) => a.id);

test('abas diferentes criadas em dois aparelhos ficam as duas', () => {
  assert.deepEqual(abas(combinar(quadro([]), quadro([aba('gantt')]), quadro([aba('painel')]))).sort(), ['gantt', 'painel', 'tabela']);
});

test('a mesma aba criada nos dois lados é uma só, a que já está gravada', () => {
  const junto = combinar(quadro([]), quadro([aba('painel', { widgets: [{ id: 'a' }] })]), quadro([aba('painel', { widgets: [{ id: 'b' }] })]));
  assert.deepEqual(abas(junto), ['tabela', 'painel']);
  assert.equal(junto.layout.abas[1].widgets[0].id, 'b');
});

test('coluna nova de um lado e aba nova do outro não se atrapalham', () => {
  const junto = combinar(quadro([]), quadro([], ['status', 'farol']), quadro([aba('gantt')]));
  assert.deepEqual([junto.layout.colunas.map((c) => c.id), abas(junto)], [['status', 'farol'], ['tabela', 'gantt']]);
});

test('o mesmo nome mudado para dois valores continua sendo conflito', () => {
  const com = (nome) => quadro([aba('gantt', { nome })]);
  assert.equal(combinar(com('A'), com('B'), com('C')), null);
  assert.equal(combinar(com('A'), com('A'), com('C')).layout.abas[1].nome, 'C');
});
