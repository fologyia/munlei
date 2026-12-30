(() => {
  'use strict';
  const { esc, normal, plural } = window.orbita;
  const el = id => document.getElementById('pe-' + id);
  const { quadros, pessoas, hoje } = JSON.parse(el('dados').textContent);
  const caixas = [...el('quadros').querySelectorAll('input')];
  const nome = id => pessoas[id] || 'Sem responsável';
  const dia = s => s ? s.split('-').reverse().join('/') : '—';
  const somar = (s, n) => new Date(Date.parse(s) + n * 86400000).toISOString().slice(0, 10);
  const segunda = somar(hoje, -((new Date(hoje).getUTCDay() + 6) % 7));
  const tabela = (titulos, linhas) => linhas.length
    ? `<table><thead><tr>${titulos.map(t => `<th scope="col">${t}</th>`).join('')}</tr></thead><tbody>${linhas.join('')}</tbody></table>`
    : '<p>Nenhum resultado nesta seleção.</p>';
  const abertos = t => !t.feito && !t.cancelado;
  const atrasados = t => t.atraso;
  const itens = quadros.flatMap((q, i) => q.itens.map(t => ({
    ...t, i, ate: t.fim || t.inicio || t.prazo, busca: normal([q.nome, t.nome, t.codigo, nome(t.pessoa), t.disciplina].join(' ')),
  })));
  const disciplinas = [...new Set(itens.map(t => t.disciplina).filter(Boolean))].sort();
  for (const d of disciplinas) el('disc').add(new Option(d, d));
  el('disc').add(new Option('Sem disciplina', '-'));
  let deslocamento = 0, filtrados = [], exibidos = [], recortes = [];
  function botao(titulo, lista, html, classe = '', estilo = '') {
    const id = recortes.push({titulo, lista}) - 1;
    return `<button data-recorte="${id}" class="${classe}" style="${estilo}" aria-label="${esc(titulo)} · ${lista.length}">${html}</button>`;
  }
  function panorama(q, lista) {
    const ativos = lista.filter(t => !t.cancelado);
    const total = ativos.length, feitos = ativos.filter(t => t.feito).length;
    const atraso = lista.filter(atrasados).length;
    const datas = ativos.flatMap(t => [t.inicio, t.ate]).filter(Boolean).sort();
    const pct = total ? Math.round(100 * feitos / total) : 0;
    const cor = !total ? '' : atraso ? 'vermelho' : feitos === total ? 'verde' : 'azul';
    const rotulo = !total ? (lista.length ? 'Cancelado' : 'Sem itens') : atraso ? `${atraso} em atraso` : feitos === total ? 'Concluído' : 'Em aberto';
    return `<tr><td><a href="${esc(q.url)}">${esc(q.nome)}</a><small>${q.os ? plural(lista.length,'projeto','projetos') : plural(lista.length,'tarefa','tarefas')}</small></td>
      <td><span class="pe-tag ${cor}">${rotulo}</span></td>
      <td>${total ? `<div class="pe-barra"><progress max="${total}" value="${feitos}"></progress>${pct}% <small>${feitos}/${total}</small></div>` : '—'}</td>
      <td>${datas.length ? dia(datas[0]) + ' – ' + dia(datas.at(-1)) : '—'}</td>
      <td>${botao(q.nome, lista, 'Ver itens')}</td></tr>`;
  }
  function carga(lista) {
    const semanas = Array.from({length: 5}, (_, i) => somar(segunda, (deslocamento + i) * 7));
    const colunas = semanas.map(s => [dia(s).slice(0,5), t => t.ate >= s && (t.inicio || t.ate) <= somar(s, 6)]);
    colunas.push(['Sem data', t => !t.ate], ['Total aberto', () => true]);
    const grupos = new Map();
    for (const t of lista) {
      if (!grupos.has(t.pessoa)) grupos.set(t.pessoa, []);
      grupos.get(t.pessoa).push(t);
    }
    const linhas = [...grupos].sort((a,b) => b[1].length - a[1].length)
      .map(([id, ts]) => [nome(id), colunas.map(([,teste]) => ts.filter(teste))]);
    const max = Math.max(1, ...linhas.flatMap(([,celulas]) => celulas.slice(0,5).map(c => c.length)));
    const titulos = colunas.map(([titulo],i) => semanas[i]
      ? `<span title="${dia(semanas[i])} a ${dia(somar(semanas[i],6))}" class="${semanas[i] === segunda ? 'pe-hoje' : ''}">${titulo}</span>` : titulo);
    el('carga').innerHTML = tabela(['Semana de', ...titulos], linhas.map(([p, celulas]) =>
      `<tr><th scope="row">${esc(p)}</th>${celulas.map((ts,i) => {
        const titulo = p + ' · ' + (semanas[i] ? 'Semana de ' + dia(semanas[i]) : colunas[i][0]);
        return `<td>${ts.length ? botao(titulo, ts, ts.length, semanas[i] ? 'pe-bolha' : '', '--peso:' + (ts.length / max)) : '—'}</td>`;
      }).join('')}</tr>`));
  }
  function detalhes(lista, titulo) {
    exibidos = [...lista].sort((a,b) => Number(abertos(b)) - Number(abertos(a)) || Number(b.atraso) - Number(a.atraso)
      || (a.prazo || a.fim || 'z').localeCompare(b.prazo || b.fim || 'z'));
    el('detalhe').querySelector('h2').textContent = `${titulo} · ${lista.length}`;
    el('lista').scrollTop = 0;
    el('voltar').hidden = lista === filtrados;
    el('exportar').disabled = !lista.length;
    el('lista').innerHTML = tabela(['Projeto ou tarefa','Responsável','Status','Prazo','Previsão'], exibidos.map(t =>
      `<tr><td><a href="${esc(t.url)}">${esc(t.nome)}</a><small>${esc([quadros[t.i].nome,t.codigo,t.disciplina].filter(Boolean).join(' · '))}</small></td>
      <td>${esc(nome(t.pessoa))}</td><td>${esc(t.status)}</td><td class="${t.atraso ? 'pe-atraso' : ''}">${dia(t.prazo)}</td><td>${dia(t.fim)}</td></tr>`));
  }
  function desenhar() {
    recortes = [];
    const q = normal(el('busca').value.trim()), p = el('pessoa').value, d = el('disc').value;
    const n = caixas.filter(c => c.checked).length;
    el('selecao').textContent = plural(n, 'quadro', 'quadros') + ' ▾';
    filtrados = itens.filter(t => caixas[t.i].checked && (!p || p === (t.pessoa || '-'))
      && (!d || d === (t.disciplina || '-')) && t.busca.includes(q));
    const abertas = filtrados.filter(abertos);
    const cards = [['Projetos de OS',filtrados.filter(t => quadros[t.i].os),'#0073ea'],
      ['Outras tarefas',filtrados.filter(t => !quadros[t.i].os),'#9551ce'],
      ['Itens abertos',abertas,'#008471'],['Em atraso',abertas.filter(atrasados),'#d72e52']];
    el('indicadores').innerHTML = cards.map(([titulo,lista,cor]) =>
      botao(titulo,lista,`${titulo}<strong>${lista.length}</strong>`,'pe-card','--cor:'+cor)).join('');
    el('panorama').innerHTML = tabela(['Quadro','Situação','Conclusão','Período',''],quadros.flatMap((quadro,i) => {
      const lista = filtrados.filter(t => t.i === i);
      return caixas[i].checked && (lista.length || !(q || p || d)) ? [panorama(quadro,lista)] : [];
    }));
    carga(abertas);
    detalhes(filtrados, 'Todos os itens');
  }
  const menu = el('selecao').parentElement;
  document.addEventListener('click', ev => {
    if (!menu.contains(ev.target)) menu.open = false;
    const b = ev.target.closest('[data-recorte],[data-passo]');
    if (!b) return;
    if (b.hasAttribute('data-passo')) {
      const passo = Number(b.dataset.passo);
      deslocamento = passo ? deslocamento + passo : 0;
      desenhar();
    } else {
      const {lista,titulo} = recortes[b.dataset.recorte];
      detalhes(lista,titulo);
      el('detalhe').focus({preventScroll:true});
      el('detalhe').scrollIntoView({block:'start'});
    }
  });
  menu.onkeydown = e => { if (e.key === 'Escape') { menu.open = false; el('selecao').focus(); } };
  el('voltar').onclick = () => detalhes(filtrados,'Todos os itens');
  el('busca').oninput = el('quadros').onchange = el('pessoa').onchange = el('disc').onchange = desenhar;
  el('todos').onclick = () => { caixas.forEach(c => c.checked = true); desenhar(); };
  el('limpar').onclick = () => {
    for (const id of ['busca','pessoa','disc']) el(id).value = '';
    deslocamento = 0;
    el('todos').click();
  };
  el('exportar').onclick = () => {
    const linhas = [['Quadro','Nome','Código','Responsável','Disciplina','Status','Início','Prazo','Previsão','Atraso'],
      ...exibidos.map(t => [quadros[t.i].nome,t.nome,t.codigo,nome(t.pessoa),t.disciplina,t.status,dia(t.inicio),dia(t.prazo),dia(t.fim),t.atraso?'Sim':'Não'])];
    const celula = s => '"' + (/^\s*[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"','""') + '"';
    const csv = linhas.map(l => l.map(celula).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\uFEFF',csv], {type:'text/csv;charset=utf-8'}));
    a.download = 'todos-os-projetos.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  desenhar();
})();
