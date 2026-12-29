/* As abas que a equipe cria na janela da tarefa: cada uma junta ferramentas (campos, tabela, gráfico, Gantt, arquivos…).
   As abas valem para todas as tarefas do quadro (dados.layout.visoes); a ordem e as escondidas são de cada pessoa, neste navegador.
   Aqui também fica quem acompanha a tarefa. O servidor confere tudo em orbita/visoes_item.py. */
window.criarVisoesItem = function (ctx) {
  'use strict';
  const { raiz, esc, ico, dados, tarefa, salvar, render, modulos, celula, estilo, abrirPop, fecharPop, itemMenu, avisar, registrarDesfazer, uid, pessoa, avatar, etiqueta, filhos, plural, normalizar } = ctx;
  const SEP = '<div role="separator" class="qd-menu-sep"></div>';
  const PADRAO = [['3', 'Campos'], ['0', 'Atualizações'], ['1', 'Arquivos'], ['2', 'Log de atividade']];
  const MAX = 20, MAX_LINHAS = 100, MAX_ESCOLHIDAS = 50;
  // tipo → [nome, ícone, para que serve]
  const FERRAMENTAS = {
    info: ['Informações', 'formulario', 'Os campos da tarefa que você escolher'],
    arquivos: ['Galeria de arquivos', 'galeria', 'Os arquivos desta tarefa'],
    texto: ['Campo de texto', 'documento', 'Um texto longo, como a descrição'],
    conectados: ['Tarefas conectadas', 'elo', 'As tarefas ligadas de outros quadros'],
    subitens: ['Subitens', 'grupo', 'As etapas desta tarefa, com status e prazo'],
    tabela: ['Tabela', 'tabela', 'Outras tarefas do quadro, escolhidas por você'],
    grafico: ['Gráfico', 'grafico', 'Tarefas por status ou por pessoa'],
    gantt: ['Gantt', 'gantt', 'As datas numa linha do tempo'],
    emails: ['E-mails', 'balao', 'O que chegou na tarefa por e-mail'],
    atividade: ['Atividade', 'saude', 'As últimas mudanças da tarefa'],
  };
  const PRINCIPAIS = ['info', 'arquivos', 'texto', 'conectados', 'subitens'];
  // o que a aba nova já traz: [nome, ícone, para que serve, ferramentas]
  const MODELOS = [
    ['Cartão da tarefa', 'formulario', 'Os campos principais juntos', ['info']],
    ['Descrição da tarefa', 'documento', 'Um texto longo sobre a tarefa', ['texto']],
    ['Tabela', 'tabela', 'Outras tarefas que têm a ver com esta', ['tabela']],
    ['Gráfico', 'grafico', 'O andamento dos subitens', ['grafico']],
    ['Gantt', 'gantt', 'Os subitens numa linha do tempo', ['gantt']],
    ['Galeria de arquivos', 'galeria', 'Os arquivos desta tarefa', ['arquivos']],
    ['Painel', 'painel', 'Campos, gráfico, Gantt e subitens', ['info', 'grafico', 'gantt', 'subitens']],
    ['E-mails e atividades', 'balao', 'E-mails recebidos e o que mudou', ['emails', 'atividade']],
  ];
  const FONTES = { subitens: 'Subitens desta tarefa', escolhidas: 'Tarefas que eu escolher', grupo: 'Todas do mesmo grupo', quadro: 'Todas do quadro' };
  const leitura = () => raiz.classList.contains('is-leitura');
  const layout = () => modulos.layout();
  const todas = () => layout().visoes || [];
  const visao = (id) => todas().find((v) => v.id === id);
  const ferramenta = (id) => { for (const v of todas()) { const f = v.ferramentas.find((x) => x.id === id); if (f) return { v, f }; } return {}; };
  const colunas = () => layout().colunas;
  function guardar() {
    if (salvar() === false) return false;
    render();
    return true;
  }

  // ------------------------------------------------------------ as abas: ordem e escondidas são só desta pessoa
  const painel = document.getElementById('qd-compartilhado');
  const EU = painel?.dataset.pessoa || '';
  const CHAVE = `orbita-visoes-item-${EU}-${painel?.dataset.quadro || 'demo'}`;
  let minhas = { ordem: [], ocultas: [] };
  try {
    const lidas = JSON.parse(localStorage.getItem(CHAVE));
    for (const k of ['ordem', 'ocultas']) if (Array.isArray(lidas?.[k])) minhas[k] = lidas[k].filter((x) => typeof x === 'string');
  } catch { /* sem armazenamento: a ordem padrão */ }
  function lembrar(mudanca) {
    minhas = { ...minhas, ...mudanca };
    try { localStorage.setItem(CHAVE, JSON.stringify(minhas)); } catch { /* vale só enquanto a página estiver aberta */ }
  }
  /** Todas as abas, na ordem desta pessoa: { chave, nome, visao }. */
  function ordenadas() {
    const item = (v) => ({ chave: v.id, nome: v.nome, visao: v });
    const base = [...todas().filter((v) => v.fixa).map(item), ...PADRAO.map(([chave, nome]) => ({ chave, nome })), ...todas().filter((v) => !v.fixa).map(item)];
    const lugar = (x) => { const i = minhas.ordem.indexOf(x.chave); return i < 0 ? Infinity : i; };
    return minhas.ordem.length ? base.map((x, i) => [x, i]).sort(([a, i], [b, j]) => (lugar(a) === lugar(b) ? i - j : lugar(a) - lugar(b))).map(([x]) => x) : base;
  }
  const abas = (atual) => ordenadas().filter((x) => x.chave === atual || !minhas.ocultas.includes(x.chave));
  /** A aba fixada para a equipe é a primeira a abrir. */
  const inicial = () => abas('').find((x) => x.visao?.fixa)?.chave;
  function moverAba(chave, passo) {
    const lista = ordenadas(), vistas = abas(chave).map((x) => x.chave), vizinha = vistas[vistas.indexOf(chave) + passo];
    if (!vizinha) return;
    const ordem = lista.map((x) => x.chave), i = ordem.indexOf(chave);
    ordem.splice(i, 1);
    ordem.splice(ordem.indexOf(vizinha) + (passo > 0 ? 1 : 0), 0, chave);
    lembrar({ ordem });
    ctx.pintarAbas();
  }
  function ocultar(chave, sim) {
    lembrar({ ocultas: sim ? [...new Set([...minhas.ocultas, chave])] : minhas.ocultas.filter((x) => x !== chave) });
    ctx.pintarAbas();
  }

  const opcao = (op, [nome, icone, texto]) => `<button type="button" class="qd-menu-item qm-widget-op" role="menuitem" tabindex="-1" data-op="${esc(op)}"><i>${ico(icone)}</i><span><strong>${esc(nome)}</strong><small>${esc(texto)}</small></span></button>`;
  function menuNova(b) {
    const escondidas = minhas.ocultas.filter((c) => ordenadas().some((x) => x.chave === c)).length;
    abrirPop(b, {
      classe: 'qd-pop--menu qi-mais', rotulo: 'Adicionar visualização à tarefa', alinhar: 'inicio',
      html: (leitura() ? '' : `<p class="qd-menu-rotulo" aria-hidden="true">Visualizações da tarefa</p>${MODELOS.map((m, i) => opcao(String(i), m)).join('')}${SEP}`)
        + itemMenu('gerenciar', escondidas ? `Gerenciar visualizações (${plural(escondidas, 'oculta', 'ocultas')})` : 'Gerenciar visualizações', 'ajustes'),
      aoAcao: (op) => {
        fecharPop(false);
        if (op === 'gerenciar') return gerenciar(b);
        if (todas().length >= MAX) return avisar(`O quadro comporta até ${MAX} visualizações da tarefa.`);
        const [nome, , , tipos] = MODELOS[op], iguais = todas().filter((v) => v.nome.replace(/ \d+$/, '') === nome).length;
        const nova = { id: uid('v'), nome: iguais ? `${nome} ${iguais + 1}` : nome, por: ctx.autor(), em: ctx.hoje(), ferramentas: [] };
        for (const tipo of tipos) nova.ferramentas.push(criarFerramenta(tipo, nova));
        if (tipos.length > 2) for (const f of nova.ferramentas) if (['grafico', 'gantt'].includes(f.tipo)) f.meia = true; // lado a lado
        (layout().visoes ||= []).push(nova);
        if (salvar() === false) return;
        ctx.ir(nova.id);
        render();
      },
    });
  }
  function gerenciar(b) {
    const el = abrirPop(b, {
      tipo: 'dialog', classe: 'qi-escolha', rotulo: 'Gerenciar visualizações',
      html: `<strong>Gerenciar visualizações</strong><p class="qm-nota">O que você esconder some só para você.</p><div class="qi-escolha__lista">${ordenadas().map((x) =>
        `<label><input type="checkbox" value="${esc(x.chave)}"${minhas.ocultas.includes(x.chave) ? '' : ' checked'}${x.chave === '3' ? ' disabled' : ''}><span>${esc(x.nome)}</span>${x.visao?.fixa ? '<small>fixada</small>' : ''}</label>`).join('')}</div>`,
    });
    el.addEventListener('change', (e) => ocultar(e.target.value, !e.target.checked));
  }
  function menuAba(b, id) {
    const v = visao(id);
    if (!v) return;
    const lista = abas(id), i = lista.findIndex((x) => x.chave === id), dono = dados().pessoas.find((p) => p.nome === v.por || p.nome.split(' ')[0] === v.por);
    const pode = !leitura();
    abrirPop(b, {
      classe: 'qd-pop--menu', rotulo: `Opções da visualização “${v.nome}”`, alinhar: 'inicio',
      html: (v.por ? `<p class="qi-criada">${dono ? avatar(dono, 28) : ''}<span>Criada por ${esc(v.por)}${v.em ? `<small>${esc(new Date(`${v.em}T12:00`).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' }))}</small>` : ''}</span></p>${SEP}` : '')
        + (pode ? itemMenu('fixar', v.fixa ? 'Desafixar visualização' : 'Fixar visualização', 'subir') : '')
        + itemMenu('gerenciar', 'Gerenciar visualizações', 'ajustes')
        + (pode ? itemMenu('renomear', 'Renomear', 'lapis') + itemMenu('duplicar', 'Duplicar', 'copiar') : '')
        + itemMenu('link', 'Copiar link da visualização', 'elo')
        + `${SEP}<p class="qd-menu-rotulo" aria-hidden="true">Afeta só você</p>`
        + itemMenu('-1', 'Mover para a esquerda', 'subir', { desativado: i <= 0 }).replace('qd-ico', 'qd-ico qi-vira-esq')
        + itemMenu('1', 'Mover para a direita', 'subir', { desativado: i === lista.length - 1 }).replace('qd-ico', 'qd-ico qi-vira-dir')
        + itemMenu('ocultar', 'Ocultar', 'ocultar')
        + (pode ? SEP + itemMenu('excluir', 'Excluir visualização', 'lixeira', { perigo: true }) : ''),
      aoAcao: async (op) => {
        fecharPop(op === 'link');
        const atual = visao(id);
        if (!atual) return;
        if (op === '-1' || op === '1') moverAba(id, Number(op));
        else if (op === 'gerenciar') gerenciar(ctx.botaoAba(id) || b);
        else if (op === 'ocultar') { ctx.ir(3); ocultar(id, true); avisar(`“${atual.nome}” ficou oculta só para você. Ela volta em + → Gerenciar visualizações.`); }
        else if (op === 'link') avisar((await ctx.copiarLink(id)) ? 'Link copiado.' : 'O navegador não deixou copiar. Copie o endereço da página: ele já é o desta visualização.');
        else if (op === 'renomear') renomear(b, atual, 'Nome da visualização');
        else if (op === 'fixar') {
          if (atual.fixa) delete atual.fixa; else atual.fixa = true;
          if (atual.fixa && minhas.ordem.length) lembrar({ ordem: [id, ...minhas.ordem.filter((x) => x !== id)] }); // quem já arrumou as próprias abas também a vê primeiro
          if (guardar()) avisar(atual.fixa ? `“${atual.nome}” agora vem primeiro para toda a equipe.` : `“${atual.nome}” não está mais fixada.`);
        } else if (op === 'duplicar') duplicar(atual);
        else if (op === 'excluir') excluirVisao(atual);
      },
    });
  }
  function renomear(b, item, rotulo) {
    const el = abrirPop(b, {
      tipo: 'dialog', classe: 'qm-editor', rotulo, focar: 'input',
      html: `<form class="qm-form"><label>${esc(rotulo)}<input name="nome" maxlength="80" required value="${esc(item.nome)}"></label><button class="qd-btn qd-btn--primario">Salvar</button></form>`,
    });
    el.querySelector('input').select();
    el.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      const nome = e.target.elements.nome.value.trim(), vivo = visao(item.id) || ferramenta(item.id).f;
      if (!nome || !vivo) return;
      fecharPop(true);
      if (vivo.nome !== nome) { vivo.nome = nome; guardar(); }
    };
  }
  function duplicar(v) {
    if (todas().length >= MAX) return avisar(`O quadro comporta até ${MAX} visualizações da tarefa.`);
    const copia = structuredClone(v), novas = new Map();
    Object.assign(copia, { id: uid('v'), nome: `${v.nome.slice(0, 71)} (cópia)`, por: ctx.autor(), em: ctx.hoje() });
    delete copia.fixa;
    for (const f of copia.ferramentas) { const id = uid('f'); novas.set(f.id, id); f.id = id; }
    // as tarefas escolhidas em cada tabela vão junto
    for (const t of dados().tarefas) for (const [de, para] of novas) if (t.elementos?.[de]) t.elementos = { ...t.elementos, [para]: [...t.elementos[de]] };
    layout().visoes.splice(todas().indexOf(v) + 1, 0, copia);
    if (salvar() === false) return;
    ctx.ir(copia.id);
    render();
  }
  /** Quem excluiu volta com um clique, com as tarefas que estavam escolhidas em cada tarefa. */
  function escolhasDe(ids) {
    const antes = [];
    for (const t of dados().tarefas) for (const f of ids) if (t.elementos?.[f]) antes.push([t.id, f, [...t.elementos[f]]]);
    return () => { for (const [id, f, lista] of antes) { const t = tarefa(id); if (t) t.elementos = { ...t.elementos, [f]: lista }; } };
  }
  function excluirVisao(v) {
    const lugar = todas().indexOf(v), devolver = escolhasDe(v.ferramentas.map((f) => f.id));
    layout().visoes.splice(lugar, 1);
    ctx.ir(3);
    if (!guardar()) return;
    registrarDesfazer({ manter: true, msg: `Visualização “${v.nome}” excluída.`, desfazer: () => {
      if (!visao(v.id)) (layout().visoes ||= []).splice(lugar, 0, v);
      devolver();
      return { msg: `visualização “${v.nome}” restaurada` };
    } });
  }

  // ------------------------------------------------------------ ferramentas: criar e configurar
  const deTexto = () => colunas().filter((c) => c.tipo === 'longo' || c.tipo === 'texto');
  function criarColunaTexto(nome) {
    const c = { id: uid('c'), tipo: 'longo', nome, largura: 240, oculta: true }; // na tabela ela fica escondida: quem quiser a mostra
    colunas().push(c);
    return c.id;
  }
  function criarFerramenta(tipo, v) {
    const f = { id: uid('f'), tipo, nome: FERRAMENTAS[tipo][0] };
    if (tipo === 'texto') {
      const usadas = new Set(v.ferramentas.map((x) => x.coluna).filter(Boolean)), pronta = deTexto().find((c) => normalizar(c.nome) === 'descricao');
      if (!pronta && !usadas.size && colunas().length < 80) f.coluna = criarColunaTexto('Descrição');
      else if (pronta && !usadas.has(pronta.id)) f.coluna = pronta.id;
      if (f.coluna) f.nome = 'Descrição';
    }
    return f;
  }
  function menuFerramentas(b, v) {
    const linha = (tipo) => opcao(tipo, FERRAMENTAS[tipo]);
    abrirPop(b, {
      classe: 'qd-pop--menu qi-mais', rotulo: 'Adicionar ferramenta', alinhar: 'inicio',
      html: `${PRINCIPAIS.map(linha).join('')}${SEP}<p class="qd-menu-rotulo" aria-hidden="true">Mais ferramentas</p>${Object.keys(FERRAMENTAS).filter((x) => !PRINCIPAIS.includes(x)).map(linha).join('')}`,
      aoAcao: (tipo) => {
        fecharPop(true);
        const atual = visao(v.id);
        if (!atual) return;
        if (atual.ferramentas.length >= MAX) return avisar(`Cada visualização comporta até ${MAX} ferramentas.`);
        const nova = criarFerramenta(tipo, atual);
        atual.ferramentas.push(nova);
        if (guardar()) raiz.querySelector(`[data-ferramenta="${CSS.escape(nova.id)}"]`)?.scrollIntoView({ block: 'nearest' });
      },
    });
  }
  function menuFerramenta(b, id) {
    const { v, f } = ferramenta(id);
    if (!f) return;
    const i = v.ferramentas.indexOf(f);
    abrirPop(b, {
      classe: 'qd-pop--menu', rotulo: `Opções de “${f.nome}”`,
      html: itemMenu('renomear', 'Renomear', 'lapis')
        + (['info', 'tabela', 'subitens'].includes(f.tipo) ? itemMenu('colunas', 'Escolher campos', 'ajustes') : '')
        + (['tabela', 'grafico', 'gantt'].includes(f.tipo) ? itemMenu('fonte', 'Quais tarefas mostrar', 'tabela') : '')
        + (f.tipo === 'grafico' ? itemMenu('por', f.por === 'pessoa' ? 'Mostrar por status' : 'Mostrar por pessoa', 'grafico') : '')
        + (f.tipo === 'texto' ? itemMenu('coluna', 'Trocar o campo', 'documento') : '')
        + SEP + itemMenu('meia', f.meia ? 'Usar a largura inteira' : 'Usar meia largura', 'painel')
        + itemMenu('subir', 'Mover para cima', 'subir', { desativado: !i }) + itemMenu('descer', 'Mover para baixo', 'descer', { desativado: i === v.ferramentas.length - 1 })
        + SEP + itemMenu('excluir', 'Excluir', 'lixeira', { perigo: true }),
      aoAcao: (op) => {
        fecharPop(false);
        const { v: vv, f: ff } = ferramenta(id);
        if (!ff) return;
        const j = vv.ferramentas.indexOf(ff);
        if (op === 'renomear') return renomear(b, ff, 'Nome da ferramenta');
        if (op === 'colunas') return escolherColunas(b, ff);
        if (op === 'fonte') return escolherFonte(b, ff);
        if (op === 'coluna') return escolherTexto(b, ff);
        if (op === 'por') { if (ff.por) delete ff.por; else ff.por = 'pessoa'; }
        if (op === 'meia') { if (ff.meia) delete ff.meia; else ff.meia = true; }
        if (op === 'subir' || op === 'descer') { vv.ferramentas.splice(j, 1); vv.ferramentas.splice(j + (op === 'subir' ? -1 : 1), 0, ff); }
        if (op === 'excluir') {
          const devolver = escolhasDe([id]);
          vv.ferramentas.splice(j, 1);
          if (!guardar()) return;
          registrarDesfazer({ manter: true, msg: `Ferramenta “${ff.nome}” excluída.`, desfazer: () => {
            const dona = visao(vv.id);
            if (dona && !ferramenta(id).f) dona.ferramentas.splice(j, 0, ff);
            devolver();
            return { msg: `ferramenta “${ff.nome}” restaurada` };
          } });
          return;
        }
        guardar();
      },
    });
  }
  const PADRAO_LINHAS = ['status', 'pessoa', 'prazo'];
  /** As colunas escolhidas; sem escolha, as principais do quadro. */
  function colunasDe(f) {
    if (f.colunas) return f.colunas.map((id) => colunas().find((c) => c.id === id)).filter(Boolean);
    return f.tipo === 'info' ? colunas().filter((c) => !c.oculta).slice(0, 8) : colunas().filter((c) => PADRAO_LINHAS.includes(c.id));
  }
  function escolherColunas(b, f) {
    const marcadas = new Set(colunasDe(f).map((c) => c.id));
    const el = abrirPop(b, {
      tipo: 'dialog', classe: 'qi-escolha', rotulo: 'Escolher campos', focar: 'input',
      html: `<form><strong>Escolher campos</strong><div class="qi-escolha__lista">${colunas().map((c) => `<label><input type="checkbox" value="${esc(c.id)}"${marcadas.has(c.id) ? ' checked' : ''}><span>${esc(c.nome)}</span></label>`).join('')}</div><button class="qd-btn qd-btn--primario">Aplicar</button></form>`,
    });
    el.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      const vivo = ferramenta(f.id).f, escolhidas = [...el.querySelectorAll('input:checked')].map((x) => x.value);
      fecharPop(true);
      if (!vivo) return;
      vivo.colunas = escolhidas;
      guardar();
    };
  }
  const fonteDe = (f) => f.fonte || (f.tipo === 'tabela' ? 'escolhidas' : 'subitens');
  function escolherFonte(b, f) {
    abrirPop(b, {
      classe: 'qd-pop--menu', rotulo: 'Quais tarefas mostrar',
      html: Object.entries(FONTES).map(([id, nome]) => `<button type="button" role="menuitemradio" tabindex="-1" aria-checked="${id === fonteDe(f)}" class="qd-menu-item" data-op="${id}"><span>${nome}</span></button>`).join(''),
      aoAcao: (fonte) => {
        fecharPop(true);
        const vivo = ferramenta(f.id).f;
        if (!vivo) return;
        vivo.fonte = fonte;
        guardar();
      },
    });
  }
  function escolherTexto(b, f) {
    const el = abrirPop(b, {
      tipo: 'dialog', classe: 'qm-editor', rotulo: 'Escolher o campo de texto', focar: 'select, input',
      html: `<form class="qm-form">${deTexto().length ? `<label>Campo do quadro<select name="coluna">${deTexto().map((c) => `<option value="${esc(c.id)}"${c.id === f.coluna ? ' selected' : ''}>${esc(c.nome)}</option>`).join('')}<option value="">Criar um campo novo</option></select></label>` : ''}<label data-novo>Nome do campo novo<input name="nome" maxlength="80"></label><button class="qd-btn qd-btn--primario">Usar este campo</button></form>`,
    });
    const form = el.querySelector('form'), novo = el.querySelector('[data-novo]'), select = form.elements.coluna;
    const acertar = () => { novo.hidden = !!select?.value; form.elements.nome.required = !novo.hidden; };
    if (select) select.onchange = acertar;
    acertar();
    form.onsubmit = (e) => {
      e.preventDefault();
      const vivo = ferramenta(f.id).f, nome = form.elements.nome.value.trim();
      if (!vivo || (!select?.value && !nome)) return;
      if (!select?.value && colunas().length >= 80) return avisar('O quadro comporta até 80 colunas. Use um campo que já existe.');
      fecharPop(true);
      vivo.coluna = select?.value || criarColunaTexto(nome);
      if (vivo.nome === FERRAMENTAS.texto[0]) vivo.nome = colunas().find((c) => c.id === vivo.coluna).nome;
      guardar();
    };
  }
  function filtrarFerramenta(b, f) {
    const s = (rotulo, nome, itens, v) => `<label>${rotulo}<select name="${nome}"><option value="">Todos</option>${itens.map(([id, txt]) => `<option value="${esc(id)}"${v === id ? ' selected' : ''}>${esc(txt)}</option>`).join('')}</select></label>`;
    const el = abrirPop(b, {
      tipo: 'dialog', classe: 'qm-editor', rotulo: 'Filtrar', focar: 'select',
      html: `<form class="qm-form">${s('Status', 'status', ctx.status(), f.filtro?.status)}${s('Responsável', 'pessoa', dados().pessoas.map((p) => [p.id, p.nome]), f.filtro?.pessoa)}<button class="qd-btn qd-btn--primario">Aplicar</button></form>`,
    });
    el.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      const vivo = ferramenta(f.id).f, filtro = Object.fromEntries([...new FormData(e.target)].filter(([, v]) => v));
      fecharPop(true);
      if (!vivo) return;
      if (Object.keys(filtro).length) vivo.filtro = filtro; else delete vivo.filtro;
      guardar();
    };
  }
  function escolherTarefas(b, id, f) {
    const t = tarefa(id), marcadas = new Set(t.elementos?.[f.id] || []);
    const outras = dados().tarefas.filter((x) => x.id !== id);
    const el = abrirPop(b, {
      tipo: 'dialog', classe: 'qi-escolha qi-escolha--larga', rotulo: 'Escolher tarefas', focar: '[type=search]',
      html: `<form><strong>Escolher tarefas</strong><input type="search" placeholder="Pesquisar pelo nome" aria-label="Pesquisar tarefas"><div class="qi-escolha__lista">${outras.map((x) =>
        `<label data-busca="${esc(normalizar(x.nome))}"><input type="checkbox" value="${esc(x.id)}"${marcadas.has(x.id) ? ' checked' : ''}><span>${esc(x.nome)}<small>${esc(ctx.caminho(x).join(' › '))}</small></span></label>`).join('')}<p class="qm-nota" hidden>Nenhuma tarefa com esse nome.</p></div><button class="qd-btn qd-btn--primario">Mostrar estas tarefas</button></form>`,
    });
    const linhas = [...el.querySelectorAll('[data-busca]')], nada = el.querySelector('.qi-escolha__lista > p');
    el.querySelector('[type=search]').oninput = (e) => {
      const busca = normalizar(e.target.value);
      for (const l of linhas) l.hidden = !l.dataset.busca.includes(busca);
      nada.hidden = linhas.some((l) => !l.hidden);
    };
    el.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      const ids = [...el.querySelectorAll('input:checked')].map((x) => x.value);
      if (ids.length > MAX_ESCOLHIDAS) return avisar(`Escolha até ${MAX_ESCOLHIDAS} tarefas.`);
      fecharPop(true);
      gravarEscolhidas(id, f.id, ids);
    };
  }
  function gravarEscolhidas(id, f, ids) {
    const t = tarefa(id);
    if (!t || !ferramenta(f).f) return;
    t.elementos = { ...t.elementos, [f]: ids };
    if (!ids.length) delete t.elementos[f];
    guardar();
  }

  // ------------------------------------------------------------ o que cada ferramenta mostra
  const DESENHO = '<svg viewBox="0 0 190 130" aria-hidden="true"><rect x="24" y="18" width="120" height="88" rx="8" fill="#fff" stroke="#c3c6d4" stroke-width="2"/><path d="M24 40h120M64 40v66M104 40v66M24 62h120M24 84h120" stroke="#d0d4e4" stroke-width="2"/><rect x="24" y="18" width="120" height="22" rx="8" fill="#e5f4ff"/><rect x="72" y="47" width="24" height="9" rx="4" fill="#00c875"/><rect x="72" y="69" width="24" height="9" rx="4" fill="#fdab3d"/><rect x="32" y="47" width="24" height="9" rx="4" fill="#d0d4e4"/><rect x="32" y="69" width="18" height="9" rx="4" fill="#d0d4e4"/><circle cx="148" cy="96" r="19" fill="#0073ea"/><path d="M148 87v18M139 96h18" stroke="#fff" stroke-width="3" stroke-linecap="round"/></svg>';
  const vazio = (titulo, texto, desenho = '') => `<div class="qi-vazio">${desenho}<strong>${esc(titulo)}</strong><p>${texto}</p></div>`;
  const chip = (t) => { const s = etiqueta(t); return `<span class="qi-chip" style="--chip:${s.cor}">${esc(s.rotulo)}</span>`; };
  function tarefasDe(t, f) {
    const fonte = f.tipo === 'subitens' ? 'subitens' : fonteDe(f);
    const ts = fonte === 'escolhidas' ? (t.elementos?.[f.id] || []).map(tarefa).filter(Boolean)
      : fonte === 'subitens' ? filhos(t.id) : dados().tarefas.filter((x) => !x.pai && (fonte === 'quadro' || x.grupo === t.grupo));
    const { status, pessoa: quem } = f.filtro || {};
    return ts.filter((x) => (!status || etiqueta(x).id === status) && (!quem || ctx.responsaveis(x).includes(quem)));
  }
  function linhas(t, f, ts) {
    const cs = colunasDe(f), tira = f.tipo === 'tabela' && fonteDe(f) === 'escolhidas' && !leitura();
    return `<div class="qi-linhas" tabindex="0" role="region" aria-label="${esc(f.nome)}"><table><thead><tr><th scope="col">Tarefa</th>${cs.map((c) => `<th scope="col">${esc(c.nome)}</th>`).join('')}${tira ? '<td></td>' : ''}</tr></thead><tbody>${
      ts.slice(0, MAX_LINHAS).map((x) => `<tr data-campos-de="${esc(x.id)}" style="${estilo(x)}"><th scope="row"><button type="button" data-abrir-item="${esc(x.id)}" title="Abrir ${esc(x.nome)}">${esc(x.nome)}</button></th>${
        cs.map((c) => `<td data-campo-coluna="${esc(c.id)}"><div class="qi-campo__valor qd-c-${esc(c.tipo)}">${celula(c, x)}</div></td>`).join('')}${tira ? `<td><button type="button" class="qi-tira" data-tirar-item="${esc(x.id)}" aria-label="Tirar ${esc(x.nome)} desta tabela" title="Tirar daqui">${ico('fechar')}</button></td>` : ''}</tr>`).join('')
    }</tbody></table></div>${ts.length > MAX_LINHAS ? `<p class="qm-nota">Mostrando ${MAX_LINHAS} de ${ts.length} tarefas.</p>` : ''}`;
  }
  const diaDe = (iso) => Date.parse(`${iso}T00:00Z`) / 864e5;
  function linhaDoTempo(ts) {
    const com = ts.filter((x) => x.inicio && x.fim).sort((a, b) => a.inicio.localeCompare(b.inicio)).slice(0, MAX_LINHAS);
    if (!com.length) return vazio('Nenhuma data ainda', 'Preencha o cronograma das tarefas para vê-las no tempo.');
    const ini = Math.min(...com.map((x) => diaDe(x.inicio))) - 1, fim = Math.max(...com.map((x) => diaDe(x.fim))) + 2, pct = (d) => (100 * (d - ini)) / (fim - ini);
    const meses = [];
    for (let d = new Date(ini * 864e5), a = d.getUTCFullYear(), m = d.getUTCMonth(); ; m++) {
      const dia = Date.UTC(a, m, 1) / 864e5;
      if (dia > fim) break;
      if (dia >= ini) meses.push(dia);
    }
    const passo = Math.ceil(meses.length / 8), hoje = diaDe(ctx.hoje());
    const nome = (d) => new Date(d * 864e5).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit', timeZone: 'UTC' }).replace(' de ', ' ');
    return `<div class="qi-gantt"><div class="qi-gantt__meses" aria-hidden="true">${meses.filter((_, i) => !(i % passo)).map((d) => `<span style="left:${pct(d)}%">${nome(d)}</span>`).join('')}</div>${com.map((x) =>
      `<div class="qi-gantt__linha"><button type="button" data-abrir-item="${esc(x.id)}">${esc(x.nome)}</button><div>${hoje > ini && hoje < fim ? `<i class="is-hoje" style="left:${pct(hoje)}%"></i>` : ''}<b style="left:${pct(diaDe(x.inicio))}%;width:${pct(diaDe(x.fim) + 1) - pct(diaDe(x.inicio))}%;--chip:${etiqueta(x).cor}" title="${esc(`${x.nome}: ${ctx.intervalo(x.inicio, x.fim)}`)}"></b></div><small>${esc(ctx.intervalo(x.inicio, x.fim))}</small></div>`).join('')}</div>`;
  }
  const CORPO = {
    info(t, f) {
      const cs = colunasDe(f);
      return cs.length ? `<div class="qi-campos" data-campos-de="${esc(t.id)}" style="${estilo(t)}">${cs.map((c) => ctx.campo(c, t)).join('')}</div>` : vazio('Nenhum campo escolhido', 'Use ⋯ e “Escolher campos”.');
    },
    texto(t, f) {
      const c = colunas().find((x) => x.id === f.coluna);
      if (!c) return `${vazio('Qual campo mostrar?', 'Escolha um campo de texto do quadro ou crie um novo.')}${leitura() ? '' : '<p class="qi-centro"><button type="button" class="qd-btn" data-escolher-texto>Escolher o campo</button></p>'}`;
      const valor = t.campos?.[c.id] || '';
      if (leitura() || modulos.travada(c)) return `<p class="qi-texto-lido">${esc(valor) || '<span class="qm-nota">Nada escrito ainda.</span>'}</p>`;
      return `<textarea class="qi-texto" data-texto="${esc(c.id)}" maxlength="4000" rows="5" aria-label="${esc(c.nome)}" placeholder="Escreva aqui. Fica salvo ao sair do campo.">${esc(valor)}</textarea>`;
    },
    conectados(t) {
      const cs = colunas().filter((c) => c.tipo === 'itens');
      if (!cs.length) return vazio('Nenhuma ligação neste quadro', 'Crie no quadro uma coluna “Conectar tarefas” para ligar esta tarefa às de outro quadro.');
      return cs.map((c) => {
        const itens = c.quadro ? modulos.ligadas(c, t) : [];
        return `<div class="qi-ligadas" data-campos-de="${esc(t.id)}"><h4>${esc(c.nome)}</h4>${itens.map((x) => `<p>${x.url ? `<a href="${esc(x.url)}">${esc(x.nome)}</a>` : `<span>${esc(x.nome)}</span>`}${x.tarefa ? chip(x.tarefa) : ''}</p>`).join('')
          || '<p class="qm-nota">Nenhuma tarefa ligada.</p>'}<div data-campo-coluna="${esc(c.id)}"><div class="qi-campo__valor qd-c-itens" title="Mudar as tarefas ligadas">${celula(c, t)}</div></div></div>`;
      }).join('');
    },
    subitens(t, f) {
      const ts = tarefasDe(t, f);
      return (ts.length ? linhas(t, f, ts) : `<p class="qm-nota">${f.filtro && filhos(t.id).length ? 'Nenhum subitem com esse filtro.' : 'Nenhum subitem ainda.'}</p>`)
        + (ctx.podeSubitem(t) && !leitura() ? `<form class="qi-novo-sub" data-novo-subitem><input name="nome" maxlength="${ctx.maxNome}" required placeholder="+ Adicionar subitem" aria-label="Nome do subitem" autocomplete="off"><button class="qd-btn">Adicionar</button></form>` : '');
    },
    tabela(t, f) {
      const ts = tarefasDe(t, f);
      if (ts.length) return linhas(t, f, ts);
      if (f.filtro) return vazio('Nada com esse filtro', 'Mude ou limpe o filtro desta tabela.');
      return fonteDe(f) === 'escolhidas' ? vazio('Escolha as tarefas que quer ver aqui', leitura() ? 'Ninguém escolheu tarefas ainda.' : 'Clique no + no canto desta tabela e marque as tarefas do quadro.', DESENHO)
        : vazio('Nenhuma tarefa', 'Não há tarefas para mostrar.');
    },
    grafico(t, f) {
      const ts = tarefasDe(t, f);
      if (!ts.length) return vazio('Nada para contar ainda', fonteDe(f) === 'subitens' ? 'Crie subitens ou escolha outras tarefas em ⋯.' : 'Escolha outras tarefas em ⋯.');
      return f.por === 'pessoa' ? modulos.graficos.barras(ts, 'pessoa') : modulos.graficos.pizza(ts);
    },
    gantt(t, f) {
      const ts = tarefasDe(t, f);
      return linhaDoTempo(fonteDe(f) === 'subitens' ? [t, ...ts] : ts);
    },
    emails(t) {
      const notas = (t.conversa || []).filter((m) => m.tipo === 'nota' && m.chave_email && !m.excluida).reverse();
      return (notas.map((m) => `<article class="qi-email"><header><strong>${esc(m.autor)}</strong><time>${esc(new Date(m.data).toLocaleString('pt-BR'))}</time></header><p>${window.orbitaTexto.formatar(m.texto)}</p></article>`).join('')
        || vazio('Nenhum e-mail recebido', 'As respostas enviadas ao endereço desta tarefa aparecem aqui.'))
        + (leitura() ? '' : '<p class="qi-centro"><button type="button" class="qd-btn" data-email>Escrever um e-mail</button></p>');
    },
  };
  /** Estas buscam os dados no servidor: são montadas uma vez e recarregadas quando algo muda. */
  const COM_BUSCA = {
    arquivos: (lugar) => ctx.montarArquivos(lugar),
    async atividade(lugar, t) {
      let html;
      try {
        const eventos = (await ctx.lerAtividade(t)).slice(0, 15);
        html = eventos.map((m) => `<p class="qi-mudou"><time>${esc(new Date(m.data).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }))}</time><span><strong>${esc(m.autor)}</strong> ${esc(m.campo || 'Tarefa')}: ${m.antes ? `${esc(m.antes)} → ` : ''}${esc(m.depois || m.texto || '—')}</span></p>`).join('')
          + (eventos.length ? '<p class="qi-centro"><button type="button" class="qd-btn" data-aba="2">Ver o log completo</button></p>' : '<p class="qm-nota">Nenhuma mudança ainda.</p>');
      } catch { html = '<p class="qm-nota" role="alert">Não foi possível carregar a atividade.</p>'; }
      if (lugar.isConnected) lugar.innerHTML = html;
    },
  };

  // ------------------------------------------------------------ desenhar
  let corpo = null, montada = '';
  const htmls = new Map();
  const cara = (t, v) => JSON.stringify([t.id, v.id, leitura(), v.ferramentas.map((f) => [f.id, f.tipo, f.nome, !!f.meia, !!f.filtro, fonteDe(f)])]);
  const botao = (attr, icone, rotulo, ligado) => `<button type="button" class="qi-wbtn${ligado ? ' is-ligado' : ''}" ${attr} data-k="${attr}" aria-label="${esc(rotulo)}" title="${esc(rotulo)}">${ico(icone)}</button>`;
  function moldura(f) {
    const pode = !leitura();
    return `<section class="qi-widget${f.meia ? ' is-meia' : ''}" data-ferramenta="${esc(f.id)}"><header><h3>${esc(f.nome)}</h3>${pode ? `${
      ['tabela', 'subitens', 'grafico', 'gantt'].includes(f.tipo) ? botao(`data-w-filtro="${esc(f.id)}"`, 'ajustes', f.filtro ? 'Filtro ligado. Mudar' : 'Filtrar', !!f.filtro) : ''}${
      ['tabela', 'grafico', 'gantt'].includes(f.tipo) && fonteDe(f) === 'escolhidas' ? botao(`data-w-mais="${esc(f.id)}"`, 'mais', 'Escolher tarefas') : ''}${
      botao(`data-w-menu="${esc(f.id)}"`, 'pontos', `Opções de ${f.nome}`)}` : ''}</header><div class="qi-widget__corpo"></div></section>`;
  }
  const lugarDe = (f) => corpo?.querySelector(`[data-ferramenta="${CSS.escape(f.id)}"] > .qi-widget__corpo`);
  function pintar(onde, t, v) {
    guardarTexto();
    corpo = onde;
    montada = cara(t, v);
    htmls.clear();
    corpo.innerHTML = `<div class="qi-visao" data-visao="${esc(v.id)}">${leitura() ? '' : `<button type="button" class="qd-btn qd-btn--primario qi-add-ferramenta" data-add-ferramenta data-k="add-ferramenta" aria-haspopup="menu">${ico('mais')} Adicionar ferramenta</button>`}<div class="qi-widgets">${
      v.ferramentas.map(moldura).join('') || vazio('Esta visualização está vazia', 'Adicione uma ferramenta para começar.', DESENHO)}</div></div>`;
    for (const f of v.ferramentas) if (COM_BUSCA[f.tipo]) void COM_BUSCA[f.tipo](lugarDe(f), t);
    atualizar(t, v);
  }
  function atualizar(t, v) {
    for (const f of v.ferramentas) {
      if (COM_BUSCA[f.tipo]) continue;
      const el = lugarDe(f), ativo = el.contains(document.activeElement) ? document.activeElement : null;
      if (ativo?.matches('textarea, input') && (ativo.value || ativo.matches('.qd-edit, textarea'))) continue; // não apaga o que está sendo escrito
      const html = CORPO[f.tipo](t, f);
      if (html === htmls.get(f.id)) continue;
      const k = ativo?.dataset.k, sub = ativo?.closest('[data-novo-subitem]');
      el.innerHTML = html;
      htmls.set(f.id, html);
      if (k || sub) (sub ? el.querySelector('[data-novo-subitem] input') : el.querySelector(`[data-k="${CSS.escape(k)}"]`))?.focus({ preventScroll: true });
    }
  }
  /** A cada desenho do quadro: só muda o que ficou diferente. */
  function repintar(onde, t, v) {
    if (!onde.querySelector(`[data-visao="${CSS.escape(v.id)}"]`) || cara(t, v) !== montada) {
      const rolagem = onde.scrollTop, foco = onde.contains(document.activeElement) && document.activeElement.dataset.k;
      pintar(onde, t, v);
      onde.scrollTop = rolagem;
      if (foco) onde.querySelector(`[data-k="${CSS.escape(foco)}"]`)?.focus({ preventScroll: true });
    } else atualizar(t, v);
  }
  function invalidar(tipo, t, v) {
    for (const f of v?.ferramentas || []) if (f.tipo === tipo && lugarDe(f)) void COM_BUSCA[tipo](lugarDe(f), t);
  }

  // ------------------------------------------------------------ escrever no campo de texto
  let pendente = null;
  function guardarTexto() {
    if (!pendente) return;
    const { id, coluna, valor } = pendente, t = tarefa(id), c = colunas().find((x) => x.id === coluna);
    pendente = null;
    if (!t || !c || leitura() || modulos.travada(c) || (t.campos?.[coluna] || '') === valor.trim()) return;
    (t.campos ||= {})[coluna] = valor.trim();
    guardar();
  }
  function digitou(id, campo) {
    if (campo.matches('[data-texto]')) pendente = { id, coluna: campo.dataset.texto, valor: campo.value };
  }
  function enviar(id, form) {
    if (!form.matches('[data-novo-subitem]')) return false;
    const nome = form.elements.nome.value.trim();
    if (!nome) return true;
    form.elements.nome.value = '';
    ctx.criarSubitem(tarefa(id), nome);
    return true;
  }
  /** Devolve true se o clique era de uma ferramenta. */
  function clique(id, aba, b) {
    const v = visao(aba), dona = ferramenta(b.closest('[data-ferramenta]')?.dataset.ferramenta).f;
    if (b.hasAttribute('data-add-ferramenta')) menuFerramentas(b, v);
    else if (b.dataset.wMenu) menuFerramenta(b, b.dataset.wMenu);
    else if (b.dataset.wFiltro) filtrarFerramenta(b, dona);
    else if (b.dataset.wMais) escolherTarefas(b, id, dona);
    else if (b.hasAttribute('data-escolher-texto')) escolherTexto(b, dona);
    else if (b.dataset.abrirItem) ctx.abrir(b.dataset.abrirItem);
    else if (b.dataset.tirarItem) gravarEscolhidas(id, dona.id, (tarefa(id).elementos?.[dona.id] || []).filter((x) => x !== b.dataset.tirarItem));
    else return false;
    return true;
  }

  // ------------------------------------------------------------ quem acompanha
  const inscritos = (t) => (t.inscritos || []).map(pessoa).filter(Boolean);
  function htmlInscritos(t) {
    const ps = inscritos(t), nomes = ps.map((p) => p.nome).join(', ');
    return `<button type="button" class="qi-inscritos" data-inscritos data-k="inscritos" aria-haspopup="dialog" aria-label="${ps.length ? `Quem acompanha: ${esc(nomes)}` : 'Ninguém acompanha esta tarefa. Gerenciar inscritos'}" title="${ps.length ? `Acompanham: ${esc(nomes)}` : 'Gerenciar inscritos'}">${
      ps.length ? `${ps.slice(0, 3).map((p) => avatar(p, 26)).join('')}${ps.length > 3 ? `<span>+${ps.length - 3}</span>` : ''}` : ico('usuario')}</button>`;
  }
  function inscrever(id, quem, sim) {
    const t = tarefa(id);
    if (!t) return;
    const lista = (t.inscritos || []).filter((p) => p !== quem);
    if (sim) lista.push(quem);
    if (lista.length) t.inscritos = lista; else delete t.inscritos;
    guardar();
  }
  function gerenciarInscritos(b, id) {
    const t = tarefa(id);
    if (!t) return;
    if (leitura()) return avisar('Você pode ver este quadro, mas não alterar quem acompanha.');
    const acompanha = (p) => (tarefa(id)?.inscritos || []).includes(p);
    const pessoas = [...dados().pessoas].sort((x, y) => (y.id === EU) - (x.id === EU) || acompanha(y.id) - acompanha(x.id) || x.nome.localeCompare(y.nome, 'pt-BR'));
    const el = abrirPop(b, {
      tipo: 'dialog', classe: 'qi-escolha', rotulo: 'Gerenciar inscritos', focar: '[type=search]',
      html: `<strong>Gerenciar inscritos</strong><p class="qm-nota">Quem acompanha recebe um aviso a cada atualização escrita nesta tarefa.</p><input type="search" placeholder="Pesquisar pessoas" aria-label="Pesquisar pessoas"><div class="qi-escolha__lista">${pessoas.map((p) =>
        `<label data-busca="${esc(normalizar(p.nome))}"><input type="checkbox" value="${esc(p.id)}"${acompanha(p.id) ? ' checked' : ''}>${avatar(p, 26)}<span>${esc(p.nome)}${p.id === EU ? '<small>você</small>' : ''}</span></label>`).join('')}</div>`,
    });
    el.querySelector('[type=search]').oninput = (e) => { for (const l of el.querySelectorAll('[data-busca]')) l.hidden = !l.dataset.busca.includes(normalizar(e.target.value)); };
    el.addEventListener('change', (e) => { if (e.target.matches('[type=checkbox]')) inscrever(id, e.target.value, e.target.checked); });
  }

  return { abas, inicial, visao, menuNova, menuAba, pintar, repintar, invalidar, clique, digitou, enviar, guardarTexto, htmlInscritos, gerenciarInscritos,
    tem: (aba, tipo) => !!visao(aba)?.ferramentas.some((f) => f.tipo === tipo) };
};
