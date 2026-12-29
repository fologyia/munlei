/* Atividade da equipe, Histórico de alterações e o registro do quadro: quem mudou o quê, em linhas agrupadas por dia, com o
   antes e o depois à vista. Cada linha é uma gravação; a que mexeu em vários itens vem resumida e se abre no lugar. Os filtros
   valem na hora e o que a equipe vai mudando entra no alto da lista. Quem decide o que cada um pode ver e prepara os valores
   (etiqueta, pessoa, data ou texto) é o servidor, em orbita/historico.py. */
window.criarAtividade = function (raiz, dados) {
  'use strict';
  const { esc, plural, pedir, avisar, popover, escolher, icone, avatar, dataHora } = window.orbita;
  const { DESENHOS, cor, criarTela, ligarBusca, manterAtual } = window.orbitaTela;
  const D = window.orbitaDatas;
  /* data-quadro: o registro de um quadro só, numa janela; data-completo: o Histórico, de quem administra. */
  const { atividade: API, quadro: QUADRO = '' } = raiz.dataset, COMPLETO = 'completo' in raiz.dataset;
  const palco = raiz.querySelector('[data-palco]'), campoBusca = raiz.querySelector('input[type=search]'), tela = criarTela(palco);
  const MUDANCAS = 3, NOMES = 3, CORES_DIA = ['#579bfc', '#a25ddc', '#00a982'];
  const FILTROS = {
    quadro: { nome: 'Quadro', lista: 'quadros' }, pessoa: { nome: COMPLETO ? 'Autor' : 'Pessoa', lista: 'pessoas', parametro: COMPLETO ? 'autor' : 'pessoa' },
    acao: { nome: 'O que mudou', lista: 'acoes' }, objeto: { nome: 'Registro', lista: 'objetos' },
  };
  const PERIODOS = {
    hoje: ['Hoje', (h) => [h, h]], ontem: ['Ontem', (h) => [D.somar(h, -1), D.somar(h, -1)]],
    semana: ['Últimos 7 dias', (h) => [D.somar(h, -6), h]], mes: ['Últimos 30 dias', (h) => [D.somar(h, -29), h]],
  };
  const DESENHO = {
    status: '<circle cx="12" cy="12" r="8"/><path d="m8.6 12.2 2.4 2.4 4.4-5"/>',
    data: '<rect x="4" y="5.5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3.5v4m8-4v4"/>',
    prazo: '<path d="M6 21V4m0 1h12l-3 4 3 4H6"/>',
    avanco: '<path d="M4 4v16h16M7 15l4-5 4 3 5-7"/>',
    horas: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
    texto: '<path d="M6 8V5.5h12V8M12 5.5V19m-2.5 0h5"/>',
    grupo: '<path d="M4 6.5h16M4 12h16M4 17.5h10"/>',
    vinculo: '<path d="M10.5 13.5a3.8 3.8 0 0 0 5.6.3l2.8-2.8a3.9 3.9 0 0 0-5.5-5.5l-1 1m1.1 4a3.8 3.8 0 0 0-5.6-.3l-2.8 2.8a3.9 3.9 0 0 0 5.5 5.5l1-1"/>',
    conversa: '<path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7l-4 4v-4H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z"/>',
    ordem: '<path d="M8 19V5m0 0L4.5 8.5M8 5l3.5 3.5M16 5v14m0 0-3.5-3.5M16 19l3.5-3.5"/>',
    raio: '<path d="m13 3-8 11h6l-1 7 9-11h-6l1-7Z"/>',
    etiqueta: '<path d="M4 5v6.6l8.4 8.4 7.6-7.6L11.6 4H5a1 1 0 0 0-1 1Z"/><circle cx="8.3" cy="8.3" r="1.2"/>',
    arquivo: '<path d="M8 4h7l4 4v11a1 1 0 0 1-1 1H8a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm7 0v4h4"/>',
    pessoa: DESENHOS.pessoa, quadro: DESENHOS.quadro,
  };
  /** O desenho de cada campo; o que não está aqui é texto. */
  const DE_CAMPO = Object.fromEntries(Object.entries({
    status: 'status estado situacao', pessoa: 'pessoa pessoas pessoa_ausencia pessoa_apontamento responsavel_projeto',
    data: 'datas inicio fim conclusao inicio_planejado data_apontamento expira_em', prazo: 'prazo marco', avanco: 'avanco avanco_ligado',
    horas: 'hh dias horas horas_semanais antecedencia_prazo esforco', grupo: 'grupo pai', vinculo: 'predecessoras tipos_vinculo vinculos',
    conversa: 'atualizacoes conversa', ordem: 'ordem_tarefas ordem_grupos', etiqueta: 'cargo cor papel disciplina disciplina_projeto prioridade peso',
    arquivo: 'referencias arquivo_tipo arquivo_tamanho', quadro: 'colunas abas coluna quadros_projeto estrutura',
  }).flatMap(([desenho, campos]) => campos.split(' ').map((campo) => [campo, desenho])));
  const COR_ACAO = { criacao: '#00a863', importacao: '#0086c0', exclusao: '#df2f4a', restaurada: '#a25ddc', alteracao: '#fdab3d', aceitacao: '#00a863', revogacao: '#df2f4a' };

  // ------------------------------------------------------------ estado
  const E = { hoje: '', eu: '', lotes: [], mais: false, total: 0, ultimo: 0, pessoas: [], quadros: [], objetos: [], acoes: [], erro: '', pronto: false };
  const F = { busca: '', inicio: '', fim: '', quadro: new Set(), pessoa: new Set(), acao: new Set(), objeto: new Set() };
  const abertos = new Set(), inteiras = new Set(), recolhidos = new Set(), novos = new Set();
  let leitura = 0, lendo = null, buscandoMais = false, falhou = false, espera = 0;
  const loteDe = (id) => E.lotes.find((l) => String(l.id) === id);
  const filtrando = () => Boolean(F.busca || F.inicio || F.fim || Object.keys(FILTROS).some((nome) => F[nome].size));

  // ------------------------------------------------------------ servidor
  function parametros(nomes = [...Object.keys(FILTROS), 'inicio', 'fim', 'busca']) {
    const p = new URLSearchParams();
    for (const nome of nomes) {
      const valor = F[nome] instanceof Set ? [...F[nome]].join(',') : F[nome];
      if (valor) p.set(FILTROS[nome]?.parametro || nome, valor);
    }
    return p;
  }
  function ler(extra = {}, sinal) {
    const p = parametros();
    for (const [nome, valor] of Object.entries({ ...(COMPLETO && { tudo: 1 }), ...(QUADRO && { quadro: QUADRO }), ...extra })) p.set(nome, valor);
    return pedir(`${API}?${p}`, undefined, { sinal });
  }
  /** Do começo, com os filtros de agora. O que está na tela fica até a resposta chegar. */
  async function lerTudo() {
    lendo?.abort();
    leitura += 1;
    const minha = leitura;
    lendo = new AbortController();
    palco.setAttribute('aria-busy', 'true');
    try {
      Object.assign(E, await ler(E.pronto ? {} : { opcoes: 1 }, lendo.signal), { erro: '', pronto: true });
    } catch (erro) {
      if (minha !== leitura) return; // já foi pedida outra leitura
      E.erro = erro.message;
    }
    if (minha !== leitura) return;
    lendo = null;
    falhou = false;
    for (const marcas of [abertos, inteiras, recolhidos, novos]) marcas.clear();
    palco.removeAttribute('aria-busy');
    pintarBarra();
    desenhar();
  }
  async function carregarMais() {
    if (buscandoMais || lendo || !E.mais) return;
    const minha = leitura, botao = tela.porChave('mais');
    buscandoMais = true;
    falhou = false;
    if (botao) botao.textContent = 'Carregando…';
    try {
      const r = await ler({ ate: E.lotes.at(-1).id });
      if (minha === leitura) { E.lotes.push(...r.lotes); E.mais = r.mais; }
    } catch (erro) {
      falhou = true; // a próxima tentativa é no clique
      avisar(erro.message, { erro: true });
    }
    buscandoMais = false;
    if (minha === leitura) desenhar();
  }
  /** O que a equipe mudou desde a última leitura entra no alto, sem tirar do lugar o que a pessoa está lendo. */
  async function novidades() {
    const minha = leitura, r = await ler({ depois: E.ultimo });
    if (minha !== leitura) return;
    if (r.mais) { await lerTudo(); return; }
    if (!r.lotes.length && r.hoje === E.hoje) return;
    E.hoje = r.hoje;
    E.lotes.unshift(...r.lotes);
    for (const l of r.lotes) { novos.add(l.id); E.total += l.n; E.ultimo = Math.max(E.ultimo, l.id); }
    pintarBarra();
    desenhar();
    novos.clear();
  }
  async function abrirResto(b) {
    const l = loteDe(b.dataset.valor), minha = leitura;
    b.disabled = true;
    try {
      const { eventos } = await ler({ lote: l.id, apos: l.eventos.at(-1).id });
      if (minha !== leitura) return;
      l.eventos.push(...eventos);
      desenhar({ foco: `item:${eventos[0]?.id}` });
    } catch (erro) { b.disabled = false; avisar(erro.message, { erro: true }); }
  }

  // ------------------------------------------------------------ filtros da barra, guardados no endereço
  const botaoFiltro = (nome) => raiz.querySelector(`.orb-barra [data-filtro="${nome}"]`);
  const opcoes = (nome) => E[FILTROS[nome].lista].map((o) => ({
    ...o, nome: o.id === E.eu ? `${o.nome} (você)` : o.nome,
    sinal: nome === 'pessoa' ? avatar(o, 22) : nome !== 'acao' ? '' : COR_ACAO[o.id] ? cor(COR_ACAO[o.id]) : icone(DESENHO[DE_CAMPO[o.id]] || DESENHO.texto),
  }));
  function nomePeriodo() {
    const { inicio, fim } = F, pronto = Object.values(PERIODOS).find(([, datas]) => { const [de, ate] = datas(E.hoje); return de === inicio && ate === fim; });
    return pronto?.[0] || (inicio && fim ? D.periodo(inicio, fim) : inicio ? `desde ${D.periodo(inicio, inicio)}` : fim ? `até ${D.periodo(fim, fim)}` : '');
  }
  function pintarBarra() {
    const pintar = (nome, texto, ativo) => {
      const b = botaoFiltro(nome);
      b?.classList.toggle('is-ativo', ativo);
      if (b) b.querySelector('span').textContent = texto;
    };
    for (const [nome, { nome: rotulo }] of Object.entries(FILTROS)) {
      const marcadas = opcoes(nome).filter((o) => F[nome].has(o.id));
      pintar(nome, !marcadas.length ? rotulo : marcadas.length === 1 ? `${rotulo}: ${marcadas[0].nome}` : `${rotulo} (${marcadas.length})`, marcadas.length > 0);
    }
    const periodo = nomePeriodo();
    pintar('periodo', periodo ? `Período: ${periodo}` : 'Período', Boolean(periodo));
    botaoFiltro('eu').setAttribute('aria-pressed', String(F.pessoa.size === 1 && F.pessoa.has(E.eu)));
    botaoFiltro('limpar').hidden = !filtrando();
    raiz.querySelector('.at-total').textContent = E.total && !lendo && !E.erro ? `${E.total.toLocaleString('pt-BR')} ${E.total === 1 ? 'alteração' : 'alterações'}` : '';
  }
  function gravarEndereco() {
    if (QUADRO) return;
    const p = String(parametros()), comuns = parametros(['quadro', 'inicio', 'fim', 'busca']);
    history.replaceState(null, '', p ? `?${p}` : location.pathname);
    for (const a of document.querySelectorAll('.orb-abas a[data-base]')) { // a outra aba abre com os filtros que valem nas duas
      const q = new URLSearchParams(comuns);
      if (F.pessoa.size) q.set(COMPLETO ? 'pessoa' : 'autor', [...F.pessoa].join(','));
      a.href = String(q) ? `${a.dataset.base}?${q}` : a.dataset.base;
    }
  }
  function refiltrar(demora = 0) {
    gravarEndereco();
    pintarBarra();
    clearTimeout(espera);
    espera = setTimeout(lerTudo, demora);
  }
  function limparFiltros() {
    Object.assign(F, { busca: '', inicio: '', fim: '' });
    for (const nome of Object.keys(FILTROS)) F[nome] = new Set();
    campoBusca.value = '';
    refiltrar();
    botaoFiltro('pessoa').focus(); // o botão clicado some junto com os filtros
  }
  function abrirPeriodo(b) {
    const pop = popover(b, { classe: 'td-form at-periodo', rotulo: 'Período', html: `<strong>Período</strong>
      <div class="td-chips" role="group" aria-label="Períodos prontos">${Object.entries(PERIODOS).map(([id, [nome]]) => `<button type="button" data-pronto="${id}">${nome}</button>`).join('')}</div>
      <div class="at-datas"><label><span>De</span><input type="date" data-data="inicio" max="${E.hoje}"></label><label><span>Até</span><input type="date" data-data="fim" max="${E.hoje}"></label></div>` });
    if (!pop) return;
    const ativo = (id) => PERIODOS[id][1](E.hoje).join() === [F.inicio, F.fim].join();
    const pintar = () => {
      for (const c of pop.el.querySelectorAll('[data-data]')) c.value = F[c.dataset.data];
      for (const c of pop.el.querySelectorAll('[data-pronto]')) c.setAttribute('aria-pressed', String(ativo(c.dataset.pronto)));
    };
    pintar();
    pop.el.addEventListener('click', (e) => {
      const id = e.target.closest('[data-pronto]')?.dataset.pronto;
      if (!id) return;
      [F.inicio, F.fim] = ativo(id) ? ['', ''] : PERIODOS[id][1](E.hoje);
      pintar();
      refiltrar();
    });
    pop.el.addEventListener('change', (e) => {
      const { data } = e.target.dataset;
      F[data] = e.target.value;
      if (F.inicio && F.fim && F.fim < F.inicio) F[data === 'inicio' ? 'fim' : 'inicio'] = e.target.value; // a outra ponta acompanha
      pintar();
      refiltrar(300);
    });
  }
  raiz.querySelector('.orb-barra').addEventListener('click', (e) => {
    const b = e.target.closest('[data-filtro]'), nome = b?.dataset.filtro;
    if (!b || !E.pronto) return;
    if (nome === 'limpar') limparFiltros();
    else if (nome === 'eu') { F.pessoa = new Set(b.getAttribute('aria-pressed') === 'true' ? [] : [E.eu]); refiltrar(); }
    else if (nome === 'periodo') abrirPeriodo(b);
    else escolher(b, { rotulo: FILTROS[nome].nome, itens: opcoes(nome), marcadas: F[nome], aoMudar: (marcas) => { F[nome] = marcas; refiltrar(250); } });
  });
  ligarBusca(campoBusca, (texto) => {
    const termo = texto.trim().replace(/\s+/g, ' ');
    if (termo === F.busca) return;
    F.busca = termo;
    refiltrar(160);
  });

  // ------------------------------------------------------------ desenho
  const SETA = '<i class="at-para" aria-hidden="true">→</i><span class="sr-only">para</span>';
  const texto = (t) => `<span class="at-texto" title="${esc(t)}">${esc(t)}</span>`;
  function valor(v) {
    if (v === null) return '<span class="at-vazio">vazio</span>';
    if (typeof v === 'string') return texto(v);
    if (v.cor) return `<span class="at-etiqueta" style="--cor:${esc(v.cor)}">${esc(v.nome)}</span>`;
    if (v.avatar) return `<span class="at-pessoa">${avatar(v, 20)}${texto(v.nome)}</span>`;
    return texto(D.periodo(v.de, v.ate || v.de));
  }
  const campo = (m) => `<small>${icone(DESENHO[DE_CAMPO[m.campo]] || DESENHO.texto)}${esc(m.nome)}</small>`;
  function mudanca(m) {
    const itens = (lista, sinal, nome) => (lista || []).map((x) => `<span class="at-item-${nome}"><i aria-hidden="true">${sinal}</i><span class="sr-only">${nome === 'mais' ? 'entrou' : 'saiu'}</span>${texto(x)}</span>`).join('');
    const corpo = 'valor' in m ? valor(m.valor)
      : 'depois' in m ? `${'antes' in m ? valor(m.antes) : ''}${SETA}${valor(m.depois)}`
        : `${itens(m.mais, '+', 'mais')}${itens(m.menos, '−', 'menos')}${m.texto ? texto(m.texto) : ''}`;
    return `<span class="at-mudanca">${campo(m)}${corpo}</span>`;
  }
  function mudancas(chave, lista) {
    const curta = lista.length > MUDANCAS + 1 && !inteiras.has(chave), resto = lista.length - MUDANCAS;
    return (curta ? lista.slice(0, MUDANCAS) : lista).map(mudanca).join('')
      + (curta ? `<button type="button" class="orb-link" data-at="inteira" data-valor="${chave}" data-k="inteira:${chave}">+${resto} campos</button>` : '');
  }
  /** `sub`: dentro de uma linha resumida, que já diz o quadro. */
  function item(e, sub) {
    const nome = e.url ? `<a href="${esc(e.url)}" data-k="item:${e.id}"${e.tarefa ? ` data-tarefa="${esc(e.tarefa)}"` : ''}>${esc(e.nome)}</a>` : `<span>${esc(e.nome)}</span>`;
    const quadro = QUADRO || sub || !e.quadro_nome ? '' : e.url_quadro ? `<a href="${esc(e.url_quadro)}" data-k="quadro:${e.id}">${esc(e.quadro_nome)}</a>` : esc(e.quadro_nome);
    const onde = [e.tipo !== 'Tarefa' && esc(e.tipo), quadro, e.responsavel && `Responsável: ${esc(e.responsavel)}`, e.automacoes?.length && `${icone(DESENHO.raio)}${e.automacoes.length === 1 ? 'Automação' : 'Automações'}: ${esc(e.automacoes.join(', '))}`, e.ia && 'Pela IA'].filter(Boolean).join(' · ');
    return `<span class="at-item"><span>${e.etiqueta ? `<b class="orb-tag orb-tag--${e.acao}">${esc(e.etiqueta)}</b>` : ''}${nome}</span>${onde ? `<small>${onde}</small>` : ''}</span>`;
  }
  function linha(l, { chave, classe = '', o_que, mudou, sub = false }) {
    const quem = `<time class="td-cel at-hora" datetime="${l.em}" title="${esc(dataHora(l.em))}">${l.hora}</time>
      <span class="td-cel at-quem">${avatar(l.autor, 24)}<span><span>${esc(l.autor.nome)}</span>${l.autor.email ? `<small title="${esc(l.autor.email)}">${esc(l.autor.email)}</small>` : ''}</span></span>`;
    return `<li class="td-linha at-linha ${classe}${novos.has(l.id) ? ' is-nova' : ''}" data-k="${chave}">${sub ? '<span class="td-cel at-recuo"></span>' : quem}
      <span class="td-cel at-o-que">${o_que}</span><span class="td-cel at-mudou">${mudou}</span></li>`;
  }
  const evento = (l, e, sub) => linha(l, { chave: `e:${e.id}`, classe: sub ? 'at-sub' : '', o_que: item(e, sub), mudou: mudancas(`e${e.id}`, e.mudancas), sub });
  /** Uma linha resumida: o que mudou igual em todos os itens ou, se cada um ficou com um valor, que campos e que itens foram. */
  function resumo(l) {
    if (l.comum.length) return mudancas(`l${l.id}`, l.comum);
    const campos = new Map(l.eventos.every((e) => e.acao === 'alteracao') ? l.eventos.flatMap((e) => e.mudancas.map((m) => [m.nome, m])) : []);
    const nomes = l.eventos.slice(0, NOMES).map((e) => e.nome), outros = l.n - nomes.length;
    return `${campos.size && campos.size <= MUDANCAS ? [...campos.values()].map((m) => `<span class="at-mudanca">${campo(m)}</span>`).join('') : ''}<span class="at-nomes">${esc(nomes.join(', '))}${outros > 0 ? ` e mais ${outros}` : ''}</span>`;
  }
  function lote(l) {
    if (!l.resumo) return l.eventos.map((e) => evento(l, e, false)).join('');
    const aberto = abertos.has(l.id), resto = l.n - l.eventos.length;
    const o_que = `<button type="button" class="at-abrir" aria-expanded="${aberto}" data-at="lote" data-valor="${l.id}" data-k="lote:${l.id}">${icone(DESENHOS.seta)}
      <span class="at-item"><span>${esc(l.resumo)}</span>${l.quadro_nome && !QUADRO ? `<small>${esc(l.quadro_nome)}</small>` : ''}</span></button>`;
    return linha(l, { chave: `l:${l.id}`, classe: 'at-lote', o_que, mudou: resumo(l) }) + (aberto ? l.eventos.map((e) => evento(l, e, true)).join('')
      + (resto > 0 ? `<li><button type="button" class="td-todos" data-at="resto" data-valor="${l.id}" data-k="resto:${l.id}">Mostrar mais ${Math.min(resto, 100)} de ${plural(resto, 'item', 'itens')}</button></li>` : '') : '');
  }
  /** "Hoje" + a data; depois de uma semana, a data vem primeiro. */
  function nomeDoDia(dia) {
    const ha = D.entre(dia, E.hoje), [semana, data] = D.longo(dia).split(', '), maiuscula = (s) => s[0].toUpperCase() + s.slice(1);
    if (ha < 2) return [ha < 1 ? 'Hoje' : 'Ontem', `${semana}, ${data}`];
    return ha < 7 ? [maiuscula(semana), data] : [dia.slice(0, 4) === E.hoje.slice(0, 4) ? data : `${data} de ${dia.slice(0, 4)}`, semana];
  }
  function grupo(dia, lotes) {
    const fechado = recolhidos.has(dia), [nome, nota] = nomeDoDia(dia);
    return `<section class="td-grupo${fechado ? ' is-fechado' : ''}" style="--g:${CORES_DIA[((D.entre('2026-01-01', dia) % 3) + 3) % 3]}" aria-label="${esc(nome)}">
      <header><h2><button type="button" aria-expanded="${!fechado}" data-at="dia" data-valor="${dia}" data-k="dia:${dia}">${icone(DESENHOS.seta)}${esc(nome)}</button></h2><span class="td-conta">${esc(nota)}</span></header>
      ${fechado ? '' : `<div class="td-tabela"><div class="td-cab" aria-hidden="true"><span>Hora</span><span>Quem</span><span>O quê</span><span>Mudança</span></div><ul>${lotes.map(lote).join('')}</ul></div>`}
    </section>`;
  }
  function recado() {
    if (E.erro) return `<div class="td-recado" role="alert"><strong>A atividade não carregou</strong><p>${esc(E.erro)}</p><button type="button" class="orb-botao orb-botao--secundario" data-at="de-novo" data-k="de-novo">Tentar de novo</button></div>`;
    if (!E.pronto) return '<p class="td-recado" role="status">Carregando…</p>';
    if (filtrando()) return '<div class="td-recado"><strong>Nenhuma alteração com esses filtros</strong><p>Tente outro período ou tire um dos filtros.</p><button type="button" class="orb-botao orb-botao--secundario" data-at="limpar" data-k="limpar">Limpar filtros</button></div>';
    return '<div class="td-recado"><strong>Nada mudou por aqui ainda</strong><p>O que a equipe criar, mudar ou excluir aparece nesta lista, com o antes e o depois.</p></div>';
  }
  const vigia = new IntersectionObserver((vistos) => { if (vistos.some((x) => x.isIntersecting)) void carregarMais(); }, { rootMargin: '600px' });
  function desenhar(op) {
    const rolagem = raiz.closest('dialog') || document.scrollingElement;
    const lida = novos.size && rolagem.scrollTop > 120 ? [...palco.querySelectorAll('.at-linha')].find((x) => x.getBoundingClientRect().top > 120) : null, altura = lida?.getBoundingClientRect().top;
    const dias = new Map();
    for (const l of E.lotes) dias.set(l.dia, [...(dias.get(l.dia) || []), l]);
    tela.pintar(E.erro || !E.lotes.length ? recado()
      : [...dias].map(([dia, lotes]) => grupo(dia, lotes)).join('') + (E.mais ? '<button type="button" class="at-mais" data-at="mais" data-k="mais">Carregar mais</button>' : ''), op);
    if (lida) rolagem.scrollBy({ top: (tela.porChave(lida.dataset.k)?.getBoundingClientRect().top ?? altura) - altura, behavior: 'instant' });
    vigia.disconnect();
    if (E.mais && !falhou && !E.erro) vigia.observe(tela.porChave('mais'));
  }

  // ------------------------------------------------------------ cliques
  function alternar(marcas, valorDela) {
    if (!marcas.delete(valorDela)) marcas.add(valorDela);
    desenhar();
  }
  const ACOES = {
    dia: (b) => alternar(recolhidos, b.dataset.valor), lote: (b) => alternar(abertos, Number(b.dataset.valor)),
    inteira({ dataset: { valor: chave } }) { // o botão some: o foco vai para o item da linha
      inteiras.add(chave);
      desenhar({ foco: `${chave[0] === 'l' ? 'lote' : 'item'}:${chave.slice(1)}` });
    },
    async 'de-novo'() {
      await lerTudo();
      palco.querySelector('button')?.focus({ preventScroll: true });
    },
    resto: (b) => { void abrirResto(b); }, mais: () => { void carregarMais(); }, limpar: limparFiltros,
  };
  palco.addEventListener('click', (e) => {
    const b = e.target.closest('[data-at]'), a = e.target.closest('a[data-tarefa]');
    if (b) { ACOES[b.dataset.at](b); return; }
    if (!a || !QUADRO || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault(); // já estamos no quadro: a tarefa abre por cima do registro
    const pedido = new CustomEvent('orbita:abrir-tarefa', { cancelable: true, detail: { quadro: QUADRO, tarefa: a.dataset.tarefa, conversa: false } });
    if (document.dispatchEvent(pedido)) avisar('Essa tarefa não está mais neste quadro.');
  });

  if (dados) {
    const { filtros, ...resto } = dados;
    Object.assign(E, resto, { pronto: true });
    for (const [nome, v] of Object.entries(filtros)) F[nome] = Array.isArray(v) ? new Set(v) : v || '';
    campoBusca.value = F.busca;
    gravarEndereco();
    pintarBarra();
    desenhar();
  } else { desenhar(); void lerTudo(); }
  manterAtual(novidades, { dentro: raiz, ocupada: () => Boolean(lendo || buscandoMais || !E.pronto || E.erro) || !raiz.getClientRects().length, intervalo: 30000 });
  return { atualizar: () => (E.erro ? lerTudo() : novidades().catch(() => {})) };
};
(() => {
  const pagina = document.querySelector('[data-atividade]:not([data-quadro])');
  if (pagina) window.criarAtividade(pagina, JSON.parse(document.getElementById('atividade-dados').textContent));
})();
