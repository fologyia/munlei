/* Calendário interativo e o gesto de arrastar datas, usados no quadro e no calendário da equipe.
   Quem chama entrega os eventos prontos e diz o que fazer quando algo muda; aqui ficam o desenho e os gestos. */

/** Contas com datas AAAA-MM-DD, sem fuso. `util` diz se um dia é de trabalho. */
window.orbitaDatas = (() => {
  'use strict';
  const DIA = 86400000;
  const em = (s) => new Date(s + 'T12:00:00');
  const iso = (d) =>
    `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const somar = (s, n) => { const d = em(s); d.setDate(d.getDate() + n); return iso(d); };
  const entre = (a, b) => Math.round((em(b) - em(a)) / DIA);
  const segunda = (s) => somar(s, -((em(s).getDay() + 6) % 7));
  const fimDeSemana = (s) => [0, 6].includes(em(s).getDay());
  function uteis(i, f, util) {
    let n = 0;
    for (let d = i, k = 0; d <= f && k < 4000; d = somar(d, 1), k += 1) if (util(d)) n += 1;
    return n;
  }
  /** O último dia de um período que começa em `i` e tem `n` dias de trabalho. */
  function terminar(i, n, util) {
    let d = i, falta = n - (util(i) ? 1 : 0);
    for (let k = 0; falta > 0 && k < 4000; k += 1) {
      d = somar(d, 1);
      if (util(d)) falta -= 1;
    }
    return d;
  }
  /** Leva o período para outro começo sem mudar quantos dias de trabalho ele tem. */
  function deslocar(i, f, novo, util) {
    const igual = somar(novo, entre(i, f)), n = uteis(i, f, util);
    return [novo, !n || uteis(novo, igual, util) === n ? igual : terminar(novo, n, util)];
  }
  const curto = (s, comAno) => em(s).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', ...(comAno && { year: 'numeric' }) }).replace(/\./g, '').replace(/ de /g, ' ');
  const longo = (s) => em(s).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  function periodo(i, f) {
    const ano = new Date().getFullYear(), fora = [i, f].some((s) => em(s).getFullYear() !== ano);
    return i === f ? curto(i, fora) : `${curto(i, fora && i.slice(0, 4) !== f.slice(0, 4))} – ${curto(f, fora)}`;
  }
  /** Texto que acompanha o ponteiro: as datas e quantos dias úteis elas têm. */
  function descrever(i, f, util) {
    const n = uteis(i, f, util);
    return i === f ? longo(i) : `${periodo(i, f)} · ${n} ${n === 1 ? 'dia útil' : 'dias úteis'}`;
  }
  return { em, iso, somar, entre, segunda, fimDeSemana, uteis, terminar, deslocar, curto, longo, periodo, descrever };
})();

/** Arrastar com mouse, caneta ou toque. No toque, segurar começa o arraste, para a página continuar rolando.
    `pegar(evento)` devolve o que foi agarrado (ou nada); `comecar`, `seguir` e `soltar` recebem esse objeto.
    Esc desiste. `soltar(a, valeu)` sempre fecha um arraste que começou. */
window.criarGesto = function (raiz, acoes) {
  'use strict';
  const { pegar, comecar, seguir, soltar } = acoes;
  let a = null, engolir = false;
  function encerrar(valeu) {
    const x = a;
    if (!x) return;
    a = null;
    clearTimeout(x.espera);
    if (!x.ativo) return;
    x.rotulo.remove();
    document.documentElement.classList.remove('is-arrastando-datas');
    // o clique que vem depois de soltar não pode abrir a tarefa
    engolir = true;
    setTimeout(() => { engolir = false; }, 0);
    soltar(x, valeu);
  }
  function ativar() {
    if (comecar(a) === false) {
      clearTimeout(a.espera);
      a = null;
      // quem tentou arrastar já leu o motivo: soltar não pode também abrir a tarefa
      engolir = true;
      for (const fim of ['pointerup', 'pointercancel']) window.addEventListener(fim, () => setTimeout(() => { engolir = false; }, 0), { once: true });
      return;
    }
    a.ativo = true;
    a.rotulo = document.createElement('div');
    a.rotulo.className = 'qc-rotulo';
    a.rotulo.setAttribute('aria-hidden', 'true');
    document.body.append(a.rotulo);
    a.rolaveis = rolaveis(a.alvo);
    document.documentElement.classList.add('is-arrastando-datas');
    requestAnimationFrame(rolar);
  }
  /** O texto acompanha o ponteiro sem sair da janela. */
  function dizer(titulo, texto) {
    const r = a.rotulo;
    r.replaceChildren(Object.assign(document.createElement('b'), { textContent: titulo }), Object.assign(document.createElement('span'), { textContent: texto }));
    posicionar();
  }
  function posicionar() {
    const { rotulo: r, x, y } = a;
    r.style.left = `${Math.max(8, Math.min(x + 14, window.innerWidth - r.offsetWidth - 8))}px`;
    r.style.top = `${y + 20 + r.offsetHeight > window.innerHeight ? y - r.offsetHeight - 12 : y + 20}px`;
  }
  function rolaveis(alvo) {
    const lista = [], pagina = document.scrollingElement;
    for (let el = alvo; el && el !== document.body; el = el.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(el), rola = /auto|scroll/;
      const x = rola.test(overflowX) && el.scrollWidth > el.clientWidth + 1, y = rola.test(overflowY) && el.scrollHeight > el.clientHeight + 1;
      if (x || y) lista.push({ el, x, y });
    }
    return [...lista, { el: pagina, y: pagina.scrollHeight > pagina.clientHeight + 1 }];
  }
  /** Perto da borda, as áreas roláveis andam sozinhas. */
  function rolar() {
    if (!a?.ativo) return;
    const passo = (v, menor, maior) => (v < menor + 36 ? -10 : v > maior - 36 ? 10 : 0);
    let andou = false;
    for (const { el, x, y } of a.rolaveis) {
      const r = el === document.scrollingElement ? { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight } : el.getBoundingClientRect();
      const antes = [el.scrollLeft, el.scrollTop];
      if (x) el.scrollLeft += passo(a.x, r.left + (a.margem || 0), Math.min(r.right, window.innerWidth));
      if (y) el.scrollTop += passo(a.y, Math.max(r.top, 0), Math.min(r.bottom, window.innerHeight));
      andou ||= antes[0] !== el.scrollLeft || antes[1] !== el.scrollTop;
    }
    if (andou) seguir(a, dizer);
    requestAnimationFrame(rolar);
  }
  raiz.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || a || !(e.target instanceof Element)) return;
    const pego = pegar(e);
    if (!pego) return;
    a = { ...pego, alvo: e.target, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, ponteiro: e.pointerId, toque: e.pointerType === 'touch', ativo: false };
    if (a.toque) {
      a.espera = setTimeout(() => {
        if (!a) return;
        ativar();
        if (a) { if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(12); seguir(a, dizer); }
      }, 380);
    }
  });
  document.addEventListener('pointermove', (e) => {
    if (!a || e.pointerId !== a.ponteiro) return;
    a.x = e.clientX;
    a.y = e.clientY;
    if (!a.ativo) {
      if (Math.hypot(a.x - a.x0, a.y - a.y0) < (a.toque ? 10 : 4)) return;
      if (a.toque) { clearTimeout(a.espera); a = null; return; } // era rolagem
      ativar();
      if (!a) return;
    }
    seguir(a, dizer);
    if (a) posicionar();
  });
  document.addEventListener('pointerup', (e) => { if (a && e.pointerId === a.ponteiro) encerrar(true); });
  document.addEventListener('pointercancel', (e) => { if (a && e.pointerId === a.ponteiro) encerrar(false); });
  window.addEventListener('blur', () => encerrar(false));
  raiz.addEventListener('touchmove', (e) => { if (a?.ativo) e.preventDefault(); }, { passive: false });
  raiz.addEventListener('contextmenu', (e) => { if (a?.toque) e.preventDefault(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !a?.ativo) return;
    e.preventDefault();
    e.stopPropagation();
    encerrar(false);
  }, true);
  raiz.addEventListener('click', (e) => { if (engolir) { e.preventDefault(); e.stopPropagation(); } }, true);
  return { ativo: () => !!a?.ativo, atual: () => a };
};

/** op: { raiz, esc, hoje(), feriado(dia), desenhar({ foco }), abrirPop, fecharPop, abrir(id, botao), avisar(texto),
          mover(id, inicio, fim, foco), criar(dia, botao) }
    Evento: { id, nome, inicio, fim, cor, detalhe, extra (HTML pronto), fixo (motivo), ponto, estica, leve, riscado } */
window.criarCalendario = function (op) {
  'use strict';
  const { raiz, esc } = op;
  const D = window.orbitaDatas;
  const NOMES = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];
  const FAIXAS = 4, LIMITE_SOLTOS = 60;
  const estreito = window.matchMedia('(max-width: 720px)');
  const util = (d) => !D.fimDeSemana(d) && !op.feriado(d);
  const estados = new Map(); // por chave: { ref, modo, soltos (null: abre quando há alguma), eventos, cria }
  function estado(chave) {
    if (!estados.has(chave)) estados.set(chave, { ref: op.hoje(), modo: 'mes', soltos: null, eventos: new Map() });
    return estados.get(chave);
  }
  /** Primeiro e último dia na tela. */
  function janela(e) {
    if (e.modo === 'semana') { const i = D.segunda(e.ref); return [i, D.somar(i, 6)]; }
    const mes = e.ref.slice(0, 8) + '01', d = D.em(mes);
    d.setMonth(d.getMonth() + 1, 0);
    return [D.segunda(mes), D.somar(D.segunda(D.iso(d)), 6)];
  }
  const doDia = (e, dia) => [...e.eventos.values()].filter((ev) => ev.inicio && ev.inicio <= dia && dia <= ev.fim);
  const rotulo = (ev) => `${ev.nome}, ${ev.inicio ? (ev.inicio === ev.fim ? D.longo(ev.inicio) : `de ${D.longo(ev.inicio)} a ${D.longo(ev.fim)}`) : 'sem data'}${ev.detalhe ? `, ${ev.detalhe}` : ''}`;
  const alca = (lado) => `<i class="qc-alca is-${lado}" data-alca="${lado}" aria-hidden="true"></i>`;
  /** Leva o evento para outro começo. O que é de um dia só fica nesse dia, mesmo num fim de semana. */
  const levar = (ev, novo) => (ev.estica ? D.deslocar(ev.inicio, ev.fim, novo, util) : [novo, novo]);

  function barra(ev, a, b, faixa, antes, depois) {
    const classes = `qc-ev${ev.ponto ? ' is-marco' : ''}${ev.fixo ? ' is-fixo' : ''}${ev.riscado ? ' is-riscado' : ''}${ev.leve ? ' is-leve' : ''}${antes ? ' is-antes' : ''}${depois ? ' is-depois' : ''}`;
    return `<button type="button" class="${classes}" data-cal-ev="${esc(ev.id)}" data-k="cal:${esc(ev.id)}" style="grid-column:${a + 1} / ${b + 2};grid-row:${faixa + 2};--cor:${ev.cor}"
      title="${esc(ev.nome)} · ${esc(D.periodo(ev.inicio, ev.fim))}${ev.detalhe ? ` · ${esc(ev.detalhe)}` : ''}" aria-label="${esc(rotulo(ev))}">${ev.estica && !ev.fixo && !antes ? alca('inicio') : ''}<span class="qc-ev__nome">${esc(ev.nome)}<small>${esc(ev.detalhe || '')}</small></span>${ev.extra || ''}${ev.estica && !ev.fixo && !depois ? alca('fim') : ''}</button>`;
  }
  function semana(e, inicio, mes, cria) {
    const fim = D.somar(inicio, 6), limite = e.modo === 'semana' ? Infinity : estreito.matches ? 3 : FAIXAS;
    const daSemana = [...e.eventos.values()].filter((ev) => ev.inicio && ev.inicio <= fim && ev.fim >= inicio)
      .sort((x, y) => x.inicio.localeCompare(y.inicio) || y.fim.localeCompare(x.fim) || x.nome.localeCompare(y.nome, 'pt-BR'));
    const faixas = [], ocultos = Array(7).fill(0), barras = [];
    for (const ev of daSemana) {
      const a = Math.max(0, D.entre(inicio, ev.inicio)), b = Math.min(6, D.entre(inicio, ev.fim));
      let f = faixas.findIndex((x) => x < a);
      if (f === -1) f = faixas.push(-1) - 1;
      faixas[f] = b;
      if (f < limite) barras.push(barra(ev, a, b, f, ev.inicio < inicio, ev.fim > fim));
      else for (let k = a; k <= b; k += 1) ocultos[k] += 1;
    }
    const usadas = Math.min(faixas.length, limite), hoje = op.hoje();
    const dias = NOMES.map((_, k) => {
      const dia = D.somar(inicio, k), feriado = op.feriado(dia), n = doDia(e, dia).length;
      const classes = `qc-dia${mes && dia.slice(0, 7) !== mes ? ' is-fora' : ''}${feriado ? ' is-feriado' : D.fimDeSemana(dia) ? ' is-fds' : ''}${dia === hoje ? ' is-hoje' : ''}`;
      const numero = Number(dia.slice(8));
      return `<div class="${classes}" data-dia="${dia}" style="grid-column:${k + 1}"><div class="qc-dia__topo">
        <button type="button" class="qc-num" data-cal-op="dia" data-v="${dia}" data-k="cal-dia:${dia}" aria-haspopup="dialog" aria-label="${D.longo(dia)}${dia === hoje ? ', hoje' : ''}${feriado ? `, ${esc(feriado)}` : ''}. ${n ? `${n} neste dia` : 'Livre'}">${numero === 1 || e.modo === 'semana' ? esc(D.curto(dia)) : numero}</button>
        ${feriado ? `<small title="${esc(feriado)}">${esc(feriado)}</small>` : ''}
        ${cria ? `<button type="button" class="qc-mais" data-cal-op="criar" data-v="${dia}" data-k="cal-criar:${dia}" aria-haspopup="dialog" aria-label="Criar em ${D.longo(dia)}" title="Criar neste dia">+</button>` : ''}</div></div>`;
    });
    const sobras = ocultos.map((n, k) => (n ? `<button type="button" class="qc-sobra" data-cal-op="dia" data-v="${D.somar(inicio, k)}" aria-haspopup="dialog" style="grid-column:${k + 1};grid-row:${usadas + 2}">+${n}<span> mais</span></button>` : ''));
    return `<div class="qc-semana" style="--faixas:${usadas}">${dias.join('')}${barras.join('')}${sobras.join('')}</div>`;
  }
  /** Num período vazio, a data mais próxima que tem alguma coisa. */
  function maisPerto(e, primeiro, ultimo) {
    let perto = '', distancia = Infinity;
    for (const { inicio, fim } of e.eventos.values()) {
      if (!inicio) continue;
      const n = fim < primeiro ? D.entre(fim, primeiro) : inicio > ultimo ? D.entre(ultimo, inicio) : 0;
      if (!n) return '';
      if (n < distancia) { distancia = n; perto = fim < primeiro ? fim : inicio; }
    }
    return perto;
  }
  /** `soltos`: os que ainda não têm data e podem ser arrastados para um dia; null quando não há como marcar a data aqui.
      `controles`: HTML extra do topo. */
  function html(chave, { eventos, soltos = [], controles = '', cria = false }) {
    const e = estado(chave);
    e.eventos = new Map([...eventos, ...(soltos || [])].map((ev) => [ev.id, ev]));
    e.cria = cria;
    e.aberto = soltos !== null && (e.soltos ?? (soltos.length > 0 && !estreito.matches));
    const [primeiro, ultimo] = janela(e), semanas = [], perto = maisPerto(e, primeiro, ultimo);
    for (let s = primeiro; s <= ultimo; s = D.somar(s, 7)) semanas.push(semana(e, s, e.modo === 'mes' ? e.ref.slice(0, 7) : '', cria));
    const titulo = e.modo === 'mes' ? D.em(e.ref).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) : D.periodo(primeiro, ultimo);
    const unidade = e.modo === 'mes' ? ['Mês anterior', 'Próximo mês'] : ['Semana anterior', 'Próxima semana'];
    const chip = (ev) => `<button type="button" class="qc-solto${ev.fixo ? ' is-fixo' : ''}" data-cal-ev="${esc(ev.id)}" data-k="cal:${esc(ev.id)}" style="--cor:${ev.cor}" aria-label="${esc(rotulo(ev))}"><span class="qc-ev__nome">${esc(ev.nome)}<small>${esc(ev.detalhe || '')}</small></span>${ev.extra || ''}</button>`;
    return `<div class="qc${cria ? ' is-cria' : ''} is-${e.modo}" data-cal="${esc(chave)}">
      <div class="qc-topo">
        <div class="qc-nav"><button type="button" data-cal-op="andar" data-v="0" data-k="cal-hoje">Hoje</button><button type="button" class="qc-seta" data-cal-op="andar" data-v="-1" data-k="cal-antes" aria-label="${unidade[0]}" title="${unidade[0]}">‹</button><button type="button" class="qc-seta" data-cal-op="andar" data-v="1" data-k="cal-depois" aria-label="${unidade[1]}" title="${unidade[1]}">›</button></div>
        <h3 aria-live="polite">${esc(titulo)}</h3>
        <div class="qc-ajustes">${controles}
          <div class="qc-segmentos" role="group" aria-label="Período">${[['mes', 'Mês'], ['semana', 'Semana']].map(([v, n]) => `<button type="button" data-cal-op="modo" data-v="${v}" data-k="cal-modo:${v}" aria-pressed="${e.modo === v}">${n}</button>`).join('')}</div>
          ${soltos ? `<button type="button" class="qc-chip" data-cal-op="soltos" data-cal-soltos data-k="cal-soltos" aria-pressed="${e.aberto}">Sem data${soltos.length ? ` (${soltos.length})` : ''}</button>` : ''}</div>
      </div>
      ${perto ? `<p class="qc-vazio">Nada neste período. <button type="button" data-cal-op="ir" data-v="${perto}">Ir para ${esc(D.curto(perto, true))}</button></p>` : ''}
      <div class="qc-corpo${e.aberto ? ' com-soltos' : ''}">
        <div class="qc-grade"${e.modo === 'semana' ? ` data-rolagem-m="cal:${esc(chave)}:${primeiro}"` : ''}><div class="qc-nomes" aria-hidden="true">${NOMES.map((n) => `<b>${n}</b>`).join('')}</div>${semanas.join('')}</div>
        ${e.aberto ? `<aside class="qc-soltos" data-cal-soltos aria-label="Sem data"><h4>Sem data</h4><p>${soltos.length ? 'Arraste para o dia certo. Para tirar uma data, arraste do calendário para cá.' : 'Tudo o que está aberto tem data. Para tirar uma, arraste do calendário para cá.'}</p>${soltos.slice(0, LIMITE_SOLTOS).map(chip).join('')}${soltos.length > LIMITE_SOLTOS ? `<p>E mais ${soltos.length - LIMITE_SOLTOS}. Use a busca ou os filtros para encontrar.</p>` : ''}</aside>` : ''}
      </div></div>`;
  }

  // ------------------------------------------------------------ navegação e cliques
  function andar(chave, n, foco) {
    const e = estado(chave);
    if (!n) e.ref = op.hoje();
    else if (e.modo === 'semana') e.ref = D.somar(e.ref, 7 * n);
    else { const d = D.em(e.ref.slice(0, 8) + '01'); d.setMonth(d.getMonth() + n); e.ref = D.iso(d); }
    op.desenhar({ foco });
  }
  function abrirDia(chave, dia, b) {
    const e = estado(chave), lista = doDia(e, dia).sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR')), feriado = op.feriado(dia);
    op.abrirPop(b, {
      tipo: 'dialog', rotulo: D.longo(dia), classe: 'qc-pop', focar: 'button',
      html: `<strong>${esc(D.longo(dia))}</strong>${feriado ? `<p>${esc(feriado)}</p>` : ''}
        ${lista.length ? `<ul>${lista.map((ev) => `<li><button type="button" data-op="abrir" data-id="${esc(ev.id)}" style="--cor:${ev.cor}"><span class="qc-ev__nome">${esc(ev.nome)}<small>${esc([ev.inicio === ev.fim ? '' : D.periodo(ev.inicio, ev.fim), ev.detalhe].filter(Boolean).join(' · '))}</small></span></button></li>`).join('')}</ul>` : '<p>Nada neste dia.</p>'}
        ${e.cria ? '<button type="button" class="qc-pop__criar" data-op="criar">+ Criar neste dia</button>' : ''}`,
      aoAcao: (acao, alvo) => {
        op.fecharPop(false);
        if (acao === 'criar') op.criar(dia, raiz.querySelector(`[data-k="cal-criar:${dia}"]`) || b);
        else op.abrir(alvo.dataset.id, b);
      },
    });
  }
  raiz.addEventListener('click', (ev) => {
    if (!(ev.target instanceof Element)) return;
    const casa = ev.target.closest('[data-cal]');
    if (!casa) return;
    const chave = casa.dataset.cal, e = estado(chave);
    const tarefa = ev.target.closest('[data-cal-ev]');
    if (tarefa) { op.abrir(tarefa.dataset.calEv, tarefa); return; }
    const b = ev.target.closest('[data-cal-op]');
    if (!b) {
      // o espaço vazio do dia também cria
      const dia = ev.target.closest('[data-dia]');
      if (dia && e.cria) op.criar(dia.dataset.dia, dia.querySelector('.qc-mais'));
      return;
    }
    const { calOp, v } = b.dataset;
    if (calOp === 'andar') andar(chave, Number(v), b.dataset.k);
    else if (calOp === 'ir') { e.ref = v; op.desenhar({ foco: 'cal-hoje' }); }
    else if (calOp === 'dia') abrirDia(chave, v, b);
    else if (calOp === 'criar') op.criar(v, b);
    else {
      if (calOp === 'modo') e.modo = v;
      if (calOp === 'soltos') e.soltos = !e.aberto;
      op.desenhar({ foco: b.dataset.k });
    }
  });

  // ------------------------------------------------------------ arrastar
  const segmentos = (id) => raiz.querySelectorAll(`[data-cal-ev="${CSS.escape(id)}"]`);
  const diaSob = (x, y) => document.elementsFromPoint(x, y).find((el) => el.matches('[data-dia]') && raiz.contains(el))?.dataset.dia;
  function calcular(a, dia) {
    const { ev, modo } = a;
    if (!ev.inicio) return [dia, dia];
    if (modo === 'inicio') return [dia < ev.fim ? dia : ev.fim, ev.fim];
    if (modo === 'fim') return [ev.inicio, dia > ev.inicio ? dia : ev.inicio];
    return levar(ev, D.somar(ev.inicio, D.entre(a.dia, dia)));
  }
  function pintar(a) {
    for (const el of raiz.querySelectorAll('[data-dia]')) el.classList.toggle('is-alvo', !!a.novo?.[0] && el.dataset.dia >= a.novo[0] && el.dataset.dia <= a.novo[1]);
    for (const el of raiz.querySelectorAll('[data-cal-soltos]')) el.classList.toggle('is-alvo', a.novo?.[0] === '');
    for (const el of segmentos(a.ev.id)) el.classList.add('is-arrastando');
  }
  const gesto = window.criarGesto(raiz, {
    pegar(e) {
      const b = e.target.closest('[data-cal-ev]'), chave = b?.closest('[data-cal]')?.dataset.cal;
      const ev = chave && estado(chave).eventos.get(b.dataset.calEv);
      return ev ? { ev, chave, modo: e.target.closest('[data-alca]')?.dataset.alca || 'mover', dia: diaSob(e.clientX, e.clientY) || ev.inicio } : null;
    },
    comecar(a) {
      if (a.ev.fixo) { op.avisar(a.ev.fixo); return false; }
      op.fecharPop(false);
      return true;
    },
    seguir(a, dizer) {
      const sob = document.elementsFromPoint(a.x, a.y);
      const seta = sob.find((el) => el.matches('.qc-seta') && raiz.contains(el));
      // parado sobre a seta, o período muda sem soltar a tarefa
      if (seta?.dataset.v !== a.seta) {
        clearInterval(a.virar);
        a.seta = seta?.dataset.v;
        if (seta) a.virar = setInterval(() => { andar(a.chave, Number(a.seta), null); pintar(a); }, 700);
      }
      const dia = sob.find((el) => el.matches('[data-dia]') && raiz.contains(el))?.dataset.dia;
      const fora = !dia && a.ev.inicio && a.modo === 'mover' && sob.some((el) => el.matches('[data-cal-soltos]'));
      a.novo = dia ? calcular(a, dia) : fora ? ['', ''] : null;
      pintar(a);
      dizer(a.ev.nome, a.novo ? (a.novo[0] ? D.descrever(a.novo[0], a.novo[1], util) : 'Tirar a data') : seta ? 'Mudando o período…' : a.ev.inicio ? 'Solte em um dia ou em “Sem data”' : 'Solte em um dia');
    },
    soltar(a, valeu) {
      clearInterval(a.virar);
      const { ev, novo } = a;
      if (valeu && novo && (novo[0] !== (ev.inicio || '') || novo[1] !== (ev.fim || ''))) return op.mover(ev.id, novo[0], novo[1], `cal:${ev.id}`);
      a.novo = null;
      pintar(a);
      for (const el of segmentos(ev.id)) el.classList.remove('is-arrastando');
    },
  });
  // no teclado: Alt + setas movem; com Shift, mudam só o fim
  raiz.addEventListener('keydown', (e) => {
    const b = e.target instanceof Element && e.target.closest('[data-cal-ev]');
    const n = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!b || !n || !e.altKey) return;
    e.preventDefault();
    const est = estado(b.closest('[data-cal]').dataset.cal), ev = est.eventos.get(b.dataset.calEv);
    if (ev.fixo) { op.avisar(ev.fixo); return; }
    if (!ev.inicio || (e.shiftKey && !ev.estica)) return;
    const fim = D.somar(ev.fim, n);
    const novo = e.shiftKey ? [ev.inicio, fim > ev.inicio ? fim : ev.inicio] : levar(ev, D.somar(ev.inicio, n));
    if (novo[0] === ev.inicio && novo[1] === ev.fim) return;
    const [primeiro, ultimo] = janela(est);
    if (novo[1] < primeiro || novo[0] > ultimo) est.ref = novo[0]; // a tela acompanha a tarefa
    op.mover(ev.id, novo[0], novo[1], `cal:${ev.id}`);
  });
  estreito.addEventListener('change', () => { if (raiz.querySelector('[data-cal]')) op.desenhar({}); });
  return {
    html, arrastando: gesto.ativo, janela: (chave) => janela(estado(chave)),
    /** O dia de referência e o modo ("mes" ou "semana") que estão na tela. */
    ver: (chave) => { const { ref, modo } = estado(chave); return { dia: ref, modo }; },
    ir: (chave, dia, modo) => { const e = estado(chave); e.ref = dia; if (modo) e.modo = modo; },
  };
};

/** Seletor de datas: um dia (`fim` nulo) ou um período. `abrir(botao, { tipo, rotulo, classe, html })` devolve o elemento
    já na tela e `fechar(true)` o fecha; `gravar(inicio, fim)` só é chamado quando a pessoa confirma. */
/** `sugestao`: numa data só, a que o botão oferece; num período, { dias, util }: escolhido o começo, a estimativa em dias
    de trabalho diz onde terminar. */
window.calendarioItem = function (b, inicio, fim, gravar, abrir, fechar, sugestao, titulo) {
  const { curto, terminar } = window.orbitaDatas;
  const intervalo = fim !== null, estimativa = intervalo && sugestao;
  const iso = (d) =>
    [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join(
      '-',
    );
  const hoje = iso(new Date());
  let mes = new Date((inicio || hoje) + 'T12:00:00'),
    primeiro = '';
  if (!Number.isFinite(+mes) || mes.getFullYear() < 1900) mes = new Date();
  mes.setDate(1);
  const el = abrir(b, {
    tipo: 'dialog',
    rotulo: titulo || (intervalo ? 'Definir datas' : 'Prazo'),
    classe: 'qi-cal',
    html:
      '<div class="qi-cal-box"><header><strong>' +
      (titulo || (intervalo ? 'Definir datas' : 'Prazo')) +
      '</strong><div><button data-hoje>Hoje</button> <button data-amanha>Amanhã</button></div></header><form><div class="qi-datas"><input aria-label="Data inicial" name="inicio" type="date" required min="1900-01-01" max="9999-12-31">' +
      (intervalo ? '<input aria-label="Data final" name="fim" type="date" required max="9999-12-31">' : '') +
      '</div><header><button type="button" data-mes="-1" aria-label="Mês anterior">‹</button><select aria-label="Mês" data-mes-select></select><select aria-label="Ano" data-ano-select></select><button type="button" data-mes="1" aria-label="Próximo mês">›</button></header><div class="qi-dias"></div>' +
      (estimativa ? '<button type="button" class="qi-estimativa" data-sugestao></button>' : '') +
      '<footer>' +
      (sugestao && !estimativa ? '<button type="button" data-sugestao>Usar fim do cronograma</button>' : '') +
      '<button type="button" data-limpar>Limpar</button><button class="qd-btn qd-btn--primario">Aplicar</button></footer></form></div>',
  });
  const form = el.querySelector('form'),
    a = form.elements.inicio,
    f = form.elements.fim;
  a.value = inicio || '';
  if (f) f.value = fim || '';
  function aplicar(x, y) {
    fechar(true);
    gravar(x, y);
  }
  function pintar() {
    if (f) f.min = a.value || '1900-01-01';
    if (estimativa) {
      const { dias, util } = estimativa, duracao = dias === 1 ? '1 dia útil' : `${dias} dias úteis`, botao = el.querySelector('[data-sugestao]');
      botao.disabled = !primeiro;
      botao.textContent = primeiro ? `Terminar em ${curto(terminar(primeiro, dias, util))} (${duracao})` : `Estimativa de ${duracao}: escolha o primeiro`;
    }
    const meses = Array.from({ length: 12 }, (_, i) =>
      new Date(2020, i, 1).toLocaleDateString('pt-BR', { month: 'long' }),
    );
    const seletorMes = el.querySelector('[data-mes-select]'),
      seletorAno = el.querySelector('[data-ano-select]');
    seletorMes.innerHTML = meses.map((nome, i) => `<option value="${i}">${nome}</option>`).join('');
    seletorMes.value = mes.getMonth();
    const ano = mes.getFullYear(),
      inicioAno = Math.max(1900, ano - 15);
    seletorAno.innerHTML = Array.from(
      { length: Math.min(31, 10000 - inicioAno) },
      (_, i) => `<option>${inicioAno + i}</option>`,
    ).join('');
    seletorAno.value = ano;
    seletorMes.onchange = () => {
      mes.setMonth(Number(seletorMes.value));
      pintar();
    };
    seletorAno.onchange = () => {
      mes.setFullYear(Number(seletorAno.value));
      pintar();
    };
    const dias = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'].map((n) => '<small>' + n + '</small>');
    const d = new Date(mes);
    d.setDate(1 - ((d.getDay() + 6) % 7));
    for (let i = 0; i < 42; i++, d.setDate(d.getDate() + 1)) {
      const v = iso(d);
      const habilitado = d.getFullYear() >= 1900 && d.getFullYear() <= 9999;
      dias.push(
        '<button type="button" '+(habilitado?'':'disabled ')+'data-dia="' +
          v +
          '" aria-label="' +
          v +
          '" class="' +
          (v === hoje ? 'hoje ' : '') +
          (v === a.value || v === f?.value
            ? 'sel'
            : v > a.value && v < f?.value
              ? 'faixa'
              : d.getMonth() !== mes.getMonth()
                ? 'fora'
                : '') +
          '">' +
          d.getDate() +
          '</button>',
      );
    }
    el.querySelector('.qi-dias').innerHTML = dias.join('');
  }
  form.oninput = (e) => {
    if (e.target.type !== 'date') return;
    primeiro = '';
    if (a.value) {
      mes = new Date(a.value + 'T12:00:00');
      mes.setDate(1);
    }
    pintar();
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    aplicar(a.value, f?.value);
  };
  el.onclick = (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.hasAttribute('data-limpar')) return aplicar('', '');
    if (btn.hasAttribute('data-sugestao')) return estimativa ? aplicar(primeiro, terminar(primeiro, estimativa.dias, estimativa.util)) : aplicar(sugestao);
    if (btn.dataset.mes) {
      const destino = new Date(mes);
      destino.setMonth(destino.getMonth() + Number(btn.dataset.mes));
      if(destino.getFullYear()>=1900 && destino.getFullYear()<=9999) {mes=destino;pintar();}
      return;
    }
    const amanha = new Date();
    amanha.setDate(amanha.getDate() + 1);
    const v = btn.hasAttribute('data-hoje')
      ? hoje
      : btn.hasAttribute('data-amanha')
        ? iso(amanha)
        : btn.dataset.dia;
    if (!v) return;
    if (!intervalo) return aplicar(v);
    if (primeiro) {
      const datas = [primeiro, v].sort();
      return aplicar(...datas);
    }
    primeiro = v;
    a.value = v;
    f.value = '';
    pintar();
  };
  pintar();
};
