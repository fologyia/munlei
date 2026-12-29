/* Exportar para Excel: o que incluir, os filtros da tela e, se o servidor envia e-mails, uma cópia para a própria pessoa.
   A planilha sai numa lista só, com o grupo em uma coluna e os subitens agrupados embaixo da principal. A última coluna traz o
   ID da tarefa: com ele, importar de volta a planilha editada atualiza as mesmas tarefas (orbita/importacao.py). */
window.criarExportador = function (ctx) {
  'use strict';
  const { raiz, esc, dados, modulos, edicao, anunciar, avisar, plural, dataValida } = ctx;
  const X = window.orbitaExcel, servidor = document.getElementById('qd-compartilhado'), urlEmail = servidor?.dataset.planilhaEmail;
  const SEM_VALOR = ['botao', 'identificador']; // o botão não guarda nada; o ID já sai na última coluna
  const PCT = ['avanco', 'previsto', 'desvio'], NUMEROS = ['peso', 'hh', 'realizado', 'avaliacao', 'arquivos', 'sequencia'];
  const numeroBR = (s) => (/^-?\d+(,\d+)?$/.test(s) ? Number(s.replace(',', '.')) : null);
  const data = (v) => (dataValida(v) ? { v, tipo: 'data', alinhar: 'center' } : null);

  function formatoDoNumero(c, n) {
    const casas = Number.isInteger(c.casas) ? c.casas : Math.min(4, (String(n).split('.')[1] || '').length);
    const base = `#,##0${casas ? `.${'0'.repeat(casas)}` : ''}`, unidade = (c.unidade || '').replaceAll('"', '');
    if (!unidade) return base;
    return c.lado === 'antes' ? `"${unidade} "${base}` : `${base}"${/^[%°]/.test(unidade) ? '' : ' '}${unidade}"`;
  }
  /** O que a pessoa vê na célula, como número ou data de verdade sempre que dá: assim o Excel soma e filtra. */
  function celula(c, t) {
    const texto = edicao().textoCelula(c, t);
    if (c.id === 'prazo') return data(t.prazo);
    if (c.tipo === 'conclusao') return t.status === 'feito' ? data(t.conclusao) : null;
    if (c.tipo === 'prazo' || c.tipo === 'semana') return data(t.campos?.[c.id]) || (texto && { v: texto });
    if (PCT.includes(c.tipo)) {
      const n = numeroBR(texto.replace('%', ''));
      return n === null ? null : { v: Number((n / 100).toPrecision(12)), tipo: 'numero', formato: Number.isInteger(n) ? '0%' : '0.0%' };
    }
    if (['numero', 'formula', 'reflexo'].includes(c.tipo)) {
      const n = modulos.numeroDe(c, t);
      if (n !== null) return { v: n, tipo: 'numero', formato: formatoDoNumero(c, n) };
      const dia = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(texto);
      return dia ? data(`${dia[3]}-${dia[2]}-${dia[1]}`) : texto && { v: texto };
    }
    if (c.id === 'dias' || NUMEROS.includes(c.tipo)) {
      const n = numeroBR(texto);
      if (n !== null) return { v: n, tipo: 'numero' };
    }
    if (!texto) return null;
    if (['status', 'prioridade', 'lista'].includes(c.tipo)) {
      const estilo = c.id === 'status' ? ctx.corDoStatus(t) : modulos.estiloOpcao(c, t.campos?.[c.id]);
      return { v: texto, fundo: estilo.cor || undefined, cor: estilo.cor ? hexCurto(estilo.texto) : undefined, alinhar: 'center' };
    }
    return { v: texto, quebra: c.tipo === 'longo' };
  }
  const hexCurto = (cor) => (/^#[0-9a-f]{6}$/i.test(cor) ? cor : /^#[0-9a-f]{3}$/i.test(cor) ? `#${[...cor.slice(1)].map((x) => x + x).join('')}` : '#FFFFFF');

  /** [[tarefa, nível]] na ordem da tela: só o que passa nos filtros, os subitens logo abaixo da principal. */
  function linhasDaTela({ selecionadas, grupo, comSubitens }) {
    const todas = dados().tarefas, saida = [], filhos = new Map();
    for (const t of todas) if (t.pai) filhos.set(t.pai, [...(filhos.get(t.pai) || []), t]);
    const nivelDe = (t) => { let n = 0; for (let p = ctx.tarefa(t.pai); p; p = ctx.tarefa(p.pai)) n++; return n; };
    if (selecionadas) {
      const marcadas = new Set(selecionadas), andar = (t) => {
        if (marcadas.has(t.id)) saida.push([t, nivelDe(t)]);
        for (const f of filhos.get(t.id) || []) andar(f);
      };
      for (const g of dados().grupos) for (const t of todas) if (!t.pai && t.grupo === g.id) andar(t);
      return saida;
    }
    const filtrando = ctx.filtrando();
    const andar = (t, nivel) => {
      saida.push([t, nivel]);
      if (!comSubitens) return;
      const lista = filhos.get(t.id) || [];
      for (const f of modulos.ordenar(filtrando ? lista.filter((x) => ctx.passaRamo(x, filhos)) : [...lista])) andar(f, nivel + 1);
    };
    for (const g of dados().grupos) {
      if (grupo && g.id !== grupo) continue;
      const lista = todas.filter((t) => !t.pai && t.grupo === g.id && (!filtrando || ctx.passaRamo(t, filhos)));
      for (const t of modulos.ordenar(lista)) andar(t, 0);
    }
    return saida;
  }

  const TITULO = { negrito: true, tamanho: 16 }, CAB = { negrito: true, fundo: '#ECEFF8', borda: true, alinhar: 'center', quebra: true };
  function pastaDasTarefas(linhas, colunas, filtrada) {
    const titulos = ['EAP', 'Tarefa', 'Grupo', ...colunas.flatMap((c) => (c.id === 'crono' ? ['Início', 'Término'] : [c.nome])), 'ID da tarefa'];
    const grupos = new Map(dados().grupos.map((g) => [g.id, { nome: g.nome, cor: ctx.corDeGrupo(g) }]));
    const corpo = linhas.map(([t, nivel]) => {
      const g = grupos.get(t.grupo);
      const celulas = [{ v: modulos.eap(t), alinhar: 'left' }, { v: t.nome, negrito: !nivel, recuo: nivel }, { v: g?.nome, cor: g?.cor, negrito: true },
        ...colunas.flatMap((c) => (c.id === 'crono' ? [data(t.inicio), data(t.fim)] : [celula(c, t)])), { v: t.id, cor: '#9699A6' }];
      return { nivel, celulas: celulas.map((x) => ({ v: '', ...(x || {}), borda: true })) };
    });
    const larguras = titulos.map((nome, i) => {
      const maior = Math.max(...corpo.slice(0, 400).map(({ celulas: k }) => (k[i].tipo?.startsWith('data') ? 10 : String(k[i].v ?? '').length + (k[i].recuo || 0) * 2)), 0);
      return i === titulos.length - 1 ? 20 : Math.min(i === 1 ? 60 : 42, Math.max(9, nome.length + 3, maior + 3));
    });
    const agora = new Date(), aba = modulos.aba().nome;
    return {
      nome: dados().titulo, colunas: larguras, congelar: [4, 2], filtro: `A4:${X.letra(titulos.length - 1)}${corpo.length + 4}`,
      linhas: [
        { altura: 26, celulas: [{ v: dados().titulo, ...TITULO }] },
        { celulas: [{ v: `Exportado em ${agora.toLocaleDateString('pt-BR')} às ${agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} · Visualização: ${aba}${filtrada ? ' · Com filtros' : ''} · ${plural(corpo.length, 'linha', 'linhas')}`, cor: '#676879' }] },
        { celulas: [] },
        { altura: 30, celulas: titulos.map((v) => ({ v, ...CAB })) },
        ...corpo,
      ],
    };
  }
  function pastaDasAtualizacoes(linhas) {
    const local = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
    const corpo = linhas.flatMap(([t]) => {
      const notas = (t.conversa || []).filter((m) => m.tipo === 'nota' && !m.excluida), autores = new Map(notas.map((m) => [m.id, m.autor]));
      return notas.map((m) => [{ v: t.nome, negrito: true }, { v: local(m.data), tipo: 'datahora', alinhar: 'center' }, { v: m.autor }, { v: m.resposta ? autores.get(m.resposta) || 'Atualização excluída' : '' },
        { v: m.texto.replace(/@\[([^\]]*)\]\{[^}]*\}/g, '@$1'), quebra: true }, { v: t.id, cor: '#9699A6' }]);
    });
    return {
      nome: 'Atualizações', colunas: [38, 18, 22, 22, 80, 20], congelar: [1, 0], filtro: `A1:F${corpo.length + 1}`,
      linhas: [{ altura: 24, celulas: ['Tarefa', 'Data', 'Pessoa', 'Em resposta a', 'Atualização', 'ID da tarefa'].map((v) => ({ v, ...CAB })) },
        ...corpo.map((celulas) => ({ celulas: celulas.map((x) => ({ ...x, borda: true })) }))],
    };
  }

  async function gerar({ atualizacoes, ocultas, ...quais }) {
    const linhas = linhasDaTela(quais);
    const colunas = (ocultas ? ctx.todasColunas() : ctx.ordemColunas()).filter((c) => c.id !== 'eap' && !SEM_VALOR.includes(c.tipo));
    const bytes = await X.montar([pastaDasTarefas(linhas, colunas, !quais.selecionadas && ctx.filtrando()), ...(atualizacoes ? [pastaDasAtualizacoes(linhas)] : [])]);
    const dia = new Date().toLocaleDateString('pt-BR').replaceAll('/', '-');
    const nome = `${dados().titulo.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'Quadro'} ${dia}.xlsx`;
    return { arquivo: new File([bytes], nome, { type: X.TIPO }), total: linhas.length };
  }
  function baixar(arquivo) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(arquivo);
    link.download = arquivo.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 4000);
  }
  async function porEmail(arquivo) {
    const corpo = new FormData();
    corpo.set('arquivo', arquivo);
    try {
      const r = await fetch(urlEmail, { method: 'POST', credentials: 'same-origin', body: corpo, headers: { 'X-CSRFToken': servidor.querySelector('[name=csrfmiddlewaretoken]').value, Accept: 'application/json' } });
      return r.ok ? '' : (await r.json().catch(() => ({}))).erro || 'Não foi possível enviar a cópia por e-mail.';
    } catch { return 'Sem conexão: a cópia por e-mail não foi enviada.'; }
  }

  return {
    /** `selecionadas`: ids das tarefas marcadas; `grupo`: só este grupo; sem nada, o quadro como está na tela. */
    abrir({ selecionadas = null, grupo = '', voltar = null } = {}) {
      const janela = document.createElement('dialog');
      janela.className = 'qm-registro qe-exportar';
      janela.setAttribute('aria-labelledby', 'qe-titulo');
      const opcao = (nome, rotulo, marcada, dica = '') => `<label class="qe-opcao"><input type="checkbox" name="${nome}"${marcada ? ' checked' : ''}><span>${rotulo}${dica ? `<small>${dica}</small>` : ''}</span></label>`;
      janela.innerHTML = `<header><h2 id="qe-titulo">Exportar para Excel</h2><button type="button" data-fechar aria-label="Fechar">×</button></header>
        <form><fieldset><legend>O que incluir?</legend>
          ${opcao('atualizacoes', 'Atualizações', false, 'As conversas das tarefas, em outra aba da planilha')}
          ${selecionadas ? '' : opcao('subitens', 'Subitens', true)}
          ${opcao('ocultas', 'Colunas ocultas nesta visualização', false)}</fieldset>
          ${urlEmail ? `<div class="qe-email"><span id="qe-email"><strong>Enviar cópia por e-mail</strong><small>A planilha vai anexada, só para o seu e-mail.</small></span>
            <span class="qe-chave"><i aria-hidden="true">Não</i><input type="checkbox" role="switch" name="email" aria-labelledby="qe-email"><i aria-hidden="true">Sim</i></span></div>` : ''}
          <p class="qe-info" role="status">${ctx.ico('info')}<span data-resumo></span></p>
          <p class="qm-feriados__erro" role="alert"></p>
          <footer><button class="qd-btn qd-btn--primario">Exportar</button></footer></form>`;
      raiz.append(janela);
      const form = janela.querySelector('form'), botao = form.querySelector('footer button'), marcado = (n) => Boolean(form.elements[n]?.checked);
      const quais = () => ({ selecionadas, grupo, comSubitens: selecionadas ? true : marcado('subitens') });
      const resumir = () => {
        const n = linhasDaTela(quais()).length, total = dados().tarefas.length, nome = grupo && dados().grupos.find((g) => g.id === grupo)?.nome;
        janela.querySelector('[data-resumo]').textContent = selecionadas ? `${n === 1 ? 'Sai a tarefa selecionada' : `Saem as ${n} tarefas selecionadas`}.`
          : ctx.filtrando() ? `A exportação inclui os filtros aplicados${nome ? ` no grupo “${nome}”` : ''}: ${n === 1 ? 'sai 1' : `saem ${n}`} de ${plural(total, 'tarefa', 'tarefas')}.`
            : `${n === 1 ? 'Sai 1 tarefa' : `Saem ${n} tarefas`}${nome ? ` do grupo “${nome}”` : ', na ordem desta visualização'}. Com filtros aplicados, sai só o que eles mostram.`;
        botao.disabled = !n;
      };
      form.addEventListener('change', resumir);
      janela.querySelector('[data-fechar]').onclick = () => janela.close();
      janela.addEventListener('keydown', (e) => e.stopPropagation());
      janela.addEventListener('close', () => { janela.remove(); voltar?.(); });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (botao.disabled) return;
        botao.disabled = true;
        botao.textContent = 'Exportando…';
        try {
          const { arquivo, total } = await gerar({ ...quais(), atualizacoes: marcado('atualizacoes'), ocultas: marcado('ocultas') });
          const email = marcado('email');
          baixar(arquivo);
          janela.close();
          anunciar(`${plural(total, 'tarefa exportada', 'tarefas exportadas')} para o Excel`);
          if (email) {
            const falha = await porEmail(arquivo);
            avisar(falha || 'A cópia da planilha foi para o seu e-mail.');
          }
        } catch (erro) {
          console.error(erro);
          janela.querySelector('[role=alert]').textContent = 'Não foi possível montar a planilha. Recarregue a página e tente de novo.';
          botao.disabled = false;
          botao.textContent = 'Exportar';
        }
      });
      resumir();
      janela.showModal();
      form.querySelector('input').focus();
    },
  };
};
