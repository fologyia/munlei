/* Relatório por coordenador: filtros na hora, impressão (que também salva em PDF) e a mesma informação em Excel. */
(() => {
  const raiz = document.querySelector('[data-relatorio]');
  if (!raiz) return;
  const X = window.orbitaExcel, d = JSON.parse(document.getElementById('rc-dados').textContent);
  raiz.querySelector('.rc-filtros').addEventListener('change', (e) => e.currentTarget.submit());
  raiz.querySelector('[data-pdf]')?.addEventListener('click', () => window.print());

  const CAB = { negrito: true, fundo: '#ECEFF8', borda: true, alinhar: 'center', quebra: true };
  const CORES = { vencida: '#FFE1E5', depois_prazo: '#FFF0D9', vence: '#FFF6CC', no_prazo: '#DDF7E9', entregue_atraso: '#FFF0D9', entregue_prazo: '#DDF7E9' };
  const data = (v) => (v ? { v, tipo: 'data', alinhar: 'center' } : { v: '' });
  const numero = (v) => ({ v, tipo: 'numero', alinhar: 'center' });
  const dataBR = (iso) => iso.split('-').reverse().join('/');
  /** Título, uma linha com o contexto e a tabela, já com filtro e cabeçalho fixo. */
  function pasta(nome, colunas, linhas) {
    return {
      nome, colunas: colunas.map(([, largura]) => largura), congelar: [4, 0], filtro: `A4:${X.letra(colunas.length - 1)}${linhas.length + 4}`,
      linhas: [
        { altura: 26, celulas: [{ v: d.titulo, negrito: true, tamanho: 16 }] },
        { celulas: [{ v: `${d.rotulo} · situação em ${dataBR(d.data)} · concluídas: ${d.periodo}`, cor: '#676879' }] },
        { celulas: [] },
        { altura: 30, celulas: colunas.map(([v]) => ({ v, ...CAB })) },
        ...linhas.map((celulas) => ({ celulas: celulas.map((c) => ({ ...c, borda: true })) })),
      ],
    };
  }
  const comuns = (b, l) => [{ v: b.nome }, { v: l.codigo }, { v: l.nome, negrito: true, quebra: true }, { v: l.pessoa || 'Sem responsável' }, { v: l.status }, data(l.prazo)];
  const fim = (l) => [{ v: l.farol_texto, fundo: CORES[l.farol] }, l.real === null ? { v: 'N/D', alinhar: 'center' } : { v: l.real / 100, tipo: 'numero', formato: '0%', alinhar: 'center' }];
  const COLUNAS = (data) => [['Coordenador', 22], ['NTI', 16], ['Projeto', 44], ['Responsável', 20], ['Status', 18], ['Prazo original', 14], [data, 14], ['Situação do prazo', 30], ['% real', 9]];
  function pastas() {
    const abertas = d.blocos.flatMap((b) => [...b.atencao, ...b.andamento].map((l) => [...comuns(b, l), data(l.previsao), ...fim(l), { v: l.atrasado ? 'Sim' : 'Não', alinhar: 'center' }, { v: l.travado ? 'Sim' : 'Não', alinhar: 'center' }, { v: l.motivo, quebra: true }]));
    const feitas = d.blocos.flatMap((b) => b.concluidas.map((l) => [...comuns(b, l), data(l.conclusao), ...fim(l)]));
    return [
      pasta('Resumo', [['Coordenador', 30], ['Abertas', 12], ['Atrasadas', 12], ['Travadas', 12], ['Concluídas', 13]],
        d.blocos.map((b) => [{ v: b.nome, negrito: true }, ...['abertas', 'atrasadas', 'travadas', 'concluidas'].map((k) => numero(b.n[k]))])),
      pasta('Abertas', [...COLUNAS('Previsão'), ['Atrasada', 10], ['Travada', 10], ['O que trava', 60]], abertas),
      pasta('Concluídas', COLUNAS('Conclusão'), feitas),
    ];
  }
  raiz.querySelector('[data-excel]')?.addEventListener('click', async ({ currentTarget: botao }) => {
    botao.disabled = true;
    try {
      const url = URL.createObjectURL(new Blob([await X.montar(pastas())], { type: X.TIPO })), link = document.createElement('a');
      link.href = url;
      link.download = `${document.title.replace(/[\\/:*?"<>|]+/g, ' ').trim()}.xlsx`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch {
      window.orbita.avisar('Não foi possível montar a planilha. Tente de novo.', { erro: true });
    } finally { botao.disabled = false; }
  });
})();
