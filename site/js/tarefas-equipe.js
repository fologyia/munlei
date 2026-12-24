/* As tarefas de todos os quadros da equipe, para as telas que mostram e mudam várias de uma vez (Calendário da equipe e
   Planejamento): o estado que veio do servidor, os filtros da barra, a gravação com desfazer e a leitura do que outras
   pessoas mudaram. Cada mudança vai pela API de operações do quadro da tarefa, com as regras e permissões dele, e se o
   servidor recusar a tela volta atrás. Quem usa diz como desenhar. */
window.criarTarefasDaEquipe = function (op) {
  'use strict';
  /* `escondidos`: status que só aparecem quando alguém filtra por eles; `testes` e `validos`: filtros a mais da tela;
     `endereco`: o que mais vai na URL; `aoFiltrar`: antes de redesenhar com outros filtros; `botaoDe`: onde a tarefa está
     na tela; `ocupada`: alguém está arrastando ou escrevendo, e a tela não pode mudar debaixo do ponteiro. */
  const { raiz, dados, escondidos = ['cancelado'], testes = {}, validos = {}, endereco = () => ({}), aoFiltrar = () => {}, desenhar, botaoDe, ocupada = () => false } = op;
  const { esc, normal, plural, pedir, avisar, popover, escolher, avatar } = window.orbita;
  const D = window.orbitaDatas;
  const { api } = raiz.dataset;
  const NINGUEM = 'ninguem', MAX_RESPONSAVEIS = 10, MAX_OPERACOES = 2000, CONFERIR = 30000;
  const PALETA = ['#579bfc', '#a25ddc', '#ff642e', '#037f4c', '#ff158a', '#0086c0', '#cab641', '#784bd1', '#bb3354', '#4eccc6', '#7f5347', '#9cd326'];
  const COR_PESSOA = { a: '#385ac8', b: '#98541f', c: '#196d59', d: '#7849ae', e: '#3d547d', f: '#a33a66' };

  // ------------------------------------------------------------ estado
  const E = {}; // o que veio do servidor, com as mudanças desta tela já aplicadas
  const indice = new Map(); // "quadro:tarefa" → tarefa
  const chaveDe = (t) => `${t.q.id}:${t.id}`;
  const quadroDe = (id) => E.quadros.find((q) => q.id === id);
  const pessoaDe = (id) => E.pessoas.find((p) => p.id === id);
  const encerrada = (t) => t.status === 'feito' || t.status === 'cancelado';
  const nomeStatus = (t) => t.q.status[t.etiqueta || t.status] || t.status;
  const corStatus = (t) => t.q.cores_status?.[t.etiqueta || t.status] || `var(--st-${t.status})`;
  const feriado = (dia) => E.feriados.find((f) => f.inicio <= dia && dia <= f.fim)?.nome || '';
  const util = (dia) => !D.fimDeSemana(dia) && !feriado(dia);
  function indexar() {
    indice.clear();
    for (const q of E.quadros) {
      for (const t of q.tarefas) {
        t.q = q;
        t.etiqueta ||= t.campos?.status || t.status;
        t.pessoas ||= [];
        t.vinculos ||= [];
        indice.set(chaveDe(t), t);
      }
    }
  }
  function receber(novos) {
    const cores = new Map(E.quadros?.map((q) => [q.id, q.cor])); // um quadro novo não troca a cor dos outros
    Object.assign(E, novos);
    E.quadros.forEach((q, i) => { q.cor = cores.get(q.id) || PALETA[(cores.size ? cores.size + i : i) % PALETA.length]; });
    indexar();
  }
  function descendentes(t) {
    const achadas = [], fila = [t.id];
    while (fila.length) {
      const pai = fila.pop();
      for (const x of t.q.tarefas) if (x.pai === pai && !achadas.includes(x)) { achadas.push(x); fila.push(x.id); }
    }
    return achadas;
  }

  // ------------------------------------------------------------ filtros da barra, guardados no endereço
  const TESTES = {
    pessoa: (t, marcas) => (t.pessoas.length ? t.pessoas.some((p) => marcas.has(p)) : marcas.has(NINGUEM)),
    quadro: (t, marcas) => marcas.has(t.q.id),
    status: (t, marcas) => marcas.has(t.status),
    ...testes,
  };
  const NOMES = Object.keys(TESTES), ROTULOS = { pessoa: 'Pessoa', quadro: 'Quadro', status: 'Status' };
  const campoBusca = raiz.querySelector('.orb-barra input[type=search]');
  const F = { busca: '', ...Object.fromEntries(NOMES.map((nome) => [nome, new Set()])) };
  /** Devolve os parâmetros do endereço, para a tela ler os que são só dela. */
  function lerEndereco() {
    const p = new URL(location.href).searchParams;
    const vale = { pessoa: (id) => id === NINGUEM || pessoaDe(id), quadro: quadroDe, status: (id) => Object.hasOwn(E.status, id), ...validos };
    for (const nome of NOMES) F[nome] = new Set((p.get(nome) || '').split(',').filter((valor) => valor && vale[nome](valor)));
    F.busca = campoBusca.value = p.get('busca') || '';
    return p;
  }
  function gravarEndereco() {
    const url = new URL(location.href), valores = { ...Object.fromEntries(NOMES.map((nome) => [nome, [...F[nome]].join(',')])), busca: F.busca.trim(), ...endereco() };
    for (const [nome, valor] of Object.entries(valores)) if (valor) url.searchParams.set(nome, valor); else url.searchParams.delete(nome);
    history.replaceState(null, '', url);
  }
  /** `menos`: um filtro que não conta, para as contagens mostrarem também o que ele esconde. */
  function passa(t, menos = '') {
    if (NOMES.some((nome) => nome !== menos && F[nome].size && !TESTES[nome](t, F[nome]))) return false;
    if ((menos === 'status' || !F.status.size) && escondidos.includes(t.status) && !F.status.has(t.status)) return false;
    const termos = normal(F.busca).split(/\s+/).filter(Boolean);
    if (!termos.length) return true;
    const texto = normal([t.nome, t.q.titulo, nomeStatus(t), ...t.pessoas.map((p) => pessoaDe(p)?.nome || '')].join(' '));
    return termos.every((termo) => texto.includes(termo));
  }
  const filtrando = () => Boolean(F.busca.trim() || NOMES.some((nome) => F[nome].size));
  function refiltrar() {
    aoFiltrar();
    gravarEndereco();
    desenhar();
  }
  function mudarFiltro(nome, valores) {
    F[nome] = valores;
    refiltrar();
  }
  function limparFiltros() {
    F.busca = campoBusca.value = '';
    for (const nome of NOMES) F[nome] = new Set();
    refiltrar();
  }
  const ponto = (status) => `<i class="orb-ponto" data-status="${status}" aria-hidden="true"></i>`;
  const cor = (valor) => `<i class="orb-cor" style="--cor:${valor}" aria-hidden="true"></i>`;
  const semPessoa = (tamanho) => `<span class="orb-sem-pessoa" style="width:${tamanho}px;height:${tamanho}px" aria-hidden="true"></span>`;
  function opcoes(nome, tamanho = 18) {
    if (nome === 'status') return Object.entries(E.status).map(([id, texto]) => ({ id, nome: texto, sinal: ponto(id) }));
    if (nome === 'quadro') return E.quadros.map((q) => ({ id: q.id, nome: q.titulo, sinal: cor(q.cor) }));
    return [...E.pessoas.map((p) => ({ id: p.id, nome: p.id === E.eu ? `${p.nome} (você)` : p.nome, sinal: avatar(p, tamanho) })), { id: NINGUEM, nome: 'Sem responsável', sinal: semPessoa(tamanho) }];
  }
  const botaoFiltro = (nome) => raiz.querySelector(`.orb-barra [data-filtro="${nome}"]`);
  function pintarBarra(total) {
    for (const [nome, rotulo] of Object.entries(ROTULOS)) {
      const b = botaoFiltro(nome), escolhidos = opcoes(nome).filter((o) => F[nome].has(o.id));
      b.classList.toggle('is-ativo', escolhidos.length > 0);
      b.querySelector('span').textContent = !escolhidos.length ? rotulo : escolhidos.length === 1 ? `${rotulo}: ${escolhidos[0].nome}` : `${rotulo} (${escolhidos.length})`;
    }
    botaoFiltro('minhas')?.setAttribute('aria-pressed', String(F.pessoa.size === 1 && F.pessoa.has(E.eu)));
    botaoFiltro('limpar').hidden = !filtrando();
    raiz.querySelector('.orb-barra__info').textContent = filtrando() ? plural(total, 'tarefa', 'tarefas') : '';
  }
  raiz.addEventListener('click', (e) => {
    const b = e.target.closest('[data-filtro]');
    if (!b) return;
    const nome = b.dataset.filtro;
    if (nome === 'limpar') { limparFiltros(); campoBusca.focus(); }
    else if (nome === 'minhas') mudarFiltro('pessoa', b.getAttribute('aria-pressed') === 'true' ? new Set() : new Set([E.eu]));
    else escolher(b, { rotulo: ROTULOS[nome], itens: opcoes(nome, 24), marcadas: F[nome], aoMudar: (marcas) => mudarFiltro(nome, marcas) });
  });
  window.orbitaTela.ligarBusca(campoBusca, (valor) => { F.busca = valor; refiltrar(); });

  // ------------------------------------------------------------ gravação
  /* As mudanças de um quadro vão uma de cada vez, na ordem em que foram feitas; quando a fila dele esvazia, ele é
     lido de novo, porque o servidor recalcula pacotes, caminho crítico e conflitos. */
  const filas = new Map();
  function enviar(quadro, operacoes, depois) {
    if (!filas.has(quadro)) filas.set(quadro, { itens: [], depois: [], ocupada: false, fim: Promise.resolve() });
    const fila = filas.get(quadro);
    for (let i = 0; i < operacoes.length; i += MAX_OPERACOES) fila.itens.push(operacoes.slice(i, i + MAX_OPERACOES));
    if (depois) fila.depois.push(depois);
    if (!fila.ocupada) fila.fim = esvaziar(quadro, fila);
  }
  async function esvaziar(quadro, fila) {
    fila.ocupada = true;
    while (fila.itens.length && quadroDe(quadro)) {
      try {
        await pedir(quadroDe(quadro).operacoes, { operacao: crypto.randomUUID(), operacoes: fila.itens[0] });
        fila.itens.shift();
      } catch (erro) {
        fila.itens.length = fila.depois.length = 0; // o que veio depois partia desta mudança
        avisar(erro.status === 409 ? 'Outra pessoa mudou esta tarefa agora há pouco. Esta é a versão atual.' : erro.message, { erro: true });
      }
    }
    fila.ocupada = false;
    const depois = fila.depois.splice(0);
    await lerQuadro(quadro);
    for (const acao of depois) acao();
  }
  const gravando = () => [...filas.values()].some((f) => f.ocupada);
  /** Espera o que ainda está sendo gravado naquele quadro. */
  const gravado = (quadro) => filas.get(quadro)?.fim;

  /** Uma mudança de campo, ou nada quando o valor já é esse. */
  function mudanca(t, campo, valor) {
    const antes = campo === 'pessoas' ? t.pessoas : campo === 'avanco' ? t.informado ?? '' : t[campo] ?? '';
    return JSON.stringify(antes) === JSON.stringify(valor) ? null : { tipo: 'campo', tarefa: t.id, campo, antes, valor };
  }
  /** A mesma regra do servidor: logo depois de `depois`; sem ele no quadro, no fim do grupo; null é o começo. */
  function posicionar(q, t, depois) {
    const i = q.tarefas.findIndex((x) => x.id === depois), ultima = q.tarefas.findLastIndex((x) => x.grupo === t.grupo);
    q.tarefas.splice(depois === null ? 0 : (i >= 0 ? i : ultima >= 0 ? ultima : q.tarefas.length - 1) + 1, 0, t);
  }
  function aplicarAqui(q, operacoes) {
    for (const o of operacoes) {
      if (o.tipo === 'criar') { posicionar(q, { ...o.tarefa }, o.depois); continue; }
      const t = q.tarefas.find((x) => x.id === o.tarefa);
      if (!t) continue;
      if (o.tipo === 'excluir') {
        const fora = new Set([t, ...descendentes(t)]);
        q.tarefas = q.tarefas.filter((x) => !fora.has(x));
      } else if (o.tipo === 'mover') {
        q.tarefas.splice(q.tarefas.indexOf(t), 1);
        t.grupo = o.grupo;
        posicionar(q, t, o.depois);
      } else if (o.campo === 'avanco') t.informado = t.avanco = o.valor === '' ? undefined : o.valor;
      else {
        t[o.campo] = o.valor;
        if (o.campo === 'etiqueta') {
          t.status = q.categorias[o.valor];
          if (!t.pacote) t.avanco = t.status === 'feito' ? 100 : t.status === 'cancelado' ? undefined : t.informado ?? (t.status === 'nao' ? 0 : undefined);
        }
      }
    }
    indexar();
  }
  /**
   * Mostra as mudanças na hora, grava e oferece desfazer. `lotes`: [[quadro, operações], …], um por quadro. `volta`: os lotes
   * contrários, ou null para não oferecer; `depois`: ao terminar de gravar; `aoDesfazer`: o que mais precisa voltar.
   */
  function aplicarEm(lotes, { msg = '', foco, volta, depois, aoDesfazer } = {}) {
    const valem = lotes.filter(([quadro, operacoes]) => quadroDe(quadro) && operacoes.length);
    if (!valem.length) { desenhar({ foco }); return; }
    if (volta === undefined) volta = valem.map(([quadro, operacoes]) => [quadro, operacoes.map((o) => ({ ...o, antes: o.valor, valor: o.antes })).reverse()]);
    for (const [quadro, operacoes] of valem) aplicarAqui(quadroDe(quadro), operacoes);
    desenhar({ foco });
    for (const [quadro, operacoes] of valem) enviar(quadro, operacoes, depois);
    if (msg) avisar(msg, volta ? { desfazer: () => aplicarEm(volta, { msg: 'Alteração desfeita.', volta: null, depois: aoDesfazer }) } : {});
  }
  const aplicar = (quadro, operacoes, op = {}) => aplicarEm([[quadro, operacoes]], op.volta ? { ...op, volta: [[quadro, op.volta]] } : op);

  // ------------------------------------------------------------ leitura e atualização
  async function lerQuadro(id) {
    let novo = null;
    try {
      ({ quadro: novo } = await pedir(`${api}?quadro=${id}`));
    } catch (erro) {
      if (erro.status !== 404) { avisar(erro.message, { erro: true }); return; }
    }
    if (filas.get(id)?.ocupada) return; // já há outra mudança a caminho: a leitura dela vem depois
    const i = E.quadros.findIndex((q) => q.id === id);
    if (!novo) E.quadros = E.quadros.filter((q) => q.id !== id);
    else {
      novo.cor = E.quadros[i]?.cor || PALETA[E.quadros.length % PALETA.length];
      if (i === -1) E.quadros.push(novo);
      else E.quadros[i] = novo;
    }
    indexar();
    desenhar();
  }
  async function lerTudo() {
    const novos = await pedir(api);
    if (gravando()) return;
    receber(novos);
    desenhar();
  }
  let conferindo = false, sessao = true;
  /** O que outras pessoas mudaram chega sem recarregar a página; só os quadros que mudaram são lidos. */
  async function conferir() {
    if (document.hidden || conferindo || !sessao || gravando() || ocupada() || document.querySelector('.orb-pop, dialog[open]')) return;
    conferindo = true;
    try {
      const { marca, quadros } = await pedir(`${api}?versoes=1`);
      const mudaram = Object.keys(quadros).filter((id) => quadroDe(id)?.versao !== quadros[id]);
      const sairam = E.quadros.some((q) => !(q.id in quadros));
      if (marca !== E.marca || sairam || mudaram.length > 3) await lerTudo();
      else for (const id of mudaram) await lerQuadro(id);
    } catch (erro) {
      if (erro.status === 401) { sessao = false; avisar(erro.message, { erro: true }); }
    } finally { conferindo = false; }
  }
  setInterval(conferir, CONFERIR);
  document.addEventListener('visibilitychange', conferir);

  // ------------------------------------------------------------ as mudanças que as telas fazem
  const acompanhaDatas = (t, datas) => Boolean(t.q.motivos && 'fim' in datas && t.fim && t.fim !== datas.fim && !encerrada(t) && !t.pacote);
  /** O primeiro subitem com data passa a dizer as datas dos pacotes acima dele; desfazer devolve as que eles tinham. */
  function devolverPacotes(t) {
    const tinham = [], acima = (x) => indice.get(`${x.q.id}:${x.pai}`);
    for (let p = acima(t); p && !p.dos_subitens; p = acima(p)) tinham.push([chaveDe(p), { inicio: p.inicio || '', fim: p.fim || '', prazo: p.prazo || '' }]);
    return tinham.length ? () => aplicar(t.q.id, tinham.flatMap(([chave, datas]) => {
      const p = indice.get(chave);
      return p && !p.dos_subitens ? Object.entries(datas).map(([campo, valor]) => mudanca(p, campo, valor)).filter(Boolean) : [];
    }), { volta: null }) : null;
  }
  function mudarDatas(t, datas, foco) {
    const operacoes = Object.entries(datas).map(([campo, valor]) => mudanca(t, campo, valor)).filter(Boolean);
    const [i, f] = 'prazo' in datas ? [datas.prazo, datas.prazo] : [datas.inicio, datas.fim], chave = chaveDe(t);
    aplicar(t.q.id, operacoes, {
      msg: i ? `${t.nome}: ${D.periodo(i, f)}.` : `${t.nome} ${t.prazo && !('prazo' in datas) ? 'ficou só com o prazo' : 'ficou sem data'}.`, foco,
      depois: acompanhaDatas(t, datas) ? () => pedirMotivo(chave) : null, aoDesfazer: devolverPacotes(t),
    });
  }
  /** Cancelar um pacote cancela o que ainda estava aberto dentro dele. */
  function operacoesDeStatus(t, status) {
    const junto = status === 'cancelado' ? descendentes(t).filter((x) => !encerrada(x)) : [];
    return [t, ...junto].map((x) => mudanca(x, 'etiqueta', status)).filter(Boolean);
  }
  function mudarStatus(t, status) {
    const operacoes = operacoesDeStatus(t, status), junto = operacoes.filter((o) => o.tarefa !== t.id).length;
    if (operacoes.length) aplicar(t.q.id, operacoes, { msg: `${t.nome}${junto ? ` e ${plural(junto, 'subitem', 'subitens')}` : ''}: ${t.q.status[status]}.` });
  }
  function mudarCampo(t, campo, valor, msg) {
    const operacao = mudanca(t, campo, valor);
    if (operacao) aplicar(t.q.id, [operacao], { msg });
  }
  /** Quem já estava continua na ordem em que estava: o primeiro é quem responde pela tarefa. */
  const juntarPessoas = (t, marcas) => [...t.pessoas.filter((p) => marcas.has(p)), ...[...marcas].filter((p) => !t.pessoas.includes(p))];
  function mudarPessoas(t, marcas) {
    const novas = juntarPessoas(t, marcas);
    mudarCampo(t, 'pessoas', novas, novas.length ? `${t.nome}: ${novas.map((p) => pessoaDe(p)?.nome).join(', ')}.` : `${t.nome} ficou sem responsável.`);
  }
  const opcoesResponsaveis = () => E.pessoas.map((p) => ({ id: p.id, nome: p.nome, sinal: avatar(p, 24), nota: p.sem_acesso ? 'Sem acesso ao programa' : '' }));
  const urlDe = (modelo, t) => modelo.replace('/_/', `/${encodeURIComponent(t.id)}/`);

  /** Nos quadros que acompanham reprogramações, pergunta por que a previsão mudou, sem obrigar a responder. */
  function pedirMotivo(chave) {
    const t = indice.get(chave), b = botaoDe(chave);
    if (!t || !b || document.querySelector('.orb-pop, dialog[open]')) return;
    const pop = popover(b, {
      classe: 'ag-motivo', rotulo: 'Por que a previsão mudou?',
      html: `<strong>Por que a previsão mudou?</strong><p>${esc(t.nome)} · ${t.fim ? `novo término ${esc(D.curto(t.fim, true))}` : 'ficou sem data'}</p>
        <div class="ag-motivos">${E.motivos.map(([id, nome]) => `<button type="button" data-motivo="${esc(id)}">${esc(nome)}</button>`).join('')}</div>
        <input type="text" maxlength="200" autocomplete="off" placeholder="Observação (opcional)" aria-label="Observação (opcional)">
        <button type="button" class="orb-link" data-depois>Informar depois</button>`,
    });
    pop.el.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-depois')) { pop.fechar(true); return; }
      const botoes = [...pop.el.querySelectorAll('button')];
      botoes.forEach((x) => { x.disabled = true; });
      try {
        await pedir(urlDe(t.q.motivos, t), { motivo: b.dataset.motivo, observacao: pop.el.querySelector('input').value });
        pop.fechar(true);
        avisar('Motivo registrado.');
      } catch (erro) {
        botoes.forEach((x) => { x.disabled = false; });
        avisar(erro.message, { erro: true });
      }
    });
  }

  // ------------------------------------------------------------ criar
  /** Cria no fim do grupo. `foco`: a partir da chave, o data-k de quem recebe o foco; `fica`: os filtros não escondem a nova. */
  function criar(q, { pessoa = '', ...campos }, { foco, fica = false } = {}) {
    const { status: inicial, ...padroes } = q.padroes || {};
    const etiqueta = campos.status || inicial || 'nao';
    const status = q.categorias[etiqueta] || etiqueta;
    const valores = { ...padroes, ...campos.campos };
    if (status !== etiqueta) valores.status = etiqueta;
    const tarefa = { id: crypto.randomUUID(), inicio: '', fim: '', prazo: '', ...campos, pessoa,
      ...(pessoa && { pessoas: [pessoa] }), status, campos: valores };
    if (status === 'feito') tarefa.conclusao = E.hoje;
    const chave = `${q.id}:${tarefa.id}`, ultima = q.tarefas.findLast((t) => t.grupo === tarefa.grupo);
    aplicar(q.id, [{ tipo: 'criar', tarefa, depois: ultima?.id || 'fim' }], {
      foco: foco?.(chave), volta: [{ tipo: 'excluir', tarefa: tarefa.id }],
      msg: `Tarefa criada em ${q.titulo}.${fica || passa({ ...tarefa, q, pessoas: tarefa.pessoas || [] }) ? '' : ' Os filtros atuais escondem ela.'}`,
    });
  }
  /**
   * A janela "Nova tarefa". `antes` e `depois`: campos a mais da tela, no começo e no fim; `ler` recebe o formulário e devolve
   * o que eles dizem. `ultimo`: { quadro, grupo } escolhidos da última vez; `aoCriar(q, campos)` cria e guarda os novos.
   */
  function abrirCriar(b, { nome: escrito = '', pessoa: quem = F.pessoa.size === 1 ? [...F.pessoa][0] : '', ultimo = {}, antes = '', depois = '', ler, aoCriar }) {
    const quadros = E.quadros.filter((q) => !F.quadro.size || F.quadro.has(q.id)), lista = quadros.length ? quadros : E.quadros;
    if (!lista.length) { avisar('Crie um quadro antes de criar tarefas.'); return; }
    const inicial = lista.find((q) => q.id === ultimo.quadro) || lista[0];
    const opcao = (id, nome, atual) => `<option value="${esc(id)}"${id === atual ? ' selected' : ''}>${esc(nome)}</option>`;
    const pop = popover(b, {
      classe: 'ag-criar', rotulo: 'Nova tarefa',
      html: `<form><strong>Nova tarefa</strong>
        <input name="nome" type="text" maxlength="120" required autocomplete="off" placeholder="O que precisa ser feito?" aria-label="Nome da tarefa" value="${esc(escrito)}" autofocus>
        ${antes}
        <label${lista.length === 1 ? ' hidden' : ''}>Quadro<select name="quadro">${lista.map((q) => opcao(q.id, q.titulo, inicial.id)).join('')}</select></label>
        <label data-grupos>Grupo<select name="grupo"></select></label>
        <label>Responsável<select name="pessoa">${opcao('', 'Ninguém ainda', quem)}${E.pessoas.map((p) => opcao(p.id, p.nome, quem)).join('')}</select></label>
        ${depois}
        <footer><button type="button" class="orb-botao orb-botao--secundario" data-fechar>Cancelar</button><button class="orb-botao">Criar tarefa</button></footer></form>`,
    });
    if (!pop) return;
    const form = pop.el.querySelector('form'), { nome, quadro, grupo, pessoa } = form.elements;
    const pintarGrupos = () => {
      const { grupos } = quadroDe(quadro.value);
      grupo.innerHTML = grupos.map((g) => opcao(g.id, g.nome, ultimo.grupo)).join('');
      pop.el.querySelector('[data-grupos]').hidden = grupos.length < 2;
    };
    pintarGrupos();
    quadro.addEventListener('change', pintarGrupos);
    form.querySelector('[data-fechar]').addEventListener('click', () => pop.fechar(true));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!nome.value.trim()) { nome.focus(); return; }
      const campos = { nome: nome.value.trim(), grupo: grupo.value, pessoa: pessoa.value, ...ler(form.elements) }, q = quadroDe(quadro.value);
      pop.fechar();
      aoCriar(q, campos);
    });
  }

  receber(dados);
  return {
    NINGUEM, MAX_RESPONSAVEIS, COR_PESSOA, E, F, indice, chaveDe, quadroDe, pessoaDe, encerrada, nomeStatus, corStatus, feriado, util, descendentes,
    lerEndereco, gravarEndereco, passa, filtrando, mudarFiltro, opcoes, pintarBarra, ponto, semPessoa,
    mudanca, aplicar, aplicarEm, gravado, lerQuadro, urlDe, mudarDatas, operacoesDeStatus, mudarStatus, mudarCampo, juntarPessoas, mudarPessoas, opcoesResponsaveis, criar, abrirCriar,
  };
};
