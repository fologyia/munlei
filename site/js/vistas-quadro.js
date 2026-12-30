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
    atrasadas: 'Tarefas atrasadas',
    quadros: 'Situação por quadro',
  };
  const pq = window.criarPainelQuadros(ctx);
  const lista = () => dados().tarefas.filter(passa);
  const porStatus = (ts) =>
    Object.keys(ST).map((id) => ({
      nome: ST[id].rotulo,
      n: ts.filter((t) => ctx.etiquetaStatus(t) === id).length,
      cor: ST[id].cor,
    }));
  const dataISO = (d) =>
    [
      String(d.getFullYear()).padStart(4, '0'),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0'),
    ].join('-');
  const momento = (s) => new Date(s + 'T12:00:00');
  const legenda = (itens) =>
    `<ul class="qm-legenda">${itens.map((x) => `<li><i style="background:${x.cor}"></i><span>${esc(x.nome)}</span><b>${x.n}</b></li>`).join('')}</ul>`;
  function pizza(ts, prontos) {
    const itens = prontos || porStatus(ts).filter((x) => x.n), total = itens.reduce((s, x) => s + x.n, 0);
    if (!total) return '<p class="qm-vazio">Nenhuma tarefa para exibir.</p>';
    let pct = 0;
    const fatias = itens.map((x) => {
      const inicio = pct;
      pct += (100 * x.n) / total;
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
  // só nos quadros da equipe: na demonstração a aba continua sendo um cadastro simples
  const formularios = window.criarFormularioQuadro?.({ raiz, desenhar: () => aba().tipo === 'formulario' && ctx.render(), grupoNome: (id) => dados().grupos.find((g) => g.id === id)?.nome || '' });
  const DIA = 86400000;
  const fmt = (n, casas = 1) =>
    n == null ? 'N/D' : Number(n).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
  const dataBR = (s) => (s ? momento(s).toLocaleDateString('pt-BR') : '—');
  const CORES_SAUDE = {
    Atrasado: 'var(--s-stuck)', 'Em risco': '#fdab3d', 'No prazo': 'var(--s-done)',
    Adiantado: '#579bfc', 'Não avaliado': '#c4c4c4',
  };
  const pilula = (texto, cor) => `<span class="qm-pilula" style="--cor:${cor}">${esc(texto)}</span>`;
  const avisoPlano = () => {
    if (!plano.disponivel) return '<p class="qm-vazio">Esta visualização é calculada no servidor e fica disponível nos quadros da equipe.</p>';
    if (!P()) return `<p class="qm-vazio" role="status">${esc(plano.estado.erro || 'Calculando o planejamento…')}</p>`;
    return '';
  };
  const D = window.orbitaDatas;
  const feriado = (dia) => P()?.feriados.find((f) => f.inicio <= dia && dia <= f.fim)?.nome || '';
  const DOS_SUBITENS = 'As datas desta tarefa vêm dos subitens. Mude as datas deles.';
  const encerrada = (t) => t.status === 'feito' || t.status === 'cancelado';
  const ganttUi = new Map();
  const quadroAtual = document.querySelector('[data-quadro][data-pessoa]')?.dataset;
  const chaveVisual = id => `orbita:gantt:${quadroAtual?.pessoa}:${quadroAtual?.quadro}:${id}`;
  const visuais = {
    agrupar: ['quadro','grupo','pessoa','status','nenhum'], cor: ['grupo','status'],
    etiqueta: ['nome','pessoa','status','nenhuma'], setas: [true,false], folgas: [true,false],
  };
  function preferenciasGantt(chave) {
    if (!quadroAtual) return {};
    try {
      const salvo = JSON.parse(localStorage.getItem(chaveVisual(chave)));
      return Object.fromEntries(Object.entries(visuais).filter(([k,op]) => op.includes(salvo?.[k])).map(([k]) => [k,salvo[k]]));
    } catch { return {}; }
  }
  raiz.addEventListener('change', (ev) => {
    const campo = ev.target.closest('[data-g-config]');
    if (!campo) return;
    const chave = campo.closest('[data-gantt]').dataset.gantt;
    const cfg = ganttUi.get(chave);
    cfg[campo.dataset.gConfig] = campo.type === 'checkbox' ? campo.checked : campo.value;
    if (quadroAtual && Object.hasOwn(visuais, campo.dataset.gConfig)) {
      try { localStorage.setItem(chaveVisual(chave), JSON.stringify(cfg, Object.keys(visuais))); }
      catch { anunciar('Estas preferências só valem até recarregar a página.'); }
    }
    ctx.render({ foco: campo.dataset.k });
  });
  const linhaDoTempo = window.criarGantt({
    raiz, esc, feriado, hoje: () => ctx.hoje(),
    desenhar: ctx.render, fecharPop: ctx.fecharPop,
    recolher(id, chave) {
      const fechados = ganttUi.get(chave).fechados;
      if (fechados.has(id)) fechados.delete(id); else fechados.add(id);
    },
    abrir: (id) => (deFora.has(id) ? location.assign(deFora.get(id)) : ctx.abrirItem(id)),
    avisar: ctx.avisar || anunciar,
    mudar: (id, datas, foco) => ctx.mudarDatas(id, datas, foco),
    ligar: (de, para) => ctx.ligarTarefas(ctx.tarefa(de), ctx.tarefa(para)),
  });
  const deFora = new Map(); // linha de outro quadro → endereço da tarefa
  const DE_FORA = 'Esta tarefa é de outro quadro. Clique nela para abrir e mudar as datas lá.';
  const MUITAS = 400, MAX_SEM_GRUPO = 1000; // um painel pode reunir 20 quadros: acima disto os grupos começam fechados
  /** `fora`: o que veio dos outros quadros do painel, como em pq.fontes(). Essas linhas são só para leitura. */
  function gantt(ts, chave = aba().id, fora = []) {
    const carteira = ctx.layout().colunas.some(c => c.id === 'nti'), varios = aba().tipo === 'painel' && pq.varios();
    const cfg = ganttUi.get(chave) || {
      base: true, criticas: false, cor: carteira ? 'status' : 'grupo', etiqueta: 'nome',
      setas: true, folgas: true, fechados: new Set(), ...preferenciasGantt(chave),
    };
    ganttUi.set(chave, cfg);
    const agrupar = cfg.agrupar && (varios || cfg.agrupar !== 'quadro') ? cfg.agrupar : varios ? 'quadro' : carteira ? 'pessoa' : 'grupo';
    const d = P(), base = (cfg.base && d?.linha_base?.itens) || {}, nos = d?.cpm?.tarefas || {};
    const podeLigar = Boolean(d && ctx.podePlanejar);
    const elo = (t, vs) => {
      if (!d || !(ctx.podePlanejar || vs.length)) return '';
      const conflito = vs.some((v) => v.conflito), nomes = vs.map(ctx.nomeVinculo).join(', ');
      const dica = nomes ? `Depende de ${nomes}${conflito ? '. As datas atuais não respeitam o vínculo' : ''}` : 'Vincular a outra tarefa';
      return `<button type="button" class="qd-ibtn qm-g-elo${vs.length ? ' is-ligada' : ''}${conflito ? ' is-conflito' : ''}" data-mod="vinculos" data-id="${esc(t.id)}" data-k="gantt-elo:${esc(t.id)}" aria-haspopup="dialog" aria-label="Vínculos de ${esc(t.nome)}. ${esc(dica)}" title="${esc(dica)}">${ico(conflito ? 'alerta' : 'elo')}</button>`;
    };
    const linhas = ts.flatMap((t) => {
      const inicio = t.inicio || t.prazo, pacote = ctx.temSubitens(t), n = nos[t.id], b = base[t.id], vinculos = ctx.vinculosDe(t);
      if (cfg.abertas && encerrada(t)) return [];
      if (cfg.criticas ? !n?.critica || !inicio || encerrada(t) : !inicio && (encerrada(t) || pacote)) return [];
      const pessoa = ctx.pessoa(t.pessoa)?.nome || 'Sem responsável';
      const cores = { grupo: ctx.corDoGrupo(t), status: ST[ctx.etiquetaStatus(t)].cor };
      const etiquetas = { nome: t.nome, pessoa, status: ST[ctx.etiquetaStatus(t)].rotulo, nenhuma: '' };
      return [{
        grupo: t.grupo, pessoa: t.pessoa || '', status: ctx.etiquetaStatus(t), etiqueta: etiquetas[cfg.etiqueta],
        id: t.id, nome: t.nome, inicio, fim: t.fim || t.prazo, soPrazo: !t.inicio, cor: cores[cfg.cor], detalhe: ST[ctx.etiquetaStatus(t)].rotulo,
        avanco: ctx.avancoDe(t), marco: t.marco && !pacote, pacote, fixo: ctx.datasDosSubitens(t) ? DOS_SUBITENS : '', riscado: t.status === 'cancelado',
        critica: Boolean(n?.critica && t.status !== 'feito'), folga: n?.folga, base: b?.inicio ? b : null, vinculos, depois: elo(t, vinculos),
      }];
    });
    const caminhos = d?.cpm?.caminhos.length;
    if (!cfg.criticas) linhas.push(...linhasDeFora(fora, cfg));
    const cheio = varios && linhas.length > MUITAS, sobra = varios && agrupar === 'nenhum' ? Math.max(0, linhas.length - MAX_SEM_GRUPO) : 0;
    const grupos = new Map();
    const inserir = (valor, nome) => {
      const id = `${cheio ? 'cheio-' : ''}${agrupar}-${valor}`; // cheio: a lista guarda os que a pessoa abriu, e não os que fechou
      grupos.set(valor, { id, nome, aberto: cfg.fechados.has(id) === cheio, linhas: [] });
    };
    if (agrupar === 'grupo') dados().grupos.forEach(g => inserir(g.id, g.nome));
    for (const l of sobra ? linhas.slice(0, MAX_SEM_GRUPO) : linhas) {
      const valor = l[agrupar] || '';
      if (!grupos.has(valor)) {
        const nome = agrupar === 'pessoa' ? ctx.pessoa(valor)?.nome || 'Sem responsável'
          : agrupar === 'quadro' ? l.titulo || dados().titulo : agrupar === 'nenhum' ? '' : agrupar === 'status' ? ST[valor]?.rotulo || l.detalhe : l.nomeGrupo;
        inserir(valor, nome);
      }
      const grupo = grupos.get(valor);
      grupo.cor = agrupar === 'status' ? ST[valor]?.cor || l.corStatus : agrupar === 'grupo' ? l.corGrupo || ctx.corDoGrupo(l) : '#0073ea';
      grupo.linhas.push(l);
    }
    const selecionar = (campo, nome, valores) => `<label>${nome}<select data-g-config="${campo}" data-k="gantt-${campo}:${esc(chave)}">
      ${Object.entries(valores).map(([id, texto]) => `<option value="${id}"${id === (campo === 'agrupar' ? agrupar : cfg[campo]) ? ' selected' : ''}>${texto}</option>`).join('')}</select></label>`;
    const marcar = (campo, nome) => `<label><input type="checkbox" data-g-config="${campo}" data-k="gantt-${campo}:${esc(chave)}"${cfg[campo] ? ' checked' : ''}>${nome}</label>`;
    return linhaDoTempo.html(chave, {
      grupos: [...grupos.values()].filter(g => g.linhas.length), ligar: podeLigar, setasVisiveis: cfg.setas, folgas: cfg.folgas,
      ajustes: `${selecionar('agrupar', 'Agrupar por', { ...(varios ? { quadro: 'Quadro' } : {}), grupo: 'Grupo', pessoa: 'Responsável', status: 'Status', nenhum: 'Sem grupos' })}
        ${selecionar('cor', 'Colorir por', { grupo: 'Grupo', status: 'Status' })}
        ${selecionar('etiqueta', 'Etiquetar por', { nome: 'Tarefa', pessoa: 'Responsável', status: 'Status', nenhuma: 'Sem etiqueta' })}
        ${marcar('abertas', 'Só abertas')}${marcar('setas', 'Vínculos')}${marcar('folgas', 'Dias não úteis')}`,
      vazio: cfg.criticas ? 'Nenhuma tarefa aberta no caminho crítico.' : 'Nenhuma tarefa para exibir.',
      controles: `<button type="button" class="qc-chip" data-mod="gantt-base" data-id="${esc(chave)}" data-k="gantt-base:${esc(chave)}" aria-pressed="${!!(cfg.base && d?.linha_base)}"${d?.linha_base ? '' : ' disabled title="Salve uma linha de base na aba Avanço e saúde"'}><i class="qg-e-base" aria-hidden="true"></i>Linha de base${d?.linha_base ? ' v' + d.linha_base.versao : ''}</button>
        <button type="button" class="qc-chip" data-mod="gantt-criticas" data-id="${esc(chave)}" data-k="gantt-criticas:${esc(chave)}" aria-pressed="${cfg.criticas}"${plano.disponivel ? '' : ' disabled'}><i class="qg-e-critica" aria-hidden="true"></i>Só caminho crítico</button>`,
      info: (plano.disponivel ? `<button type="button" class="qc-chip" data-mod="feriados" data-k="gantt-feriados" aria-haspopup="dialog" aria-expanded="false"${d ? '' : ' disabled'}><i class="qg-e-feriado" aria-hidden="true"></i>Feriados${d?.feriados.length ? ` (${d.feriados.length})` : ''}</button>` : '') +
        (d?.cpm?.fim ? `<span class="qg-info">Término calculado <strong>${dataBR(d.cpm.fim)}</strong> · ${caminhos} caminho${caminhos === 1 ? '' : 's'} crítico${caminhos === 1 ? '' : 's'}</span>` : '') +
        (d?.cpm?.erro ? `<span class="qg-info is-erro" role="alert">${esc(d.cpm.erro)}</span>` : ''),
      nota: (varios ? ' As tarefas dos outros quadros são só para leitura: clique para abrir. Vínculos, linha de base e caminho crítico valem para este quadro.' : '') +
        (sobra ? ` Mostrando ${MAX_SEM_GRUPO.toLocaleString('pt-BR')} de ${linhas.length.toLocaleString('pt-BR')} tarefas; agrupe por quadro para ver todas.` : ''),
      legenda: `<span><i style="background:var(--s-working)"></i>Atual (preenchimento = avanço)</span>${cfg.base && d?.linha_base ? '<span><i class="qg-e-base"></i>Linha de base</span>' : ''}<span><i class="qg-e-critica"></i>Caminho crítico</span>${linhas.some((l) => l.marco) ? '<span><i class="qg-e-marco"></i>Marco</span>' : ''}${d?.feriados.length ? '<span><i class="qg-e-feriado"></i>Feriado</span>' : ''}<span><i class="qg-e-hoje"></i>Hoje</span>`,
    });
  }
  /** As linhas do Gantt para as tarefas dos outros quadros. */
  function linhasDeFora(fora, cfg) {
    const porRotulo = new Map(Object.entries(ST).map(([id, s]) => [ctx.normalizar(s.rotulo), id]));
    const cores = new Map(fora.map(({ f }) => [f, new Map(f.grupos.map((g) => [g.id, g]))]));
    return fora.flatMap(({ t, nome, cor, f }) => {
      const inicio = t.inicio || t.prazo, pacote = f.pais.has(t.id), id = `${f.id}:${t.id}`;
      if (cfg.abertas && encerrada(t) || !inicio && (encerrada(t) || pacote)) return [];
      const g = cores.get(f).get(t.grupo), corGrupo = ctx.corDeGrupo(g), pessoa = ctx.pessoa(t.pessoa)?.nome || 'Sem responsável';
      const url = pq.enderecoDe(f, t);
      deFora.set(id, url);
      return [{
        quadro: f.id, titulo: f.titulo, grupo: `${f.id}:${t.grupo}`, nomeGrupo: `${g?.nome || 'Grupo'} · ${f.titulo}`, corGrupo, pessoa: t.pessoa || '',
        status: porRotulo.get(ctx.normalizar(nome)) || `fora:${ctx.normalizar(nome)}`, corStatus: cor, etiqueta: { nome: t.nome, pessoa, status: nome, nenhuma: '' }[cfg.etiqueta],
        id, url, nome: t.nome, inicio, fim: t.fim || t.prazo, soPrazo: !t.inicio, cor: cfg.cor === 'grupo' ? corGrupo : cor, detalhe: `${nome}, ${f.titulo}`,
        avanco: pq.avancoFora(f, t), marco: t.marco && !pacote, pacote, fixo: DE_FORA, riscado: t.status === 'cancelado', critica: false, vinculos: [],
      }];
    });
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
  /** "42,0%" com a barra embaixo, quando pedida; sem valor, só "N/D". */
  const porcento = (n, barra) => (n == null ? 'N/D' : `${fmt(n)}%${barra ? `<progress max="100" value="${n}"></progress>` : ''}`);
  function cartao(titulo, valor, extra = '', cor = '') {
    return `<section class="qm-kpi"${cor ? ` style="--kpi:${cor}"` : ''}><h4>${esc(titulo)}</h4><div class="qm-kpi__valor">${valor}</div>${extra ? `<p>${extra}</p>` : ''}</section>`;
  }
  function curva() {
    const aviso = avisoPlano();
    if (aviso) return aviso;
    const d = P(), r = d.resumo;
    if (!d.linha_base) return controlesStatus(d) + semBase();
    return `${controlesStatus(d)}<div class="qm-kpis">
      ${cartao('Previsto', porcento(r.previsto?.valor))}${cartao('Real', porcento(r.real?.valor), r.real?.valor == null ? esc(r.real.motivo) : '')}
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
      ${cartao('Avanço real', porcento(r.real?.valor, true), r.real?.valor == null ? esc(r.real.motivo) : `Base ${esc(r.real.base || '—')}`)}
      ${cartao('Avanço previsto', porcento(d.linha_base ? r.previsto?.valor : null, true), d.linha_base ? `Linha de base v${d.linha_base.versao}` : 'Sem linha de base')}
      ${cartao('Desvio físico', r.desvio == null ? 'N/D' : `${r.desvio > 0 ? '+' : ''}${fmt(r.desvio)} p.p.`, 'Real − previsto', r.desvio == null ? '' : r.desvio < 0 ? 'var(--s-stuck)' : 'var(--s-done)')}
      ${cartao('Desvio de prazo', prazo == null ? 'N/D' : `${prazo > 0 ? '+' : ''}${prazo} d`, prazo == null ? '' : `Término ${dataBR(r.prazo.atual)} · base ${dataBR(r.prazo.base)}`, prazo > 0 ? 'var(--s-stuck)' : prazo != null ? 'var(--s-done)' : '')}
      ${cartao('Término calculado', d.cpm.fim ? dataBR(d.cpm.fim) : 'N/D', d.cpm.erro ? esc(d.cpm.erro) : `${criticas.length} tarefa${criticas.length === 1 ? '' : 's'} crítica${criticas.length === 1 ? '' : 's'}`)}
    </div>
    ${horas(d)}
    <div class="qm-saude-listas">
      <section class="qm-widget"><header><h4>Caminho crítico</h4><button type="button" class="qd-link" data-mod="ir-gantt">Ver no Gantt</button></header><div class="qm-conteudo-widget">${criticas.length ? `<ul class="qm-lista-tarefas">${criticas.map((t) => `<li><button type="button" class="qm-tarefa" data-mod="item" data-id="${esc(t.id)}">${esc(t.nome)}</button>${pilula(ST[ctx.etiquetaStatus(t)].rotulo, ST[ctx.etiquetaStatus(t)].cor)}</li>`).join('')}</ul>` : '<p class="qm-vazio">Nenhuma tarefa aberta crítica.</p>'}</div></section>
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
    // travada: a linha mais alta que está parada; as etapas dela não se repetem
    const presas = ctx.pendencias ? ts.filter((t) => ctx.pendencias.travada(t)) : [], idsPresos = new Set(presas.map((t) => t.id));
    const travadas = presas.filter((t) => !idsPresos.has(t.pai)).map((t) => ({ t, f: ctx.farolDe(t) }));
    const de = (codigo) => (codigo === 'travada' ? travadas : itens.filter((x) => (codigo === 'pendente' ? ctx.reprogramacoesDe(x.t)?.pendentes : x.f[0] === codigo)));
    const cartoes = [['vencida', 'Vencidas', 'A data prevista já passou'], ...(ctx.pendencias ? [['travada', 'Travadas', 'Esperando alguém ou alguma coisa']] : []), ['vence', 'Vencem em 7 dias', 'Precisam de atenção agora'],
      ['depois_prazo', 'Depois do prazo', 'Previsão além da data original'], ['no_prazo', 'No prazo', 'Mais de 7 dias pela frente'],
      ['sem_data', 'Sem data', 'Abertas e sem previsão'], ...(rep ? [['pendente', 'Falta o motivo', 'A data mudou e ninguém explicou']] : [])];
    const filtro = cfg.filtro || cartoes.find(([k]) => de(k).length)?.[0] || 'vencida';
    const crescente = ['vence', 'no_prazo'].includes(filtro);
    const lista = [...de(filtro)].sort((x, y) => (filtro === 'travada' ? 0 : ((x.f[1] || 0) - (y.f[1] || 0)) * (crescente ? 1 : -1)));
    const oQueFalta = (t) => `<button type="button" class="qm-tarefa pd-falta" data-mod="pendencias" data-id="${esc(t.id)}">${esc(ctx.pendencias.travando(t) ? ctx.pendencias.frase(t) : 'Status Parado, sem pendência registrada')}</button>`;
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
    return `<div class="qm-kpis">${cartoes.map(([k, nome, dica]) => `<button type="button" class="qm-kpi qm-kpi--botao" data-mod="farol-filtro" data-v="${k}" data-k="farol:${k}" aria-pressed="${filtro === k}" style="--kpi:${k === 'travada' ? '#4a4e69' : k === 'pendente' ? '#b35f00' : k === 'sem_data' ? '#9aa1b2' : FAROL[k][2]}"><h4>${nome}</h4><span class="qm-kpi__valor">${de(k).length}</span><small>${dica}</small></button>`).join('')}</div>
      <section class="qm-widget qm-farol-lista"><header><h4>${esc(cartoes.find(([k]) => k === filtro)[1])}</h4></header><div class="qm-conteudo-widget">${lista.length ? `<div class="qi-tabela" data-rolagem-m="farol:${esc(filtro)}"><table><thead><tr><th scope="col">Tarefa</th><th scope="col">${esc(nomePor)}</th>${filtro === 'travada' ? '<th scope="col">O que falta</th>' : '<th scope="col">Prazo original</th>'}<th scope="col">Previsão</th><th scope="col">Farol</th></tr></thead><tbody>${lista.slice(0, LIMITE_FAROL).map(({ t, f }) => `<tr><td><button type="button" class="qm-tarefa" data-mod="item" data-id="${esc(t.id)}">${esc(t.nome)}</button></td><td>${esc(nomeDe(t))}</td>${filtro === 'travada' ? `<td class="pd-coluna">${oQueFalta(t)}</td>` : `<td>${ctx.dataBR(t.prazo)}</td>`}<td>${ctx.dataBR(t.fim)}</td><td>${f ? `<span class="qm-pilula" style="--cor:${FAROL[f[0]][2]}">${esc(FAROL[f[0]][1](f[1]))}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>${lista.length > LIMITE_FAROL ? `<p class="qm-nota">Mostrando ${LIMITE_FAROL} de ${lista.length}. Para ver todas, filtre a coluna Farol na tabela.</p>` : ''}` : '<p class="qm-vazio">Nenhuma tarefa nesta situação.</p>'}</div></section>
      <div class="qm-farol-baixo"><section class="qm-widget"><header><h4>Pontualidade</h4><label class="qm-chip qm-chip--campo">Por <select data-farol-por data-k="farol-por">${colunasDoFarol().map(([id, nome]) => `<option value="${esc(id)}"${id === cfg.por ? ' selected' : ''}>${esc(nome)}</option>`).join('')}</select></label></header>
        <div class="qm-conteudo-widget"><div class="qi-tabela" data-rolagem-m="pontualidade"><table><thead><tr><th scope="col">${esc(nomePor)}</th><th scope="col">Entregues no prazo</th><th scope="col">Atraso médio</th><th scope="col">Abertas</th><th scope="col">Vencidas</th></tr></thead><tbody>${linhas.slice(0, LIMITE_FAROL).map(([nome, g]) => `<tr><td>${esc(nome)}</td><td>${celulaPrazo(g)}</td><td>${g.atraso ? `${fmt(g.dias / g.atraso, 0)} d` : '—'}</td><td>${g.abertas}</td><td>${g.vencidas ? `<b class="is-vencida">${g.vencidas}</b>` : '0'}</td></tr>`).join('')}</tbody></table></div>
        <p class="qm-nota">No prazo = concluída até o prazo original. O atraso médio conta só as entregas atrasadas, em dias corridos.</p></div></section>
      ${rep ? `<section class="qm-widget"><header><h4>Por que as datas mudaram</h4></header><div class="qm-conteudo-widget qm-motivos">${rep.motivos.length ? `<div class="qm-barras">${rep.motivos.map((m) => `<div><span>${esc(m.nome)}</span><i style="width:${(100 * m.n) / maior}%${m.codigo ? '' : ';background:#fdab3d'}"></i><b>${m.n}× · ${m.dias > 0 ? '+' : ''}${m.dias} d</b></div>`).join('')}</div>` : '<p class="qm-vazio">Nenhuma previsão mudou desde que o quadro acompanha as datas.</p>'}</div></section>` : ''}</div>`;
  }
  /* ------------------------------------------------------------ calendário */
  const dataValida = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
  /** As datas que o calendário sabe mostrar: de onde lê e o que grava. */
  function fontesDeData() {
    const colunas = ctx.layout().colunas, da = (id) => colunas.find((c) => c.id === id);
    const fontes = [];
    // um período pode aparecer inteiro ou só pelo término, que é o que interessa nas tarefas longas
    const periodo = (id, nome, ler, mudar) => fontes.push(
      { id, nome, faixa: true, ler, mudar: (t, i, f) => mudar(i, f) },
      { id: `${id}:fim`, nome: `Término de ${nome}`, comeco: (t) => ler(t)[0], ler: (t) => [ler(t)[1], ler(t)[1]], mudar: (t, i, f) => mudar(f && ((t && ler(t)[0]) || f), f) }, // sem término, o período sai inteiro
    );
    if (da('crono') || !da('prazo')) periodo('crono', da('crono')?.nome || 'Cronograma', (t) => [t.inicio, t.fim], (inicio, fim) => ({ inicio, fim }));
    if (da('prazo')) fontes.push({ id: 'prazo', nome: da('prazo').nome, ler: (t) => [t.prazo, t.prazo], mudar: (t, prazo) => ({ prazo }) });
    for (const c of colunas) {
      if (c.id === c.tipo) continue;
      const gravar = (v) => ({ campos: { [c.id]: v } });
      if (c.tipo === 'crono') periodo(c.id, c.nome, (t) => (t.campos?.[c.id] || '/').split('/'), (i, f) => gravar(i ? `${i}/${f}` : ''));
      if (c.tipo === 'prazo') fontes.push({ id: c.id, nome: c.nome, ler: (t) => [t.campos?.[c.id], t.campos?.[c.id]], mudar: (t, i) => gravar(i) });
    }
    return fontes;
  }
  /** Calendário novo num quadro de tarefas longas: as barras tomariam todas as semanas, então começa só pelo término. */
  function dataInicial() {
    const dias = dados().tarefas.filter((t) => t.inicio && t.fim).map((t) => D.entre(t.inicio, t.fim));
    return dias.filter((n) => n > 14).length > dias.length / 2 && fontesDeData()[0].id === 'crono' ? 'crono:fim' : undefined;
  }
  const fonteDaAba = () => { const fontes = fontesDeData(); return fontes.find((f) => f.id === aba().data) || fontes[0]; };
  /** Sem cronograma, a tarefa aparece no prazo; arrastá-la muda o prazo. */
  const doCronograma = (fonte) => /^crono(:fim)?$/.test(fonte.id);
  const soNoPrazo = (t, fonte) => doCronograma(fonte) && !t.inicio && dataValida(t.prazo);
  const mudanca = (t, inicio, fim) => {
    const fonte = fonteDaAba();
    return t && soNoPrazo(t, fonte) ? { prazo: inicio } : fonte.mudar(t, inicio, fim);
  };
  let ultimoGrupo = '';
  function criarNoDia(dia, b) {
    const grupos = dados().grupos;
    if (!grupos.some((g) => g.id === ultimoGrupo)) ultimoGrupo = grupos[0].id;
    formulario(
      b,
      `Nova tarefa em ${D.longo(dia)}`,
      entrada('Nome da tarefa', 'nome', '', 'text', 'required maxlength="120" autocomplete="off" placeholder="O que precisa ser feito?"') +
        (grupos.length > 1 ? `<label>Grupo<select name="grupo">${grupos.map((g) => `<option value="${esc(g.id)}"${g.id === ultimoGrupo ? ' selected' : ''}>${esc(g.nome)}</option>`).join('')}</select></label>` : ''),
      (f) => {
        const nome = f.get('nome').trim();
        if (!nome) return;
        ultimoGrupo = f.get('grupo') || ultimoGrupo;
        ctx.fecharPop(false);
        ctx.criarNoGrupo(ultimoGrupo, nome, mudanca(null, dia, dia), `cal-criar:${dia}`);
      },
    );
  }
  const agenda = window.criarCalendario({
    raiz, esc, feriado, hoje: () => ctx.hoje(),
    desenhar: ctx.render, abrirPop: ctx.abrirPop, fecharPop: ctx.fecharPop,
    abrir: (id) => ctx.abrirItem(id),
    avisar: ctx.avisar || anunciar,
    mover(id, inicio, fim, foco) {
      const t = ctx.tarefa(id), comeco = fonteDaAba().comeco?.(t);
      if (comeco && fim && fim < comeco) {
        ctx.render({ foco });
        (ctx.avisar || anunciar)(`“${t.nome}” começa em ${dataBR(comeco)}. O término não pode ser antes disso.`);
        return;
      }
      ctx.mudarDatas(id, mudanca(t, inicio, fim), foco);
    },
    criar: criarNoDia,
  });
  function calendario(ts) {
    const a = aba(), fontes = fontesDeData(), fonte = fonteDaAba(), porGrupo = a.cor === 'grupo';
    const eventos = [], soltos = [];
    for (const t of ts) {
      if (doCronograma(fonte) && ctx.datasDosSubitens(t)) continue; // aparecem os subitens, que têm as datas
      const prazo = soNoPrazo(t, fonte), marco = doCronograma(fonte) && t.marco && !ctx.temSubitens(t);
      const [i, f] = prazo ? [t.prazo, t.prazo] : fonte.ler(t), tem = dataValida(i) && dataValida(f);
      if (!tem && encerrada(t)) continue;
      const pessoas = ctx.responsaveis(t).map(ctx.pessoa).filter(Boolean);
      (tem ? eventos : soltos).push({
        id: t.id, nome: t.nome, inicio: tem ? i : '', fim: tem ? f : '',
        cor: porGrupo ? ctx.corDoGrupo(t) : ST[ctx.etiquetaStatus(t)].cor,
        detalhe: [ST[ctx.etiquetaStatus(t)].rotulo, pessoas.map((p) => p.nome).join(', '), prazo && 'só prazo'].filter(Boolean).join(' · '),
        extra: pessoas.length ? ctx.htmlAvatar(pessoas[0], 18) : '',
        ponto: marco, estica: fonte.faixa && !marco && !prazo, leve: prazo, riscado: t.status === 'cancelado',
      });
    }
    const escolher = (rotulo, campo, itens, atual) =>
      `<label class="qc-escolha">${rotulo}<select data-cal-ajuste="${campo}" data-k="cal-ajuste:${campo}">${itens.map(([id, nome]) => `<option value="${esc(id)}"${id === atual ? ' selected' : ''}>${esc(nome)}</option>`).join('')}</select></label>`;
    return agenda.html(a.id, {
      eventos, soltos, cria: ctx.podePlanejar,
      controles: (fontes.length > 1 ? escolher('Datas', 'data', fontes.map((x) => [x.id, x.nome]), fonte.id) : '') +
        escolher('Cor', 'cor', [['status', 'Status'], ['grupo', 'Grupo']], porGrupo ? 'grupo' : 'status'),
    });
  }
  const contaArquivos = (n) => `${n} arquivo${n === 1 ? '' : 's'}`;
  function galeria(ts, fora = []) {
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
            `<button data-mod="enviados" data-tarefa="${esc(t.id)}"><i>▤</i><span><strong>${contaArquivos(n)}</strong><small>${esc(t.nome)}</small></span></button>`,
          );
      }
    // os dos outros quadros abrem na tarefa, onde a pessoa vê, baixa e envia
    for (const { t, f } of fora) {
      const n = f.arquivos[t.id], nomes = [...(n ? [contaArquivos(n)] : []), ...(f.anexos[t.id] || [])];
      links.push(...nomes.map((nome) => `<a href="${esc(pq.enderecoDe(f, t, 'arquivos'))}"><i aria-hidden="true">▤</i><span><strong>${esc(nome)}</strong><small>${esc(`${t.nome} · ${f.titulo}`)}</small></span></a>`));
    }
    const biblioteca = document.querySelector('a[data-biblioteca]');
    return `<div class="qm-galeria">${links.join('') || '<p class="qm-vazio">Os anexos das tarefas aparecem aqui.</p>'}</div>${biblioteca ? `<a class="qd-link" href="${esc(biblioteca.getAttribute('href').split('?')[0])}">Abrir biblioteca do quadro</a>` : ''}`;
  }
  let panoramaAberto = true;
  raiz.addEventListener('toggle', e => {
    if (e.target.matches('.qm-panorama') && e.target.isConnected) panoramaAberto = e.target.open;
  }, true);
  function panorama(ts) {
    const porGrupo = new Map(dados().grupos.map(g => [g.id, []]));
    for (const t of ts) if (t.status !== 'cancelado') porGrupo.get(t.grupo)?.push(t);
    const hoje = ctx.hoje();
    const linhas = dados().grupos.map(g => {
      const tarefas = porGrupo.get(g.id);
      if (!tarefas.length) return '';
      const feitas = tarefas.filter(t => t.status === 'feito').length;
      const pct = Math.round(100 * feitas / tarefas.length);
      const atrasadas = tarefas.filter(t => !encerrada(t) && t.prazo && t.prazo < hoje).length;
      const datas = tarefas.flatMap(t => [t.inicio, t.fim || t.prazo]).filter(Boolean).sort();
      const periodo = datas.length ? window.orbitaDatas.periodo(datas[0], datas.at(-1)) : 'Sem data';
      const situacao = feitas === tarefas.length ? 'feito' : atrasadas ? 'atraso' : 'aberto';
      const texto = atrasadas ? `${atrasadas} em atraso` : situacao === 'feito' ? 'Concluído' : 'Em aberto';
      return `<div class="qm-pan-linha" style="--tom:${ctx.corDoGrupo(tarefas[0])}">
        <strong>${esc(g.nome)}</strong><span data-situacao="${situacao}">${texto}</span>
        <span class="qm-pan-avanco"><progress value="${feitas}" max="${tarefas.length}"></progress>${pct}% <small>${feitas}/${tarefas.length}</small></span>
        <span>${esc(periodo)}</span></div>`;
    }).join('');
    if (!linhas) return '';
    return `<details class="qm-panorama" ${panoramaAberto ? 'open' : ''}><summary>Panorama por grupo</summary>
      <div class="qm-pan-linha qm-pan-titulo"><span>Grupo</span><span>Situação</span><span>Tarefas concluídas</span><span>Período</span></div>
      ${linhas}<footer><small>Canceladas ficam fora da contagem. O atraso considera o prazo original.</small>
      <button type="button" class="qd-link" data-mod="ir-gantt">Ver no Gantt →</button></footer></details>`;
  }

  function widget(w, ts, config, fontes) {
    if (w.status) ts = ts.filter((t) => ctx.etiquetaStatus(t) === w.status);
    // com outros quadros no painel, todas as ferramentas somam os escolhidos
    const itens = pq.tarefasDe(fontes, w), todas = itens.map((x) => x.t), fora = itens.filter((x) => x.f.url);
    const contagem = ['total', 'andamento', 'feito', 'parado', 'numero'].includes(w.tipo);
    let conteudo;
    if (w.tipo === 'numero') {
      const n = pq.numero(fontes, w);
      const nota = n && fontes.length > 1 ? ` · ${n.usados} de ${fontes.length} quadros${n.outraUnidade ? ' (há outra unidade)' : ''}${n.falhou ? ' · há fórmula que só calcula no próprio quadro' : ''}` : '';
      conteudo = n
        ? `<div class="qm-contagem">${esc(pq.formatar(n.modelo, Number.isInteger(n.modelo.casas) ? n.total : Math.round(n.total * 100) / 100))}</div><small>${esc(n.modelo.nome + nota)}</small>`
        : '<p class="qm-vazio">Adicione uma coluna de números para calcular a soma.</p>';
    } else if (contagem)
      conteudo = `<div class="qm-contagem" style="--tom:${ST[w.tipo]?.cor || '#0073ea'}">${w.tipo === 'total' ? todas.length : todas.filter((t) => t.status === w.tipo).length}</div>`;
    else if (w.tipo === 'status') conteudo = pizza(ts, fontes.length > 1 ? pq.porStatus(itens) : null);
    else if (w.tipo === 'atrasadas') conteudo = pq.atrasadas(itens);
    else if (w.tipo === 'quadros') conteudo = pq.tabela(fontes, w);
    else if (w.tipo === 'bateria') {
      const escopo = todas.filter((t) => t.status !== 'cancelado').length;
      const pct = escopo
        ? Math.round((100 * todas.filter((t) => t.status === 'feito').length) / escopo)
        : 0;
      conteudo = `<div class="qm-progresso"><strong>${pct}% concluído</strong><progress max="100" value="${pct}"></progress></div>`;
    } else if (w.tipo === 'gantt') conteudo = gantt(ts, w.id, fora);
    else if (w.tipo === 'galeria') conteudo = galeria(ts, fora);
    else conteudo = barras(todas, w.tipo);
    return `<section class="qm-widget ${contagem ? 'qm-curto' : ''}" ${config ? `data-arrastar="widget" data-chave="${esc(w.id)}"` : ''}><header ${config ? 'draggable="true"' : ''}><h4>${esc(w.nome)}</h4>${config ? `<button data-mod="widget" data-id="${esc(w.id)}" aria-label="Opções de ${esc(w.nome)}">···</button>` : ''}</header><div class="qm-conteudo-widget">${conteudo}</div></section>`;
  }
  const novo = (tipo) => ({ id: uid('w'), tipo, nome: nomes[tipo] });
  const padrao = () => ['total', 'andamento', 'parado', 'feito', 'status', 'pessoas'].map(novo);
  function html() {
    const a = aba(),
      ts = lista();
    switch (a.tipo) {
      case 'painel': {
        pq.conferir();
        const fontes = pq.fontes(ts);
        return `<div class="qm-painel"><button class="qd-btn qd-btn--primario" data-mod="ferramentas">＋ Adicionar ferramenta</button>${pq.origem()}${panorama(ts)}<div class="qm-widgets">${a.widgets.map((w) => widget(w, ts, true, fontes)).join('')}</div></div>`;
      }
      case 'grafico':
        return `<div class="qm-widgets">${['status', 'pessoas', 'tempo'].map((tipo) => widget({ tipo, nome: nomes[tipo] }, ts, false, pq.fontes(ts))).join('')}</div>`;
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
        if (formularios) return formularios.html(a);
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
    const ajuste = e.target.closest('[data-cal-ajuste]');
    if (ajuste) {
      aba()[ajuste.dataset.calAjuste] = ajuste.value;
      concluir(ajuste.dataset.k);
    }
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
      case 'pendencias':
        ctx.pendencias.abrir(ctx.tarefa(b.dataset.id));
        break;
      case 'vinculos':
        ctx.editarVinculos(b, ctx.tarefa(b.dataset.id));
        break;
      case 'ir-gantt':
        ctx.abrirTipo('gantt');
        break;
      case 'gantt-base':
      case 'gantt-criticas': {
        const cfg = ganttUi.get(b.dataset.id), opcao = b.dataset.mod.slice(6);
        cfg[opcao] = !cfg[opcao];
        ctx.render({ foco: b.dataset.k });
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
      case 'enviados':
        arquivos.abrir(ctx.tarefa(b.dataset.tarefa));
        break;
      case 'painel-quadros':
        pq.escolher(b);
        break;
      case 'ferramentas':
        menu(
          b,
          'Adicionar ferramenta',
          Object.entries(nomes).filter(([id]) => id !== 'quadros' || pq.disponivel).map(([id, n]) => {
            const cards = {
              status: ['grafico', 'Distribuição das tarefas por situação'],
              tempo: ['calendario', 'Volume de tarefas ao longo do tempo'],
              numero: ['soma', 'Totais das colunas numéricas'],
              bateria: ['bateria', 'Progresso das tarefas concluídas'],
              gantt: ['gantt', 'Cronograma e duração das tarefas'],
              galeria: ['galeria', 'Anexos do quadro'],
              atrasadas: ['farol', 'Prazos vencidos, dos mais antigos aos recentes'],
              quadros: ['tabela', 'Avanço e atraso de cada quadro do painel'],
            };
            const [icone, descricao] = cards[id] || ['painel', ''];
            return `<button type="button" class="qd-menu-item qm-widget-op" role="menuitem" data-op="${id}"><i>${ico(icone)}</i><span><strong>${esc(n)}</strong>${descricao ? `<small>${descricao}</small>` : ''}</span></button>`;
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
                  .colunas.filter((c) => c.tipo === 'numero' || c.tipo === 'formula')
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
  return { html, acao, padrao, dataInicial, desenhada: linhaDoTempo.desenhado, graficos: { pizza, barras } };
};
