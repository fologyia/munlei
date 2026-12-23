/* Meu To Do: a lista pessoal em grupos por dia, ou no calendário. Cada mudança aparece na hora, é gravada em seguida e
   pode ser desfeita. Os itens pessoais vão para a API do To Do; as tarefas dos quadros, para a API de operações do quadro
   delas, com as regras e permissões de lá. As datas de cada grupo vêm do servidor (faixas, em orbita/afazeres.py). */
(() => {
  'use strict';
  const raiz = document.querySelector('[data-afazeres]');
  if (!raiz) return;
  const { esc, normal, plural, pedir, avisar, popover, fecharPopover, escolher } = window.orbita;
  const { TIPOS, PRIORIDADES, icone, preferencias, guardar: guardarAviso, situacao, ligada, permitir, mostrar } = window.orbitaDia;
  const D = window.orbitaDatas;
  const API = raiz.dataset.afazeres;
  const palco = raiz.querySelector('[data-palco]'), abas = raiz.querySelector('.orb-abas'), barra = raiz.querySelector('.orb-barra');
  const convite = raiz.querySelector('[data-convite]'), campoBusca = barra.querySelector('[data-busca-afazeres]');
  const STATUS = { nao: 'Não iniciado', andamento: 'Em andamento', parado: 'Parado', feito: 'Feito' };
  const NO_QUADRO = { urgente: 'Urgente', alta: 'Alta', media: 'Média', baixa: 'Baixa', '': '' }; // como o quadro guarda
  const CONCLUIDAS = { chave: 'concluidas', nome: 'Concluídas', cor: '#7c8092', de: '', ate: '', cair: '' };
  const CAMPOS = ['titulo', 'tipo', 'prioridade', 'status', 'data', 'hora', 'notas'];
  const EM_BRANCO = { titulo: '', tipo: 'tarefa', prioridade: '', status: 'nao', data: '', hora: '', notas: '' };
  const POR_GRUPO = 40, POR_ENVIO = 200, CONFERIR = 60000;
  const DO_QUADRO = 'A data desta tarefa é a do quadro. Abra a tarefa para mudar.', DO_PROJETO = 'O término do projeto vem dos quadros dele.';
  const DESENHOS = {
    seta: '<path d="m7 10 5 5 5-5"/>', notas: '<path d="M5 7h14M5 12h14M5 17h8"/>', certo: '<path d="m6.5 12.5 3.8 3.8 7.4-8.4"/>',
    cadeado: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
    pontos: '<circle cx="6" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18" cy="12" r="1"/>',
  };

  // ------------------------------------------------------------ estado
  let E = null; // o que veio do servidor, com as mudanças desta tela já aplicadas
  let lidoEm = 0;
  const indice = new Map(); // chave → item
  const rascunhos = {}, inteiros = new Set(); // texto ainda não criado e grupos mostrados até o fim
  const chaveDe = (i) => ({ pessoal: `p:${i.id}`, quadro: `q:${i.quadro}:${i.id}`, projeto: `j:${i.id}` })[i.origem];
  const pessoal = (i) => i.origem === 'pessoal';
  const atual = (i) => indice.get(i.chave) || i; // uma nova leitura troca os objetos
  const faixa = (chave) => E.faixas.find((g) => g.chave === chave);
  function receber(dados) {
    E = dados;
    lidoEm = Date.now();
    indice.clear();
    for (const i of E.itens) {
      i.chave = chaveDe(i);
      if (i.quadro) i.q = E.quadros.find((q) => q.id === i.quadro);
      indice.set(i.chave, i);
    }
  }
  function grupoDe(i) {
    if (i.status === 'feito') return 'concluidas';
    if (!i.data) return 'sem';
    return E.faixas.find((g) => (g.de || g.ate) && g.de <= i.data && (!g.ate || i.data <= g.ate)).chave;
  }

  // ------------------------------------------------------------ filtros e preferências
  const F = { busca: '', tipo: new Set(), prioridade: new Set(), minhas: false };
  const V = { visao: 'lista', modo: 'semana', ordem: 'prioridade', recolhidos: { concluidas: true } };
  const GAVETA = 'orbita:afazeres';
  try { Object.assign(V, JSON.parse(localStorage.getItem(GAVETA))); } catch { /* sem preferências guardadas */ }
  const guardar = () => { try { localStorage.setItem(GAVETA, JSON.stringify(V)); } catch { /* navegação privada */ } };
  const PESO = { urgente: 0, alta: 1, media: 2, baixa: 3, '': 4 };
  const ORDENS = {
    prioridade: { nome: 'Prioridade', nota: 'Urgentes primeiro', ler: (i) => [PESO[i.prioridade], i.data, i.hora || '~'] },
    dia: { nome: 'Dia e horário', nota: 'O que vem antes primeiro', ler: (i) => [i.data || '~', i.hora || '~', PESO[i.prioridade]] },
  };
  function comparar(a, b) {
    const [x, y] = [a, b].map(ORDENS[V.ordem].ler);
    for (let k = 0; k < x.length; k += 1) if (x[k] !== y[k]) return x[k] < y[k] ? -1 : 1;
    return a.titulo.localeCompare(b.titulo, 'pt-BR');
  }
  const onde = (i) => i.q?.titulo || i.onde || 'Pessoal';
  function passa(i) {
    if (i.status === 'cancelado' || (F.minhas && i.com)) return false;
    if (F.tipo.size && !F.tipo.has(i.tipo)) return false;
    if (F.prioridade.size && !F.prioridade.has(i.prioridade || 'nenhuma')) return false;
    const termos = normal(F.busca).split(/\s+/).filter(Boolean);
    if (!termos.length) return true;
    const texto = normal([i.titulo, i.notas, i.codigo, i.com, onde(i), TIPOS[i.tipo].nome, PRIORIDADES[i.prioridade]?.nome].filter(Boolean).join(' '));
    return termos.every((termo) => texto.includes(termo));
  }
  const filtrando = () => Boolean(F.busca.trim() || F.tipo.size || F.prioridade.size);

  // ------------------------------------------------------------ gravação dos itens pessoais
  /* As mudanças vão uma de cada vez, na ordem. Sem conexão, ficam guardadas aqui e são enviadas de novo: repetir um envio
     não duplica nada. Se o servidor recusar, a tela volta ao que está gravado. */
  const espera = [];
  let gravando = false, semConexao = false, reler = false, nosQuadros = 0;
  function enviar(mudancas) {
    for (let k = 0; k < mudancas.length; k += POR_ENVIO) espera.push(mudancas.slice(k, k + POR_ENVIO));
    void esvaziar();
  }
  async function esvaziar() {
    if (gravando) return;
    gravando = true;
    while (espera.length) {
      try {
        await pedir(API, { itens: espera[0] });
        espera.shift();
        if (semConexao) { semConexao = false; avisar('Conexão de volta. Tudo foi salvo.'); }
      } catch (erro) {
        if (!erro.status || erro.status >= 500) {
          if (!semConexao) avisar('Sem conexão com o servidor. O que você mudou será salvo assim que ela voltar.', { erro: true });
          semConexao = true;
          setTimeout(esvaziar, 5000);
          break;
        }
        espera.length = 0;
        reler = true;
        avisar(erro.message, { erro: true });
      }
    }
    gravando = false;
    relerSePreciso();
  }
  /** Depois de uma recusa, volta ao que está gravado, sem atropelar o que ainda está sendo salvo. */
  function relerSePreciso() {
    if (!reler || gravando || espera.length || nosQuadros) return;
    reler = false;
    lerTudo().catch(() => {});
  }
  window.addEventListener('online', esvaziar);
  window.addEventListener('beforeunload', (e) => { if (semConexao || espera.length > 1) e.preventDefault(); });

  const parado = window.matchMedia('(prefers-reduced-motion: reduce)');
  const linhaDe = (i) => palco.querySelector(`[data-item="${CSS.escape(i.chave)}"]`);
  /** Quem foi concluído se despede antes de sair do grupo. */
  function mostrarMudanca(i, foco, sair) {
    const linha = sair && !parado.matches && linhaDe(i);
    if (!linha) { desenhar({ foco }); return; }
    linha.classList.add('is-feita');
    setTimeout(() => desenhar({ foco }), 420);
  }
  /** Muda itens pessoais: lista de [item, campos]. */
  function mudar(lista, { msg = '', foco, volta = true, sair = false } = {}) {
    const pares = lista.map(([i, campos]) => [atual(i), campos]);
    const antes = pares.map(([i, campos]) => [i, Object.fromEntries(Object.keys(campos).map((campo) => [campo, i[campo]]))]);
    for (const [i, campos] of pares) {
      if (campos.status === 'feito') i.anterior = i.status; // reabrir volta para onde estava
      Object.assign(i, campos);
    }
    enviar(pares.map(([i, campos]) => ({ id: i.id, ...campos })));
    mostrarMudanca(pares[0][0], foco, sair);
    if (msg) avisar(msg, volta ? { desfazer: () => mudar(antes, { msg: 'Alteração desfeita.', volta: false }) } : {});
  }
  function criar(campos, { msg, foco } = {}) {
    const i = { ...EM_BRANCO, id: crypto.randomUUID(), ...campos, origem: 'pessoal' };
    i.chave = chaveDe(i);
    E.itens.push(i);
    indice.set(i.chave, i);
    V.recolhidos[grupoDe(i)] = false;
    enviar([{ novo: true, ...Object.fromEntries(['id', ...CAMPOS].map((campo) => [campo, i[campo]])) }]);
    desenhar({ foco });
    avisar((msg || `Criado: ${i.titulo}${i.data ? `, ${quando(i)}` : ''}.`) + (passa(i) ? '' : ' Os filtros atuais escondem este item.'), { desfazer: () => excluir(i, false) });
    const linha = linhaDe(i);
    if (linha && !foco) linha.scrollIntoView({ block: 'nearest', behavior: parado.matches ? 'auto' : 'smooth' });
    linha?.classList.add('is-nova');
    return i;
  }
  function excluir(i, comVolta = true) {
    E.itens = E.itens.filter((x) => x.chave !== i.chave);
    indice.delete(i.chave);
    enviar([{ id: i.id, excluir: true }]);
    desenhar();
    avisar(comVolta ? `“${i.titulo}” foi excluído.` : 'Alteração desfeita.', comVolta ? { desfazer: () => criar(i, { msg: `“${i.titulo}” voltou para a lista.` }) } : {});
  }

  // ------------------------------------------------------------ gravação nas tarefas dos quadros
  let filaQuadros = Promise.resolve();
  /** Muda o status ou a prioridade de uma tarefa no próprio quadro. */
  function mudarNoQuadro(item, campo, valor, { msg = '', foco, volta = true, sair = false } = {}) {
    const i = atual(item), antes = i[campo], guardado = (v) => (campo === 'prioridade' ? NO_QUADRO[v] : v);
    if (campo === 'status' && valor === 'feito') i.anterior = antes;
    i[campo] = valor;
    mostrarMudanca(i, foco, sair);
    if (msg) avisar(msg, volta ? { desfazer: () => mudarNoQuadro(i, campo, antes, { msg: 'Alteração desfeita.', volta: false }) } : {});
    nosQuadros += 1;
    filaQuadros = filaQuadros.then(async () => {
      try {
        await pedir(i.q.operacoes, {
          operacao: crypto.randomUUID(),
          operacoes: [{ tipo: 'campo', tarefa: i.id, campo: campo === 'prioridade' ? i.q.prioridade.campo : campo, antes: guardado(antes), valor: guardado(valor) }],
        });
      } catch (erro) {
        i[campo] = antes;
        reler = true;
        desenhar();
        avisar(erro.status === 409 ? 'Outra pessoa mudou esta tarefa agora há pouco. Esta é a versão atual.' : erro.message, { erro: true });
      }
      nosQuadros -= 1;
      relerSePreciso();
    });
  }

  // ------------------------------------------------------------ mudanças que a tela faz
  const nomeStatus = (i, status = i.status) => (i.q ? i.q.status[status] : STATUS[status]);
  const nomePrioridade = (i, valor = i.prioridade) => (valor ? i.q?.prioridade?.nomes[valor] || PRIORIDADES[valor].nome : 'Sem prioridade');
  function mudarStatus(i, status, foco) {
    const op = { msg: status === 'feito' ? `“${i.titulo}” concluído.` : `${i.titulo}: ${nomeStatus(i, status).toLowerCase()}.`, foco, sair: status === 'feito' };
    if (pessoal(i)) mudar([[i, { status }]], op);
    else mudarNoQuadro(i, 'status', status, op);
  }
  function mudarPrioridade(i, prioridade, foco) {
    const op = { msg: `${i.titulo}: ${prioridade ? `prioridade ${nomePrioridade(i, prioridade).toLowerCase()}` : 'sem prioridade'}.`, foco };
    if (pessoal(i)) mudar([[i, { prioridade }]], op);
    else mudarNoQuadro(i, 'prioridade', prioridade, op);
  }
  function mudarDia(i, data, hora = i.hora, foco) {
    const campos = { data, hora: data ? hora : '' };
    if (campos.data === i.data && campos.hora === i.hora) return;
    mudar([[i, campos]], { msg: data ? `${i.titulo}: ${quando(campos)}.` : `${i.titulo} ficou sem data.`, foco });
  }
  const semPonto = (texto) => texto.replace(/[.,]/g, '').replace(/ de /g, ' ');
  function nomeDoDia(data) {
    if (data === E.hoje) return 'Hoje';
    if (data === D.somar(E.hoje, 1)) return 'Amanhã';
    if (data === D.somar(E.hoje, -1)) return 'Ontem';
    if (data > E.hoje && data <= faixa('proxima').ate) return semPonto(D.em(data).toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short' }));
    return D.curto(data, data.slice(0, 4) !== E.hoje.slice(0, 4));
  }
  const quando = ({ data, hora }) => `${nomeDoDia(data).toLowerCase()}${hora ? ` às ${hora}` : ''}`;
  /** "Reunião com fornecedor 14h" vira nome, tipo e horário. O horário vale só no fim do texto; "2h" sozinho é duração. */
  function lerTexto(texto, comHora) {
    let titulo = texto.trim().replace(/\s+/g, ' '), hora = '';
    const achado = comHora && titulo.match(/^(.*\S)\s+([01]?\d|2[0-3])(?:h([0-5]\d)?|:([0-5]\d))$/i);
    if (achado && (achado[4] || Number(achado[2]) >= 6)) {
      hora = `${achado[2].padStart(2, '0')}:${achado[3] || achado[4] || '00'}`;
      titulo = achado[1].replace(/[\s,–-]+(às|as)?$/i, '') || titulo;
    }
    const tipo = /^(reuni(ão|ao|ões|oes)|call)(?!\p{L})/iu.test(titulo) ? 'reuniao' : /^projeto(?!\p{L})/iu.test(titulo) ? 'projeto' : 'tarefa';
    return { titulo, tipo, hora };
  }

  // ------------------------------------------------------------ lista
  /** Célula que se clica para mudar. O leitor de tela ouve o nome do campo, o item e o valor. */
  const celula = (i, campo, rotulo, valor, miolo, extra = '') =>
    `<button type="button" class="td-cel td-cel--${campo}${extra}" data-td="${campo}" data-k="${campo}:${esc(i.chave)}" aria-haspopup="${campo === 'data' ? 'dialog' : 'menu'}" aria-expanded="false" aria-label="${rotulo} de ${esc(i.titulo)}: ${esc(valor)}. Alterar">${miolo}</button>`;
  const fixa = (campo, miolo, titulo = '') => `<span class="td-cel td-cel--${campo}"${titulo ? ` title="${esc(titulo)}"` : ''}>${miolo}</span>`;
  function linha(i) {
    const meu = pessoal(i), t = TIPOS[i.tipo], p = PRIORIDADES[i.prioridade], feito = i.status === 'feito', projeto = i.origem === 'projeto';
    const tipo = `<span class="td-tipo" style="--cor:${t.cor}" title="${t.nome}">${icone(t.desenho)}<span>${t.nome}</span></span>`;
    const etiqueta = p ? `<span class="td-cor" style="--cor:${p.cor}">${esc(nomePrioridade(i))}</span>` : '<span class="td-cor"></span>';
    const estado = `<span class="td-cor" style="--cor:var(--st-${i.status})">${esc(nomeStatus(i))}</span>`;
    const marca = feito ? '' : i.data < E.hoje ? ' is-atrasada' : i.data === E.hoje ? ' is-hoje' : '';
    const dia = i.data ? `<span class="td-dia${marca}">${esc(nomeDoDia(i.data))}${i.hora ? ` <b>${i.hora}</b>` : ''}</span>` : '<span class="td-vazio">Sem data</span>';
    const detalhe = [i.codigo, i.com].filter(Boolean).join(' · ');
    const nome = meu
      ? `<button type="button" class="td-titulo" data-td="abrir" data-k="abrir:${esc(i.chave)}" aria-haspopup="dialog" aria-expanded="false" title="${esc(i.titulo)}"><span>${esc(i.titulo)}</span>${i.notas ? `<i title="${esc(i.notas.slice(0, 300))}">${icone(DESENHOS.notas)}<span class="sr-only">Tem notas</span></i>` : ''}<em aria-hidden="true">Abrir</em></button>`
      : `<a class="td-titulo" href="${esc(i.url)}" draggable="false" data-k="abrir:${esc(i.chave)}" title="${esc(i.titulo)}"><span>${esc(i.titulo)}</span>${detalhe ? `<small>${esc(detalhe)}</small>` : ''}<em aria-hidden="true">Abrir</em></a>`;
    return `<li class="td-linha${feito ? ' is-concluida' : ''}${meu ? ' is-minha' : ''}" data-item="${esc(i.chave)}">
      ${projeto ? fixa('check', '') : `<button type="button" class="td-cel td-cel--check" role="checkbox" aria-checked="${feito}" data-td="concluir" data-k="concluir:${esc(i.chave)}" aria-label="Concluir ${esc(i.titulo)}" title="${feito ? 'Reabrir' : 'Concluir'}"><i>${icone(DESENHOS.certo)}</i></button>`}
      <div class="td-nome">${nome}</div>
      ${meu ? celula(i, 'tipo', 'Tipo', t.nome, tipo) : fixa('tipo', tipo)}
      ${meu || i.q?.prioridade ? celula(i, 'prioridade', 'Prioridade', nomePrioridade(i), etiqueta, p ? '' : ' is-vazia') : fixa('prioridade', p ? etiqueta : '<span class="td-vazio">–</span>', p ? '' : 'Este quadro não tem coluna de prioridade')}
      ${projeto ? fixa('status', estado) : celula(i, 'status', 'Status', nomeStatus(i), estado)}
      ${meu ? celula(i, 'data', 'Dia', i.data ? quando(i) : 'sem data', dia) : fixa('data', dia, projeto ? DO_PROJETO : DO_QUADRO)}
      ${fixa('onde', i.q ? `<a href="${esc(i.q.url)}" draggable="false">${esc(i.q.titulo)}</a>` : meu ? `<span class="td-vazio">${icone(DESENHOS.cadeado)}Pessoal</span>` : `<span>${esc(i.onde)}</span>`, i.q ? `${i.q.titulo} · ${i.q.equipe}` : '')}
      <button type="button" class="td-cel td-cel--mais" data-td="opcoes" data-k="opcoes:${esc(i.chave)}" aria-haspopup="menu" aria-expanded="false" aria-label="Opções de ${esc(i.titulo)}">${icone(DESENHOS.pontos)}</button></li>`;
  }
  /** Quanto do grupo está em cada etiqueta, como no rodapé das colunas do quadro. */
  function bateria(itens, ler, partes) {
    const contagem = partes.map(([id, nome, cor]) => [itens.filter((i) => ler(i) === id).length, nome, cor]).filter(([n]) => n);
    const texto = contagem.map(([n, nome]) => `${nome}: ${n}`).join(', ');
    return `<span class="td-bateria" role="img" aria-label="${esc(texto)}" title="${esc(texto)}">${contagem.map(([n, , cor]) => `<i style="flex:${n};background:${cor}"></i>`).join('')}</span>`;
  }
  const PARTES_PRIORIDADE = [...Object.entries(PRIORIDADES).map(([id, p]) => [id, p.nome, p.cor]), ['', 'Sem prioridade', '#dcdfec']];
  const PARTES_STATUS = Object.entries({ feito: 'Feito', aprovacao: 'Em aprovação', verificacao: 'Em verificação', andamento: 'Em andamento', correcao: 'Em correção', parado: 'Parado', nao: 'Não iniciado' })
    .map(([id, nome]) => [id, nome, `var(--st-${id})`]);
  function htmlGrupo({ chave, nome, cor, de, ate, itens }) {
    const fechado = !filtrando() && V.recolhidos[chave] === true, minhas = itens.filter(pessoal).length;
    const periodo = ['hoje', 'amanha'].includes(chave) ? D.longo(de) : ['semana', 'proxima'].includes(chave) ? D.periodo(de, ate) : chave === 'concluidas' ? 'nos últimos 30 dias' : '';
    const visiveis = inteiros.has(chave) ? itens : itens.slice(0, POR_GRUPO);
    const cria = !filtrando() && !['atrasadas', 'concluidas'].includes(chave);
    return `<section class="td-grupo${fechado ? ' is-fechado' : ''}" data-grupo="${chave}" style="--g:${cor}" aria-labelledby="td-g-${chave}">
      <header><h2 id="td-g-${chave}"><button type="button" data-td="recolher" data-k="recolher:${chave}" aria-expanded="${!fechado}">${icone(DESENHOS.seta)}${nome}</button></h2>
        <span class="td-conta">${[itens.length ? plural(itens.length, 'item', 'itens') : 'nenhum item', periodo].filter(Boolean).map(esc).join(' · ')}</span>
        ${chave === 'atrasadas' && minhas ? `<button type="button" class="orb-link" data-td="para-hoje" data-k="para-hoje">Passar ${minhas < itens.length ? `os meus (${minhas})` : minhas > 1 ? 'tudo' : 'o item'} para hoje</button>` : ''}</header>
      ${fechado ? '' : `<div class="td-tabela">
        ${itens.length ? `<div class="td-cab" aria-hidden="true"><span></span><span>Item</span><span>Tipo</span><span>Prioridade</span><span>Status</span><span>Dia</span><span>Onde está</span><span></span></div>
        <ul>${visiveis.map(linha).join('')}</ul>` : chave === 'hoje' ? '<p class="td-nada">Nada para hoje ainda. Escreva abaixo o que precisa fazer e tecle Enter.</p>' : ''}
        ${itens.length > visiveis.length ? `<button type="button" class="td-todos" data-td="todos" data-k="todos:${chave}">Mostrar mais ${itens.length - visiveis.length}</button>` : ''}
        ${cria ? `<label class="td-novo"><span class="sr-only">Adicionar em ${nome}</span><input type="text" data-novo="${chave}" data-k="novo:${chave}" maxlength="200" value="${esc(rascunhos[chave] || '')}" placeholder="${chave === 'hoje' ? '+ Adicionar (exemplo: Reunião de projeto 14h)' : '+ Adicionar'}" autocomplete="off" enterkeyhint="done"></label>` : ''}</div>
        ${itens.length > 1 ? `<div class="td-soma"><span></span><span></span><span></span>${bateria(itens, (i) => i.prioridade, PARTES_PRIORIDADE)}${bateria(itens, (i) => i.status, PARTES_STATUS)}</div>` : ''}`}
    </section>`;
  }
  function htmlLista() {
    const grupos = new Map([...E.faixas, CONCLUIDAS].map((g) => [g.chave, { ...g, itens: [] }]));
    for (const i of indice.values()) if (passa(i)) grupos.get(grupoDe(i)).itens.push(i);
    const visiveis = [...grupos.values()].filter((g) => g.itens.length || (!filtrando() && !['atrasadas', 'concluidas'].includes(g.chave)));
    if (!visiveis.length) return '<div class="td-recado"><strong>Nada encontrado com estes filtros</strong><button type="button" class="orb-link" data-td="limpar">Limpar filtros</button></div>';
    for (const g of visiveis) g.itens.sort(comparar);
    return `<div class="td-lista">${visiveis.map(htmlGrupo).join('')}</div>`;
  }

  // ------------------------------------------------------------ popovers presos à lista
  let preso = null;
  /** A lista pode ser refeita com o popover aberto: ele passa para o mesmo botão, já redesenhado (ver desenhar). */
  function abrir(b, op) {
    preso = popover(b, op);
    return preso;
  }
  function abrirPop(b, { rotulo, classe, focar, html, aoAcao }) {
    const pop = abrir(b, { rotulo, classe, html });
    if (!pop) return null;
    if (aoAcao) pop.el.addEventListener('click', (e) => { const alvo = e.target.closest('[data-op]'); if (alvo) aoAcao(alvo.dataset.op, alvo); });
    if (focar) pop.el.querySelector(focar)?.focus({ preventScroll: true });
    return pop.el;
  }

  // ------------------------------------------------------------ calendário
  const CALENDARIO = 'meu';
  const calendario = window.criarCalendario({
    raiz: palco, esc, feriado: () => '', hoje: () => E.hoje, desenhar: (op) => desenhar(op), abrirPop, fecharPop: fecharPopover, avisar: (texto) => avisar(texto),
    abrir: (chave, b) => abrirItem(indice.get(chave), b),
    mover: (chave, inicio, _fim, foco) => mudarDia(indice.get(chave), inicio, undefined, foco),
    criar: (dia, b) => abrirFicha(b, null, dia),
  });
  function htmlCalendario() {
    const eventos = [], soltos = [];
    for (const i of indice.values()) {
      if (!passa(i) || (!i.data && (!pessoal(i) || i.status === 'feito'))) continue;
      const p = PRIORIDADES[i.prioridade];
      (i.data ? eventos : soltos).push({
        id: i.chave, nome: [i.hora, i.titulo].filter(Boolean).join(' '), inicio: i.data, fim: i.data, cor: TIPOS[i.tipo].cor,
        detalhe: [TIPOS[i.tipo].nome, p && `prioridade ${nomePrioridade(i).toLowerCase()}`, !pessoal(i) && onde(i)].filter(Boolean).join(' · '),
        extra: p ? `<i class="td-marca" style="--cor:${p.cor}"></i>` : '', fixo: pessoal(i) ? '' : i.q ? DO_QUADRO : DO_PROJETO, riscado: i.status === 'feito',
      });
    }
    const legenda = (lista, classe) => Object.values(lista).map((x) => `<span><i class="${classe}" style="--cor:${x.cor}"></i>${x.nome}</span>`).join('');
    return `${calendario.html(CALENDARIO, { eventos, soltos, cria: true })}<div class="td-legenda">${legenda(TIPOS, 'orb-cor')}${legenda(PRIORIDADES, 'td-marca')}</div>`;
  }

  // ------------------------------------------------------------ desenho
  function desenhar({ foco } = {}) {
    const ativo = document.activeElement, dentro = palco.contains(ativo);
    const k = foco === undefined && dentro ? ativo.getAttribute('data-k') : foco;
    const cursor = dentro && ativo.matches('[data-novo]') ? ativo.selectionStart : null;
    const rolagens = [...palco.querySelectorAll('[data-rolagem-m]')].map((el) => [el.dataset.rolagemM, el.scrollLeft]);
    const porChave = (chave) => palco.querySelector(`[data-k="${CSS.escape(chave)}"]`);
    palco.innerHTML = V.visao === 'calendario' ? htmlCalendario() : htmlLista();
    for (const [nome, x] of rolagens) { const el = palco.querySelector(`[data-rolagem-m="${CSS.escape(nome)}"]`); if (el) el.scrollLeft = x; }
    if (V.visao === 'calendario') V.modo = calendario.ver(CALENDARIO).modo;
    guardar();
    pintarBarra();
    const el = k && porChave(k);
    el?.focus({ preventScroll: true });
    if (el && cursor !== null && el.matches('[data-novo]')) el.setSelectionRange(cursor, cursor);
    if (preso?.el.isConnected && !preso.gatilho.isConnected) {
      const dono = porChave(preso.gatilho.dataset.k || '');
      if (dono) { preso.gatilho = dono; dono.setAttribute('aria-expanded', 'true'); }
    }
  }
  function pintarBarra() {
    const nomes = { tipo: ['Tipo', TIPOS], prioridade: ['Prioridade', { ...PRIORIDADES, nenhuma: { nome: 'Sem prioridade' } }] };
    for (const [campo, [rotulo, opcoes]] of Object.entries(nomes)) {
      const b = barra.querySelector(`[data-td="filtro-${campo}"]`), marcados = [...F[campo]];
      b.classList.toggle('is-ativo', marcados.length > 0);
      b.querySelector('span').textContent = !marcados.length ? rotulo : marcados.length === 1 ? `${rotulo}: ${opcoes[marcados[0]].nome}` : `${rotulo} (${marcados.length})`;
    }
    const seguidos = E.quadros.filter((q) => q.acompanhado).length, quadros = barra.querySelector('[data-td="quadros"]'), minhas = barra.querySelector('[data-td="minhas"]');
    const ordenar = barra.querySelector('[data-td="ordenar"]');
    quadros.hidden = !E.quadros.length;
    quadros.classList.toggle('is-ativo', seguidos > 0);
    quadros.querySelector('span').textContent = seguidos ? `Acompanhando ${plural(seguidos, 'quadro', 'quadros')}` : 'Acompanhar quadros';
    minhas.hidden = !seguidos;
    minhas.setAttribute('aria-pressed', String(F.minhas));
    ordenar.hidden = V.visao === 'calendario';
    ordenar.querySelector('span').textContent = `Ordenar: ${ORDENS[V.ordem].nome.toLowerCase()}`;
    barra.querySelector('[data-td="limpar"]').hidden = !filtrando();
    barra.querySelector('[data-info]').textContent = filtrando() ? plural([...indice.values()].filter(passa).length, 'item encontrado', 'itens encontrados') : '';
    for (const b of abas.children) b.setAttribute('aria-selected', String(b.dataset.visao === V.visao));
    convite.hidden = situacao() !== 'default' || preferencias().dispensou === true;
  }
  function limparFiltros() {
    Object.assign(F, { busca: '', tipo: new Set(), prioridade: new Set() });
    campoBusca.value = '';
    desenhar();
    campoBusca.focus();
  }

  // ------------------------------------------------------------ escolhas nas células
  /** Etiquetas coloridas num menu, como nas células do quadro: [id, nome, cor]. */
  function etiquetas(b, rotulo, opcoes, marcada, aoEscolher) {
    const pop = abrir(b, {
      papel: 'menu', classe: 'td-etiquetas', rotulo,
      html: opcoes.map(([id, nome, cor]) => `<button type="button" role="menuitemradio" aria-checked="${id === marcada}" data-id="${id}"${cor ? ` style="--cor:${cor}"` : ' class="is-vazia"'}>${esc(nome)}</button>`).join(''),
    });
    pop?.el.addEventListener('click', (e) => {
      const x = e.target.closest('[data-id]');
      if (!x) return;
      pop.fechar(true);
      if (x.dataset.id !== marcada) aoEscolher(x.dataset.id);
    });
  }
  const opcoesTipo = Object.entries(TIPOS).map(([id, t]) => [id, t.nome, t.cor]);
  const opcoesPrioridade = (i) => [...Object.entries(PRIORIDADES).map(([id, p]) => [id, nomePrioridade(i, id), p.cor]), ['', 'Sem prioridade', '']];
  /** Cancelar uma tarefa com subitens cancela o que está dentro dela: isso se decide no quadro. */
  const opcoesStatus = (i) => Object.entries(i.q?.status || STATUS).filter(([id]) => id !== 'cancelado' || !i.pacote).map(([id, nome]) => [id, nome, `var(--st-${id})`]);
  function escolherDia(b, i) {
    if (b.getAttribute('aria-expanded') === 'true') { fecharPopover(true); return; }
    let hora = null;
    window.calendarioItem(b, i.data, null, (data) => mudarDia(i, data, hora.value, b.dataset.k), (alvo, op) => {
      const el = abrirPop(alvo, op);
      el.querySelector('.qi-datas').insertAdjacentHTML('beforeend', `<input type="time" value="${i.hora}" aria-label="Horário (opcional)" title="Horário (opcional)">`);
      hora = el.querySelector('input[type=time]');
      return el;
    }, fecharPopover, '', 'Dia e horário');
  }
  /** Os dias mais usados, com o nome de cada um. */
  const diasRapidos = () => ['hoje', 'amanha', 'semana', 'proxima'].map(faixa).filter(Boolean).map((g) => [g.cair, nomeDoDia(g.cair)]);
  function abrirOpcoes(b, i) {
    const item = (op, nome, extra = '') => `<button type="button" role="menuitem" data-op="${op}"${extra}>${esc(nome)}</button>`;
    const dias = !pessoal(i) || i.status === 'feito' ? '' : diasRapidos().filter(([dia]) => dia !== i.data).map(([dia, nome]) => item('dia', `Passar para ${nome.toLowerCase()}`, ` data-dia="${dia}"`)).join('') + (i.data ? item('dia', 'Tirar a data', ' data-dia=""') : '');
    const pop = abrir(b, {
      papel: 'menu', classe: 'td-menu', rotulo: `Opções de ${i.titulo}`, alinhar: 'fim',
      html: pessoal(i) ? `${item('abrir', 'Abrir')}${dias ? `<hr>${dias}` : ''}<hr>${item('duplicar', 'Duplicar')}${item('excluir', 'Excluir', ' class="is-perigo"')}`
        : item('abrir', i.q ? 'Abrir no quadro' : 'Abrir o projeto') + item('aba', 'Abrir em outra aba'),
    });
    pop?.el.addEventListener('click', (e) => {
      const x = e.target.closest('[data-op]');
      if (!x) return;
      const { op, dia } = x.dataset;
      pop.fechar(op !== 'abrir');
      if (op === 'dia') mudarDia(i, dia);
      else if (op === 'excluir') excluir(i);
      else if (op === 'duplicar') criar({ ...Object.fromEntries(CAMPOS.map((campo) => [campo, i[campo]])), status: 'nao' }, { msg: `“${i.titulo}” duplicado.` });
      else if (op === 'aba') window.open(i.url, '_blank', 'noopener');
      else abrirItem(i, palco.querySelector(`[data-k="abrir:${CSS.escape(i.chave)}"]`) || b);
    });
  }
  function abrirItem(i, b) {
    if (pessoal(i)) abrirFicha(b, i);
    else location.assign(i.url);
  }

  // ------------------------------------------------------------ ficha: criar e editar com tudo à vista
  /** Num item que já existe, cada escolha vale na hora; num novo, tudo é gravado ao criar. */
  function abrirFicha(b, item, dia = E.hoje) {
    const novo = item ? null : { ...EM_BRANCO, data: dia }, r = () => novo || atual(item);
    const opcao = (campo, id, miolo, cor = '') => `<button type="button" data-campo="${campo}" data-id="${id}" aria-pressed="false"${cor ? ` style="--cor:${cor}"` : ''}>${miolo}</button>`;
    const lista = (rotulo, classe, miolo) => `<div class="td-ficha__campo"><span>${rotulo}</span><div class="td-chips ${classe}" role="group" aria-label="${rotulo}">${miolo}</div></div>`;
    const pop = abrir(b, {
      classe: 'td-ficha', rotulo: item ? item.titulo : 'Criar item', aoFechar: () => { if (item) gravarTextos(); },
      html: `<form><header><strong>${item ? 'Item do meu To Do' : 'Criar item'}</strong><button type="button" data-fechar aria-label="Fechar" title="Fechar">×</button></header>
        <textarea name="titulo" rows="1" maxlength="200" placeholder="O que precisa ser feito?" aria-label="Nome do item"${item ? '' : ' autofocus'}>${esc(r().titulo)}</textarea>
        ${lista('Tipo', '', Object.entries(TIPOS).map(([id, t]) => opcao('tipo', id, icone(t.desenho) + t.nome, t.cor)).join(''))}
        ${lista('Prioridade', 'is-cor', Object.entries(PRIORIDADES).map(([id, p]) => opcao('prioridade', id, p.nome, p.cor)).join(''))}
        ${item ? lista('Status', 'is-cor', Object.entries(STATUS).map(([id, nome]) => opcao('status', id, nome, `var(--st-${id})`)).join('')) : ''}
        ${lista('Dia', '', [...diasRapidos(), ['', 'Sem data']].map(([data, nome]) => opcao('data', data, esc(nome))).join('') +
          '<input type="date" name="data" min="1900-01-01" max="9999-12-31" aria-label="Outro dia" title="Outro dia"><input type="time" name="hora" aria-label="Horário (opcional)" title="Horário (opcional)">')}
        <label class="td-ficha__campo"><span>Notas</span><textarea name="notas" rows="3" maxlength="2000" placeholder="Pauta, endereço, links, detalhes…">${esc(r().notas)}</textarea></label>
        <footer>${item ? '<button type="button" class="orb-link orb-link--perigo" data-excluir>Excluir</button><button class="orb-botao">Pronto</button>' : '<button type="button" class="orb-botao orb-botao--secundario" data-fechar>Cancelar</button><button class="orb-botao">Criar</button>'}</footer></form>`,
    });
    if (!pop) return;
    const form = pop.el.querySelector('form'), { titulo, data, hora, notas } = form.elements;
    let relogio = 0;
    function crescer() { titulo.style.height = 'auto'; titulo.style.height = `${titulo.scrollHeight + 2}px`; }
    function pintar() {
      const agora = r();
      for (const x of form.querySelectorAll('[data-campo]')) x.setAttribute('aria-pressed', String(agora[x.dataset.campo] === x.dataset.id));
      if (data.value !== agora.data) data.value = agora.data;
      if (hora.value !== agora.hora) hora.value = agora.hora;
      hora.disabled = !agora.data;
    }
    function mudou(campos) {
      const antes = r(), diferentes = Object.fromEntries(Object.entries(campos).filter(([campo, valor]) => valor !== antes[campo]));
      if (Object.keys(diferentes).length) {
        if (item) mudar([[item, diferentes]]);
        else Object.assign(novo, diferentes);
      }
      pintar();
    }
    const escrito = () => ({ titulo: titulo.value.trim().replace(/\s+/g, ' '), notas: notas.value.trim(), hora: r().data ? hora.value : '' });
    function gravarTextos() {
      const textos = escrito();
      if (indice.has(item.chave)) mudou({ ...textos, titulo: textos.titulo || r().titulo });
    }
    pintar();
    crescer();
    form.addEventListener('input', (e) => {
      if (e.target === titulo) crescer();
      else if (e.target === hora && item) {
        clearTimeout(relogio);
        relogio = setTimeout(() => { if (!hora.validity.badInput) gravarTextos(); }, 600);
      }
    });
    form.addEventListener('change', (e) => {
      if (e.target === data) { if (data.value ? data.validity.valid : !data.validity.badInput) mudou({ data: data.value, hora: data.value ? hora.value : '' }); }
      else if (item && [titulo, notas].includes(e.target)) gravarTextos();
    });
    form.addEventListener('click', (e) => {
      const x = e.target.closest('[data-campo]');
      if (x) {
        const { campo, id } = x.dataset;
        if (campo === 'data') mudou({ data: id, hora: id ? hora.value : '' });
        else mudou({ [campo]: campo === 'prioridade' && r().prioridade === id ? '' : id }); // clicar de novo tira a prioridade
      } else if (e.target.closest('[data-fechar]')) pop.fechar(true);
      else if (e.target.closest('[data-excluir]')) { pop.fechar(true); excluir(atual(item)); }
    });
    titulo.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!item && !titulo.value.trim()) { titulo.focus(); avisar('Escreva o que precisa ser feito.', { erro: true }); return; }
      const textos = escrito();
      pop.fechar(true);
      if (!item) criar({ ...novo, ...textos });
    });
  }

  // ------------------------------------------------------------ aviso diário
  function abrirAvisos(b) {
    const pop = popover(b, { classe: 'td-avisos', rotulo: 'Aviso diário', alinhar: 'fim' });
    if (!pop) return;
    const chave = (id, nome, nota, marcada, desativada = false) => `<div><button type="button" role="switch" data-aviso="${id}" aria-checked="${marcada}"${desativada ? ' disabled' : ''}><i></i>${nome}</button><small>${nota}</small></div>`;
    function pintar() {
      const s = situacao(), foco = pop.el.contains(document.activeElement) && document.activeElement.dataset.aviso;
      const nota = s === 'denied' ? 'Está bloqueada neste navegador. Para liberar, clique no ícone ao lado do endereço do site.'
        : s === 'sem' ? 'Este navegador não oferece notificações aqui.' : 'O mesmo resumo chega como notificação do computador ou do celular. Vale para este navegador.';
      pop.el.innerHTML = `<strong>Aviso diário</strong>
        ${chave('resumo', 'Mostrar o resumo ao entrar', 'Na primeira visita do dia, uma janela com hoje, amanhã e a semana.', preferencias().resumo !== false)}
        ${chave('navegador', 'Notificação do navegador', nota, ligada(), ['denied', 'sem'].includes(s))}
        <button type="button" class="orb-link" data-aviso="ver">Ver o resumo de hoje</button>`;
      if (foco) pop.el.querySelector(`[data-aviso="${foco}"]`).focus();
    }
    pintar();
    pop.el.addEventListener('click', async (e) => {
      const qual = e.target.closest('[data-aviso]')?.dataset.aviso;
      if (!qual) return;
      if (qual === 'ver') {
        pop.fechar(true);
        await mostrar().catch((erro) => avisar(erro.message, { erro: true }));
        return;
      }
      if (qual === 'resumo') guardarAviso({ resumo: preferencias().resumo === false });
      else if (situacao() === 'granted') guardarAviso({ navegador: !ligada() });
      else await permitir();
      pintar();
      pintarBarra();
    });
  }

  // ------------------------------------------------------------ barra de filtros
  const quadradinho = (cor) => `<i class="orb-cor" style="--cor:${cor}" aria-hidden="true"></i>`;
  const paraEscolher = (lista) => Object.entries(lista).map(([id, { nome, cor }]) => ({ id, nome, sinal: quadradinho(cor) }));
  function filtrar(b, campo, rotulo, itens) {
    escolher(b, { rotulo, itens, marcadas: F[campo], aoMudar: (marcas) => { F[campo] = marcas; desenhar(); } });
  }
  function abrirQuadros(b) {
    const variasEquipes = new Set(E.quadros.map((q) => q.equipe)).size > 1;
    const pop = escolher(b, {
      rotulo: 'Acompanhar quadros', marcadas: E.quadros.filter((q) => q.acompanhado).map((q) => q.id), aoMudar: acompanhar,
      itens: E.quadros.map((q) => ({ id: q.id, nome: q.titulo, nota: variasEquipes ? q.equipe : '' })),
    });
    pop?.el.querySelector('header').insertAdjacentHTML('afterend', '<p class="td-explica">As tarefas que estão com você já aparecem aqui. Marque um quadro para ver também as das outras pessoas, com os prazos. Só você vê esta escolha.</p>');
  }
  let filaSeguir = Promise.resolve(), vezSeguir = 0;
  function acompanhar(marcas) {
    const vez = vezSeguir += 1;
    for (const q of E.quadros) q.acompanhado = marcas.has(q.id);
    pintarBarra();
    filaSeguir = filaSeguir.then(async () => {
      if (vez !== vezSeguir) return; // já há uma escolha mais nova na fila
      try {
        const dados = await pedir(API, { acompanhar: [...marcas] });
        if (vez !== vezSeguir) return;
        if (gravando || espera.length || nosQuadros) { reler = true; return; }
        receber(dados);
        desenhar();
      } catch (erro) {
        avisar(erro.message, { erro: true });
        await lerTudo().catch(() => {});
      }
    });
  }

  // ------------------------------------------------------------ cliques e teclado
  raiz.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-td]');
    if (!b) {
      const parada = !e.target.closest('a') && e.target.closest('span.td-cel[title]'); // não muda aqui: diz o porquê
      if (parada && !parada.matches('.td-cel--onde')) avisar(parada.title);
      return;
    }
    const { td, k } = b.dataset, linhaAtual = b.closest('[data-item]'), i = indice.get(linhaAtual?.dataset.item), grupo = b.closest('[data-grupo]')?.dataset.grupo;
    if (td === 'concluir') {
      // no teclado, o foco segue para o próximo item da lista
      const vizinho = (linhaAtual.nextElementSibling || linhaAtual.previousElementSibling)?.querySelector('[data-td="concluir"]')?.dataset.k || `recolher:${grupo}`;
      mudarStatus(i, i.status === 'feito' ? i.anterior || 'nao' : 'feito', e.detail ? null : vizinho);
    } else if (td === 'abrir') abrirFicha(b, i);
    else if (td === 'tipo') etiquetas(b, 'Tipo', opcoesTipo, i.tipo, (tipo) => mudar([[i, { tipo }]], { msg: `${i.titulo}: ${TIPOS[tipo].nome.toLowerCase()}.`, foco: k }));
    else if (td === 'prioridade') etiquetas(b, 'Prioridade', opcoesPrioridade(i), i.prioridade, (valor) => mudarPrioridade(i, valor, k));
    else if (td === 'status') etiquetas(b, 'Status', opcoesStatus(i), i.status, (valor) => mudarStatus(i, valor, k));
    else if (td === 'data') escolherDia(b, i);
    else if (td === 'opcoes') abrirOpcoes(b, i);
    else if (td === 'recolher') { V.recolhidos[grupo] = V.recolhidos[grupo] !== true; desenhar(); }
    else if (td === 'todos') { inteiros.add(grupo); desenhar({ foco: null }); }
    else if (td === 'para-hoje') {
      const atrasados = [...indice.values()].filter((x) => pessoal(x) && passa(x) && grupoDe(x) === 'atrasadas');
      mudar(atrasados.map((x) => [x, { data: E.hoje }]), { msg: `${plural(atrasados.length, 'item passou', 'itens passaram')} para hoje.`, foco: 'recolher:hoje' });
    } else if (td === 'criar') abrirFicha(b, null, V.visao === 'calendario' ? calendario.ver(CALENDARIO).dia : E.hoje);
    else if (td === 'limpar') limparFiltros();
    else if (td === 'minhas') { F.minhas = !F.minhas; desenhar(); }
    else if (td === 'quadros') abrirQuadros(b);
    else if (td === 'ordenar') escolher(b, { rotulo: 'Ordenar por', unica: true, marcadas: [V.ordem], itens: Object.entries(ORDENS).map(([id, o]) => ({ id, nome: o.nome, nota: o.nota })), aoMudar: ([ordem]) => { V.ordem = ordem; desenhar(); } });
    else if (td === 'filtro-tipo') filtrar(b, 'tipo', 'Tipo', paraEscolher(TIPOS));
    else if (td === 'filtro-prioridade') filtrar(b, 'prioridade', 'Prioridade', paraEscolher({ ...PRIORIDADES, nenhuma: { nome: 'Sem prioridade', cor: '#dcdfec' } }));
    else if (td === 'avisos') abrirAvisos(b);
    else if (td === 'dispensar') { guardarAviso({ dispensou: true }); pintarBarra(); avisar('Tudo bem. Para ativar depois, use “Aviso diário”.'); }
    else if (td === 'permitir') {
      const resposta = await permitir();
      pintarBarra();
      if (resposta === 'granted') avisar('Pronto. Na primeira visita de cada dia, este navegador avisa.');
      else if (resposta === 'denied') avisar('O navegador bloqueou as notificações. Para liberar, clique no ícone ao lado do endereço do site.', { erro: true });
    }
  });
  // "+ Adicionar": Enter cria e o campo continua pronto para o próximo
  palco.addEventListener('input', (e) => { if (e.target.dataset.novo) rascunhos[e.target.dataset.novo] = e.target.value; });
  palco.addEventListener('keydown', (e) => {
    const { novo } = e.target.dataset;
    if (!novo || e.isComposing) return;
    if (e.key === 'Escape') { e.target.value = rascunhos[novo] = ''; return; }
    if (e.key !== 'Enter' || !e.target.value.trim()) return;
    e.preventDefault();
    const { cair } = faixa(novo);
    rascunhos[novo] = '';
    criar({ ...lerTexto(e.target.value, Boolean(cair)), data: cair }, { foco: `novo:${novo}` });
  });
  let relogioBusca = 0;
  campoBusca.addEventListener('input', () => {
    clearTimeout(relogioBusca);
    relogioBusca = setTimeout(() => { F.busca = campoBusca.value; desenhar(); }, 140);
  });
  campoBusca.addEventListener('keydown', (e) => { if (e.key === 'Escape' && campoBusca.value) { e.preventDefault(); campoBusca.value = ''; campoBusca.dispatchEvent(new Event('input')); } });
  function trocarVisao(visao) {
    fecharPopover();
    V.visao = visao;
    const url = new URL(location.href);
    if (visao === 'calendario') url.searchParams.set('visao', visao);
    else url.searchParams.delete('visao');
    history.replaceState(null, '', url);
    desenhar();
  }
  abas.addEventListener('click', (e) => { const b = e.target.closest('[data-visao]'); if (b) trocarVisao(b.dataset.visao); });
  abas.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    const outra = [...abas.children].find((b) => b !== e.target.closest('[data-visao]'));
    outra.focus();
    trocarVisao(outra.dataset.visao);
  });

  // ------------------------------------------------------------ arrastar a linha para outro dia
  const gesto = window.criarGesto(palco, {
    pegar(e) {
      const i = !e.target.closest('input') && indice.get(e.target.closest('[data-item]')?.dataset.item);
      return i ? { i } : null;
    },
    comecar(a) {
      if (!pessoal(a.i)) { avisar(a.i.q ? DO_QUADRO : DO_PROJETO); return false; }
      fecharPopover(false);
      return true;
    },
    seguir(a, dizer) {
      const sob = document.elementsFromPoint(a.x, a.y).find((el) => el.matches('[data-grupo]') && palco.contains(el))?.dataset.grupo;
      a.destino = sob && sob !== 'atrasadas' && sob !== grupoDe(a.i) ? sob : '';
      for (const el of palco.querySelectorAll('[data-grupo]')) el.classList.toggle('is-alvo', el.dataset.grupo === a.destino);
      linhaDe(a.i)?.classList.add('is-arrastando');
      const cair = a.destino && faixa(a.destino)?.cair;
      dizer(a.i.titulo, a.destino === 'concluidas' ? 'Concluir' : a.destino === 'sem' ? 'Tirar a data' : cair ? D.longo(cair) : 'Solte em outro grupo para mudar o dia');
    },
    soltar(a, valeu) {
      for (const el of palco.querySelectorAll('.is-alvo, .is-arrastando')) el.classList.remove('is-alvo', 'is-arrastando');
      if (!valeu || !a.destino) return;
      if (a.destino === 'concluidas') { mudarStatus(a.i, 'feito'); return; }
      const data = faixa(a.destino).cair, campos = { data, hora: data ? a.i.hora : '' };
      if (a.i.status === 'feito') campos.status = a.i.anterior || 'nao';
      mudar([[a.i, campos]], { msg: data ? `${a.i.titulo}: ${quando(campos)}.` : `${a.i.titulo} ficou sem data.` });
    },
  });

  // ------------------------------------------------------------ leitura
  async function lerTudo() {
    const dados = await pedir(API);
    if (gravando || espera.length || nosQuadros) return;
    receber(dados);
    desenhar();
  }
  /** Traz o que mudou nos quadros e em outros aparelhos, e refaz os grupos quando o dia vira. */
  async function conferir() {
    const virou = new Date().toLocaleDateString('sv-SE') !== E.hoje;
    if (document.hidden || (Date.now() - lidoEm < CONFERIR && !virou) || gravando || espera.length || nosQuadros) return;
    if (gesto.ativo() || calendario.arrastando() || rascunhos[document.activeElement?.dataset?.novo] || document.querySelector('.orb-pop, dialog[open]')) return;
    lidoEm = Date.now();
    await lerTudo().catch(() => {}); // sem conexão: tenta na próxima vez
  }
  setInterval(conferir, CONFERIR);
  document.addEventListener('visibilitychange', conferir);
  window.addEventListener('focus', conferir);

  // ------------------------------------------------------------ início
  receber(JSON.parse(document.getElementById('afazeres-dados').textContent));
  if (!ORDENS[V.ordem]) V.ordem = 'prioridade';
  calendario.ir(CALENDARIO, E.hoje, V.modo);
  const endereco = new URL(location.href), pedido = indice.get(`p:${endereco.searchParams.get('item')}`);
  if (endereco.searchParams.get('visao') === 'calendario') V.visao = 'calendario';
  else if (endereco.searchParams.has('item')) V.visao = 'lista';
  if (pedido) V.recolhidos[grupoDe(pedido)] = false;
  desenhar();
  if (endereco.searchParams.has('item')) {
    endereco.searchParams.delete('item');
    history.replaceState(null, '', endereco);
    const b = pedido && palco.querySelector(`[data-k="abrir:${CSS.escape(pedido.chave)}"]`);
    if (b) {
      b.scrollIntoView({ block: 'center', behavior: 'instant' });
      abrirFicha(b, pedido);
    } else avisar('Este item não está mais na sua lista.');
  }
})();
