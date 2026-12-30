/* Carteira e Minhas atividades: filtros por chips sem recarregar, busca, ordenação por coluna,
   grupos recolhíveis, status editável na linha (Minhas atividades) e painel lateral do projeto (Carteira). */
(() => {
  const raiz = document.querySelector('[data-carteira],[data-atividades]');
  if (!raiz) return;
  const carteira = raiz.matches('[data-carteira]');
  const pessoais = raiz.querySelector('[data-carteiras]');
  const $$ = (s, el = raiz) => [...el.querySelectorAll(s)];
  const csrf = () => document.querySelector('[name=csrfmiddlewaretoken]')?.value || '';
  const filtros = {};
  for (const b of $$('[data-chip][aria-pressed=true]')) filtros[b.dataset.chip] = b.dataset.valor;
  for (const s of $$('[data-chip-select]')) filtros[s.dataset.chipSelect] = s.value;
  let busca = '';

  const normal = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function passa(tr) {
    if (busca && !normal(tr.dataset.texto || '').includes(busca)) return false;
    if (!carteira) return (tr.dataset.filtros || '').split(' ').includes(filtros.filtro || 'abertas');
    if (filtros.saude && tr.dataset.saude !== filtros.saude) return false;
    const filtrandoProjeto = filtros.prioridade || filtros.estado;
    const est = tr.dataset.estado, pri = tr.dataset.prioridade;
    if (!est) return tr.dataset.tipo === 'projeto' || !filtrandoProjeto; // quadro sem projeto
    if (filtros.estado ? est !== filtros.estado : est === 'arquivado') return false;
    return !filtros.prioridade || pri === filtros.prioridade;
  }
  function aplicar() {
    if (pessoais) return;
    let visiveis = 0;
    for (const tr of $$('[data-linha]')) {
      tr.hidden = !passa(tr);
      if (!tr.hidden) visiveis++;
    }
    for (const g of $$('[data-grupo]')) {
      const linhas = $$('[data-linha]', g), n = linhas.filter((l) => !l.hidden).length;
      const c = g.querySelector('[data-contador]');
      if (c) c.textContent = `${n} ${n === 1 ? 'item' : 'itens'}`;
      g.classList.toggle('is-vazio', !n && linhas.length > 0);
      if (!carteira) g.hidden = !n;
    }
    const vazio = raiz.querySelector('[data-vazio]');
    if (vazio) vazio.hidden = carteira ? $$('[data-linha][data-tipo=quadro]').some((l) => !l.hidden) : visiveis > 0;
    // contagens nos chips de Minhas atividades
    for (const n of $$('[data-n]')) n.textContent = $$('[data-linha]').filter((tr) => (tr.dataset.filtros || '').split(' ').includes(n.dataset.n)).length;
    const url = new URL(location.href);
    for (const [k, v] of Object.entries(filtros)) v ? url.searchParams.set(k, v) : url.searchParams.delete(k);
    history.replaceState(null, '', url);
  }

  raiz.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-chip]');
    if (chip) {
      const chave = chip.dataset.chip;
      const valor = chip.getAttribute('aria-pressed') === 'true' && chip.classList.contains('cx-saude-card') ? '' : chip.dataset.valor;
      filtros[chave] = valor;
      for (const b of $$(`[data-chip="${chave}"]`)) b.setAttribute('aria-pressed', String(b.dataset.valor === valor));
      aplicar();
      return;
    }
    const recolher = e.target.closest('[data-recolher]');
    if (recolher) {
      const aberto = recolher.getAttribute('aria-expanded') !== 'false';
      recolher.setAttribute('aria-expanded', String(!aberto));
      recolher.closest('[data-grupo]').classList.toggle('is-recolhido', aberto);
      return;
    }
    const th = e.target.closest('th[data-ordem]');
    if (th) return ordenar(th);
    const st = e.target.closest('[data-mudar-status]');
    if (st) return menuStatus(st);
    const menu = document.querySelector('.cx-novo[open]'), painel = e.target.closest('[data-painel]');
    if (menu && (painel || !menu.contains(e.target))) menu.removeAttribute('open');
    if (painel) abrirPainel(painel.dataset.painel, painel);
  });
  raiz.addEventListener('change', (e) => {
    const s = e.target.closest('[data-chip-select]');
    if (s) { filtros[s.dataset.chipSelect] = s.value; aplicar(); }
  });
  raiz.querySelector('[data-busca]')?.addEventListener('input', (e) => { busca = normal(e.target.value.trim()); aplicar(); });

  // ------------------------------------------------------------ ordenação
  function ordenar(th) {
    const tabela = th.closest('table'), corpo = tabela.tBodies[0];
    const i = [...th.parentNode.children].indexOf(th);
    const sentido = th.getAttribute('aria-sort') === 'ascending' ? -1 : 1;
    for (const x of th.parentNode.children) x.removeAttribute('aria-sort');
    th.setAttribute('aria-sort', sentido === 1 ? 'ascending' : 'descending');
    const valor = (tr) => { const c = tr.children[i]; return c.dataset.v ?? c.textContent.trim(); };
    const num = th.dataset.ordem === 'num';
    const linhas = [...corpo.rows].sort((a, b) => {
      const va = valor(a), vb = valor(b);
      return sentido * (num ? Number(va) - Number(vb) : va.localeCompare(vb, 'pt-BR', { numeric: true }));
    });
    corpo.append(...linhas);
  }

  // ------------------------------------------------------------ status na linha
  const STATUS = [['nao', 'Não iniciado'], ['andamento', 'Em andamento'], ['verificacao', 'Em verificação'],
    ['aprovacao', 'Em aprovação'], ['correcao', 'Em correção'], ['parado', 'Parado'], ['feito', 'Feito'], ['cancelado', 'Cancelado']];
  let menu = null;
  function fecharMenu() { menu?.remove(); menu = null; }
  document.addEventListener('click', (e) => { if (menu && !menu.contains(e.target) && !e.target.closest('[data-mudar-status]')) fecharMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu) { const b = menu.alvo; fecharMenu(); b.focus(); } });
  function menuStatus(botao) {
    if (menu?.alvo === botao) return fecharMenu();
    fecharMenu();
    menu = document.createElement('div');
    menu.className = 'cx-menu';
    menu.setAttribute('role', 'menu');
    menu.alvo = botao;
    menu.innerHTML = STATUS.map(([v, n]) => `<button type="button" role="menuitem" data-status="${v}"${v === botao.dataset.atual ? ' aria-current="true"' : ''}>${n}</button>`).join('');
    const r = botao.getBoundingClientRect();
    menu.style.left = `${r.left + scrollX}px`;
    menu.style.minWidth = `${r.width}px`;
    document.body.append(menu);
    // sem espaço embaixo, sobe o bastante para caber inteiro na tela
    menu.style.top = `${Math.max(8, Math.min(r.bottom + 4, innerHeight - menu.offsetHeight - 8)) + scrollY}px`;
    menu.querySelector('button').focus();
    menu.addEventListener('click', (e) => {
      const b = e.target.closest('[data-status]');
      if (b) { fecharMenu(); mudarStatus(botao, b.dataset.status); }
    });
  }
  async function mudarStatus(botao, valor) {
    const antes = botao.dataset.atual;
    if (valor === antes) return;
    const celula = botao.closest('td'), nome = STATUS.find(([v]) => v === valor)[1];
    celula.dataset.status = valor; botao.textContent = nome; celula.classList.add('is-salvando');
    try {
      const r = await fetch(botao.dataset.api, {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf() },
        body: JSON.stringify({ revisao: Number(botao.dataset.revisao), operacao: crypto.randomUUID(),
          operacoes: [{ tipo: 'campo', tarefa: botao.dataset.tarefa, campo: 'status', antes, valor }] }),
      });
      const dados = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(r.status === 409 ? 'A tarefa mudou no quadro. Atualize a página.' : dados.erro || 'Não foi possível salvar.');
      for (const b of $$(`[data-mudar-status][data-quadro="${botao.dataset.quadro}"]`)) b.dataset.revisao = dados.revisao;
      botao.dataset.atual = valor;
      botao.setAttribute('aria-label', `Status de ${botao.closest('tr').querySelector('th').textContent.trim()}: ${nome}. Alterar`);
      if (valor === 'feito' || valor === 'cancelado') {
        const tr = botao.closest('tr');
        tr.classList.add('is-concluida');
        setTimeout(() => { tr.dataset.filtros = ''; aplicar(); }, 900);
      } else {
        const tr = botao.closest('tr'), f = new Set((tr.dataset.filtros || '').split(' ').filter(Boolean));
        valor === 'parado' ? f.add('bloqueadas') : f.delete('bloqueadas');
        tr.dataset.filtros = [...f].join(' ');
        aplicar();
      }
      avisar(`Status alterado para ${nome}.`);
    } catch (erro) {
      celula.dataset.status = antes; botao.textContent = STATUS.find(([v]) => v === antes)[1];
      avisar(erro.message, true);
    } finally {
      celula.classList.remove('is-salvando');
    }
  }
  const avisar = (texto, erro = false) => window.orbita.avisar(texto, { erro });

  // ------------------------------------------------------------ janela do projeto
  const dialogo = document.querySelector('[data-painel-lateral]');
  let origem = null;
  async function abrirPainel(url, gatilho) {
    if (!dialogo) return;
    origem = gatilho;
    const corpo = dialogo.querySelector('[data-painel-corpo]');
    corpo.innerHTML = '<p class="cx-mudo">Carregando…</p>';
    if (!dialogo.open) dialogo.showModal();
    const r = await fetch(url, { headers: { 'X-Orbita-Painel': '1' }, credentials: 'same-origin' });
    mostrar(await r.text());
  }
  function mostrar(html) {
    const corpo = dialogo.querySelector('[data-painel-corpo]');
    corpo.innerHTML = html;
    const titulo = corpo.querySelector('[data-painel-titulo]')?.dataset.painelTitulo;
    if (titulo) dialogo.querySelector('h2').textContent = titulo;
    (corpo.querySelector('[aria-invalid=true],.errorlist + * input, input:not([type=hidden])') || dialogo.querySelector('[data-fechar]')).focus();
  }
  dialogo?.addEventListener('click', (e) => {
    if (e.target.closest('[data-fechar]')) dialogo.close();
  });
  dialogo?.addEventListener('close', () => { origem?.focus?.(); });
  dialogo?.addEventListener('submit', async (e) => {
    const form = e.target.closest('[data-painel-form]');
    if (!form) return;
    e.preventDefault();
    const dados = new FormData(form);
    if (e.submitter?.name) dados.set(e.submitter.name, e.submitter.value);
    e.submitter && (e.submitter.disabled = true);
    const r = await fetch(form.action, { method: 'POST', body: dados, credentials: 'same-origin', headers: { 'X-Orbita-Painel': '1' } });
    if ((r.headers.get('content-type') || '').includes('json')) {
      const res = await r.json();
      await atualizarTabelas();
      avisar('Projeto salvo.');
      const r2 = await fetch(res.url, { headers: { 'X-Orbita-Painel': '1' }, credentials: 'same-origin' });
      mostrar(await r2.text());
    } else {
      mostrar(await r.text());
    }
  });
  async function atualizarTabelas() {
    const html = await fetch(location.href, { credentials: 'same-origin' }).then((r) => r.text());
    const nova = new DOMParser().parseFromString(html, 'text/html').querySelector('[data-carteira]');
    if (!nova) return;
    if (pessoais) {
      window.iniciarCarteiras(pessoais, JSON.parse(nova.querySelector('#ct-dados').textContent));
      return;
    }
    for (const sel of ['.cx-resumo', '.cx-barra']) raiz.querySelector(sel)?.replaceWith(nova.querySelector(sel));
    $$('[data-grupo]').forEach((g) => g.remove());
    const ancora = raiz.querySelector('.cx-barra');
    ancora.after(...nova.querySelectorAll('[data-grupo]'));
    raiz.dataset.total = nova.dataset.total;
    aplicar();
  }

  if (pessoais) window.iniciarCarteiras(pessoais, JSON.parse(pessoais.querySelector('#ct-dados').textContent));
  aplicar();
  if (raiz.dataset.abrir) abrirPainel(raiz.dataset.abrir, null);
  const u = new URL(location.href);
  if (u.searchParams.has('projeto') || u.searchParams.has('novo')) { u.searchParams.delete('projeto'); u.searchParams.delete('novo'); history.replaceState(null, '', u); }
})();
