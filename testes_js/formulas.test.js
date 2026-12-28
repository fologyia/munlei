/* node --test testes_js/*.test.js */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../site/js/formulas.js');

const LINHA = {
  a: 10, b: 4, zero: 0, nada: null, texto: 'Bomba P-101', outro: 'bomba p-101', prazo: { data: '2027-01-15' }, semprazo: null,
  crono: { inicio: '2027-01-04', fim: '2027-01-15' }, semcrono: { inicio: '', fim: '' }, marcado: true,
};
const conta = (fonte, extra = {}) => F.calcular(F.analisar(fonte), {
  valor: (id) => (id in LINHA ? LINHA[id] : null), hoje: '2027-01-10', ...extra,
});
const v = (fonte, extra) => {
  const r = conta(fonte, extra);
  assert.equal(r.erro, undefined, `${fonte}: ${r.erro}`);
  return r.v;
};
const recusa = (fonte, trecho) => assert.throws(() => F.analisar(fonte), (e) => e instanceof F.ErroFormula && e.message.includes(trecho), fonte);

test('contas, precedência e decimais em português', () => {
  assert.equal(v('={a} + {b} * 2'), 18);
  assert.equal(v('=({a} + {b}) * 2'), 28);
  assert.equal(v('=1,5 + 0.5'), 2);
  assert.equal(v('=-2 ^ 2'), 4); // como no Excel
  assert.equal(v('=10 - 3 - 2'), 5);
  assert.equal(v('={a} * 10%'), 1);
  assert.equal(v('=ARRED(2,345; 2)'), 2.35);
  assert.equal(v('=ARRED(1,005; 2)'), 1.01);
  assert.equal(v('=ARRED(-2,5)'), -3);
  assert.equal(v('=ARRED(1234; -2)'), 1200);
  assert.equal(v('=MOD(-3; 7)'), 4);
  assert.equal(v('=RAIZ(POTÊNCIA(3;2) + 16)'), 5);
});

test('condições, lógica e nomes sem acento ou em inglês', () => {
  assert.equal(v('=SE({a} > 5; "Alto"; "Baixo")'), 'Alto');
  assert.equal(v('=if({a} > 50, "Alto", "Baixo")'), 'Baixo');
  assert.equal(v('=SE(E({a} > 5; {b} < 3); 1; 2)'), 2);
  assert.equal(v('=SE(OU({a} > 5; {b} < 3); 1; 2)'), 1);
  assert.equal(v('=NAO({marcado})'), false);
  assert.equal(v('={texto} = {outro}'), true);
  assert.equal(v('=SE({a} > 5; "ok")'), 'ok');
  assert.equal(v('=SE({a} > 50; "ok")'), '');
  assert.equal(v('=SE(FALSO; 1/0; 7)'), 7); // o lado que não vale não é calculado
  assert.equal(v('=SEERRO({a}/{zero}; "sem base")'), 'sem base');
});

test('somas ignoram células em branco', () => {
  assert.equal(v('=SOMA({a}; {b}; {nada})'), 14);
  assert.equal(v('=MÉDIA({a}; {b}; {nada})'), 7);
  assert.equal(v('=MÍNIMO({a}; {b}; {nada})'), 4);
  assert.equal(v('=MÁXIMO({a}; {b})'), 10);
  assert.equal(v('={a} + {nada}'), 10);
});

test('linha sem dados fica em branco; com VAZIO, vale o que foi escrito', () => {
  assert.equal(v('={nada} * 2'), null);
  assert.equal(v('={semprazo} - HOJE()'), null);
  assert.equal(v('=DIAS({semcrono})'), null);
  assert.equal(v('=SE(VAZIO({semprazo}); "Sem prazo"; "Com prazo")'), 'Sem prazo');
  assert.equal(v('=SE(VAZIO({nada}); 0; 1)'), 0);
  assert.match(conta('={a} / {nada}').erro, /zero/);
});

