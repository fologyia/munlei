/* Configuração compartilhada das colunas, abas e anexos do quadro. */
window.criarModulosQuadro = function (ctx) {
  'use strict';
  const {
    raiz,
    dados,
    ui,
    uid,
    esc,
    ico,
    ST,
    pessoa,
    tarefa,
    arquivos,
    abrirPop,
    fecharPop,
    render,
    salvar,
    anunciar,
    registrarDesfazer,
    trocarVisao,
  } = ctx;
  // recusas e explicações aparecem na tela, não só para leitores de tela
  const avisar = ctx.avisar || anunciar;
  const tipos = {
    status: ['Status', '≡', '#008d67'],
    lista: ['Lista suspensa', '▾', '#008d67'],
    texto: ['Texto', 'T', '#be8700'],
    prazo: ['Data', '▦', '#9552cb'],
    pessoa: ['Pessoas', '♙', '#298bb5'],
    numero: ['Números', '₁₂', '#bb8200'],
    arquivos: ['Arquivos', '▤', '#e36079'],
    doc: ['Documento', '▧', '#cb536c'],
    formula: ['Fórmula', 'ƒ', '#138883'],
    check: ['Confirmação', '✓', '#bf7700'],
    crono: ['Cronograma', '☰', '#8c52ba'],
    prioridade: ['Prioridade', '⚑', '#b78006'],
    link: ['Link', '↗', '#3371bc'],
    quadro: ['Conectar quadros', '⊞', '#7664ba'],
    info: ['Resumo de anexos', 'ⓘ', '#00848f'],
    previsto: ['% previsto', '◔', '#5b6b8c'],
    avanco: ['Avanço físico', '◔', '#00a36c'],
    desvio: ['Desvio do previsto', '±', '#b35f00'],
    peso: ['Peso', '⚖', '#7e5bd6'],
    folga: ['Caminho crítico', '⚑', '#d83a52'],
    hh: ['Horas planejadas', '◷', '#3371bc'],
    realizado: ['Horas apontadas', '◴', '#0f7f8c'],
    eap: ['Código EAP', '№', '#5b6b8c'],
    conclusao: ['Data de conclusão', '✔', '#037f4c'],
    farol: ['Farol de prazo', '◉', '#d83a52'],
    pendencias: ['Pendências', '⏸', '#d83a52'],
    reprogramacao: ['Reprogramações', '↻', '#b35f00'],
    depende: ['Depende de', '⇥', '#5559df'],
    longo: ['Texto longo', '¶', '#5267db'],
    tags: ['Tags', '#', '#9747ce'],
    semana: ['Semana', 'S', '#246ac4'],
    identificador: ['ID da tarefa', 'ID', '#008ba2'],
    sequencia: ['Numeração automática', '№', '#7356be'],
    progresso: ['Progresso por etapas', '◕', '#0a9466'],
    criacao: ['Criação', '+', '#138883'],
    atualizacao: ['Última atualização', '↻', '#4071ca'],
    espelho: ['Espelho', '◫', '#007ab4'],
    ...window.orbitaColunas.TIPOS,
    ...window.criarConexoes.TIPOS,
  };
  const F = window.orbitaFormulas, X = window.orbitaColunas;
  /* Colunas ligadas a campos próprios da tarefa (uma por quadro, id = tipo). */
  const CALCULADAS = ['identificador', 'sequencia', 'progresso', 'criacao', 'atualizacao', 'espelho'];
  const UNICAS = [...CALCULADAS, 'arquivos', 'previsto', 'avanco', 'desvio', 'peso', 'folga', 'hh', 'realizado', 'eap', 'conclusao', 'farol', 'pendencias', 'reprogramacao', 'depende'];
  /* Farol de prazo, calculado no servidor pela data de hoje: [rótulo no filtro, texto da célula, cor].
     A ordem é a da urgência e também a da ordenação da coluna. */
  const FAROL = {
    vencida: ['Vencida', (d) => `Vencida há ${d} d`, 'var(--s-stuck)'],
    vence: ['Vence em até 7 dias', (d) => (d === 0 ? 'Vence hoje' : d === 1 ? 'Vence amanhã' : `Vence em ${d} d`), '#ffcb00'],
    depois_prazo: ['Prevista depois do prazo', (d) => `Prazo +${d} d`, '#fdab3d'],
    no_prazo: ['No prazo', () => 'No prazo', 'var(--s-done)'],
    sem_data: ['Sem data', () => 'Sem data', '#e6e9ef'],
    entregue_atraso: ['Entregue com atraso', (d) => `Entregue +${d} d`, '#8c4a00'],
    entregue_prazo: ['Entregue no prazo', () => 'Entregue no prazo', '#037f4c'],
    entregue: ['Entregue, sem data para avaliar', () => 'Entregue', '#66707f'],
    cancelada: ['Cancelada', () => 'Cancelada', '#66707f'],
  };
  const plano = ctx.plano || { disponivel: false, estado: {} };
  /** Mesma regra do servidor: concluída = 100, não iniciada = 0, em andamento sem % = N/D. */
  const avancoProprio = (t) =>
    t.status === 'cancelado' ? null : t.status === 'feito' ? 100 : Number.isInteger(t.avanco) ? t.avanco : t.status === 'nao' ? 0 : null;
  /* Índice da hierarquia: vale até o próximo desenho da tabela ou o fim da tarefa atual do navegador. */
  let arvoreAtual = null;
  function arvore() {
    if (arvoreAtual) return arvoreAtual;
    const filhos = new Map(), codigos = new Map(), sequencia = new Map(), porGrupo = new Map();
    for (const t of dados().tarefas) {
      const mapa = t.pai ? filhos : porGrupo, chave = t.pai || t.grupo;
      if (!mapa.has(chave)) mapa.set(chave, []);
      mapa.get(chave).push(t);
    }
    // o código segue a ordem do quadro; serve só para leitura, nunca como identificador
    const numerar = (lista, prefixo) => (lista || []).forEach((t, i) => {
      sequencia.set(t.id, sequencia.size + 1);
      codigos.set(t.id, prefixo + (i + 1));
      numerar(filhos.get(t.id), `${prefixo}${i + 1}.`);
    });
    numerar(dados().grupos.flatMap((g) => porGrupo.get(g.id) || []), '');
    queueMicrotask(() => { arvoreAtual = null; });
    return (arvoreAtual = { filhos, codigos, sequencia });
  }
  const subitens = (t) => arvore().filhos.get(t.id) || [];
  const abaixo = (t) => subitens(t).flatMap((f) => [f, ...abaixo(f)]);
  const folhasDe = (t) => abaixo(t).filter((f) => !subitens(f).length && f.status !== 'cancelado');
  const eap = (t) => arvore().codigos.get(t.id) || '';
  /** Pacote (tarefa com subitens): o servidor consolida as folhas; na demonstração, média simples. */
  function pacoteDe(t) {
    if (plano.disponivel) return plano.estado.dados?.pacotes?.[t.id] || { valor: null, motivo: 'Calculando…' };
    const valores = folhasDe(t).map(avancoProprio);
    if (!valores.length) return { valor: null, motivo: 'Todos os subitens foram cancelados.' };
    return valores.includes(null)
      ? { valor: null, motivo: 'Há subitens em andamento sem % informado.' }
      : { valor: valores.reduce((a, v) => a + v, 0) / valores.length, base: 'simples' };
  }
  const avancoDe = (t) => {
    if (!subitens(t).length) return avancoProprio(t);
    const { valor } = pacoteDe(t);
    return valor == null ? null : Math.round(valor * 10) / 10;
  };
  /** Com subitens, as horas da tarefa são a soma das folhas. */
  const horasPlanejadas = (t) =>
    subitens(t).length ? folhasDe(t).reduce((a, f) => a + (f.hh || 0), 0) || null : t.hh ?? null;
  const horasApontadas = (t) => {
    const mapa = plano.estado.dados?.hh?.tarefas;
    return mapa ? [t, ...abaixo(t)].reduce((a, x) => a + (mapa[x.id] || 0), 0) : null;
  };
  const hora = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' h';
  const farolDe = (t) => plano.estado.dados?.farol?.[t.id] || null;
  /** Quanto deveria estar pronto hoje, pelas datas: { valor, inicio, fim, origem }. */
  const previstoDe = (t) => plano.estado.dados?.previstos?.[t.id] || null;
  const reprogramacoesDe = (t) => plano.estado.dados?.reprogramacoes?.tarefas?.[t.id] || null;
  const ligadoDe = (t) => (subitens(t).length ? null : plano.estado.dados?.ligados?.[t.id] || null);
  /** De quem a tarefa depende. O vínculo só existe no servidor; aqui ele chega com o planejamento. */
  const vinculosDe = (t) => (plano.estado.dados?.vinculos?.[t.id] || []).filter((v) => tarefa(v.id));
  const TIPOS_VINCULO = { TI: 'Começa após o término', II: 'Começa com o início', TT: 'Termina com o término', IT: 'Termina após o início' };
  const nomeVinculo = (v) => tarefa(v.id).nome + (v.tipo === 'TI' && !v.defasagem ? '' : ` (${v.tipo}${v.defasagem ? ` ${sinal(v.defasagem)}` : ''})`);
  const dataBR = (s) => (s ? s.split('-').reverse().join('/') : '—');
  const sinal = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)} d`;
  const noCpm = (t) => plano.estado.dados?.cpm?.tarefas?.[t.id];
  const vistas = {
    tabela: 'Tabela',
    gantt: 'Gantt',
    grafico: 'Gráfico',
    calendario: 'Calendário',
    kanban: 'Kanban',
    doc: 'Documento',
    galeria: 'Galeria de arquivos',
    formulario: 'Formulário',
    painel: 'Painel',
    saude: 'Avanço e saúde',
    curva: 'Curva S',
    farol: 'Farol de prazos',
  };
  /* Ícone e resumo de cada visualização no menu "+". */
  const SOBRE_VISTAS = {
    minhas: ['usuario', 'Cada pessoa vê só as tarefas dela'],
    tabela: ['tabela', 'Linhas e colunas para preencher'],
    gantt: ['gantt', 'Barras no tempo: arraste, estique e vincule'],
    grafico: ['grafico', 'Tarefas por status, pessoa e prazo'],
    calendario: ['calendario', 'Tarefas no mês: arraste para mudar o dia'],
    kanban: ['kanban', 'Cartões por status, prioridade ou responsável'],
    doc: ['documento', 'Texto livre junto do quadro'],
    galeria: ['galeria', 'Todos os anexos em um lugar'],
    formulario: ['formulario', 'Criar tarefas por um formulário'],
    painel: ['painel', 'Números e gráficos à sua escolha'],
    saude: ['saude', 'Avanço, desvio e caminho crítico'],
    curva: ['curva', 'Previsto e real acumulados'],
    farol: ['farol', 'O que venceu, o que vence e por quê'],
  };
  const painel = document.getElementById('qd-compartilhado');
  const quadros = JSON.parse(document.getElementById('qd-quadros')?.textContent || '[]').filter((q) => q.id !== painel?.dataset.quadro);
  const catalogo = (tipo, nome, id = uid('m')) => ({ id, tipo, nome });
  const EU = painel?.dataset.pessoa;
  /** Uma aba para todos: cada pessoa vê nela as próprias tarefas (regra "@eu" em regras-quadro.js e em orbita/ajustes.py). */
  const minhasTarefas = (id = 'minhas') => ({ ...catalogo('tabela', 'Tarefas atribuídas a mim', id), avancado: { modo: 'every', regras: [{ campo: 'pessoa', op: 'igual', valor: '@eu' }] } });
  function layout() {
    if (!dados().layout) {
      dados().layout = {
        colunas: ['pessoa', 'crono', 'status', 'prazo', 'arquivos'].map((tipo) =>
          catalogo(tipo, { pessoa: 'Responsável', prazo: 'Prazo' }[tipo] || tipos[tipo][0], tipo),
        ),
        abas: [catalogo('tabela', 'Quadro principal', 'tabela'), ...(EU ? [minhasTarefas()] : []), catalogo('kanban', 'Kanban', 'kanban')],
      };
    }
    return dados().layout;
  }
  function aba() {
    const atual = layout().abas.find((a) => a.id === ui.visao);
    if (atual) return atual;
    ui.visao = 'tabela';
    return layout().abas.find((a) => a.id === ui.visao);
  }
  const coluna = (id) => layout().colunas.find((c) => c.id === id);
  const valor = (c, t) => t.campos?.[c.id] || '';
  function concluir(foco) {
    fecharPop(false);
    salvar();
    render(foco ? { foco } : {});
  }
  const op = (id, nome, icone = 'mais') =>
    `<button type="button" class="qd-menu-item" role="menuitem" data-op="${esc(id)}">${ico(icone)}<span>${esc(nome)}</span></button>`;
  function menu(b, nome, itens, acao, classe = '') {
    abrirPop(b, {
      rotulo: nome,
      classe: `qd-pop--menu ${classe}`,
      html: itens.join(''),
      aoAcao: acao,
      alinhar: 'inicio',
    });
  }
  function formulario(b, nome, campos, enviar) {
    const el = abrirPop(b, {
      tipo: 'dialog',
      rotulo: nome,
      classe: 'qm-editor',
      focar: 'input,select,textarea',
      html: `<form class="qm-form"><strong>${esc(nome)}</strong>${campos}<button class="qd-btn qd-btn--primario">Salvar</button></form>`,
    });
    el.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      enviar(new FormData(e.target), e.target);
    };
    return el;
  }
  const entrada = (rotulo, nome, v = '', tipo = 'text', extra = '') =>
    `<label>${esc(rotulo)}<input name="${nome}" type="${tipo}" value="${esc(v)}" ${extra}></label>`;
  const area = (rotulo, nome, v, limite) =>
    `<label>${esc(rotulo)}<textarea name="${nome}" maxlength="${limite}" rows="5">${esc(v)}</textarea></label>`;
  const escolha = (rotulo, nome, itens, v, vazio = 'Selecionar…') =>
    `<label>${esc(rotulo)}<select name="${nome}"><option value="">${esc(vazio)}</option>${itens.map(([id, txt]) => `<option value="${esc(id)}"${v === id ? ' selected' : ''}>${esc(txt)}</option>`).join('')}</select></label>`;
  function inserir(lista, item, depois) {
    lista.splice(depois === null ? 0 : depois ? lista.indexOf(depois) + 1 : lista.length, 0, item);
  }
  /** Coluna que só algumas pessoas alteram, e esta não é uma delas (orbita/permissao_colunas.py). */
  const travada = (c) => !!c.editores && !ctx.podePlanejar && !c.editores.includes(EU);
  const SEM_RESTRICAO = ['arquivos', 'realizado', 'depende', 'peso', 'hh', 'folga', 'eap', 'farol', 'pendencias', 'previsto', 'desvio', 'reprogramacao', 'formula', 'info', 'botao',
    'reflexo', 'sequencia', 'progresso', 'espelho', 'criacao', 'atualizacao', 'votacao'];
  function quemEdita(b, c) {
    const pessoas = dados().pessoas.filter((p) => !p.sem_acesso);
    const el = formulario(b, 'Quem edita esta coluna', `<div class="cc-modo" role="radiogroup" aria-label="Quem edita">
      <label><input type="radio" name="modo" value="todos"${c.editores ? '' : ' checked'}> Todos que editam o quadro</label>
      <label><input type="radio" name="modo" value="alguns"${c.editores ? ' checked' : ''}> Só quem planeja e as pessoas marcadas</label></div>
      <div class="cc-quem" role="group" aria-label="Pessoas"${c.editores ? '' : ' hidden'}>${pessoas.map((p) => `<label><input type="checkbox" name="pessoa" value="${esc(p.id)}"${c.editores?.includes(p.id) ? ' checked' : ''}> ${esc(p.nome)}</label>`).join('')}</div>
      <p class="qm-nota">Os outros continuam vendo os valores. Automações também podem preencher a coluna.</p>`, (f) => {
      if (f.get('modo') === 'alguns') c.editores = f.getAll('pessoa').sort();
      else delete c.editores;
      concluir(b.dataset.k);
      anunciar(c.editores ? `${c.nome}: edição restrita.` : `${c.nome}: todos que editam o quadro podem alterar.`);
    });
    el.addEventListener('change', (e) => { if (e.target.name === 'modo') el.querySelector('.cc-quem').hidden = e.target.value === 'todos'; });
  }
  function botaoColuna(c, gid) {
    const estilo = cfg.hex(c.cor) ? ` style="box-shadow:inset 0 3px ${c.cor}"` : '';
    return `<button type="button" class="qm-cab" data-mod="coluna" data-id="${esc(c.id)}" data-k="col:${gid}:${esc(c.id)}" title="Opções da coluna ${esc(c.nome)}" aria-haspopup="menu" aria-label="Opções da coluna ${esc(c.nome)}"${c.descricao ? ` aria-description="${esc(c.descricao)}"` : ''}${estilo}><span>${esc(c.nome)}</span>${c.editores ? `<span class="qd-cadeado" role="img" aria-label="Edição restrita" title="Só algumas pessoas alteram esta coluna">${ico('cadeado')}</span>` : ''}${c.descricao ? `<span class="qm-info" data-mod="descricao" data-id="${esc(c.id)}" title="${esc(c.descricao)}">${ico('info')}</span>` : ''}<i aria-hidden="true">${ico('pontos')}</i></button>`;
  }
  /** O "i" do cabeçalho: mostra a descrição e, a quem edita, o caminho para mudá-la. */
  function verDescricao(b, c) {
    const el = abrirPop(b, {
      tipo: 'dialog', rotulo: `Descrição da coluna ${c.nome}`, classe: 'qm-descricao', focar: 'button',
      html: `<strong>Descrição da coluna</strong><p tabindex="0">${esc(c.descricao)}</p>${raiz.classList.contains('is-leitura') ? '' : '<button type="button" class="qd-link" data-op="editar">Editar descrição</button>'}`,
      aoAcao: () => editarDescricao(b, c),
    });
    return el;
  }
  function editarDescricao(b, c) {
    formulario(b, c.descricao ? 'Editar descrição da coluna' : 'Adicionar descrição da coluna',
      `<label>O que esta coluna significa<textarea name="descricao" rows="4" maxlength="1000" placeholder="Ex.: data combinada com o cliente. Não muda quando o cronograma é reprogramado.">${esc(c.descricao || '')}</textarea></label>
      <p class="qm-nota">Aparece para todos no ⓘ ao lado do nome da coluna.</p>`, (f) => {
        guardarDescricao(c, f.get('descricao'));
        concluir(b.dataset.k);
      });
  }
  function guardarDescricao(c, texto) {
    const limpo = texto.replace(/\r\n?/g, '\n').trim();
    if (limpo) c.descricao = limpo; else delete c.descricao;
  }
  const alcaLargura = id => `<span class="qd-redim" data-redim="${esc(id)}" title="Arraste para mudar a largura. Dois cliques ajustam ao conteúdo." aria-hidden="true"></span>`;
  function cabecalho(c, gid, sub = false) {
    if (c.plano && !sub) return `<th scope="col" class="qd-cab-col qd-cab-plano">${botaoColuna(c, gid)}</th>`;
    return `<th scope="col" class="qd-cab-col" draggable="true" data-arrastar="${sub ? 'subcoluna' : 'coluna'}" data-chave="${esc(c.id)}"${sub ? ` data-subcampo="${esc(c.id)}"` : ''}>${botaoColuna(c, gid)}${alcaLargura(c.id)}</th>`;
  }
  let ultimasAbas;
  function abas() {
    const barra = raiz.querySelector('.qd-abas');
    const atual = aba();
    const html =
      layout()
        .abas.map((a) => {
          const painel = ['tabela', 'kanban'].includes(a.tipo) ? a.tipo : 'modular';
          return `<div class="qm-tab" draggable="true" data-arrastar="aba" data-chave="${esc(a.id)}">
        <button type="button" class="qd-aba" role="tab" id="qd-aba-${esc(a.id)}" data-visao="${esc(a.id)}" data-k="aba:${esc(a.id)}" aria-controls="qd-painel-${painel}">${esc(a.nome)}</button>
        ${atual.id === a.id ? '<button class="qm-mais" data-mod="aba" aria-label="Opções da visualização">···</button>' : ''}</div>`;
        })
        .join('') +
      `<button class="qd-ibtn" data-mod="vistas" data-k="vistas" aria-label="Adicionar visualização" title="Adicionar visualização">${ico('mais')}</button>`;
    if (html !== ultimasAbas) {
      barra.innerHTML = html;
      ultimasAbas = html;
    }
  }
  const pendencias = window.criarPendenciasQuadro?.(ctx, { plano, dataBR: (d) => dataBR(d) });
  const vis = window.criarVistasQuadro({
    ...ctx,
    aba,
    layout,
    concluir,
    menu,
    op,
    formulario,
    entrada,
    area,
    escolha,
    avancoDe: (t) => avancoDe(t),
    temSubitens: (t) => subitens(t).length > 0,
    abrirTipo: (tipo) => abrirTipo(tipo),
    FAROL,
    farolDe,
    pendencias,
    reprogramacoesDe,
    vinculosDe,
    nomeVinculo,
    editarVinculos: (b, t) => editarVinculos(b, t),
    ligarTarefas: (de, para) => ligarTarefas(de, para),
    dataBR,
    valorCampo: (t, id) => valorCampo(t, id),
    rotuloCampo: (id, v) => rotuloCampo(id, v),
    quadros,
    avisar,
    numeroDe: (...args) => numeroDe(...args),
    calcular: (...args) => resultado(...args),
    get fora() { return conexoes.fora; }, // as conexões nascem depois das visualizações
    nomeStatus: (c, id) => textoValor(c, id) || id,
    corStatus: (c, id) => cfg.estiloOpcao(c, id).cor,
    filtroAtual: () => regras.atual(),
  });
  /** Abre a aba do tipo pedido, criando-a se o quadro ainda não tiver. */
  function abrirTipo(tipo) {
    if (raiz.inert) return;
    let a = layout().abas.find((x) => x.tipo === tipo);
    if (!a) {
      if (layout().abas.length >= 80) return avisar('Limite de visualizações atingido.');
      // o id é o próprio tipo: aberta em dois aparelhos ao mesmo tempo, continua sendo uma aba só
      a = catalogo(tipo, tipo === 'painel' ? 'Painéis e relatórios' : vistas[tipo], layout().abas.some((x) => x.id === tipo) ? undefined : tipo);
      if (tipo === 'painel') a.widgets = vis.padrao();
      layout().abas.push(a);
    }
    trocarVisao(a.id, true);
  }
  raiz.querySelector('[data-painel-demo]').addEventListener('click', () => abrirTipo('painel'));
  const indiceDemo = 'orbita-quadros-demo';
  function listaDemo() {
    try {
      const itens = JSON.parse(localStorage.getItem(indiceDemo));
      if (Array.isArray(itens))
        return itens.filter(
          (i) => i && (i.id === 'principal' || /^q[a-z0-9]{1,39}$/.test(i.id)) && typeof i.nome === 'string',
        );
    } catch {
      /* A demonstração principal também pode funcionar só em memória. */
    }
    return [{ id: 'principal', nome: 'Festival de oficinas' }];
  }
  function urlDemo(id) {
    const url = new URL(location.href);
    if (id === 'principal') url.searchParams.delete('demo');
    else url.searchParams.set('demo', id);
    url.hash = 'quadro';
    return url.href;
  }
  function navegacaoDemo() {
    if (ctx.compartilhado) return;
    const lateral = raiz.querySelector('.qm-demo-nav');
    lateral.hidden = false;
    const itens = listaDemo(),
      atual = itens.find((i) => i.id === ctx.demoAtual);
    if (atual) atual.nome = dados().titulo;
    else itens.push({ id: ctx.demoAtual, nome: dados().titulo });
    try {
      localStorage.setItem(indiceDemo, JSON.stringify(itens));
      localStorage.setItem('orbita-demo-atual', ctx.demoAtual);
    } catch {
      /* Mantém os controles do quadro principal em memória. */
    }
    lateral.querySelector('nav').innerHTML = itens
      .map(
        (i) =>
          `<a href="${esc(urlDemo(i.id))}" data-quadro-id="${esc(i.id)}" draggable="true" ${i.id === ctx.demoAtual ? 'aria-current="page"' : ''}>▧ &nbsp; ${esc(i.nome)}</a>`,
      )
      .join('');
    window.ordenarQuadros(lateral.querySelector('nav'));
  }
  function novoDemo(b) {
    formulario(
      b,
      'Criar quadro',
      entrada('Nome do quadro', 'nome', '', 'text', 'required maxlength="80"'),
      (f) => {
        const nome = f.get('nome').trim();
        if (!nome) return;
        const id = uid('q');
        const doc = {
          titulo: nome,
          visao: 'tabela',
          grupos: [
            { id: 'g1', nome: 'Tarefas pendentes', cor: 'azul' },
            { id: 'g2', nome: 'Concluído', cor: 'verde' },
          ],
          tarefas: [],
          pessoas: dados().pessoas,
        };
        try {
          localStorage.setItem('orbita-quadro-v1-' + id, JSON.stringify(doc));
          localStorage.setItem(indiceDemo, JSON.stringify([...listaDemo(), { id, nome }]));
        } catch {
          anunciar('O navegador não conseguiu salvar o novo quadro.');
          return;
        }
        location.assign(urlDemo(id));
      },
    );
  }
  let atividade = null;
  function registro() {
    const dlg = document.querySelector('#qd-registro');
    dlg.showModal();
    if (atividade) void atividade.atualizar();
    else atividade = window.criarAtividade(dlg.querySelector('[data-atividade]'));
  }
  const chaveModelos =
    'orbita-colunas-salvas:' + (document.querySelector('#qd-compartilhado')?.dataset.pessoa || 'demo');
  function modelosColuna() {
    try {
      const lista = JSON.parse(localStorage.getItem(chaveModelos));
      return Array.isArray(lista)
        ? lista.filter((c) => c && Object.hasOwn(tipos, c.tipo) && typeof c.nome === 'string')
        : [];
    } catch {
      return [];
    }
  }
  function salvarModeloColuna(c) {
    const modelos = modelosColuna();
    const { nome, descricao, tipo, opcoes, cores, cor, extras, concluidos, ordem, padrao, unidade, lado, casas, agregar } = c;
    const pronto = { nome, descricao, tipo, opcoes, cores, cor, extras, concluidos, ordem, padrao, unidade, lado, casas, agregar };
    const outras = modelos.filter((item) => item.nome !== nome || item.tipo !== tipo);
    try {
      localStorage.setItem(chaveModelos, JSON.stringify([...outras.slice(-49), pronto]));
      fecharPop(true);
      anunciar('Coluna salva. Encontre-a em Adicionar coluna.');
    } catch {
      anunciar('Não foi possível salvar o modelo neste navegador.');
    }
  }
  function incluirSubcoluna(c, direita, nova = true) {
    const a = aba(), ids = [...(a.subcolunas ?? ctx.padraoSubitens())].filter(id => id !== c.id);
    ids.splice(direita ? ids.indexOf(direita) + 1 : ids.length, 0, c.id);
    a.subcolunas = ids;
    if (!nova) return;
    c.oculta = true;
    for (const vista of layout().abas) if (vista.tipo === 'tabela' && vista.ocultas) vista.ocultas.push(c.id);
  }
  function adicionarColuna(b, depois) {
    const lista = layout().colunas;
    const larguras = { cronometro: 150, avaliacao: 140, telefone: 180, email: 220, local: 230, botao: 150, fuso: 190, itens: 230, reflexo: 180, longo: 240, tags: 192, semana: 185, progresso: 176, espelho: 190, criacao: 220, atualizacao: 220, identificador: 180 };
    const grupo = b.closest('.qd-grupo'), ramo = b.closest('[data-ramo]')?.dataset.ramo;
    const sub = ramo ? new Set(aba().subcolunas ?? ctx.padraoSubitens()) : null;
    const aparece = sub ? c => sub.has(c.id) : visivel;
    let direita = depois?.id;
    function incluirNosSubitens(c, nova = false) {
      if (!sub) return;
      incluirSubcoluna(c, direita, nova);
      direita = c.id;
    }
    if (sub) depois = undefined;
    const mostrar = (id) => {
      const seletor = (ramo ? `[data-ramo="${CSS.escape(ramo)}"] ` : '.qd-grupo > .qd-tabela > thead ') +
        `[data-mod="coluna"][data-id="${CSS.escape(id)}"]`;
      const alvo = (grupo?.isConnected && grupo.querySelector(seletor)) || raiz.querySelector(seletor);
      alvo?.scrollIntoView({ block: 'nearest', inline: 'center' });
      alvo?.focus({ preventScroll: true });
      return alvo;
    };
    window.centralColunas(ctx, b, tipos, UNICAS, lista, aparece, modelosColuna(), (op, modelo) => {
      if (op.startsWith('mostrar:')) {
        const id = op.slice(8), c = coluna(id);
        if (!c) return 'Esta coluna foi removida.';
        if (aparece(c)) fecharPop(false);
        else if (sub) {
          incluirNosSubitens(c);
          concluir();
        } else {
          if (aba().ocultas) aba().ocultas = aba().ocultas.filter((k) => k !== id);
          else delete c.oculta;
          concluir();
        }
        mostrar(id);
        return;
      }
      const tipo = modelo?.tipo || op;
      const conectar = tipo === 'espelho' && !lista.some((c) => c.tipo === 'quadro');
      if (tipo === 'reflexo' && !lista.some((c) => c.tipo === 'itens' && c.quadro)) return 'Adicione antes uma coluna “Conectar tarefas”. O espelho mostra um dado das tarefas conectadas.';
      if (lista.length + (conectar ? 2 : 1) > 80) return 'O quadro comporta até 80 colunas. Remova uma para continuar.';
      const original = UNICAS.includes(tipo) || (!modelo && ['pessoa', 'status', 'crono', 'prazo'].includes(tipo) && !coluna(tipo));
      const nova = catalogo(tipo, modelo?.nome || tipos[tipo][0], original ? tipo : uid('c'));
      if (tipo === 'lista') nova.opcoes = modelo?.opcoes || ['Opção 1', 'Opção 2'];
      else if (modelo?.opcoes) nova.opcoes = modelo.opcoes;
      if (modelo?.ordem) nova.ordem = [...modelo.ordem];
      if (modelo?.padrao) nova.padrao = modelo.padrao;
      if (modelo?.extras) nova.extras = [...modelo.extras];
      if (modelo?.concluidos) nova.concluidos = [...modelo.concluidos];
      if (cfg.hex(modelo?.cor)) nova.cor = modelo.cor;
      if (typeof modelo?.descricao === 'string') guardarDescricao(nova, modelo.descricao);
      if (Array.isArray(modelo?.cores) && modelo.cores.every(cfg.hex)) nova.cores = modelo.cores;
      for (const k of ['unidade', 'lado', 'casas', 'agregar']) if (modelo?.[k] !== undefined && X.COM_FORMATO.includes(tipo)) nova[k] = modelo[k];
      if (larguras[tipo]) nova.largura = larguras[tipo];
      if (conectar) {
        const conexao = catalogo('quadro', tipos.quadro[0], uid('c'));
        incluirNosSubitens(conexao, true);
        inserir(lista, conexao, depois);
        depois = conexao;
      }
      incluirNosSubitens(nova, true);
      inserir(lista, nova, depois);
      concluir();
      const gatilho = mostrar(nova.id);
      if (tipo === 'formula' && gatilho) configurarFormula(gatilho, nova);
      if (tipo === 'botao' && gatilho) extras.configurarBotao(gatilho, nova);
      if (conexoes.tem(nova) && gatilho) conexoes.configurar(gatilho, nova);
      if (tipo === 'espelho') avisar('Escolha um quadro em Conectar quadros para ver as entregas concluídas.');
    });
  }
  /** `lista` é uma função: o desfazer precisa da lista atual, que a sincronização pode ter trocado. */
  function remover(lista, item, mensagem, depois) {
    const indice = lista().indexOf(item);
    lista().splice(indice, 1);
    depois?.();
    concluir();
    registrarDesfazer({
      manter: true,
      msg: mensagem,
      desfazer: () => {
        if (!lista().some((x) => x.id === item.id)) lista().splice(indice, 0, item);
        const volta = mensagem.replace(/\.$/, '').replace('excluída', 'restaurada').replace('excluído', 'restaurado');
        return { msg: volta[0].toLowerCase() + volta.slice(1) };
      },
    });
  }
  function renomear(b, item) {
    formulario(b, 'Renomear', entrada('Nome', 'nome', item.nome, 'text', 'required maxlength="80"'), (f) => {
      const nome = f.get('nome').trim();
      if (nome) {
        item.nome = nome;
        concluir();
      }
    });
  }
  // a ordem é a das etiquetas já salvas (c.opcoes): só acrescente no fim
  const statusIds = ['feito', 'andamento', 'parado', 'nao', 'verificacao', 'aprovacao', 'correcao', 'cancelado'];
  const prioridades = ['Urgente', 'Alta', 'Média', 'Baixa'];
  const statusNomes = ['Feito', 'Em andamento', 'Parado', 'Não iniciado', 'Em verificação', 'Em aprovação', 'Em correção', 'Cancelado'];
  // As posições de armazenamento são estáveis, mesmo ao arrastar opções nativas.
  const ordemInicial = Object.keys(ST);
  function etiquetas(c, armazenadas = false) {
    const status = c.tipo === 'status', extras = c.extras || [];
    const ids = [...(status ? statusIds : prioridades), ...extras];
    const itens = ids.map((id, i) => [id, c.opcoes?.[i] || (status ? statusNomes[i] : id)]);
    if (armazenadas) return itens;
    const ordem = c.ordem || (status ? [...ordemInicial, ...extras] : ids);
    const porId = new Map(itens.map(item => [item[0], item]));
    return ordem.map(id => porId.get(id)).filter(Boolean);
  }
  // O rótulo guarda a escolha do usuário. A categoria estável alimenta o planejamento.
  function categoria(c, id) {
    if ((c.concluidos || ['feito']).includes(id)) return 'feito';
    return id === 'feito' || c.extras?.includes(id) ? 'andamento' : id;
  }
  const extras = window.criarColunasExtras(ctx, {
    coluna, colunas: () => layout().colunas, valor, etiquetas, concluir, formulario, entrada, escolha,
    contraste: (cor) => ({ cor: cfg.hex(cor) ? cor : '#0073ea', texto: cfg.contraste(cfg.hex(cor) ? cor : '#0073ea') }),
    seletor: (...args) => seletor(...args), aplicar: (c, t, texto) => ctx.edicao().aplicarTexto(c, t, texto),
  });
  const conexoes = window.criarConexoes(ctx, {
    coluna, colunas: () => layout().colunas, tarefa, valor, concluir, formulario, escolha, quadros, remotos: () => remotos,
    textoValor: (...args) => textoValor(...args), estiloOpcao: (...args) => cfg.estiloOpcao(...args), numeroExtra: extras.numero,
  });
  const cfg = window.criarConfiguracaoColunas(ctx, {
    extras, guardarDescricao, larguraIdeal: ctx.larguraIdeal, trocarNaFormula: (...a) => trocarNaFormula(...a), usaNaFormula: (...a) => usaNaFormula(...a),
    layout, aba, tipos, unicas: UNICAS, quadros, categoria, etiquetas, tagsDe, valor, visivel: c => visivel(c), concluir, escolha, entrada,
    escolhasDe: v => escolhasDe(v), regras: () => regras, incluirSubcoluna,
  });
  const regras = window.criarRegrasQuadro(ctx, {
    aba, coluna, layout, concluir, opcoesCampo: (id) => opcoesCampo(id), valoresCampo: (t, id) => valoresCampo(t, id), rotuloCampo: (id, v) => rotuloCampo(id, v),
    combinaPrazo: (t, op) => combina(t, 'prazo', 'prazo:' + op),
  });
  const editarEtiquetas = cfg.editarOpcoes, editarOpcoes = cfg.editarOpcoes;
  const principal = () => ({ id: 'nome', nome: aba().nome_tarefa || 'Tarefa', tipo: 'texto' });
  function filtrarSubitens(b, c) {
    const vista = aba().subvista || {}, filtros = vista.filtros || {};
    const opcoes = facetas([[c.id, c.nome]], filtros, dados().tarefas.filter(t => t.pai));
    const el = formulario(b, 'Filtrar subitens', `<div class="qd-subfiltro">${opcoes}</div>
      <button type="button" class="qd-link" data-limpar>Limpar esta coluna</button>`, f => {
      const valores = f.getAll(c.id).join('\n');
      if (valores.length > 4000) return avisar('Selecione menos valores.');
      const sub = aba().subvista ||= {};
      if (valores) (sub.filtros ||= {})[c.id] = valores;
      else if (sub.filtros) {
        delete sub.filtros[c.id];
        if (!Object.keys(sub.filtros).length) delete sub.filtros;
      }
      ui.novos.clear();
      concluir(b.dataset.k);
    });
    el.querySelector('[data-limpar]').onclick = () => el.querySelectorAll('input').forEach(x => { x.checked = false; });
  }
  function menuColuna(b, c) {
    const sub = !!b.closest('.qd-subtabela'), vista = sub ? aba().subvista || {} : aba();
    if (sub && c.id === 'nome') c = { ...c, nome: vista.nome_tarefa || 'Subitem' };
    const tarefaFixa = c.id === 'nome', livre = !tarefaFixa && !c.plano;
    const separador = '<hr role="separator">';
    const podeFiltrar = ['tabela', 'kanban'].includes(aba().tipo), naTabela = aba().tipo === 'tabela';
    const itens = [`<div class="cfg-titulo"><strong>${esc(c.nome)}</strong><small>${esc(c.plano ? 'Planejamento' : tarefaFixa ? 'Coluna principal' : tipos[c.tipo][0])}</small></div>`];
    if (sub && tarefaFixa) itens.push(op('campos', 'Colunas dos subitens', 'ajustes'));
    if (sub) itens.push(ctx.submenu('Altura dos subitens', 'largura', [36, 52, 72, 100].map(n =>
      op('altura:' + n, n + ' px', (vista.altura || 36) === n ? 'check' : 'largura'))));
    // o que é próprio do tipo vem primeiro: é o que mais se abre
    if (['lista','tags','status','prioridade'].includes(c.tipo)) itens.push(op('opcoes', 'Editar opções e cores', 'lapis'));
    if (c.tipo === 'formula') itens.push(op('formula', 'Editar fórmula', 'soma'));
    if (c.tipo === 'botao') itens.push(op('botao', 'O que o botão faz', 'lapis'));
    if (c.tipo === 'depende' && podeModo()) itens.push(op('dependencias', 'Datas de quem depende', 'elo'));
    if (conexoes.tem(c)) itens.push(op('conexao', c.tipo === 'itens' ? 'Escolher o quadro conectado' : 'Escolher a coluna espelhada', 'elo'));
    if (!c.plano) {
      const config = [op('config', 'Personalizar coluna', 'lapis')];
      if (livre) config.push(op('descricao', c.descricao ? 'Editar descrição da coluna' : 'Adicionar descrição da coluna', 'info'));
      if (naTabela && !['arquivos', 'crono', 'depende', 'botao', 'info'].includes(c.tipo)) config.push(op('realce', 'Cores por condição', 'galeria'));
      if (livre && EU && ctx.podePlanejar && c.id !== 'pessoa' && !SEM_RESTRICAO.includes(c.tipo)) config.push(op('quem', 'Quem edita esta coluna', 'cadeado'));
      if (livre && c.tipo === 'texto' && ctx.podePlanejar && plano.disponivel)
        config.push(op('chave', c.chave ? 'Não usar como código na importação' : 'Usar como código na importação', 'check'));
      if (livre && ![...UNICAS, 'formula', 'botao', 'itens', 'reflexo'].includes(c.tipo)) config.push(op('modelo', 'Salvar como coluna reutilizável', 'copiar'));
      itens.push(ctx.submenu('Configurações', 'ajustes', config));
    } else if (naTabela) itens.push(op('realce', 'Cores por condição', 'galeria'));
    const ordenada = vista.ordenar === c.id || vista.ordens?.some(r => r.coluna === c.id);
    itens.push(separador);
    if (podeFiltrar && (coluna(c.id) || tarefaFixa) && c.id !== 'arquivos') itens.push(op('filtrar', 'Filtrar', 'filtro'));
    itens.push(ctx.submenu('Ordenar', 'ordenar', [op('asc', 'Crescente', 'subir'), op('desc', 'Decrescente', 'descer'), ...(ordenada ? [op('limpar', 'Remover ordenação', 'fechar')] : [])]));
    if (naTabela && livre) itens.push(op('agrupar', vista.agrupar === c.id ? 'Parar de agrupar' : 'Agrupar por', 'grupo'));
    if (naTabela && (sub || !c.plano)) itens.push(op('ajustar', 'Ajustar largura ao conteúdo', 'largura'));
    if (naTabela && tarefaFixa) itens.push(op('ajustar-todas', 'Ajustar todas as colunas', 'largura'));
    itens.push(separador, op('duplicar', 'Duplicar coluna', 'copiar'));
    if (!c.plano) itens.push(op('nova', 'Adicionar coluna à direita'));
    if (livre) itens.push(op('tipo', 'Alterar tipo de coluna', 'trocar'), op('mover', 'Mover coluna', 'alca'));
    itens.push(separador);
    if (sub && livre) itens.push('<p class="qm-nota">Nome, tipo, opções e exclusão afetam todo o quadro.</p>');
    if (livre) itens.push(op('nome', 'Renomear', 'lapis'));
    if (!tarefaFixa) itens.push(op('ocultar', sub ? 'Ocultar nos subitens' : 'Ocultar coluna', 'ocultar'));
    if (livre) itens.push(op('excluir', sub ? 'Excluir coluna do quadro' : 'Excluir coluna', 'lixeira'));
    if (!livre) itens.push(`<p class="qm-nota">${c.plano ? 'Definida em Planejar etapas.' : 'A primeira coluna identifica cada tarefa e fica fixa.'}</p>`);
    menu(b, c.nome, itens, (acao) => {
      if (acao === 'campos') return ctx.escolherSubcolunas(b);
      if (acao.startsWith('altura:')) {
        (aba().subvista ||= {}).altura = Number(acao.slice(7));
        return concluir(b.dataset.k);
      }
      if (sub && acao === 'ocultar') {
        aba().subcolunas = (aba().subcolunas ?? ctx.padraoSubitens()).filter(id => id !== c.id);
        return concluir();
      }
      if (sub && acao === 'filtrar') return filtrarSubitens(b, c);
      if (sub && ['agrupar', 'asc', 'desc', 'limpar'].includes(acao)) {
        const v = aba().subvista ||= {};
        if (acao === 'agrupar') {
          if (v.agrupar === c.id) delete v.agrupar;
          else v.agrupar = c.id;
        } else if (acao === 'limpar') { delete v.ordenar; delete v.desc; }
        else { v.ordenar = c.id; v.desc = acao === 'desc'; }
        return concluir(b.dataset.k);
      }
      if (acao === 'realce') return regras.abrirCores(b, c.id);
      if (acao === 'config') return cfg.configurar(b, c);
      if (acao === 'descricao') return editarDescricao(b, c);
      if (acao === 'filtrar') return filtrarColuna(b, c.id);
      if (acao === 'ajustar' || acao === 'ajustar-todas') return ajustarLarguras(acao === 'ajustar' ? [c.id] : null, b.dataset.k, sub);
      if (acao === 'agrupar') {
        const a = aba(), era = a.agrupar;
        if (era === c.id) for (const k of ['agrupar', 'grupo_desc', 'vazios']) delete a[k];
        else a.agrupar = c.id;
        concluir('agrupar');
        return anunciar(era === c.id ? 'Tarefas de volta aos grupos do quadro.' : `Tarefas agrupadas por ${c.nome}.`);
      }
      if (acao === 'quem') return quemEdita(b, c);
      if (acao === 'opcoes') return editarOpcoes(b, c);
      if (acao === 'dependencias') return escolherModo(b);
      if (acao === 'tipo') return cfg.alterarTipo(b, c);
      if (acao === 'mover') return cfg.mover(b, c);
      if (acao === 'duplicar') return cfg.duplicar(b, c);
      if (acao === 'limpar') {
        if (aba().ordenar === c.id) { delete aba().ordenar; delete aba().desc; }
        if (aba().ordens) aba().ordens = aba().ordens.filter(r => r.coluna !== c.id);
        return concluir();
      }
      if (acao === 'modelo') return salvarModeloColuna(c);
      if (acao === 'nome') return renomear(b, c);
      if (acao === 'chave') {
        const usar = !c.chave;
        for (const outra of layout().colunas) delete outra.chave;
        if (usar) c.chave = true;
        concluir();
        anunciar(usar ? `Ao importar planilhas, ${c.nome} identifica cada tarefa.` : `${c.nome} não identifica mais as tarefas na importação.`);
        return;
      }
      if (acao === 'asc' || acao === 'desc') {
        delete aba().ordens;
        aba().ordenar = c.id;
        aba().desc = acao === 'desc';
        concluir();
        return;
      }
      if (acao === 'nova') return adicionarColuna(b, tarefaFixa && !sub ? null : c);
      if (acao === 'formula') return configurarFormula(b, c);
      if (acao === 'botao') return extras.configurarBotao(b, c);
      if (acao === 'conexao') return conexoes.configurar(b, c);
      const lista = layout().colunas;
      if (acao === 'excluir') return cfg.excluir(b, c, () => {
        // as visualizações param de agrupar, ordenar e filtrar por ela; o desfazer devolve esses ajustes
        const abasAntes = structuredClone(layout().abas);
        if (c.id === 'status') for (const a of layout().abas) {
          for (const w of a.widgets || []) if (c.extras?.includes(w.status)) delete w.status;
        }
        regras.tirarColuna(c.id);
        for (const a of layout().abas) {
          if (a.data?.split(':')[0] === c.id) delete a.data;
          for (const w of a.widgets || []) if (w.coluna === c.id) delete w.coluna;
          if (a.agrupar === c.id) delete a.agrupar;
          if (a.ordem_cartoes?.[c.id]) {
            delete a.ordem_cartoes[c.id];
            if (!Object.keys(a.ordem_cartoes).length) delete a.ordem_cartoes;
          }
          if (a.limites?.[c.id]) {
            delete a.limites[c.id];
            if (!Object.keys(a.limites).length) delete a.limites;
          }
          if (a.cartao) a.cartao = a.cartao.filter(id => id !== c.id);
          if (a.ordenar === c.id) {
            delete a.ordenar;
            delete a.desc;
          }
          if (a.ordens) a.ordens = a.ordens.filter((r) => r.coluna !== c.id);
          if (a.filtros) delete a.filtros[c.id];
          cfg.ajustarSubvista(a, c.id);
          if (a.subcolunas) a.subcolunas = a.subcolunas.filter(id => id !== c.id);
          if (a.ocultas) a.ocultas = a.ocultas.filter((id) => id !== c.id);
        }
        const valores = dados()
          .tarefas.filter((t) => t.campos && Object.hasOwn(t.campos, c.id))
          .map((t) => [t.id, t.campos[c.id]]);
        valores.forEach(([id]) => delete tarefa(id).campos[c.id]);
        const indice = lista.indexOf(c);
        lista.splice(indice, 1);
        concluir();
        registrarDesfazer({
          manter: true,
          msg: `Coluna “${c.nome}” excluída.`,
          desfazer: () => {
            const atuais = layout().colunas;
            if (!atuais.some((x) => x.id === c.id)) atuais.splice(indice, 0, c);
            valores.forEach(([id, v]) => {
              const t = tarefa(id);
              if (t) (t.campos ||= {})[c.id] = v;
            });
            for (const era of abasAntes) {
              const a = layout().abas.find((x) => x.id === era.id);
              for (const k of ['subvista', 'subcolunas', 'ordem_cartoes', 'limites', 'cartao', 'agrupar', 'ordenar', 'desc', 'ordens', 'filtros', 'ocultas', 'data', 'widgets', 'avancado', 'realce']) if (a && k in era) a[k] = era[k];
            }
            return { msg: 'coluna restaurada' };
          },
        });
      });
      if (acao === 'ocultar') {
        if (!aba().ocultas) aba().ocultas = lista.filter(x => x.oculta).map(x => x.id);
        aba().ocultas.push(c.id);
        concluir();
      }
    }, 'cfg-menu');
  }
  /** Largura pelo conteúdo: das colunas pedidas ou, sem elas, de todas as que aparecem na tabela. */
  function ajustarLarguras(ids, foco, sub = false) {
    const alvos = ids || ['nome', ...(sub ? ctx.colunasSubitens() : layout().colunas.filter(visivel)).map((c) => c.id)];
    const medidas = alvos.map((id) => [id, ctx.larguraIdeal(id, sub)]).filter(([, n]) => n);
    for (const [id, n] of medidas) {
      if (sub) ((aba().subvista ||= {}).larguras ||= {})[id] = n;
      else if (id === 'nome') aba().largura_tarefa = n;
      else coluna(id).largura = n;
    }
    concluir(foco);
    anunciar(medidas.length === 1 ? `Largura ajustada ao conteúdo: ${medidas[0][1]} pixels.` : `${medidas.length} colunas ajustadas ao conteúdo.`);
  }
  // ---------------------------------------------------------------- fórmulas (o cálculo está em formulas.js)
  const arvores = new Map();
  function arvoreDaFormula(fonte) {
    if (!arvores.has(fonte)) {
      if (arvores.size > 300) arvores.clear();
      try { arvores.set(fonte, F.analisar(fonte)); } catch (e) { arvores.set(fonte, { erro: e.message }); }
    }
    return arvores.get(fonte);
  }
  const SEM_FORMULA = ['botao', 'info'];
  /** O que pode entrar numa fórmula: o nome, o grupo e as colunas do quadro. */
  const colunasDaFormula = (c) => [{ id: 'nome', nome: 'Tarefa' }, { id: 'grupo', nome: 'Grupo' },
    ...layout().colunas.filter((x) => x !== c && x.id !== c?.id && !SEM_FORMULA.includes(x.tipo)).map(({ id, nome, tipo }) => ({ id, nome, tipo }))];
  function valorNaFormula(id, t, caminho) {
    if (id === 'nome') return t.nome;
    if (id === 'grupo') return dados().grupos.find((g) => g.id === t.grupo)?.nome || null;
    const c = coluna(id);
    if (!c) throw new F.ErroFormula('A fórmula usa uma coluna que não existe mais.');
    const v = valor(c, t), dia = (d) => (dataValida(d) ? { data: d } : null);
    switch (c.tipo) {
      case 'numero': return v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : v;
      case 'avanco': return avancoDe(t);
      case 'peso': return t.peso ?? null;
      case 'hh': return horasPlanejadas(t);
      case 'realizado': return horasApontadas(t) || null;
      case 'folga': return noCpm(t)?.folga ?? null;
      case 'sequencia': case 'progresso': case 'espelho': return calculada(c.tipo, t).ordem || (calculada(c.tipo, t).ordem === 0 ? 0 : null);
      case 'arquivos': return (arquivos?.rotulo(t.id, t.nome).quantidade || 0) + (t.referencias?.length || 0);
      case 'prazo': return dia(c.id === 'prazo' ? t.prazo : v);
      case 'semana': return dia(v);
      case 'conclusao': return t.status === 'feito' ? dia(t.conclusao) : null;
      case 'criacao': case 'atualizacao': return dia(String(calculada(c.tipo, t).ordem).slice(0, 10));
      case 'crono': {
        const [inicio, fim] = c.id === 'crono' ? [t.inicio, t.fim] : v.split('/');
        return dataValida(inicio) ? { inicio, fim: dataValida(fim) ? fim : inicio } : null;
      }
      case 'check': return Boolean(v);
      case 'itens': return conexoes.numero(c, t) || 0;
      case 'reflexo': return conexoes.numero(c, t) ?? (conexoes.texto(c, t) || null);
      case 'formula': {
        if (caminho.includes(id)) throw new F.ErroFormula('A fórmula depende dela mesma.');
        const r = resultado(c, t, [...caminho, id]);
        if (r.erro) throw new F.ErroFormula(r.erro);
        return r.v;
      }
      default: {
        const n = extras.numero(c, v);
        return n !== undefined ? n : ctx.edicao().textoCelula(c, t) || null;
      }
    }
  }
  /** { v } ou { erro }. As fórmulas antigas ("idA + idB") continuam pedindo as duas colunas preenchidas. */
  function resultado(c, t, caminho = [c.id], ler = (id) => valorNaFormula(id, t, caminho)) {
    const fonte = c.formula || '';
    if (!fonte) return { v: null };
    if (!fonte.startsWith('=')) {
      const [a, oper, b] = fonte.split(' ');
      if (!t.campos?.[a] || !t.campos?.[b]) return { v: null };
      const x = Number(t.campos[a]), y = Number(t.campos[b]);
      const n = { '+': x + y, '-': x - y, '*': x * y, '/': x / y }[oper];
      return Number.isFinite(n) ? { v: n } : { erro: 'A conta não tem resultado. Confira se há divisão por zero.' };
    }
    const arvore = arvoreDaFormula(fonte);
    if (arvore.erro) return { erro: arvore.erro };
    const feriado = (dia) => (plano.estado.dados?.feriados || []).some((f) => f.inicio <= dia && dia <= f.fim);
    return F.calcular(arvore, { valor: ler, hoje: ctx.hoje(), feriado });
  }
  const textoResultado = (c, r) => (r.erro || r.v == null ? '' : typeof r.v === 'number' ? X.formatarNumero(c, r.v) : F.texto(r.v));
  /** Número da célula, para somar e ordenar; null quando está vazia ou não é número. */
  function numeroDe(c, t) {
    if (c.tipo === 'formula') { const { v } = resultado(c, t); return typeof v === 'number' ? v : null; }
    if (conexoes.tem(c)) return conexoes.numero(c, t);
    const v = valor(c, t), n = extras.numero(c, v);
    if (n !== undefined) return n;
    return v !== '' && Number.isFinite(Number(v)) ? Number(v) : null;
  }
  const comoNova = (fonte) => (!fonte || fonte.startsWith('=') ? fonte || '' : `=${fonte.split(' ').map((p, i) => (i === 1 ? p : `{${p}}`)).join(' ')}`);
  const usaNaFormula = (c, id) => c.tipo === 'formula' && F.referencias(comoNova(c.formula)).includes(id);
  /** Uma coluna que mudou de tipo pode ganhar outro id: as fórmulas acompanham. */
  function trocarNaFormula(de, para) {
    for (const c of layout().colunas) if (usaNaFormula(c, de)) c.formula = comoNova(c.formula).replaceAll(`{${de}}`, `{${para}}`);
  }
  const criador = window.criarCriadorFormulas(ctx, { F, tipos, coluna, colunasDaFormula, resultado, textoResultado, comoNova, concluir, etiquetas: (c) => etiquetas(c) });
  const configurarFormula = (b, c) => criador.abrir(b, c);
  function celulaPlano(c, t) {
    const base = `data-mod="valor" data-id="${esc(c.id)}" data-tarefa="${esc(t.id)}" data-k="campo:${esc(c.id)}:${esc(t.id)}"`;
    if (c.tipo === 'previsto' || c.tipo === 'desvio') return andamento.celula(c.tipo, t, base);
    if (c.tipo === 'avanco') {
      const pct = avancoDe(t);
      const pacote = subitens(t).length ? pacoteDe(t) : null;
      const rotulo = pct === null ? 'sem avanço informado' : `${pct.toLocaleString('pt-BR')}%`;
      const bases = { peso: 'peso', hh: 'horas planejadas', dias: 'duração', simples: 'média simples' };
      const dica = pacote ? (pct === null ? `N/D: ${pacote.motivo}` : `${rotulo}, calculado pelos subitens (base: ${bases[pacote.base]})`) : t.status === 'cancelado' ? 'Cancelada: fora do cálculo do avanço' : pct === null ? 'Em andamento sem % informado (N/D)' : rotulo;
      const ligado = ligadoDe(t);
      const cor = pct === 100 ? 'var(--s-done)' : pct ? 'var(--s-working)' : 'transparent';
      return `<button class="qm-cel qm-avanco${pct === null ? ' is-nd' : ''}" ${base} aria-label="Avanço de ${esc(t.nome)}: ${rotulo}" title="${esc(dica)}${ligado ? `. Vem do cronograma “${esc(ligado.titulo)}”` : ''}">
        ${ligado ? `<span class="qm-avanco__elo">${ico('elo')}</span>` : ''}<span class="qm-avanco__trilho" aria-hidden="true"><i style="width:${pct ?? 0}%;background:${cor}"></i></span><b>${pct === null ? 'N/D' : rotulo}</b></button>`;
    }
    if (c.tipo === 'conclusao') {
      if (t.status !== 'feito') return '<span class="qm-folga is-vazia" title="Preenchida quando a tarefa é concluída">—</span>';
      return `<button class="qm-cel qm-peso" ${base} aria-label="Conclusão de ${esc(t.nome)}: ${t.conclusao ? dataBR(t.conclusao) : 'data não informada'}">${t.conclusao ? dataBR(t.conclusao) : '<span class="qm-dica">Informar</span>'}</button>`;
    }
    if (['farol', 'pendencias', 'reprogramacao', 'depende'].includes(c.tipo)) {
      if (!plano.disponivel) return '<span class="qm-folga is-vazia" title="Disponível nos quadros da equipe">—</span>';
      if (!plano.estado.dados) return '<span class="qm-folga is-vazia">…</span>';
    }
    if (c.tipo === 'farol') {
      const f = farolDe(t);
      if (!f) return '<span class="qm-folga is-vazia">…</span>';
      const [, texto, cor] = FAROL[f[0]], preso = pendencias?.travando(t) ? pendencias.frase(t) : '';
      return `<button class="qm-cel qm-folga qm-farol is-cor" ${base} style="--cor:${cor}" aria-haspopup="dialog"${preso ? ` title="Travada. ${esc(preso)}"` : ''} aria-label="Farol de ${esc(t.nome)}: ${esc(texto(f[1]))}${preso ? ', travada' : ''}">${preso ? ico('cadeado') : ''}${esc(texto(f[1]))}</button>`;
    }
    if (c.tipo === 'pendencias') return pendencias.celula(base, t);
    if (c.tipo === 'depende') {
      const vs = vinculosDe(t), nomes = vs.map(nomeVinculo), conflito = vs.some((v) => v.conflito);
      const dica = nomes.join(', ') + (conflito ? '. As datas atuais não respeitam o vínculo' : '');
      return `<button class="qm-cel qm-depende${conflito ? ' is-conflito' : ''}" ${base} aria-haspopup="dialog"${dica ? ` title="${esc(dica)}"` : ''} aria-label="${esc(c.nome)}, ${esc(t.nome)}: ${esc(dica || 'vazio')}">${
        conflito ? ico('alerta') : ''}${vs.length ? `<span class="qm-chip-valor">${esc(nomes[0])}</span>` : ''}${vs.length > 1 ? `<b>+${vs.length - 1}</b>` : ''}</button>`;
    }
    if (c.tipo === 'reprogramacao') {
      const r = reprogramacoesDe(t);
      if (!r) return '<span class="qm-folga is-vazia" title="A previsão nunca mudou">—</span>';
      return `<button class="qm-cel qm-peso${r.pendentes ? ' is-pendente' : ''}" ${base} aria-haspopup="dialog" title="${r.pendentes ? 'Falta informar o motivo' : 'Ver as mudanças de data'}" aria-label="Reprogramações de ${esc(t.nome)}: ${r.n}, ${sinal(r.dias)}${r.pendentes ? ', falta o motivo' : ''}">${r.n}× · ${sinal(r.dias)}${r.pendentes ? ` ${ico('alerta')}` : ''}</button>`;
    }
    if (c.tipo === 'eap') return `<span class="qm-eap">${eap(t)}</span>`;
    if (c.tipo === 'peso') {
      return `<button class="qm-cel qm-peso" ${base} aria-label="Peso de ${esc(t.nome)}: ${t.peso ?? 'sem peso'}">${t.peso != null ? esc(t.peso.toLocaleString('pt-BR')) : ''}</button>`;
    }
    if (c.tipo === 'hh' && t.marco && !subitens(t).length) return '<span class="qm-folga is-vazia" title="Marco não tem horas planejadas">—</span>';
    if (c.tipo === 'hh') {
      const n = horasPlanejadas(t);
      return `<button class="qm-cel qm-peso" ${base} aria-label="Horas planejadas de ${esc(t.nome)}: ${n ? hora(n) : 'não informadas'}"${subitens(t).length ? ' title="Soma dos subitens"' : ''}>${n ? hora(n) : ''}</button>`;
    }
    if (c.tipo === 'realizado') {
      if (!plano.disponivel) return '<span class="qm-folga is-vazia" title="Disponível nos quadros da equipe">—</span>';
      const n = horasApontadas(t), p = horasPlanejadas(t), acima = Boolean(p && n > p);
      return `<button class="qm-cel qm-horas${acima ? ' is-acima' : ''}" ${base} aria-haspopup="dialog" aria-label="Horas apontadas de ${esc(t.nome)}: ${hora(n || 0)}${acima ? ', acima do planejado' : ''}" title="${acima ? 'Acima das horas planejadas' : 'Lançar horas'}">${n ? hora(n) : '<span aria-hidden="true">+</span>'}</button>`;
    }
    // folga do caminho crítico (somente leitura, calculada no servidor)
    if (!plano.disponivel) return '<span class="qm-folga is-vazia" title="Disponível nos quadros da equipe">—</span>';
    const n = noCpm(t);
    let classe = 'is-vazia', texto = plano.estado.dados ? '—' : '…', dica = 'Sem cronograma: fora do cálculo';
    if (t.status === 'cancelado') dica = 'Tarefa cancelada: fora do cálculo';
    else if (n && t.status === 'feito') [classe, texto, dica] = ['is-feita is-cor', 'Concluída', 'Tarefa concluída'];
    else if (n?.critica) [classe, texto, dica] = ['is-critica is-cor', 'Crítica', 'Sem folga: atrasar esta tarefa atrasa o quadro'];
    else if (n) [classe, texto, dica] = ['is-folga is-cor is-escuro', `${n.folga} d folga`, `Pode atrasar ${n.folga} dia(s) útil(eis) sem atrasar o quadro`];
    if (n?.violada) dica += '. As datas atuais violam um vínculo.';
    return `<button class="qm-cel qm-folga ${classe}${n?.violada ? ' is-violada' : ''}" ${base} title="${esc(dica)}" aria-label="Caminho crítico de ${esc(t.nome)}: ${esc(texto)}">${esc(texto)}${n?.violada ? ` ${ico('alerta')}` : ''}</button>`;
  }
  const etapas = window.criarEtapasQuadro?.({ ...ctx, temSubitens: (t) => subitens(t).length > 0, folhasDe });
  const podeEtapas = (t) => !!etapas && ctx.podePlanejar && plano.disponivel && !['feito', 'cancelado'].includes(t.status) && !ligadoDe(t);
  const andamento = window.criarAndamentoQuadro(ctx, {
    coluna, colunas: () => layout().colunas, travada, etiquetas, categoria, subitens, folhasDe, avancoDe, pacoteDe, previstoDe, ligadoDe, podeEtapas, etapas,
    datasDosSubitens: ctx.datasDosSubitens, ligarAvanco: (b, t) => ligarAvanco(b, t),
  });
  /** O avanço vem de uma linha do cronograma em outro quadro; o servidor recalcula a cada gravação. */
  function ligarAvanco(b, t) {
    const v = ligadoDe(t);
    const desvio = v?.fim && t.fim ? Math.round((new Date(v.fim) - new Date(t.fim)) / 86400000) : 0;
    const situacao = v && `<p>${v.existe ? `<b>${esc(v.nome)}</b><br>${v.avanco == null ? 'N/D: a linha não tem avanço calculável' : `${v.avanco}%`} · término ${dataBR(v.fim)}` : 'A linha foi excluída do cronograma: o avanço fica N/D.'}</p>
      ${desvio ? `<p class="${desvio > 0 ? 'qm-feriados__erro' : 'qm-nota'}">O cronograma termina ${Math.abs(desvio)} dia${Math.abs(desvio) === 1 ? '' : 's'} ${desvio > 0 ? 'depois' : 'antes'} da previsão desta tarefa (${dataBR(t.fim)}).</p>` : ''}
      <p class="qm-nota">Quadro: <a class="qd-link" href="../${encodeURIComponent(v.quadro)}/">${esc(v.titulo)}</a></p>`;
    const el = abrirPop(b, {
      tipo: 'dialog', rotulo: `Avanço de ${t.nome} pelo cronograma`, classe: 'qm-editor', focar: 'select,a,button',
      html: `<strong>Avanço pelo cronograma</strong>${situacao || ''}
        ${v ? (ctx.podePlanejar ? '<button type="button" class="qd-btn" data-op="desligar">Voltar a informar à mão</button>' : '')
          : `<form class="qm-form"><label>Quadro do cronograma<select name="quadro" required><option value="">Carregando…</option></select></label>
             <label>Linha<select name="tarefa" required disabled><option value="">Escolha o quadro</option></select></label>
             <button class="qd-btn qd-btn--primario">Ligar</button></form><p class="qm-nota">O % desta tarefa passa a acompanhar a linha escolhida.</p>`}
        <p class="qm-feriados__erro" role="alert" data-erro></p>`,
      aoAcao: (op) => {
        if (op !== 'desligar') return;
        // se a linha do cronograma não existe mais, não há a que voltar
        enviar({ remover: true }, 'O avanço voltou a ser informado à mão.', v.existe && (() => {
          mandar({ quadro: v.quadro, tarefa: v.tarefa });
          return { msg: 'o avanço voltou a vir do cronograma' };
        }));
      },
    });
    const erro = (texto) => { if (el.isConnected) el.querySelector('[data-erro]').textContent = texto || ''; };
    const mandar = (corpo) => plano.avancoLigado(t.id, corpo).then((r) => { if (!r.ok) avisar(r.erro); });
    async function enviar(corpo, msg, desfazer) {
      const r = await plano.avancoLigado(t.id, corpo);
      if (!r.ok) return erro(r.erro);
      if (el.isConnected) fecharPop(true);
      registrarDesfazer({ msg, manter: true, desfazer });
    }
    const form = el.querySelector('form');
    if (!form) return;
    const { quadro, tarefa: linha } = form.elements;
    const opcao = ([id, nome], marcada) => `<option value="${esc(id)}"${marcada ? ' selected' : ''}>${esc(nome)}</option>`;
    plano.avancoLigado(t.id).then((r) => {
      erro(r.erro);
      quadro.innerHTML = `<option value="">${r.quadros.length ? 'Selecionar…' : 'Nenhum outro quadro com tarefas'}</option>${r.quadros.map((q) => opcao(q)).join('')}`;
    });
    quadro.onchange = async () => {
      const escolhido = quadro.value;
      linha.disabled = true;
      linha.innerHTML = '<option value="">Carregando…</option>';
      const r = escolhido ? await plano.avancoLigado(t.id, null, escolhido) : { tarefas: [] };
      if (quadro.value !== escolhido) return;
      erro(r.erro);
      linha.innerHTML = `<option value="">Selecionar…</option>${r.tarefas.map(([id, nome, pct]) => opcao([id, `${nome} — ${pct == null ? 'N/D' : pct + '%'}`], nome === t.nome)).join('')}`;
      linha.disabled = !r.tarefas.length;
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      const antes = t.avanco;
      enviar({ quadro: quadro.value, tarefa: linha.value }, `O avanço de ${t.nome} agora vem do cronograma.`, () => {
        const x = tarefa(t.id);
        if (x && antes == null) delete x.avanco;
        else if (x) x.avanco = antes;
        mandar({ remover: true });
        return { msg: 'o avanço voltou a ser informado à mão' };
      });
    };
  }
  /** Vínculos da tarefa: escolher de quem ela depende, o tipo e a defasagem. Cada mudança já fica salva e tem Desfazer. */
  // ------------------------------------------------------------ o que as datas fazem quando a predecessora muda
  const barra = (x, y, l, cor) => `<rect x="${x}" y="${y}" width="${l}" height="12" rx="3" fill="${cor}"/>`;
  const seta = (x, y, x2, y2) => `<path d="M${x} ${y}H${x2 + 6}V${y2 - 5}" fill="none" stroke="#676879" stroke-width="1.5"/><path d="M${x2 + 2} ${y2 - 6}h8l-4 6Z" fill="#676879"/>`;
  /** Antes (claro) e depois (cheio) de a primeira tarefa atrasar. */
  const desenhoModo = (passo2, passo3) => `<svg viewBox="0 0 212 74" aria-hidden="true">${barra(4, 8, 50, '#c5dcfb')}${barra(34, 8, 50, '#0073ea')}
    ${passo2 ? barra(72, 32, 36, '#fde2b8') : ''}${barra(72 + passo2, 32, 36, '#fdab3d')}${passo3 ? barra(144, 56, 34, '#fde2b8') : ''}${barra(144 + passo3, 56, 34, '#fdab3d')}
    ${seta(84, 14, 76 + passo2, 32)}${seta(108 + passo2, 38, 148 + passo3, 56)}</svg>`;
  const MODOS = [
    ['flexivel', 'Flexível', 'As datas de quem depende só vão para a frente, e só o preciso para não ficar por cima.', desenhoModo(18, 0)],
    ['restrito', 'Restrito', 'O intervalo entre as tarefas é mantido: quem depende anda os mesmos dias úteis, para a frente ou para trás.', desenhoModo(30, 30)],
    ['', 'Nenhuma ação', 'As datas não mudam sozinhas. O conflito aparece em vermelho e você decide se ajusta.', ''],
  ];
  const modoAtual = () => plano.estado.dados?.dependencias || '';
  const podeModo = () => ctx.podePlanejar && plano.disponivel && !!plano.estado.dados;
  const nomeModo = () => MODOS.find(([id]) => id === modoAtual())[1];
  function escolherModo(b) {
    const el = abrirPop(b, {
      tipo: 'dialog', rotulo: 'Dependências entre tarefas', classe: 'qm-editor qm-modos', focar: 'input:checked',
      html: `<form><strong>Dependências entre tarefas</strong><p class="qm-nota">Quando a data de uma tarefa muda, o que acontece com as que dependem dela. Vale para o quadro todo.</p>
        <div role="radiogroup" aria-label="Modo das dependências">${MODOS.map(([id, nome, texto, figura]) => `<label><input type="radio" name="modo" value="${id}"${id === modoAtual() ? ' checked' : ''}><span><b>${nome}</b><small>${texto}</small></span>${figura}</label>`).join('')}</div>
        <p class="qm-nota">Vale das próximas mudanças em diante. Tarefas concluídas não andam, e as datas de uma tarefa com subitens continuam vindo deles.</p>
        <p class="qm-feriados__erro" role="alert"></p>
        <footer><button type="button" class="qd-btn qd-btn--sutil" data-cancelar>Cancelar</button><button type="submit" class="qd-btn qd-btn--primario">Salvar</button></footer></form>`,
    });
    const form = el.querySelector('form'), enviar = form.querySelector('[type=submit]');
    form.querySelector('[data-cancelar]').onclick = () => fecharPop(true);
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (enviar.disabled) return;
      enviar.disabled = true;
      const r = await plano.dependencias(form.elements.modo.value);
      enviar.disabled = false;
      if (r.ok) { if (el.isConnected) fecharPop(true); avisar(`Dependências: ${nomeModo()}.`); } else if (el.isConnected) form.querySelector('[role=alert]').textContent = r.erro; else avisar(r.erro);
    };
  }
  function editarVinculos(b, t) {
    const pode = ctx.podePlanejar;
    const criadas = new Map(); // o quadro só se redesenha quando esta janela fecha; até lá, é daqui que vem a tarefa criada nela
    const achar = (id) => tarefa(id) || criadas.get(id);
    let itens = vinculosDe(t), ajuste = [], pendencias = [], fila = Promise.resolve();
    if (!pode && !itens.length) return avisar('Os vínculos são definidos pelo planejamento.');
    const codigo = layout().colunas.find((c) => c.chave);
    const periodo = (x) => (x.inicio ? ctx.intervalo(x.inicio, x.fim) : 'sem cronograma');
    const linha = (v) => {
      const x = achar(v.id), nome = esc(x.nome);
      const regra = pode
        ? `<select data-campo="tipo" aria-label="Tipo do vínculo com ${nome}">${Object.entries(TIPOS_VINCULO).map(([id, n]) => `<option value="${id}"${id === v.tipo ? ' selected' : ''}>${n} (${id})</option>`).join('')}</select>
           <label title="Dias úteis de espera; negativo adianta"><input type="number" data-campo="defasagem" min="-366" max="366" step="1" value="${v.defasagem}" aria-label="Defasagem em dias úteis do vínculo com ${nome}">dias</label>`
        : `<small>${TIPOS_VINCULO[v.tipo]} (${v.tipo})${v.defasagem ? ` ${sinal(v.defasagem)}` : ''}</small>`;
      return `<li data-id="${esc(v.id)}"><div><b title="${nome}">${nome}</b><small>${esc(periodo(x))}</small>${pode ? `<button type="button" class="qd-ibtn" data-op="tirar" aria-label="Retirar o vínculo com ${nome}" title="Retirar">${ico('fechar')}</button>` : ''}</div><div>${regra}</div></li>`;
    };
    const opcoes = () => {
      const fora = new Set([t.id, ...itens.map((v) => v.id)]);
      return dados().tarefas.filter((x) => !fora.has(x.id) && x.status !== 'cancelado').map((x) => {
        const detalhe = [codigo && textoCelula(codigo, x), dados().grupos.find((g) => g.id === x.grupo)?.nome].filter(Boolean).join(' · ');
        return `<button type="button" class="qd-menu-item" data-op="v:${esc(x.id)}" data-nome="${esc(ctx.normalizar(`${x.nome} ${detalhe}`))}"><span>${esc(x.nome)}<small>${esc(detalhe)}</small></span></button>`;
      }).join('');
    };
    const el = abrirPop(b, {
      tipo: 'dialog', rotulo: `Vínculos de ${t.nome}`, classe: 'qm-editor qm-vinculos', focar: pode ? '.qd-pessoa-busca' : 'button',
      html: `<strong>${esc(t.nome)} depende de</strong><ul data-itens></ul><div data-aviso></div>
        ${pode ? `<input type="search" class="qd-pessoa-busca" maxlength="80" autocomplete="off" placeholder="Buscar tarefa para vincular" aria-label="Buscar tarefa para vincular"><div class="qm-vinculos__opcoes" data-livres></div><p class="qm-nota" data-nada hidden>Nenhuma tarefa encontrada.</p>
          <button type="button" class="qd-btn qm-vinculos__nova" data-op="nova" data-criar hidden></button>
          <p class="qm-vinculos__modo">Quando a data muda: <button type="button" data-op="modo">${esc(nomeModo())}</button></p>` : ''}
        <p class="qm-feriados__erro" role="alert" data-erro></p>`,
      aoAcao: (op, botao) => {
        if (op === 'tirar') {
          const id = botao.closest('li').dataset.id;
          return mudar({ id, remover: true }, `“${achar(id).nome}” não é mais predecessora.`);
        }
        if (op === 'ajustar') return ajustar();
        if (op === 'modo') return escolherModo(b);
        if (op === 'nova') { const nova = busca.value.trim(); return mudar({ nova }, `“${nova}” foi criada, e esta tarefa depende dela.`); }
        const id = op.slice(2);
        mudar({ id }, `Agora depende de “${achar(id).nome}”.`);
      },
    });
    const parte = (nome) => el.querySelector(`[data-${nome}]`), busca = el.querySelector('.qd-pessoa-busca');
    function filtrar() {
      const q = ctx.normalizar(busca.value), botoes = [...parte('livres').children];
      for (const x of botoes) x.hidden = !x.dataset.nome.includes(q);
      parte('nada').hidden = botoes.some((x) => !x.hidden);
      const novo = busca.value.trim(), criar = parte('criar');
      criar.hidden = !novo || [...dados().tarefas, ...criadas.values()].some((x) => ctx.normalizar(x.nome) === ctx.normalizar(novo));
      criar.textContent = `+ Adicionar “${novo}” como nova tarefa`;
    }
    function pintarAviso() {
      for (const li of parte('itens').children) li.classList.toggle('is-conflito', !!itens.find((v) => v.id === li.dataset.id)?.conflito);
      const n = ajuste.length;
      const mudam = ajuste.slice(0, 5).map((a) => achar(a.id) && `<li><b>${esc(achar(a.id).nome)}</b> ${esc(periodo(achar(a.id)))} → ${esc(periodo(a))}</li>`).filter(Boolean).join('');
      parte('aviso').innerHTML = (n
        ? `<div class="qm-vinculos__ajuste" role="status"><p>Para respeitar os vínculos, ${n === 1 ? '1 tarefa muda' : `${n} tarefas mudam`} de data:</p><ul>${mudam}${n > 5 ? `<li>e mais ${n - 5}</li>` : ''}</ul>${pode ? '<button type="button" class="qd-btn qd-btn--primario" data-op="ajustar">Ajustar datas</button>' : ''}</div>` : '') +
        pendencias.slice(0, 5).map((p) => `<p class="qm-nota"><b>${esc(p.nome)}</b>: ${esc(p.motivo)}</p>`).join('');
    }
    function pintar() {
      parte('itens').innerHTML = itens.filter((v) => achar(v.id)).map(linha).join('');
      if (pode) { parte('livres').innerHTML = opcoes(); filtrar(); }
      pintarAviso();
    }
    /** Um pedido por vez, e cada um guarda como o vínculo estava logo antes dele: o Desfazer volta passo a passo. */
    function mudar(pedido, msg, soAviso = false) {
      fila = fila.then(async () => {
        const antes = itens.find((v) => v.id === pedido.id);
        const r = await plano.vinculos(t.id, pedido);
        const volta = antes ? { id: antes.id, tipo: antes.tipo, defasagem: antes.defasagem } : { id: pedido.id || r.nova, remover: true };
        if (!r.ok) {
          if (!el.isConnected) return avisar(r.erro);
          pintar();
          parte('erro').textContent = r.erro;
          return;
        }
        if (r.nova) criadas.set(r.nova, { id: r.nova, nome: pedido.nova });
        registrarDesfazer({
          msg, manter: true,
          desfazer: () => {
            plano.vinculos(t.id, volta).then((x) => { if (!x.ok) avisar(x.erro); });
            return { msg: pedido.nova ? 'o vínculo foi retirado; a tarefa criada continua no quadro' : 'o vínculo voltou ao que era' };
          },
        });
        ({ itens, ajuste, pendencias } = r);
        if (!el.isConnected) return;
        parte('erro').textContent = '';
        if (soAviso) return pintarAviso();
        busca.value = '';
        pintar();
        busca.focus({ preventScroll: true });
      });
    }
    function ajustar() {
      const n = ajuste.length, marcadas = ui.selecionados;
      for (const a of ajuste) {
        const x = tarefa(a.id);
        if (x) Object.assign(x, { inicio: a.inicio, fim: a.fim, prazo: a.prazo });
      }
      fecharPop(false);
      ui.selecionados = new Set(); // cada tarefa tem a sua data: a edição em lote não vale aqui
      salvar();
      ui.selecionados = marcadas;
      render({ foco: b.dataset.k });
      registrarDesfazer({ msg: n === 1 ? '1 tarefa com nova data.' : `${n} tarefas com novas datas.` });
    }
    el.addEventListener('change', (e) => {
      const campo = e.target.dataset.campo, li = e.target.closest('li[data-id]');
      if (!campo || !li) return;
      const v = itens.find((x) => x.id === li.dataset.id), numero = li.querySelector('[data-campo="defasagem"]');
      if (!numero.checkValidity() || numero.value === '') { numero.value = v.defasagem; parte('erro').textContent = 'Use dias inteiros, de -366 a 366.'; return; }
      const novo = { id: v.id, tipo: li.querySelector('[data-campo="tipo"]').value, defasagem: Number(numero.value) };
      mudar(novo, `Vínculo com “${achar(v.id).nome}” alterado.`, true);
    });
    el.addEventListener('keydown', (e) => {
      const passo = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (e.key === 'Enter' && e.target === busca) {
        e.preventDefault();
        if (busca.value.trim()) (parte('livres').querySelector('button:not([hidden])') || el.querySelector('[data-criar]:not([hidden])'))?.click();
      } else if (passo && (e.target === busca || e.target.closest('[data-livres]'))) {
        e.preventDefault();
        const pontos = [busca, ...parte('livres').querySelectorAll('button:not([hidden])')];
        pontos[Math.max(0, Math.min(pontos.indexOf(e.target) + passo, pontos.length - 1))].focus();
      }
    });
    busca?.addEventListener('input', filtrar);
    pintar();
    plano.vinculos(t.id).then((r) => {
      if (!el.isConnected) return;
      if (!r.ok) { parte('erro').textContent = r.erro; return; }
      const mudou = JSON.stringify(r.itens) !== JSON.stringify(itens);
      ({ itens, ajuste, pendencias } = r);
      if (mudou) pintar();
      else pintarAviso();
    });
  }
  /** Vínculo criado puxando o fio no Gantt: `para` passa a começar depois de `de`. */
  async function ligarTarefas(de, para) {
    const abrir = () => editarVinculos(raiz.querySelector(`[data-k="${CSS.escape(`gantt-elo:${para.id}`)}"]`), tarefa(para.id));
    if (vinculosDe(para).some((v) => v.id === de.id)) return abrir();
    const r = await plano.vinculos(para.id, { id: de.id });
    if (!r.ok) return avisar(r.erro);
    registrarDesfazer({
      msg: `“${para.nome}” agora depende de “${de.nome}”.`, manter: true,
      desfazer: () => {
        plano.vinculos(para.id, { id: de.id, remover: true }).then((x) => { if (!x.ok) avisar(x.erro); });
        return { msg: 'o vínculo foi retirado' };
      },
    });
    if (r.ajuste.length) abrir(); // as datas atuais não respeitam o vínculo: a janela oferece o ajuste
  }
  function explicarFarol(b, t) {
    const f = farolDe(t);
    if (!f) return;
    const linhas = [['Prazo original', t.prazo], ['Previsão atual', t.fim], ...(t.status === 'feito' ? [['Conclusão', t.conclusao]] : [])];
    abrirPop(b, {
      tipo: 'dialog', rotulo: `Farol de ${t.nome}`, classe: 'qm-editor', focar: 'button',
      html: `<strong>${esc(FAROL[f[0]][1](f[1]))}</strong><dl class="qm-datas">${linhas.map(([n, d]) => `<div><dt>${n}</dt><dd>${dataBR(d)}</dd></div>`).join('')}</dl>
        ${pendencias?.travando(t) ? `<p class="pd-farol">${ico('cadeado')}<span><b>Travada.</b> ${esc(pendencias.frase(t))}</span></p>` : ''}
        <p class="qm-nota">O farol compara as datas com o dia de hoje, em dias corridos. O status não muda a cor.</p>
        <button type="button" class="qd-btn" data-op="aba">Ver o farol do quadro</button>${pendencias ? ' <button type="button" class="qd-btn qd-btn--sutil" data-op="pendencias">Pendências</button>' : ''}`,
      aoAcao: (op) => {
        fecharPop(false);
        if (op === 'pendencias') pendencias.abrir(t); else abrirTipo('farol');
      },
    });
  }
  /** Histórico das mudanças de data e o motivo de cada uma; `nova` = acabou de mudar a data. */
  function abrirReprogramacoes(b, t, nova = false) {
    let itens = null, falha = '', alvo = null, enviando = false;
    const opcoes = plano.estado.dados?.reprogramacoes?.opcoes || [];
    const lista = () => {
      if (nova) return '';
      if (falha) return `<p class="qm-feriados__erro" role="alert">${esc(falha)}</p>`;
      if (!itens) return '<p class="qm-nota" role="status">Carregando…</p>';
      return `<ul class="qm-feriados">${itens.map((r) => {
        const dias = r.para ? Math.round((new Date(r.para) - new Date(r.de)) / 86400000) : null;
        return `<li${r.id === alvo ? ' class="is-alvo"' : ''}><span><b>${dataBR(r.de)} → ${r.para ? dataBR(r.para) : 'sem data'}${dias === null ? '' : ` (${sinal(dias)})`}</b><small>${r.motivo ? esc(r.motivo_nome) : 'Falta o motivo'}${r.observacao ? ' · ' + esc(r.observacao) : ''}</small><small>${esc(r.autor)}, ${dataBR(r.data)}</small></span>${r.pode_editar ? `<button type="button" class="qd-link" data-op="escolher" data-id="${r.id}">${r.motivo ? 'Corrigir' : 'Informar'}</button>` : ''}</li>`;
      }).join('')}</ul>`;
    };
    const pergunta = () => (nova || alvo
      ? `<label>Observação (opcional)<input name="observacao" maxlength="200" value="${esc(itens?.find((r) => r.id === alvo)?.observacao || '')}"></label>
         <div class="qm-avanco-pop__marcos" role="group" aria-label="Motivo da mudança">${opcoes.map(([id, nome]) => `<button type="button" data-op="motivo:${id}">${esc(nome)}</button>`).join('')}</div>` : '');
    const el = abrirPop(b, {
      tipo: 'dialog', rotulo: nova ? 'Motivo da mudança de data' : `Reprogramações de ${t.nome}`, classe: 'qm-editor', focar: 'button',
      html: `<strong>${nova ? 'Por que a previsão mudou?' : `Reprogramações de ${esc(t.nome)}`}</strong><div data-lista>${lista()}</div><div class="qm-form" data-pergunta>${pergunta()}</div>
        <p class="qm-feriados__erro" role="alert" data-erro></p>${nova ? '<button type="button" class="qd-link qm-depois" data-op="depois">Informar depois</button>' : ''}`,
      aoAcao: (op, botao) => {
        if (op === 'depois') return fecharPop(true);
        if (op === 'escolher') {
          alvo = Number(botao.dataset.id);
          pintar();
          el.querySelector('[data-pergunta] button')?.focus({ preventScroll: true });
        } else if (op.startsWith('motivo:')) enviar(op.slice(7));
      },
    });
    function pintar() {
      if (!el.isConnected) return;
      el.querySelector('[data-lista]').innerHTML = lista();
      el.querySelector('[data-pergunta]').innerHTML = pergunta();
    }
    async function enviar(motivo) {
      if (enviando) return;
      enviando = true;
      const dados = { motivo, observacao: el.querySelector('[name=observacao]').value.trim() };
      if (alvo) dados.id = alvo;
      el.querySelector('[data-erro]').textContent = '';
      const r = await plano.reprogramacoes(t.id, dados);
      enviando = false;
      if (!r.ok) {
        anunciar(r.erro);
        if (el.isConnected) el.querySelector('[data-erro]').textContent = r.erro;
        return;
      }
      anunciar('Motivo registrado.');
      if (nova) { if (el.isConnected) fecharPop(true); return; }
      itens = r.itens;
      alvo = itens.find((x) => !x.motivo)?.id || null;
      pintar();
      el.focus({ preventScroll: true });
    }
    if (!nova) plano.reprogramacoes(t.id).then((r) => {
      if (r.ok) {
        itens = r.itens;
        alvo = itens.find((x) => !x.motivo)?.id || null;
      } else falha = r.erro;
      pintar();
    });
  }
  /** Depois de mudar a previsão, pergunta o motivo nos quadros que acompanham reprogramações. */
  function pedirMotivo(b, t) {
    if (b && plano.estado.dados?.reprogramacoes && !subitens(t).length) abrirReprogramacoes(b, t, true);
  }
  function apontarHoras(b, t) {
    let itens = null, falha = '', enviando = false;
    const lista = () => {
      if (falha) return `<p class="qm-feriados__erro" role="alert">${esc(falha)}</p>`;
      if (!itens) return '<p class="qm-nota" role="status">Carregando…</p>';
      if (!itens.length) return '<p class="qm-nota">Nenhuma hora apontada.</p>';
      return `<ul class="qm-feriados">${itens.map((a) => `<li><span><b>${hora(a.horas)} · ${esc(a.pessoa)}</b><small>${a.data.split('-').reverse().join('/')}${a.descricao ? ' · ' + esc(a.descricao) : ''}</small></span>${a.pode_remover ? `<button type="button" class="qd-link" data-op="remover" data-id="${a.id}" aria-label="Remover ${hora(a.horas)} de ${esc(a.pessoa)}">Remover</button>` : ''}</li>`).join('')}</ul>`;
    };
    const el = abrirPop(b, {
      tipo: 'dialog', rotulo: `Horas de ${t.nome}`, classe: 'qm-editor', focar: '[name=horas]',
      html: `<strong>Horas de ${esc(t.nome)}</strong><div data-lista>${lista()}</div>
        <form class="qm-form">${entrada('Horas', 'horas', '', 'number', 'min="0.01" max="24" step="0.01" required')}${entrada('Data', 'data', ctx.hoje(), 'date', `max="${ctx.hoje()}" required`)}
        ${ctx.podePlanejar ? `<label>Pessoa<select name="pessoa"><option value="">Eu</option>${dados().pessoas.map((p) => `<option value="${esc(p.id)}">${esc(p.nome)}</option>`).join('')}</select></label>` : ''}
        ${entrada('O que foi feito (opcional)', 'descricao', '', 'text', 'maxlength="200"')}<button class="qd-btn qd-btn--primario">Lançar horas</button></form>
        <p class="qm-feriados__erro" role="alert" data-erro></p><p class="qm-nota">Horas gastas não mudam o avanço físico.</p>`,
      aoAcao: (op, alvo) => { if (op === 'remover') enviar({ remover: Number(alvo.dataset.id) }, 'Horas removidas.'); },
    });
    const pintar = () => { if (el.isConnected) el.querySelector('[data-lista]').innerHTML = lista(); };
    async function enviar(corpo, mensagem) {
      if (enviando) return false;
      enviando = true;
      const r = await plano.horas(t.id, corpo);
      enviando = false;
      const erro = r.ok ? '' : r.erro || 'Não foi possível salvar as horas.';
      anunciar(erro || mensagem);
      if (r.ok) { itens = r.itens; falha = ''; pintar(); }
      if (el.isConnected) {
        el.querySelector('[data-erro]').textContent = erro;
        if (r.ok) el.querySelector('[name=horas]').focus({ preventScroll: true });
      }
      return r.ok;
    }
    el.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target, v = Object.fromEntries(new FormData(f));
      if (await enviar(v, `${hora(Number(v.horas))} lançadas em ${t.nome}.`)) f.horas.value = f.descricao.value = '';
    };
    plano.horas(t.id).then((r) => {
      if (itens) return;
      if (r.ok) itens = r.itens;
      else falha = r.erro || 'Não foi possível carregar as horas.';
      pintar();
    });
  }
  const dataValida = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s));
  const numeroBR = (v) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 10 });
  // Tags são valores de texto. As sugestões vêm das linhas do próprio quadro.
  function tagsDe(v) {
    const unicas = new Map();
    for (const tag of String(v || '').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean)) {
      const chave = ctx.normalizar(tag);
      if (!unicas.has(chave)) unicas.set(chave, tag);
    }
    return [...unicas.values()];
  }
  function estiloChip(c, v) {
    const { cor, texto } = cfg.estiloOpcao(c, v);
    return cor ? ` style="background:${cor};color:${texto}"` : '';
  }
  const chipTag = (c, tag) => `<span${estiloChip(c, tag)} data-cor="${ctx.normalizar(tag).charCodeAt(0) % 5}">${esc(tag)}</span>`;
  function editarTags(b, c, v, gravar) {
    const sugestoes = tagsDe([...(c.opcoes || []), ...dados().tarefas.flatMap((t) => tagsDe(valor(c, t)))].join(',')).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const usadas = new Map(sugestoes.map((tag) => [ctx.normalizar(tag), tag]));
    const el = formulario(b, c.nome, entrada('Separe as tags por vírgula', 'v', v, 'text', 'maxlength="4000" placeholder="Ex. Campo, Parada"') +
      `<div class="cc-sugestoes">${sugestoes.map((tag, i) => `<button type="button" data-tag="${i}"${estiloChip(c, tag)}>${esc(tag)}</button>`).join('')}</div>`,
      (f) => {
        const texto = tagsDe(f.get('v')).map((tag) => usadas.get(ctx.normalizar(tag)) || tag).join(', ');
        if (texto.length > 4000) return avisar('Use até 4.000 caracteres nas tags.');
        gravar(texto);
      });
    const campo = el.querySelector('input');
    const marcar = () => {
      const chaves = new Set(tagsDe(campo.value).map(ctx.normalizar));
      el.querySelectorAll('[data-tag]').forEach((x) => x.setAttribute('aria-pressed', String(chaves.has(ctx.normalizar(sugestoes[x.dataset.tag])))));
    };
    campo.oninput = marcar;
    el.querySelector('.cc-sugestoes').onclick = (e) => {
      const alvo = e.target.closest('[data-tag]');
      if (!alvo) return;
      const tag = sugestoes[alvo.dataset.tag], atuais = tagsDe(campo.value);
      campo.value = (alvo.getAttribute('aria-pressed') === 'true' ? atuais.filter((s) => ctx.normalizar(s) !== ctx.normalizar(tag)) : [...atuais, tag]).join(', ');
      marcar();
    };
    marcar();
  }

  function deslocarDia(iso, n) {
    const data = new Date(iso + 'T12:00:00Z');
    data.setUTCDate(data.getUTCDate() + n);
    return data.toISOString().slice(0, 10);
  }
  function segunda(iso) {
    return iso ? deslocarDia(iso, -((new Date(iso + 'T12:00:00Z').getUTCDay() + 6) % 7)) : '';
  }
  function semanaBR(iso) {
    const inicio = segunda(iso), fim = deslocarDia(inicio, 6);
    return `${dataBR(inicio).slice(0, 5)} – ${dataBR(fim)}`;
  }

  // Somente os quadros que usam as colunas remotas consultam o histórico e os vínculos.
  let remotos = null, versaoExtras = 0, timerExtras = 0;
  const precisaExtras = () => painel?.dataset.colunas && layout().colunas.some((c) => ['criacao', 'atualizacao', 'espelho', 'itens'].includes(c.tipo));
  async function carregarExtras() {
    if (!precisaExtras() || document.hidden) return;
    const atual = ++versaoExtras;
    try {
      const novos = await window.orbita.pedir(painel.dataset.colunas);
      if (atual !== versaoExtras || JSON.stringify(novos) === JSON.stringify(remotos)) return;
      remotos = novos;
      ctx.agendarRender();
    } catch {
      if (atual === versaoExtras && !remotos?.erro) {
        remotos = { erro: true };
        ctx.agendarRender();
      }
    }
  }
  if (painel?.dataset.colunas) {
    const atualizar = () => {
      clearTimeout(timerExtras);
      timerExtras = setTimeout(carregarExtras, 200);
    };
    raiz.addEventListener('qd-salvo', atualizar);
    raiz.addEventListener('qd-atualizado', atualizar);
    document.addEventListener('visibilitychange', atualizar);
    setInterval(() => { if (precisaExtras() && (remotos?.erro || layout().colunas.some((c) => c.tipo === 'espelho' || c.tipo === 'itens'))) atualizar(); }, 30000);
    atualizar();
  }

  function calculada(tipo, t) {
    const simples = (texto, ordem = texto, dica = texto) => ({ texto, ordem, dica });
    if (tipo === 'identificador') return simples(t.id);
    if (tipo === 'sequencia') {
      const n = arvore().sequencia.get(t.id);
      return simples(String(n || ''), n);
    }
    if (tipo === 'progresso') {
      const etapas = layout().colunas.filter((c) => c.tipo === 'status' || c.tipo === 'check');
      let feitas = 0, total = 0;
      const linhas = [];
      for (const c of etapas) {
        const v = c.id === 'status' ? t.status : valor(c, t);
        if (c.tipo === 'status' && v === 'cancelado') continue;
        const feita = c.tipo === 'check' ? !!v : c.id === 'status' ? v === 'feito' : categoria(c, v) === 'feito';
        total++;
        if (feita) feitas++;
        linhas.push((feita ? '✓ ' : '○ ') + c.nome);
      }
      return percentual(feitas, total, linhas.join('\n') || 'Adicione colunas de status ou de confirmação.');
    }
    if (!remotos || remotos.erro) return simples('', '', remotos ? 'Dados indisponíveis. Nova tentativa automática.' : 'Aguardando dados do quadro.');
    if (tipo === 'espelho') {
      const ligacao = layout().colunas.find((c) => c.tipo === 'quadro' && valor(c, t));
      if (!ligacao) return simples('', '', 'Escolha um quadro na coluna Conectar quadros.');
      const id = valor(ligacao, t);
      if (!Object.hasOwn(remotos.espelhos, id)) return simples('', '', 'Quadro indisponível ou aguardando sincronização.');
      const q = remotos.espelhos[id];
      return percentual(q.feitas, q.total, `${q.nome} · linhas principais sem canceladas`);
    }
    const evento = remotos.historico[t.id]?.[tipo];
    if (!evento) return simples('', '', 'Sem registro disponível para esta tarefa.');
    const [data, autor] = evento;
    return simples(`${dataBR(data.slice(0, 10))} ${data.slice(11, 16)} · ${autor}`, data);
  }
  function percentual(feitas, total, dica) {
    const pct = total ? Math.round(100 * feitas / total) : null;
    return { texto: total ? pct + '%' : '', ordem: pct, dica, feitas, total };
  }
  function celulaCalculada(c, t) {
    const v = calculada(c.tipo, t);
    if (v.total) {
      const titulo = esc(`${v.feitas} de ${v.total} · ${v.texto}\n${v.dica}`);
      return `<span class="cc-progresso" title="${titulo}" aria-label="${titulo}"><span><i style="width:${v.texto}"></i></span>${v.texto}<small>${v.feitas}/${v.total}</small></span>`;
    }
    return `<span class="cc-leitura" title="${esc(v.dica)}">${esc(v.texto || '—')}</span>`;
  }
  function textoValor(c, v) {
    if (c.tipo === 'semana' && dataValida(v)) return semanaBR(v);
    if (c.tipo === 'check') return v ? 'Sim' : '';
    if (!v) return '';
    if (extras.tem(c)) return extras.texto(c, v);
    if (c.tipo === 'itens') return ((n) => `${n} ${n === 1 ? 'tarefa' : 'tarefas'}`)(conexoes.idsDe(v).length);
    if (c.tipo === 'status' || c.tipo === 'prioridade') return etiquetas(c).find(([id]) => id === v)?.[1] || '';
    if (c.tipo === 'pessoa') return pessoa(v)?.nome || '';
    if (c.tipo === 'quadro') return quadros.find((q) => q.id === v)?.documento__titulo || '';
    if (c.tipo === 'numero') return Number.isFinite(Number(v)) ? X.formatarNumero(c, v) : v;
    if (c.tipo === 'prazo') return dataValida(v) ? ctx.curta(v) : v;
    if (c.tipo === 'crono') {
      const [a, f] = v.split('/');
      return dataValida(a) ? (dataValida(f) ? ctx.intervalo(a, f) : ctx.curta(a)) : v;
    }
    return v;
  }
  /** "empresa.com/x" ganha https://; '' limpa; o que não parece endereço volta null. */
  function linkValido(texto) {
    const v = String(texto || '').trim();
    if (!v) return '';
    if (/\s/.test(v)) return null;
    if (/^[a-z][a-z0-9+.-]*:./i.test(v)) return v;
    return /^[^/]+\.[^/]+/.test(v) ? 'https://' + v : null;
  }
  function celula(c, t) {
    if (CALCULADAS.includes(c.tipo)) return celulaCalculada(c, t);
    if (c.tipo !== 'arquivos' && UNICAS.includes(c.tipo)) return celulaPlano(c, t);
    const v = valor(c, t);
    if (c.tipo === 'info') {
      const nomes = (t.referencias || []).map((r) => r.nome);
      const enviados = arquivos?.rotulo(t.id, t.nome).quantidade || 0;
      if (enviados) nomes.unshift(`${enviados} arquivo(s) na biblioteca`);
      return `<span title="${esc(nomes.join(', '))}" class="qm-info-arquivos">${esc(nomes.join(', ') || '—')}</span>`;
    }
    const conta = c.tipo === 'formula' ? resultado(c, t) : null;
    const texto = conta ? textoResultado(c, conta) : textoValor(c, v);
    const rotulo = `${c.nome} de ${t.nome}`;
    const base = `type="button" data-mod="valor" data-id="${esc(c.id)}" data-tarefa="${esc(t.id)}" data-k="campo:${esc(c.id)}:${esc(t.id)}"`;
    if (extras.tem(c)) return extras.celula(c, t, v, base);
    if (conexoes.tem(c)) return conexoes.celula(c, t, base);
    if (conta?.erro) return `<button ${base} class="qm-cel is-erro" aria-haspopup="dialog" title="${esc(conta.erro)}" aria-label="${esc(rotulo)}: erro. ${esc(conta.erro)}">—</button>`;
    if (c.tipo === 'check')
      return `<button ${base} role="checkbox" aria-checked="${Boolean(v)}" class="qm-cel is-check" aria-label="${esc(rotulo)}">${v ? ico('check') : ''}</button>`;
    if (c.tipo === 'link' && /^https?:\/\//i.test(v))
      return `<span class="qm-link"><a href="${esc(v)}" target="_blank" rel="noopener noreferrer" title="${esc(v)}">${esc(v.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, ''))}</a><button ${base} class="qd-ibtn" aria-haspopup="dialog" aria-label="Editar ${esc(rotulo)}: ${esc(v)}">${ico('lapis')}</button></span>`;
    let classe = '', estilo = '', miolo = esc(texto);
    if (['status', 'prioridade'].includes(c.tipo) && v) [classe, estilo] = [' is-cor', estiloChip(c, v)];
    if (['texto', 'doc', 'longo'].includes(c.tipo)) classe = ' is-texto';
    if (c.tipo === 'tags' && v) miolo = `<span class="cc-tags">${tagsDe(v).map(tag => chipTag(c, tag)).join('')}</span>`;
    if (texto && c.tipo === 'lista') miolo = `<span class="qm-chip-valor"${estiloChip(c, v)}>${esc(texto)}</span>`;
    if (texto && c.tipo === 'crono') miolo = `<span class="qm-periodo">${esc(texto)}</span>`;
    if (texto && c.tipo === 'pessoa') [classe, miolo] = [' is-pessoa', `${ctx.htmlAvatar(pessoa(v), 24)}<span>${esc(texto)}</span>`];
    const abre = ['prazo', 'crono', 'link', 'doc', 'tags', 'semana', 'longo', 'formula'].includes(c.tipo) ? 'dialog' : ['status', 'prioridade', 'pessoa', 'lista', 'quadro'].includes(c.tipo) ? 'menu' : '';
    return `<button ${base} class="qm-cel${classe}"${c.tipo === 'prioridade' ? ` data-prioridade="${esc(v)}"` : ''}${abre ? ` aria-haspopup="${abre}"` : ''} aria-label="${esc(rotulo)}: ${esc(texto || 'vazio')}"${texto ? ` title="${esc(texto)}"` : ''}${estilo}>${miolo}</button>`;
  }
  /** Rodapé do grupo: soma dos números, proporção das etiquetas e intervalo das datas. */
  function resumo(c, lista) {
    const soma = (ns, sufixo = '') => {
      const valores = ns.filter((n) => n !== '' && n != null && Number.isFinite(Number(n)));
      if (!valores.length) return '';
      const total = Math.round(valores.reduce((a, n) => a + Number(n), 0) * 100) / 100;
      return `<span class="qd-sum-num"><span><strong>${total.toLocaleString('pt-BR')}</strong>${sufixo}</span><span class="qd-sum-rotulo">soma</span></span>`;
    };
    const bateria = (itens) => {
      const partes = new Map();
      for (const [nome, cor] of itens) partes.set(nome, { cor, n: (partes.get(nome)?.n || 0) + 1 });
      if (!partes.size) return '';
      const lista = [...partes];
      return `<span class="qd-bateria" role="img" aria-label="Resumo de ${esc(c.nome)}: ${esc(lista.map(([nome, p]) => `${nome}: ${p.n}`).join(', '))}">${lista
        .map(([nome, p]) => `<span style="flex-grow:${p.n};background:${p.cor}" title="${esc(nome)}: ${p.n}"></span>`).join('')}</span>`;
    };
    const rodape = (valor, rotulo) => `<span class="qd-sum-num"><span><strong>${esc(valor)}</strong></span><span class="qd-sum-rotulo">${esc(rotulo)}</span></span>`;
    if (extras.tem(c)) {
      const r = extras.resumo(c, lista.map((t) => valor(c, t)));
      return r ? rodape(r.valor, r.rotulo) : '';
    }
    if (conexoes.tem(c)) {
      const r = conexoes.resumo(c, lista);
      return r ? rodape(r.valor, r.rotulo) : '';
    }
    switch (c.tipo) {
      case 'numero':
      case 'formula': {
        const modo = c.agregar || 'soma', n = X.agregar(modo, lista.map((t) => numeroDe(c, t)));
        if (n === null) return '';
        const nome = { soma: 'soma', media: 'média', mediana: 'mediana', min: 'mínimo', max: 'máximo', contar: 'preenchidas' }[modo];
        // a média de inteiros ganha até duas casas; o resto segue o formato da coluna
        return rodape(modo === 'contar' ? String(n) : X.formatarNumero(c, Number.isInteger(c.casas) ? n : Math.round(n * 100) / 100), nome);
      }
      case 'hh': return soma(lista.map(horasPlanejadas), ' h');
      case 'realizado': return soma(lista.map((t) => horasApontadas(t) || null), ' h');
      case 'peso': return soma(lista.map((t) => t.peso));
      case 'check':
        return lista.length ? `<span class="qd-sum-num"><span><strong>${lista.filter((t) => valor(c, t)).length}</strong> / ${lista.length}</span></span>` : '';
      case 'desvio':
        return bateria(Object.entries(andamento.FAIXAS).flatMap(([k, [, nome, cor]]) => lista.filter((t) => { const d = andamento.desvioDe(t); return d !== null && andamento.faixa(d) === k; }).map(() => [nome, cor])));
      case 'farol':
        return bateria(Object.keys(FAROL).flatMap((k) => lista.filter((t) => farolDe(t)?.[0] === k).map(() => [FAROL[k][0], FAROL[k][2]])));
      case 'lista':
        return c.cores?.length ? bateria(lista.flatMap(t => {
          const v = valor(c, t);
          return v ? [[v, cfg.estiloOpcao(c, v).cor || '#c4c4c4']] : [];
        })) : '';
      case 'status':
      case 'prioridade': {
        const cor = id => cfg.estiloOpcao(c, id).cor;
        return bateria(etiquetas(c).flatMap(([id, nome]) => lista.filter((t) => valor(c, t) === id).map(() => [nome, cor(id)])));
      }
      case 'prazo':
      case 'crono': {
        const datas = lista.flatMap((t) => valor(c, t).split('/')).filter(dataValida).sort();
        return datas.length ? `<span class="qd-sum-${c.tipo}">${esc(ctx.intervalo(datas[0], datas[datas.length - 1]))}</span>` : '';
      }
      default: return '';
    }
  }
  /** Quantos ajustes de cada tipo a visualização tem, para a barra mostrar "Filtro / 2". */
  function ajustes(tipo) {
    const a = aba();
    if (tipo === 'filtros') return Object.values(a.filtros || {}).filter(Boolean).length;
    if (tipo === 'ordenar') return a.ordens?.length || (a.ordenar ? 1 : 0);
    if (tipo === 'agrupar') return a.agrupar ? 1 : 0;
    const cols = [...layout().colunas, ...(ctx.colunasPlano?.() || [])];
    const ocultas = new Set(a.ocultas ?? cols.filter((c) => c.oculta).map((c) => c.id));
    return cols.filter((c) => ocultas.has(c.id)).length;
  }
  /** A busca acha o que a pessoa vê na célula: rótulos, datas em português e resultados de fórmulas. */
  const TOTALIZA = ['formula', 'reflexo', 'numero'];
  const achaNaTela = (t, acha) => layout().colunas.some((c) => acha(ctx.edicao().textoCelula(c, t)) || (TOTALIZA.includes(c.tipo) && acha(formatada(c, t))));
  function formatada(c, t) {
    if (c.tipo === 'formula') return textoResultado(c, resultado(c, t));
    const n = numeroDe(c, t);
    return n == null ? '' : X.formatarNumero(c, n);
  }
  /** Valor em texto simples, para copiar, exportar e saber se a célula está vazia. */
  function textoCelula(c, t) {
    const n = (x) => (x == null || x === '' ? '' : String(x).replace('.', ','));
    const v = valor(c, t);
    if (CALCULADAS.includes(c.tipo)) return calculada(c.tipo, t).texto;
    if (conexoes.tem(c)) return conexoes.texto(c, t);
    switch (c.tipo) {
      case 'semana': return dataValida(v) ? dataBR(v) : v;
      case 'arquivos': return n((arquivos?.rotulo(t.id, t.nome).quantidade || 0) + (t.referencias?.length || 0) || null);
      case 'avanco': return avancoDe(t) === null ? '' : `${n(avancoDe(t))}%`;
      case 'previsto': { const p = previstoDe(t)?.valor; return p == null ? '' : `${n(p)}%`; }
      case 'desvio': { const d = andamento.desvioDe(t); return d === null ? '' : `${n(d)}%`; }
      case 'peso': return n(t.peso);
      case 'hh': return n(horasPlanejadas(t));
      case 'realizado': return n(horasApontadas(t) || null);
      case 'eap': return eap(t);
      case 'conclusao': return t.status === 'feito' && t.conclusao ? dataBR(t.conclusao) : '';
      case 'farol': { const f = farolDe(t); return f ? FAROL[f[0]][1](f[1]) : ''; }
      case 'pendencias': return pendencias?.frase(t) || '';
      case 'reprogramacao': { const r = reprogramacoesDe(t); return r ? `${r.n}× ${sinal(r.dias)}` : ''; }
      case 'depende': return vinculosDe(t).map(nomeVinculo).join(', ');
      case 'folga': {
        const x = noCpm(t);
        return !x || t.status === 'cancelado' ? '' : t.status === 'feito' ? 'Concluída' : x.critica ? 'Crítica' : `${x.folga} d`;
      }
      case 'formula': { const r = resultado(c, t); return typeof r.v === 'number' ? n(r.v) : textoResultado(c, r); }
      case 'info': return (t.referencias || []).map((r) => r.nome).join(', ');
      case 'numero': return n(v);
      case 'prazo': return dataValida(v) ? dataBR(v) : v;
      case 'crono': return v.split('/').filter(Boolean).map((d) => (dataValida(d) ? dataBR(d) : d)).join(' - ');
      default: return textoValor(c, v);
    }
  }
  /** Lista de escolha: busca, item atual marcado, cores das etiquetas e criação de opção ao digitar. */
  function seletor(b, c, v, itens, gravar) {
    const cores = c.tipo === 'status' || c.tipo === 'prioridade';
    const item = ([id, nome]) => {
      const base = `type="button" role="menuitemradio" tabindex="-1" aria-checked="${id === v}" data-op="v:${esc(id)}" data-nome="${esc(ctx.normalizar(nome))}"`;
      const marca = ico('check', 'qd-check');
      const { cor, texto } = cfg.estiloOpcao(c, id);
      if (cores) return `<button ${base} class="qd-op-status"${c.tipo === 'status' && categoria(c, id) === 'feito' ? ' title="Conta como concluído"' : ''} style="--st:${cor};--st-txt:${texto}">${esc(nome)}${marca}</button>`;
      if (cor) return `<button ${base} class="qd-menu-item"><i class="cfg-ponto" style="background:${cor}"></i><span>${esc(nome)}</span>${marca}</button>`;
      return `<button ${base} class="qd-menu-item">${c.tipo === 'pessoa' ? ctx.htmlAvatar(pessoa(id), 26) : ''}<span>${esc(nome)}</span>${marca}</button>`;
    };
    const lista = c.tipo === 'lista', busca = lista || (!cores && itens.length > 7);
    const extras = [
      ...(lista ? ['<button type="button" role="menuitem" tabindex="-1" class="qd-menu-item" data-op="criar" hidden>' + ico('mais') + '<span></span></button>'] : []),
      ...(c.tipo === 'quadro' && itens.some(([id]) => id === v) ? [op('abrir', 'Abrir quadro', 'trocar')] : []),
      ...(v ? [op('limpar', 'Limpar', 'fechar')] : []),
      ...(cores ? [op('etiquetas', 'Editar etiquetas', 'lapis')] : []),
      ...(lista && itens.length ? [op('opcoes', 'Editar opções', 'lapis')] : []),
    ].join('');
    const opcoes = itens.map(item).join('');
    const el = abrirPop(b, {
      rotulo: c.nome,
      classe: cores ? 'qd-pop--status' : 'qd-pop--menu qd-pop--pessoas',
      focar: busca ? '.qd-pessoa-busca' : '',
      html: cores ? opcoes + extras
        : `${busca ? `<input type="search" class="qd-pessoa-busca" maxlength="80" autocomplete="off" placeholder="${lista ? 'Buscar ou criar opção' : 'Buscar'}" aria-label="${lista ? 'Buscar ou criar opção' : 'Buscar'} em ${esc(c.nome)}">` : ''}<div data-livres>${opcoes}</div><p class="qd-menu-rotulo" data-nada hidden>Nada encontrado</p>${extras}`,
      aoAcao: (acao) => {
        if (acao === 'etiquetas') return editarEtiquetas(b, c);
        if (acao === 'opcoes') return editarOpcoes(b, c);
        if (acao === 'abrir') return window.location.assign('../' + encodeURIComponent(v) + '/');
        if (acao === 'limpar') return gravar('');
        if (acao === 'criar') {
          const nova = campo.value.trim().slice(0, 80);
          if (!(c.opcoes ||= []).includes(nova)) c.opcoes.push(nova);
          return gravar(nova);
        }
        gravar(acao.slice(2));
      },
    });
    const campo = el.querySelector('.qd-pessoa-busca');
    if (!campo) return;
    const criar = el.querySelector('[data-op="criar"]');
    const filtrar = () => {
      const q = ctx.normalizar(campo.value), botoes = [...el.querySelectorAll('[data-nome]')];
      for (const x of botoes) x.hidden = !x.dataset.nome.includes(q);
      const achou = botoes.some((x) => !x.hidden);
      if (criar) {
        criar.hidden = !q || botoes.some((x) => x.dataset.nome === q) || (c.opcoes || []).length >= 80;
        criar.querySelector('span').textContent = `Criar “${campo.value.trim()}”`;
      }
      el.querySelector('[data-nada]').hidden = achou || !q || (criar && !criar.hidden);
    };
    campo.addEventListener('input', filtrar);
    campo.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (campo.value.trim()) (el.querySelector('[data-livres] [data-nome]:not([hidden])') || (criar?.hidden ? null : criar))?.click();
    });
    filtrar();
  }
  function editarValor(b, c, t, ev) {
    if (extras.editar(b, c, t, valor(c, t), ev)) return;
    if (conexoes.tem(c)) return conexoes.editar(b, c, t);
    if (c.tipo === 'formula') return configurarFormula(b, c);
    if (['previsto', 'desvio'].includes(c.tipo) || (c.tipo === 'avanco' && !ligadoDe(t))) return andamento.abrir(b, t);
    if (c.tipo === 'avanco') return ligarAvanco(b, t);
    if (c.tipo === 'folga') return abrirTipo('gantt');
    if (c.tipo === 'realizado') return apontarHoras(b, t);
    if (c.tipo === 'farol') return explicarFarol(b, t);
    if (c.tipo === 'pendencias') return pendencias.abrir(t);
    if (c.tipo === 'reprogramacao') return abrirReprogramacoes(b, t);
    if (c.tipo === 'depende') return editarVinculos(b, t);
    if (c.tipo === 'conclusao') {
      return window.calendarioItem(b, t.conclusao || '', null, (d) => {
        if (d > ctx.hoje()) return avisar('A data de conclusão não pode ficar no futuro.');
        if (d) t.conclusao = d;
        else delete t.conclusao;
        salvar();
        render({ foco: b.dataset.k });
        anunciar(d ? `Conclusão em ${dataBR(d)}.` : 'Data de conclusão removida.');
      }, abrirPop, fecharPop, '', 'Data de conclusão');
    }
    if (c.tipo === 'hh') {
      if (!ctx.podePlanejar) return avisar('As horas planejadas são definidas pelo planejamento.');
      if (subitens(t).length) return avisar('As horas desta tarefa são a soma dos subitens. Edite cada subitem.');
      return window.editarCelulaItem(b, t.hh != null ? String(t.hh) : '', { nome: 'Horas planejadas', tipo: 'numero' }, (n) => {
        const x = Number(n);
        if (n === '') delete t.hh;
        else if (x > 0 && x <= 100000) t.hh = x;
        else return avisar('As horas planejadas precisam ser maiores que zero.');
        salvar();
        render();
      });
    }
    if (c.tipo === 'peso') {
      if (!ctx.podePlanejar) return avisar('O peso é definido pelo planejamento.');
      return window.editarCelulaItem(b, t.peso != null ? String(t.peso) : '', { nome: 'Peso', tipo: 'numero' }, (n) => {
        const x = Number(n);
        if (n === '') delete t.peso;
        else if (Number.isFinite(x) && x > 0 && x <= 100000) t.peso = x;
        else return avisar('O peso precisa ser maior que zero.');
        salvar();
        render();
      });
    }
    const v = valor(c, t);
    const gravar = (v) => {
      (t.campos ||= {})[c.id] = v;
      concluir(b.dataset.k);
    };
    if (c.tipo === 'check') return gravar(v ? '' : 'sim');
    if (c.tipo === 'tags') return editarTags(b, c, v, gravar);
    if (c.tipo === 'semana') return window.calendarioItem(b, dataValida(v) ? v : '', null,
      (dia) => gravar(segunda(dia)), abrirPop, fecharPop, '', 'Escolha um dia da semana');
    if (c.tipo === 'longo') return formulario(b, c.nome, area('Texto longo', 'v', v, 4000), (f) => gravar(f.get('v').trim()));
    if (c.tipo === 'quadro' && !quadros.length && !v) return avisar('Crie outro quadro nesta área para conectá-lo.');
    if (['numero', 'texto'].includes(c.tipo)) {
      return window.editarCelulaItem(b, v, c, (n) => {
        (t.campos ||= {})[c.id] = n;
        salvar();
        ctx.agendarRender();
      });
    }
    if (c.tipo === 'prazo' || c.tipo === 'crono') {
      const [a, f] = v.split('/');
      return window.calendarioItem(
        b,
        a,
        c.tipo === 'prazo' ? null : f || '',
        (x, y) => gravar(y ? x + '/' + y : x),
        abrirPop,
        fecharPop,
      );
    }
    const opcoes = {
      status: etiquetas(c),
      pessoa: dados().pessoas.map((p) => [p.id, p.nome]),
      prioridade: etiquetas(c),
      lista: (c.opcoes || []).map((x) => [x, x]),
      quadro: quadros.map((q) => [q.id, q.documento__titulo]),
    };
    if (opcoes[c.tipo]) return seletor(b, c, v, opcoes[c.tipo], gravar);
    if (c.tipo === 'doc') return formulario(b, c.nome, area('Conteúdo', 'v', v, 4000), (f) => gravar(f.get('v').trim()));
    formulario(b, c.nome, entrada('Endereço', 'v', v, 'text', 'maxlength="4000" inputmode="url" placeholder="https://"'), (f, form) => {
      const url = linkValido(f.get('v')), campo = form.elements.v;
      campo.oninput = () => campo.setCustomValidity('');
      if (url !== null) return gravar(url);
      campo.setCustomValidity('Informe um endereço, como empresa.com/arquivo.');
      campo.reportValidity();
    });
  }
  function deslocar(lista, item, d) {
    const i = lista.indexOf(item),
      j = i + d;
    if (j >= 0 && j < lista.length) [lista[i], lista[j]] = [lista[j], lista[i]];
  }
  const visivel = (c) => (aba().ocultas ? !aba().ocultas.includes(c.id) : !c.oculta);
  function opcoesCampo(id) {
    if (id === 'pessoa') return [['', 'Sem responsável'], ...dados().pessoas.map((p) => [p.id, p.nome])];
    if (id === 'status') return etiquetas(coluna('status') || { tipo: 'status' });
    const c = coluna(id);
    if (c?.tipo === 'prioridade' || c?.tipo === 'status') return [['', c.tipo === 'status' ? 'Em branco' : 'Sem prioridade'], ...etiquetas(c)];
    if (c?.tipo === 'pessoa') return [['', 'Em branco'], ...dados().pessoas.map((p) => [p.id, p.nome])];
    if (c?.tipo === 'quadro') return [['', 'Em branco'], ...quadros.map((q) => [q.id, q.documento__titulo])];
    if (c?.tipo === 'check') return [['', 'Desmarcado'], ['sim', 'Marcado']];
    if (id === 'farol') return Object.entries(FAROL).map(([k, [nome]]) => [k, nome]);
    if (id === 'pendencias') return [['', 'Nenhuma aberta'], ['trava', 'Travando'], ['aberta', 'Aberta, sem travar']];
    if (id === 'reprogramacao') return [['', 'Nunca mudou'], ['pendente', 'Falta o motivo'], ['informado', 'Com motivo informado']];
    if (c?.tipo === 'lista') return [['', 'Em branco'], ...(c.opcoes || []).map((n) => [n, n])];
    return [];
  }
  function valorCampo(t, id) {
    if (id === 'status') return ctx.etiquetaStatus(t);
    if (CALCULADAS.includes(id)) return calculada(id, t).texto;
    if (id === 'avanco') return String(avancoDe(t) ?? '');
    if (id === 'previsto') return String(previstoDe(t)?.valor ?? '');
    if (id === 'desvio') return String(andamento.desvioDe(t) ?? '');
    if (id === 'eap') return eap(t);
    if (id === 'farol') return farolDe(t)?.[0] || '';
    if (id === 'pendencias') return !pendencias?.de(t)?.n ? '' : pendencias.travando(t) ? 'trava' : 'aberta';
    if (id === 'reprogramacao') { const r = reprogramacoesDe(t); return !r ? '' : r.pendentes ? 'pendente' : 'informado'; }
    if (id === 'depende') return vinculosDe(t).map(nomeVinculo).join(', ');
    if (id === 'hh') return String(horasPlanejadas(t) ?? '');
    if (id === 'realizado') return String(horasApontadas(t) || '');
    if (id === 'folga') return String(noCpm(t)?.folga ?? '');
    const c = coluna(id);
    if (c?.tipo === 'formula') {
      const { v } = resultado(c, t);
      return v == null ? '' : F.ehData(v) ? v.data : typeof v === 'number' ? String(v) : F.texto(v);
    }
    if (c?.tipo === 'cronometro') return String(numeroDe(c, t) ?? '');
    if (conexoes.tem(c)) return c.tipo === 'reflexo' && conexoes.numero(c, t) !== null ? String(conexoes.numero(c, t)) : conexoes.texto(c, t);
    return id === 'crono' ? t.inicio : String(t[id] ?? t.campos?.[id] ?? '');
  }
  function rotuloCampo(id, v) {
    const opcao = opcoesCampo(id).find(([key]) => key === v)?.[1];
    if (opcao || !v) return opcao || 'Em branco';
    if (id === 'depende') return tarefa(v)?.nome || v;
    if (coluna(id)?.tipo === 'semana' && dataValida(v)) return semanaBR(v);
    if (dataValida(v)) return ctx.curta(v);
    if (id === 'avanco' || id === 'previsto') return `${v}%`;
    if (id === 'desvio') return andamento.sinal(Number(v));
    if (id === 'hh' || id === 'realizado') return hora(Number(v));
    const c = coluna(id);
    if (c?.tipo === 'formula') return Number.isFinite(Number(v)) ? X.formatarNumero(c, v) : v;
    if (c?.tipo === 'cronometro') return X.duracao(Math.round(Number(v) * 3600));
    return (c && textoValor(c, v)) || v;
  }
  const valoresCampo = (t, id) =>
    coluna(id)?.tipo === 'tags' ? tagsDe(valorCampo(t, id)) :
    id === 'pessoa' ? ctx.responsaveis(t) : id === 'depende' ? vinculosDe(t).map((v) => v.id) : [valorCampo(t, id)].filter(Boolean);
  /** Várias escolhas na mesma coluna ficam uma por linha e valem como "ou". */
  const escolhasDe = (v) => (v ? v.split(/\n(?=valor:|vazio:|prazo:)/) : []);
  function combina(t, id, v) {
    const atuais = valoresCampo(t, id);
    if (v === 'vazio:') return !atuais.length;
    if (id === 'prazo' && v.startsWith('prazo:')) {
      const falta = t.prazo ? Math.round((new Date(t.prazo + 'T12:00') - new Date(ctx.hoje() + 'T12:00')) / 864e5) : null;
      if (falta === null) return false;
      if (v === 'prazo:hoje') return falta === 0;
      if (v === 'prazo:semana') return falta >= 0 && falta <= 7;
      return falta < 0 && !['feito', 'cancelado'].includes(t.status);
    }
    return atuais.some((x) => 'valor:' + x === v);
  }
  function filtrada(t) {
    if (!['tabela', 'kanban'].includes(aba().tipo)) return true;
    return combinaFiltros(t, aba().filtros);
  }
  function combinaFiltros(t, filtros) {
    return Object.entries(filtros || {}).every(([id, v]) => escolhasDe(v).some((x) => combina(t, id, x)));
  }
  /** Cor da etiqueta: filtros e grupos usam a mesma da célula. */
  function corDaOpcao(id, v) {
    const c = coluna(id);
    return id === 'farol' ? FAROL[v]?.[2] : c ? cfg.estiloOpcao(c, v).cor : id === 'status' ? ST[v]?.cor : '';
  }
  /** Um bloco por coluna, com as opções e quantas tarefas têm cada uma. */
  function facetas(campos, filtros, lista) {
    const tarefas = lista || dados().tarefas;
    const escolha = ['pessoa', 'status', 'prioridade', 'lista', 'tags', 'semana', 'farol', 'pendencias', 'reprogramacao', 'check', 'quadro'];
    return campos.filter(([id]) => id !== 'arquivos').map(([id, nome]) => {
      const c = coluna(id), marcadas = new Set(escolhasDe(filtros[id])), contagem = new Map();
      for (const t of tarefas) {
        const vs = valoresCampo(t, id);
        for (const v of vs.length ? vs.map((x) => 'valor:' + x) : ['vazio:']) contagem.set(v, (contagem.get(v) || 0) + 1);
      }
      const eEscolha = escolha.includes(id) || escolha.includes(c?.tipo);
      let itens;
      if (id === 'prazo') {
        itens = [['prazo:atrasado', 'Atrasado'], ['prazo:hoje', 'Hoje'], ['prazo:semana', 'Próximos 7 dias']]
          .map(([v, rotulo]) => [v, rotulo, tarefas.filter((t) => combina(t, id, v)).length]);
        if (contagem.has('vazio:')) itens.push(['vazio:', 'Sem prazo', contagem.get('vazio:')]);
        for (const v of marcadas) if (v.startsWith('valor:')) itens.push([v, rotuloCampo(id, v.slice(6)), contagem.get(v) || 0]);
      } else {
        const chaves = new Set([...(eEscolha ? opcoesCampo(id).filter(([v]) => v).map(([v]) => 'valor:' + v) : []), ...contagem.keys(), ...marcadas]);
        // texto e número só viram filtro rápido quando os valores se repetem; para o resto existe a pesquisa
        if (!lista && !eEscolha && !marcadas.size && (chaves.size > 15 || Math.max(0, ...contagem.values()) < 2)) return '';
        const cor = (v) => corDaOpcao(id, v);
        itens = [...chaves].map((v) => [v, rotuloCampo(id, v.startsWith('valor:') ? v.slice(6) : ''), contagem.get(v) || 0, cor(v.slice(6))]);
        if (!eEscolha) itens.sort((x, y) => x[1].localeCompare(y[1], 'pt-BR', { numeric: true }));
        itens = itens.filter(([v, , n]) => n || marcadas.has(v)).sort(([x], [y]) => (x === 'vazio:') - (y === 'vazio:'));
      }
      if (!itens.length) return '';
      return `<fieldset class="qm-faceta"><legend title="${esc(nome)}">${esc(nome)}</legend><div>${itens
        .map(([v, rotulo, n, cor]) => `<label class="qm-faceta__op"><input type="checkbox" name="${esc(id)}" value="${esc(v)}"${marcadas.has(v) ? ' checked' : ''}>${cor ? `<i style="background:${cor}"></i>` : ''}<span title="${esc(rotulo)}">${esc(rotulo)}</span><small>${n}</small></label>`)
        .join('')}</div></fieldset>`;
    }).join('') || '<p class="qm-nota">Preencha as colunas para filtrar por elas.</p>';
  }
  const valorAgrupado = (t) => valorCampo(t, aba().agrupar);
  function gruposDaVisao(tarefas, a = aba()) {
    const presentes = new Set(tarefas.map(t => valorCampo(t, a.agrupar)));
    if (a.vazios) for (const [v] of opcoesCampo(a.agrupar)) presentes.add(v);
    // etiquetas seguem a ordem em que foram definidas; datas, a do calendário; o que está em branco fica no fim
    const ordem = new Map(['lista', 'pessoa', 'quadro'].includes(coluna(a.agrupar)?.tipo) ? [] : opcoesCampo(a.agrupar).map(([v], i) => [v, i]));
    const comparar = ([x, nx], [y, ny]) =>
      ordem.has(x) && ordem.has(y) ? ordem.get(x) - ordem.get(y) : dataValida(x) && dataValida(y) ? x.localeCompare(y) : nx.localeCompare(ny, 'pt-BR', { numeric: true });
    return [...presentes]
      .map((v) => [v, rotuloCampo(a.agrupar, v)])
      .sort((x, y) => !x[0] - !y[0] || comparar(x, y) * (a.grupo_desc ? -1 : 1));
  }
  function aplicarOrdemCartoes(aba, campo, sequencia, msg, foco) {
    const anterior = { ordem_cartoes: aba.ordem_cartoes, ordens: aba.ordens, ordenar: aba.ordenar, desc: aba.desc };
    const ordens = { ...aba.ordem_cartoes };
    if (sequencia) ordens[campo] = sequencia;
    else delete ordens[campo];
    if (Object.keys(ordens).length) aba.ordem_cartoes = ordens;
    else delete aba.ordem_cartoes;
    delete aba.ordenar;
    delete aba.desc;
    delete aba.ordens;
    concluir(foco);
    registrarDesfazer({
      msg,
      desfazer: () => {
        for (const [k, v] of Object.entries(anterior)) {
          if (v === undefined) delete aba[k];
          else aba[k] = v;
        }
        return { foco, msg: 'ordem anterior dos cartões restaurada' };
      },
    });
  }

  function ordenar(ts, a = aba()) {
    const regras = a.ordens || (a.ordenar ? [{ coluna: a.ordenar, desc: a.desc }] : []);
    const chave = (t, id) => {
      const c = coluna(id);
      if (c?.tipo === 'arquivos')
        return (arquivos?.rotulo(t.id, t.nome).quantidade || 0) + (t.referencias?.length || 0);
      if (CALCULADAS.includes(id)) return calculada(id, t).ordem;
      if (conexoes.tem(c)) return c.tipo === 'reflexo' ? conexoes.numero(c, t) ?? conexoes.texto(c, t) : conexoes.texto(c, t);
      if (c?.tipo === 'semana') return valor(c, t);
      if (c?.tipo === 'formula' || c?.tipo === 'numero' || extras.numero(c || {}, '') !== undefined) {
        const n = numeroDe(c, t);
        return n ?? (c.tipo === 'formula' ? valorCampo(t, id) || null : null);
      }
      if (c?.tipo === 'farol') {
        // pela urgência; dentro dela, quem está mais atrasado ou mais perto de vencer
        const f = farolDe(t), falta = ['vence', 'no_prazo'].includes(f?.[0]);
        return f ? Object.keys(FAROL).indexOf(f[0]) * 100000 + (falta ? f[1] : -(f[1] || 0)) : null;
      }
      if (c?.tipo === 'pendencias') return pendencias?.de(t)?.n ? pendencias.de(t).n + (pendencias.travando(t) ? 1000 : 0) : 0;
      if (c?.tipo === 'reprogramacao') return reprogramacoesDe(t)?.n || 0;
      const v = valorCampo(t, id);
      if (['avanco', 'previsto', 'desvio', 'peso', 'folga', 'hh', 'realizado'].includes(c?.tipo)) return v ? Number(v) : null;
      return rotuloCampo(id, v);
    };
    if (!regras.length) return ts;
    return ts.sort((x, y) => {
      for (const r of regras) {
        const a = chave(x, r.coluna),
          b = chave(y, r.coluna);
        const cmp =
          typeof a === 'number' && typeof b === 'number'
            ? a - b
            : String(a ?? '').localeCompare(String(b ?? ''), 'pt-BR', { numeric: true });
        if (cmp) return cmp * (r.desc ? -1 : 1);
      }
      return 0;
    });
  }
  /** "Filtrar" no menu da coluna: as opções dela para marcar; quando ela não tem opções que se repetem, uma regra já com a coluna escolhida. */
  function filtrarColuna(b, id) {
    const c = coluna(id);
    if (!facetas([[id, c?.nome || 'Tarefa']], aba().filtros || {}).startsWith('<fieldset')) return regras.abrirFiltro(b, id);
    opcoesTabela(b, 'filtros', id);
  }
  function opcoesTabela(b, modo = b.dataset.mod, so = '') {
    const
      atual = aba(),
      original = structuredClone(atual),
      config = structuredClone(atual),
      cols = layout().colunas;
    const campos = [
      ['nome', 'Tarefa'],
      ['pessoa', 'Responsável'],
      ['status', 'Status'],
      ['prazo', 'Prazo'],
      ...cols.filter((c) => !['nome', 'pessoa', 'status', 'prazo'].includes(c.id)).map((c) => [c.id, c.nome]),
    ];
    const titulos = {
      ordenar: 'Classificar tarefas',
      visibilidade: 'Mostrar ou ocultar colunas',
      agrupar: 'Agrupar tarefas',
      filtros: so ? `Filtrar por ${coluna(so)?.nome || 'tarefa'}` : 'Filtros rápidos',
      'busca-opcoes': 'Opções de pesquisa',
    };
    const ordens = config.ordens || (config.ordenar ? [{ coluna: config.ordenar, desc: config.desc }] : []);
    const ordemHTML = () =>
      ordens
        .map(
          (r, i) =>
            `<div class="qm-regra">${escolha('Coluna', 'coluna', campos, r.coluna)}${escolha(
              'Direção',
              'direcao',
              [
                ['asc', 'Crescente'],
                ['desc', 'Decrescente'],
              ],
              r.desc ? 'desc' : 'asc',
            )}<button type="button" data-remover-regra="${i}" aria-label="Remover classificação">×</button></div>`,
        )
        .join('');
    const filtros = (config.filtros ||= {});
    const ocultas = new Set(config.ocultas ?? cols.filter((c) => c.oculta).map((c) => c.id));
    const campoKanban = atual.agrupar || 'status';
    const manual = atual.tipo === 'kanban' && atual.ordem_cartoes?.[campoKanban]?.length;
    const corpo = {
      ordenar: () =>
        `${atual.tipo === 'kanban' ? `<p class="qm-nota">Arrastar um cartão dentro da coluna substitui a classificação desta aba pela ordem manual.</p>` : ''}
        ${manual ? '<button class="qd-link" type="button" data-ordem-quadro>Restaurar ordem da tabela neste agrupamento</button>' : ''}
        <div data-regras>${ordemHTML()}</div><button type="button" data-nova-regra>＋ Nova classificação</button>`,
      visibilidade: () =>
        `<input type="search" data-acha-coluna aria-label="Encontrar colunas" placeholder="Encontrar colunas"><div class="qm-col-check"><label><input type="checkbox" data-todas> Todas as colunas</label>${[...cols, ...(ctx.colunasPlano?.() || [])].map((c) => `<label data-col="${esc(c.id)}"><input type="checkbox" value="${esc(c.id)}" ${ocultas.has(c.id) ? '' : 'checked'}> ${esc(c.nome)}</label>`).join('')}</div>`,
      agrupar: () =>
        `<div class="qm-config-row">${escolha('Agrupar por', 'agrupar', campos, config.agrupar, 'Sem agrupamento')}${escolha(
          'Classificar grupos',
          'classificacao',
          [
            ['asc', 'Crescente'],
            ['desc', 'Decrescente'],
          ],
          config.grupo_desc ? 'desc' : 'asc',
        )}</div><label class="qm-check"><input type="checkbox" name="vazios" ${config.vazios ? 'checked' : ''}> Mostrar grupos vazios</label>`,
      filtros: () => `<div class="qm-facetas">${facetas(campos, filtros)}</div>`,
      'busca-opcoes': () =>
        escolha(
          'Pesquisar em',
          'escopo',
          [
            ['tudo', 'Tarefas, responsáveis e valores'],
            ['nome', 'Somente nos nomes'],
          ],
          ui.escopoBusca || 'tudo',
        ),
    }[modo];
    if (modo === 'ordenar' && !ordens.length) ordens.push({ coluna: '', desc: false }); // só ordena depois que a coluna é escolhida
    const el = abrirPop(b, {
      tipo: 'dialog',
      rotulo: titulos[modo],
      classe: `qm-ajustes${modo === 'filtros' ? ' qm-ajustes--filtros' : ''}`,
      alinhar: 'inicio',
      html: `<form class="qm-form"><h3>${titulos[modo]}${modo === 'filtros' ? '<button type="button" class="qd-link" data-limpar-filtros>Limpar tudo</button>' : ''}</h3>${corpo()}<footer><button class="qd-btn qd-btn--primario" type="submit">Concluir</button>${modo !== 'busca-opcoes' ? '<button class="qd-btn qd-btn--contorno" type="submit" value="nova">Salvar como nova visualização</button>' : ''}</footer></form>`,
    });
    const form = el.querySelector('form');
    // os outros filtros continuam no formulário, só que escondidos: "Concluir" não os perde
    if (so) for (const f of form.querySelectorAll('.qm-faceta')) f.hidden = !f.querySelector(`[name="${CSS.escape(so)}"]`);
    const valoresOrdem = () =>
      Array.from(form.querySelectorAll('.qm-regra'), (r) => ({
        coluna: r.querySelector('[name=coluna]').value,
        desc: r.querySelector('[name=direcao]').value === 'desc',
      }));
    const todas = form.querySelector('[data-todas]');
    const caixas = () => Array.from(form.querySelectorAll('[data-col] input'));
    function atualizarTodas() {
      if (todas) {
        todas.checked = caixas().every((x) => x.checked);
        todas.indeterminate = !todas.checked && caixas().some((x) => x.checked);
      }
    }
    atualizarTodas();
    /** Cada escolha aparece no quadro na hora; "Concluir" só fecha. */
    function aplicar() {
      const f = new FormData(form), antes = JSON.stringify(atual);
      if (modo === 'busca-opcoes') ui.escopoBusca = f.get('escopo');
      else {
        if (modo === 'agrupar')
          Object.assign(config, {
            agrupar: f.get('agrupar'),
            grupo_desc: f.get('classificacao') === 'desc',
            vazios: f.has('vazios'),
          });
        if (modo === 'ordenar') {
          delete config.ordenar;
          delete config.desc;
          delete atual.ordenar;
          delete atual.desc;
          config.ordens = valoresOrdem().filter((r) => r.coluna);
          if (!config.ordens.length && !atual.ordens) delete config.ordens;
        }
        if (modo === 'filtros') {
          config.filtros = {};
          for (const [id, v] of f) {
            const junto = config.filtros[id] ? `${config.filtros[id]}\n${v}` : v;
            if (junto.length <= 4000) config.filtros[id] = junto;
          }
        }
        if (modo === 'visibilidade')
          config.ocultas = caixas()
            .filter((x) => !x.checked)
            .map((x) => x.value);
        if (JSON.stringify(config) === antes) return;
        Object.assign(atual, structuredClone(config));
        salvar();
      }
      render();
    }
    form.oninput = (e) => {
      if (e.target === todas)
        caixas().forEach((x) => {
          x.checked = todas.checked;
        });
      if (e.target.matches('[data-acha-coluna]'))
        for (const l of form.querySelectorAll('[data-col]'))
          l.hidden = !l.textContent.toLowerCase().includes(e.target.value.toLowerCase());
      atualizarTodas();
    };
    form.onchange = (e) => {
      if (!e.target.matches('[data-acha-coluna]')) aplicar();
    };
    form.onclick = (e) => {
      if (e.target.matches('[data-ordem-quadro]')) {
        aplicarOrdemCartoes(atual, campoKanban, null, 'Ordem da tabela restaurada.');
        return;
      }
      if (e.target.matches('[data-limpar-filtros]'))
        form.querySelectorAll('.qm-faceta:not([hidden]) input').forEach((x) => {
          x.checked = false;
        });
      if (e.target.matches('[data-nova-regra],[data-remover-regra]')) {
        ordens.splice(0, ordens.length, ...valoresOrdem());
        if (e.target.dataset.removerRegra !== undefined)
          ordens.splice(Number(e.target.dataset.removerRegra), 1);
        else if (ordens.length < 10) ordens.push({ coluna: '', desc: false });
        form.querySelector('[data-regras]').innerHTML = ordemHTML();
      }
      if (e.target.matches('[data-limpar-filtros],[data-remover-regra]')) aplicar();
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      aplicar();
      if (e.submitter?.value === 'nova') {
        if (layout().abas.length >= 80) {
          anunciar('Limite de visualizações atingido.');
          return;
        }
        formulario(
          b,
          'Nova visualização',
          entrada('Nome', 'nome', atual.tipo === 'kanban' ? 'Kanban personalizado' : 'Tabela personalizada', 'text', 'maxlength="80" required'),
          (fd) => {
            const nome = fd.get('nome').trim();
            if (!nome) return;
            const nova = { ...config, id: uid('v'), nome };
            // os ajustes ficam na visualização nova; a de origem volta a ser como era
            for (const k of Object.keys(atual)) delete atual[k];
            Object.assign(atual, original);
            layout().abas.push(nova);
            trocarVisao(nova.id, true);
          },
        );
      } else fecharPop(true);
    };
  }
  function menuAbas(b) {
    menu(
      b,
      'Visualizações de quadro',
      [...(EU ? [['minhas', 'Tarefas atribuídas a mim']] : []), ...Object.entries(vistas)]
        .filter(([id]) => id !== 'formulario' || ctx.podePlanejar)
        .map(([id, n]) => `<button type="button" class="qd-menu-item qm-widget-op" role="menuitem" data-op="${id}"><i>${ico(SOBRE_VISTAS[id][0])}</i><span><strong>${esc(n)}</strong><small>${SOBRE_VISTAS[id][1]}</small></span></button>`),
      (tipo) => {
        if (layout().abas.length >= 80) {
          anunciar('Limite de visualizações atingido.');
          return;
        }
        const a = tipo === 'minhas' ? minhasTarefas(uid('m')) : catalogo(tipo, vistas[tipo]);
        if (tipo === 'painel') a.widgets = vis.padrao();
        if (tipo === 'calendario') a.data = vis.dataInicial();
        layout().abas.push(a);
        trocarVisao(a.id, true);
      },
      'qm-vistas',
    );
  }
  function menuAba(b) {
    const a = aba(),
      itens = [
        op('nome', 'Renomear', 'lapis'),
        op('antes', 'Mover para a esquerda', 'subir'),
        op('depois', 'Mover para a direita', 'descer'),
        op('exportar', 'Exportar visualização para Excel', 'exportar'),
      ];
    if (a.id !== 'tabela') itens.push(op('excluir', 'Excluir visualização', 'lixeira'));
    menu(b, a.nome, itens, (acao) => {
      if (acao === 'nome') return renomear(b, a);
      if (acao === 'exportar') { fecharPop(false); return ctx.exportar(); }
      if (acao === 'excluir')
        return remover(() => layout().abas, a, 'Visualização excluída.', () => (ui.visao = 'tabela'));
      deslocar(layout().abas, a, acao === 'antes' ? -1 : 1);
      concluir();
    });
  }
  let arraste = null;
  function listaMovel(tipo) {
    if (tipo === 'subcoluna') return ctx.colunasSubitens();
    return { coluna: layout().colunas, aba: layout().abas, grupo: dados().grupos, widget: aba().widgets }[
      tipo
    ];
  }
  raiz.addEventListener('dragstart', (e) => {
    const el = e.target.closest('[data-arrastar]');
    if (!el) return;
    arraste = { tipo: el.dataset.arrastar, id: el.dataset.chave };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', arraste.id);
    const nome = listaMovel(arraste.tipo)?.find((x) => x.id === arraste.id)?.nome;
    if (nome) window.orbitaArraste.voar(e, window.orbitaArraste.etiqueta(nome), raiz, { left: e.clientX - 24, top: e.clientY - 17, width: Math.min(280, 40 + nome.length * 8), height: 34 });
  });
  function destino(e) {
    const el = e.target.closest('[data-arrastar]');
    return el?.dataset.arrastar === arraste?.tipo ? el : null;
  }
  raiz.addEventListener('dragenter', (e) => { if (arraste && destino(e)) e.preventDefault(); });
  raiz.addEventListener('dragover', (e) => {
    if (arraste && destino(e)) {
      e.preventDefault();
      const el = destino(e), lista = listaMovel(arraste.tipo), lugar = (id) => lista.findIndex((x) => x.id === id);
      if (el.dataset.chave === arraste.id) return;
      el.classList.add('qm-destino');
      el.classList.toggle('is-depois', lugar(arraste.id) < lugar(el.dataset.chave));
    }
  });
  raiz.addEventListener('dragleave', (e) => {
    e.target.closest('[data-arrastar]')?.classList.remove('qm-destino');
  });
  raiz.addEventListener('drop', (e) => {
    if (!arraste) return;
    window.orbitaArraste.pousar();
    const el = destino(e),
      origem = arraste;
    arraste = null;
    if (!el) return;
    e.preventDefault();
    el.classList.remove('qm-destino');
    const lista = listaMovel(origem.tipo),
      i = lista.findIndex((x) => x.id === origem.id),
      j = lista.findIndex((x) => x.id === el.dataset.chave);
    if (i >= 0 && j >= 0 && i !== j) {
      lista.splice(j, 0, lista.splice(i, 1)[0]);
      if (origem.tipo === 'subcoluna') aba().subcolunas = lista.map(c => c.id);
      concluir();
    }
  });
  raiz.addEventListener('dragend', () => {
    if (arraste) window.orbitaArraste.pousar();
    arraste = null;
    raiz.querySelectorAll('.qm-destino').forEach((x) => x.classList.remove('qm-destino'));
  });
  raiz.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mod]');
    if (!b) return;
    const c = coluna(b.dataset.id);
    switch (b.dataset.mod) {
      case 'colunas':
        adicionarColuna(b);
        break;
      case 'novo-demo':
        novoDemo(b);
        break;
      case 'descricao':
        if (c?.descricao) verDescricao(b.closest('.qm-cab'), c);
        break;
      case 'coluna':
        menuColuna(b, b.dataset.id === 'nome' ? principal() : c || ctx.colunasPlano().find(x => x.id === b.dataset.id));
        break;
      case 'valor':
        editarValor(b, c, tarefa(b.dataset.tarefa), e);
        break;
      case 'andamento':
        andamento.abrir(b, tarefa(b.dataset.tarefa));
        break;
      case 'cronometro':
        extras.cronometro(b, c, tarefa(b.dataset.tarefa));
        break;
      case 'vistas':
        menuAbas(b);
        break;
      case 'avancado':
        regras.abrirFiltro(b);
        break;
      case 'realce':
        regras.abrirCores(b);
        break;
      case 'busca-opcoes':
      case 'filtros':
      case 'ordenar':
      case 'agrupar':
      case 'visibilidade':
        opcoesTabela(b);
        break;
      case 'aba':
        menuAba(b);
        break;
      case 'registro':
        registro();
        break;
      case 'referencia':
        abrirReferencia(b, tarefa(b.dataset.tarefa), Number(b.dataset.i));
        break;
      default:
        vis.acao(b);
    }
  });

  function menuArquivos(b, t) {
    if (ctx.abrirArquivos) ctx.abrirArquivos(t.id);
  }

  function referencia(t, r) {
    const atual = tarefa(t.id);
    if (!atual) {
      fecharPop(false);
      anunciar('A tarefa foi removida.');
      return;
    }
    if ((atual.referencias?.length || 0) >= 80) {
      anunciar('Limite de anexos por referência atingido.');
      return;
    }
    (atual.referencias ||= []).push(r);
    concluir();
    anunciar('Arquivo anexado.');
  }
  async function blobLocal(acao, id, arquivo) {
    const db = await new Promise((resolve, reject) => {
      const pedido = indexedDB.open('orbita-anexos-demo', 1);
      pedido.onupgradeneeded = () => pedido.result.createObjectStore('arquivos');
      pedido.onsuccess = () => resolve(pedido.result);
      pedido.onerror = () => reject(pedido.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('arquivos', acao === 'get' ? 'readonly' : 'readwrite');
        const store = tx.objectStore('arquivos');
        const req = acao === 'get' ? store.get(id) : store.put(arquivo, id);
        tx.oncomplete = () => resolve(req.result);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }
  async function anexarBinario(t, file, operacao) {
    if (arquivos) return arquivos.enviarArquivo(t, file, operacao);
    if (!/\.(jpe?g|png|gif|webp|pdf|docx?|xlsx?|pptx?)$/i.test(file.name))
      throw new Error('Selecione uma imagem, PDF ou documento do Office.');
    if (file.size > 25 * 1024 * 1024) throw new Error('O arquivo excede o limite de 25 MB.');
    if ((t.referencias?.length || 0) >= 80) throw new Error('Limite de anexos atingido.');
    const id = uid('f');
    await blobLocal('put', id, file);
    referencia(t, { tipo: 'local', nome: file.name.slice(0, 120), valor: id });
  }
  function abrirReferencia(b, t, i) {
    const r = t.referencias[i];
    if (!r) return;
    const itens = [
      op(
        'abrir',
        r.tipo === 'doc' ? 'Editar documento' : r.tipo === 'link' ? 'Abrir link' : 'Baixar arquivo',
        'arquivo',
      ),
      op('remover', 'Remover anexo', 'lixeira'),
    ];
    menu(b, r.nome, itens, async (acao) => {
      if (acao === 'remover') {
        t.referencias.splice(i, 1);
        concluir();
        return;
      }
      if (r.tipo === 'doc') {
        formulario(b, r.nome, area('Conteúdo', 'doc', r.valor, 4000), (f) => {
          const v = f.get('doc').trim();
          if (v) {
            r.valor = v;
            concluir();
          }
        });
        return;
      }
      if (r.tipo === 'link') {
        if (/^https?:\/\//i.test(r.valor)) window.open(r.valor, '_blank', 'noopener,noreferrer');
      } else {
        try {
          const file = await blobLocal('get', r.valor);
          const link = document.createElement('a');
          link.href = URL.createObjectURL(file);
          link.download = r.nome;
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        } catch {
          anunciar('Este arquivo não está disponível neste navegador.');
        }
      }
      fecharPop(true);
    });
  }
  return {
    layout,
    tipos,
    aba,
    abas,
    ordenar,
    visivel,
    filtrada,
    regras,
    valorAgrupado,
    gruposDaVisao,
    corDaOpcao,
    valorCampo,
    cabecalho,
    alcaLargura,
    combinaFiltros,
    botaoColuna,
    travada,
    etapas,
    podeEtapas,
    pendencias,
    andamento,
    tituloTarefa: gid => botaoColuna(principal(), gid),
    estiloOpcao: cfg.estiloOpcao,
    ordenarPorAlca: cfg.ordenarPorAlca,
    aplicarOrdemCartoes,
    categoria,
    celula,
    etiquetas,
    editarEtiquetas,
    menuArquivos,
    abrirReferencia,
    anexarBinario,
    navegacaoDemo,
    vista: vis.html,
    vistaDesenhada: vis.desenhada,
    graficos: vis.graficos,
    ligadas: (c, t) => conexoes.ligadas(c, t),
    abrirTipo,
    avancoDe,
    pedirMotivo,
    eap,
    temSubitens: (t) => subitens(t).length > 0,
    folhasDe,
    resumo,
    ajustes,
    textoCelula, achaNaTela,
    linkValido, tagsDe, segunda, coluna, numeroDe,
    ligadoDe,
    quadros: quadros.map((q) => [q.id, q.documento__titulo]),
    recalcularArvore: () => { arvoreAtual = null; },
    arrastando: () => !!arraste,
  };
};
