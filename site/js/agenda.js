/* Calendário da equipe: as tarefas de todos os quadros em calendário ou Gantt. Tudo acontece nesta tela:
   filtrar, criar, arrastar e editar. Cada mudança aparece na hora e é gravada pela API de operações do
   quadro da tarefa, com as mesmas regras e permissões dele; se o servidor recusar, a tela volta atrás. */
(() => {
  'use strict';
  const raiz = document.querySelector('[data-agenda]');
  if (!raiz) return;
  const { esc, normal, plural, pedir, avisar, confirmar, popover, fecharPopover, listar, escolher, avatar } = window.orbita;
  const D = window.orbitaDatas;
  const { api, agenda: equipe } = raiz.dataset;
  const palco = raiz.querySelector('[data-palco]'), abas = raiz.querySelector('.orb-abas'), barra = raiz.querySelector('.orb-barra');
  const CHAVE = 'equipe', NINGUEM = 'ninguem', MAX_RESPONSAVEIS = 10, LINHAS_ABERTAS = 150, CONFERIR = 30000;
  const PALETA = ['#579bfc', '#a25ddc', '#ff642e', '#037f4c', '#ff158a', '#0086c0', '#cab641', '#784bd1', '#bb3354', '#4eccc6', '#7f5347', '#9cd326'];
  const COR_PESSOA = { a: '#385ac8', b: '#98541f', c: '#196d59', d: '#7849ae', e: '#3d547d', f: '#a33a66' };
  const VOLTAR = '<button type="button" class="ag-voltar" data-c="voltar" aria-label="Voltar para a tarefa" title="Voltar">‹</button>';
  const DOS_SUBITENS = 'As datas desta tarefa vêm dos subitens. Mude as datas deles.';

  // ------------------------------------------------------------ estado
  let E = null; // o que veio do servidor, com as mudanças desta tela já aplicadas
  const indice = new Map(); // "quadro:tarefa" → tarefa
  const chaveDe = (t) => `${t.q.id}:${t.id}`;
  const quadroDe = (id) => E.quadros.find((q) => q.id === id);
  const pessoaDe = (id) => E.pessoas.find((p) => p.id === id);
  const encerrada = (t) => t.status === 'feito' || t.status === 'cancelado';
  const nomeStatus = (t) => t.q.status[t.status] || t.status;
  const feriado = (dia) => E.feriados.find((f) => f.inicio <= dia && dia <= f.fim)?.nome || '';
  function indexar() {
    indice.clear();
    for (const q of E.quadros) {
      for (const t of q.tarefas) {
        t.q = q;
        t.pessoas ||= [];
        t.vinculos ||= [];
        indice.set(chaveDe(t), t);
      }
    }
  }
  function receber(dados) {
    const cores = new Map(E?.quadros.map((q) => [q.id, q.cor])); // um quadro novo não troca a cor dos outros
    E = dados;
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

  // ------------------------------------------------------------ filtros (no endereço) e preferências (no navegador)
  const F = { busca: '', pessoa: new Set(), quadro: new Set(), status: new Set() };
  const V = { visao: 'calendario', modo: 'mes', datas: '', cor: 'status', agrupar: 'quadro', base: true, criticas: false, concluidas: false, ultimo: {} };
  const GAVETA = `orbita:agenda:${equipe}`;
  try { Object.assign(V, JSON.parse(localStorage.getItem(GAVETA)) || {}); } catch { /* sem preferências guardadas */ }
  V.ultimo ||= {};
  const guardar = () => { try { localStorage.setItem(GAVETA, JSON.stringify(V)); } catch { /* navegação privada */ } };
  function lerEndereco() {
    const p = new URL(location.href).searchParams, valores = (nome) => (p.get(nome) || '').split(',').filter(Boolean);
    const validos = { pessoa: (id) => id === NINGUEM || pessoaDe(id), quadro: quadroDe, status: (id) => id in E.status };
    for (const [nome, vale] of Object.entries(validos)) F[nome] = new Set(valores(nome).filter(vale));
    F.busca = p.get('busca') || '';
    if (['calendario', 'gantt'].includes(p.get('visao'))) V.visao = p.get('visao');
    const dia = p.get('dia') || (p.get('mes') ? `${p.get('mes')}-01` : '');
    calendario.ir(CHAVE, /^\d{4}-\d{2}-\d{2}$/.test(dia) && Number.isFinite(+D.em(dia)) ? dia : E.hoje, V.modo);
  }
  function gravarEndereco() {
    const url = new URL(location.href), p = url.searchParams;
    const por = (nome, valor) => (valor ? p.set(nome, valor) : p.delete(nome));
    for (const nome of ['pessoa', 'quadro', 'status']) por(nome, [...F[nome]].join(','));
    por('busca', F.busca.trim());
    por('visao', V.visao === 'gantt' ? 'gantt' : '');
    por('mes', '');
    por('dia', '');
    history.replaceState(null, '', url);
  }
  /** `menos`: um filtro que não conta, para a legenda mostrar também o que ele esconde. */
  function passa(t, menos = '') {
    if (menos !== 'quadro' && F.quadro.size && !F.quadro.has(t.q.id)) return false;
    // canceladas só aparecem quando alguém pede por elas
    if (F.status.size && menos !== 'status' ? !F.status.has(t.status) : t.status === 'cancelado' && !F.status.has('cancelado')) return false;
    if (menos !== 'pessoa' && F.pessoa.size && !(t.pessoas.length ? t.pessoas.some((p) => F.pessoa.has(p)) : F.pessoa.has(NINGUEM))) return false;
    const termos = normal(F.busca).split(/\s+/).filter(Boolean);
    if (!termos.length) return true;
    const texto = normal([t.nome, t.q.titulo, nomeStatus(t), ...t.pessoas.map((p) => pessoaDe(p)?.nome || '')].join(' '));
    return termos.every((termo) => texto.includes(termo));
  }
  const filtrando = () => Boolean(F.busca.trim() || F.pessoa.size || F.quadro.size || F.status.size);
  function mudarFiltro(nome, valores) {
    F[nome] = valores;
    gravarEndereco();
    desenhar();
  }
  function limparFiltros() {
    Object.assign(F, { busca: '', pessoa: new Set(), quadro: new Set(), status: new Set() });
    campoBusca.value = '';
    gravarEndereco();
    desenhar();
  }

  // ------------------------------------------------------------ gravação
  /* As mudanças de um quadro vão uma de cada vez, na ordem em que foram feitas; quando a fila dele esvazia, ele é
     lido de novo, porque o servidor recalcula pacotes, caminho crítico e conflitos. */
  const filas = new Map();
  function enviar(quadro, operacoes, depois) {
    if (!filas.has(quadro)) filas.set(quadro, { itens: [], depois: [], ocupada: false, fim: Promise.resolve() });
    const fila = filas.get(quadro);
    fila.itens.push(operacoes);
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

  /** Uma mudança de campo, ou nada quando o valor já é esse. */
  function mudanca(t, campo, valor) {
    const antes = campo === 'pessoas' ? t.pessoas : campo === 'avanco' ? t.informado ?? '' : t[campo] ?? '';
    return JSON.stringify(antes) === JSON.stringify(valor) ? null : { tipo: 'campo', tarefa: t.id, campo, antes, valor };
  }
  function aplicarAqui(q, operacoes) {
    for (const o of operacoes) {
      if (o.tipo === 'criar') { q.tarefas.push({ ...o.tarefa }); continue; }
      const t = q.tarefas.find((x) => x.id === o.tarefa);
      if (!t) continue;
      if (o.tipo === 'excluir') {
        const fora = new Set([t, ...descendentes(t)]);
        q.tarefas = q.tarefas.filter((x) => !fora.has(x));
      } else if (o.campo === 'avanco') t.informado = t.avanco = o.valor === '' ? undefined : o.valor;
      else {
        t[o.campo] = o.valor;
        if (o.campo === 'status' && !t.pacote) t.avanco = o.valor === 'feito' ? 100 : o.valor === 'cancelado' ? undefined : t.informado ?? (o.valor === 'nao' ? 0 : undefined);
      }
    }
    indexar();
  }
  /** Mostra a mudança na hora, grava e oferece desfazer. `volta`: as operações contrárias, ou null para não oferecer;
      `aoDesfazer`: o que mais precisa voltar com elas. */
  function aplicar(quadro, operacoes, { msg = '', foco, volta, depois, aoDesfazer } = {}) {
    const q = quadroDe(quadro);
    if (!q || !operacoes.length) { desenhar({ foco }); return; }
    if (volta === undefined) volta = operacoes.map((o) => ({ ...o, antes: o.valor, valor: o.antes })).reverse();
    aplicarAqui(q, operacoes);
    desenhar({ foco });
    enviar(quadro, operacoes, depois);
    if (msg) avisar(msg, volta ? { desfazer: () => aplicar(quadro, volta, { msg: 'Alteração desfeita.', volta: null, depois: aoDesfazer }) } : {});
  }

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
    const dados = await pedir(api);
    if (gravando()) return;
    receber(dados);
    desenhar();
  }
  let conferindo = false, sessao = true;
  /** O que outras pessoas mudaram chega sem recarregar a página; só os quadros que mudaram são lidos. */
  async function conferir() {
    // enquanto alguém arrasta, escreve ou escolhe algo, a tela não muda debaixo do ponteiro
    if (document.hidden || conferindo || !sessao || gravando() || calendario.arrastando() || gantt.arrastando() || document.querySelector('.orb-pop, dialog[open]')) return;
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

  // ------------------------------------------------------------ mudanças que a tela faz
  const corStatus = (t) => `var(--st-${t.status})`;
  /** Quem trabalha em vários lugares aparece na cor e no grupo da pessoa filtrada, quando há uma. */
  const principal = (t) => pessoaDe(t.pessoas.find((p) => F.pessoa.has(p)) || t.pessoas[0]);
  const corDe = (t) => (V.cor === 'quadro' ? t.q.cor : V.cor === 'pessoa' ? COR_PESSOA[principal(t)?.avatar] || '#c5c7d0' : corStatus(t));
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
  function mudarStatus(t, status) {
    // cancelar um pacote cancela o que ainda estava aberto dentro dele
    const junto = status === 'cancelado' ? descendentes(t).filter((x) => !encerrada(x)) : [];
    const operacoes = [t, ...junto].map((x) => mudanca(x, 'status', status)).filter(Boolean);
    if (!operacoes.length) return;
    aplicar(t.q.id, operacoes, { msg: `${t.nome}${junto.length ? ` e ${plural(junto.length, 'subitem', 'subitens')}` : ''}: ${t.q.status[status]}.` });
  }
  function mudarCampo(t, campo, valor, msg) {
    const operacao = mudanca(t, campo, valor);
    if (operacao) aplicar(t.q.id, [operacao], { msg });
  }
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

  async function ligar(de, para) {
    const antes = indice.get(de), t = indice.get(para);
    if (!antes || !t) return;
    if (antes.q !== t.q) { avisar('Só dá para vincular tarefas do mesmo quadro.'); return; }
    if (t.vinculos.some((v) => v.id === antes.id)) { avisar(`“${t.nome}” já depende de “${antes.nome}”.`); return; }
    const quadro = t.q.id, url = urlDe(t.q.vinculos, t);
    await filas.get(quadro)?.fim; // o ajuste parte do que já está gravado
    try {
      const resposta = await pedir(url, { id: antes.id });
      await lerQuadro(quadro);
      const criado = `“${t.nome}” agora depende de “${antes.nome}”.`, desfazer = () => desligar(quadro, url, antes.id);
      if (resposta.ajuste.length && (await oferecerAjuste(quadro, criado, resposta, desfazer))) return;
      avisar([criado, ...(resposta.ajuste.length ? [] : resposta.pendencias.map((p) => `${p.nome}: ${p.motivo}`))].join(' '), { desfazer });
    } catch (erro) { avisar(erro.message, { erro: true }); }
  }
  async function desligar(quadro, url, id) {
    try {
      await pedir(url, { id, remover: true });
      await lerQuadro(quadro);
      avisar('Vínculo desfeito.');
    } catch (erro) { avisar(erro.message, { erro: true }); }
  }
  /** As datas nunca mudam sozinhas por causa de um vínculo: o ajuste só vale depois do sim. */
  async function oferecerAjuste(quadro, criado, { ajuste, pendencias }, desfazer) {
    const nomes = ajuste.map(({ id }) => indice.get(`${quadro}:${id}`)?.nome).filter(Boolean);
    const lista = nomes.slice(0, 5).join(', ') + (nomes.length > 5 ? ` e mais ${nomes.length - 5}` : '');
    const texto = `${criado} Para respeitar os vínculos, ${plural(nomes.length, 'tarefa precisa', 'tarefas precisam')} mudar de data: ${lista}.` +
      pendencias.map((p) => ` ${p.nome}: ${p.motivo}`).join('');
    if (!(await confirmar({ titulo: 'Ajustar as datas?', texto, acao: 'Ajustar as datas', cancelar: 'Manter como estão' }))) return false;
    const operacoes = ajuste.flatMap((novo) => {
      const t = indice.get(`${quadro}:${novo.id}`);
      return t ? ['inicio', 'fim', 'prazo'].map((campo) => mudanca(t, campo, novo[campo] || '')).filter(Boolean) : [];
    });
    aplicar(quadro, operacoes, { msg: 'Vínculo criado e datas ajustadas.', aoDesfazer: desfazer });
    return true;
  }

  // ------------------------------------------------------------ calendário
  /** As datas que o calendário sabe mostrar. `soLer`: por que elas não mudam arrastando. */
  const DATAS = {
    crono: { nome: 'Cronograma', ler: (t) => [t.inicio, t.fim] },
    fim: { nome: 'Término', ler: (t) => [t.fim, t.fim] },
    prazo: { nome: 'Prazo', ler: (t) => [t.prazo, t.prazo] },
    conclusao: { nome: 'Conclusão', ler: (t) => [t.conclusao, t.conclusao], soLer: 'A data de conclusão é registrada quando a tarefa é concluída.' },
  };
  const noCronograma = () => V.datas === 'crono' || V.datas === 'fim';
  /** Sem cronograma, a tarefa aparece no prazo; arrastá-la muda o prazo. */
  const soPrazo = (t) => Boolean(noCronograma() && !t.inicio && t.prazo);
  /** Com muitas tarefas longas, as barras tomariam todas as semanas: começa só pelo término. */
  function datasIniciais() {
    const dias = [...indice.values()].filter((t) => t.inicio && !t.dos_subitens).map((t) => D.entre(t.inicio, t.fim));
    return dias.filter((n) => n > 14).length > dias.length / 2 ? 'fim' : 'crono';
  }
  function moverNoCalendario(id, inicio, fim, foco) {
    const t = indice.get(id);
    if (!t) return;
    if (V.datas === 'prazo' || soPrazo(t)) { mudarDatas(t, { prazo: inicio }, foco); return; }
    if (V.datas === 'crono' || !fim || !t.inicio || t.marco) { mudarDatas(t, { inicio, fim }, foco); return; }
    // só o término mudou: o começo fica onde está
    if (fim < t.inicio) {
      desenhar({ foco });
      avisar(`“${t.nome}” começa em ${D.curto(t.inicio, true)}. O término não pode ser antes disso.`);
      return;
    }
    mudarDatas(t, { inicio: t.inicio, fim }, foco);
  }
  function abrirPop(b, { rotulo, classe, focar, html, aoAcao }) {
    const pop = popover(b, { rotulo, classe, html });
    if (!pop) return null;
    if (aoAcao) pop.el.addEventListener('click', (e) => { const alvo = e.target.closest('[data-op]'); if (alvo) aoAcao(alvo.dataset.op, alvo); });
    if (focar) pop.el.querySelector(focar)?.focus({ preventScroll: true });
    return pop.el;
  }
  const comuns = { raiz: palco, esc, feriado, hoje: () => E.hoje, desenhar: (op) => desenhar(op), fecharPop: fecharPopover, abrir: (id, b) => abrirCartao(id, b), avisar: (texto) => avisar(texto) };
  const calendario = window.criarCalendario({ ...comuns, abrirPop, mover: moverNoCalendario, criar: (dia, b) => abrirCriar(b, dia) });
  const avatares = (t, quantos, tamanho) => {
    const lista = t.pessoas.map(pessoaDe).filter(Boolean);
    return lista.slice(0, quantos).map((p) => avatar(p, tamanho)).join('') + (lista.length > quantos ? `<small class="ag-mais">+${lista.length - quantos}</small>` : '');
  };
  function htmlCalendario(tarefas) {
    const modo = DATAS[V.datas], eventos = [], soltos = [];
    for (const t of tarefas) {
      if (noCronograma() && t.dos_subitens) continue; // aparecem os subitens, que têm as datas
      const prazo = soPrazo(t), [i, f] = prazo ? [t.prazo, t.prazo] : modo.ler(t), marco = noCronograma() && t.marco && !t.pacote;
      if (!i && (modo.soLer || encerrada(t))) continue;
      (i ? eventos : soltos).push({
        id: chaveDe(t), nome: t.nome, inicio: i || '', fim: f || '', cor: corDe(t),
        detalhe: [nomeStatus(t), t.q.titulo, t.pessoas.map((p) => pessoaDe(p)?.nome).filter(Boolean).join(', '), prazo && 'só prazo'].filter(Boolean).join(' · '),
        extra: avatares(t, 1, 18), fixo: modo.soLer || '', ponto: marco, estica: V.datas === 'crono' && !marco && !prazo,
        leve: prazo, riscado: t.status === 'cancelado',
      });
    }
    return calendario.html(CHAVE, {
      eventos, soltos: modo.soLer ? null : soltos, cria: E.planejador && !modo.soLer && E.quadros.length > 0,
      controles: ajuste('Datas', 'datas', Object.entries(DATAS).map(([id, d]) => [id, d.nome])) + ajuste('Cor', 'cor', [['status', 'Status'], ['quadro', 'Quadro'], ['pessoa', 'Pessoa']]),
    }) + legenda();
  }
  const ajuste = (rotulo, campo, itens) =>
    `<label class="qc-escolha">${rotulo}<select data-ag-ajuste="${campo}" data-k="ajuste:${campo}">${itens.map(([id, nome]) => `<option value="${id}"${id === V[campo] ? ' selected' : ''}>${nome}</option>`).join('')}</select></label>`;
  /** A legenda das cores também filtra: um clique mostra só aquele valor. */
  function legenda() {
    const contagem = new Map(), soma = (id) => contagem.set(id, (contagem.get(id) || 0) + 1);
    for (const t of indice.values()) {
      if (!passa(t, V.cor)) continue;
      if (V.cor === 'status') soma(t.status);
      else if (V.cor === 'quadro') soma(t.q.id);
      else if (t.pessoas.length) t.pessoas.forEach(soma);
      else soma(NINGUEM);
    }
    const itens = opcoes(V.cor).filter((i) => contagem.has(i.id) || F[V.cor].has(i.id));
    if (!itens.length) return '';
    return `<div class="qc ag-legenda" role="group" aria-label="Legenda. Clique para filtrar">${itens.map((i) =>
      `<button type="button" class="qc-chip" data-ag-filtro="${esc(i.id)}" data-k="legenda:${esc(i.id)}" aria-pressed="${F[V.cor].has(i.id)}">${i.sinal}${esc(i.nome)}<small>${contagem.get(i.id) || 0}</small></button>`).join('')}</div>`;
  }

  // ------------------------------------------------------------ Gantt
  const abertos = new Map(), ultimos = new Map(); // grupos que a pessoa abriu ou recolheu, e como estão na tela
  const gantt = window.criarGantt({
    ...comuns, ligar,
    mudar(id, datas, foco) { const t = indice.get(id); if (t) mudarDatas(t, datas, foco); },
    recolher(grupo) { abertos.set(grupo, !ultimos.get(grupo)); },
  });
  function linhaDoGantt(t) {
    return {
      id: chaveDe(t), nome: t.nome, inicio: t.inicio || t.prazo, fim: t.fim || t.prazo, soPrazo: !t.inicio, cor: corStatus(t),
      detalhe: [nomeStatus(t), V.agrupar === 'pessoa' && t.q.titulo].filter(Boolean).join(' · '), avanco: t.avanco, marco: t.marco && !t.pacote, pacote: t.pacote,
      fixo: t.dos_subitens ? DOS_SUBITENS : '', riscado: t.status === 'cancelado', critica: t.critica && t.status !== 'feito', folga: t.folga,
      base: V.base && t.base ? t.base : null, vinculos: t.vinculos.map((v) => ({ id: `${t.q.id}:${v.id}`, conflito: v.conflito })), depois: avatares(t, 2, 22),
    };
  }
  function htmlGantt(tarefas) {
    const prontas = tarefas.filter((t) => t.status === 'feito').length;
    const visiveis = tarefas.filter((t) => {
      const data = t.inicio || t.prazo;
      if (t.status === 'feito' && !V.concluidas && !F.status.has('feito')) return false;
      if (V.criticas) return t.critica && data;
      return data || (!t.pacote && !encerrada(t));
    });
    const porPessoa = V.agrupar === 'pessoa', grupos = new Map();
    const juntar = (id, nome, cor, t) => { if (!grupos.has(id)) grupos.set(id, { id, nome, cor, linhas: [] }); grupos.get(id).linhas.push(linhaDoGantt(t)); };
    if (porPessoa) {
      const lugar = new Map(E.pessoas.map((p, i) => [p.id, i]));
      const ordem = (t) => lugar.get(principal(t)?.id) ?? lugar.size;
      visiveis.sort((a, b) => ordem(a) - ordem(b) || (a.inicio || a.prazo || '9').localeCompare(b.inicio || b.prazo || '9'));
      for (const t of visiveis) { const p = principal(t); juntar(p ? `p:${p.id}` : 'p:', p?.nome || 'Sem responsável', COR_PESSOA[p?.avatar] || '#c5c7d0', t); }
    } else for (const t of visiveis) juntar(`q:${t.q.id}`, t.q.titulo, t.q.cor, t);
    [...grupos.values()].forEach((g, k) => { g.aberto = abertos.get(g.id) ?? (visiveis.length <= LINHAS_ABERTAS || k === 0); ultimos.set(g.id, g.aberto); });
    const temBase = E.quadros.some((q) => q.tarefas.some((t) => t.base));
    const chip = (campo, sinal, nome, impedimento = '') =>
      `<button type="button" class="qc-chip" data-ag-chip="${campo}" data-k="chip:${campo}" aria-pressed="${V[campo] && !impedimento}"${impedimento ? ` disabled title="${impedimento}"` : ''}>${sinal}${nome}</button>`;
    return gantt.html(CHAVE, {
      grupos: [...grupos.values()], ligar: E.planejador,
      vazio: V.criticas ? 'Nenhuma tarefa aberta no caminho crítico.' : 'Nenhuma tarefa para mostrar.',
      controles: ajuste('Agrupar por', 'agrupar', [['quadro', 'Quadro'], ['pessoa', 'Pessoa']]) +
        chip('base', '<i class="qg-e-base" aria-hidden="true"></i>', 'Linha de base', temBase ? '' : 'Nenhum quadro tem linha de base salva') +
        chip('criticas', '<i class="qg-e-critica" aria-hidden="true"></i>', 'Só caminho crítico') +
        (prontas && !F.status.has('feito') ? chip('concluidas', '', `Concluídas (${prontas})`) : ''),
      nota: E.planejador ? ' Os vínculos ligam tarefas do mesmo quadro, e o caminho crítico é calculado em cada quadro.' : ' O caminho crítico é calculado em cada quadro.',
      legenda: opcoes('status').filter((s) => visiveis.some((t) => t.status === s.id)).map((s) => `<span><i style="background:var(--st-${s.id})"></i>${esc(s.nome)}</span>`).join('') +
        (V.base && temBase ? '<span><i class="qg-e-base"></i>Linha de base</span>' : '') + '<span><i class="qg-e-critica"></i>Caminho crítico</span>' +
        (visiveis.some((t) => t.marco) ? '<span><i class="qg-e-marco"></i>Marco</span>' : '') + (E.feriados.length ? '<span><i class="qg-e-feriado"></i>Feriado</span>' : ''),
    });
  }

  // ------------------------------------------------------------ desenho
  const hojeNa = (el) => el.querySelector('.qm-g-hoje, .qc-dia.is-hoje')?.offsetLeft || 0;
  const lerRolagens = () => new Map([...palco.querySelectorAll('[data-rolagem-m]')].map((el) => [el.dataset.rolagemM, [el.scrollLeft - hojeNa(el), el.scrollTop]]));
  /** As datas na tela ficam paradas quando o período muda de tamanho; na primeira vez, a tela abre em hoje. */
  function devolverRolagens(antes) {
    for (const el of palco.querySelectorAll('[data-rolagem-m]')) {
      const x = hojeNa(el), [dx, y] = antes.get(el.dataset.rolagemM) || [x && -el.clientWidth / 4, 0];
      el.scrollLeft = x + dx;
      el.scrollTop = y;
    }
  }
  /** O botão da tarefa na tela: a barra ou o evento e, se ela foi aberta pelo nome no Gantt, o nome. */
  function botaoDe(chave, anterior) {
    const id = CSS.escape(chave), nome = `.qm-tarefa[data-g-abrir="${id}"]`;
    return (anterior?.matches('.qm-tarefa') && palco.querySelector(nome)) || palco.querySelector(`[data-cal-ev="${id}"], [data-barra="${id}"]`) || palco.querySelector(nome);
  }
  function recado(total) {
    if (!E.quadros.length) return `<div class="ag-vazio"><strong>Esta equipe ainda não tem quadros</strong><p>Crie um quadro no menu ao lado para começar a planejar.</p></div>`;
    if (!indice.size) return `<div class="ag-vazio"><strong>Nenhuma tarefa ainda</strong><p>${E.planejador ? 'Clique num dia do calendário para criar a primeira.' : 'As tarefas dos quadros da equipe vão aparecer aqui.'}</p></div>`;
    if (!total) return '<div class="ag-vazio"><strong>Nenhuma tarefa com estes filtros</strong><p><button type="button" class="orb-link" data-ag="limpar">Limpar filtros</button></p></div>';
    return '';
  }
  function desenhar({ foco } = {}) {
    const ativo = document.activeElement, k = foco === undefined && palco.contains(ativo) ? ativo.getAttribute('data-k') : foco;
    const tarefas = [...indice.values()].filter((t) => passa(t)), rolagens = lerRolagens(), aviso = recado(tarefas.length);
    palco.innerHTML = aviso + (!E.quadros.length || (V.visao === 'gantt' && aviso) ? '' : V.visao === 'gantt' ? htmlGantt(tarefas) : htmlCalendario(tarefas));
    devolverRolagens(rolagens);
    if (V.visao === 'gantt') gantt.desenhado();
    else V.modo = calendario.ver(CHAVE).modo;
    guardar();
    pintarBarra(tarefas.length);
    if (k) palco.querySelector(`[data-k="${CSS.escape(k)}"]`)?.focus({ preventScroll: true });
    if (cartao) {
      const b = botaoDe(cartao.chave, cartao.pop.gatilho);
      if (b) { cartao.pop.gatilho = b; b.setAttribute('aria-expanded', 'true'); }
      if (!cartao.painel) pintarCartao();
    }
  }

  // ------------------------------------------------------------ barra de filtros
  const campoBusca = barra.querySelector('[data-ag-busca]');
  const ponto = (status) => `<i class="orb-ponto" data-status="${status}" aria-hidden="true"></i>`;
  const cor = (valor) => `<i class="orb-cor" style="--cor:${valor}" aria-hidden="true"></i>`;
  const semPessoa = (tamanho) => `<span class="orb-sem-pessoa" style="width:${tamanho}px;height:${tamanho}px" aria-hidden="true"></span>`;
  function opcoes(nome, tamanho = 18) {
    if (nome === 'status') return Object.entries(E.status).map(([id, texto]) => ({ id, nome: texto, sinal: ponto(id) }));
    if (nome === 'quadro') return E.quadros.map((q) => ({ id: q.id, nome: q.titulo, sinal: cor(q.cor) }));
    return [...E.pessoas.map((p) => ({ id: p.id, nome: p.id === E.eu ? `${p.nome} (você)` : p.nome, sinal: avatar(p, tamanho) })), { id: NINGUEM, nome: 'Sem responsável', sinal: semPessoa(tamanho) }];
  }
  const ROTULOS = { pessoa: 'Pessoa', quadro: 'Quadro', status: 'Status' };
  function pintarBarra(total) {
    for (const [nome, rotulo] of Object.entries(ROTULOS)) {
      const b = barra.querySelector(`[data-ag="${nome}"]`), escolhidos = opcoes(nome).filter((o) => F[nome].has(o.id));
      b.classList.toggle('is-ativo', escolhidos.length > 0);
      b.querySelector('span').textContent = !escolhidos.length ? rotulo : escolhidos.length === 1 ? `${rotulo}: ${escolhidos[0].nome}` : `${rotulo} (${escolhidos.length})`;
    }
    const minhas = F.pessoa.size === 1 && F.pessoa.has(E.eu);
    barra.querySelector('[data-ag="minhas"]').setAttribute('aria-pressed', String(minhas));
    barra.querySelector('[data-ag="limpar"]').hidden = !filtrando();
    barra.querySelector('[data-ag-info]').textContent = filtrando() ? plural(total, 'tarefa', 'tarefas') : '';
    for (const b of abas.children) b.setAttribute('aria-selected', String(b.dataset.visao === V.visao));
  }
  raiz.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ag]');
    if (!b) return;
    const { ag } = b.dataset;
    if (ag === 'criar') abrirCriar(b, E.hoje);
    else if (ag === 'limpar') { limparFiltros(); campoBusca.focus(); }
    else if (ag === 'minhas') mudarFiltro('pessoa', b.getAttribute('aria-pressed') === 'true' ? new Set() : new Set([E.eu]));
    else escolher(b, { rotulo: ROTULOS[ag], itens: opcoes(ag, 24), marcadas: F[ag], aoMudar: (marcas) => mudarFiltro(ag, marcas) });
  });
  let relogioBusca = 0;
  campoBusca.addEventListener('input', () => {
    clearTimeout(relogioBusca);
    relogioBusca = setTimeout(() => { F.busca = campoBusca.value; gravarEndereco(); desenhar(); }, 140);
  });
  campoBusca.addEventListener('keydown', (e) => { if (e.key === 'Escape' && campoBusca.value) { e.preventDefault(); campoBusca.value = ''; campoBusca.dispatchEvent(new Event('input')); } });
  function trocarVisao(visao) {
    fecharPopover();
    V.visao = visao;
    gravarEndereco();
    desenhar();
  }
  abas.addEventListener('click', (e) => { const b = e.target.closest('[data-visao]'); if (b) trocarVisao(b.dataset.visao); });
  abas.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const lista = [...abas.children], outra = lista[(lista.indexOf(document.activeElement) + 1) % lista.length];
    outra.focus();
    trocarVisao(outra.dataset.visao);
  });
  palco.addEventListener('change', (e) => {
    const campo = e.target.dataset?.agAjuste;
    if (!campo) return;
    V[campo] = e.target.value;
    desenhar({ foco: e.target.dataset.k });
  });
  palco.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-ag-chip]'), valor = e.target.closest('[data-ag-filtro]');
    if (chip) { V[chip.dataset.agChip] = !V[chip.dataset.agChip]; desenhar({ foco: chip.dataset.k }); }
    if (valor) {
      const marcas = new Set(F[V.cor]);
      if (!marcas.delete(valor.dataset.agFiltro)) marcas.add(valor.dataset.agFiltro);
      mudarFiltro(V.cor, marcas);
    }
  });

  // ------------------------------------------------------------ cartão da tarefa
  let cartao = null; // { chave, pop, painel (uma escolha aberta dentro dele) }
  function abrirCartao(chave, b) {
    const t = indice.get(chave);
    if (!t) return;
    const pop = popover(b, {
      classe: 'ag-cartao', rotulo: `Tarefa ${t.nome}`,
      aoFechar() {
        if (cartao?.pop !== pop) return;
        const { terminar } = cartao;
        cartao = null;
        terminar?.();
      },
    });
    if (!pop) return;
    cartao = { chave, pop, painel: false };
    pop.el.addEventListener('click', (e) => {
      const alvo = e.target.closest('[data-c]');
      if (!alvo || alvo.disabled) return;
      const atual = indice.get(cartao?.chave);
      if (alvo.dataset.c === 'fechar') pop.fechar(true);
      else if (alvo.dataset.c === 'voltar') voltarAoCartao();
      else if (alvo.dataset.c === 'ir') { const outra = indice.get(alvo.dataset.id); if (outra) { cartao.chave = alvo.dataset.id; desenhar(); } }
      else if (atual) PAINEIS[alvo.dataset.c](atual, alvo);
    });
    pop.el.addEventListener('input', (e) => { if (e.target.matches('[data-avanco]')) e.target.nextElementSibling.textContent = `${e.target.value}%`; });
    pop.el.addEventListener('change', (e) => {
      const atual = e.target.matches('[data-avanco]') && indice.get(cartao?.chave);
      if (atual) mudarCampo(atual, 'avanco', Number(e.target.value), `${atual.nome}: ${e.target.value}% de avanço.`);
    });
    pintarCartao();
  }
  function voltarAoCartao() {
    if (!cartao) return;
    cartao.painel = false;
    pintarCartao();
  }
  /** Uma área limpa dentro do cartão para a escolha da vez. */
  function painel(classe) {
    const el = Object.assign(document.createElement('div'), { className: classe, tabIndex: -1 });
    cartao.painel = true;
    cartao.pop.el.replaceChildren(el);
    el.focus({ preventScroll: true }); // o teclado continua dentro do cartão
    return el;
  }
  function escolherData(titulo, inicio, fim, gravar, sugestao = '') {
    const caixa = painel('ag-datas');
    const abrir = (_, { classe, html }) => {
      caixa.innerHTML = `${VOLTAR}<div class="${classe}">${html}</div>`;
      return caixa.lastElementChild;
    };
    window.calendarioItem(cartao.pop.gatilho, inicio, fim, gravar, abrir, voltarAoCartao, sugestao, titulo);
  }
  const PAINEIS = {
    status(t) {
      listar(painel('orb-lista-opcoes'), {
        rotulo: 'Status', unica: true, antes: VOLTAR, marcadas: [t.status],
        itens: Object.entries(t.q.status).map(([id, nome]) => ({ id, nome, sinal: ponto(id) })),
        aoMudar: ([status]) => { voltarAoCartao(); mudarStatus(indice.get(chaveDe(t)) || t, status); },
      });
    },
    pessoas(t) {
      const chave = chaveDe(t);
      listar(painel('orb-lista-opcoes'), {
        rotulo: 'Responsáveis', antes: VOLTAR, marcadas: t.pessoas, limite: MAX_RESPONSAVEIS,
        itens: E.pessoas.map((p) => ({ id: p.id, nome: p.nome, sinal: avatar(p, 24), nota: p.sem_acesso ? 'Sem acesso ao programa' : '' })),
        aoMudar(marcas) {
          const atual = indice.get(chave);
          if (!atual) return;
          const novos = [...atual.pessoas.filter((p) => marcas.has(p)), ...[...marcas].filter((p) => !atual.pessoas.includes(p))];
          mudarCampo(atual, 'pessoas', novos, novos.length ? `${atual.nome}: ${novos.map((p) => pessoaDe(p)?.nome).join(', ')}.` : `${atual.nome} ficou sem responsável.`);
        },
      });
    },
    crono(t) {
      const gravar = (i, f) => { const atual = indice.get(chaveDe(t)); if (atual) mudarDatas(atual, { inicio: i, fim: atual.marco ? i : f }); };
      escolherData(t.marco ? 'Data do marco' : 'Cronograma', t.inicio || '', t.marco ? null : t.fim || '', gravar);
    },
    prazo(t) {
      escolherData('Prazo', t.prazo || '', null, (prazo) => { const atual = indice.get(chaveDe(t)); if (atual) mudarDatas(atual, { prazo }); }, t.fim || '');
    },
    nome(t, b) {
      const campo = Object.assign(document.createElement('input'), { className: 'ag-cartao__campo', maxLength: 120, value: t.nome, type: 'text' });
      campo.setAttribute('aria-label', 'Nome da tarefa');
      let feito = false;
      const gravar = (valor) => {
        if (feito) return;
        feito = true;
        if (cartao) Object.assign(cartao, { painel: false, terminar: null });
        const nome = valor.trim(), atual = indice.get(chaveDe(t));
        if (nome && atual && nome !== atual.nome) mudarCampo(atual, 'nome', nome, 'Nome alterado.');
        else if (cartao) pintarCartao();
      };
      campo.addEventListener('keydown', (e) => {
        if (!['Enter', 'Escape'].includes(e.key)) return;
        e.preventDefault();
        e.stopPropagation(); // Esc desiste do nome, sem fechar o cartão
        gravar(e.key === 'Enter' ? campo.value : '');
      });
      campo.addEventListener('blur', () => gravar(campo.value));
      Object.assign(cartao, { painel: true, terminar: () => gravar(campo.value) }); // enquanto se escreve, a tela não redesenha o cartão
      b.replaceWith(campo);
      campo.focus();
      campo.select();
    },
  };
  function pintarCartao() {
    const { chave, pop } = cartao, t = indice.get(chave), ativo = document.activeElement;
    if (!t) { pop.fechar(); return; }
    const dentro = pop.el.contains(ativo), alvo = ativo.matches('[data-avanco]') ? '[data-avanco]' : ativo.dataset.c ? `[data-c="${ativo.dataset.c}"]` : '';
    const pessoas = t.pessoas.map(pessoaDe).filter(Boolean), endereco = `${t.q.url}?tarefa=${encodeURIComponent(t.id)}&aba=campos`;
    const linha = (rotulo, conteudo) => `<div><dt>${rotulo}</dt><dd>${conteudo}</dd></div>`;
    const campo = (acao, conteudo, dica, preso) => `<button type="button" class="ag-campo" data-c="${acao}"${preso ? ` disabled title="${esc(preso)}"` : ` title="${dica}"`}>${conteudo}</button>`;
    const vazio = (texto) => `<span class="ag-campo__vazio">${texto}</span>`;
    const quem = pessoas.length ? pessoas.slice(0, 4).map((p) => avatar(p, 24)).join('') + `<span>${esc(pessoas.length > 2 ? plural(pessoas.length, 'pessoa', 'pessoas') : pessoas.map((p) => p.nome).join(', '))}</span>` : semPessoa(24) + vazio('Ninguém ainda');
    const livre = !t.pacote && !t.ligada && !encerrada(t);
    const avanco = livre
      ? `<div class="ag-avanco"><input type="range" min="0" max="100" step="5" value="${t.avanco ?? 0}" data-avanco aria-label="Avanço de ${esc(t.nome)}"><output>${t.avanco == null ? 'N/D' : `${t.avanco}%`}</output></div>`
      : `<div class="ag-avanco"><progress max="100" value="${t.avanco ?? 0}"></progress><output>${t.avanco == null ? 'N/D' : `${t.avanco}%`}</output>${t.pacote ? '<small>dos subitens</small>' : t.ligada ? '<small>de outro quadro</small>' : ''}</div>`;
    const anteriores = t.vinculos.map((v) => [v, indice.get(`${t.q.id}:${v.id}`)]).filter(([, x]) => x);
    pop.el.innerHTML = `<header style="--cor:${corDe(t)}"><div><button type="button" class="ag-cartao__nome" data-c="nome" title="Editar nome">${esc(t.nome)}</button>
        <small>${esc(t.q.titulo)} › ${esc(t.q.grupos.find((g) => g.id === t.grupo)?.nome || '')}${t.marco && !t.pacote ? ' · marco' : ''}</small></div>
        <button type="button" class="ag-fechar" data-c="fechar" aria-label="Fechar" title="Fechar">×</button></header>
      <dl>
        ${linha('Status', campo('status', `<span class="ag-status" style="--cor:${corStatus(t)}">${esc(nomeStatus(t))}</span>`, 'Mudar o status'))}
        ${linha('Responsáveis', E.planejador ? campo('pessoas', quem, 'Mudar os responsáveis') : `<div class="ag-campo is-lido">${quem}</div>`)}
        ${linha(t.marco && !t.pacote ? 'Data' : 'Cronograma', campo('crono', t.inicio ? esc(D.periodo(t.inicio, t.fim)) : vazio('Definir datas'), 'Mudar as datas', t.dos_subitens && DOS_SUBITENS))}
        ${linha('Prazo', campo('prazo', t.prazo ? `${esc(D.curto(t.prazo, true))}${!encerrada(t) && t.prazo < E.hoje ? '<b class="ag-atrasada">atrasada</b>' : ''}` : vazio('Definir prazo'), 'Mudar o prazo'))}
        ${linha('Avanço', avanco)}
        ${t.conclusao ? linha('Concluída em', `<div class="ag-campo is-lido">${esc(D.curto(t.conclusao, true))}</div>`) : ''}
        ${!encerrada(t) && (t.critica || t.folga != null) ? linha('Caminho crítico', `<div class="ag-campo is-lido">${t.critica ? '<b class="ag-critica">Sim</b> sem folga para atrasar' : `Não, folga de ${plural(t.folga, 'dia', 'dias')}`}</div>`) : ''}
        ${anteriores.length ? linha('Depende de', `<ul class="ag-anteriores">${anteriores.map(([v, x]) => `<li><button type="button" data-c="ir" data-id="${esc(chaveDe(x))}">${ponto(x.status)}<span>${esc(x.nome)}</span></button>${v.conflito ? '<b class="ag-atrasada" title="As datas atuais não respeitam este vínculo">conflito</b>' : ''}</li>`).join('')}</ul>`) : ''}
      </dl>
      <footer><a class="orb-botao orb-botao--secundario" href="${esc(endereco)}">Abrir no quadro</a>${E.planejador ? `<a class="orb-link" href="${esc(`${t.q.url}?visao=gantt&vinculos=${encodeURIComponent(t.id)}`)}">Editar vínculos</a>` : ''}</footer>`;
    pop.el.setAttribute('aria-label', `Tarefa ${t.nome}`);
    if (dentro) ((alvo && pop.el.querySelector(alvo)) || pop.el).focus({ preventScroll: true });
  }

  // ------------------------------------------------------------ criar
  function abrirCriar(b, dia) {
    const quadros = E.quadros.filter((q) => !F.quadro.size || F.quadro.has(q.id)), lista = quadros.length ? quadros : E.quadros;
    if (!lista.length) { avisar('Crie um quadro antes de criar tarefas.'); return; }
    if (!b.offsetParent) b = palco.querySelector(`[data-k="cal-dia:${dia}"]`) || b; // no celular, o "+" do dia fica escondido
    const inicial = lista.find((q) => q.id === V.ultimo.quadro) || lista[0], unica = F.pessoa.size === 1 ? [...F.pessoa][0] : '';
    const opcao = (id, nome, atual) => `<option value="${esc(id)}"${id === atual ? ' selected' : ''}>${esc(nome)}</option>`;
    const pop = popover(b, {
      classe: 'ag-criar', rotulo: 'Nova tarefa',
      html: `<form><strong>Nova tarefa</strong>
        <input name="nome" type="text" maxlength="120" required autocomplete="off" placeholder="O que precisa ser feito?" aria-label="Nome da tarefa" autofocus>
        <label>${V.datas === 'prazo' ? 'Prazo' : 'Data'}<input name="dia" type="date" required value="${dia}" min="1900-01-01" max="9999-12-31"></label>
        <label${lista.length === 1 ? ' hidden' : ''}>Quadro<select name="quadro">${lista.map((q) => opcao(q.id, q.titulo, inicial.id)).join('')}</select></label>
        <label data-grupos>Grupo<select name="grupo"></select></label>
        <label>Responsável<select name="pessoa">${opcao('', 'Ninguém ainda', unica)}${E.pessoas.map((p) => opcao(p.id, p.nome, unica)).join('')}</select></label>
        <footer><button type="button" class="orb-botao orb-botao--secundario" data-fechar>Cancelar</button><button class="orb-botao">Criar tarefa</button></footer></form>`,
    });
    if (!pop) return;
    const form = pop.el.querySelector('form'), { nome, dia: data, quadro, grupo, pessoa } = form.elements;
    const pintarGrupos = () => {
      const { grupos } = quadroDe(quadro.value);
      grupo.innerHTML = grupos.map((g) => opcao(g.id, g.nome, V.ultimo.grupo)).join('');
      pop.el.querySelector('[data-grupos]').hidden = grupos.length < 2;
    };
    pintarGrupos();
    quadro.addEventListener('change', pintarGrupos);
    form.querySelector('[data-fechar]').addEventListener('click', () => pop.fechar(true));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!nome.value.trim()) { nome.focus(); return; }
      const q = quadroDe(quadro.value), datas = V.datas === 'prazo' ? { inicio: '', fim: '', prazo: data.value } : { inicio: data.value, fim: data.value, prazo: '' };
      const tarefa = { id: crypto.randomUUID(), grupo: grupo.value, nome: nome.value.trim(), status: 'nao', pessoa: pessoa.value, ...(pessoa.value && { pessoas: [pessoa.value] }), ...datas };
      const chave = `${q.id}:${tarefa.id}`, irmas = q.tarefas.filter((t) => t.grupo === tarefa.grupo);
      V.ultimo = { quadro: q.id, grupo: tarefa.grupo };
      pop.fechar();
      aplicar(q.id, [{ tipo: 'criar', tarefa, depois: irmas.at(-1)?.id || 'fim' }], {
        foco: `${V.visao === 'gantt' ? 'gantt' : 'cal'}:${chave}`, volta: [{ tipo: 'excluir', tarefa: tarefa.id }],
        msg: `Tarefa criada em ${q.titulo}.${passa(indice.get(chave) || { ...tarefa, q, pessoas: tarefa.pessoas || [] }) ? '' : ' Os filtros atuais escondem ela.'}`,
      });
    });
  }

  // ------------------------------------------------------------ começo
  receber(JSON.parse(document.getElementById('agenda-dados').textContent));
  if (!(V.datas in DATAS)) V.datas = datasIniciais();
  lerEndereco();
  campoBusca.value = F.busca;
  gravarEndereco();
  desenhar();
  setInterval(conferir, CONFERIR);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) conferir(); });
})();
