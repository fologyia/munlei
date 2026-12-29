/* Regras "coluna, condição, valor": o filtro avançado e as cores por condição usam as mesmas.

   O filtro pode valer só para a pessoa (fica neste navegador e acompanha todas as visualizações) ou para todos em uma
   visualização (aba.avancado, no documento). As cores são sempre da visualização (aba.realce). */
window.criarRegrasQuadro = function (ctx, api) {
  'use strict';
  const { dados, ui, esc, abrirPop, fecharPop, render, normalizar } = ctx;
  const { aba, coluna, layout, opcoesCampo, valoresCampo, rotuloCampo } = api;
  const NATIVOS = [['nome', 'Tarefa'], ['grupo', 'Grupo'], ['pessoa', 'Responsável'], ['status', 'Status'], ['prazo', 'Prazo'], ['inicio', 'Início'], ['fim', 'Término'], ['avanco', 'Avanço (%)']];
  const NUMEROS = ['avanco', 'previsto', 'desvio', 'hh', 'realizado', 'folga', 'progresso', 'espelho', 'sequencia', 'peso'];
  const SEM_VALOR = ['vazio', 'preenchido', 'hoje', 'semana', 'atrasado'];
  const FORA = ['arquivos', 'crono', 'depende', 'botao', 'info'];
  const CORES = ['#ffd6dc', '#ffe3b8', '#fff3b0', '#c9f2dc', '#cfe6ff', '#e4d7fb', '#ffd3ec', '#dfe3ea'];
  const MAXIMO = 20;
  const equipe = !!document.getElementById('qd-compartilhado');
  const EU = '@eu'; // quem está vendo: a mesma visualização mostra a cada pessoa as tarefas dela
  const eu = document.querySelector('[data-quadro][data-pessoa]')?.dataset;
  const CHAVE = `orbita:filtro:${eu ? `${eu.pessoa}:${eu.quadro}` : 'demo'}`;
  const desligados = new Set(); // visualizações em que a pessoa limpou o filtro salvo, até recarregar

  const precisa = (op) => !SEM_VALOR.includes(op);
  function campos() {
    const mapa = new Map(NATIVOS);
    for (const c of layout().colunas) if (!mapa.has(c.id) ? !FORA.includes(c.tipo) : c.tipo === c.id) mapa.set(c.id, c.nome);
    return mapa;
  }
  const dePessoa = (id) => id === 'pessoa' || coluna(id)?.tipo === 'pessoa';
  const opcoes = (id) => (id === 'grupo' ? dados().grupos.map((g) => [g.id, g.nome])
    : [...(eu && dePessoa(id) ? [[EU, 'Eu (quem está vendo)']] : []), ...opcoesCampo(id).filter(([k]) => k)]);
  function tipo(id) {
    const c = coluna(id);
    if (opcoes(id).length) return 'lista';
    if (['inicio', 'fim', 'prazo', 'conclusao'].includes(id) || ['prazo', 'semana'].includes(c?.tipo)) return 'date';
    if (NUMEROS.includes(id) || ['numero', 'avaliacao', 'cronometro', 'votacao'].includes(c?.tipo)) return 'number';
    if (['formula', 'reflexo'].includes(c?.tipo)) return 'misto'; // o resultado pode ser número ou texto
    return c?.tipo === 'hora' ? 'time' : 'text';
  }
  function operadores(id) {
    const t = tipo(id);
    return [
      ...(['text', 'misto'].includes(t) ? [['contem', 'contém'], ['exclui', 'não contém']] : []),
      ['igual', 'é'], ['diferente', 'não é'],
      ...(['number', 'misto'].includes(t) ? [['maior', 'maior que'], ['menor', 'menor que']] : []),
      ...(t === 'time' ? [['menor', 'antes de'], ['maior', 'depois de']] : []),
      ...(t === 'date' ? [['menor', 'antes de'], ['maior', 'depois de'], ['hoje', 'é hoje'], ['semana', 'próximos 7 dias']] : []),
      ...(id === 'prazo' ? [['atrasado', 'está em atraso']] : []),
      ['vazio', 'está vazio'], ['preenchido', 'está preenchido'],
    ];
  }
  const paraNumero = (x) => { const s = String(x).trim().replace(',', '.').replace(/%$/, ''); return s === '' ? NaN : Number(s); };
  function combina(t, { campo, op, valor }) {
    if (valor === EU && dePessoa(campo)) valor = eu?.pessoa || EU;
    if (['hoje', 'semana', 'atrasado'].includes(op)) return api.combinaPrazo({ ...t, prazo: t[campo] || t.campos?.[campo] || '' }, op);
    const vs = campo === 'grupo' ? [t.grupo] : valoresCampo(t, campo);
    if (op === 'vazio' || op === 'preenchido') return !!vs.length === (op === 'preenchido');
    const especie = tipo(campo);
    const encontrou = vs.some((x) => {
      const numeros = especie === 'number' || (especie === 'misto' && !['contem', 'exclui'].includes(op) && Number.isFinite(paraNumero(x)) && Number.isFinite(paraNumero(valor)));
      const [v, alvo] = numeros ? [paraNumero(x), paraNumero(valor)]
        : especie === 'text' || especie === 'misto' ? [normalizar(rotuloCampo(campo, x)), normalizar(valor)] : [x, valor];
      if (op === 'maior') return v > alvo;
      if (op === 'menor') return v < alvo;
      if (op === 'contem' || op === 'exclui') return v.includes(alvo);
      return v === alvo;
    });
    return op === 'diferente' || op === 'exclui' ? !encontrou : encontrou;
  }
  const existentes = (regras) => (regras || []).filter((r) => campos().has(r.campo));
  const testa = (filtro, t) => { const rs = existentes(filtro.regras); return !rs.length || rs[filtro.modo === 'some' ? 'some' : 'every']((r) => combina(t, r)); };

  // ---------------------------------------------------------------- filtro em vigor
  const semTesta = (f) => ({ modo: f.modo, regras: f.regras.map(({ campo, op, valor }) => (precisa(op) ? { campo, op, valor } : { campo, op })) });
  function guardarPessoal() {
    try {
      if (ui.avancado) localStorage.setItem(CHAVE, JSON.stringify(semTesta(ui.avancado)));
      else localStorage.removeItem(CHAVE);
    } catch { /* sem armazenamento: o filtro vale até recarregar */ }
  }
  try {
    const salvo = JSON.parse(localStorage.getItem(CHAVE));
    if (['every', 'some'].includes(salvo?.modo) && Array.isArray(salvo.regras) && salvo.regras.length) ui.avancado = salvo;
  } catch { /* guardado inválido: começa sem filtro */ }
  /** O filtro da pessoa vale antes do salvo na visualização. */
  function atual() {
    if (['doc', 'formulario'].includes(aba().tipo)) return null;
    const filtro = ui.avancado || (desligados.has(aba().id) ? null : aba().avancado);
    return filtro && existentes(filtro.regras).length ? { modo: filtro.modo, regras: existentes(filtro.regras), daVisao: !ui.avancado } : null;
  }
  const passa = (t) => { const f = atual(); return !f || testa(f, t); };
  /** Quem deve receber a tarefa criada aqui: a pessoa que o filtro exige, se for uma só. */
  function pessoaDoFiltro() {
    const f = atual(), r = f && (f.modo === 'every' || f.regras.length === 1) && f.regras.find((x) => x.campo === 'pessoa' && x.op === 'igual');
    const id = r ? (r.valor === EU ? eu?.pessoa : r.valor) : '';
    return dados().pessoas.some((p) => p.id === id && !p.sem_acesso) ? id : '';
  }
  /** A visualização é a de cada pessoa ("Responsável é Eu"): `so` quando não há nenhuma outra regra. */
  function minhas() {
    const f = atual(), r = f?.daVisao && (f.modo === 'every' || f.regras.length === 1) && f.regras.find((x) => x.campo === 'pessoa' && x.op === 'igual' && x.valor === EU);
    return r ? { so: f.regras.length === 1 } : null;
  }
  function limpar() {
    ui.avancado = null;
    guardarPessoal();
    if (aba().avancado) desligados.add(aba().id);
  }

  // ---------------------------------------------------------------- cores
  /** { linha: cor, celulas: { coluna: cor } } da primeira regra que combina em cada lugar; null sem regra. */
  function cores(t) {
    const regras = aba().realce;
    if (!regras?.length) return null;
    const tem = campos(), saida = { linha: '', celulas: {} };
    for (const r of regras) {
      if (!tem.has(r.campo)) continue;
      const lugar = r.campo === 'inicio' || r.campo === 'fim' ? 'crono' : r.campo;
      if (r.alvo === 'celula' ? saida.celulas[lugar] : saida.linha) continue;
      if (!combina(t, r)) continue;
      if (r.alvo === 'celula') saida.celulas[lugar] = r.cor; else saida.linha = r.cor;
    }
    return saida.linha || Object.keys(saida.celulas).length ? saida : null;
  }

  // ---------------------------------------------------------------- linhas de regra, comuns às duas janelas
  const opcoesHTML = (pares, v) => pares.map(([k, n]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(n)}</option>`).join('');
  function criarLinhas(lista, extra) {
    const nomes = campos();
    function preencher(linha, op, valor = '') {
      const campo = linha.querySelector('[name=campo]').value, cond = linha.querySelector('[name=op]'), t = tipo(campo);
      cond.innerHTML = opcoesHTML(operadores(campo), op);
      const antes = linha.querySelector('.qm-av-valor');
      antes.innerHTML = !precisa(cond.value) ? '' : t === 'lista'
        ? `<select name="valor" required aria-label="Valor"><option value="">Escolha…</option>${opcoesHTML(opcoes(campo), valor)}</select>`
        : `<input type="${t === 'misto' ? 'text' : t}"${t === 'number' ? ' step="any"' : ''} name="valor" required maxlength="200" aria-label="Valor" placeholder="Valor" value="${esc(valor)}">`;
    }
    function inserir({ campo, op, valor, ...resto } = {}) {
      if (lista.children.length >= MAXIMO) return ctx.avisar(`Use até ${MAXIMO} regras.`);
      const linha = document.createElement('div');
      linha.className = 'qm-av-linha';
      linha.innerHTML = `<select aria-label="Coluna" name="campo">${opcoesHTML([...nomes], campo)}</select>
        <select name="op" aria-label="Condição"></select><div class="qm-av-valor"></div>${extra ? extra(resto) : ''}
        <button type="button" class="qd-ibtn" data-remover aria-label="Remover regra">×</button>`;
      lista.append(linha);
      preencher(linha, op, valor);
    }
    const ler = () => [...lista.children].map((l) => {
      const v = (nome) => l.querySelector(`[name="${nome}"]`)?.value ?? '';
      return { campo: v('campo'), op: v('op'), ...(precisa(v('op')) ? { valor: v('valor').trim() } : {}), ...(extra ? { cor: v('cor'), alvo: v('alvo') } : {}) };
    });
    function mudar(e) {
      if (e.target.name !== 'campo' && e.target.name !== 'op') return;
      const linha = e.target.closest('.qm-av-linha');
      preencher(linha, e.target.name === 'op' ? e.target.value : '', e.target.name === 'op' ? linha.querySelector('[name=valor]')?.value : '');
    }
    return { inserir, ler, mudar, incompleta: () => ler().some((r) => precisa(r.op) && !r.valor) };
  }
  const RODAPE = (texto) => `<footer><button type="button" class="qd-link" data-limpar>Limpar regras</button>
    <button type="button" class="qd-btn qd-btn--contorno" data-cancelar>Cancelar</button><button class="qd-btn qd-btn--primario" type="submit">${texto}</button></footer>`;

  function abrirFiltro(b, campo) {
    const f = atual(), salvo = aba().avancado, comecaSalvo = !ui.avancado && !!f;
    const el = abrirPop(b, {
      tipo: 'dialog', rotulo: 'Filtros avançados', classe: 'qm-ajustes qm-av', alinhar: 'inicio',
      html: `<form class="qm-form">
        <h3>Filtros avançados <small role="status"></small></h3>
        ${salvo && ui.avancado ? '<p class="qm-nota">Seu filtro está no lugar do que foi salvo nesta visualização. Limpe as regras para voltar a ele.</p>' : salvo && desligados.has(aba().id) ? '<p class="qm-nota">Esta visualização tem um filtro salvo, desligado para você. <button type="button" class="qd-link" data-religar>Usar o filtro salvo</button></p>' : ''}
        <div class="qm-av-atalhos"><button type="button" data-atalho="minhas">Minhas tarefas</button>
          <button type="button" data-atalho="atrasado">Em atraso</button><button type="button" data-atalho="semana">Próximos 7 dias</button></div>
        <label>Mostrar tarefas que atendem<select name="modo">${opcoesHTML([['every', 'A todas as regras (E)'], ['some', 'A qualquer regra (OU)']], f?.modo)}</select></label>
        <div class="qm-av-regras"></div>
        <button type="button" class="qd-link" data-nova>＋ Nova regra</button>
        <label>Valer para<select name="escopo">${opcoesHTML([['eu', equipe ? 'Só para mim, em todas as visualizações' : 'Todas as visualizações'], ['visao', `${equipe ? 'Todos, só' : 'Só'} em “${aba().nome}”`]], comecaSalvo ? 'visao' : 'eu')}</select></label>
        ${RODAPE('Aplicar')}</form>`,
    });
    const form = el.querySelector('form'), linhas = criarLinhas(form.querySelector('.qm-av-regras'));
    form.querySelector('[data-atalho=minhas]').hidden = !dados().pessoas.some((p) => p.id === eu?.pessoa);
    function contar() {
      const incompleto = linhas.incompleta(), filtro = { modo: form.elements.modo.value, regras: linhas.ler() };
      form.querySelector('[type=submit]').disabled = incompleto;
      form.querySelector('small').textContent = incompleto ? 'Preencha os valores' : `${dados().tarefas.filter((t) => ctx.passaSimples(t) && testa(filtro, t)).length} de ${dados().tarefas.length} tarefas`;
    }
    (f?.regras || []).forEach(linhas.inserir);
    if (campo && campos().has(campo)) linhas.inserir({ campo });
    form.onchange = (e) => { linhas.mudar(e); contar(); };
    form.oninput = contar;
    form.onclick = (e) => {
      const a = e.target.dataset;
      if ('cancelar' in a) return fecharPop(true);
      if ('religar' in a) { desligados.delete(aba().id); fecharPop(false); return render({ foco: 'avancado' }); }
      if ('nova' in a) linhas.inserir();
      if ('limpar' in a) form.querySelector('.qm-av-regras').replaceChildren();
      if ('remover' in a) e.target.closest('.qm-av-linha').remove();
      if (a.atalho) linhas.inserir(a.atalho === 'minhas' ? { campo: 'pessoa', op: 'igual', valor: EU } : { campo: 'prazo', op: a.atalho });
      contar();
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      const filtro = { modo: form.elements.modo.value, regras: linhas.ler() }, tem = filtro.regras.length > 0;
      const paraTodos = form.elements.escopo.value === 'visao';
      desligados.delete(aba().id);
      if (paraTodos) {
        ui.avancado = null;
        if (tem) aba().avancado = filtro; else delete aba().avancado;
      } else {
        const tinhaPessoal = !!ui.avancado;
        ui.avancado = tem ? filtro : null;
        if (!tem && !tinhaPessoal && salvo) desligados.add(aba().id);
      }
      guardarPessoal();
      if (paraTodos) return api.concluir('avancado');
      fecharPop(false);
      render({ foco: 'avancado' });
    };
    contar();
  }
  function abrirCores(b, campo) {
    const el = abrirPop(b, {
      tipo: 'dialog', rotulo: 'Cores por condição', classe: 'qm-ajustes qm-av qm-cores', alinhar: 'inicio',
      html: `<form class="qm-form"><h3>Cores por condição <small role="status"></small></h3>
        <p class="qm-nota">Pinta a linha ou a célula quando a tarefa atende à regra. Se duas regras combinarem, vale a de cima. ${equipe ? 'Todos veem as cores' : 'As cores aparecem'} em “${esc(aba().nome)}”.</p>
        <div class="qm-av-regras"></div><button type="button" class="qd-link" data-nova>＋ Nova regra</button>
        <datalist id="qm-cores-lista">${CORES.map((c) => `<option value="${c}"></option>`).join('')}</datalist>${RODAPE('Salvar')}</form>`,
    });
    const form = el.querySelector('form'), lista = form.querySelector('.qm-av-regras');
    const linhas = criarLinhas(lista, ({ cor, alvo }) => `<span class="qm-cores__como"><input type="color" name="cor" list="qm-cores-lista" value="${esc(cor || CORES[lista.children.length % CORES.length])}" aria-label="Cor">
      <select name="alvo" aria-label="Onde pintar">${opcoesHTML([['linha', aba().tipo === 'kanban' ? 'Cartão' : 'Linha'], ['celula', aba().tipo === 'kanban' ? 'Faixa do cartão' : 'Célula']], alvo)}</select></span>`);
    const contar = () => {
      const incompleto = linhas.incompleta(), regras = linhas.ler();
      form.querySelector('[type=submit]').disabled = incompleto;
      form.querySelector('small').textContent = incompleto ? 'Preencha os valores' : `${dados().tarefas.filter((t) => regras.some((r) => combina(t, r))).length} de ${dados().tarefas.length} tarefas`;
    };
    (aba().realce || []).filter((r) => campos().has(r.campo)).forEach(linhas.inserir);
    if (campo && campos().has(campo)) linhas.inserir({ campo, alvo: 'celula' });
    else if (!lista.children.length) linhas.inserir({ campo: 'prazo', op: 'atrasado' });
    form.onchange = (e) => { linhas.mudar(e); contar(); };
    form.oninput = contar;
    form.onclick = (e) => {
      const a = e.target.dataset;
      if ('cancelar' in a) return fecharPop(true);
      if ('nova' in a) linhas.inserir();
      if ('limpar' in a) lista.replaceChildren();
      if ('remover' in a) e.target.closest('.qm-av-linha').remove();
      contar();
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      const regras = linhas.ler();
      if (regras.length) aba().realce = regras; else delete aba().realce;
      api.concluir(b.dataset.k);
    };
    contar();
  }

  // ---------------------------------------------------------------- mudanças nas colunas
  /** Tira as regras que usam a coluna, em todas as visualizações e no filtro da pessoa. */
  function tirarColuna(id) {
    const limpa = (regras) => regras.filter((r) => r.campo !== id);
    for (const a of layout().abas) {
      if (a.avancado) { a.avancado.regras = limpa(a.avancado.regras); if (!a.avancado.regras.length) delete a.avancado; }
      if (a.realce) { a.realce = limpa(a.realce); if (!a.realce.length) delete a.realce; }
    }
    if (ui.avancado?.regras.some((r) => r.campo === id)) { ui.avancado = null; guardarPessoal(); }
  }
  /** Uma etiqueta mudou de nome ou saiu: `novo(valor)` devolve o valor atual, ou vazio. */
  function trocarValor(id, novo) {
    const troca = (regras) => regras.filter((r) => {
      if (r.campo === id && r.valor) r.valor = novo(r.valor);
      return !precisa(r.op) || r.valor;
    });
    for (const a of layout().abas) {
      if (a.avancado) { a.avancado.regras = troca(a.avancado.regras); if (!a.avancado.regras.length) delete a.avancado; }
      if (a.realce) { a.realce = troca(a.realce); if (!a.realce.length) delete a.realce; }
    }
    if (ui.avancado) { ui.avancado.regras = troca(ui.avancado.regras); if (!ui.avancado.regras.length) ui.avancado = null; guardarPessoal(); }
  }
  return { atual, passa, minhas, pessoaDoFiltro, limpar, cores, abrirFiltro, abrirCores, tirarColuna, trocarValor };
};
