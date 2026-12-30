/* Cada OS principal conta uma vez: na carteira do primeiro responsável ou na do coordenador (data-carteiras diz qual). */
window.iniciarCarteiras = function (raiz, { itens, pessoas, disciplinas, edita }) {
  const { esc, normal, plural, pedir, avisar, avatar, corDaPessoa } = window.orbita;
  const lista = raiz.querySelector('.ct-lista'), resumo = raiz.querySelector('.ct-resumo');
  const campos = Object.fromEntries([...raiz.querySelectorAll('[data-ct]')].map(c => [c.dataset.ct, c]));
  const situacoes = { todos: 'Projetos', aberto: 'Abertos', travado: 'Travados', feito: 'Concluídos', cancelado: 'Cancelados' };
  const cores = ['#0073ea', '#e58b12', '#00a87c', '#9856c9', '#df4677', '#008799', '#6067bd'];
  const cor = d => cores[disciplinas.indexOf(d)] || (d ? '#755ec2' : '#a5abbc');
  const opcoes = (valores, atual) => valores.map(([v, nome]) =>
    `<option value="${esc(v)}"${v === atual ? ' selected' : ''}>${esc(nome)}</option>`).join('');
  const eixo = raiz.dataset.carteiras === 'coordenador' ? 'coordenador' : 'pessoa', porCoordenador = eixo === 'coordenador';
  const pessoaDe = id => pessoas[id] || 'Sem responsável';
  const nomeDe = id => porCoordenador ? id || 'Sem coordenador' : pessoaDe(id);
  const textoBusca = i => normal([i.nome, i.codigo, i.origem, pessoaDe(i.pessoa), i.coordenador, i.disciplina, i.travado?.texto].join(' '));
  const ordem = (a, b) => a.localeCompare(b, 'pt-BR', { numeric: true });
  const chaves = [...new Set(itens.map(i => i[eixo]))].sort((a, b) => ordem(nomeDe(a), nomeDe(b)));
  const responsaveis = [...new Set(itens.map(i => i.pessoa))].sort((a, b) => ordem(pessoaDe(a), pessoaDe(b)));
  const todas = [...new Set([...disciplinas, ...itens.map(i => i.disciplina).filter(Boolean)])];
  campos.pessoa.innerHTML = opcoes([['', 'Todas as pessoas'], ...responsaveis.map(p => [p || '-', pessoaDe(p)])]);
  if (campos.coordenador) campos.coordenador.innerHTML = opcoes([['', 'Todos os coordenadores'], ...chaves.map(c => [c || '-', nomeDe(c)])]);
  campos.disciplina.innerHTML = opcoes([['', 'Todas as disciplinas'], ['-', 'A definir'], ...todas.map(d => [d, d])]);
  const url = new URL(location.href);
  for (const [k, c] of Object.entries(campos)) c.value = url.searchParams.get(k) || '';
  let situacao = url.searchParams.get('situacao');
  if (!Object.hasOwn(situacoes, situacao)) situacao = 'todos';
  const abertas = new Set();
  const projetos = n => plural(n, 'projeto', 'projetos');
  const naSituacao = (i, s) => s === 'todos' || (s === 'travado' ? !!i.travado : i.situacao === s);
  const contar = (linhas, s) => linhas.filter(i => naSituacao(i, s)).length;
  const cadeado = '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4.5" y="9" width="11" height="8" rx="1.5"/><path d="M7 9V6.5a3 3 0 0 1 6 0V9"/></svg>';
  const semAcento = nome => normal(nome).trim();
  const porNome = new Map(Object.entries(pessoas).map(([id, nome]) => [semAcento(nome), id]));
  /** O círculo da pessoa, com a cor que ela tem nas outras telas. Coordenador é um texto: vale a pessoa de mesmo nome, se houver. */
  function rosto(id, nome) {
    if (!id) return '<span class="orb-sem-pessoa" style="width:32px;height:32px" aria-hidden="true"><svg class="orb-icone" viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="3.6"/><path d="M5 19.5a7 7 0 0 1 14 0"/></svg></span>';
    const palavras = nome.trim().split(/\s+/), dono = porCoordenador ? porNome.get(semAcento(nome)) : id;
    const cor = dono ? corDaPessoa(dono) : 'abcdef'[[...semAcento(nome)].reduce((n, l) => (n * 31 + l.codePointAt(0)) % 9973, 0) % 6];
    return avatar({ avatar: cor, iniciais: [palavras[0], ...palavras.slice(1).slice(-1)].map(p => p[0]).join('').toUpperCase() }, 32);
  }
  itens.forEach((i, n) => {
    i.n = n;
    i.busca = textoBusca(i);
  });

  function distribuicao(linhas) {
    const porDisciplina = new Map();
    for (const i of linhas) porDisciplina.set(i.disciplina, (porDisciplina.get(i.disciplina) || 0) + 1);
    return [...porDisciplina].sort((a, b) => b[1] - a[1]).map(([d, n]) =>
      `<span class="ct-etiqueta" style="--tom:${cor(d)}">${esc(d || 'A definir')} <b>${n}</b></span>`).join('');
  }
  function linha(i) {
    const nome = esc(i.nome), d = i.disciplina;
    const abrir = i.quadro ? `<a href="${esc(i.url)}">${nome}</a>`
      : `<button type="button" data-painel="${esc(i.url)}">${nome}</button>`;
    const controle = edita && i.quadro;
    const op = [['', 'A definir'], ...disciplinas.map(d => [d, d])];
    if (d && !disciplinas.includes(d)) op.push([d, d]);
    return `<div class="ct-linha">
      <span>${controle ? `<input type="checkbox" data-marcar="${i.n}" aria-label="Selecionar ${nome}">` : ''}</span>
      <div class="ct-projeto">${abrir}<small>${esc([i.codigo, porCoordenador && pessoaDe(i.pessoa), i.origem].filter(Boolean).join(' · '))}</small>${i.travado?.texto ? `<span class="ct-trava">${cadeado}<span><span class="sr-only">Travado: </span>${esc(i.travado.texto)}</span></span>` : ''}</div>
      <span class="ct-campo" style="--tom:${cor(d)}">${controle
        ? `<select data-definir="${i.n}" aria-label="Disciplina predominante de ${nome}">${opcoes(op, d)}</select>`
        : esc(d || 'A definir')}</span>
      <span class="ct-estado" data-situacao="${i.situacao}">${esc(i.status)}</span>
      <span class="ct-fim"${i.atrasado ? ' data-atrasado title="Atrasado"' : ''}>${i.prazo ? esc(i.prazo.split('-').reverse().join('/')) : '—'}</span>
    </div>`;
  }
  const relatorio = nome => porCoordenador ? `<a class="orb-link ct-relatorio" href="${esc(raiz.dataset.relatorio)}?coordenador=${encodeURIComponent(nome || '-')}">Relatório ${nome ? 'deste coordenador' : 'dos sem coordenador'}</a>` : '';
  function detalhes(linhas) {
    return `${relatorio(linhas[0].coordenador)}<div class="ct-acoes" hidden></div>
      <div class="ct-linha ct-cab"><span></span><span>Projeto</span><span>Disciplina predominante</span><span>Situação</span><span>Previsão</span></div>
      ${linhas.map(linha).join('')}`;
  }
  function desenhar() {
    const q = normal(campos.busca.value.trim()), p = campos.pessoa.value, d = campos.disciplina.value, c = campos.coordenador?.value || '';
    const base = itens.filter(i => (!p || p === (i.pessoa || '-')) && (!c || c === (i.coordenador || '-')) && (!d || d === (i.disciplina || '-')) && i.busca.includes(q));
    resumo.innerHTML = Object.entries(situacoes).map(([s, nome]) =>
      `<button type="button" data-situacao="${s}" aria-pressed="${s === situacao}"><b>${contar(base, s)}</b> ${nome}</button>`).join('');
    const grupos = new Map();
    for (const i of base) {
      if (!naSituacao(i, situacao)) continue;
      if (!grupos.has(i[eixo])) grupos.set(i[eixo], []);
      grupos.get(i[eixo]).push(i);
    }
    const filas = [...grupos].sort(([a, x], [b, y]) => y.length - x.length || ordem(nomeDe(a), nomeDe(b)));
    lista.innerHTML = filas.length ? `<div class="ct-titulos"><span>${porCoordenador ? 'Coordenador' : 'Responsável'}</span><span>Projetos</span><span>Disciplinas predominantes</span><span>Em aberto</span></div>` :
      `<p class="cx-vazio">${itens.length ? 'Nenhum projeto corresponde aos filtros.' : 'Cadastre um projeto ou use um quadro do tipo Carteira de OS.'}</p>`;
    for (const [id, linhas] of filas) {
      const atrasados = linhas.filter(i => i.atrasado).length, travados = contar(linhas, 'travado');
      const nome = nomeDe(id), grupo = document.createElement('details');
      linhas.sort((a, b) => Number(a.situacao !== 'aberto') - Number(b.situacao !== 'aberto') || ordem(a.nome, b.nome));
      grupo.innerHTML = `<summary><span class="ct-pessoa">${rosto(id, nome)}${esc(nome)}</span>
        <span class="ct-volume"><b>${linhas.length}</b><span><i style="width:${100 * linhas.length / filas[0][1].length}%"></i></span></span>
        <span class="ct-mix">${distribuicao(linhas)}</span><span class="ct-abertos">${contar(linhas, 'aberto')}${atrasados ? `<small>${plural(atrasados, 'atrasado', 'atrasados')}</small>` : ''}${travados ? `<small>${plural(travados, 'travado', 'travados')}</small>` : ''}</span></summary>
        <div class="ct-projetos"></div>`;
      const corpo = grupo.lastElementChild;
      grupo.open = abertas.has(id) || !!(porCoordenador ? c : p) || !!q;
      if (grupo.open) corpo.innerHTML = detalhes(linhas);
      grupo.ontoggle = () => {
        if (grupo.open && !corpo.hasChildNodes()) corpo.innerHTML = detalhes(linhas);
        if (grupo.open) abertas.add(id); else abertas.delete(id);
      };
      lista.append(grupo);
    }
    raiz.querySelector('[data-limpar]').hidden = !(q || p || c || d || situacao !== 'todos');
    const endereco = new URL(location.href);
    for (const [k, c] of Object.entries(campos)) c.value ? endereco.searchParams.set(k, c.value) : endereco.searchParams.delete(k);
    if (situacao === 'todos') endereco.searchParams.delete('situacao'); else endereco.searchParams.set('situacao', situacao);
    history.replaceState(null, '', endereco);
  }
  const marcadas = grupo => [...grupo.querySelectorAll('[data-marcar]:checked')].map(c => itens[c.dataset.marcar]);
  async function gravar(linhas, valor) {
    const mudam = linhas.filter(i => i.disciplina !== valor);
    if (!mudam.length) return;
    const api = mudam[0].api;
    raiz.inert = true;
    try {
      await pedir(api, { valor, antes: Object.fromEntries(mudam.map(i => [i.id, i.disciplina])) });
      for (const i of mudam) {
        i.disciplina = valor;
        i.busca = textoBusca(i);
      }
      avisar(`Disciplina atualizada em ${projetos(mudam.length)}.`);
    } catch (erro) {
      avisar(erro.message, { erro: true });
    } finally {
      raiz.inert = false;
      desenhar();
    }
  }
  raiz.onclick = e => {
    const b = e.target.closest('button[data-situacao]');
    if (b) situacao = b.dataset.situacao;
    else if (e.target.closest('[data-limpar]')) {
      for (const c of Object.values(campos)) c.value = '';
      situacao = 'todos';
      abertas.clear();
    } else return;
    desenhar();
  };
  campos.busca.oninput = desenhar;
  raiz.onchange = e => {
    const c = e.target;
    if (c.matches('select[data-ct]')) return desenhar();
    if (c.matches('[data-definir]')) return gravar([itens[c.dataset.definir]], c.value);
    const grupo = c.closest('details');
    if (!grupo) return;
    if (c.matches('[data-lote]')) return gravar(marcadas(grupo), c.value);
    if (c.matches('[data-marcar]')) {
      const selecao = marcadas(grupo), acoes = grupo.querySelector('.ct-acoes');
      acoes.hidden = !selecao.length;
      for (const caixa of grupo.querySelectorAll('[data-marcar]')) {
        caixa.disabled = !!selecao.length && itens[caixa.dataset.marcar].quadro !== selecao[0].quadro;
      }
      acoes.innerHTML = `<strong>${projetos(selecao.length)}</strong>
        <select data-lote aria-label="Disciplina dos projetos selecionados"><option selected disabled>Definir disciplina</option>
        ${opcoes([['', 'A definir'], ...disciplinas.map(d => [d, d])])}</select>`;
    }
  };
  desenhar();
};
