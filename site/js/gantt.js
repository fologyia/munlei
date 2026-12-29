/* Gantt interativo, usado no quadro e no calendário da equipe. Quem chama entrega as linhas prontas e diz
   o que fazer quando algo muda; aqui ficam a régua, as barras, as setas dos vínculos e os gestos.
   Usa orbitaDatas e criarGesto, de calendario.js. */

/** op: { raiz, esc, hoje(), feriado(dia), desenhar({ foco }), fecharPop(devolverFoco), abrir(id, botao), avisar(texto),
          mudar(id, { inicio, fim } ou { prazo }, foco), ligar(origem, destino), recolher(grupo) }
    Linha: { id, nome, inicio, fim (vazios: a linha fica livre para desenhar o período), cor, detalhe, avanco, marco, pacote,
             fixo (motivo), soPrazo, riscado, critica, folga, base: { inicio, fim }, vinculos: [{ id, conflito }],
             depois (HTML pronto, ao lado do nome), url (tarefa de outro quadro: só leitura, abre por este endereço) } */
window.criarGantt = function (op) {
  'use strict';
  const { raiz, esc } = op;
  const D = window.orbitaDatas;
  const ESCALAS = { dia: ['Dias', 26], semana: ['Semanas', 8], mes: ['Meses', 2] }; // e quantos pixels tem um dia
  const ALTURA = 40, MAX_SOLTAS = 40;
  const util = (dia) => !D.fimDeSemana(dia) && !op.feriado(dia);
  const dataBR = (s) => D.em(s).toLocaleDateString('pt-BR');
  const estados = new Map(); // por chave: { escala (vazia: acompanha o período), soltas, linhas }
  function estado(chave) {
    if (!estados.has(chave)) estados.set(chave, { escala: '', soltas: true, linhas: new Map() });
    return estados.get(chave);
  }

  /** Régua em duas faixas: mês (ou ano) em cima; dias, semanas ou meses embaixo. O fundo marca os dias de folga. */
  const escalaAuto = px => px >= 23 ? 'dia' : px >= 7 ? 'semana' : 'mes';
  function regua(primeiro, n, escala, px) {
    const dias = Array.from({ length: n }, (_, k) => D.somar(primeiro, k));
    const lugar = (k, q) => `left:${(100 * k) / n}%;width:${(100 * q) / n}%`;
    const trechos = (corte) => dias.reduce((lista, dia, k) => {
      const c = typeof corte === "function" ? corte(dia) : dia.slice(0, corte), ultimo = lista.at(-1);
      if (ultimo?.c === c) ultimo.q += 1;
      else lista.push({ c, dia, k, q: 1 });
      return lista;
    }, []);
    const meses = trechos(7), nomeMes = (dia) => D.em(dia).toLocaleDateString('pt-BR', { month: 'long' });
    const periodo = px < .4 ? 6 : px < 1.15 ? 3 : 1;
    const bloco = dia => Math.ceil(Number(dia.slice(5, 7)) / periodo);
    const divisoes = escala === 'mes' && periodo > 1 ? trechos(dia => dia.slice(0, 4) + bloco(dia)) : meses;
    const faixa = (escala === 'mes' ? trechos(4) : meses)
      .map(({ c, dia, k, q }) => {
        const titulo = escala === 'mes' ? c : q * px < 115 ? nomeMes(dia).slice(0, 3) : `${nomeMes(dia)} ${dia.slice(0, 4)}`;
        return `<b style="${lugar(k, q)}"><span>${q * px >= 40 ? titulo : ''}</span></b>`;
      });
    const marcas = escala === 'mes'
      ? divisoes.map(({ dia, k, q }) => {
          const nome = periodo === 1 ? nomeMes(dia).slice(0, 3) : (periodo === 3 ? 'T' : 'S') + bloco(dia);
          return `<span style="${lugar(k, q)}">${q * px >= 25 ? nome : ''}</span>`;
        })
      : dias.flatMap((dia, k) => {
          if (escala === 'semana') return D.em(dia).getDay() === 1 ? `<span style="${lugar(k, Math.min(7, n - k))}">${n - k > 3 ? D.curto(dia) : ''}</span>` : [];
          const feriado = op.feriado(dia);
          return `<span class="${feriado ? 'is-feriado' : D.fimDeSemana(dia) ? 'is-fds' : ''}"${feriado ? ` title="${esc(feriado)}"` : ''} style="${lugar(k, 1)}">${Number(dia.slice(8))}</span>`;
        });
    // em meses, os fins de semana virariam só ruído
    const fundo = escala === 'mes' ? divisoes.filter((_, k) => k % 2).map(({ k, q }) => `<i style="${lugar(k, q)}"></i>`)
      : dias.flatMap((dia, k) => (util(dia) ? [] : `<i${op.feriado(dia) ? ' class="is-feriado"' : ''} style="${lugar(k, 1)}"></i>`));
    return { cabecalho: `<div>${faixa.join('')}</div><div>${marcas.join('')}</div>`, fundo: fundo.join('') };
  }

  /**
   * `grupos`: [{ id, nome, cor, aberto, linhas }]; sem `nome`, as linhas aparecem direto. `controles` e `info`: HTML
   * extra da barra de cima. `ligar`: mostra o ponto de puxar vínculos. `legenda` e `nota`: HTML do rodapé.
   */
  function html(chave, { grupos, ajustes = '', setasVisiveis = true, folgas = true, controles = '', info = '', vazio = 'Nenhuma tarefa para exibir.', padrao = '', ligar = false, legenda = '', nota = '' }) {
    const e = estado(chave);
    const todas = grupos.flatMap((g) => g.linhas), datadas = todas.filter((l) => l.inicio), semData = todas.length - datadas.length;
    e.linhas = new Map(todas.map((l) => [l.id, l]));
    const hoje = op.hoje();
    // sem nenhuma data ainda, a régua mostra as próximas semanas, para desenhar nela
    const datas = datadas.length ? datadas.flatMap((l) => [l.inicio, l.fim, ...(l.base ? [l.base.inicio, l.base.fim] : [])]).sort() : [hoje, D.somar(hoje, 30)];
    // a folga no fim deixa arrastar uma barra para depois da última data
    const primeiro = D.somar(datas[0], -3), n = D.entre(primeiro, datas.at(-1)) + 15;
    // enquanto ninguém escolhe, a escala acompanha o tamanho do período
    const largura = Math.max(160, raiz.clientWidth - (e.compacto ? 80 : raiz.clientWidth < 650 ? 165 : 385));
    const escala = e.escala || padrao || escalaAuto(largura / n);
    const ajuste = !e.escala && !padrao;
    const barra = `<div class="qc-topo qg-topo"><div class="qc-nav"><button type="button" data-g-op="hoje" data-k="gantt-hoje"${hoje < primeiro || hoje > D.somar(primeiro, n - 1) ? ' disabled title="Hoje está fora do período exibido"' : ''}>Hoje</button></div>
      <div class="qc-segmentos" role="group" aria-label="Escala"><button type="button" data-g-op="escala" data-v="" data-k="gantt-ajuste" aria-pressed="${ajuste}" title="Ajustar o cronograma à largura disponível">Ajustar</button>${Object.entries(ESCALAS).map(([v, [nome]]) => `<button type="button" data-g-op="escala" data-v="${v}" data-k="gantt-escala:${v}" aria-pressed="${!ajuste && escala === v}">${nome}</button>`).join('')}</div>
      ${controles}
      ${semData ? `<button type="button" class="qc-chip" data-g-op="soltas" data-k="gantt-soltas" aria-pressed="${e.soltas}">Sem data (${semData})</button>` : ''}
      ${ajustes ? `<button class="qc-chip qg-config" type="button" data-g-op="ajustes" data-k="gantt-ajustes:${esc(chave)}" aria-expanded="${!!e.ajustes}"><svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2 6h4m4 0h8M2 14h8m4 0h4"/><circle cx="8" cy="6" r="2"/><circle cx="12" cy="14" r="2"/></svg>Exibição</button>` : ''}
      ${info ? `<div class="qg-infos">${info}</div>` : ''}</div>
      ${ajustes && e.ajustes ? `<div class="qg-ajustes">${ajustes}</div>` : ''}`;
    const abrir = `<div class="qc qg" data-gantt="${esc(chave)}">${barra}`;
    if (!datadas.length && !(semData && e.soltas))
      return `${abrir}<p class="qg-vazio">${semData ? 'Nenhuma tarefa tem data. Ligue “Sem data” para definir as datas aqui mesmo.' : esc(vazio)}</p></div>`;

    const x = (dia) => (100 * D.entre(primeiro, dia)) / n, larg = (i, f) => (100 * (D.entre(i, f) + 1)) / n;
    const nomeDe = (l) => l.url ? `<a class="qm-tarefa" title="${esc(l.nome)}" href="${esc(l.url)}">${esc(l.nome)}</a>` : `<button type="button" class="qm-tarefa" title="${esc(l.nome)}" data-g-abrir="${esc(l.id)}">${esc(l.nome)}</button>`;
    function linha(l) {
      const id = esc(l.id), alvo = `data-g-abrir="${id}" data-barra="${id}" data-k="gantt:${id}"`, critica = l.critica ? ' is-critica' : '';
      const folga = l.folga == null ? '' : ` · folga ${l.folga} d`, fala = l.critica ? ', no caminho crítico' : '';
      const barraDela = l.marco
        ? `<button type="button" class="qm-g-marco${critica}" ${alvo} style="left:${x(l.fim) + larg(l.fim, l.fim) / 2}%;--cor:${l.cor}"
            title="${esc(l.nome)} · marco em ${D.curto(l.fim)}${folga}${l.critica ? ' · crítico' : ''}" aria-label="${esc(l.nome)}, marco em ${dataBR(l.fim)}, ${esc(l.detalhe)}${fala}"><i aria-hidden="true"></i><span>${esc(l.etiqueta ?? l.nome)}</span></button>`
        : `<button type="button" class="qm-g-barra${l.pacote ? ' is-pacote' : ''}${l.fixo ? ' is-fixa' : ''}${l.riscado ? ' is-cancelada' : ''}${critica}" ${alvo} style="left:${x(l.inicio)}%;width:${larg(l.inicio, l.fim)}%;--cor:${l.cor}"
            title="${esc(l.nome)} · ${esc(D.periodo(l.inicio, l.fim))} · ${esc(l.detalhe)}${folga}${l.critica ? ' · crítica' : ''}" aria-label="${esc(l.nome)}, ${esc(l.detalhe)}, de ${dataBR(l.inicio)} a ${dataBR(l.fim)}${fala}">
            <span class="qm-g-avanco" style="width:${l.avanco ?? 0}%"></span><span class="qm-g-rotulo">${esc(l.etiqueta ?? l.nome)}</span>${l.fixo ? '' : '<i class="qm-g-alca is-inicio" data-alca="inicio" aria-hidden="true"></i><i class="qm-g-alca is-fim" data-alca="fim" aria-hidden="true"></i>'}</button>`;
      const ponto = ligar && !l.url ? `<i class="qm-g-ponto" data-ligar="${id}" style="left:${x(l.fim) + larg(l.fim, l.fim) / (l.marco ? 2 : 1)}%" title="Arraste até outra tarefa para vincular" aria-hidden="true"></i>` : '';
      const base = l.base ? `<span class="qm-g-base" style="left:${x(l.base.inicio)}%;width:${larg(l.base.inicio, l.base.fim)}%" title="Linha de base: ${esc(D.periodo(l.base.inicio, l.base.fim))}"></span><span class="sr-only">Linha de base de ${dataBR(l.base.inicio)} a ${dataBR(l.base.fim)}.</span>` : '';
      const atraso = l.base && !l.soPrazo && l.fim > l.base.fim ? `<small class="qm-g-atraso" title="Término depois da linha de base">+${D.entre(l.base.fim, l.fim)} d</small>` : '';
      return `<div class="qm-g-linha" data-tarefa="${id}"><div class="qm-g-nome">${nomeDe(l)}<small class="qg-datas" title="${dataBR(l.inicio)} – ${dataBR(l.fim)}">${l.inicio === l.fim ? D.curto(l.fim) : D.curto(l.inicio) + ' – ' + D.curto(l.fim)}</small>${l.critica ? '<span class="qm-g-critica">Crítica</span>' : ''}${atraso}${l.depois || ''}</div><div class="qm-g-trilho">${base}${barraDela}${ponto}</div></div>`;
    }
    const solta = (l) => `<div class="qm-g-linha is-solta" data-tarefa="${esc(l.id)}"><div class="qm-g-nome">${nomeDe(l)}${l.depois || ''}</div>${l.url ? '<div class="qm-g-trilho"></div>' : `<div class="qm-g-trilho" data-desenhar="${esc(l.id)}"><span class="qm-g-dica">Clique no dia ou arraste para definir o período</span></div>`}</div>`;
    function cabecalho(g, comData) {
      const pontas = comData.flatMap((l) => [l.inicio, l.fim]).sort();
      const dias = pontas.length && D.entre(pontas[0], pontas.at(-1)) + 1;
      const texto = dias ? `${D.periodo(pontas[0], pontas.at(-1))} · ${dias} ${dias === 1 ? 'dia' : 'dias'}` : '';
      return `<div class="qm-g-linha is-grupo" style="--cor:${g.cor}"><div class="qm-g-nome"><button type="button" data-g-op="recolher" data-v="${esc(g.id)}" data-k="gantt-grupo:${esc(g.id)}" aria-expanded="${g.aberto}"><i aria-hidden="true"></i><b>${esc(g.nome)}</b><small>${g.linhas.length}</small></button></div>
        <div class="qm-g-trilho">${pontas.length ? `<span class="qm-g-resumo" style="left:${x(pontas[0])}%;width:${larg(pontas[0], pontas.at(-1))}%" title="${esc(g.nome)} · ${esc(texto)}"><span><strong>${esc(g.nome)}</strong> · ${esc(texto)}</span></span>` : ''}</div></div>`;
    }
    const linhas = [], lugarDe = new Map(); // em que linha cada tarefa ficou, para as setas
    let escondidas = 0;
    for (const g of grupos) {
      const comData = g.linhas.filter((l) => l.inicio);
      if (g.nome) linhas.push(cabecalho(g, comData));
      if (g.nome && !g.aberto) continue;
      for (const l of comData) { lugarDe.set(l.id, { l, y: linhas.length * ALTURA + ALTURA / 2 }); linhas.push(linha(l)); }
      if (!e.soltas) continue;
      const soltas = g.linhas.filter((l) => !l.inicio);
      linhas.push(...soltas.slice(0, MAX_SOLTAS).map(solta));
      escondidas += Math.max(0, soltas.length - MAX_SOLTAS);
    }
    // setas de dependência (do fim da predecessora ao início da sucessora)
    const setas = [], pontasSetas = [];
    if (setasVisiveis) for (const { l, y } of lugarDe.values()) {
      for (const { id, conflito } of l.vinculos || []) {
        const o = lugarDe.get(id);
        if (!o) continue;
        const x1 = x(o.l.fim) + larg(o.l.fim, o.l.fim), x2 = x(l.inicio);
        // quando a sucessora começa antes, a seta volta pela divisa das linhas, sem riscar as barras
        const caminho = x2 > x1 + 0.6 ? `H${x2 - 0.6}` : `H${x1 + 0.6} V${o.y + (y > o.y ? 20 : -20)} H${x2 - 0.6}`;
        pontasSetas.push(`<i style="left:${x2}%;top:${y}px;color:${conflito || (o.l.critica && l.critica) ? 'var(--g-critica)' : '#8b93a7'}"></i>`);
        setas.push(`<path d="M${x1} ${o.y} ${caminho} V${y} H${x2}" class="${conflito ? 'is-conflito' : o.l.critica && l.critica ? 'is-critica' : ''}" vector-effect="non-scaling-stroke"/>`);
      }
    }
    const { cabecalho: marcas, fundo } = regua(primeiro, n, escala, ajuste ? largura / n : ESCALAS[escala][1]), kHoje = D.entre(primeiro, hoje);
    return `${abrir}<div class="qm-g${e.compacto ? ' qg-compacto' : ''}${ajuste ? ' qg-auto' : ''}" data-rolagem-m="gantt:${esc(chave)}:${escala}" data-folgas="${folgas}" data-ini="${primeiro}" data-n="${n}" data-escala="${escala}" style="--linhas:${linhas.length};--g-largura:${ajuste ? 0 : n * ESCALAS[escala][1]}px">
      <div class="qm-g-cab"><span><strong>Tarefa</strong><button type="button" data-g-op="compacto" data-k="gantt-compacto:${esc(chave)}" aria-label="${e.compacto ? 'Mostrar tarefas' : 'Recolher tarefas'}" aria-expanded="${!e.compacto}">${e.compacto ? '›' : '‹'}</button></span><div class="qm-g-regua">${marcas}</div></div>
      <div class="qm-g-corpo"><div class="qm-g-fundo" aria-hidden="true">${folgas || escala === 'mes' ? fundo : ''}${kHoje >= 0 && kHoje < n ? `<b class="qm-g-hoje" style="left:${(100 * (kHoje + 0.5)) / n}%" title="Hoje"></b>` : ''}</div>
        ${setas.length ? `<svg class="qm-g-setas" viewBox="0 0 100 ${linhas.length * ALTURA}" preserveAspectRatio="none" aria-hidden="true">${setas.join('')}</svg><div class="qg-pontas" aria-hidden="true">${pontasSetas.join('')}</div>` : ''}
        ${linhas.join('')}</div></div>
      ${escondidas ? `<p class="qg-nota">E mais ${escondidas} ${escondidas === 1 ? 'tarefa' : 'tarefas'} sem data. Use a busca ou os filtros para encontrá-las.</p>` : ''}
      <p class="qg-nota">Arraste a barra para mudar as datas ou as pontas para esticar${ligar ? '; para vincular, puxe o ponto do fim da barra até outra tarefa' : ''}. No teclado: Alt + ← → move, com Shift muda o fim.${nota}</p>
      ${legenda ? `<p class="qg-legenda">${legenda}</p>` : ''}</div>`;
  }

  // ------------------------------------------------------------ depois de desenhar
  /** Nome que não cabe numa barra curta aparece ao lado dela. Mede tudo antes de mexer em qualquer coisa. */
  function desenhado() {
    for (const g of raiz.querySelectorAll('.qg-auto')) {
      const reg = g.querySelector('.qm-g-regua'), largura = reg.clientWidth;
      if (!largura || Number(g.dataset.medida) === largura) continue;
      g.dataset.medida = largura;
      const n = Number(g.dataset.n), px = largura / n, escala = escalaAuto(px);
      const { cabecalho, fundo } = regua(g.dataset.ini, n, escala, px);
      g.dataset.escala = escala;
      reg.innerHTML = cabecalho;
      const grade = g.querySelector('.qm-g-fundo');
      grade.querySelectorAll('i').forEach(i => i.remove());
      if (escala === 'mes' || g.dataset.folgas === 'true') grade.insertAdjacentHTML('afterbegin', fundo);
    }
    const barras = [...raiz.querySelectorAll('.qm-g-barra')].map((b) => [b, b.querySelector('.qm-g-rotulo')]);
    const posicoes = barras.map(([b, r]) => {
      const fim = b.offsetLeft + b.offsetWidth, sobra = b.parentElement.clientWidth - fim;
      if (!r.textContent || (sobra < 120 && b.offsetWidth >= 110)) return 'dentro';
      return sobra < 120 && b.offsetLeft > sobra ? 'antes' : 'depois';
    });
    barras.forEach(([b, r], k) => {
      const fora = b.nextElementSibling?.matches('.qm-g-fora') ? b.nextElementSibling : null;
      const pos = posicoes[k];
      b.classList.toggle('sem-nome', pos !== 'dentro');
      if (pos === 'dentro') { fora?.remove(); return; }
      const nome = fora || Object.assign(document.createElement('span'), { className: 'qm-g-fora', textContent: r.textContent });
      nome.setAttribute('aria-hidden', 'true');
      nome.style.left = pos === 'antes' ? 'auto' : `calc(${b.style.left} + ${b.style.width})`;
      nome.style.right = pos === 'antes' ? `calc(100% - ${b.style.left} + 6px)` : 'auto';
      nome.classList.toggle('qg-antes', pos === 'antes');
      if (!fora) b.after(nome);
    });
  }
  let medindo = 0;
  window.addEventListener('resize', () => { cancelAnimationFrame(medindo); medindo = requestAnimationFrame(desenhado); });

  // ------------------------------------------------------------ cliques
  raiz.addEventListener('click', (ev) => {
    const casa = ev.target instanceof Element && ev.target.closest('[data-gantt]');
    if (!casa) return;
    const chave = casa.dataset.gantt, e = estado(chave);
    const tarefa = ev.target.closest('[data-g-abrir]');
    if (tarefa) { op.abrir(tarefa.dataset.gAbrir, tarefa); return; }
    const trilho = ev.target.closest('[data-desenhar]');
    if (trilho) {
      const g = trilho.closest('.qm-g'), n = Number(g.dataset.n), id = trilho.dataset.desenhar;
      const dia = diaNoTrilho({ x: ev.clientX, ini: g.dataset.ini, n, px: trilho.clientWidth / n, trilho });
      op.mudar(id, { inicio: dia, fim: dia }, `gantt:${id}`);
      return;
    }
    const b = ev.target.closest('[data-g-op]');
    if (!b) return;
    const { gOp, v } = b.dataset;
    if (gOp === 'hoje') {
      const g = casa.querySelector('.qm-g'), hoje = g?.querySelector('.qm-g-hoje');
      if (hoje) g.scrollTo({ left: hoje.offsetLeft - g.clientWidth / 4, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
      return;
    }
    if (gOp === 'escala') e.escala = v;
    if (gOp === 'soltas') e.soltas = !e.soltas;
    if (gOp === 'recolher') op.recolher(v, chave);
    if (gOp === 'compacto' || gOp === 'ajustes') e[gOp] = !e[gOp];
    op.desenhar({ foco: b.dataset.k });
  });

  // ------------------------------------------------------------ arrastar
  /** O que a mudança grava: mover uma tarefa que só tem prazo muda o prazo; esticá-la cria o cronograma. */
  const aGravar = (l, modo, i, f) => (l.soPrazo && modo === 'mover' ? { prazo: i } : { inicio: i, fim: f });
  function novasDatas(l, modo, n) {
    const { inicio: i, fim: f } = l;
    if (modo === 'inicio') { const novo = D.somar(i, n); return [novo < f ? novo : f, f]; }
    if (modo === 'fim') { const novo = D.somar(f, n); return [i, novo > i ? novo : i]; }
    return D.deslocar(i, f, D.somar(i, n), util);
  }
  const diaNoTrilho = (a) => D.somar(a.ini, Math.max(0, Math.min(a.n - 1, Math.floor((a.x - a.trilho.getBoundingClientRect().left) / a.px))));
  function posicionarBarra(a, el, i, f) {
    const k = D.entre(a.ini, i);
    if (el.matches('.qm-g-marco')) { el.style.left = `${(100 * (k + 0.5)) / a.n}%`; return; }
    el.style.left = `${(100 * k) / a.n}%`;
    el.style.width = `${(100 * (D.entre(i, f) + 1)) / a.n}%`;
  }
  const gesto = window.criarGesto(raiz, {
    pegar(ev) {
      const g = ev.target.closest('.qm-g'), linha = ev.target.closest('.qm-g-linha'), trilho = ev.target.closest('.qm-g-trilho');
      if (!g || !linha || !trilho) return null;
      const ponto = ev.target.closest('[data-ligar]'), barra = ev.target.closest('[data-barra]'), vazio = trilho.matches('[data-desenhar]');
      if (!ponto && !barra && !vazio) return null;
      const n = Number(g.dataset.n), e = estado(g.closest('[data-gantt]').dataset.gantt);
      return {
        area: g, linha, trilho, barra, ponto, n, e, ini: g.dataset.ini, px: trilho.clientWidth / n, rolagem: g.scrollLeft,
        margem: linha.firstElementChild.offsetWidth, l: e.linhas.get(linha.dataset.tarefa),
        modo: ponto ? 'ligar' : vazio ? 'desenhar' : ev.target.closest('[data-alca]')?.dataset.alca || 'mover',
      };
    },
    comecar(a) {
      if (!a.l) return false;
      if (['mover', 'inicio', 'fim'].includes(a.modo) && a.l.fixo) { op.avisar(a.l.fixo); return false; }
      op.fecharPop(false);
      if (a.modo === 'desenhar') {
        a.barra = Object.assign(document.createElement('span'), { className: 'qm-g-barra is-nova' });
        a.trilho.append(a.barra);
        a.x = a.x0;
        a.primeiro = diaNoTrilho(a);
      } else if (a.modo === 'ligar') {
        const corpo = a.linha.parentElement;
        corpo.insertAdjacentHTML('beforeend', '<svg class="qm-g-fio" aria-hidden="true"><path/></svg>');
        a.fio = corpo.lastElementChild;
      } else a.barra.classList.add('is-arrastando');
      return true;
    },
    seguir(a, dizer) {
      if (a.modo === 'ligar') {
        const base = a.fio.getBoundingClientRect(), p = a.ponto.getBoundingClientRect();
        const x1 = p.left + p.width / 2 - base.left, y1 = p.top + p.height / 2 - base.top;
        a.fio.firstElementChild.setAttribute('d', `M${x1} ${y1} L${a.x - base.left} ${a.y - base.top}`);
        const linha = document.elementsFromPoint(a.x, a.y).find((el) => el.matches('.qm-g-linha[data-tarefa]') && a.area.contains(el));
        const outra = linha && linha !== a.linha ? a.e.linhas.get(linha.dataset.tarefa) : null, destino = outra?.url ? null : outra;
        if (a.destino !== destino) {
          a.area.querySelector('.qm-g-linha.is-alvo')?.classList.remove('is-alvo');
          if (destino) linha.classList.add('is-alvo');
          a.destino = destino;
        }
        dizer(destino ? `${destino.nome}` : 'Vincular', destino ? `Começa depois de “${a.l.nome}”` : 'Solte sobre a tarefa que vem depois');
        return;
      }
      const chave = a.modo === 'desenhar' ? diaNoTrilho(a) : Math.round((a.x - a.x0 + a.area.scrollLeft - a.rolagem) / a.px);
      if (chave === a.chave) return;
      a.chave = chave;
      a.novo = a.modo === 'desenhar' ? [a.primeiro, chave].sort() : novasDatas(a.l, a.l.marco ? 'mover' : a.modo, chave);
      posicionarBarra(a, a.barra, ...a.novo);
      dizer(a.l.nome, D.descrever(a.novo[0], a.novo[1], util));
    },
    soltar(a, valeu) {
      a.area.querySelector('.qm-g-linha.is-alvo')?.classList.remove('is-alvo');
      a.fio?.remove();
      if (a.modo === 'ligar') {
        if (valeu && a.destino) op.ligar(a.l.id, a.destino.id);
        return;
      }
      const { inicio, fim } = a.l, [i, f] = a.novo || [inicio, fim];
      if (valeu && (i !== inicio || f !== fim)) {
        a.e.escala ||= a.area.dataset.escala; // quem está ajustando datas não quer ver a régua mudar sozinha
        op.mudar(a.l.id, aGravar(a.l, a.modo, i, f), `gantt:${a.l.id}`);
        return;
      }
      if (a.modo === 'desenhar') { a.barra.remove(); return; }
      a.barra.classList.remove('is-arrastando');
      posicionarBarra(a, a.barra, inicio, fim);
    },
  });
  raiz.addEventListener('keydown', (ev) => {
    const b = ev.target instanceof Element && ev.target.closest('[data-barra]'), n = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
    if (!b || !n || !ev.altKey) return;
    ev.preventDefault();
    const l = estado(b.closest('[data-gantt]').dataset.gantt).linhas.get(b.dataset.barra), modo = ev.shiftKey && !l.marco ? 'fim' : 'mover';
    if (l.fixo) { op.avisar(l.fixo); return; }
    op.mudar(l.id, aGravar(l, modo, ...novasDatas(l, modo, n)), `gantt:${l.id}`);
  });
  return { html, desenhado, arrastando: gesto.ativo };
};
