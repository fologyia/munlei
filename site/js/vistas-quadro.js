/* Visualizações da mesma coleção de tarefas. */
window.criarVistasQuadro = function (ctx) {
  'use strict';
  const {
    raiz,
    dados,
    ui,
    aba,
    esc,
    ico,
    ST,
    uid,
    passa,
    arquivos,
    concluir,
    menu,
    op,
    formulario,
    entrada,
    area,
    escolha,
    anunciar,
  } = ctx;
  const nomes = {
    total: 'Todas as tarefas',
    andamento: 'Em andamento',
    parado: 'Parado',
    feito: 'Feito',
    status: 'Tarefas por status',
    pessoas: 'Tarefas por responsável',
    bateria: 'Bateria de progresso',
    gantt: 'Gantt',
    galeria: 'Galeria de arquivos',
    tempo: 'Tarefas por prazo',
    numero: 'Números',
  };
  const datas = new Map();
  const lista = () => dados().tarefas.filter(passa);
  const porStatus = (ts) =>
    Object.keys(ST).map((id) => ({
      nome: ST[id].rotulo,
      n: ts.filter((t) => t.status === id).length,
      cor: ST[id].cor,
    }));
  const botaoTarefa = (t) =>
    `<button class="qm-tarefa" data-mod="abrir-tarefa" data-id="${esc(t.id)}">${esc(t.nome)}</button>`;
  const dataISO = (d) =>
    [
      String(d.getFullYear()).padStart(4, '0'),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0'),
    ].join('-');
  const momento = (s) => new Date(s + 'T12:00:00');
  const curta = (s) => momento(s).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' });
  const legenda = (itens) =>
    `<ul class="qm-legenda">${itens.map((x) => `<li><i style="background:${x.cor}"></i><span>${esc(x.nome)}</span><b>${x.n}</b></li>`).join('')}</ul>`;
  function pizza(ts) {
    if (!ts.length) return '<p class="qm-vazio">Nenhuma tarefa para exibir.</p>';
    const itens = porStatus(ts).filter((x) => x.n);
    let pct = 0;
    const fatias = itens.map((x) => {
      const inicio = pct;
      pct += (100 * x.n) / ts.length;
      return `${x.cor} ${inicio}% ${pct}%`;
    });
    return `<div class="qm-pizza"><div aria-hidden="true" style="background:conic-gradient(${fatias.join(',')})"></div>${legenda(itens)}</div>`;
  }
  function barras(ts, chave) {
    const contagens = new Map();
    ts.forEach((t) => {
      const nome =
        chave === 'tempo'
          ? t.prazo?.slice(0, 7) || 'Sem prazo'
          : ctx.pessoa(t.pessoa)?.nome || 'Sem responsável';
      contagens.set(nome, (contagens.get(nome) || 0) + 1);
    });
    const itens = [...contagens.entries()].sort(([a], [b]) => a.localeCompare(b));
    const maior = Math.max(1, ...contagens.values());
    return itens.length
      ? `<div class="qm-barras">${itens.map(([n, q]) => `<div><span>${esc(n)}</span><i style="width:${(100 * q) / maior}%"></i><b>${q}</b></div>`).join('')}</div>`
      : '<p class="qm-vazio">Nenhuma tarefa para exibir.</p>';
  }
  const plano = ctx.plano || { disponivel: false, estado: {} };
  const P = () => plano.estado.dados;
  const DIA = 86400000;
  const fmt = (n, casas = 1) =>
    n == null ? 'N/D' : Number(n).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
  const dataBR = (s) => (s ? momento(s).toLocaleDateString('pt-BR') : '—');
  const CORES_SAUDE = {
    Atrasado: 'var(--s-stuck)', 'Em risco': '#fdab3d', 'No prazo': 'var(--s-done)',
    Adiantado: '#579bfc', 'Não avaliado': '#c4c4c4',
  };
  const pilula = (texto, cor) => `<span class="qm-pilula" style="background:${cor}">${esc(texto)}</span>`;
  const avisoPlano = () => {
    if (!plano.disponivel) return '<p class="qm-vazio">Esta visualização é calculada no servidor e fica disponível nos quadros da equipe.</p>';
    if (!P()) return `<p class="qm-vazio" role="status">${esc(plano.estado.erro || 'Calculando o planejamento…')}</p>`;
    return '';
  };
  const ganttUi = new Map(); // por aba: { base, criticas, escala }
  function gantt(ts) {
    const a = aba();
    const cfg = ganttUi.get(a.id) || { base: true, criticas: false, escala: '' };
    ganttUi.set(a.id, cfg);
    const d = P(), base = d?.linha_base?.itens || {}, nos = d?.cpm?.tarefas || {};
    let tarefas = ts
      .map((t) => ({ t, i: t.inicio || t.prazo, f: t.fim || t.prazo, b: base[t.id], n: nos[t.id] }))
      .filter((x) => x.i && x.f);
    if (cfg.criticas) tarefas = tarefas.filter((x) => x.n?.critica);
    const extremos = tarefas.flatMap((x) => [x.i, x.f, ...(cfg.base && x.b?.inicio ? [x.b.inicio, x.b.fim] : [])]);
    const minimo = Math.min(...extremos.map((s) => +momento(s))) - DIA,
      maximo = Math.max(...extremos.map((s) => +momento(s))) + DIA;
    const total = maximo - minimo + DIA, nDias = tarefas.length ? Math.round(total / DIA) : 0;
    // enquanto ninguém escolhe, a escala acompanha o tamanho do projeto
    const escala = cfg.escala || (nDias <= 45 ? 'dia' : nDias <= 200 ? 'semana' : 'mes');
    const barra = `<div class="qm-gantt-barra">
      <div class="qm-segmentos" role="group" aria-label="Escala">${[['dia', 'Dias'], ['semana', 'Semanas'], ['mes', 'Meses']].map(([v, n]) => `<button type="button" data-mod="gantt-escala" data-k="gantt-escala:${v}" data-v="${v}" aria-pressed="${escala === v}">${n}</button>`).join('')}</div>
      <button type="button" class="qm-chip" data-mod="gantt-base" aria-pressed="${cfg.base}"${d?.linha_base ? '' : ' disabled title="Salve uma linha de base na aba Avanço e saúde"'}><i class="qm-legenda-base" aria-hidden="true"></i>Linha de base${d?.linha_base ? ' v' + d.linha_base.versao : ''}</button>
      <button type="button" class="qm-chip" data-mod="gantt-criticas" aria-pressed="${cfg.criticas}"${plano.disponivel ? '' : ' disabled'}><i class="qm-legenda-critica" aria-hidden="true"></i>Só caminho crítico</button>
      ${plano.disponivel ? `<button type="button" class="qm-chip" data-mod="feriados" data-k="gantt-feriados" aria-haspopup="dialog" aria-expanded="false"${d ? '' : ' disabled'}><i class="qm-legenda-feriado" aria-hidden="true"></i>Feriados${d?.feriados.length ? ` (${d.feriados.length})` : ''}</button>` : ''}
      ${d?.cpm?.fim ? `<span class="qm-gantt-info">Término calculado <strong>${dataBR(d.cpm.fim)}</strong> · ${d.cpm.caminhos.length} caminho${d.cpm.caminhos.length === 1 ? '' : 's'} crítico${d.cpm.caminhos.length === 1 ? '' : 's'}</span>` : ''}
      ${d?.cpm?.erro ? `<span class="qm-gantt-info is-erro" role="alert">${esc(d.cpm.erro)}</span>` : ''}
    </div>`;
    if (!tarefas.length)
      return barra + `<p class="qm-vazio">${cfg.criticas ? 'Nenhuma tarefa aberta no caminho crítico.' : 'Defina um prazo ou cronograma para ver as tarefas no Gantt.'}</p>`;
    const x = (s) => (100 * (momento(s) - minimo)) / total;
    const larg = (i, f) => (100 * (momento(f) - momento(i) + DIA)) / total;
    const feriadoEm = (iso) => d?.feriados.find((f) => f.inicio <= iso && iso <= f.fim);
    // régua em duas faixas: mês (ou ano) em cima; dias, semanas ou meses embaixo
    const dias = Array.from({ length: nDias }, (_, k) => new Date(minimo + k * DIA));
    const lugar = (k, n) => `left:${(100 * k) / nDias}%;width:${(100 * n) / nDias}%`;
    const trechos = (chave) => dias.reduce((l, dt, k) => {
      const c = chave(dt), ultimo = l[l.length - 1];
      if (ultimo?.c === c) ultimo.n += 1;
      else l.push({ c, dt, k, n: 1 });
      return l;
    }, []);
    const mesDe = (dt) => dt.getFullYear() * 12 + dt.getMonth(), nomeMes = (dt) => dt.toLocaleDateString('pt-BR', { month: 'long' });
    const faixa = trechos(escala === 'mes' ? (dt) => dt.getFullYear() : mesDe)
      .map(({ dt, k, n }) => `<b style="${lugar(k, n)}"><span>${escala === 'mes' ? dt.getFullYear() : `${nomeMes(dt)} ${dt.getFullYear()}`}</span></b>`);
    const marcas = escala === 'mes'
      ? trechos(mesDe).map(({ dt, k, n }) => `<span style="${lugar(k, n)}">${n > 9 ? nomeMes(dt).slice(0, 3) : ''}</span>`)
      : dias.flatMap((dt, k) => {
          const dow = dt.getDay(), fer = feriadoEm(dataISO(dt));
          if (escala === 'dia') return `<span class="${fer ? 'is-feriado' : dow === 0 || dow === 6 ? 'is-fds' : ''}"${fer ? ` title="${esc(fer.nome)}"` : ''} style="${lugar(k, 1)}">${dt.getDate()}</span>`;
          return dow === 1 ? `<span style="${lugar(k, Math.min(7, nDias - k))}">${nDias - k > 3 ? curta(dataISO(dt)) : ''}</span>` : [];
        });
    const largura = Math.round(nDias * { dia: 26, semana: 8, mes: 2 }[escala]);
    // em meses, os fins de semana virariam só ruído
    const fds = escala === 'mes' ? trechos(mesDe).filter((_, k) => k % 2).map(({ k, n }) => `<i style="${lugar(k, n)}"></i>`)
      : dias.flatMap((dt, k) => {
          const dow = dt.getDay(), fer = feriadoEm(dataISO(dt));
          return fer || dow === 0 || dow === 6 ? `<i${fer ? ' class="is-feriado"' : ''} style="${lugar(k, 1)}"></i>` : [];
        });
    const hoje = ctx.hoje ? ctx.hoje() : dataISO(new Date());
    const linhaHoje = momento(hoje) >= minimo && momento(hoje) <= maximo ? `<b class="qm-g-hoje" style="left:${x(hoje) + (50 * DIA) / total}%" title="Hoje"></b>` : '';
    const elo = (t) => {
      const vs = ctx.vinculosDe(t), conflito = vs.some((v) => v.conflito);
      if (!d || !(ctx.podePlanejar || vs.length)) return '';
      const nomes = vs.map(ctx.nomeVinculo).join(', '), dica = nomes ? `Depende de ${nomes}${conflito ? '. As datas atuais não respeitam o vínculo' : ''}` : 'Vincular a outra tarefa';
      return `<button type="button" class="qd-ibtn qm-g-elo${vs.length ? ' is-ligada' : ''}${conflito ? ' is-conflito' : ''}" data-mod="vinculos" data-id="${esc(t.id)}" data-k="gantt-elo:${esc(t.id)}" aria-haspopup="dialog" aria-label="Vínculos de ${esc(t.nome)}. ${esc(dica)}" title="${esc(dica)}">${ico(conflito ? 'alerta' : 'elo')}</button>`;
    };
    const linhas = tarefas.map(({ t, i, f, b, n }, k) => {
      const pacote = ctx.temSubitens(t);
      const atual = t.marco && !pacote ? `<button type="button" class="qm-g-marco${n?.critica && t.status !== 'feito' ? ' is-critica' : ''}" data-mod="item" data-id="${esc(t.id)}"
          style="left:${x(f) + larg(f, f) / 2}%;--cor:${ST[t.status].cor}" title="${esc(t.nome)} · marco em ${curta(f)}${n ? ` · folga ${n.folga} d` : ''}${n?.critica ? ' · crítico' : ''}"
          aria-label="${esc(t.nome)}, marco em ${dataBR(f)}, ${ST[t.status].rotulo}${n?.critica ? ', no caminho crítico' : ''}"><i aria-hidden="true"></i><span>${esc(t.nome)}</span></button>`
        : `<button type="button" class="qm-g-barra${pacote ? ' is-pacote' : ''}${t.status === 'cancelado' ? ' is-cancelada' : ''}${n?.critica && t.status !== 'feito' ? ' is-critica' : ''}" data-mod="item" data-id="${esc(t.id)}"
          style="left:${x(i)}%;width:${larg(i, f)}%;--cor:${ST[t.status].cor}"
          title="${esc(t.nome)} · ${curta(i)} a ${curta(f)}${n ? ` · folga ${n.folga} d` : ''}${n?.critica ? ' · crítica' : ''}"
          aria-label="${esc(t.nome)}, ${ST[t.status].rotulo}, de ${dataBR(i)} a ${dataBR(f)}${n?.critica ? ', no caminho crítico' : ''}">
          <span class="qm-g-avanco" style="width:${ctx.avancoDe(t) ?? 0}%"></span><span class="qm-g-rotulo">${esc(t.nome)}</span></button>`;
      const linhaBase = cfg.base && b?.inicio
        ? `<span class="qm-g-base" style="left:${x(b.inicio)}%;width:${larg(b.inicio, b.fim)}%" title="Linha de base: ${curta(b.inicio)} a ${curta(b.fim)}"></span><span class="sr-only">Linha de base de ${dataBR(b.inicio)} a ${dataBR(b.fim)}.</span>`
        : '';
      const atraso = cfg.base && b?.fim && t.fim && t.fim > b.fim ? `<small class="qm-g-atraso">+${Math.round((momento(t.fim) - momento(b.fim)) / DIA)} d</small>` : '';
      return `<div class="qm-g-linha" data-linha="${k}"><div class="qm-g-nome"><button type="button" class="qm-tarefa" data-mod="item" data-id="${esc(t.id)}">${esc(t.nome)}</button>${n?.critica && t.status !== 'feito' ? pilula('Crítica', 'var(--s-stuck)') : ''}${atraso}${elo(t)}</div>
        <div class="qm-g-trilho">${linhaBase}${atual}</div></div>`;
    });
    // setas de dependência (do fim da predecessora ao início da sucessora)
    const pos = new Map(tarefas.map((v, k) => [v.t.id, { ...v, k }]));
    const setas = [];
    for (const v of tarefas) {
      for (const { id, conflito } of ctx.vinculosDe(v.t)) {
        const o = pos.get(id);
        if (!o) continue;
        const x1 = x(o.f) + larg(o.f, o.f), x2 = x(v.i), y1 = o.k * 40 + 20, y2 = pos.get(v.t.id).k * 40 + 20;
        const critica = o.n?.critica && v.n?.critica;
        setas.push(`<path d="M${x1} ${y1} H${Math.max(x1, x2) - 0.6 + (x2 > x1 ? 0 : 1.2)} V${y2} H${x2}" class="${conflito ? 'is-conflito' : critica ? 'is-critica' : ''}" vector-effect="non-scaling-stroke"/>`);
      }
    }
    const altura = tarefas.length * 40;
    return `${barra}<div class="qm-g" data-rolagem-m="gantt:${esc(a.id)}:${escala}" style="--linhas:${tarefas.length};--g-largura:${largura}px">
      <div class="qm-g-cab"><span>Tarefa</span><div class="qm-g-regua"><div>${faixa.join('')}</div><div>${marcas.join('')}</div></div></div>
      <div class="qm-g-corpo"><div class="qm-g-fundo" aria-hidden="true">${fds.join('')}${linhaHoje}</div>
        ${setas.length ? `<svg class="qm-g-setas" viewBox="0 0 100 ${altura}" preserveAspectRatio="none" aria-hidden="true">${setas.join('')}</svg>` : ''}
        ${linhas.join('')}</div></div>
      <p class="qm-g-legenda"><span><i style="background:var(--s-working)"></i>Atual (preenchimento = avanço)</span>${cfg.base ? '<span><i class="qm-legenda-base"></i>Linha de base</span>' : ''}<span><i class="qm-legenda-critica"></i>Caminho crítico</span>${tarefas.some((v) => v.t.marco) ? '<span><i class="qm-legenda-marco"></i>Marco</span>' : ''}${d?.feriados.length ? '<span><i class="qm-legenda-feriado"></i>Feriado</span>' : ''}<span><i class="qm-legenda-hoje"></i>Hoje</span></p>`;
  }
  /* ------------------------------------------------------------ curva S */
  function grafico(previsto, real, status) {
    const pontos = [...previsto, ...real].map(([d]) => +momento(d));
    if (!pontos.length) return '<p class="qm-vazio">A curva aparece quando a linha de base tem tarefas com cronograma.</p>';
    const inicio = Math.min(...pontos, +momento(status)), fim = Math.max(...pontos, +momento(status));
    const W = 760, H = 300, E = 46, T = 14, L = W - E - 16, A = H - T - 34;
    const px = (d) => E + (L * (momento(d) - inicio)) / Math.max(fim - inicio, DIA);
    const py = (v) => T + A * (1 - v / 100);
    const caminho = (serie) => serie.filter(([, v]) => v != null).map(([d, v], i) => `${i ? 'L' : 'M'}${px(d).toFixed(1)} ${py(v).toFixed(1)}`).join(' ');
    const area = (serie) => { const s = serie.filter(([, v]) => v != null); return s.length ? `${caminho(s)} L${px(s[s.length - 1][0]).toFixed(1)} ${py(0)} L${px(s[0][0]).toFixed(1)} ${py(0)} Z` : ''; };
    const grade = [0, 25, 50, 75, 100].map((v) => `<line x1="${E}" x2="${E + L}" y1="${py(v)}" y2="${py(v)}"/><text x="${E - 8}" y="${py(v) + 4}" text-anchor="end">${v}%</text>`).join('');
    const pontosHtml = (serie, classe, nome) => serie.filter(([, v]) => v != null).map(([d, v]) =>
      `<circle class="${classe}" cx="${px(d).toFixed(1)}" cy="${py(v).toFixed(1)}" r="4" tabindex="0" data-ponto="${esc(nome)} em ${dataBR(d)}: ${fmt(v)}%"><title>${esc(nome)} em ${dataBR(d)}: ${fmt(v)}%</title></circle>`).join('');
    const xs = px(status);
    return `<div class="qm-curva" data-curva><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Curva S: previsto e real acumulados. Os pontos são focáveis e mostram os valores.">
      <g class="qm-curva__grade">${grade}</g>
      <path class="qm-curva__area" d="${area(previsto)}"/>
      <path class="qm-curva__previsto" d="${caminho(previsto)}"/>
      <path class="qm-curva__real" d="${caminho(real)}"/>
      <line class="qm-curva__status" x1="${xs}" x2="${xs}" y1="${T}" y2="${T + A}"/><text class="qm-curva__status-txt" x="${xs + 4}" y="${T + 12}">Status ${dataBR(status)}</text>
      ${pontosHtml(previsto, 'p-previsto', 'Previsto')}${pontosHtml(real, 'p-real', 'Real')}
      <text x="${E}" y="${H - 8}">${dataBR(dataISO(new Date(inicio)))}</text><text x="${E + L}" y="${H - 8}" text-anchor="end">${dataBR(dataISO(new Date(fim)))}</text>
    </svg><div class="qm-curva__leitura" data-leitura role="status" aria-live="polite"></div></div>`;
  }
  function controlesStatus(d) {
    const e = plano.estado;
    return `<div class="qm-plano-barra">
      <label class="qm-chip qm-chip--campo">Data de status <input type="date" data-plano="status" value="${esc(e.status || d?.status || '')}"></label>
      <label class="qm-chip qm-chip--campo">Base de peso <select data-plano="base">${[['', 'Automática'], ['peso', 'Peso'], ['hh', 'Horas planejadas'], ['dias', 'Duração'], ['simples', 'Média simples']].map(([v, n]) => `<option value="${v}"${(e.base || '') === v ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
      ${d?.versoes?.length ? `<label class="qm-chip qm-chip--campo">Linha de base <select data-plano="versao">${d.versoes.map((v) => `<option value="${v.versao}"${String(d.linha_base?.versao) === String(v.versao) ? ' selected' : ''}>v${v.versao} · ${dataBR(v.criada_em.slice(0, 10))}</option>`).join('')}</select></label>` : ''}
      ${plano.estado.carregando ? '<span class="qm-carregando" role="status">Atualizando…</span>' : ''}
    </div>`;
  }
  function cartao(titulo, valor, extra = '', cor = '') {
    return `<section class="qm-kpi"${cor ? ` style="--kpi:${cor}"` : ''}><h4>${esc(titulo)}</h4><div class="qm-kpi__valor">${valor}</div>${extra ? `<p>${extra}</p>` : ''}</section>`;
  }
  function curva() {
    const aviso = avisoPlano();
    if (aviso) return aviso;
    const d = P(), r = d.resumo;
    if (!d.linha_base) return controlesStatus(d) + semBase();
    return `${controlesStatus(d)}<div class="qm-kpis">
      ${cartao('Previsto', fmt(r.previsto?.valor) + '%')}${cartao('Real', fmt(r.real?.valor) + '%', r.real?.valor == null ? esc(r.real.motivo) : '')}
      ${cartao('Desvio físico', r.desvio == null ? 'N/D' : `${r.desvio > 0 ? '+' : ''}${fmt(r.desvio)} p.p.`, 'Real − previsto, mesmo escopo', r.desvio == null ? '' : r.desvio < 0 ? 'var(--s-stuck)' : 'var(--s-done)')}
    </div>${grafico(d.curva.previsto, d.curva.real, d.status)}
    <p class="qm-nota">Tracejado: previsto pela linha de base v${d.linha_base.versao}${d.curva.base ? ` (base ${esc(d.curva.base)})` : ''}. Contínuo: avanço real registrado a cada atualização. ${d.curva.real.length ? '' : 'Ainda não há medições: elas começam quando alguém atualiza o avanço ou o status. '}O futuro mostra só o previsto.</p>`;
  }
  function semBase() {
    return `<div class="qm-vazio-grande"><strong>Sem linha de base</strong><p>A linha de base congela as datas de hoje para comparar o previsto com o real.</p>${ctx.podePlanejar ? '<button type="button" class="qd-btn qd-btn--primario" data-mod="linha-base">Salvar linha de base</button>' : '<p>Peça ao planejamento para salvar a primeira linha de base.</p>'}</div>`;
  }
  function horas(d) {
    const h = d.hh;
    if (h.planejado == null && !h.realizado) return '';
    const maior = Math.max(1, ...h.pessoas.map((p) => p.horas));
    return `<h4 class="qm-subtitulo">Horas (HH)</h4><div class="qm-kpis">
      ${cartao('Planejadas', h.planejado == null ? 'N/D' : fmt(h.planejado) + ' h', h.sem_hh ? `${h.sem_hh} tarefa${h.sem_hh === 1 ? '' : 's'} sem horas planejadas` : '')}
      ${cartao('Apontadas', fmt(h.realizado) + ' h', h.excluidas ? `Inclui ${fmt(h.excluidas)} h de tarefas excluídas` : '', h.ganho != null && h.realizado > h.ganho ? 'var(--s-stuck)' : '')}
      ${cartao('Ganhas', h.ganho == null ? 'N/D' : fmt(h.ganho) + ' h', h.sem_avanco ? `${h.sem_avanco} tarefa${h.sem_avanco === 1 ? '' : 's'} em andamento sem %` : 'Planejadas × avanço físico')}
      ${cartao('Trabalho restante', h.restante == null ? 'N/D' : fmt(h.restante) + ' h', 'Planejadas − ganhas')}
    </div>${h.pessoas.length ? `<section class="qm-widget qm-horas-pessoas"><header><h4>Horas apontadas por pessoa</h4></header><div class="qm-conteudo-widget"><div class="qm-barras">${h.pessoas.map((p) => `<div><span>${esc(p.nome)}</span><i style="width:${(100 * p.horas) / maior}%"></i><b>${fmt(p.horas)} h</b></div>`).join('')}</div></div></section>` : ''}`;
  }
  function saude(ts) {
    const aviso = avisoPlano();
    if (aviso) return aviso;
    const d = P(), r = d.resumo, s = r.saude;
    const prazo = r.prazo?.dias;
    const criticas = Object.entries(d.cpm.tarefas).filter(([, n]) => n.critica).map(([id]) => ctx.dados().tarefas.find((t) => t.id === id)).filter(Boolean);
    const paradas = ts.filter((t) => t.status === 'parado');
    // avanço por grupo (média ponderada local, só para leitura rápida; o total oficial vem do servidor)
    const grupos = ctx.dados().grupos.map((g) => {
      const fs = ts.filter((t) => t.grupo === g.id && t.status !== 'cancelado' && !ts.some((f) => f.pai === t.id));
      const peso = (t) => t.peso || 1, comValor = fs.filter((t) => ctx.avancoDe(t) != null);
      const total = comValor.reduce((a, t) => a + peso(t), 0);
      const pct = total && comValor.length === fs.length ? comValor.reduce((a, t) => a + peso(t) * ctx.avancoDe(t), 0) / total : null;
      return { g, n: fs.length, pct };
    }).filter((x) => x.n);
    return `${controlesStatus(d)}
    <div class="qm-saude-topo" style="--saude:${CORES_SAUDE[s.rotulo]}"><div>${pilula(s.rotulo, CORES_SAUDE[s.rotulo])}<p>${esc(s.motivo)}</p></div>
      ${ctx.podePlanejar ? `<button type="button" class="qd-btn${d.linha_base ? '' : ' qd-btn--primario'}" data-mod="linha-base">${d.linha_base ? 'Nova versão da linha de base' : 'Salvar linha de base'}</button>` : ''}</div>
    <div class="qm-kpis">
      ${cartao('Avanço real', `${fmt(r.real?.valor)}%<progress max="100" value="${r.real?.valor ?? 0}"></progress>`, r.real?.valor == null ? esc(r.real.motivo) : `Base ${esc(r.real.base || '—')}`)}
      ${cartao('Avanço previsto', d.linha_base ? `${fmt(r.previsto?.valor)}%<progress max="100" value="${r.previsto?.valor ?? 0}"></progress>` : 'N/D', d.linha_base ? `Linha de base v${d.linha_base.versao}` : 'Sem linha de base')}
      ${cartao('Desvio físico', r.desvio == null ? 'N/D' : `${r.desvio > 0 ? '+' : ''}${fmt(r.desvio)} p.p.`, 'Real − previsto', r.desvio == null ? '' : r.desvio < 0 ? 'var(--s-stuck)' : 'var(--s-done)')}
      ${cartao('Desvio de prazo', prazo == null ? 'N/D' : `${prazo > 0 ? '+' : ''}${prazo} d`, prazo == null ? '' : `Término ${dataBR(r.prazo.atual)} · base ${dataBR(r.prazo.base)}`, prazo > 0 ? 'var(--s-stuck)' : prazo != null ? 'var(--s-done)' : '')}
      ${cartao('Término calculado', d.cpm.fim ? dataBR(d.cpm.fim) : 'N/D', d.cpm.erro ? esc(d.cpm.erro) : `${criticas.length} tarefa${criticas.length === 1 ? '' : 's'} crítica${criticas.length === 1 ? '' : 's'}`)}
    </div>
    ${horas(d)}
    <div class="qm-saude-listas">
      <section class="qm-widget"><header><h4>Caminho crítico</h4><button type="button" class="qd-link" data-mod="ir-gantt">Ver no Gantt</button></header><div class="qm-conteudo-widget">${criticas.length ? `<ul class="qm-lista-tarefas">${criticas.map((t) => `<li><button type="button" class="qm-tarefa" data-mod="item" data-id="${esc(t.id)}">${esc(t.nome)}</button>${pilula(ST[t.status].rotulo, ST[t.status].cor)}</li>`).join('')}</ul>` : '<p class="qm-vazio">Nenhuma tarefa aberta crítica.</p>'}</div></section>
      <section class="qm-widget"><header><h4>Impedimentos</h4></header><div class="qm-conteudo-widget">${paradas.length ? `<ul class="qm-lista-tarefas">${paradas.map((t) => `<li><button type="button" class="qm-tarefa" data-mod="item" data-id="${esc(t.id)}">${esc(t.nome)}</button>${pilula(ST.parado.rotulo, ST.parado.cor)}</li>`).join('')}</ul>` : '<p class="qm-vazio">Nenhuma tarefa parada.</p>'}</div></section>
      <section class="qm-widget"><header><h4>Avanço por grupo</h4></header><div class="qm-conteudo-widget"><div class="qm-barras">${grupos.map(({ g, pct }) => `<div><span>${esc(g.nome)}</span><i style="width:${pct ?? 0}%;background:var(--s-done)"></i><b>${pct == null ? 'N/D' : Math.round(pct) + '%'}</b></div>`).join('')}</div></div></section>
      ${r.escopo && (r.escopo.novas.length || r.escopo.removidas.length || r.escopo.canceladas.length) ? `<section class="qm-widget"><header><h4>Mudança de escopo</h4></header><div class="qm-conteudo-widget">${r.escopo.novas.length ? `<p><strong>Novas:</strong> ${esc(r.escopo.novas.join(', '))}</p>` : ''}${r.escopo.removidas.length ? `<p><strong>Removidas:</strong> ${esc(r.escopo.removidas.join(', '))}</p>` : ''}${r.escopo.canceladas.length ? `<p><strong>Canceladas:</strong> ${esc(r.escopo.canceladas.join(', '))}</p>` : ''}</div></section>` : ''}
    </div>
    ${d.cpm.avisos.length ? `<details class="qm-avisos"><summary>${d.cpm.avisos.length} aviso${d.cpm.avisos.length === 1 ? '' : 's'} do cálculo</summary><ul>${d.cpm.avisos.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}`;
  }
  /* ------------------------------------------------------------ farol de prazos */
  const farolUi = new Map(); // por aba: { filtro, por }
  const LIMITE_FAROL = 100;
  function colunasDoFarol() {
    return [['pessoa', 'Responsável'], ...ctx.layout().colunas
      .filter((c) => ['lista', 'texto', 'prioridade'].includes(c.tipo)).map((c) => [c.id, c.nome])];
  }
  function cfgFarol() {
    const a = aba();
    if (!farolUi.has(a.id)) farolUi.set(a.id, { filtro: '', por: '' });
    const cfg = farolUi.get(a.id), colunas = colunasDoFarol();
    if (!colunas.some(([id]) => id === cfg.por))
      cfg.por = colunas.find(([id, nome]) => id === 'projetista' || /projetista/i.test(nome))?.[0] || 'pessoa';
    return cfg;
  }
  function farolDoQuadro(ts) {
    const aviso = avisoPlano();
    if (aviso) return aviso;
    const cfg = cfgFarol(), rep = P().reprogramacoes, { FAROL } = ctx;
    const itens = ts.filter((t) => !ctx.temSubitens(t)).map((t) => ({ t, f: ctx.farolDe(t) })).filter((x) => x.f);
    const de = (codigo) => itens.filter((x) => (codigo === 'pendente' ? ctx.reprogramacoesDe(x.t)?.pendentes : x.f[0] === codigo));
    const cartoes = [['vencida', 'Vencidas', 'A data prevista já passou'], ['vence', 'Vencem em 7 dias', 'Precisam de atenção agora'],
      ['depois_prazo', 'Depois do prazo', 'Previsão além da data original'], ['no_prazo', 'No prazo', 'Mais de 7 dias pela frente'],
      ['sem_data', 'Sem data', 'Abertas e sem previsão'], ...(rep ? [['pendente', 'Falta o motivo', 'A data mudou e ninguém explicou']] : [])];
    const filtro = cfg.filtro || cartoes.find(([k]) => de(k).length)?.[0] || 'vencida';
    const crescente = ['vence', 'no_prazo'].includes(filtro);
    const lista = de(filtro).sort((x, y) => ((x.f[1] || 0) - (y.f[1] || 0)) * (crescente ? 1 : -1));
    const nomeDe = (t) => ctx.rotuloCampo(cfg.por, ctx.valorCampo(t, cfg.por));
    const grupos = new Map();
    for (const { t, f } of itens) {
      const g = grupos.get(nomeDe(t)) || { abertas: 0, vencidas: 0, prazo: 0, atraso: 0, dias: 0 };
      grupos.set(nomeDe(t), g);
      if (f[0] === 'entregue_prazo') g.prazo++;
      else if (f[0] === 'entregue_atraso') { g.atraso++; g.dias += f[1]; }
      else if (!['entregue', 'cancelada'].includes(f[0])) { g.abertas++; g.vencidas += f[0] === 'vencida'; }
    }
    const linhas = [...grupos].sort(([a, x], [b, y]) => y.prazo + y.atraso - x.prazo - x.atraso || y.abertas - x.abertas || a.localeCompare(b, 'pt-BR'));
    const nomePor = colunasDoFarol().find(([id]) => id === cfg.por)[1];
    const maior = Math.max(1, ...(rep?.motivos || []).map((m) => m.n));
    const celulaPrazo = (g) => {
      const total = g.prazo + g.atraso, pct = total ? Math.round((100 * g.prazo) / total) : null;
      return pct === null ? '<span class="qm-dica">N/D</span>' : `<span class="qm-pontual"><progress max="100" value="${pct}"></progress><b>${pct}%</b><small>${g.prazo} de ${total}</small></span>`;
    };
    return `<div class="qm-kpis">${cartoes.map(([k, nome, dica]) => `<button type="button" class="qm-kpi qm-kpi--botao" data-mod="farol-filtro" data-v="${k}" data-k="farol:${k}" aria-pressed="${filtro === k}" style="--kpi:${k === 'pendente' ? '#b35f00' : k === 'sem_data' ? '#9aa1b2' : FAROL[k][2]}"><h4>${nome}</h4><span class="qm-kpi__valor">${de(k).length}</span><small>${dica}</small></button>`).join('')}</div>
      <section class="qm-widget qm-farol-lista"><header><h4>${esc(cartoes.find(([k]) => k === filtro)[1])}</h4></header><div class="qm-conteudo-widget">${lista.length ? `<div class="qi-tabela" data-rolagem-m="farol:${esc(filtro)}"><table><thead><tr><th scope="col">Tarefa</th><th scope="col">${esc(nomePor)}</th><th scope="col">Prazo original</th><th scope="col">Previsão</th><th scope="col">Farol</th></tr></thead><tbody>${lista.slice(0, LIMITE_FAROL).map(({ t, f }) => `<tr><td><button type="button" class="qm-tarefa" data-mod="item" data-id="${esc(t.id)}">${esc(t.nome)}</button></td><td>${esc(nomeDe(t))}</td><td>${ctx.dataBR(t.prazo)}</td><td>${ctx.dataBR(t.fim)}</td><td><span class="qm-pilula${FAROL[f[0]][3] ? ' is-escuro' : ''}" style="background:${FAROL[f[0]][2]}">${esc(FAROL[f[0]][1](f[1]))}</span></td></tr>`).join('')}</tbody></table></div>${lista.length > LIMITE_FAROL ? `<p class="qm-nota">Mostrando ${LIMITE_FAROL} de ${lista.length}. Para ver todas, filtre a coluna Farol na tabela.</p>` : ''}` : '<p class="qm-vazio">Nenhuma tarefa nesta situação.</p>'}</div></section>
      <div class="qm-farol-baixo"><section class="qm-widget"><header><h4>Pontualidade</h4><label class="qm-chip qm-chip--campo">Por <select data-farol-por data-k="farol-por">${colunasDoFarol().map(([id, nome]) => `<option value="${esc(id)}"${id === cfg.por ? ' selected' : ''}>${esc(nome)}</option>`).join('')}</select></label></header>
        <div class="qm-conteudo-widget"><div class="qi-tabela" data-rolagem-m="pontualidade"><table><thead><tr><th scope="col">${esc(nomePor)}</th><th scope="col">Entregues no prazo</th><th scope="col">Atraso médio</th><th scope="col">Abertas</th><th scope="col">Vencidas</th></tr></thead><tbody>${linhas.slice(0, LIMITE_FAROL).map(([nome, g]) => `<tr><td>${esc(nome)}</td><td>${celulaPrazo(g)}</td><td>${g.atraso ? `${fmt(g.dias / g.atraso, 0)} d` : '—'}</td><td>${g.abertas}</td><td>${g.vencidas ? `<b class="is-vencida">${g.vencidas}</b>` : '0'}</td></tr>`).join('')}</tbody></table></div>
        <p class="qm-nota">No prazo = concluída até o prazo original. O atraso médio conta só as entregas atrasadas, em dias corridos.</p></div></section>
      ${rep ? `<section class="qm-widget"><header><h4>Por que as datas mudaram</h4></header><div class="qm-conteudo-widget qm-motivos">${rep.motivos.length ? `<div class="qm-barras">${rep.motivos.map((m) => `<div><span>${esc(m.nome)}</span><i style="width:${(100 * m.n) / maior}%${m.codigo ? '' : ';background:#fdab3d'}"></i><b>${m.n}× · ${m.dias > 0 ? '+' : ''}${m.dias} d</b></div>`).join('')}</div>` : '<p class="qm-vazio">Nenhuma previsão mudou desde que o quadro acompanha as datas.</p>'}</div></section>` : ''}</div>`;
  }
  function calendario(ts) {
    const d = datas.get(aba().id) || new Date(),
      ano = d.getFullYear(),
      mes = d.getMonth();
    const inicio = new Date(ano, mes, 1),
      fim = new Date(ano, mes + 1, 0);
    const dias = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((s) => `<b>${s}</b>`);
    for (let i = 0; i < inicio.getDay(); i++) dias.push('<div class="qm-fora"></div>');
    for (let i = 1; i <= fim.getDate(); i++) {
      const dt = dataISO(new Date(ano, mes, i));
      const dia = ts.filter((t) => t.prazo === dt || (!t.prazo && t.fim === dt));
      dias.push(`<div><time datetime="${dt}">${i}</time>${dia.map(botaoTarefa).join('')}</div>`);
    }
    return `<div class="qm-cal"><header><strong>${d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}</strong><div><button data-mod="mes" data-d="-1" aria-label="Mês anterior">‹</button><button data-mod="mes" data-d="0">Hoje</button><button data-mod="mes" data-d="1" aria-label="Próximo mês">›</button></div></header><div class="qm-dias">${dias.join('')}</div></div>`;
  }
  function galeria(ts) {
    const links = ts.flatMap((t) =>
      (t.referencias || []).map(
        (r, i) =>
          `<button data-mod="referencia" data-tarefa="${esc(t.id)}" data-i="${i}"><i>▤</i><span><strong>${esc(r.nome)}</strong><small>${esc(t.nome)}</small></span></button>`,
      ),
    );
    if (arquivos)
      for (const t of ts) {
        const n = arquivos.rotulo(t.id, t.nome).quantidade;
        if (n)
          links.push(
            `<button data-mod="enviados" data-tarefa="${esc(t.id)}"><i>▤</i><span><strong>${n} arquivo${n === 1 ? '' : 's'}</strong><small>${esc(t.nome)}</small></span></button>`,
          );
      }
    const biblioteca = document.querySelector('[data-biblioteca]');
    return `<div class="qm-galeria">${links.join('') || '<p class="qm-vazio">Os anexos das tarefas aparecem aqui.</p>'}</div>${biblioteca ? `<a class="qd-link" href="${esc(biblioteca.getAttribute('href').split('?')[0])}">Abrir biblioteca do quadro</a>` : ''}`;
  }
  function widget(w, ts, config) {
    if (w.status) ts = ts.filter((t) => t.status === w.status);
    const contagem = ['total', 'andamento', 'feito', 'parado', 'numero'].includes(w.tipo);
    let conteudo;
    if (w.tipo === 'numero') {
      const c =
        ctx.layout().colunas.find((c) => c.id === w.coluna && c.tipo === 'numero') ||
        ctx.layout().colunas.find((c) => c.tipo === 'numero');
      const soma = c && ts.reduce((s, t) => s + (Number(t.campos?.[c.id]) || 0), 0);
      conteudo = c
        ? `<div class="qm-contagem">${soma.toLocaleString('pt-BR')}</div><small>${esc(c.nome)}</small>`
        : '<p class="qm-vazio">Adicione uma coluna de números para calcular a soma.</p>';
    } else if (contagem)
      conteudo = `<div class="qm-contagem">${w.tipo === 'total' ? ts.length : ts.filter((t) => t.status === w.tipo).length}</div>`;
    else if (w.tipo === 'status') conteudo = pizza(ts);
    else if (w.tipo === 'bateria') {
      const escopo = ts.filter((t) => t.status !== 'cancelado').length;
      const pct = escopo
        ? Math.round((100 * ts.filter((t) => t.status === 'feito').length) / escopo)
        : 0;
      conteudo = `<div class="qm-progresso"><strong>${pct}% concluído</strong><progress max="100" value="${pct}"></progress></div>`;
    } else if (w.tipo === 'gantt') conteudo = gantt(ts);
    else if (w.tipo === 'galeria') conteudo = galeria(ts);
    else conteudo = barras(ts, w.tipo);
    return `<section class="qm-widget ${contagem ? 'qm-curto' : ''}" ${config ? `data-arrastar="widget" data-chave="${esc(w.id)}"` : ''}><header ${config ? 'draggable="true"' : ''}><h4>${esc(w.nome)}</h4>${config ? `<button data-mod="widget" data-id="${esc(w.id)}" aria-label="Opções de ${esc(w.nome)}">···</button>` : ''}</header><div class="qm-conteudo-widget">${conteudo}</div></section>`;
  }
  const novo = (tipo) => ({ id: uid('w'), tipo, nome: nomes[tipo] });
  const padrao = () => ['total', 'andamento', 'parado', 'feito', 'status', 'pessoas'].map(novo);
  function html() {
    const a = aba(),
      ts = lista();
    switch (a.tipo) {
      case 'painel':
        return `<div class="qm-painel"><button class="qd-btn qd-btn--primario" data-mod="ferramentas">＋ Adicionar ferramenta</button><div class="qm-widgets">${a.widgets.map((w) => widget(w, ts, true)).join('')}</div></div>`;
      case 'grafico':
        return `<div class="qm-widgets">${['status', 'pessoas', 'tempo'].map((tipo) => widget({ tipo, nome: nomes[tipo] }, ts, false)).join('')}</div>`;
      case 'calendario':
        return calendario(ts);
      case 'gantt':
        return gantt(ts);
      case 'curva':
        return curva(ts);
      case 'saude':
        return saude(ts);
      case 'farol':
        return farolDoQuadro(ts);
      case 'galeria':
        return galeria(ts);
      case 'doc':
        return `<form class="qm-form qm-documento" data-form-doc><label>${esc(a.nome)}<textarea name="conteudo" rows="14" maxlength="20000" placeholder="Escreva um documento para este quadro…">${esc(a.conteudo || '')}</textarea></label><button class="qd-btn qd-btn--primario">Salvar documento</button></form>`;
      case 'formulario':
        return ctx.podePlanejar
          ? `<form class="qm-form qm-documento" data-form-tarefa><h3>Criar tarefa</h3>${entrada('Nome da tarefa', 'nome', '', 'text', 'required maxlength="120"')}${escolha(
              'Grupo',
              'grupo',
              dados().grupos.map((g) => [g.id, g.nome]),
              dados().grupos[0].id,
            )}<button class="qd-btn qd-btn--primario">Adicionar tarefa</button><p role="status"></p></form>`
          : '<p class="qm-vazio">A criação de tarefas está disponível para o planejamento.</p>';
      default:
        return '';
    }
  }
  raiz.addEventListener('submit', (e) => {
    if (e.target.matches('[data-form-doc]')) {
      e.preventDefault();
      aba().conteudo = e.target.elements.conteudo.value.trim();
      concluir();
      anunciar('Documento salvo.');
    }
    if (e.target.matches('[data-form-tarefa]')) {
      e.preventDefault();
      const f = new FormData(e.target),
        nome = f.get('nome').trim();
      if (nome && ctx.podePlanejar && f.get('grupo')) {
        ctx.criarNoGrupo(f.get('grupo'), nome);
        raiz.querySelector('[data-form-tarefa] [role="status"]').textContent = 'Tarefa adicionada.';
      }
    }
  });
  raiz.addEventListener('change', (e) => {
    const campo = e.target.closest('[data-plano]');
    if (campo) plano.definir(campo.dataset.plano, campo.value);
    if (e.target.matches('[data-farol-por]')) {
      cfgFarol().por = e.target.value;
      ctx.render({ foco: 'farol-por' });
    }
  });
  // leitura da curva S: ponto mais próximo do ponteiro ou do foco
  function lerPonto(curva, alvo) {
    const saida = curva.querySelector('[data-leitura]');
    if (saida && alvo) saida.textContent = alvo.dataset.ponto;
    curva.querySelectorAll('circle.is-ativo').forEach((c) => c.classList.remove('is-ativo'));
    alvo?.classList.add('is-ativo');
  }
  raiz.addEventListener('mousemove', (e) => {
    const curva = e.target.closest('[data-curva]');
    if (!curva) return;
    const svg = curva.querySelector('svg'), caixa = svg.getBoundingClientRect();
    const xv = ((e.clientX - caixa.left) / caixa.width) * svg.viewBox.baseVal.width;
    let melhor = null, dist = Infinity;
    for (const c of curva.querySelectorAll('circle')) {
      const dx = Math.abs(Number(c.getAttribute('cx')) - xv);
      if (dx < dist) [melhor, dist] = [c, dx];
    }
    lerPonto(curva, melhor);
  });
  raiz.addEventListener('focusin', (e) => {
    if (e.target.matches?.('[data-curva] circle')) lerPonto(e.target.closest('[data-curva]'), e.target);
  });
  function abrirFeriados(b) {
    const corpo = () => {
      const lista = P()?.feriados || [];
      return `<strong>Feriados da equipe</strong>
        ${lista.length ? `<ul class="qm-feriados">${lista.map((f) => `<li><span><b>${esc(f.nome)}</b><small>${dataBR(f.inicio)}${f.fim !== f.inicio ? ` a ${dataBR(f.fim)}` : ''}</small></span>${ctx.podePlanejar ? `<button type="button" class="qd-link" data-op="remover" data-id="${f.id}" aria-label="Remover ${esc(f.nome)}">Remover</button>` : ''}</li>`).join('')}</ul>` : '<p class="qm-nota">Nenhum feriado cadastrado.</p>'}
        ${ctx.podePlanejar ? `<form class="qm-form">${entrada('Nome', 'nome', '', 'text', 'maxlength="80" required')}${entrada('Data', 'inicio', '', 'date', 'required')}${entrada('Até (opcional)', 'fim', '', 'date')}<button class="qd-btn qd-btn--primario">Adicionar feriado</button></form>` : ''}
        <p class="qm-nota">Valem para todos os quadros da equipe e não contam como dia útil. As datas das tarefas não mudam sozinhas.</p>
        <p class="qm-feriados__erro" role="alert"></p>`;
    };
    const el = ctx.abrirPop(b, {
      tipo: 'dialog', rotulo: 'Feriados da equipe', classe: 'qm-editor', focar: 'input,button',
      html: `<div data-feriados>${corpo()}</div>`,
      aoAcao: (op, alvo) => { if (op === 'remover') enviar({ remover: Number(alvo.dataset.id) }, 'Feriado removido.'); },
    });
    const caixa = el.querySelector('[data-feriados]');
    let enviando = false;
    async function enviar(dadosFeriado, mensagem) {
      if (enviando) return;
      enviando = true;
      const r = await plano.mudarFeriado(dadosFeriado);
      enviando = false;
      anunciar(r.ok ? mensagem : r.erro || 'Não foi possível salvar o feriado.');
      if (!el.isConnected) return;
      if (r.ok) {
        caixa.innerHTML = corpo();
        (caixa.querySelector('input') || el).focus({ preventScroll: true });
      } else caixa.querySelector('.qm-feriados__erro').textContent = r.erro || 'Não foi possível salvar o feriado.';
    }
    el.addEventListener('submit', (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      enviar({ nome: f.get('nome').trim(), inicio: f.get('inicio'), fim: f.get('fim') }, 'Feriado adicionado.');
    });
  }
  function acao(b) {
    const a = aba();
    switch (b.dataset.mod) {
      case 'item':
        ctx.abrirItem(b.dataset.id);
        break;
      case 'vinculos':
        ctx.editarVinculos(b, ctx.tarefa(b.dataset.id));
        break;
      case 'ir-gantt':
        ctx.abrirTipo('gantt');
        break;
      case 'gantt-escala':
      case 'gantt-base':
      case 'gantt-criticas': {
        const cfg = ganttUi.get(a.id) || { base: true, criticas: false, escala: '' };
        if (b.dataset.mod === 'gantt-escala') cfg.escala = b.dataset.v;
        if (b.dataset.mod === 'gantt-base') cfg.base = !cfg.base;
        if (b.dataset.mod === 'gantt-criticas') cfg.criticas = !cfg.criticas;
        ganttUi.set(a.id, cfg);
        ctx.render({ foco: b.dataset.k || null });
        break;
      }
      case 'farol-filtro':
        cfgFarol().filtro = b.dataset.v;
        ctx.render({ foco: b.dataset.k });
        break;
      case 'feriados':
        abrirFeriados(b);
        break;
      case 'linha-base': {
        const ja = P()?.linha_base;
        formulario(
          b,
          ja ? 'Nova versão da linha de base' : 'Salvar linha de base',
          `<p class="qm-nota">Congela as datas, durações e pesos atuais. ${ja ? 'A versão anterior continua guardada.' : ''}</p>` +
            entrada(ja ? 'Motivo (obrigatório)' : 'Motivo (opcional)', 'motivo', '', 'text', `maxlength="240"${ja ? ' required' : ''}`),
          async (f) => {
            const r = await plano.salvarLinhaBase(String(f.get('motivo') || '').trim());
            if (r.ok) ctx.fecharPop(false);
            anunciar(r.ok ? 'Linha de base salva.' : r.erro || 'Não foi possível salvar a linha de base.');
          },
        );
        break;
      }
      case 'mes': {
        const d = datas.get(a.id) || new Date(),
          n = Number(b.dataset.d);
        datas.set(a.id, n ? new Date(d.getFullYear(), d.getMonth() + n, 1) : new Date());
        ctx.render();
        break;
      }
      case 'abrir-tarefa': {
        const t = ctx.tarefa(b.dataset.id);
        dados().grupos.find((g) => g.id === t.grupo).recolhido = false;
        ctx.trocarVisao('tabela');
        const el = raiz.querySelector(`[data-k="nome:${t.id}"]`);
        el?.focus();
        break;
      }
      case 'enviados':
        arquivos.abrir(ctx.tarefa(b.dataset.tarefa));
        break;
      case 'ferramentas':
        menu(
          b,
          'Adicionar ferramenta',
          Object.entries(nomes).map(([id, n]) => {
            const cards = {
              status: ['◉', 'Distribuição das tarefas por situação'],
              tempo: ['▥', 'Volume de tarefas ao longo do tempo'],
              numero: ['∑', 'Totais das colunas numéricas'],
              bateria: ['◒', 'Progresso das tarefas concluídas'],
              gantt: ['≋', 'Cronograma e duração das tarefas'],
              galeria: ['▧', 'Anexos do quadro'],
            };
            const [icone, descricao] = cards[id] || ['·', ''];
            return `<button type="button" class="qd-menu-item qm-widget-op" role="menuitem" data-op="${id}"><i>${icone}</i><span><strong>${esc(n)}</strong>${descricao ? `<small>${descricao}</small>` : ''}</span></button>`;
          }),
          (tipo) => {
            if (a.widgets.length < 80) {
              a.widgets.push(novo(tipo));
              concluir();
            }
          },
        );
        break;
      case 'widget': {
        const i = a.widgets.findIndex((w) => w.id === b.dataset.id),
          w = a.widgets[i];
        const itens = [
          op('nome', 'Renomear', 'lapis'),
          op('filtro', 'Filtrar por status', 'alca'),
          op('antes', 'Mover antes', 'subir'),
          op('depois', 'Mover depois', 'descer'),
          op('excluir', 'Remover ferramenta', 'lixeira'),
        ];
        if (w.tipo === 'numero') itens.unshift(op('coluna', 'Escolher coluna numérica', 'alca'));
        menu(b, w.nome, itens, (id) => {
          if (id === 'filtro')
            return menu(
              b,
              'Filtrar ferramenta',
              [
                op('', 'Todos os status', 'alca'),
                ...Object.entries(ST).map(([id, s]) => op(id, s.rotulo, 'alca')),
              ],
              (v) => {
                w.status = v;
                concluir();
              },
            );
          if (id === 'coluna')
            return menu(
              b,
              'Coluna de números',
              [
                op('', 'Primeira coluna numérica', 'alca'),
                ...ctx
                  .layout()
                  .colunas.filter((c) => c.tipo === 'numero')
                  .map((c) => op(c.id, c.nome, 'alca')),
              ],
              (v) => {
                w.coluna = v;
                concluir();
              },
            );
          if (id === 'nome')
            return formulario(
              b,
              'Renomear ferramenta',
              entrada('Nome', 'nome', w.nome, 'text', 'maxlength="80" required'),
              (f) => {
                const n = f.get('nome').trim();
                if (n) {
                  w.nome = n;
                  concluir();
                }
              },
            );
          if (id === 'excluir') a.widgets.splice(i, 1);
          else {
            const j = i + (id === 'antes' ? -1 : 1);
            if (j >= 0 && j < a.widgets.length) [a.widgets[i], a.widgets[j]] = [a.widgets[j], w];
          }
          concluir();
        });
        break;
      }
    }
  }
  return { html, acao, padrao };
};