test('datas, períodos e dias úteis com feriado', () => {
  const feriado = (d) => d === '2027-01-12';
  assert.equal(v('={prazo} - HOJE()'), 5);
  assert.equal(v('=DIAS({prazo}; HOJE())'), 5);
  assert.equal(v('=DIAS({crono})'), 12);
  assert.equal(v('=DIASÚTEIS({crono})'), 10);
  assert.equal(v('=DIASÚTEIS({crono})', { feriado }), 9);
  assert.equal(v('=DIASUTEIS({prazo}; HOJE())'), -5);
  assert.deepEqual(v('=SOMADIASÚTEIS({prazo}; 1)'), { data: '2027-01-18' });
  assert.deepEqual(v('=SOMADIASÚTEIS("11/01/2027"; 1)', { feriado }), { data: '2027-01-13' });
  assert.deepEqual(v('=SOMADIAS({prazo}; -15)'), { data: '2026-12-31' });
  assert.deepEqual(v('=SOMAMESES("31/01/2027"; 1)'), { data: '2027-02-28' });
  assert.deepEqual(v('=TÉRMINO({crono}) + 1'), { data: '2027-01-16' });
  assert.deepEqual(v('=MÁXIMO({prazo}; HOJE())'), { data: '2027-01-15' });
  assert.deepEqual(v('=DATA(2027; 2; 28)'), { data: '2027-02-28' });
  assert.match(conta('=DATA(2027; 2; 30)').erro, /não existe/);
  assert.equal(v('=ANO({prazo}) & "/" & MÊS({prazo})'), '2027/1');
  assert.equal(v('=DIASEMANA({prazo})'), 'sexta-feira');
  assert.equal(v('=SE({prazo} < HOJE(); "Atrasada"; "Em dia")'), 'Em dia');
  assert.equal(v('={semprazo} < HOJE()'), false);
  assert.equal(v('={prazo} = "15/01/2027"'), true);
});

test('textos', () => {
  assert.equal(v('={texto} & " · " & {a}'), 'Bomba P-101 · 10');
  assert.equal(v('=MAIÚSCULA(ESQUERDA({texto}; 5))'), 'BOMBA');
  assert.equal(v('=DIREITA({texto}; 3)'), '101');
  assert.equal(v('=NÚM.CARACT({texto})'), 11);
  assert.equal(v('=SUBSTITUIR({texto}; "-"; "$&")'), 'Bomba P$&101');
  assert.equal(v('=CONTÉM({texto}; "BÓMBA")'), true);
  assert.equal(v('=TEXTO(1234,5; 2)'), '1.234,50');
  assert.equal(v('="Diz ""oi"""'), 'Diz "oi"');
  assert.equal(v('={prazo} & ""'), '15/01/2027');
});

test('erros explicam o que corrigir', () => {
  recusa('=', 'Escreva a fórmula');
  recusa('=SE({a} > 1; "x"', 'Falta fechar o parêntese de SE');
  recusa('=SE({a})', 'Confira os itens de SE');
  recusa('={a} {b}', 'Falta um sinal');
  recusa('={a} +', 'incompleta');
  recusa('=XPTO(1)', 'não existe');
  recusa('=Horas + 1', 'chaves');
  recusa('="aberto', 'aspas');
  recusa('={a', 'chave');
  recusa('=(1))', 'parêntese a mais');
  recusa('=' + '('.repeat(80) + '1' + ')'.repeat(80), 'parênteses demais');
  assert.match(conta('={texto} * 2').erro, /não é um número/);
  assert.match(conta('=RAIZ(-1)').erro, /negativo/);
  assert.match(conta('=10 ^ 999').erro, /resultado/);
});

test('nomes na tela, ids no arquivo', () => {
  const colunas = [{ id: 'c1', nome: 'Horas' }, { id: 'c2', nome: 'Horas' }, { id: 'c3', nome: 'Valor {R$}' }];
  const guardada = F.paraArquivo('=SE({horas} > {Horas (2)}; "{Horas}"; {Valor R$})', colunas);
  assert.equal(guardada, '=SE({c1} > {c2}; "{Horas}"; {c3})');
  assert.equal(F.paraTela(guardada, colunas), '=SE({Horas} > {Horas (2)}; "{Horas}"; {Valor R$})');
  assert.deepEqual(F.referencias(guardada), ['c1', 'c2', 'c3']);
  assert.throws(() => F.paraArquivo('={Custo}', colunas), /Não existe a coluna “Custo”/);
  assert.equal(F.paraTela('={c9} + 1', colunas), '={coluna removida} + 1');
});

test('todos os modelos da ajuda são fórmulas válidas', () => {
  for (const [, lista] of F.funcoes) for (const f of lista) {
    if (/condição|se sim|conta/.test(f.modelo)) continue;
    F.analisar('=' + f.modelo);
  }
});
