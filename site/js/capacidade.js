/* Capacidade: a carga de cada pessoa por dia ou por semana, e os feriados e folgas da equipe. Cada bolha abre as tarefas
   daquele dia, que podem passar para quem tem espaço; folga se marca ali mesmo. O cálculo vem de orbita/capacidade.py;
   aqui, só as horas disponíveis são refeitas quando a jornada muda. */
(() => {
  'use strict';
  const raiz = document.querySelector('[data-capacidade]');
  if (!raiz) return;
  const { esc, normal, plural, pedir, avisar, fecharPopover, listar, escolher, icone, avatar } = window.orbita;
  const { DESENHOS, DISCIPLINAS, cor, criarTela, criarFila, ligarBusca, ligarAbas, manterAtual } = window.orbitaTela;
  const D = window.orbitaDatas;
  const { capacidade: API, pessoas: PESSOAS, calendario, planejamento, carga, ausencias } = raiz.dataset;
  const palco = raiz.querySelector('[data-palco]'), abas = raiz.querySelector('.orb-abas'), barra = raiz.querySelector('.orb-barra'), navegacao = raiz.querySelector('.cp-periodo');
  const campoBusca = barra.querySelector('input'), tela = criarTela(palco);
  const SITUACOES = { acima: 'Acima do limite', livre: 'Com horas livres', folga: 'Com tarefa em dia de folga', semdatas: 'Com tarefas sem datas' };
  const GRUPOS = { feriados: ['Feriados da equipe', '#c27a00'], folgas: ['Férias e folgas', '#a25ddc'], passados: ['Já passaram', '#7c8092'] };
  const VOLTAR = '<button type="button" class="cp-voltar" data-cp="voltar" aria-label="Voltar" title="Voltar">‹</button>';
  const FOLGA = 0.05; // horas de diferença que são só arredondamento

  // ------------------------------------------------------------ estado
  let E = JSON.parse(document.getElementById('capacidade-dados').textContent);
  const F = { busca: '', disciplina: new Set(), situacao: new Set() };
  const GAVETA = 'orbita:capacidade:medida';
  let visao = E.visao, lendo = null, medida = '';
  let maior = 1, maisCheia = 1; // quantas tarefas têm a célula e a pessoa mais cheias da tela, para comparar as outras
  try { medida = localStorage.getItem(GAVETA) || ''; } catch { /* sem preferências guardadas */ }
  if (medida !== 'horas' && medida !== 'tarefas') { // sem nenhuma estimativa, contar horas deixaria todo mundo no vermelho
    const tarefas = E.pessoas.flatMap((p) => p.tarefas);
    medida = tarefas.length && !tarefas.some((t) => t.estimada) ? 'tarefas' : 'horas';
  }
  const porHoras = () => medida === 'horas';
  const recolhidos = new Set(['passados']);
  const pessoaDe = (id) => E.pessoas.find((p) => p.id === id);
  const nomeDisciplina = (id) => E.disciplinas.find(([d]) => d === id)[1];
  const numero = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  const horas = (n) => `${numero(n)} h`;
  const somar = (lista, ler) => lista.reduce((n, x) => n + ler(x), 0);
  const cabe = (p, i) => (p.horas / 5) * p.cargas[i].dias;
  const cabeTudo = (p) => (p.horas / 5) * somar(p.cargas, (c) => c.dias);
  const planejado = (p) => somar(p.cargas, (c) => c.horas);
  const tarefasEm = (p, i) => p.tarefas.filter((t) => t.horas[i]).length;
  const contar = (n) => plural(n, 'tarefa', 'tarefas');
  const feriado = (dia) => E.ausencias.find((a) => !a.pessoa && a.inicio <= dia && dia <= a.fim);
  const util = (dia) => !D.fimDeSemana(dia) && !feriado(dia);
  const paraEnviar = (a) => ({ nome: a.nome, pessoa: a.pessoa, inicio: a.inicio, fim: a.fim });
  const quando = (a) => D.periodo(a.inicio, a.fim);
  const quem = (a) => (a.pessoa ? pessoaDe(a.pessoa)?.nome || 'Alguém que saiu da equipe' : 'Toda a equipe');
  const descrever = (a) => `${a.nome}${a.pessoa ? ` de ${quem(a)}` : ''}, ${quando(a)}`;

  // ------------------------------------------------------------ servidor
  const fila = criarFila({ recusou: () => { lerTudo().catch(() => {}); } });
  const periodo = () => ({ semana: E.semana, semanas: E.semanas });
  /** O retrato só vale se ainda for o do período que está na tela e se nada mais estiver a caminho. */
  function receber(dados, op) {
    if (!fila.parada() || dados.semana !== E.semana || dados.semanas !== E.semanas) return;
    E = dados;
    desenhar(op);
  }
  async function lerTudo() { receber(await pedir(`${API}?${new URLSearchParams(periodo())}`)); }
  async function irPara(semana, semanas = E.semanas) {
    lendo?.abort();
    const vez = lendo = new AbortController();
    palco.classList.add('is-lendo');
    try {
      const dados = await pedir(`${API}?${new URLSearchParams({ semana, semanas })}`, undefined, { sinal: AbortSignal.any([vez.signal, AbortSignal.timeout(15000)]) });
      if (lendo !== vez) return;
      E = dados;
      gravarEndereco();
      desenhar();
    } catch (erro) {
      if (lendo === vez) avisar(erro.message, { erro: true });
    } finally {
      if (lendo === vez) { lendo = null; palco.classList.remove('is-lendo'); }
    }
  }
  /** Uma mudança que precisa da resposta antes de aparecer: um período novo só tem número depois de gravado. */
  async function agora(corpo) {
    try {
      const dados = await pedir(API, { ...corpo, ...periodo() });
      receber(dados);
      return dados;
    } catch (erro) {
      avisar(erro.message, { erro: true });
      return null;
    }
  }
  async function criar(itens, msg = `${descrever(itens[0])}.`) {
    const dados = await agora({ acao: 'criar', itens: itens.map(paraEnviar) });
    if (!dados) return false;
    if (dados.ids.length) avisar(msg, { desfazer: () => { void agora({ acao: 'remover', ids: dados.ids }).then((ok) => ok && avisar('Alteração desfeita.')); } });
    else avisar('Esse período já estava cadastrado.');
    return dados.ids;
  }
  /** Muda na hora, grava e oferece desfazer; a carga vem recalculada do servidor. */
  function mudarPeriodo(id, novo, { foco, volta = true } = {}) {
    const a = E.ausencias.find((x) => x.id === id);
    if (!a) return;
    const antes = { ...a };
    Object.assign(a, novo);
    if (JSON.stringify(antes) === JSON.stringify(a)) return;
    fila.enviar(API, { acao: 'mudar', id, ...paraEnviar(a), ...periodo() }, (dados) => setTimeout(() => receber(dados)));
    desenhar({ foco });
    if (volta) avisar(`${descrever(a)}.`, { desfazer: () => mudarPeriodo(id, paraEnviar(antes), { volta: false }) });
    else avisar('Alteração desfeita.');
  }
  async function removerPeriodo(a) {
    if (!(await agora({ acao: 'remover', ids: [a.id] }))) return;
    avisar(`Removido: ${descrever(a)}.`, { desfazer: () => { void agora({ acao: 'criar', itens: [paraEnviar(a)] }).then((ok) => ok && avisar('Alteração desfeita.')); } });
  }
  const PERFIL = {
    horas: { corpo: (horas_semanais) => ({ horas_semanais }), msg: (p) => `${horas(p.horas)} por semana` },
    disciplina: { corpo: (disciplina) => ({ disciplina }), msg: (p) => nomeDisciplina(p.disciplina).toLowerCase() },
  };
  function mudarPessoa(id, campo, valor, { foco, volta = true } = {}) {
    const p = pessoaDe(id), antes = p?.[campo];
    if (!p || antes === valor) return;
    p[campo] = valor;
    fila.enviar(PESSOAS, { acao: 'perfil', id, ...PERFIL[campo].corpo(valor) });
    desenhar({ foco });
    if (volta) avisar(`${p.nome}: ${PERFIL[campo].msg(p)}.`, { desfazer: () => mudarPessoa(id, campo, antes, { volta: false }) });
    else avisar('Alteração desfeita.');
  }
  /** Troca os responsáveis pelas operações do quadro da tarefa, com as mesmas regras dele. */
  async function trocarPessoas(t, antes, valor, msg, op) {
    let erro = null;
    try {
      await pedir(E.quadros[t.quadro].operacoes, { operacao: crypto.randomUUID(), operacoes: [{ tipo: 'campo', tarefa: t.id, campo: 'pessoas', antes, valor }] });
    } catch (e) { erro = e; }
    await lerTudo().catch(() => {});
    if (erro) avisar(erro.status === 409 ? 'Outra pessoa mudou esta tarefa agora há pouco. Esta é a versão atual.' : erro.message, { erro: true });
    else avisar(msg, op);
  }
  function passarTarefa(t, de, para) {
    const novas = [...new Set(t.pessoas.map((id) => (id === de ? para : id)))];
    void trocarPessoas(t, t.pessoas, novas, `“${t.nome}” agora está com ${pessoaDe(para).nome}.`, { desfazer: () => { void trocarPessoas(t, novas, t.pessoas, 'Alteração desfeita.'); } });
  }

  // ------------------------------------------------------------ endereço e filtros
  function lerEndereco() {
    const p = new URL(location.href).searchParams, valores = (nome) => (p.get(nome) || '').split(',').filter(Boolean);
    F.disciplina = new Set(valores('disciplina').map((d) => (d === 'nenhuma' ? '' : d)).filter((d) => E.disciplinas.some(([id]) => id === d)));
    F.situacao = new Set(valores('situacao').filter((s) => s in SITUACOES));
  }
  function gravarEndereco() {
    const url = new URL(visao === 'carga' ? carga : ausencias, location.href), p = url.searchParams;
    if (E.semana !== D.segunda(E.hoje)) p.set('semana', E.semana);
    if (E.semanas > 1) p.set('semanas', E.semanas);
    if (F.disciplina.size) p.set('disciplina', [...F.disciplina].map((d) => d || 'nenhuma').join(','));
    if (F.situacao.size) p.set('situacao', [...F.situacao].join(','));
    history.replaceState(null, '', url);
  }
  const contem = (...textos) => { const palheiro = normal(textos.join(' ')); return normal(F.busca).split(/\s+/).every((termo) => palheiro.includes(termo)); };
  const TESTES = {
    acima: (p) => p.cargas.some((c, i) => c.horas > cabe(p, i) + FOLGA), livre: (p) => planejado(p) + FOLGA < cabeTudo(p),
    folga: (p) => p.conflitos > 0, semdatas: (p) => p.sem_cronograma > 0,
  };
  const passa = (p) => (!F.disciplina.size || F.disciplina.has(p.disciplina)) && (!F.situacao.size || [...F.situacao].some((s) => TESTES[s](p)))
    && (!F.busca || contem(p.nome, ...p.tarefas.map((t) => t.nome)));
  const filtrando = () => Boolean(F.busca || F.disciplina.size || F.situacao.size);
  function filtrar(b, nome, rotulo, itens) {
    escolher(b, { rotulo, itens, marcadas: [...F[nome]], aoMudar: (marcas) => { F[nome] = marcas; gravarEndereco(); desenhar(); } });
  }
  function limparFiltros() {
    Object.assign(F, { busca: '', disciplina: new Set(), situacao: new Set() });
    campoBusca.value = '';
    gravarEndereco();
    desenhar();
  }

  // ------------------------------------------------------------ a carga
  const diaCurto = (dia) => D.em(dia).toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
  const nomeColuna = (i) => { const c = E.colunas[i]; return c.inicio === c.fim ? D.longo(c.inicio) : `semana de ${D.periodo(c.inicio, c.fim)}`; };
  const ehHoje = (c) => c.inicio <= E.hoje && E.hoje <= D.somar(c.fim, E.semanas > 1 ? 2 : 0);
  function cabecalho(i) {
    const c = E.colunas[i], dias = E.semanas === 1, nome = c.feriados.join(', ');
    const [[d1, m1], [d2, m2]] = [c.inicio, c.fim].map((dia) => D.curto(dia).split(' '));
    return `<span class="cp-col${ehHoje(c) ? ' is-hoje' : ''}${dias && nome ? ' is-feriado' : ''}"${nome ? ` title="${esc(nome)}"` : ''}><small>${dias ? diaCurto(c.inicio) : m1 === m2 ? m1 : `${m1}–${m2}`}</small><b>${dias ? d1 : `${d1}–${d2}`}</b>${dias && nome ? `<em>${esc(nome)}</em>` : ''}</span>`;
  }
  function celulaDia(p, i) {
    const c = p.cargas[i], limite = cabe(p, i), dias = E.semanas === 1, coluna = E.colunas[i];
    const n = tarefasEm(p, i), ehFeriado = dias && coluna.feriados.length > 0, fora = !c.dias, acima = n > 0 && (fora || (porHoras() && c.horas > limite + FOLGA));
    const conta = !porHoras() ? (n ? contar(n) : 'Nenhuma tarefa') : n ? `${numero(c.horas)} de ${horas(limite)}, ${contar(n)}` : fora ? '' : `${horas(limite)} livres`;
    const texto = [conta, c.ausencia, acima && (fora ? 'tem tarefa na folga' : 'acima do limite')].filter(Boolean).join('. ');
    const tamanho = Math.round(24 + 14 * Math.min(1, !porHoras() ? n / maior : limite ? c.horas / limite : 1));
    const miolo = n ? `<span class="cp-bolha${acima ? ' is-acima' : ''}" style="--d:${tamanho}px">${porHoras() ? numero(c.horas < 100 ? c.horas : Math.round(c.horas)) : n}</span>` : fora ? `<span class="cp-ausente${ehFeriado ? ' is-feriado' : ''}">${esc(c.ausencia)}</span>` : '';
    return `<button type="button" class="td-cel cp-dia${ehFeriado ? ' is-feriado' : fora ? ' is-fora' : ''}${ehHoje(coluna) ? ' is-hoje' : ''}" data-cp="dia" data-i="${i}" data-k="dia:${p.id}:${i}" data-rotulo="${dias ? `${diaCurto(coluna.inicio)} ${Number(coluna.inicio.slice(8))}` : D.curto(coluna.inicio)}" aria-haspopup="dialog" aria-expanded="false" aria-label="${esc(`${p.nome}, ${nomeColuna(i)}: ${texto}`)}" title="${esc(texto)}">${miolo}${!dias && !fora && c.ausencia ? '<i class="cp-marca"></i>' : ''}</button>`;
  }
  function barraTotal(feitas, limite) {
    const passou = feitas > limite + FOLGA, parte = limite ? Math.min(100, (100 * feitas) / limite) : feitas ? 100 : 0;
    return `<span class="cp-barra${passou ? ' is-acima' : ''}" aria-hidden="true"><i style="width:${parte.toFixed(1)}%"></i></span><span class="cp-soma"><b>${numero(feitas)}</b> de ${horas(limite)}</span>`;
  }
  /** A coluna da soma: horas de quantas cabem ou, por tarefas, quantas são perto de quem tem mais. */
  function celulaTotal(p) {
    if (!porHoras()) return `<span class="td-cel cp-total"><span class="cp-barra" aria-hidden="true"><i style="width:${((100 * p.tarefas.length) / maisCheia).toFixed(1)}%"></i></span><span class="cp-soma"><b>${p.tarefas.length}</b> ${p.tarefas.length === 1 ? 'tarefa' : 'tarefas'}</span></span>`;
    const feitas = planejado(p), limite = cabeTudo(p), acima = feitas - limite;
    return `<span class="td-cel cp-total" title="${acima > FOLGA ? `${horas(acima)} acima do limite` : `${horas(-acima)} livres`}">${barraTotal(feitas, limite)}</span>`;
  }
  function linhaPessoa(p) {
    const semDatas = p.sem_cronograma ? `<a class="td-selo cp-selo" href="${esc(`${planejamento}?pessoa=${p.id}&falta=datas`)}" data-k="semdatas:${p.id}" title="Definir as datas em Planejamento">${p.sem_cronograma} sem datas</a>` : '';
    return `<li class="td-linha" data-item="${p.id}">
      <div class="td-nome"><a class="td-titulo" href="${esc(`${calendario}?pessoa=${p.id}`)}" data-k="abrir:${p.id}" title="Ver a agenda de ${esc(p.nome)}">${avatar(p, 28)}<span>${esc(p.nome)}</span></a>${semDatas}</div>
      <span class="td-cel cp-jornada" data-rotulo="Horas por semana"><input type="text" class="td-campo" inputmode="decimal" data-campo="horas" data-k="horas:${p.id}" value="${numero(p.horas)}" maxlength="5" autocomplete="off" aria-label="Horas por semana de ${esc(p.nome)}"></span>
      ${p.cargas.map((_, i) => celulaDia(p, i)).join('')}
      ${celulaTotal(p)}
      <span class="td-cel" data-rotulo="Apontadas">${p.apontadas ? horas(p.apontadas) : '<span class="td-vazio">–</span>'}</span>
      <button type="button" class="td-cel td-cel--mais" data-cp="opcoes" data-k="opcoes:${p.id}" aria-haspopup="menu" aria-expanded="false" aria-label="Opções de ${esc(p.nome)}">${icone(DESENHOS.pontos)}</button></li>`;
  }
  function grupoPessoas(id, pessoas) {
    const chave = `d:${id}`, fechado = !filtrando() && recolhidos.has(chave);
    const conta = porHoras() ? `${numero(somar(pessoas, planejado))} de ${horas(somar(pessoas, cabeTudo))}` : contar(somar(pessoas, (p) => p.tarefas.length));
    const colunas = `minmax(190px, 1.7fr) 70px repeat(${E.colunas.length}, minmax(56px, 1fr)) 148px 82px 38px`;
    const soma = pessoas.length < 2 ? '' : `<div class="td-soma"><span></span><span>${horas(somar(pessoas, (p) => p.horas))}</span>${E.colunas.map((_, i) => {
      if (!porHoras()) return `<span>${somar(pessoas, (p) => tarefasEm(p, i)) || ''}</span>`;
      const n = somar(pessoas, (p) => p.cargas[i].horas), total = somar(pessoas, (p) => cabe(p, i));
      return `<span class="${n > total + FOLGA ? 'is-acima' : ''}" title="${numero(n)} de ${horas(total)}">${numero(Math.round(n))}/${numero(Math.round(total))}</span>`;
    }).join('')}<span></span><span>${horas(somar(pessoas, (p) => p.apontadas))}</span></div>`;
    return `<section class="td-grupo${fechado ? ' is-fechado' : ''}" data-grupo="${chave}" style="--g:${DISCIPLINAS[id] || '#7c8092'};--colunas:${colunas}" aria-labelledby="cp-g-${id || 'nenhuma'}">
      <header><h2 id="cp-g-${id || 'nenhuma'}"><button type="button" data-cp="recolher" data-k="recolher:${chave}" aria-expanded="${!fechado}">${icone(DESENHOS.seta)}${esc(nomeDisciplina(id))}</button></h2><span class="td-conta">${plural(pessoas.length, 'pessoa', 'pessoas')} · ${conta}</span></header>
      ${fechado ? '' : `<div class="td-tabela"><div class="td-cab cp-cab" aria-hidden="true"><span>Pessoa</span><span title="Horas disponíveis por semana">Jornada</span>${E.colunas.map((_, i) => cabecalho(i)).join('')}<span>${porHoras() ? 'Planejado' : 'No período'}</span><span>Apontadas</span><span></span></div><ul>${pessoas.map(linhaPessoa).join('')}</ul></div>${soma}`}
    </section>`;
  }
  function htmlCarga() {
    const pessoas = E.pessoas.filter(passa), semDatas = somar(E.pessoas, (p) => p.sem_cronograma), conflitos = somar(E.pessoas, (p) => p.conflitos);
    const faltas = [
      E.sem_responsavel && `<a class="td-selo is-alerta" href="${esc(planejamento)}?falta=responsavel" data-k="falta:responsavel">${plural(E.sem_responsavel, 'tarefa sem responsável', 'tarefas sem responsável')}</a>`,
      semDatas && `<a class="td-selo" href="${esc(planejamento)}?falta=datas" data-k="falta:datas">${plural(semDatas, 'tarefa sem datas', 'tarefas sem datas')}</a>`,
      conflitos && `<button type="button" class="td-selo is-alerta" data-cp="conflitos" data-k="falta:conflitos">${plural(conflitos, 'tarefa em dia de folga', 'tarefas em dia de folga')}</button>`,
    ].filter(Boolean);
    const aviso = faltas.length ? `<div class="cp-faltas"><span>Fora da conta ou para resolver:</span>${faltas.join('')}</div>` : '';
    maior = Math.max(1, ...pessoas.flatMap((p) => p.cargas.map((_, i) => tarefasEm(p, i))));
    maisCheia = Math.max(1, ...pessoas.map((p) => p.tarefas.length));
    if (!pessoas.length) return `${aviso}<div class="td-recado"><strong>Ninguém com estes filtros</strong><button type="button" class="orb-link" data-cp="limpar" data-k="limpar">Limpar filtros</button></div>`;
    const ordem = [...E.disciplinas.slice(1), E.disciplinas[0]].map(([id]) => [id, pessoas.filter((p) => p.disciplina === id)]).filter(([, lista]) => lista.length);
    return `${aviso}<div class="td-lista cp-lista${E.semanas > 1 ? ' is-semanas' : ''}">${ordem.map(([id, lista]) => grupoPessoas(id, lista)).join('')}</div>`;
  }

  // ------------------------------------------------------------ feriados e folgas
  function faltam(a) {
    if (a.inicio <= E.hoje && E.hoje <= a.fim) return 'agora';
    const n = D.entre(E.hoje, a.inicio);
    return n < 0 ? '' : n === 1 ? 'amanhã' : n < 60 ? `em ${n} dias` : '';
  }
  function linhaPeriodo(a) {
    const p = a.pessoa && pessoaDe(a.pessoa), dias = D.uteis(a.inicio, a.fim, a.pessoa ? util : (d) => !D.fimDeSemana(d)), nota = faltam(a);
    return `<li class="td-linha" data-item="${a.id}">
      <div class="td-nome"><input type="text" class="td-campo" data-campo="nome" data-k="nome:${a.id}" value="${esc(a.nome)}" maxlength="80" autocomplete="off" aria-label="Nome do período"></div>
      <button type="button" class="td-cel cp-quem" data-cp="quem" data-k="quem:${a.id}" aria-haspopup="dialog" aria-expanded="false" aria-label="${esc(`${a.nome}: ${quem(a)}. Mudar de quem é`)}">${p ? avatar(p, 24) : `<i class="cp-todos">${icone(DESENHOS.equipe)}</i>`}<span>${esc(quem(a))}</span></button>
      <button type="button" class="td-cel cp-datas" data-cp="datas" data-k="datas:${a.id}" aria-haspopup="dialog" aria-expanded="false" aria-label="${esc(`${a.nome}: ${quando(a)}. Mudar as datas`)}"><span>${esc(quando(a))}</span>${nota ? `<small>${nota}</small>` : ''}</button>
      <span class="td-cel" data-rotulo="Dias úteis">${dias || '<span class="td-vazio" title="Só cai em fim de semana ou feriado">0</span>'}</span>
      <button type="button" class="td-cel td-cel--mais" data-cp="remover" data-k="remover:${a.id}" aria-label="Remover ${esc(a.nome)}" title="Remover">${icone(DESENHOS.lixeira)}</button></li>`;
  }
  function htmlPeriodos() {
    const visiveis = E.ausencias.filter((a) => !F.busca || contem(a.nome, quem(a))), passou = (a) => a.fim < E.hoje;
    const partes = { feriados: visiveis.filter((a) => !a.pessoa && !passou(a)), folgas: visiveis.filter((a) => a.pessoa && !passou(a)), passados: visiveis.filter(passou).reverse() };
    const NOVO = { feriados: '+ Adicionar feriado, como “Aniversário da cidade 25/1”', folgas: `+ Adicionar folga, como “Férias ${esc((E.pessoas[0]?.nome || 'Ana').split(' ')[0])} 10/1 a 20/1”` };
    const html = Object.entries(partes).map(([chave, itens]) => {
      const [nome, tom] = GRUPOS[chave], fechado = !F.busca && recolhidos.has(chave);
      if (!itens.length && (F.busca || chave === 'passados')) return '';
      const conta = itens.length ? plural(itens.length, 'período', 'períodos') : chave === 'feriados' ? 'param os prazos de todos os quadros' : 'diminuem as horas livres de cada pessoa';
      return `<section class="td-grupo${fechado ? ' is-fechado' : ''}" data-grupo="${chave}" style="--g:${tom};--colunas:minmax(0, 1fr) 210px 230px 100px 38px" aria-labelledby="cp-g-${chave}">
        <header><h2 id="cp-g-${chave}"><button type="button" data-cp="recolher" data-k="recolher:${chave}" aria-expanded="${!fechado}">${icone(DESENHOS.seta)}${nome}</button></h2><span class="td-conta">${conta}</span>${chave === 'feriados' ? '<button type="button" class="orb-link" data-cp="nacionais" data-k="nacionais" aria-haspopup="dialog" aria-expanded="false">Adicionar feriados nacionais</button>' : ''}</header>
        ${fechado ? '' : `<div class="td-tabela">${itens.length ? `<div class="td-cab" aria-hidden="true"><span>Nome</span><span>Quem</span><span>Período</span><span>Dias úteis</span><span></span></div><ul>${itens.map(linhaPeriodo).join('')}</ul>` : ''}
          ${NOVO[chave] && !F.busca ? `<label class="td-novo"><span class="sr-only">${chave === 'feriados' ? 'Adicionar feriado' : 'Adicionar folga'}</span><input type="text" data-novo="${chave}" data-k="novo:${chave}" maxlength="120" placeholder="${NOVO[chave]}" autocomplete="off" enterkeyhint="done"></label>` : ''}</div>`}
      </section>`;
    }).join('');
    return html ? `<div class="td-lista cp-periodos">${html}</div>` : '<div class="td-recado"><strong>Nada encontrado</strong><button type="button" class="orb-link" data-cp="limpar" data-k="limpar">Limpar a pesquisa</button></div>';
  }

  function desenhar(op) {
    for (const b of abas.querySelectorAll('[data-visao]')) {
      const atual = b.dataset.visao === visao;
      b.setAttribute('aria-selected', String(atual));
      b.tabIndex = atual ? 0 : -1;
    }
    for (const el of raiz.querySelectorAll('[data-so]')) el.hidden = el.dataset.so !== visao;
    navegacao.querySelector('[data-periodo]').textContent = D.periodo(E.colunas[0].inicio, E.colunas.at(-1).fim);
    navegacao.querySelector('[data-cp="hoje"]').disabled = E.semana === D.segunda(E.hoje);
    for (const b of navegacao.querySelectorAll('[data-valor]')) b.setAttribute('aria-pressed', String(b.dataset.valor === (b.dataset.cp === 'medida' ? medida : E.semanas > 1 ? '8' : '1')));
    const NOMES = { disciplina: ['Disciplina', nomeDisciplina], situacao: ['Situação', (s) => SITUACOES[s]] };
    for (const [nome, [rotulo, ler]] of Object.entries(NOMES)) {
      const b = barra.querySelector(`[data-cp="${nome}"]`), n = F[nome].size;
      b.classList.toggle('is-ativo', n > 0);
      b.querySelector('span').textContent = n ? `${rotulo}: ${n === 1 ? ler([...F[nome]][0]) : n}` : rotulo;
    }
    barra.querySelector('[data-cp="limpar"]').hidden = visao !== 'carga' || !filtrando();
    tela.pintar(visao === 'carga' ? htmlCarga() : htmlPeriodos(), op);
  }
  function trocarVisao(nova) {
    if (nova === visao) return;
    visao = nova;
    gravarEndereco();
    desenhar();
  }

  // ------------------------------------------------------------ o cartão do dia
  /** As tarefas de uma pessoa num dia (ou numa semana), com folga e troca de responsável no próprio cartão. */
  function abrirDia(b) {
    const id = b.closest('[data-item]').dataset.item, i = Number(b.dataset.i);
    const pop = tela.abrir(b, { classe: 'cp-cartao', rotulo: `${pessoaDe(id).nome}, ${nomeColuna(i)}` });
    if (!pop) return;
    const coluna = { ...E.colunas[i] };
    function pintar() {
      const p = pessoaDe(id), c = p.cargas[i], limite = cabe(p, i), sobra = limite - c.horas;
      const tarefas = p.tarefas.filter((t) => t.horas[i]).sort((x, y) => y.horas[i] - x.horas[i]);
      const folgas = E.ausencias.filter((a) => a.inicio <= coluna.fim && coluna.inicio <= a.fim && (!a.pessoa || a.pessoa === id));
      pop.el.innerHTML = `<header>${avatar(p, 32)}<div><strong>${esc(p.nome)}</strong><span>${esc(nomeColuna(i))}</span></div></header>
        ${porHoras() ? `<div class="cp-resumo">${barraTotal(c.horas, limite)}<em class="${sobra < -FOLGA ? 'is-acima' : ''}">${sobra < -FOLGA ? `${horas(-sobra)} acima` : limite ? `${horas(sobra)} livres` : 'Dia sem jornada'}</em></div>` : `<p class="cp-conta">${tarefas.length ? contar(tarefas.length) : 'Nenhuma tarefa'}</p>`}
        ${folgas.map((a) => `<p class="cp-folga${a.pessoa ? '' : ' is-feriado'}"><span><b>${esc(a.nome)}</b> ${esc(quando(a))}</span><button type="button" class="orb-link" data-cp="tirar" data-id="${a.id}">Remover</button></p>`).join('')}
        ${tarefas.length ? `<ul>${tarefas.map((t, n) => {
          const q = E.quadros[t.quadro];
          return `<li style="--cor:${q.cores_status?.[t.etiqueta] || `var(--st-${t.status})`}"><a href="${esc(`${q.url}?tarefa=${encodeURIComponent(t.id)}`)}"><b>${esc(t.nome)}</b><small>${esc(q.status[t.etiqueta || t.status] || t.status)} · ${esc(q.titulo)}</small></a>${porHoras() ? `<span${t.estimada ? '' : ' class="is-suposta" title="Sem horas planejadas: conta 8 h por dia"'}>${horas(t.horas[i])}</span>` : ''}<button type="button" data-cp="passar" data-n="${n}" aria-label="Passar ${esc(t.nome)} para outra pessoa" title="Passar para outra pessoa">${icone(DESENHOS.trocar)}</button></li>`;
        }).join('')}</ul>` : porHoras() ? '<p class="cp-nada">Nenhuma tarefa planejada.</p>' : ''}
        <footer>${folgas.length ? '' : `<button type="button" class="orb-botao orb-botao--secundario" data-cp="marcar">${coluna.inicio === coluna.fim ? 'Marcar folga' : 'Marcar folga na semana'}</button>`}<button type="button" class="orb-link" data-cp="outro">Outro período</button></footer>`;
      return tarefas;
    }
    let tarefas = pintar();
    pop.el.addEventListener('click', (e) => {
      const x = e.target.closest('[data-cp]');
      if (!x) return;
      const { cp } = x.dataset;
      if (cp === 'voltar') { tarefas = pintar(); pop.el.focus(); }
      else if (cp === 'tirar') { pop.fechar(true); void removerPeriodo(E.ausencias.find((a) => a.id === Number(x.dataset.id))); }
      else if (cp === 'marcar') {
        pop.fechar(true);
        void criar([{ nome: 'Folga', pessoa: id, inicio: coluna.inicio, fim: coluna.fim }]);
      } else if (cp === 'outro') { const dono = pop.gatilho; pop.fechar(true); abrirForm(dono, { nome: 'Folga', pessoa: id, inicio: coluna.inicio, fim: coluna.fim }); }
      else if (cp === 'passar') {
        const t = tarefas[Number(x.dataset.n)], livres = (q) => cabeTudo(q) - planejado(q), caixa = document.createElement('div');
        caixa.className = 'orb-lista-opcoes';
        pop.el.replaceChildren(caixa);
        listar(caixa, {
          rotulo: 'Passar para', unica: true, antes: VOLTAR,
          itens: E.pessoas.filter((q) => q.id !== id).sort((a, c) => (porHoras() ? livres(c) - livres(a) : a.tarefas.length - c.tarefas.length)).map((q) => ({
            id: q.id, nome: q.nome, sinal: avatar(q, 24), nota: !porHoras() ? `${contar(q.tarefas.length)} no período` : livres(q) > FOLGA ? `${horas(livres(q))} livres no período` : livres(q) < -FOLGA ? `${horas(-livres(q))} acima do limite` : 'Sem horas livres no período',
          })),
          aoMudar: ([para]) => { pop.fechar(true); passarTarefa(t, id, para); },
        });
      }
    });
  }

  // ------------------------------------------------------------ criar um período
  /** Nome, de quem é e o calendário, tudo num cartão só. Com `pessoa` null, falta escolher. */
  function abrirForm(b, { nome = '', pessoa = null, inicio = '', fim = '' } = {}, aoCriar) {
    const pop = tela.abrir(b, {
      classe: 'td-form cp-form', rotulo: 'Adicionar folga ou feriado',
      html: `<strong>Adicionar folga ou feriado</strong>
        <label><span>Nome</span><input name="nome" maxlength="80" value="${esc(nome)}" autocomplete="off" placeholder="Ex.: Férias" ${nome ? '' : 'autofocus'}></label>
        <label><span>Para quem</span><select name="pessoa">${pessoa === null ? '<option value="?" selected disabled>Escolha</option>' : ''}<option value=""${pessoa === '' ? ' selected' : ''}>Toda a equipe (feriado)</option>${E.pessoas.map((p) => `<option value="${p.id}"${p.id === pessoa ? ' selected' : ''}>${esc(p.nome)}</option>`).join('')}</select></label>
        <div data-datas></div>
        <footer><span data-resumo role="status"></span><button type="button" class="orb-botao" data-gravar>Adicionar</button></footer>`,
    });
    if (!pop) return;
    const campo = pop.el.querySelector('[name=nome]'), de = pop.el.querySelector('[name=pessoa]'), gravar = pop.el.querySelector('[data-gravar]');
    const caixa = pop.el.querySelector('[data-datas]');
    let datas = null;
    function escolherDatas(i, f, focar) {
      window.calendarioItem(b, i, f, (x, y) => escolherDatas(x, y || x, true), (_, op) => {
        caixa.innerHTML = `<div class="${op.classe}">${op.html}</div>`;
        return caixa.firstElementChild;
      }, () => {}, '', 'Período');
      caixa.querySelector('footer').remove();
      if (focar) caixa.querySelector(`[data-dia="${f}"]`)?.focus();
      conferir();
    }
    function conferir() {
      const [i, f] = [...caixa.querySelectorAll('[type=date]')].map((x) => x.value);
      datas = i && f && i <= f ? [i, f] : null;
      gravar.disabled = !datas || de.value === '?';
      pop.el.querySelector('[data-resumo]').textContent = datas ? D.descrever(...datas, de.value ? util : (d) => !D.fimDeSemana(d)) : i ? 'Agora, o último dia' : 'Clique no primeiro e no último dia';
    }
    escolherDatas(inicio, fim);
    caixa.addEventListener('click', conferir);
    caixa.addEventListener('input', conferir);
    de.addEventListener('change', conferir);
    async function enviar() {
      const texto = campo.value.trim().replace(/\s+/g, ' ') || (de.value ? 'Folga' : '');
      if (gravar.disabled) return;
      if (!texto) { campo.focus(); avisar('Dê um nome ao feriado.', { erro: true }); return; }
      gravar.disabled = true;
      const novo = { nome: texto, pessoa: de.value, inicio: datas[0], fim: datas[1] };
      const ids = await criar([novo]);
      if (!ids) { gravar.disabled = false; return; }
      pop.fechar(true);
      aoCriar?.();
      chegou(ids[0]);
    }
    gravar.addEventListener('click', () => { void enviar(); });
    campo.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); void enviar(); } });
    if (nome) (pessoa === null ? de : campo).focus({ preventScroll: true });
  }
  function chegou(id) {
    const linha = id && visao === 'ausencias' && palco.querySelector(`[data-item="${id}"]`);
    if (!linha) return;
    linha.scrollIntoView({ block: 'nearest' });
    linha.classList.add('is-nova');
  }
  /** "Férias Ana 10/1 a 20/1" → nome, pessoa e datas. Sem o ano, vale o que deixa a data mais perto de hoje. */
  function lerFrase(texto) {
    const DATA = String.raw`(\d{1,2})[/.](\d{1,2})(?:[/.](\d{4}|\d{2}))?`;
    const m = new RegExp(`(?:^|\\s)(?:de |em |dia )?${DATA}(?:\\s*(?:a|até|ate|e|-|–)\\s*${DATA})?(?=\\s|$)`, 'i').exec(texto);
    const montar = (d, mes, ano) => {
      const iso = `${ano}-${mes.padStart(2, '0')}-${d.padStart(2, '0')}`, data = D.em(iso);
      return Number.isFinite(+data) && D.iso(data) === iso ? iso : '';
    };
    const comAno = (ano) => (ano.length === 2 ? `20${ano}` : ano), base = Number(E.hoje.slice(0, 4));
    let inicio = '', fim = '';
    if (m) {
      const [, d1, m1, a1, d2, m2, a2] = m;
      inicio = a1 ? montar(d1, m1, comAno(a1)) : [base - 1, base, base + 1].map((ano) => montar(d1, m1, String(ano))).filter(Boolean)
        .sort((x, y) => Math.abs(D.entre(E.hoje, x)) - Math.abs(D.entre(E.hoje, y)))[0] || '';
      fim = !d2 ? inicio : a2 ? montar(d2, m2, comAno(a2)) : inicio && montar(d2, m2, inicio.slice(0, 4));
      if (fim && fim < inicio && !a2) fim = montar(d2, m2, String(Number(inicio.slice(0, 4)) + 1));
      if (!inicio || !fim) return { erro: 'Essa data não existe no calendário.' };
      if (fim < inicio) return { erro: 'O fim precisa ser igual ou posterior ao início.' };
    }
    let nome = (m ? texto.replace(m[0], ' ') : texto).replace(/\s+/g, ' ').trim(), pessoa = null;
    // o nome inteiro da pessoa ou, se só uma tiver, o primeiro nome
    const frase = ` ${normal(nome)} `, primeiro = (p) => normal(p.nome).split(' ')[0], comEsse = E.pessoas.filter((p) => frase.includes(` ${primeiro(p)} `));
    const inteira = comEsse.filter((p) => frase.includes(` ${normal(p.nome)} `)).sort((x, y) => y.nome.length - x.nome.length)[0];
    const achada = inteira || (comEsse.length === 1 ? comEsse[0] : null);
    if (achada) {
      const fora = inteira ? normal(achada.nome).split(' ') : [primeiro(achada)];
      nome = nome.split(' ').filter((x) => !fora.includes(normal(x))).join(' ').replace(/(?:^|\s+)(?:de|da|do)$/i, '');
      pessoa = achada.id;
    }
    return { nome: nome.charAt(0).toUpperCase() + nome.slice(1), pessoa, inicio, fim };
  }

  // ------------------------------------------------------------ feriados nacionais
  /** Domingo de Páscoa pelo algoritmo de Meeus, Jones e Butcher. */
  function pascoa(ano) {
    const inteiro = Math.floor, a = ano % 19, b = inteiro(ano / 100), c = ano % 100, g = inteiro((b - inteiro((b + 8) / 25) + 1) / 3);
    const h = (19 * a + b - inteiro(b / 4) - g + 15) % 30, l = (32 + 2 * (b % 4) + 2 * inteiro(c / 4) - h - (c % 4)) % 7;
    const n = h + l - 7 * inteiro((a + 11 * h + 22 * l) / 451) + 114;
    return `${ano}-${String(inteiro(n / 31)).padStart(2, '0')}-${String((n % 31) + 1).padStart(2, '0')}`;
  }
  function nacionais(ano) {
    const p = pascoa(ano), fixo = (d, nome) => ({ nome, inicio: `${ano}-${d}`, fim: `${ano}-${d}` });
    return [
      fixo('01-01', 'Confraternização Universal'), { nome: 'Carnaval', inicio: D.somar(p, -48), fim: D.somar(p, -47), facultativo: true },
      { nome: 'Sexta-feira Santa', inicio: D.somar(p, -2), fim: D.somar(p, -2) }, fixo('04-21', 'Tiradentes'), fixo('05-01', 'Dia do Trabalho'),
      { nome: 'Corpus Christi', inicio: D.somar(p, 60), fim: D.somar(p, 60), facultativo: true }, fixo('09-07', 'Independência do Brasil'),
      fixo('10-12', 'Nossa Senhora Aparecida'), fixo('11-02', 'Finados'), fixo('11-15', 'Proclamação da República'), fixo('11-20', 'Consciência Negra'), fixo('12-25', 'Natal'),
    ].filter((f) => f.fim >= E.hoje && !feriado(f.inicio)).sort((x, y) => (x.inicio < y.inicio ? -1 : 1));
  }
  function abrirNacionais(b) {
    const este = Number(E.hoje.slice(0, 4)), anos = [este, este + 1];
    const pop = tela.abrir(b, { classe: 'cp-nacionais', rotulo: 'Feriados nacionais', alinhar: 'fim', html: '<div class="td-chips" role="group" aria-label="Ano"></div><div class="orb-lista-opcoes"></div><footer><button type="button" class="orb-botao"></button></footer>' });
    if (!pop) return;
    const [chips, caixa, { firstElementChild: gravar }] = pop.el.children;
    let ano = nacionais(este).some((f) => !f.facultativo) ? este : este + 1, lista = [], marcadas = new Set();
    function pintar() {
      lista = nacionais(ano);
      marcadas = new Set(lista.filter((f) => !f.facultativo && !D.fimDeSemana(f.inicio)).map((f) => f.inicio));
      chips.innerHTML = anos.map((a) => `<button type="button" data-ano="${a}" aria-pressed="${a === ano}">${a}</button>`).join('');
      if (lista.length) {
        listar(caixa, {
          rotulo: 'Feriados nacionais', marcadas: [...marcadas], aoMudar: (novas) => { marcadas = novas; contar(); },
          itens: lista.map((f) => ({ id: f.inicio, nome: f.nome, nota: `${D.periodo(f.inicio, f.fim)}, ${D.em(f.inicio).toLocaleDateString('pt-BR', { weekday: 'long' })}${f.facultativo ? ' · ponto facultativo' : ''}` })),
        });
      } else caixa.innerHTML = `<p class="cp-nada">Os feriados nacionais de ${ano} já estão aqui.</p>`;
      contar();
    }
    function contar() {
      gravar.textContent = marcadas.size ? `Adicionar ${plural(marcadas.size, 'feriado', 'feriados')}` : 'Escolha os feriados';
      gravar.disabled = !marcadas.size;
    }
    pintar();
    chips.addEventListener('click', (e) => { const x = e.target.closest('[data-ano]'); if (x) { ano = Number(x.dataset.ano); pintar(); } });
    gravar.addEventListener('click', async () => {
      gravar.disabled = true;
      const itens = lista.filter((f) => marcadas.has(f.inicio)).map((f) => ({ nome: f.nome, pessoa: '', inicio: f.inicio, fim: f.fim }));
      if (await criar(itens, `${plural(itens.length, 'feriado adicionado', 'feriados adicionados')}.`)) pop.fechar(true);
      else gravar.disabled = false;
    });
  }

  // ------------------------------------------------------------ cliques e campos
  function abrirOpcoes(b, p) {
    tela.menu(b, `Opções de ${p.nome}`, [
      { op: 'folga', nome: 'Marcar folga…' }, { op: 'disciplina', nome: 'Mudar a disciplina…' }, '-',
      { url: `${calendario}?pessoa=${p.id}`, nome: 'Ver na agenda da equipe' }, { url: `${planejamento}?pessoa=${p.id}`, nome: 'Planejar as tarefas' },
    ], (op) => {
      const botao = tela.porChave(`opcoes:${p.id}`);
      if (op === 'folga') abrirForm(botao, { nome: 'Folga', pessoa: p.id });
      else tela.etiquetas(botao, 'Disciplina', [...E.disciplinas.slice(1), E.disciplinas[0]].map(([id, nome]) => [id, nome, DISCIPLINAS[id]]), p.disciplina, (d) => mudarPessoa(p.id, 'disciplina', d, { foco: `opcoes:${p.id}` }));
    });
  }
  raiz.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cp]');
    if (!b) return;
    const { cp, k } = b.dataset, item = b.closest('[data-item]')?.dataset.item, a = visao === 'ausencias' && E.ausencias.find((x) => x.id === Number(item));
    if (cp === 'dia') abrirDia(b);
    else if (cp === 'opcoes') abrirOpcoes(b, pessoaDe(item));
    else if (cp === 'antes' || cp === 'depois') void irPara(D.somar(E.semana, (cp === 'antes' ? -7 : 7) * E.semanas));
    else if (cp === 'hoje') void irPara(D.segunda(E.hoje));
    else if (cp === 'semanas') { if (Number(b.dataset.valor) !== E.semanas) void irPara(E.semana, Number(b.dataset.valor)); }
    else if (cp === 'medida') {
      medida = b.dataset.valor;
      for (const s of ['acima', 'livre']) if (!porHoras()) F.situacao.delete(s); // dependem das horas
      try { localStorage.setItem(GAVETA, medida); } catch { /* navegação privada */ }
      gravarEndereco();
      desenhar();
    } else if (cp === 'disciplina') filtrar(b, 'disciplina', 'Disciplina', E.disciplinas.map(([id, nome]) => ({ id, nome, sinal: cor(DISCIPLINAS[id] || '#c4c4c4') })));
    else if (cp === 'situacao') filtrar(b, 'situacao', 'Situação', Object.entries(SITUACOES).filter(([id]) => porHoras() || !['acima', 'livre'].includes(id)).map(([id, nome]) => ({ id, nome, nota: plural(E.pessoas.filter(TESTES[id]).length, 'pessoa', 'pessoas') })));
    else if (cp === 'conflitos') { F.situacao = new Set(['folga']); gravarEndereco(); desenhar(); }
    else if (cp === 'limpar') limparFiltros();
    else if (cp === 'criar') abrirForm(b, { nome: 'Folga' });
    else if (cp === 'nacionais') abrirNacionais(b);
    else if (cp === 'recolher') {
      const { grupo } = b.closest('[data-grupo]').dataset;
      if (!recolhidos.delete(grupo)) recolhidos.add(grupo);
      desenhar();
    } else if (cp === 'remover') void removerPeriodo(a);
    else if (cp === 'quem') {
      escolher(b, {
        rotulo: 'Para quem', unica: true, marcadas: [a.pessoa], itens: [{ id: '', nome: 'Toda a equipe', nota: 'Feriado: para os prazos de todos', sinal: `<i class="cp-todos">${icone(DESENHOS.equipe)}</i>` }, ...E.pessoas.map((p) => ({ id: p.id, nome: p.nome, sinal: avatar(p, 24) }))],
        aoMudar: ([pessoa]) => mudarPeriodo(a.id, { pessoa }, { foco: k }),
      });
    } else if (cp === 'datas') {
      if (b.getAttribute('aria-expanded') === 'true') { fecharPopover(true); return; }
      let el = null;
      window.calendarioItem(b, a.inicio, a.fim, (inicio, fim) => mudarPeriodo(a.id, { inicio, fim: fim || inicio }, { foco: k }),
        (dono, op) => { ({ el } = tela.abrir(dono, op)); return el; }, fecharPopover, '', 'Período');
      el.querySelector('[data-limpar]').remove(); // um período sempre tem datas
    }
  });
  tela.campos((campo, valor) => {
    const { item } = campo.closest('[data-item]').dataset;
    if (campo.dataset.campo === 'nome') {
      if (!valor) return false;
      mudarPeriodo(Number(item), { nome: valor });
      return true;
    }
    const n = Number(valor.replace(',', '.'));
    if (!valor || !(n >= 0 && n <= 80)) { avisar('Use de 0 a 80 horas por semana.', { erro: true }); return false; }
    mudarPessoa(item, 'horas', Math.round(n * 10) / 10);
    return true;
  });
  tela.novos((grupo, texto) => {
    const lido = lerFrase(texto), campo = tela.porChave(`novo:${grupo}`);
    if (lido.erro) { avisar(lido.erro, { erro: true }); return false; }
    if (grupo === 'feriados') lido.pessoa = '';
    else lido.nome ||= 'Folga';
    if (lido.nome && lido.inicio && lido.pessoa !== null) {
      void criar([lido]).then((ids) => { if (ids) chegou(ids[0]); });
      return true;
    }
    abrirForm(campo, lido, () => { const c = tela.porChave(`novo:${grupo}`); if (c) c.value = ''; });
    return false; // o texto fica na linha até o período ser criado
  });
  ligarBusca(campoBusca, (texto) => { F.busca = texto.trim(); desenhar(); });
  ligarAbas(abas, trocarVisao);

  // ------------------------------------------------------------ início
  lerEndereco();
  desenhar();
  manterAtual(lerTudo, { ocupada: () => Boolean(lendo) || !fila.parada() });
})();
