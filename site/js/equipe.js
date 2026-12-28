/* Pessoas e quadros da equipe: quadros, pessoas e convites em grupos, no desenho dos quadros. Cada célula muda no lugar,
   é gravada em seguida pela api_pessoas (orbita/pessoas.py) e pode ser desfeita. O servidor já manda só o que cada um
   pode ver; aqui, `E.dono` e `E.planejador` dizem o que dá para mudar. */
(() => {
  'use strict';
  const raiz = document.querySelector('[data-equipe]');
  if (!raiz) return;
  const { esc, normal, plural, pedir, avisar, confirmar, popover, escolher, icone, avatar, tempo, dataHora } = window.orbita;
  const { DESENHOS, DISCIPLINAS, STATUS, cor, bateria, bateriaStatus, criarTela, criarFila, ligarBusca, manterAtual } = window.orbitaTela;
  const { equipe: API, criarQuadro, importar, moldes, calendario, capacidade, historico, id: chaveEquipe } = raiz.dataset;
  const palco = raiz.querySelector('[data-palco]'), barra = raiz.querySelector('.orb-barra'), campoNome = raiz.querySelector('[data-nome]');
  const tela = criarTela(palco);
  const GRUPOS = {
    quadros: { nome: 'Quadros', cor: '#579bfc' }, pessoas: { nome: 'Pessoas', cor: '#a25ddc' },
    sem: { nome: 'Só com o nome, sem acesso', cor: '#7c8092' }, convites: { nome: 'Convites em aberto', cor: '#c27a00' },
  };
  const PAPEIS = {
    membro: { nome: 'Membro', cor: '#66707f', nota: 'Atualiza as tarefas e lança horas' },
    planejador: { nome: 'Planejador', cor: '#037f4c', nota: 'Cria quadros, atribui e planeja' },
    admin: { nome: 'Administrador', cor: '#0060b9', nota: 'Planeja e vê métricas e histórico' },
  };
  const TEXTOS = { papel: (p) => PAPEIS[p.papel].nome.toLowerCase(), disciplina: (p) => nomeDisciplina(p.disciplina).toLowerCase(), horas: (p) => `${decimal(p.horas)} h por semana` };

  // ------------------------------------------------------------ estado
  let E = null, busca = '';
  const recolhidos = new Set(), GAVETA = `orbita:equipe:${chaveEquipe}`;
  try { for (const chave of JSON.parse(localStorage.getItem(GAVETA)) || []) recolhidos.add(chave); } catch { /* sem preferências guardadas */ }
  const pessoaDe = (id) => E.pessoas.find((p) => p.id === id);
  const nomeDisciplina = (id) => E.disciplinas.find(([d]) => d === id)[1];
  const decimal = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  const somar = (lista, ler) => lista.reduce((n, x) => n + ler(x), 0);
  const total = (contagem) => somar(Object.values(contagem), (n) => n);
  const ordenar = () => E.pessoas.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

  // ------------------------------------------------------------ gravação
  const fila = criarFila({ recusou: () => { lerTudo().catch(() => {}); } });
  raiz.aguardarArea = async () => {
    const limite = Date.now() + 5000;
    while (!fila.parada() && Date.now() < limite) await new Promise((resolve) => setTimeout(resolve, 60));
    if (!fila.parada()) throw new Error('Confira as alterações pendentes antes de continuar.');
  };
  async function lerTudo() {
    const dados = await pedir(API);
    if (!fila.parada()) return;
    E = dados;
    desenhar();
  }
  const CORPO = {
    papel: (papel) => ({ acao: 'papel', papel }), nome: (nome) => ({ acao: 'nome', nome }),
    disciplina: (disciplina) => ({ acao: 'perfil', disciplina }), horas: (horas) => ({ acao: 'perfil', horas_semanais: horas }),
  };
  /** Mostra na hora, grava e oferece desfazer. */
  function mudar(id, campo, valor, { foco, volta = true } = {}) {
    const p = pessoaDe(id), antes = p?.[campo];
    if (!p || antes === valor) return;
    p[campo] = valor;
    if (campo === 'nome') ordenar();
    fila.enviar(API, { id, ...CORPO[campo](valor) });
    desenhar({ foco });
    if (volta) avisar(campo === 'nome' ? `“${antes}” agora é “${valor}”.` : `${p.nome}: ${TEXTOS[campo](p)}.`, { desfazer: () => mudar(id, campo, antes, { volta: false }) });
    else avisar('Alteração desfeita.');
  }
  /** Uma mudança que precisa da resposta do servidor antes de aparecer, como o link de um convite. */
  async function agora(corpo, botao) {
    if (botao) botao.disabled = true;
    try {
      return await pedir(API, corpo);
    } catch (erro) {
      avisar(erro.message, { erro: true });
      return null;
    } finally { if (botao) botao.disabled = false; }
  }
  function adicionar(nome) {
    if (nome.length > 60) { avisar('Use até 60 letras no nome.', { erro: true }); return false; }
    if (E.pessoas.some((p) => normal(p.nome) === normal(nome))) { avisar(`Já existe “${nome}” na equipe.`, { erro: true }); return false; }
    const id = crypto.randomUUID(), palavras = nome.split(' ');
    E.pessoas.push({
      id, nome, iniciais: ([palavras[0], ...palavras.slice(1).slice(-1)].map((x) => x[0]).join('')).toUpperCase(), sem_acesso: true, dono: false,
      avatar: 'abcdef'[Number(BigInt(`0x${id.replaceAll('-', '')}`) % 6n)], // o mesmo cálculo de pessoa_para_quadro
      abertas: {}, atrasadas: 0, papel: 'membro', disciplina: '', horas: 40,
    });
    ordenar();
    fila.enviar(API, { acao: 'adicionar', id, nome });
    desenhar({ foco: 'novo:sem' });
    chegou(`p:${id}`);
    avisar(`${nome} já pode receber tarefas.`);
    return true;
  }
  async function remover(p) {
    const n = total(p.abertas), tarefas = n ? ` ${n === 1 ? 'A tarefa aberta dessa pessoa fica' : `As ${n} tarefas abertas dessa pessoa ficam`} sem ela como responsável.` : '';
    const acesso = p.sem_acesso ? '' : ' Ela deixa de ver os quadros da equipe.';
    if (!(await confirmar({ titulo: `Remover ${p.nome} da equipe?`, texto: `${acesso}${tarefas} O histórico continua guardado.`.trim(), acao: 'Remover', perigo: true }))) return;
    E.pessoas = E.pessoas.filter((x) => x.id !== p.id);
    fila.enviar(API, { acao: 'remover', id: p.id }, () => { lerTudo().catch(() => {}); });
    desenhar();
    avisar(`${p.nome} saiu da equipe.`);
  }

  // ------------------------------------------------------------ convites
  async function convidar(email, botao) {
    const resposta = await agora({ acao: 'convidar', email }, botao);
    if (!resposta) return false;
    E.convites = [...E.convites.filter((c) => c.email !== resposta.convite.email), resposta.convite].sort((a, b) => a.email.localeCompare(b.email));
    recolhidos.delete('convites');
    desenhar();
    mostrarLink(resposta.convite.email, resposta.link);
    return true;
  }
  /** O link só aparece uma vez: fica numa janela, que não some com um clique fora. */
  function mostrarLink(email, link) {
    const janela = document.createElement('dialog');
    const assunto = encodeURIComponent(`Convite para a equipe ${E.nome} no Órbita`), corpo = encodeURIComponent(`Olá! Use este link para entrar na equipe ${E.nome} no Órbita:\n\n${link}\n\nEle vale por 7 dias.`);
    janela.className = 'orb-dialogo eq-convite';
    janela.setAttribute('aria-labelledby', 'eq-convite-titulo');
    janela.innerHTML = `<form method="dialog"><h2 id="eq-convite-titulo">Convite pronto</h2>
      <p>Envie este link para <strong>${esc(email)}</strong>. Ele vale por 7 dias, serve só para esse e-mail e não aparece de novo aqui. O Órbita não envia o convite sozinho.</p>
      <div class="eq-link"><input type="url" readonly value="${esc(link)}" aria-label="Link do convite"><button type="button" class="orb-botao" data-copiar>Copiar link</button></div>
      <footer><a class="orb-botao orb-botao--secundario" href="mailto:${encodeURIComponent(email)}?subject=${assunto}&body=${corpo}">Abrir no meu e-mail</a><button class="orb-botao orb-botao--secundario">Fechar</button></footer></form>`;
    document.body.append(janela);
    janela.showModal();
    const campo = janela.querySelector('input'), copiar = janela.querySelector('[data-copiar]');
    copiar.focus();
    copiar.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(link);
        copiar.textContent = 'Copiado';
      } catch {
        campo.focus();
        campo.select();
        copiar.textContent = 'Selecionado: copie com Ctrl C';
      }
    });
    janela.addEventListener('close', () => janela.remove());
  }
  const emailValido = (texto) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(texto);

  // ------------------------------------------------------------ desenho
  const passa = (...textos) => { const palheiro = normal(textos.join(' ')); return normal(busca).split(/\s+/).every((termo) => palheiro.includes(termo)); };
  const alerta = (n) => (n ? `<span class="td-selo is-alerta">${n}</span>` : '<span class="td-vazio">–</span>');
  const opcoes = (k, nome) => `<button type="button" class="td-cel td-cel--mais" data-eq="opcoes" data-k="opcoes:${esc(k)}" aria-haspopup="menu" aria-expanded="false" aria-label="Opções de ${esc(nome)}">${icone(DESENHOS.pontos)}</button>`;
  const celula = (p, campo, rotulo, valor, miolo, vazia) =>
    `<button type="button" class="td-cel td-cel--${campo}${vazia ? ' is-vazia' : ''}" data-eq="${campo}" data-k="${campo}:${p.id}" aria-haspopup="menu" aria-expanded="false" aria-label="${rotulo} de ${esc(p.nome)}: ${esc(valor)}. Alterar">${miolo}</button>`;

  function linhaQuadro(q) {
    const feitas = q.total ? Math.round((100 * (q.status.feito || 0)) / q.total) : 0;
    return `<li class="td-linha" data-item="q:${q.id}">
      <div class="td-nome"><a class="td-titulo" href="${esc(q.url)}" data-k="abrir:${q.id}" title="${esc(q.titulo)}"><i>${icone(DESENHOS.quadro)}</i><span>${esc(q.titulo)}</span><em aria-hidden="true">Abrir</em></a></div>
      <span class="td-cel" data-rotulo="Tarefas">${q.total || '<span class="td-vazio">–</span>'}</span>
      <span class="td-cel eq-faixa" data-rotulo="Feito">${q.total ? `${bateriaStatus(q.status, q.nomes)}<b>${feitas}%</b>` : '<span class="td-vazio">–</span>'}</span>
      <span class="td-cel" data-rotulo="Atrasadas">${alerta(q.atrasadas)}</span>
      <span class="td-cel td-nota" title="${esc(dataHora(q.modificado_em))}">${esc(tempo(q.modificado_em))}</span>
      ${opcoes(`q:${q.id}`, q.titulo)}</li>`;
  }
  function linhaPessoa(p) {
    const n = total(p.abertas), d = p.disciplina, agenda = `${calendario}?pessoa=${p.id}`;
    const nome = p.sem_acesso && E.planejador
      ? `${avatar(p, 26)}<input type="text" class="td-campo" data-campo="nome" data-k="nome:${p.id}" value="${esc(p.nome)}" maxlength="60" autocomplete="off" aria-label="Nome de ${esc(p.nome)}">`
      : `<a class="td-titulo" href="${esc(agenda)}" data-k="abrir:${p.id}" title="${esc(p.email || p.nome)}">${avatar(p, 26)}<span>${esc(p.nome)}${p.id === E.eu ? ' (você)' : ''}</span>${p.email ? `<small>${esc(p.email)}</small>` : ''}<em aria-hidden="true">Ver agenda</em></a>`;
    const papel = p.dono ? '<span class="td-cel"><span class="td-cor" style="--cor:#323338">Dono</span></span>'
      : p.sem_acesso ? '<span class="td-cel td-vazio">Sem acesso</span>'
        : E.dono ? celula(p, 'papel', 'Papel', PAPEIS[p.papel].nome, `<span class="td-cor" style="--cor:${PAPEIS[p.papel].cor}">${PAPEIS[p.papel].nome}</span>`)
          : `<span class="td-cel" title="Só o dono da equipe muda os papéis."><span class="td-cor" style="--cor:${PAPEIS[p.papel]?.cor}">${PAPEIS[p.papel]?.nome}</span></span>`;
    return `<li class="td-linha" data-item="p:${p.id}">
      <div class="td-nome">${nome}</div>
      ${E.planejador ? `${papel}
      ${celula(p, 'disciplina', 'Disciplina', nomeDisciplina(d), d ? `<span class="td-cor" style="--cor:${DISCIPLINAS[d]}">${esc(nomeDisciplina(d))}</span>` : '<span class="td-cor" data-vazia="Disciplina"></span>', !d)}
      <span class="td-cel" data-rotulo="Horas por semana"><input type="text" class="td-campo" inputmode="decimal" data-campo="horas" data-k="horas:${p.id}" value="${decimal(p.horas)}" maxlength="5" autocomplete="off" aria-label="Horas por semana de ${esc(p.nome)}"></span>` : ''}
      <span class="td-cel eq-faixa" data-rotulo="Abertas">${n ? `${bateriaStatus(p.abertas, E.status)}<b>${n}</b>` : '<span class="td-vazio">–</span>'}</span>
      <span class="td-cel" data-rotulo="Atrasadas">${alerta(p.atrasadas)}</span>
      ${opcoes(`p:${p.id}`, p.nome)}</li>`;
  }
  const linhaConvite = (c) => `<li class="td-linha" data-item="c:${c.id}">
      <div class="td-nome"><span class="td-titulo"><span>${esc(c.email)}</span></span></div>
      <span class="td-cel" data-rotulo="Vale até">${new Date(c.expira_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
      ${opcoes(`c:${c.id}`, c.email)}</li>`;

  function rodape(chave, itens) {
    if (itens.length < 2 || chave === 'convites') return '';
    const juntar = (campo) => itens.reduce((soma, x) => { for (const id of STATUS) soma[id] = (soma[id] || 0) + (x[campo][id] || 0); return soma; }, {});
    const atrasadas = somar(itens, (x) => x.atrasadas), fim = `<span>${atrasadas || ''}</span>`;
    if (chave === 'quadros') return `<div class="td-soma"><span></span><span>${somar(itens, (q) => q.total)}</span>${bateriaStatus(juntar('status'), E.status)}${fim}</div>`;
    const contar = (campo, partes) => bateria(partes.map(([id, nome, valor]) => [itens.filter((p) => p[campo] === id).length, nome, valor]));
    return `<div class="td-soma"><span></span>${E.planejador ? `${chave === 'pessoas' ? contar('papel', Object.entries(PAPEIS).map(([id, x]) => [id, x.nome, x.cor])) : '<span></span>'}
      ${contar('disciplina', E.disciplinas.map(([id, nome]) => [id, nome, DISCIPLINAS[id] || '#dcdfec']))}<span>${decimal(somar(itens, (p) => p.horas))} h</span>` : ''}${bateriaStatus(juntar('abertas'), E.status)}${fim}</div>`;
  }
  const DE_PESSOAS = () => (E.planejador ? ['minmax(0, 1fr) 132px 124px 96px 190px 92px 38px', ['Pessoa', 'Papel', 'Disciplina', 'Horas/semana', 'Tarefas abertas', 'Atrasadas']] : ['minmax(0, 1fr) 220px 92px 38px', ['Pessoa', 'Tarefas abertas', 'Atrasadas']]);
  function htmlGrupo(chave, itens, linha, [colunas, titulos], { novo = '', dica = '', vazio = '', conta }) {
    const { nome, cor: tom } = GRUPOS[chave], fechado = !busca && recolhidos.has(chave);
    return `<section class="td-grupo${fechado ? ' is-fechado' : ''}" data-grupo="${chave}" style="--g:${tom};--colunas:${colunas}" aria-labelledby="eq-g-${chave}">
      <header><h2 id="eq-g-${chave}"><button type="button" data-eq="recolher" data-k="recolher:${chave}" aria-expanded="${!fechado}">${icone(DESENHOS.seta)}${nome}</button></h2><span class="td-conta">${esc(conta)}</span></header>
      ${fechado ? '' : `<div class="td-tabela">${itens.length ? `<div class="td-cab" aria-hidden="true">${titulos.map((t) => `<span>${t}</span>`).join('')}<span></span></div><ul>${itens.map(linha).join('')}</ul>` : vazio}
        ${novo && !busca ? `<label class="td-novo"><span class="sr-only">${dica}</span><input ${chave === 'convites' ? 'type="email"' : 'type="text"'} data-novo="${chave}" data-k="novo:${chave}" maxlength="${chave === 'convites' ? 254 : 60}" placeholder="${novo}" autocomplete="off" enterkeyhint="done"></label>` : ''}</div>${rodape(chave, itens)}`}
    </section>`;
  }
  function html() {
    const quadros = E.quadros.filter((q) => passa(q.titulo)), pessoas = E.pessoas.filter((p) => passa(p.nome, p.email || ''));
    const separa = E.planejador, com = separa ? pessoas.filter((p) => !p.sem_acesso) : pessoas, sem = separa ? pessoas.filter((p) => p.sem_acesso) : [];
    const convites = E.convites.filter((c) => passa(c.email)), partes = [];
    if (quadros.length || !busca) {
      partes.push(htmlGrupo('quadros', quadros, linhaQuadro, ['minmax(0, 1fr) 84px 210px 92px 150px 38px', ['Quadro', 'Tarefas', 'Andamento', 'Atrasadas', 'Atualizado']], {
        conta: plural(quadros.length, 'quadro', 'quadros'),
        vazio: `<div class="td-nada eq-vazio">${E.planejador ? '<p>Crie o primeiro quadro para organizar as tarefas da equipe.</p><button type="button" class="orb-botao" data-eq="criar-quadro" data-k="criar-quadro" aria-haspopup="dialog" aria-expanded="false">Criar quadro</button>' : '<p>Os quadros da equipe vão aparecer aqui.</p>'}</div>`,
      }));
    }
    if (com.length || !busca) partes.push(htmlGrupo('pessoas', com, linhaPessoa, DE_PESSOAS(), { conta: plural(com.length, 'pessoa', 'pessoas') }));
    if (separa && (sem.length || !busca)) {
      partes.push(htmlGrupo('sem', sem, linhaPessoa, DE_PESSOAS(), {
        conta: sem.length ? plural(sem.length, 'pessoa', 'pessoas') : 'para atribuir tarefas a quem não usa o Órbita', novo: '+ Adicionar pessoa só com o nome', dica: 'Adicionar pessoa sem acesso',
      }));
    }
    if (E.dono && (convites.length || !busca)) {
      partes.push(htmlGrupo('convites', convites, linhaConvite, ['minmax(0, 1fr) 190px 38px', ['E-mail', 'Vale até']], {
        conta: convites.length ? plural(convites.length, 'convite', 'convites') : 'quem aceita passa a ver os quadros da equipe', novo: '+ Convidar por e-mail', dica: 'Convidar por e-mail',
      }));
    }
    return partes.length ? `<div class="td-lista">${partes.join('')}</div>` : '<div class="td-recado"><strong>Nada encontrado</strong><button type="button" class="orb-link" data-eq="limpar">Limpar a pesquisa</button></div>';
  }
  function desenhar(op) { tela.pintar(html(), op); }
  function chegou(item) {
    const linha = palco.querySelector(`[data-item="${CSS.escape(item)}"]`);
    linha?.scrollIntoView({ block: 'nearest' });
    linha?.classList.add('is-nova');
  }

  // ------------------------------------------------------------ criar quadro
  /** O quadro que a pessoa montou na demonstração pública, neste navegador, se houver. */
  function daDemonstracao() {
    try {
      const ativo = localStorage.getItem('orbita-demo-atual') || '';
      const { titulo, grupos, tarefas, layout } = JSON.parse(localStorage.getItem(/^q[a-z0-9]{1,39}$/.test(ativo) ? `orbita-quadro-v1-${ativo}` : 'orbita-quadro-v1'));
      return typeof titulo === 'string' && Array.isArray(grupos) && Array.isArray(tarefas) ? { titulo, grupos, tarefas, layout } : null;
    } catch { return null; }
  }
  const MODELOS = [['', 'Em branco', 'Comece do zero, com as colunas básicas.'], ['os', 'Carteira de OS', 'Demandas, ordens de serviço, farol de prazo e motivos de reprogramação.']];
  function abrirCriarQuadro(b) {
    const demo = daDemonstracao(), operacao = crypto.randomUUID();
    const pop = popover(b, {
      classe: 'td-form', rotulo: 'Criar quadro',
      html: `<form><strong>Criar quadro</strong>
        <label><span>Nome</span><input name="nome" maxlength="80" required autofocus autocomplete="off" placeholder="Ex.: Projeto do galpão"></label>
        <div><div class="td-chips" role="group" aria-label="Tipo de quadro">${MODELOS.map(([id, nome]) => `<button type="button" data-modelo="${id}" aria-pressed="${!id}">${nome}</button>`).join('')}</div><p data-nota></p></div>
        <footer><button class="orb-botao">Criar quadro</button></footer></form>
        <hr><a class="orb-link" href="${esc(moldes)}">Criar com um molde, já com as etapas</a>
        ${demo ? `<button type="button" class="orb-link eq-demo" data-demo>Trazer “${esc(demo.titulo)}” da demonstração (${plural(demo.tarefas.length, 'tarefa', 'tarefas')})</button>` : ''}`,
    });
    if (!pop) return;
    const form = pop.el.querySelector('form');
    let modelo = '';
    const pintar = () => {
      for (const x of form.querySelectorAll('[data-modelo]')) x.setAttribute('aria-pressed', String(x.dataset.modelo === modelo));
      form.querySelector('[data-nota]').textContent = MODELOS.find(([id]) => id === modelo)[2];
    };
    pintar();
    async function criar(url, corpo, botao) {
      botao.disabled = true;
      try {
        location.assign((await pedir(url, corpo)).url);
      } catch (erro) {
        botao.disabled = false;
        avisar(erro.message, { erro: true });
      }
    }
    pop.el.addEventListener('click', (e) => {
      const x = e.target.closest('[data-modelo], [data-demo]');
      if (x?.dataset.modelo !== undefined) { modelo = x.dataset.modelo; pintar(); }
      else if (x) void criar(importar, { operacao, documento: demo }, x);
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const corpo = new FormData(form);
      corpo.set('modelo', modelo);
      void criar(criarQuadro, corpo, form.querySelector('footer button'));
    });
  }
  function abrirConvidar(b) {
    const pop = popover(b, {
      classe: 'td-form', rotulo: 'Convidar pessoa',
      html: `<form><strong>Convidar para a equipe</strong><label><span>E-mail da pessoa</span><input type="email" name="email" maxlength="254" required autofocus autocomplete="off" placeholder="nome@empresa.com"></label>
        <p>Você recebe um link para enviar. Quem entra começa como Membro, e o papel muda na lista.</p><footer><button class="orb-botao">Gerar convite</button></footer></form>`,
    });
    pop?.el.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const { email } = e.target.elements;
      if (await convidar(email.value.trim(), e.target.querySelector('footer button'))) pop.fechar();
      else email.focus();
    });
  }

  // ------------------------------------------------------------ cliques e campos
  function abrirOpcoes(b, item) {
    const [tipo, id] = [item.slice(0, 1), item.slice(2)];
    if (tipo === 'q') {
      const q = E.quadros.find((x) => x.id === id);
      tela.menu(b, `Opções de ${q.titulo}`, [
        { url: q.url, nome: 'Abrir' }, { url: q.url, nome: 'Abrir em outra aba', fora: true }, '-',
        { url: `${calendario}?quadro=${id}`, nome: 'Ver no calendário' }, { url: q.arquivos, nome: 'Arquivos' },
        E.administrador && { url: `${historico}?quadro=${id}`, nome: 'Histórico de alterações' },
        '-', { op: 'renomear', nome: 'Renomear' }, { op: 'config', nome: 'Configurar tabela' },
        ...(E.planejador ? [
          { op: 'mover', nome: 'Mover para projeto' }, { op: 'tipo', nome: 'Alterar tipo' },
          { op: 'duplicar', nome: 'Duplicar quadro' },
          { op: 'modelo', nome: 'Salvar como modelo' }, '-', { op: 'arquivar', nome: 'Arquivar quadro' },
          { op: 'excluir', nome: 'Excluir quadro', perigo: true },
        ] : []),
      ], (op) => window.gerirQuadro(id, op));
    } else if (tipo === 'p') {
      const p = pessoaDe(id);
      tela.menu(b, `Opções de ${p.nome}`, [
        { url: `${calendario}?pessoa=${id}`, nome: 'Ver no calendário' }, E.planejador && { url: capacidade, nome: 'Ver a carga da semana' },
        p.sem_acesso && E.planejador && { op: 'renomear', nome: 'Renomear' },
        ...(E.dono && !p.dono ? ['-', { op: 'remover', nome: 'Remover da equipe', perigo: true }] : []),
      ], (op) => { if (op === 'remover') void remover(p); else tela.porChave(`nome:${id}`)?.select(); });
    } else {
      const c = E.convites.find((x) => x.id === Number(id));
      tela.menu(b, `Opções do convite de ${c.email}`, [{ op: 'outro', nome: 'Gerar outro link' }, '-', { op: 'revogar', nome: 'Cancelar o convite', perigo: true }], (op) => {
        if (op === 'outro') { void convidar(c.email); return; }
        E.convites = E.convites.filter((x) => x !== c);
        fila.enviar(API, { acao: 'revogar', convite: c.id });
        desenhar();
        avisar(`O convite de ${c.email} não vale mais.`);
      });
    }
  }
  raiz.addEventListener('click', (e) => {
    const b = e.target.closest('[data-eq]');
    if (!b) {
      const parada = e.target.closest('span.td-cel[title]:not(.td-nota)'); // não muda aqui: diz o porquê
      if (parada) avisar(parada.title);
      return;
    }
    const { eq, k } = b.dataset, item = b.closest('[data-item]')?.dataset.item, p = item && pessoaDe(item.slice(2));
    if (eq === 'papel') {
      escolher(b, {
        rotulo: `Papel de ${p.nome}`, unica: true, marcadas: [p.papel], itens: Object.entries(PAPEIS).map(([id, x]) => ({ id, nome: x.nome, nota: x.nota, sinal: cor(x.cor) })),
        aoMudar: ([papel]) => mudar(p.id, 'papel', papel, { foco: k }),
      });
    } else if (eq === 'disciplina') tela.etiquetas(b, 'Disciplina', [...E.disciplinas.slice(1), E.disciplinas[0]].map(([id, nome]) => [id, nome, DISCIPLINAS[id]]), p.disciplina, (d) => mudar(p.id, 'disciplina', d, { foco: k }));
    else if (eq === 'opcoes') abrirOpcoes(b, item);
    else if (eq === 'recolher') {
      const { grupo } = b.closest('[data-grupo]').dataset;
      if (!recolhidos.delete(grupo)) recolhidos.add(grupo);
      try { localStorage.setItem(GAVETA, JSON.stringify([...recolhidos])); } catch { /* navegação privada */ }
      desenhar();
    } else if (eq === 'criar-quadro') abrirCriarQuadro(b);
    else if (eq === 'convidar') abrirConvidar(b);
    else if (eq === 'limpar') { busca = barra.querySelector('input').value = ''; desenhar(); }
  });
  tela.campos((campo, valor) => {
    const id = campo.closest('[data-item]').dataset.item.slice(2);
    if (campo.dataset.campo === 'nome') {
      if (!valor) return false;
      mudar(id, 'nome', valor);
      return true;
    }
    const horas = Number(valor.replace(',', '.'));
    if (!valor || !(horas >= 0 && horas <= 80)) { avisar('Use de 0 a 80 horas por semana.', { erro: true }); return false; }
    mudar(id, 'horas', Math.round(horas * 10) / 10);
    return true;
  });
  tela.novos((grupo, texto) => {
    if (grupo === 'sem') return adicionar(texto);
    if (!emailValido(texto)) { avisar('Escreva um e-mail completo, como nome@empresa.com.', { erro: true }); return false; }
    void convidar(texto);
    return true;
  });
  ligarBusca(barra.querySelector('input'), (texto) => { busca = texto.trim(); desenhar(); });
  campoNome?.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') campoNome.value = E.nome;
    if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); campoNome.blur(); }
  });
  function renomearEquipe(nome, volta = true) {
    const antes = E.nome;
    if (nome === antes) return;
    E.nome = campoNome.value = nome;
    document.title = `${nome} · Órbita`;
    for (const el of document.querySelectorAll('[data-nome-equipe]')) el.textContent = nome;
    for (const el of document.querySelectorAll('[data-inicial-area]')) el.textContent = Array.from(nome)[0].toUpperCase();
    for (const el of document.querySelectorAll('.ga-opcoes > summary')) el.setAttribute('aria-label', 'Opções da área ' + nome);
    fila.enviar(API, { acao: 'equipe', nome });
    avisar(volta ? `A área agora se chama “${nome}”.` : 'Alteração desfeita.', volta ? { desfazer: () => renomearEquipe(antes, false) } : {});
  }
  campoNome?.addEventListener('change', () => {
    const nome = campoNome.value.trim().replace(/\s+/g, ' ');
    if (nome) renomearEquipe(nome);
    else campoNome.value = E.nome;
  });

  // ------------------------------------------------------------ início
  E = JSON.parse(document.getElementById('equipe-dados').textContent);
  desenhar();
  manterAtual(lerTudo, { ocupada: () => !fila.parada() });
  if (location.hash === '#criar-quadro') { const b = barra.querySelector('[data-eq="criar-quadro"]'); if (b) abrirCriarQuadro(b); }
  if (location.hash === '#responsaveis') { recolhidos.delete('sem'); desenhar({ foco: 'novo:sem' }); document.activeElement.scrollIntoView({ block: 'center' }); }
})();
