/* Barra superior: busca em todos os quadros da pessoa (Ctrl+K) e o sino de avisos. */
(() => {
  'use strict';
  const { esc, normal, pedir, avisar, popover, tempo, dataHora, plural, abrirTarefa } = window.orbita;

  // ------------------------------------------------------------ busca
  const caixa = document.querySelector('[data-busca-geral]');
  if (caixa) {
    const campo = caixa.querySelector('input'), painel = caixa.querySelector('.orb-busca__painel');
    const lista = painel.querySelector('[role=listbox]'), rodape = painel.querySelector('footer');
    const atual = caixa.dataset.quadro || '';
    let espera, controle, itens = [], ativo = -1, mostrado = null, ultimo = '';

    /** Negrito nas letras encontradas, mesmo quando a busca não tem os acentos do texto. */
    function marcar(texto, palavras) {
      const letras = [...texto], origem = [], achadas = new Set();
      let limpo = '';
      letras.forEach((letra, i) => { const n = normal(letra); limpo += n; for (let k = 0; k < n.length; k++) origem.push(i); });
      for (const palavra of palavras)
        for (let i = limpo.indexOf(palavra); i >= 0; i = limpo.indexOf(palavra, i + palavra.length))
          for (let k = i; k < i + palavra.length; k++) achadas.add(origem[k]);
      return letras.map((letra, i) => {
        const abre = achadas.has(i) && !achadas.has(i - 1), fecha = achadas.has(i) && !achadas.has(i + 1);
        return (abre ? '<b>' : '') + esc(letra) + (fecha ? '</b>' : '');
      }).join('');
    }
    const icone = (desenho) => `<span class="orb-busca__ico" aria-hidden="true">${desenho}</span>`;
    const QUADRO = '<svg class="orb-icone" viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M3 10h18m-11 0v9.5"/></svg>';
    const linha = (url, extra, conteudo) => `<a role="option" aria-selected="false" tabindex="-1" id="orb-achado-${itens.push(url) - 1}" href="${esc(url)}" ${extra}>${conteudo}</a>`;
    const grupo = (nome, linhas) => (linhas.length ? `<div role="group" aria-label="${esc(nome)}"><p aria-hidden="true">${esc(nome)}</p>${linhas.join('')}</div>` : '');

    /** As páginas da barra lateral também entram na busca. */
    function paginas(palavras) {
      const links = [...document.querySelectorAll('#orb-menu-lateral a.orb-nav-link:not(.orb-nav-link--quadro)')];
      return links.map((a) => ({ nome: a.textContent.trim(), url: a.href, desenho: a.querySelector('svg')?.outerHTML || '' }))
        .filter((p) => palavras.length ? palavras.every((x) => normal(p.nome).includes(x)) : ['Meu To Do', 'Minhas atividades', 'Calendário', 'Carteira'].includes(p.nome));
    }

    function pintar(dados, termo) {
      const palavras = normal(termo).split(/\s+/).filter(Boolean);
      itens = [];
      const quadro = (q) => linha(q.url, '', `${icone(QUADRO)}<span><span>${marcar(q.titulo, palavras)}</span>${q.equipe ? `<small>${esc(q.equipe)}</small>` : ''}</span>`);
      const tarefa = (t) => {
        const onde = [t.quadro === atual ? '' : t.titulo, t.equipe && t.quadro !== atual ? t.equipe : '', t.status_nome].filter(Boolean).map(esc).join(' · ');
        const trecho = t.trecho ? `<small class="orb-busca__trecho">${esc(t.trecho.coluna)}: ${marcar(t.trecho.valor, palavras)}</small>` : '';
        return linha(t.url, `data-quadro="${esc(t.quadro)}" data-tarefa="${esc(t.id)}"`,
          `<i class="orb-ponto" data-status="${esc(t.status)}" aria-hidden="true"></i><span><span>${marcar(t.nome, palavras)}</span><small>${onde}</small>${trecho}</span>`);
      };
      const pagina = (p) => linha(p.url, '', `${icone(p.desenho)}<span><span>${marcar(p.nome, palavras)}</span></span>`);
      const nestas = dados.tarefas.filter((t) => t.quadro === atual), outras = dados.tarefas.filter((t) => t.quadro !== atual);
      const html = palavras.length
        ? grupo('Quadros', dados.quadros.map(quadro)) + grupo('Neste quadro', nestas.map(tarefa)) +
          grupo(nestas.length ? 'Em outros quadros' : 'Tarefas', outras.map(tarefa)) + grupo('Ir para', paginas(palavras).map(pagina))
        : grupo('Quadros recentes', dados.quadros.map(quadro)) + grupo('Ir para', paginas(palavras).map(pagina));
      lista.innerHTML = html || `<p class="orb-busca__vazio">Nada encontrado para “${esc(termo)}”. Tente parte do nome, do código ou de outra coluna.</p>`;
      const sobra = dados.total - dados.tarefas.length;
      rodape.textContent = sobra > 0 ? `Mais ${plural(sobra, 'tarefa encontrada', 'tarefas encontradas')}: escreva mais para refinar.` : '';
      rodape.hidden = !rodape.textContent;
      escolher(palavras.length && itens.length ? 0 : -1);
      mostrado = termo;
    }
    function escolher(i) {
      lista.querySelector('[aria-selected=true]')?.setAttribute('aria-selected', 'false');
      ativo = i;
      const el = i >= 0 && document.getElementById(`orb-achado-${i}`);
      if (!el) return campo.removeAttribute('aria-activedescendant');
      el.setAttribute('aria-selected', 'true');
      campo.setAttribute('aria-activedescendant', el.id);
      el.scrollIntoView({ block: 'nearest' });
    }
    function mostrar(abrir) {
      painel.hidden = !abrir;
      campo.setAttribute('aria-expanded', String(abrir));
      if (!abrir) escolher(-1);
    }
    async function procurar() {
      const termo = campo.value.trim();
      controle?.abort();
      controle = new AbortController();
      const meu = controle, demora = setTimeout(() => caixa.classList.add('is-buscando'), 250);
      const url = new URL(caixa.dataset.buscaGeral, location.href);
      url.searchParams.set('q', termo);
      if (atual) url.searchParams.set('quadro', atual);
      try {
        const dados = await pedir(url, undefined, { sinal: meu.signal });
        if (meu !== controle) return;
        pintar(dados, termo);
      } catch (erro) {
        if (erro.name === 'AbortError' || meu !== controle) return;
        itens = [];
        rodape.hidden = true;
        lista.innerHTML = `<p class="orb-busca__vazio">${esc(erro.message)}</p>`;
        mostrado = null;
      } finally {
        clearTimeout(demora);
        if (meu === controle) caixa.classList.remove('is-buscando');
      }
    }
    function abrir(url, novaAba) {
      const el = document.getElementById(`orb-achado-${itens.indexOf(url)}`);
      mostrar(false);
      if (novaAba) return window.open(url, '_blank', 'noopener');
      campo.blur();
      if (el?.dataset.tarefa) abrirTarefa(url, el.dataset.quadro, el.dataset.tarefa);
      else location.assign(url);
    }
    campo.addEventListener('focus', () => {
      if (mostrado !== campo.value.trim()) void procurar();
      mostrar(true);
    });
    campo.addEventListener('input', () => {
      const termo = campo.value.trim();
      mostrar(true);
      clearTimeout(espera);
      if (termo !== ultimo) espera = setTimeout(procurar, termo ? 180 : 0);
      ultimo = termo;
    });
    campo.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (painel.hidden) mostrar(true);
        if (itens.length) escolher(((e.key === 'ArrowDown' ? ativo + 1 : ativo < 0 ? itens.length - 1 : ativo - 1) + itens.length) % itens.length);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (ativo >= 0 && mostrado === campo.value.trim()) abrir(itens[ativo], e.ctrlKey || e.metaKey);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (painel.hidden) campo.blur();
        else mostrar(false);
      }
    });
    lista.addEventListener('pointermove', (e) => {
      const el = e.target.closest('[role=option]');
      if (el) { const i = Number(el.id.slice(11)); if (i !== ativo) escolher(i); }
    });
    lista.addEventListener('click', (e) => {
      const el = e.target.closest('[role=option]');
      if (!el || e.ctrlKey || e.metaKey || e.shiftKey) return; // o navegador abre em outra aba
      e.preventDefault();
      abrir(itens[Number(el.id.slice(11))]);
    });
    document.addEventListener('pointerdown', (e) => { if (!caixa.contains(e.target)) mostrar(false); });
    caixa.addEventListener('focusout', (e) => { if (e.relatedTarget && !caixa.contains(e.relatedTarget)) mostrar(false); });
    document.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'k' || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      campo.focus();
      campo.select();
    });
  }

  // ------------------------------------------------------------ sino
  const sino = document.querySelector('[data-sino]');
  if (!sino) return;
  const contador = sino.querySelector('[data-contador-avisos]'), API = sino.dataset.sino;
  const FILTROS = [['', 'Todas'], ['pendentes', 'Não lidas'], ['mencao', 'Menções']];
  const VAZIO = { '': ['Tudo em dia', 'Tarefas novas, menções e prazos seus aparecem aqui.'], pendentes: ['Nenhum aviso por ler', 'Você já viu tudo o que chegou.'], mencao: ['Nenhuma menção', 'Quando alguém escrever @ e o seu nome numa tarefa, o aviso chega aqui.'] };
  const SINAIS = { automacao: '⚡', formulario: '✎', mencao: '@', atribuicao: '+', bloqueio: '!', prazo: '◷', atraso: '◷' };
  let janela = null, filtro = '', avisos = [], mais = false, pendentes = Number(contador.textContent) || 0;

  function contar(n) {
    pendentes = n;
    contador.textContent = n > 99 ? '99+' : n;
    contador.hidden = !n;
    sino.setAttribute('aria-label', n ? `Notificações, ${plural(n, 'não lida', 'não lidas')}` : 'Notificações');
    const marcar = janela?.el.querySelector('[data-todas]');
    if (marcar) marcar.disabled = !n;
  }
  function pintarAvisos(mensagem) {
    const corpo = janela.el.querySelector('[data-lista]');
    if (mensagem) {
      corpo.innerHTML = `<p class="orb-avisos__vazio">${esc(mensagem)}</p>`;
      return;
    }
    corpo.innerHTML = avisos.length
      ? `<ul>${avisos.map((a) => {
        const onde = [a.quadro_titulo, a.equipe].filter(Boolean).map(esc).join(' · ');
        const texto = esc(a.mensagem).replace(/«([\s\S]*)»/, '<b>$1</b>');
        const miolo = `<span class="orb-aviso__sinal" data-tipo="${esc(a.tipo)}" aria-hidden="true">${SINAIS[a.tipo] || ''}</span>
          <span class="orb-aviso__texto"><span class="sr-only">${esc(a.titulo)}${a.lida ? '' : ', não lida'}: </span><span>${texto}</span><small>${onde}${onde ? ' · ' : ''}<time datetime="${esc(a.criada_em)}" title="${esc(dataHora(a.criada_em))}">${esc(tempo(a.criada_em))}</time></small></span>`;
        return `<li class="orb-aviso${a.lida ? '' : ' is-nova'}">${a.url ? `<a href="${esc(a.url)}" data-abrir="${a.id}">${miolo}</a>` : `<div>${miolo}</div>`}
          <button type="button" data-lida="${a.id}" title="${a.lida ? 'Marcar como não lida' : 'Marcar como lida'}" aria-label="${a.lida ? 'Marcar como não lida' : 'Marcar como lida'}"><i></i></button></li>`;
      }).join('')}</ul>${mais ? '<button type="button" class="orb-link orb-avisos__mais" data-mais>Mostrar anteriores</button>' : ''}`
      : `<div class="orb-avisos__vazio"><strong>${VAZIO[filtro][0]}</strong><p>${VAZIO[filtro][1]}</p></div>`;
  }
  async function carregar(continuar = false) {
    const minha = janela, qual = filtro;
    const url = new URL(API, location.href);
    if (filtro) url.searchParams.set('filtro', filtro);
    if (continuar) url.searchParams.set('antes', avisos.at(-1).id);
    try {
      const dados = await pedir(url);
      if (minha !== janela || qual !== filtro) return;
      const primeiro = avisos.length;
      avisos = continuar ? [...avisos, ...dados.avisos] : dados.avisos;
      mais = dados.mais;
      contar(dados.pendentes);
      pintarAvisos();
      if (continuar) janela.el.querySelectorAll('.orb-aviso')[primeiro]?.querySelector('a, button').focus();
    } catch (erro) {
      if (minha !== janela) return;
      if (avisos.length) avisar(erro.message, { erro: true });
      else pintarAvisos(erro.message);
    }
  }
  async function marcar(corpo) {
    try {
      const dados = await pedir(API, corpo);
      contar(dados.pendentes);
      return dados.ids;
    } catch (erro) {
      avisar(erro.message, { erro: true });
      if (janela) void carregar();
      return null;
    }
  }
  function trocar(ids, lida) {
    for (const a of avisos) if (ids.includes(a.id)) a.lida = lida;
    if (janela) pintarAvisos();
  }
  function abrirSino() {
    janela = popover(sino, {
      classe: 'orb-avisos', rotulo: 'Notificações', alinhar: 'fim', aoFechar: () => { janela = null; },
      html: `<header><h2>Notificações</h2><button type="button" class="orb-link" data-todas${pendentes ? '' : ' disabled'}>Marcar todas como lidas</button></header>
        <div class="orb-avisos__abas" role="group" aria-label="Mostrar">${FILTROS.map(([v, n]) => `<button type="button" data-filtro="${v}" aria-pressed="${v === filtro}">${n}</button>`).join('')}</div>
        <div data-lista aria-live="polite"><p class="orb-avisos__vazio">Carregando…</p></div>
        ${sino.dataset.regras ? `<footer><a class="orb-link" href="${esc(sino.dataset.regras)}">Escolher o que a equipe avisa</a></footer>` : ''}`,
    });
    if (!janela) return;
    avisos = [];
    void carregar();
    janela.el.addEventListener('click', async (e) => {
      const b = e.target.closest('button, a');
      if (!b) return;
      if (b.hasAttribute('data-filtro')) {
        filtro = b.dataset.filtro;
        for (const x of janela.el.querySelectorAll('[data-filtro]')) x.setAttribute('aria-pressed', String(x === b));
        avisos = [];
        void carregar();
      } else if (b.hasAttribute('data-mais')) {
        b.disabled = true;
        void carregar(true);
      } else if (b.hasAttribute('data-todas')) {
        const ids = await marcar({ todas: true });
        if (!ids?.length) return;
        trocar(ids, true);
        avisar(`${plural(ids.length, 'aviso marcado como lido', 'avisos marcados como lidos')}.`, {
          desfazer: async () => { if (await marcar({ ids, lida: false })) trocar(ids, false); },
        });
      } else if (b.dataset.lida) {
        const aviso = avisos.find((a) => a.id === Number(b.dataset.lida)), lida = !aviso.lida;
        trocar([aviso.id], lida);
        janela.el.querySelector(`[data-lida="${aviso.id}"]`)?.focus();
        if (!(await marcar({ ids: [aviso.id], lida }))) trocar([aviso.id], !lida);
      } else if (b.dataset.abrir) {
        const aviso = avisos.find((a) => a.id === Number(b.dataset.abrir));
        if (!aviso.lida) {
          contar(Math.max(pendentes - 1, 0));
          void marcar({ ids: [aviso.id] });
          trocar([aviso.id], true);
        }
        if (e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.preventDefault();
        janela.fechar();
        if (aviso.tarefa) abrirTarefa(aviso.url, aviso.quadro, aviso.tarefa);
        else location.assign(aviso.url);
      }
    });
  }
  sino.addEventListener('click', abrirSino);

  async function conferir() {
    if (document.visibilityState !== 'visible') return;
    try {
      const antes = pendentes;
      const dados = await pedir(`${API}?contar=1`);
      contar(dados.pendentes);
      if (janela && dados.pendentes > antes) void carregar();
    } catch { /* volta a consultar na próxima vez */ }
  }
  setInterval(conferir, 30000);
  window.addEventListener('focus', conferir);
  contar(pendentes);

  const endereco = new URL(location.href);
  if (endereco.searchParams.has('avisos')) {
    endereco.searchParams.delete('avisos');
    history.replaceState(null, '', endereco);
    abrirSino();
  }
})();
