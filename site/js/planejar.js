/* Planejamento: quem faz cada tarefa, com que cargo, em quanto tempo e até quando. As tarefas de todos os quadros aparecem
   em grupos, como num quadro; cada célula se edita no lugar e, com várias tarefas marcadas, a mudança vale para todas. O
   estado, os filtros e a gravação vêm de tarefas-equipe.js. */
(() => {
  'use strict';
  const raiz = document.querySelector('[data-planejar]');
  if (!raiz) return;
  const { esc, plural, avisar, fecharPopover, listar, escolher, icone, avatar } = window.orbita;
  const { DESENHOS, DISCIPLINAS, STATUS, bateriaStatus, criarTela } = window.orbitaTela;
  const D = window.orbitaDatas;
  const palco = raiz.querySelector('[data-palco]'), falta = raiz.querySelector('.pj-falta'), barraLote = raiz.querySelector('.td-lote'), tela = criarTela(palco);
  const LIMITE = 100, MAX_DIAS = 366, MAX_HORAS = 100000;
  const CORES = { azul: '#579bfc', roxo: '#a25ddc', verde: '#00a863', laranja: '#fdab3d', rosa: '#ff5ac4', grafite: '#808080' }; // as dos grupos do quadro
  const AGRUPAR = { grupo: 'Quadro e grupo', pessoa: 'Pessoa' };
  /** O que a Capacidade precisa saber de cada tarefa em aberto; pacotes e marcos não têm trabalho próprio. */
  const trabalho = (t) => !t.pacote && !t.marco && !T.encerrada(t);
  const FALTA = {
    responsavel: ['sem responsável', (t) => !t.pessoas.some(T.pessoaDe)],
    datas: ['sem datas', (t) => !t.inicio],
    estimativa: ['sem estimativa', (t) => !t.dias && !t.hh],
  };

  const mantidas = new Set(); // mudaram nesta tela: não somem no meio do trabalho só porque o filtro já não as mostraria
  const T = window.criarTarefasDaEquipe({
    raiz, dados: JSON.parse(document.getElementById('planejar-dados').textContent), escondidos: ['feito', 'cancelado'], aoFiltrar: () => mantidas.clear(),
    testes: { falta: (t, marcas) => trabalho(t) && [...marcas].some((id) => FALTA[id][1](t)) }, validos: { falta: (id) => Object.hasOwn(FALTA, id) },
    desenhar: (op) => desenhar(op), botaoDe: (chave) => tela.porChave(`crono:${chave}`), ocupada: () => Boolean(renomeando),
  });
  const { E, F, indice, chaveDe, pessoaDe, util } = T;

  const V = { agrupar: 'grupo', ultimo: {} }, GAVETA = `orbita:planejar:${raiz.dataset.planejar}`;
  try { Object.assign(V, JSON.parse(localStorage.getItem(GAVETA))); } catch { /* sem preferências guardadas */ }
  const guardar = () => { try { localStorage.setItem(GAVETA, JSON.stringify(V)); } catch { /* navegação privada */ } };
  const marcadas = new Set(), recolhidos = new Map(), inteiros = new Set(), novas = new Set();
  let renomeando = '', ultimaMarca = '', comShift = false, desenhando = false, grupos = [];
  const contar = (n) => plural(n, 'tarefa', 'tarefas');
  const numero = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  const lerNumero = (texto) => Number(texto.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); // "1.200,5" e "1200.5"
  const corCargo = (id) => DISCIPLINAS[{ mecanico: 'mecanica', eletrico: 'eletrica', civil: 'civil' }[id.split('_')[1]]] || DISCIPLINAS.outra;
  const nomeCargo = (id) => E.cargos.find(([c]) => c === id)?.[1] || '';

  // ------------------------------------------------------------ mudanças: uma tarefa ou todas as marcadas
  const escolhidas = () => [...marcadas].map((k) => indice.get(k)).filter(Boolean);
  const alvos = (k) => (marcadas.size > 1 && marcadas.has(k) ? escolhidas() : [indice.get(k)].filter(Boolean));
  const manter = (lista) => lista.forEach((t) => mantidas.add(chaveDe(t)));
  /** `operacoes(t)` diz o que muda em cada tarefa, ou null para as que não aceitam a mudança; `msg(n)`, o aviso. */
  function mudar(lista, operacoes, msg, { foco, fora = '' } = {}) {
    const lotes = new Map();
    let n = 0, recusadas = 0;
    for (const t of lista) {
      const suas = operacoes(t);
      if (!suas) { recusadas += 1; continue; }
      const valem = suas.filter(Boolean);
      if (!valem.length) continue;
      n += 1;
      lotes.set(t.q.id, [...(lotes.get(t.q.id) || []), ...valem]);
    }
    manter(lista);
    const resto = recusadas ? `${plural(recusadas, 'ficou', 'ficaram')} de fora: ${fora}` : '';
    if (n) T.aplicarEm([...lotes], { msg: `${msg(n)}${resto && ` ${resto}`}`, foco });
    else { desenhar({ foco }); if (resto) avisar(resto); }
  }
  const NUMEROS = {
    dias: { nome: 'Dias úteis', regra: `Use de 1 a ${MAX_DIAS} dias úteis.`, vale: (n) => Number.isInteger(n) && n >= 1 && n <= MAX_DIAS, texto: (n) => plural(n, 'dia útil', 'dias úteis') },
    hh: { nome: 'Horas planejadas (HH)', regra: 'Escreva as horas planejadas, como 40 ou 12,5.', vale: (n) => n > 0 && n <= MAX_HORAS, texto: (n) => `${numero(n)} HH` },
  };
  const SEM_DURACAO = 'pacotes somam os subitens, e marcos não têm duração.';
  /** Devolve false, com o motivo na tela, se o valor não servir. */
  function mudarNumero(lista, campo, texto) {
    const { regra, vale, texto: dizer } = NUMEROS[campo], n = texto ? Math.round(lerNumero(texto) * 100) / 100 : '';
    if (texto && !vale(n)) { avisar(regra, { erro: true }); return false; }
    const valor = texto ? dizer(n) : `sem ${campo === 'dias' ? 'duração' : 'horas'}`;
    mudar(lista, (t) => (t.pacote || t.marco ? null : [T.mudanca(t, campo, n)]), (q) => (lista.length === 1 ? `${lista[0].nome}: ${valor}.` : `${contar(q)}: ${valor}.`), { fora: SEM_DURACAO });
    return true;
  }
  function mudarCargo(lista, cargo) {
    const valor = cargo ? nomeCargo(cargo) : 'sem cargo';
    mudar(lista, (t) => [T.mudanca(t, 'cargo', cargo)], (n) => `${lista.length === 1 ? lista[0].nome : contar(n)}: ${valor}.`);
  }
  function mudarStatus(lista, status) {
    manter(lista);
    if (lista.length === 1) T.mudarStatus(lista[0], status);
    else mudar(lista, (t) => T.operacoesDeStatus(t, status), (n) => `${contar(n)}: ${E.status[status]}.`);
  }
  function mudarCrono(lista, inicio, fim, foco) {
    fim ||= inicio; // num marco, a escolha é de uma data só
    manter(lista);
    if (lista.length === 1) { T.mudarDatas(lista[0], { inicio: lista[0].marco ? fim : inicio, fim }, foco); return; }
    mudar(lista, (t) => (t.dos_subitens ? null : [T.mudanca(t, 'inicio', t.marco ? fim : inicio), T.mudanca(t, 'fim', fim)]),
      (n) => `${contar(n)}: ${inicio ? D.periodo(inicio, fim) : 'sem datas'}.`, { foco, fora: 'as datas delas vêm dos subitens.' });
  }
  function mudarPrazo(lista, prazo, foco) {
    manter(lista);
    if (lista.length === 1) T.mudarDatas(lista[0], { prazo }, foco);
    else mudar(lista, (t) => [T.mudanca(t, 'prazo', prazo)], (n) => `${contar(n)}: ${prazo ? `prazo em ${D.curto(prazo, true)}` : 'sem prazo'}.`, { foco });
  }
  /** Em várias tarefas, marcar alguém acrescenta a pessoa em todas e desmarcar tira de todas; os outros de cada uma ficam. */
  function mudarPessoas(lista, antes, marcas) {
    manter(lista);
    if (lista.length === 1) { T.mudarPessoas(lista[0], marcas); return; }
    const entrou = [...marcas].filter((p) => !antes.has(p)), saiu = [...antes].filter((p) => !marcas.has(p)), nomes = (ids) => ids.map((p) => pessoaDe(p)?.nome).join(', ');
    mudar(lista, (t) => {
      const novas = [...t.pessoas.filter((p) => !saiu.includes(p)), ...entrou.filter((p) => !t.pessoas.includes(p))];
      return novas.length > T.MAX_RESPONSAVEIS ? null : [T.mudanca(t, 'pessoas', novas)];
    }, (n) => (entrou.length ? `${nomes(entrou)} agora está em mais ${contar(n)}.` : `${nomes(saiu)} saiu de ${contar(n)}.`), { fora: `já têm ${T.MAX_RESPONSAVEIS} responsáveis.` });
  }

  /** As que não estão abaixo de outra também marcada. */
  function raizes(lista) {
    const dentro = new Set(lista.flatMap(T.descendentes));
    return lista.filter((t) => !dentro.has(t));
  }
  const porQuadro = (lista) => E.quadros.map((q) => [q, lista.filter((t) => t.q === q)]).filter(([, suas]) => suas.length);
  const antesDe = (q, i) => (i ? q.tarefas[i - 1].id : null);
  /** O que o servidor não lembra sozinho de uma tarefa excluída. */
  const paraDevolver = ({ id, grupo, nome, status, pessoas, inicio = '', fim = '', prazo = '', pai = '', cargo = '', dias = null }) =>
    ({ id, grupo, nome, status, pessoas, pessoa: pessoas[0] || '', inicio, fim, prazo, pai, cargo, dias });
  function excluir() {
    const lotes = [], volta = [];
    let n = 0;
    for (const [q, suas] of porQuadro(raizes(escolhidas()))) {
      const fora = new Set(suas.flatMap((t) => [t, ...T.descendentes(t)]));
      n += fora.size;
      lotes.push([q.id, suas.map((t) => ({ tipo: 'excluir', tarefa: t.id }))]);
      volta.push([q.id, q.tarefas.flatMap((t, i) => (fora.has(t) ? [{ tipo: 'criar', tarefa: paraDevolver(t), depois: antesDe(q, i) }] : []))]);
    }
    desmarcar();
    T.aplicarEm(lotes, { msg: `${plural(n, 'tarefa excluída', 'tarefas excluídas')}.`, foco: null, volta });
  }
  function moverPara(q, grupo) {
    const vao = new Set(raizes(escolhidas()).filter((t) => !t.pai && t.grupo !== grupo.id).flatMap((t) => [t, ...T.descendentes(t)]));
    if (!vao.size) { avisar(`Nada para mover: as tarefas já estão em ${grupo.nome} ou são subitens, que acompanham a tarefa principal.`); return; }
    const mover = (t, para, de, depois) => ({ tipo: 'mover', tarefa: t.id, grupo: para, grupo_antes: de, depois });
    const operacoes = q.tarefas.filter((t) => vao.has(t)).map((t) => mover(t, grupo.id, t.grupo, 'fim'));
    const volta = q.tarefas.flatMap((t, i) => (vao.has(t) ? [mover(t, t.grupo, grupo.id, antesDe(q, i))] : []));
    manter([...vao]);
    T.aplicar(q.id, operacoes, { msg: `${plural(vao.size, 'tarefa foi', 'tarefas foram')} para ${grupo.nome}.`, volta });
  }

  // ------------------------------------------------------------ células
  const celula = (nome, t, rotulo, valor, miolo, { classe = '', papel = 'dialog', dica = valor } = {}) =>
    `<button type="button" class="td-cel pj-cel ${classe}" data-pj="${nome}" data-k="${nome}:${esc(chaveDe(t))}" data-rotulo="${rotulo}" aria-haspopup="${papel}" aria-expanded="false" aria-label="${esc(`${rotulo} de ${t.nome}: ${valor || 'não definido'}. Alterar`)}" title="${esc(dica || 'Definir')}">${miolo}</button>`;
  const parada = (rotulo, texto, dica) => `<span class="td-cel td-vazio" data-rotulo="${rotulo}" title="${dica}">${texto}</span>`;
  function celulaPessoas(t) {
    const pessoas = t.pessoas.map(pessoaDe).filter(Boolean), nomes = pessoas.map((p) => p.nome).join(', ');
    return celula('pessoas', t, 'Responsáveis', nomes, pessoas.length ? `<span class="pj-rostos">${pessoas.slice(0, 3).map((p) => avatar(p, 26)).join('')}${pessoas.length > 3 ? `<small>+${pessoas.length - 3}</small>` : ''}</span>` : T.semPessoa(26));
  }
  function celulaCargo(t) {
    const nome = nomeCargo(t.cargo || '');
    return celula('cargo', t, 'Cargo', nome, nome ? `<span class="pj-cargo" style="--cor:${corCargo(t.cargo)}">${esc(nome)}</span>` : '', { papel: 'menu', classe: nome ? '' : 'is-vazio' });
  }
  function celulaNumero(t, campo) {
    const { nome, texto } = NUMEROS[campo], rotulo = campo === 'dias' ? 'Dias úteis' : 'HH', valor = t[campo];
    if (t.pacote || t.marco) return parada(rotulo, '–', t.pacote ? 'O trabalho está nos subitens' : 'Marcos não têm duração');
    return `<span class="td-cel" data-rotulo="${rotulo}"><input class="td-campo" type="text" inputmode="${campo === 'dias' ? 'numeric' : 'decimal'}" maxlength="9" autocomplete="off" data-campo="${campo}" data-k="${campo}:${esc(chaveDe(t))}" value="${valor ? numero(valor) : ''}" placeholder="–" aria-label="${esc(`${nome} de ${t.nome}`)}"${valor ? ` title="${texto(valor)}"` : ''}></span>`;
  }
  /** Curto para caber na pílula: o ano só aparece quando muda, e no fim. */
  function breve(i, f) {
    const ano = (s) => (s.slice(0, 4) === E.hoje.slice(0, 4) ? '' : ` ${s.slice(2, 4)}`);
    return i === f ? D.curto(i) + ano(i) : `${D.curto(i)}${D.entre(i, f) > 360 ? ano(i) : ''} – ${D.curto(f)}${ano(f)}`;
  }
  /** A pílula escura vai se enchendo com a cor do grupo conforme o tempo passa, como no quadro. */
  function celulaCrono(t) {
    if (t.marco && !t.pacote) return celula('crono', t, 'Data', t.fim ? D.longo(t.fim) : '', t.fim ? `<span class="pj-data"><i class="pj-losango"></i>${esc(D.curto(t.fim))}</span>` : '', { classe: t.fim ? '' : 'is-vazio' });
    if (!t.inicio) return celula('crono', t, 'Cronograma', '', '', { classe: 'is-vazio' });
    const total = D.entre(t.inicio, t.fim) + 1, foi = Math.max(0, Math.min(1, (D.entre(t.inicio, E.hoje) + 1) / total)), n = D.uteis(t.inicio, t.fim, util);
    const texto = D.periodo(t.inicio, t.fim), miolo = `<span class="pj-crono"><i style="width:${(100 * foi).toFixed(1)}%"></i><b>${esc(breve(t.inicio, t.fim))}</b></span>`;
    if (t.dos_subitens) return `<span class="td-cel" data-rotulo="Cronograma" title="${esc(texto)}: as datas vêm dos subitens">${miolo}</span>`;
    const difere = t.dias && t.dias !== n ? ` A estimativa é de ${plural(t.dias, 'dia útil', 'dias úteis')}.` : '';
    return celula('crono', t, 'Cronograma', `${texto}, ${plural(n, 'dia útil', 'dias úteis')}`, miolo, { dica: `${texto}: ${plural(n, 'dia útil', 'dias úteis')}.${difere}` });
  }
  function celulaPrazo(t) {
    const atrasada = t.prazo && t.prazo < E.hoje && !T.encerrada(t);
    return celula('prazo', t, 'Prazo', t.prazo ? D.longo(t.prazo) : '', t.prazo ? `<span class="pj-prazo${atrasada ? ' is-atrasada' : ''}">${esc(D.curto(t.prazo, t.prazo.slice(0, 4) !== E.hoje.slice(0, 4)))}</span>` : '', { classe: t.prazo ? '' : 'is-vazio', dica: atrasada ? `Atrasada: o prazo era ${D.longo(t.prazo)}` : t.prazo ? D.longo(t.prazo) : '' });
  }
  const celulaStatus = (t) => celula('status', t, 'Status', T.nomeStatus(t), `<span class="td-cor" style="--cor:${T.corStatus(t)}">${esc(T.nomeStatus(t))}</span>`, { papel: 'menu' });

  // ------------------------------------------------------------ linhas e grupos
  const paiDe = (t) => t.pai && indice.get(`${t.q.id}:${t.pai}`);
  const enderecoDe = (t) => `${t.q.url}?tarefa=${encodeURIComponent(t.id)}&aba=campos`;
  function linha(t, visiveis) {
    const k = esc(chaveDe(t)), pai = paiDe(t), porPessoa = V.agrupar === 'pessoa', sob = !porPessoa && pai && visiveis.has(pai);
    let nivel = 0;
    if (sob) for (let p = pai; p && visiveis.has(p) && nivel < 6; p = paiDe(p)) nivel += 1;
    const onde = [porPessoa && t.q.titulo, pai && !sob && pai.nome].filter(Boolean).join(' › ');
    const nome = renomeando === chaveDe(t)
      ? `<input class="pj-renomear" type="text" maxlength="120" autocomplete="off" data-k="nome:${k}" value="${esc(t.nome)}" aria-label="Nome da tarefa">`
      : `<button type="button" class="td-titulo" data-pj="nome" data-k="nome:${k}" title="${esc(t.nome)}. Clique para renomear">${t.marco && !t.pacote ? '<i class="pj-losango" title="Marco"></i>' : ''}<span>${esc(t.nome)}</span>${onde ? `<small>${esc(onde)}</small>` : ''}</button>
         <a class="pj-abrir" href="${esc(enderecoDe(t))}" data-k="abrir:${k}" aria-label="Abrir ${esc(t.nome)} no quadro">Abrir</a>`;
    return `<li class="td-linha${marcadas.has(chaveDe(t)) ? ' is-marcada' : ''}${t.pacote ? ' is-pacote' : ''}${T.encerrada(t) ? ' is-concluida' : ''}${novas.has(chaveDe(t)) ? ' is-nova' : ''}" data-item="${k}">
      <label class="td-marca"><input type="checkbox" data-marca data-k="marca:${k}" aria-label="Marcar ${esc(t.nome)}"${marcadas.has(chaveDe(t)) ? ' checked' : ''}></label>
      <div class="td-nome"${nivel ? ` style="--nivel:${nivel}"` : ''}>${nome}</div>
      ${celulaPessoas(t)}${celulaCargo(t)}${celulaNumero(t, 'dias')}${celulaNumero(t, 'hh')}${celulaCrono(t)}${celulaPrazo(t)}${celulaStatus(t)}</li>`;
  }
  function soma(tarefas) {
    const folhas = tarefas.filter((t) => !t.pacote), total = (campo) => folhas.reduce((n, t) => n + (t[campo] || 0), 0), datas = folhas.filter((t) => t.inicio);
    const conta = {}, gente = new Set(folhas.flatMap((t) => t.pessoas).filter(pessoaDe)).size;
    for (const t of folhas) conta[t.status] = (conta[t.status] || 0) + 1;
    const inicio = datas.map((t) => t.inicio).sort()[0], fim = datas.map((t) => t.fim).sort().at(-1);
    return `<div class="td-soma"><span></span><span></span><span>${gente ? plural(gente, 'pessoa', 'pessoas') : ''}</span><span></span><span title="Soma dos dias úteis estimados">${total('dias') ? `${numero(total('dias'))} d` : ''}</span><span title="Soma das horas planejadas">${total('hh') ? `${numero(total('hh'))} h` : ''}</span><span>${inicio ? esc(breve(inicio, fim)) : ''}</span><span></span>${bateriaStatus(conta, E.status)}</div>`;
  }
  /** Os grupos na ordem da tela: os de cada quadro ou, por pessoa, quem tem o quê. */
  function agrupar(visiveis) {
    if (V.agrupar === 'pessoa') {
      const de = (t) => pessoaDe(t.pessoas.find((p) => F.pessoa.has(p) && pessoaDe(p)) || t.pessoas.find(pessoaDe)), data = (t) => t.inicio || t.prazo || '9';
      return [...E.pessoas, null].map((p) => ({
        k: `p:${p?.id || ''}`, nome: p?.nome || 'Sem responsável', cor: p ? T.COR_PESSOA[p.avatar] : '#7c8092', pessoa: p?.id || '', sinal: p ? avatar(p, 26) : T.semPessoa(26),
        tarefas: visiveis.filter((t) => (de(t) || null) === p).sort((a, b) => data(a).localeCompare(data(b))),
      })).filter((g) => g.tarefas.length);
    }
    const por = new Map(), soDoQuadro = !F.busca.trim() && !F.pessoa.size && !F.status.size && !F.falta.size;
    for (const t of visiveis) { const k = `${t.q.id}:${t.grupo}`; if (por.has(k)) por.get(k).push(t); else por.set(k, [t]); }
    return E.quadros.filter((q) => !F.quadro.size || F.quadro.has(q.id)).flatMap((q) => q.grupos.map((g) => ({
      k: `${q.id}:${g.id}`, nome: g.nome, cor: CORES[g.cor] || CORES.grafite, q, grupo: g.id, tarefas: por.get(`${q.id}:${g.id}`) || [],
    }))).filter((g) => g.tarefas.length || soDoQuadro);
  }
  const CABECALHO = ['Tarefa', 'Responsáveis', 'Cargo', '<span title="Duração estimada">Dias úteis</span>', '<span title="Horas planejadas">HH</span>', 'Cronograma', 'Prazo', 'Status'].map((nome) => `<span>${nome}</span>`).join('');
  function htmlGrupo(g, visiveis, algumCheio) {
    const k = esc(g.k), total = g.tarefas.length, aberto = recolhidos.get(g.k) ?? (total > 0 || !algumCheio);
    const mostradas = inteiros.has(g.k) ? g.tarefas : g.tarefas.slice(0, LIMITE), todas = total > 0 && g.tarefas.every((t) => marcadas.has(chaveDe(t)));
    return `<section class="td-grupo${aberto ? '' : ' is-fechado'}" data-grupo="${k}" style="--g:${g.cor}">
      <header><h2><button type="button" data-pj="recolher" data-k="grupo:${k}" aria-expanded="${aberto}">${icone(DESENHOS.seta)}${g.sinal || ''}${esc(g.nome)}</button></h2>
        ${g.q ? `<a class="pj-quadro" href="${esc(g.q.url)}" data-k="quadro:${k}" title="Abrir o quadro">${esc(g.q.titulo)}</a>` : ''}<span class="td-conta">${total ? contar(total) : 'nenhuma tarefa em aberto'}</span></header>
      ${aberto ? `<div class="td-tabela">${total ? `<div class="td-cab"><label class="td-marca"><input type="checkbox" data-marca-grupo data-k="marcagrupo:${k}" aria-label="Marcar todas de ${esc(g.nome)}"${todas ? ' checked' : ''}></label>${CABECALHO}</div>
        <ul>${mostradas.map((t) => linha(t, visiveis)).join('')}</ul>${mostradas.length < total ? `<button type="button" class="td-todos" data-pj="inteiro" data-k="inteiro:${k}">Mostrar as ${total} tarefas</button>` : ''}` : ''}
        <label class="td-novo"><span class="sr-only">Adicionar tarefa em ${esc(g.nome)}</span><input type="text" maxlength="120" autocomplete="off" data-novo="${k}" data-k="novo:${k}" placeholder="+ Adicionar tarefa${g.pessoa ? ` para ${esc(g.nome.split(' ')[0])}` : ''}"></label></div>
        ${total ? soma(g.tarefas) : ''}` : ''}</section>`;
  }
  function recado() {
    const caixa = (titulo, texto, acoes) => `<div class="td-recado"><strong>${titulo}</strong>${texto ? `<p class="td-vazio">${texto}</p>` : ''}${acoes}</div>`;
    if (!E.quadros.length) {
      return caixa('O planejamento começa com um quadro', 'Crie um quadro para organizar as etapas e dividir as tarefas com a equipe.',
        `<p class="pj-acoes"><a class="orb-botao" href="${esc(raiz.dataset.equipe)}#criar-quadro">Criar quadro</a><a class="orb-botao orb-botao--secundario" href="${esc(raiz.dataset.moldes)}">Usar um molde</a></p>`);
    }
    const limpar = '<button type="button" class="orb-link" data-filtro="limpar">Limpar filtros</button>';
    return F.falta.size ? caixa('Nada falta por aqui', 'As tarefas em aberto já têm o que você filtrou.', limpar) : caixa('Nenhuma tarefa com estes filtros', '', limpar);
  }
  function desenhar(op = {}) {
    const visiveis = new Set([...indice.values()].filter((t) => T.passa(t) || mantidas.has(chaveDe(t))));
    grupos = agrupar([...visiveis]);
    const algumCheio = grupos.some((g) => g.tarefas.length);
    for (const k of marcadas) if (!visiveis.has(indice.get(k))) marcadas.delete(k); // nada muda sem estar à vista
    desenhando = true;
    tela.pintar(`<div class="td-lista">${grupos.map((g) => htmlGrupo(g, visiveis, algumCheio)).join('') || recado()}</div>`, op);
    desenhando = false;
    T.pintarBarra(visiveis.size);
    raiz.querySelector('[data-pj=agrupar] > span').textContent = V.agrupar === 'grupo' ? 'Agrupar' : `Agrupar: ${AGRUPAR[V.agrupar]}`;
    raiz.querySelector('[data-pj=agrupar]').classList.toggle('is-ativo', V.agrupar !== 'grupo');
    pintarFalta();
    pintarMarcas();
  }
  function pintarFalta() {
    const abertas = [...indice.values()].filter((t) => trabalho(t) && T.passa(t, 'falta')), conta = Object.entries(FALTA).map(([id, [nome, sem]]) => [id, nome, abertas.filter(sem).length]);
    falta.hidden = !abertas.length && !F.falta.size;
    falta.querySelector('[data-pj-resumo]').textContent = conta.some(([, , n]) => n) || F.falta.size ? 'Falta definir:' : 'Todas as tarefas em aberto têm responsável, datas e estimativa.';
    for (const [id, nome, n] of conta) {
      const b = falta.querySelector(`[data-valor=${id}]`);
      b.hidden = !n && !F.falta.has(id);
      b.textContent = `${n} ${nome}`;
      b.setAttribute('aria-pressed', String(F.falta.has(id)));
    }
  }

  // ------------------------------------------------------------ tarefas marcadas
  const chavesDoGrupo = (k) => grupos.find((g) => g.k === k)?.tarefas.map(chaveDe) || [];
  /** Só as caixas, as linhas e a barra: marcar não precisa redesenhar a tela. */
  function pintarMarcas() {
    for (const c of palco.querySelectorAll('[data-marca]')) {
      const li = c.closest('[data-item]');
      c.checked = marcadas.has(li.dataset.item);
      li.classList.toggle('is-marcada', c.checked);
    }
    for (const c of palco.querySelectorAll('[data-marca-grupo]')) {
      const chaves = chavesDoGrupo(c.closest('[data-grupo]').dataset.grupo), n = chaves.filter((k) => marcadas.has(k)).length;
      c.checked = n > 0 && n === chaves.length;
      c.indeterminate = n > 0 && n < chaves.length;
    }
    const lista = escolhidas(), n = lista.length, quadros = new Set(lista.map((t) => t.q)), mover = barraLote.querySelector('[data-lote=mover]');
    raiz.classList.toggle('tem-marcadas', n > 0);
    barraLote.hidden = !n;
    if (!n) return;
    barraLote.querySelector('[data-quantas]').textContent = n;
    barraLote.querySelector('strong').textContent = n === 1 ? 'Tarefa marcada' : 'Tarefas marcadas';
    mover.disabled = quadros.size > 1 || [...quadros][0].grupos.length < 2;
    mover.title = quadros.size > 1 ? 'Marque tarefas de um quadro só para mover' : mover.disabled ? 'O quadro só tem um grupo' : '';
  }
  function desmarcar() {
    marcadas.clear();
    ultimaMarca = '';
    pintarMarcas();
  }
  palco.addEventListener('pointerdown', (e) => { comShift = e.shiftKey; });
  palco.addEventListener('click', (e) => {
    const c = e.target.closest('[data-marca], [data-marca-grupo]');
    if (!c) return;
    let chaves;
    if (c.matches('[data-marca-grupo]')) chaves = chavesDoGrupo(c.closest('[data-grupo]').dataset.grupo);
    else {
      const k = c.closest('[data-item]').dataset.item, todas = [...palco.querySelectorAll('[data-item]')].map((li) => li.dataset.item);
      const [i, j] = [todas.indexOf(ultimaMarca), todas.indexOf(k)].sort((a, b) => a - b);
      chaves = comShift && i >= 0 ? todas.slice(i, j + 1) : [k]; // com Shift, marca tudo desde a última
      ultimaMarca = k;
    }
    for (const k of chaves) if (c.checked) marcadas.add(k); else marcadas.delete(k);
    pintarMarcas();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !marcadas.size || e.target.matches?.('input:not([type=checkbox])') || document.querySelector('.orb-pop, dialog[open]')) return;
    desmarcar();
  });

  // ------------------------------------------------------------ escolhas: as mesmas na célula e na barra das marcadas
  const titulo = (nome, lista) => (lista.length > 1 ? `${nome} de ${contar(lista.length)}` : nome);
  /** O valor que todas têm, ou undefined quando elas diferem. */
  const comum = (lista, ler) => { const valores = new Set(lista.map(ler)); return valores.size === 1 ? [...valores][0] : undefined; };
  const chaves = (lista) => { const ks = lista.map(chaveDe); return () => ks.map((k) => indice.get(k)).filter(Boolean); }; // a tela pode ter sido lida de novo
  const ESCOLHAS = {
    pessoas(b, lista) {
      const pop = tela.abrir(b, { classe: 'orb-escolha', rotulo: 'Responsáveis' }), atuais = chaves(lista);
      if (!pop) return;
      let antes = new Set(lista[0].pessoas.filter((p) => lista.every((t) => t.pessoas.includes(p))));
      listar(pop.el, {
        rotulo: titulo('Responsáveis', lista), itens: T.opcoesResponsaveis(), marcadas: [...antes], limite: T.MAX_RESPONSAVEIS,
        aoMudar: (marcas) => { mudarPessoas(atuais(), antes, marcas); antes = marcas; },
      });
    },
    cargo: (b, lista) => tela.etiquetas(b, titulo('Cargo', lista), [['', 'Sem cargo'], ...E.cargos.map(([id, nome]) => [id, nome, corCargo(id)])], comum(lista, (t) => t.cargo || ''), (cargo) => mudarCargo(chaves(lista)(), cargo)),
    status: (b, lista) => tela.etiquetas(b, titulo('Status', lista), Object.entries(lista.length === 1 ? lista[0].q.status : E.status).map(([id, nome]) => [id, nome, (lista.length === 1 && lista[0].q.cores_status[id]) || `var(--st-${id})`]), comum(lista, (t) => t.etiqueta || t.status), (status) => mudarStatus(chaves(lista)(), status)),
    dias(b, lista) {
      const pop = tela.abrir(b, {
        classe: 'td-form pj-dias', rotulo: titulo('Dias úteis', lista),
        html: `<form><label><span>${titulo('Dias úteis', lista)}</span><input name="valor" type="text" inputmode="numeric" maxlength="4" autocomplete="off" value="${comum(lista, (t) => t.dias) || ''}" autofocus></label>
          <p>Sem nada escrito, a estimativa sai.</p><footer><button class="orb-botao">Aplicar</button></footer></form>`,
      });
      pop?.el.querySelector('form').addEventListener('submit', (e) => {
        e.preventDefault();
        if (mudarNumero(chaves(lista)(), 'dias', e.target.elements.valor.value.trim())) pop.fechar(true);
      });
    },
    crono: (b, lista) => abrirDatas(b, lista, lista.every((t) => t.marco) ? 'Data do marco' : 'Cronograma', lista.length === 1 ? lista[0].inicio || '' : '', lista.every((t) => t.marco) ? null : lista.length === 1 ? lista[0].fim || '' : '',
      (inicio, fim, foco) => mudarCrono(chaves(lista)(), inicio, fim, foco), comum(lista, (t) => t.dias) && { dias: lista[0].dias, util }),
    prazo: (b, lista) => abrirDatas(b, lista, 'Prazo', lista.length === 1 ? lista[0].prazo || '' : '', null, (prazo, _, foco) => mudarPrazo(chaves(lista)(), prazo, foco), lista.length === 1 && lista[0].fim),
  };
  function abrirDatas(b, lista, nome, inicio, fim, gravar, sugestao) {
    if (b.getAttribute('aria-expanded') === 'true') { fecharPopover(true); return; }
    let el = null;
    window.calendarioItem(b, inicio, fim, (i, f) => gravar(i, f, b.dataset.k), (dono, op) => { ({ el } = tela.abrir(dono, op)); return el; }, fecharPopover, sugestao || '', titulo(nome, lista));
  }
  barraLote.addEventListener('click', (e) => {
    const b = e.target.closest('[data-lote]'), lista = escolhidas();
    if (!b || !lista.length) return;
    const { lote } = b.dataset;
    if (lote === 'limpar') { desmarcar(); raiz.querySelector('.orb-barra input').focus(); }
    else if (lote === 'excluir') excluir();
    else if (lote === 'mover') {
      const { q } = lista[0];
      tela.etiquetas(b, 'Mover para o grupo', q.grupos.map((g) => [g.id, g.nome, `color-mix(in srgb, ${CORES[g.cor] || CORES.grafite} 80%, #000)`]), undefined, (id) => moverPara(T.quadroDe(q.id), q.grupos.find((g) => g.id === id)));
    } else ESCOLHAS[lote](b, lista);
  });

  // ------------------------------------------------------------ na tabela
  function abrirCriar(b, nome = '', pessoa) {
    T.abrirCriar(b, {
      nome, ultimo: V.ultimo, ...(pessoa !== undefined && { pessoa }),
      depois: `<label>Cargo<select name="cargo"><option value="">Sem cargo</option>${E.cargos.map(([id, texto]) => `<option value="${id}">${esc(texto)}</option>`).join('')}</select></label>
        <label>Dias úteis<input name="dias" type="number" min="1" max="${MAX_DIAS}" step="1" inputmode="numeric" placeholder="Duração estimada"></label>
        <label>Horas (HH)<input name="hh" type="number" min="0.1" max="${MAX_HORAS}" step="any" inputmode="decimal" placeholder="Horas planejadas"></label>
        <label>Prazo<input name="prazo" type="date" min="1900-01-01" max="9999-12-31"></label>`,
      ler: ({ cargo, dias, hh, prazo }) => ({ cargo: cargo.value, prazo: prazo.value, ...(dias.value && { dias: Number(dias.value) }), ...(hh.value && { hh: Number(hh.value) }) }),
      aoCriar(q, campos) {
        const linhaNova = b.dataset.k && tela.porChave(b.dataset.k); // veio de "+ Adicionar": o texto já virou tarefa
        if (linhaNova) linhaNova.value = '';
        V.ultimo = { quadro: q.id, grupo: campos.grupo };
        guardar();
        criar(q, campos, true);
      },
    });
  }
  function criar(q, campos, ir) {
    let nova = '';
    T.criar(q, campos, {
      fica: true,
      foco(chave) {
        nova = chave;
        mantidas.add(chave);
        novas.add(chave);
        recolhidos.delete(`${q.id}:${campos.grupo}`);
        setTimeout(() => novas.delete(chave), 1600);
        return ir ? `nome:${chave}` : undefined;
      },
    });
    if (ir) tela.porChave(`nome:${nova}`)?.scrollIntoView({ block: 'center' });
  }
  tela.novos((k, texto) => {
    const g = grupos.find((x) => x.k === k);
    if (!g.q) { abrirCriar(tela.porChave(`novo:${k}`), texto, g.pessoa); return false; } // falta dizer em que quadro
    V.ultimo = { quadro: g.q.id, grupo: g.grupo };
    guardar();
    criar(g.q, { nome: texto, grupo: g.grupo, pessoa: F.pessoa.size === 1 && pessoaDe([...F.pessoa][0]) ? [...F.pessoa][0] : '' });
    return true;
  });
  tela.campos((campo, valor) => mudarNumero(alvos(campo.closest('[data-item]').dataset.item), campo.dataset.campo, valor));

  function terminarNome(campo, gravar) {
    const t = indice.get(renomeando), nome = campo.value.trim().replace(/\s+/g, ' '), foco = document.activeElement === campo ? campo.dataset.k : undefined;
    renomeando = '';
    if (gravar && nome && t && nome !== t.nome) { manter([t]); T.aplicar(t.q.id, [T.mudanca(t, 'nome', nome)], { msg: 'Nome alterado.', foco }); }
    else desenhar({ foco });
  }
  palco.addEventListener('keydown', (e) => {
    if (!e.target.matches('.pj-renomear') || !['Enter', 'Escape'].includes(e.key) || e.isComposing) return;
    e.preventDefault();
    terminarNome(e.target, e.key === 'Enter');
  });
  palco.addEventListener('focusout', (e) => { if (!desenhando && renomeando && e.target.matches('.pj-renomear')) setTimeout(() => { if (renomeando && e.target.isConnected) terminarNome(e.target, true); }); });

  raiz.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pj]');
    if (!b) return;
    const { pj, valor } = b.dataset, k = b.closest('[data-item]')?.dataset.item, g = b.closest('[data-grupo]')?.dataset.grupo;
    if (pj === 'criar') abrirCriar(b);
    else if (pj === 'agrupar') {
      escolher(b, {
        rotulo: 'Agrupar por', unica: true, marcadas: [V.agrupar], itens: Object.entries(AGRUPAR).map(([id, nome]) => ({ id, nome })),
        aoMudar: ([por]) => { V.agrupar = por; guardar(); desenhar(); },
      });
    } else if (pj === 'falta') {
      const marcas = new Set(F.falta);
      if (!marcas.delete(valor)) marcas.add(valor);
      T.mudarFiltro('falta', marcas);
    } else if (pj === 'recolher') { recolhidos.set(g, b.getAttribute('aria-expanded') !== 'true'); desenhar(); }
    else if (pj === 'inteiro') { inteiros.add(g); desenhar({ foco: `nome:${chavesDoGrupo(g)[LIMITE]}` }); }
    else if (pj === 'nome') {
      renomeando = k;
      desenhar({ foco: b.dataset.k });
      tela.porChave(b.dataset.k).select();
    } else ESCOLHAS[pj](b, alvos(k));
  });

  T.lerEndereco();
  T.gravarEndereco();
  desenhar();
})();
