/* Ligações com outros quadros da equipe: colunas "Conectar tarefas" (itens) e "Espelhar coluna" (reflexo).

   A célula de itens guarda os ids das tarefas do outro quadro, separados por vírgula. O reflexo não guarda nada: lê a
   coluna escolhida nas tarefas conectadas. Os dados do outro quadro chegam por /colunas/ (orbita/conexoes.py). */
window.criarConexoes = function (ctx, api) {
  'use strict';
  const { esc, ico, dados, anunciar, abrirPop, fecharPop, normalizar } = ctx;
  const avisar = ctx.avisar || anunciar;
  const painel = document.getElementById('qd-compartilhado');
  const X = window.orbitaColunas;
  const TIPOS = window.criarConexoes.TIPOS;
  // o que dá para espelhar: colunas com valor gravado na tarefa (as calculadas dependem do quadro inteiro)
  const ESPELHAVEIS = ['pessoa', 'status', 'prazo', 'crono', 'texto', 'numero', 'lista', 'prioridade', 'check', 'link', 'longo', 'tags', 'semana', 'avanco', 'peso', 'hh', 'conclusao',
    'cronometro', 'avaliacao', 'telefone', 'email', 'hora', 'local', 'cor', 'pais', 'fuso'];
  const NUMERICAS = ['numero', 'avanco', 'peso', 'hh', 'cronometro', 'avaliacao'];
  const LIMITE = 100; // tarefas conectadas por célula
  const nomesLidos = new Map(); // quadro → Map(id → nome), do que já foi listado para escolher

  const idsDe = (v) => [...new Set(String(v || '').split(',').filter(Boolean))];
  const quadroDe = (c) => api.remotos()?.conexoes?.[c.quadro] || null;
  const nomeQuadro = (id) => api.quadros.find((q) => q.id === id)?.documento__titulo || '';
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

  /** As tarefas conectadas: { id, nome, tarefa, url }; `tarefa` é null enquanto os dados não chegam, ou se ela saiu de lá. */
  function ligadas(c, t) {
    const q = quadroDe(c), porId = new Map(q?.tarefas.map((x) => [x.id, x]));
    return idsDe(api.valor(c, t)).map((id) => {
      const tarefa = porId.get(id) || null;
      return { id, tarefa, nome: tarefa?.nome || nomesLidos.get(c.quadro)?.get(id) || (q ? 'Tarefa removida' : 'Carregando…'), url: q && tarefa ? `${q.url}?tarefa=${encodeURIComponent(id)}&aba=campos` : '' };
    });
  }
  function colunaDeFora(c, t) {
    const conexao = api.coluna(c.conexao), q = conexao?.tipo === 'itens' && quadroDe(conexao);
    if (!q) return { conexao };
    const nativas = { status: 'Status', pessoa: 'Responsável', prazo: 'Prazo', crono: 'Cronograma' };
    const origem = q.colunas.find((x) => x.id === c.origem) || (nativas[c.origem] && { id: c.origem, tipo: c.origem, nome: nativas[c.origem] });
    return { conexao, q, origem: origem && ESPELHAVEIS.includes(origem.tipo) ? origem : null, tarefas: t ? ligadas(conexao, t).map((x) => x.tarefa).filter(Boolean) : [] };
  }
  /** Valor da coluna de outro quadro, lido direto da tarefa dele. */
  function valorDeFora(c, t) {
    switch (c.tipo) {
      case 'avanco': return t.status === 'cancelado' ? '' : t.status === 'feito' ? '100' : String(t.avanco ?? (t.status === 'nao' ? 0 : ''));
      case 'peso': case 'hh': return String(t[c.tipo] ?? '');
      case 'conclusao': return t.status === 'feito' ? t.conclusao || '' : '';
      case 'status': return c.id === 'status' ? t.campos?.status || t.status : t.campos?.[c.id] || '';
      case 'pessoa': return c.id === 'pessoa' ? (t.pessoas?.length ? t.pessoas : [t.pessoa]).filter(Boolean).join(',') : t.campos?.[c.id] || '';
      case 'crono': return c.id === 'crono' ? (t.inicio ? `${t.inicio}/${t.fim}` : '') : t.campos?.[c.id] || '';
      case 'prazo': return c.id === 'prazo' ? t.prazo : t.campos?.[c.id] || '';
      default: return t.campos?.[c.id] || '';
    }
  }
  function numeroDeFora(c, t) {
    const v = valorDeFora(c, t), n = api.numeroExtra(c, v);
    if (n !== undefined) return n;
    return v !== '' && NUMERICAS.includes(c.tipo) && Number.isFinite(Number(v)) ? Number(v) : null;
  }
  function textoDeFora(c, t) {
    const v = valorDeFora(c, t);
    if (!v) return '';
    if (c.tipo === 'pessoa') return v.split(',').map((id) => api.textoValor({ ...c, id: 'x' }, id)).filter(Boolean).join(', ');
    if (c.tipo === 'avanco') return `${v}%`;
    if (c.tipo === 'peso' || c.tipo === 'hh') return X.formatarNumero(c.tipo === 'hh' ? { unidade: 'h' } : {}, v);
    if (c.tipo === 'conclusao') return api.textoValor({ tipo: 'prazo' }, v);
    return api.textoValor(c, v);
  }
  const numerico = (c, origem) => NUMERICAS.includes(origem.tipo) && c.agregar !== 'nenhum';
  /** O reflexo resumido: { texto, numero, partes: [[texto, cor]], motivo }. */
  function ler(c, t) {
    if (!c.conexao || !c.origem) return { texto: '', motivo: 'Escolha a coluna que será espelhada.', configurar: true };
    if (api.remotos()?.erro) return { texto: '', motivo: 'Dados indisponíveis. Nova tentativa automática.' };
    const { conexao, q, origem, tarefas } = colunaDeFora(c, t);
    if (conexao?.tipo !== 'itens') return { texto: '', motivo: 'A coluna de conexão foi removida. Escolha outra.', configurar: true };
    if (!idsDe(api.valor(conexao, t)).length) return { texto: '', motivo: `Conecte uma tarefa em ${conexao.nome}.` };
    if (!q) return { texto: '', motivo: api.remotos() ? 'O outro quadro não está disponível.' : 'Aguardando dados do outro quadro.' };
    if (!origem) return { texto: '', motivo: 'A coluna espelhada não existe mais no outro quadro.', configurar: true };
    if (numerico(c, origem)) {
      const modo = c.agregar || 'soma', n = X.agregar(modo, tarefas.map((x) => numeroDeFora(origem, x)));
      const formato = origem.tipo === 'numero' ? origem : origem.tipo === 'avanco' ? { unidade: '%' } : origem.tipo === 'hh' ? { unidade: 'h' } : {};
      if (n === null) return { texto: '' };
      const texto = modo === 'contar' ? String(n) : origem.tipo === 'cronometro' ? X.duracao(Math.round(n * 3600)) : X.formatarNumero(formato, Number.isInteger(formato.casas) ? n : Math.round(n * 100) / 100);
      return { texto, numero: n };
    }
    const cores = ['status', 'prioridade', 'lista'].includes(origem.tipo);
    const partes = tarefas.map((x) => [textoDeFora(origem, x), cores ? api.estiloOpcao(origem, valorDeFora(origem, x)).cor : '']).filter(([texto]) => texto);
    return { texto: [...new Set(partes.map(([texto]) => texto))].join(', '), partes: cores ? partes : null };
  }

  const textoItens = (c, t) => ligadas(c, t).map((x) => x.nome).join(', ');
  function celula(c, t, base) {
    const rotulo = `${c.nome} de ${t.nome}`;
    if (c.tipo === 'itens') {
      if (!c.quadro) return `<button ${base} class="qm-cel" aria-haspopup="dialog" aria-label="${esc(rotulo)}: escolher o quadro"><span class="qm-dica">Escolher quadro</span></button>`;
      const itens = ligadas(c, t), texto = itens.map((x) => x.nome).join(', ');
      return `<button ${base} class="qm-cel qx-itens" aria-haspopup="dialog" aria-label="${esc(rotulo)}: ${esc(texto || 'vazio')}"${texto ? ` title="${esc(texto)}"` : ''}>${
        itens.length ? `<span class="qm-chip-valor">${esc(itens[0].nome)}</span>${itens.length > 1 ? `<b>+${itens.length - 1}</b>` : ''}` : ''}</button>`;
    }
    const r = ler(c, t);
    if (r.partes?.length) {
      const unica = r.partes.every(([texto]) => texto === r.partes[0][0]);
      const miolo = unica ? `<span class="qx-reflexo__cor" style="--cor:${r.partes[0][1] || '#c4c4c4'}">${esc(r.partes[0][0])}</span>`
        : `<span class="qd-bateria">${r.partes.map(([texto, cor]) => `<span style="flex-grow:1;background:${cor || '#c4c4c4'}" title="${esc(texto)}"></span>`).join('')}</span>`;
      return `<span class="cc-leitura qx-reflexo" title="${esc(r.partes.map(([texto]) => texto).join(', '))}">${miolo}</span>`;
    }
    if (r.configurar) return `<button ${base} class="qm-cel" aria-haspopup="dialog" title="${esc(r.motivo)}" aria-label="${esc(rotulo)}: ${esc(r.motivo)}"><span class="qm-dica">Configurar</span></button>`;
    return `<span class="cc-leitura" title="${esc(r.motivo || r.texto)}">${esc(r.texto || '—')}</span>`;
  }
  const texto = (c, t) => (c.tipo === 'itens' ? textoItens(c, t) : ler(c, t).texto);
  const numero = (c, t) => (c.tipo === 'itens' ? idsDe(api.valor(c, t)).length || null : ler(c, t).numero ?? null);
  function resumo(c, lista) {
    if (c.tipo === 'itens') {
      const n = lista.reduce((a, t) => a + idsDe(api.valor(c, t)).length, 0);
      return n ? { valor: String(n), rotulo: n === 1 ? 'conexão' : 'conexões' } : null;
    }
    const { origem } = colunaDeFora(c);
    if (!origem || !numerico(c, origem)) return null;
    const modo = c.agregar || 'soma', n = X.agregar(modo === 'contar' ? 'soma' : modo, lista.map((t) => ler(c, t).numero ?? null));
    if (n === null) return null;
    const nome = { soma: 'soma', media: 'média', mediana: 'mediana', min: 'mínimo', max: 'máximo', contar: 'preenchidas' }[modo];
    return { valor: origem.tipo === 'cronometro' && modo !== 'contar' ? X.duracao(Math.round(n * 3600)) : X.formatarNumero(origem.tipo === 'numero' && modo !== 'contar' ? origem : {}, Math.round(n * 100) / 100), rotulo: nome };
  }

  // ---------------------------------------------------------------- escolher
  const enderecoLista = (quadro) => painel.dataset.conectar.replace('00000000-0000-0000-0000-000000000000', quadro);
  async function listar(quadro) {
    const r = await window.orbita.pedir(enderecoLista(quadro));
    nomesLidos.set(quadro, new Map(r.tarefas.map((x) => [x.id, x.nome])));
    return r;
  }
  async function editarItens(b, c, t) {
    if (!c.quadro) return configurar(b, c);
    const pop = abrirPop(b, {
      tipo: 'dialog', rotulo: `Conectar ${t.nome}`, classe: 'qm-editor qx-conectar', focar: '[data-fechar]',
      html: `<form class="qm-form"><strong>${esc(c.nome)}</strong><p class="qm-nota">Tarefas de ${esc(nomeQuadro(c.quadro) || 'outro quadro')}</p>
        <div data-corpo><p class="qm-nota" role="status">Carregando…</p></div>
        <footer><button type="button" class="qd-btn qd-btn--sutil" data-fechar>Cancelar</button><button class="qd-btn qd-btn--primario" disabled>Salvar</button></footer></form>`,
    });
    const form = pop.querySelector('form'), corpo = pop.querySelector('[data-corpo]'), salvar = form.querySelector('.qd-btn--primario');
    pop.querySelector('[data-fechar]').onclick = () => fecharPop(true);
    form.onsubmit = (e) => e.preventDefault();
    let lista;
    try { lista = (await listar(c.quadro)).tarefas; } catch (erro) {
      if (pop.isConnected) corpo.innerHTML = `<p class="qm-nota" role="alert">${esc(erro.status === 404 ? 'O quadro conectado não está mais disponível. Escolha outro nas configurações da coluna.' : erro.message)}</p>`;
      return;
    }
    if (!pop.isConnected) return;
    const marcados = new Set(idsDe(api.valor(c, t)).filter((id) => lista.some((x) => x.id === id)));
    const inicio = new Set(marcados), url = quadroDe(c)?.url;
    lista = lista.map((x) => ({ ...x, busca: normalizar([x.nome, x.grupo, x.pai].join(' ')) })).sort((x, y) => inicio.has(y.id) - inicio.has(x.id));
    corpo.innerHTML = `<input class="qm-pesquisa" type="search" aria-label="Buscar tarefa" placeholder="Buscar tarefa ou grupo" autocomplete="off"><div class="qx-conectar__lista" role="group" aria-label="Tarefas"></div><p class="qm-nota" data-conta role="status"></p>`;
    const campo = corpo.querySelector('input'), lugar = corpo.querySelector('.qx-conectar__lista'), conta = corpo.querySelector('[data-conta]');
    const pintar = () => {
      const termos = normalizar(campo.value).split(/\s+/).filter(Boolean), achadas = lista.filter((x) => termos.every((s) => x.busca.includes(s)));
      lugar.innerHTML = achadas.slice(0, 200).map((x) => `<label><input type="checkbox" value="${esc(x.id)}"${marcados.has(x.id) ? ' checked' : ''}><span><b>${esc(x.nome)}</b><small>${esc([x.pai ? `subitem de ${x.pai}` : x.grupo, x.status].filter(Boolean).join(' · '))}</small></span>${
        url && inicio.has(x.id) ? `<a href="${esc(url)}?tarefa=${encodeURIComponent(x.id)}&aba=campos" target="_blank" rel="noopener" title="Abrir no outro quadro" aria-label="Abrir ${esc(x.nome)} no outro quadro">${ico('elo')}</a>` : ''}</label>`).join('') || '<p class="qm-nota">Nenhuma tarefa encontrada.</p>';
      conta.textContent = plural(marcados.size, 'tarefa conectada', 'tarefas conectadas') + (achadas.length > 200 ? '. Mostrando 200: use a busca para achar as outras.' : '');
      salvar.disabled = false;
    };
    campo.oninput = pintar;
    lugar.onchange = (e) => {
      if (e.target.checked && marcados.size >= LIMITE) { e.target.checked = false; return avisar(`Conecte até ${LIMITE} tarefas por célula.`); }
      marcados[e.target.checked ? 'add' : 'delete'](e.target.value);
      conta.textContent = plural(marcados.size, 'tarefa conectada', 'tarefas conectadas');
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      const atual = api.tarefa(t.id);
      if (!atual) return fecharPop(true);
      if (marcados.size) (atual.campos ||= {})[c.id] = [...marcados].join(',');
      else if (atual.campos) delete atual.campos[c.id];
      api.concluir(b.dataset.k);
      anunciar(`${c.nome}: ${plural(marcados.size, 'tarefa conectada', 'tarefas conectadas')}.`);
    };
    pintar();
    campo.focus();
  }
  function configurarItens(b, c) {
    const outros = api.quadros.filter((q) => q.id !== painel?.dataset.quadro);
    if (!outros.length) return avisar('Crie outro quadro nesta área para conectar as tarefas dele.');
    const usadas = dados().tarefas.filter((t) => t.campos?.[c.id]).length;
    api.formulario(b, `Conectar tarefas · ${c.nome}`, api.escolha('Quadro das tarefas', 'quadro', outros.map((q) => [q.id, q.documento__titulo]), c.quadro || outros[0].id)
      + (usadas ? `<p class="qm-nota">Trocar o quadro remove as conexões atuais de ${plural(usadas, 'tarefa', 'tarefas')}.</p>` : ''), (f) => {
      const quadro = f.get('quadro');
      if (!quadro) return avisar('Escolha o quadro das tarefas.');
      if (quadro !== c.quadro) for (const t of dados().tarefas) if (t.campos) delete t.campos[c.id];
      c.quadro = quadro;
      if (c.nome === TIPOS.itens[0]) c.nome = nomeQuadro(quadro).slice(0, 80) || c.nome;
      api.concluir(b.dataset.k);
    });
  }
  async function configurarReflexo(b, c) {
    const conexoes = api.colunas().filter((x) => x.tipo === 'itens' && x.quadro);
    if (!conexoes.length) return avisar('Escolha antes o quadro em uma coluna “Conectar tarefas”.');
    const pop = api.formulario(b, `Espelhar coluna · ${c.nome}`, api.escolha('Pela conexão', 'conexao', conexoes.map((x) => [x.id, `${x.nome} (${nomeQuadro(x.quadro)})`]), c.conexao || conexoes[0].id)
      + '<div data-origem><p class="qm-nota" role="status">Carregando…</p></div>', (f, form) => {
      const origem = colunas.find((x) => x.id === f.get('origem'));
      if (!origem) return avisar('Escolha a coluna que será espelhada.');
      const padrao = [TIPOS.reflexo[0], ''].includes(c.nome) || c.nome === anterior;
      Object.assign(c, { conexao: form.elements.conexao.value, origem: origem.id });
      delete c.agregar;
      if (NUMERICAS.includes(origem.tipo) && f.get('agregar') && f.get('agregar') !== 'soma') c.agregar = f.get('agregar');
      if (padrao) c.nome = origem.nome;
      api.concluir(b.dataset.k);
    });
    const form = pop.querySelector('form'), lugar = form.querySelector('[data-origem]');
    const anterior = colunaDeFora(c).origem?.nome;
    let colunas = [];
    const pintarModo = () => {
      const origem = colunas.find((x) => x.id === form.elements.origem?.value), modo = lugar.querySelector('[data-modo]');
      if (modo) modo.innerHTML = origem && NUMERICAS.includes(origem.tipo) ? api.escolha('Com várias tarefas, mostrar', 'agregar', X.AGREGAR.filter(([id]) => id !== 'nenhum'), c.agregar || 'soma') : '';
    };
    const carregar = async () => {
      const conexao = api.coluna(form.elements.conexao.value);
      if (!conexao) { colunas = []; lugar.innerHTML = ''; return; }
      try {
        const lido = await listar(conexao.quadro);
        if (!pop.isConnected || form.elements.conexao.value !== conexao.id) return;
        const tem = new Set(lido.colunas.map((x) => x.id));
        colunas = [...[['status', 'Status'], ['pessoa', 'Responsável'], ['prazo', 'Prazo'], ['crono', 'Cronograma']].filter(([id]) => !tem.has(id)).map(([id, nome]) => ({ id, tipo: id, nome })), ...lido.colunas].filter((x) => ESPELHAVEIS.includes(x.tipo));
        lugar.innerHTML = api.escolha('Coluna do outro quadro', 'origem', colunas.map((x) => [x.id, x.nome]), c.origem) + '<div data-modo></div>';
        form.elements.origem.onchange = pintarModo;
        pintarModo();
      } catch (erro) { if (pop.isConnected) lugar.innerHTML = `<p class="qm-nota" role="alert">${esc(erro.message)}</p>`; }
    };
    form.elements.conexao.onchange = carregar;
    await carregar();
  }
  const configurar = (b, c) => (c.tipo === 'itens' ? configurarItens(b, c) : configurarReflexo(b, c));
  const editar = (b, c, t) => (c.tipo === 'itens' ? editarItens(b, c, t) : configurarReflexo(b, c));

  return { TIPOS, tem: (c) => Object.hasOwn(TIPOS, c?.tipo || ''), celula, texto, numero, resumo, editar, configurar, idsDe, ligadas,
    /** Lê uma tarefa de outro quadro sem passar pelo documento deste. */
    fora: { tem: (c) => ESPELHAVEIS.includes(c.tipo), valor: valorDeFora, numero: numeroDeFora, texto: textoDeFora } };
};
window.criarConexoes.TIPOS = { itens: ['Conectar tarefas', '⇄', '#5559df'], reflexo: ['Espelhar coluna', '◨', '#007ab4'] };
