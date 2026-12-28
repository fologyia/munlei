/* A janela "Automações" do quadro: a lista, o editor "quando, se, então" e o histórico de cada uma.
   O que existe para escolher e a regra em palavras vêm do servidor (orbita/automacoes.py), que confere tudo de novo ao salvar. */
(() => {
  'use strict';
  const painel = document.getElementById('qd-compartilhado'), botao = document.querySelector('[data-automatizar]');
  const API = painel?.dataset.automacoes;
  if (!API || !botao) return;
  const { esc, pedir, avisar, confirmar, plural, tempo, dataHora, icone } = window.orbita;
  const RAIO = '<path d="m13 3-8 11h6l-1 7 9-11h-6l1-7Z"/>';
  const QUANDO = [['muda', 'uma coluna mudar'], ['criada', 'uma tarefa for criada'], ['atribuida', 'alguém receber a tarefa'], ['subitens', 'todos os subitens forem concluídos'],
    ['prazo', 'uma data chegar'], ['agenda', 'for um dia e horário']];
  const ENTAO = [['campo', 'mudar uma coluna'], ['mover', 'mover para o grupo'], ['pessoa', 'mudar os responsáveis'], ['data', 'definir uma data'],
    ['subitem', 'criar um subitem'], ['criar', 'criar uma tarefa'], ['avisar', 'avisar pessoas']];
  const OPERADORES = {
    escolha: [['igual', 'é'], ['diferente', 'não é'], ['vazio', 'está vazio'], ['preenchido', 'está preenchido']],
    texto: [['contem', 'contém'], ['exclui', 'não contém'], ['igual', 'é'], ['diferente', 'não é'], ['vazio', 'está vazio'], ['preenchido', 'está preenchido']],
    numero: [['igual', 'é'], ['diferente', 'não é'], ['maior', 'maior que'], ['menor', 'menor que'], ['vazio', 'está vazio'], ['preenchido', 'está preenchido']],
    data: [['hoje', 'é hoje'], ['semana', 'está nos próximos 7 dias'], ['atrasado', 'está em atraso'], ['menor', 'é antes de'], ['maior', 'é depois de'], ['igual', 'é'], ['diferente', 'não é'], ['vazio', 'está vazio'], ['preenchido', 'está preenchido']],
  };
  const SEM_VALOR = ['vazio', 'preenchido', 'hoje', 'semana', 'atrasado'];
  const DIAS = ['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo'];
  const QUALQUER = '*'; // "qualquer valor": no servidor, a regra sem a chave "valor"
  const MAXIMO = 5;
  let E = null, dlg = null, tela = null, vista = 'lista', R = null, ocupado = false;

  // ------------------------------------------------------------ o que há no quadro
  const campo = (id) => E.campos.find((c) => c.id === id);
  const opcoesDe = (id) => (campo(id)?.opcoes || []).map(([v, nome]) => [v, nome]);
  const grupos = () => opcoesDe('grupo');
  const pessoas = () => E.pessoas.map(([id, nome]) => [id, nome]);
  const definiveis = () => E.campos.filter((c) => c.define && c.tipo !== 'data').map((c) => [c.id, c.nome]);
  const datas = (so) => E.campos.filter((c) => c.tipo === 'data' && (!so || c.define)).map((c) => [c.id, c.nome]);
  const concluido = () => (campo('status').opcoes.find(([v]) => v === 'feito') || campo('status').opcoes[0])[0];
  const eu = painel.dataset.pessoa;

  // ------------------------------------------------------------ modelos prontos
  const RECEITAS = [
    { nome: 'Arrumar o que terminou', texto: 'Quando o status for concluído, mover para outro grupo', regra: () => ({ quando: { tipo: 'muda', campo: 'status', valor: concluido() }, entao: [{ tipo: 'mover', grupo: grupos().at(-1)[0] }] }) },
    { nome: 'Dar um responsável', texto: 'Quando uma tarefa for criada, atribuir a alguém', regra: () => ({ quando: { tipo: 'criada', nivel: 'principal' }, se: [{ campo: 'pessoa', op: 'vazio' }], entao: [{ tipo: 'pessoa', modo: 'trocar', pessoa: '' }] }) },
    { nome: 'Lembrar do prazo', texto: 'Quando faltarem 3 dias, avisar os responsáveis', regra: () => ({ quando: { tipo: 'prazo', campo: 'prazo', dias: -3, hora: 8 }, entao: [{ tipo: 'avisar', quem: ['responsaveis'], texto: '«{tarefa}» vence em {prazo}.' }] }) },
    { nome: 'Cobrar o atraso', texto: 'Quando o prazo passar, avisar responsáveis e planejamento', regra: () => ({ quando: { tipo: 'prazo', campo: 'prazo', dias: 1, hora: 8 }, entao: [{ tipo: 'avisar', quem: ['responsaveis', 'planejamento'], texto: '«{tarefa}» venceu em {prazo} e está {status}.' }] }) },
    { nome: 'Dar um prazo', texto: 'Quando alguém receber a tarefa, prazo em 5 dias úteis', regra: () => ({ quando: { tipo: 'atribuida' }, se: [{ campo: 'prazo', op: 'vazio' }], entao: [{ tipo: 'data', campo: 'prazo', dias: 5, uteis: true }] }) },
    { nome: 'Fechar com os subitens', texto: 'Quando todos os subitens terminarem, concluir a tarefa', regra: () => ({ quando: { tipo: 'subitens' }, entao: [{ tipo: 'campo', campo: 'status', valor: concluido() }] }) },
    { nome: 'Pedir a conferência', texto: 'Quando o status mudar, criar um subitem de revisão', regra: () => ({ quando: { tipo: 'muda', campo: 'status', valor: opcoesDe('status').some(([v]) => v === 'verificacao') ? 'verificacao' : concluido(), nivel: 'principal' }, entao: [{ tipo: 'subitem', nome: 'Conferir {tarefa}', pessoa: '' }] }) },
    { nome: 'Rotina da semana', texto: 'Toda segunda, criar uma tarefa', regra: () => ({ quando: { tipo: 'agenda', cada: 'semana', dia: 0, hora: 8 }, entao: [{ tipo: 'criar', nome: 'Relatório da semana de {data}', grupo: grupos()[0][0], pessoa: '' }] }) },
  ];

  // ------------------------------------------------------------ partes do editor
  /** Todo controle tem data-c com o caminho do valor na regra ("entao.0.campo") e data-k igual, para o foco voltar. */
  const chave = (c) => `data-c="${c}" data-k="${c}"`;
  const lista = (c, pares, atual, rotulo, vazio) => `<select ${chave(c)} aria-label="${rotulo}">${vazio !== undefined && !pares.some(([v]) => v === atual) ? `<option value="" selected>${vazio}</option>` : ''}${pares.map(([v, n]) => `<option value="${esc(v)}"${v === atual ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
  const entrada = (c, tipo, atual, rotulo, extra = '') => `<input type="${tipo}" ${chave(c)} value="${esc(atual ?? '')}" aria-label="${rotulo}" ${extra}>`;
  const numero = (c, atual, rotulo, min, max) => entrada(c, 'number', atual, rotulo, `min="${min}" max="${max}" step="1" class="ar-numero" required`);
  const horas = (c, atual) => lista(c, Array.from({ length: 24 }, (_, h) => [String(h), `${h}h`]), String(atual), 'Horário');
  const niveis = (c, atual) => lista(c, [['', 'tarefas e subitens'], ['principal', 'só tarefas principais'], ['subitem', 'só subitens']], atual || '', 'Em quais tarefas');
  function valorDe(c, id, atual) {
    const f = campo(id);
    if (f.tipo === 'escolha') return lista(c, opcoesDe(id), atual, `Valor de ${esc(f.nome)}`, 'Escolha…');
    return entrada(c, f.tipo === 'data' ? 'date' : 'text', atual, `Valor de ${esc(f.nome)}`, `maxlength="200" placeholder="Valor"${f.tipo === 'numero' ? ' inputmode="decimal"' : ''}`);
  }
  function editarQuando(q) {
    const p = [lista('quando.tipo', QUANDO, q.tipo, 'Quando')];
    if (q.tipo === 'muda') {
      const c = campo(q.campo);
      p.push(lista('quando.campo', E.campos.map((x) => [x.id, x.nome]), q.campo, 'Coluna', 'Escolha…'));
      if (c?.tipo === 'escolha') p.push('<span>para</span>', lista('quando.valor', [[QUALQUER, 'qualquer valor'], ...opcoesDe(q.campo)], q.valor ?? QUALQUER, 'Novo valor'));
    } else if (q.tipo === 'atribuida') p.push(lista('quando.pessoa', [['', 'qualquer pessoa'], ...pessoas()], q.pessoa || '', 'Pessoa'));
    else if (q.tipo === 'prazo') {
      const lado = q.dias < 0 ? 'antes' : q.dias > 0 ? 'depois' : 'no';
      p.push(lista('quando.campo', datas(), q.campo, 'Data', 'Escolha…'),
        ...(lado === 'no' ? [] : [numero('quando.quantos', Math.abs(q.dias), 'Quantos dias', 1, 60)]),
        lista('quando.lado', [['antes', 'dias antes'], ['no', 'no próprio dia'], ['depois', 'dias depois']], lado, 'Antes ou depois'), '<span>às</span>', horas('quando.hora', q.hora));
    } else if (q.tipo === 'agenda') {
      p.push(lista('quando.cada', [['dia', 'todo dia'], ['util', 'todo dia útil'], ['semana', 'toda semana'], ['mes', 'todo mês']], q.cada, 'De quanto em quanto tempo'));
      if (q.cada === 'semana') p.push(lista('quando.dia', DIAS.map((d, i) => [String(i), d]), String(q.dia), 'Dia da semana'));
      if (q.cada === 'mes') p.push('<span>no dia</span>', numero('quando.dia', q.dia, 'Dia do mês', 1, 31));
      p.push('<span>às</span>', horas('quando.hora', q.hora));
    }
    if (!['agenda', 'subitens'].includes(q.tipo)) p.push('<span>em</span>', niveis('quando.nivel', q.nivel));
    return p.join('');
  }
  function editarCondicao(c, i) {
    const f = campo(c.campo), base = `se.${i}`;
    return `<li class="ar-linha"><div class="ar-partes">${lista(`${base}.campo`, E.campos.map((x) => [x.id, x.nome]), c.campo, 'Coluna da condição', 'Escolha…')}
      ${f ? lista(`${base}.op`, OPERADORES[f.tipo], c.op, 'Condição') + (SEM_VALOR.includes(c.op) ? '' : valorDe(`${base}.valor`, c.campo, c.valor)) : ''}</div>
      <button type="button" class="ar-tirar" data-op="tirar" data-valor="${base}" data-k="tirar:${base}" aria-label="Remover condição">×</button></li>`;
  }
  const PISTA = '<small class="ar-pista">Pode usar {tarefa}, {status}, {grupo}, {prazo}, {responsavel}, {quadro} e {data}.</small>';
  const PISTA_HORARIO = '<small class="ar-pista">Pode usar {quadro} e {data}.</small>';
  function editarAcao(a, i, comTarefa) {
    const b = `entao.${i}`, p = [lista(`${b}.tipo`, ENTAO.filter(([t]) => comTarefa || ['criar', 'avisar'].includes(t)), a.tipo, 'O que fazer')];
    let resto = '';
    if (a.tipo === 'campo') p.push(lista(`${b}.campo`, definiveis(), a.campo, 'Coluna', 'Escolha…'), ...(campo(a.campo) ? ['<span>para</span>', campo(a.campo).tipo === 'escolha' && a.campo !== 'status' && !opcoesDe(a.campo).some(([v]) => v === '')
      ? lista(`${b}.valor`, [['', '(em branco)'], ...opcoesDe(a.campo)], a.valor || '', 'Novo valor') : valorDe(`${b}.valor`, a.campo, a.valor)] : []));
    else if (a.tipo === 'mover') p.push(lista(`${b}.grupo`, grupos(), a.grupo, 'Grupo', 'Escolha…'));
    else if (a.tipo === 'pessoa') p.push(lista(`${b}.modo`, [['trocar', 'atribuir só a'], ['somar', 'incluir também'], ['tirar', 'tirar todos']], a.modo, 'Como'), a.modo === 'tirar' ? '' : lista(`${b}.pessoa`, pessoas(), a.pessoa, 'Pessoa', 'Escolha…'));
    else if (a.tipo === 'data') p.push(lista(`${b}.campo`, datas(true), a.campo, 'Data', 'Escolha…'), '<span>para daqui a</span>', numero(`${b}.dias`, a.dias, 'Dias', 0, 366), lista(`${b}.uteis`, [['nao', 'dias corridos'], ['sim', 'dias úteis']], a.uteis ? 'sim' : 'nao', 'Tipo de dia'));
    else if (a.tipo === 'avisar') {
      const nomes = { responsaveis: 'Responsáveis pela tarefa', planejamento: 'Quem planeja' }, quem = a.quem || [];
      const nome = (q) => nomes[q] || E.pessoas.find(([id]) => id === q)?.[1] || 'Pessoa que saiu', fora = quem.filter((q) => E.pessoas.some(([id, , ve]) => id === q && !ve));
      const faltam = [...(comTarefa ? ['responsaveis'] : []), 'planejamento', ...E.pessoas.map(([id]) => id)].filter((q) => !quem.includes(q));
      p.push(...quem.map((q) => `<span class="ar-quem">${esc(nome(q))}<button type="button" data-op="sem-pessoa" data-valor="${i}:${esc(q)}" data-k="${b}.quem.${esc(q)}" aria-label="Não avisar ${esc(nome(q))}">×</button></span>`),
        faltam.length ? lista(`${b}.mais`, [['', '+ Pessoa'], ...faltam.map((q) => [q, nome(q)])], '', 'Adicionar quem recebe o aviso') : '');
      resto = `${entrada(`${b}.texto`, 'text', a.texto, 'Texto do aviso', `maxlength="200" placeholder="${comTarefa ? 'Texto do aviso (opcional)' : 'Texto do aviso'}" class="ar-largo"`)}${comTarefa ? PISTA : PISTA_HORARIO}
        ${fora.length ? `<small class="ar-alerta">${esc(fora.map(nome).join(', '))} não ${fora.length === 1 ? 'vê' : 'veem'} este quadro e não ${fora.length === 1 ? 'recebe' : 'recebem'} o aviso.</small>` : ''}`;
    } else {
      p.push(...(a.tipo === 'criar' ? ['<span>em</span>', lista(`${b}.grupo`, grupos(), a.grupo, 'Grupo', 'Escolha…')] : []), '<span>para</span>', lista(`${b}.pessoa`, [['', 'ninguém'], ...pessoas()], a.pessoa || '', 'Responsável'));
      resto = `${entrada(`${b}.nome`, 'text', a.nome, 'Nome da tarefa', 'maxlength="120" placeholder="Nome da nova tarefa" class="ar-largo" required')}${comTarefa ? PISTA : PISTA_HORARIO}`;
    }
    return `<li class="ar-linha"><div class="ar-partes">${p.join('')}${resto}</div>
      <button type="button" class="ar-tirar" data-op="tirar" data-valor="${b}" data-k="tirar:${b}" aria-label="Remover ação"${R.entao.length === 1 ? ' hidden' : ''}>×</button></li>`;
  }

  // ------------------------------------------------------------ vistas
  function cartao(a) {
    const uso = a.usos ? `Rodou ${plural(a.usos, 'vez', 'vezes')} em 30 dias · última ${tempo(a.ultima)}` : 'Ainda não rodou nos últimos 30 dias';
    const partes = a.frase ? `<b>${esc(a.frase.quando)}</b>${a.frase.se ? `, se <b>${esc(a.frase.se)}</b>` : ''}: <b>${esc(a.frase.entao)}</b>.` : '';
    return `<li class="ar-cartao${a.ativa ? '' : ' is-desligada'}">
      <header><h3>${esc(a.nome)}</h3><button type="button" class="orb-chave" role="switch" aria-checked="${a.ativa}" aria-label="${esc(a.nome)}" data-op="ligar" data-valor="${a.id}" data-k="ligar:${a.id}"><span>${a.ativa ? 'Ligada' : 'Desligada'}</span><i></i></button></header>
      ${a.problema ? `<p class="ar-alerta" role="status">Não está rodando. ${esc(a.problema)} Edite para ajustar.</p>` : `<p>${partes}</p>`}
      <footer><span>${uso}${a.falhas ? ` · <span class="ar-falhas">${plural(a.falhas, 'vez não pôde', 'vezes não pôde')} agir</span>` : ''}</span>
        <span><button type="button" class="orb-link" data-op="historico" data-valor="${a.id}" data-k="historico:${a.id}">Histórico</button>
        <button type="button" class="orb-link" data-op="editar" data-valor="${a.id}" data-k="editar:${a.id}">Editar</button>
        <button type="button" class="orb-link ar-excluir" data-op="excluir" data-valor="${a.id}" data-k="excluir:${a.id}">Excluir</button></span></footer></li>`;
  }
  const receitas = () => `<ul class="ar-receitas">${RECEITAS.map((r, i) => `<li><button type="button" data-op="receita" data-valor="${i}" data-k="receita:${i}"><b>${r.nome}</b><small>${r.texto}</small></button></li>`).join('')}</ul>`;
  const VISTAS = {
    lista: () => [E.automacoes.length ? 'Automações do quadro' : 'Automações', E.automacoes.length
      ? `<ul class="ar-lista">${E.automacoes.map(cartao).join('')}</ul>`
      : `<p class="ar-abertura">O quadro faz sozinho o que se repete: “quando isto acontecer, faça aquilo”. Comece por um modelo e ajuste, ou crie do zero.</p>${receitas()}`,
    `<button type="button" class="orb-botao" data-op="${E.automacoes.length ? 'nova' : 'zero'}" data-k="nova"${E.automacoes.length >= E.limite ? ' disabled' : ''}>${E.automacoes.length ? 'Nova automação' : 'Criar do zero'}</button>`],
    modelos: () => ['Nova automação', receitas(), '<button type="button" class="orb-botao orb-botao--secundario" data-op="voltar" data-k="voltar">Voltar</button><button type="button" class="orb-botao" data-op="zero" data-k="zero">Criar do zero</button>'],
    editor() {
      const comTarefa = R.quando.tipo !== 'agenda';
      return [R.id ? 'Editar automação' : 'Nova automação', `<form id="ar-form" class="ar-editor">
        <section><h3>Quando</h3><div class="ar-partes">${editarQuando(R.quando)}</div></section>
        ${comTarefa ? `<section><h3>Se <small>opcional; todas precisam valer</small></h3><ul>${R.se.map(editarCondicao).join('')}</ul>
          ${R.se.length < MAXIMO ? '<button type="button" class="orb-link" data-op="mais-se" data-k="mais-se">+ Condição</button>' : ''}</section>` : ''}
        <section><h3>Então</h3><ul>${R.entao.map((a, i) => editarAcao(a, i, comTarefa)).join('')}</ul>
          ${R.entao.length < MAXIMO ? '<button type="button" class="orb-link" data-op="mais-entao" data-k="mais-entao">+ Ação</button>' : ''}</section>
        <label class="ar-nome">Nome<input type="text" ${chave('nome')} maxlength="80" value="${esc(R.nome)}" placeholder="Opcional: sem nome, usamos o que ela faz"></label></form>`,
      '<button type="button" class="orb-botao orb-botao--secundario" data-op="voltar" data-k="voltar">Cancelar</button><button type="submit" form="ar-form" class="orb-botao" data-k="salvar">Salvar</button>'];
    },
    historico: () => [`Histórico: ${R.nome}`, R.linhas.length ? `<ul class="ar-historico">${R.linhas.map((l) => `<li${l.erro ? ' class="is-falha"' : ''}><time datetime="${l.em}" title="${esc(dataHora(l.em))}">${esc(tempo(l.em))}</time>
        <span>${l.tarefa_nome ? `<b>${esc(l.tarefa_nome)}</b>` : ''}${esc(l.erro ? `Não rodou: ${l.erro}` : l.resumo)}</span></li>`).join('')}</ul>` : '<p class="ar-abertura">Esta automação ainda não rodou.</p>',
    '<button type="button" class="orb-botao orb-botao--secundario" data-op="voltar" data-k="voltar">Voltar</button>'],
  };
  function desenhar(foco) {
    const [titulo, corpo, rodape] = VISTAS[vista]();
    tela.pintar(`<header><h2 id="ar-titulo">${icone(RAIO)}${esc(titulo)}</h2><button type="button" aria-label="Fechar" data-op="fechar" data-k="fechar">×</button></header>
      <div class="ar-corpo">${corpo}</div><p class="gq-erro" role="alert"></p><footer>${rodape}</footer>`, foco === undefined ? {} : { foco });
  }
  const mostrar = (nova, foco) => { vista = nova; desenhar(foco); dlg.querySelector('.ar-corpo').scrollTop = 0; };

  // ------------------------------------------------------------ editar
  const NOVA_ACAO = {
    campo: () => ({ campo: 'status', valor: concluido() }), mover: () => ({ grupo: '' }), pessoa: () => ({ modo: 'trocar', pessoa: '' }), data: () => ({ campo: 'prazo', dias: 3, uteis: true }),
    subitem: () => ({ nome: '', pessoa: '' }), criar: () => ({ nome: '', grupo: grupos()[0][0], pessoa: '' }), avisar: () => ({ quem: [R.quando.tipo === 'agenda' ? eu : 'responsaveis'], texto: '' }),
  };
  const NOVO_QUANDO = {
    muda: () => ({ campo: 'status', valor: concluido() }), criada: () => ({ nivel: 'principal' }), atribuida: () => ({}), subitens: () => ({}),
    prazo: () => ({ campo: 'prazo', dias: -1, hora: 8 }), agenda: () => ({ cada: 'semana', dia: 0, hora: 8 }),
  };
  const acao = (tipo) => ({ tipo, ...NOVA_ACAO[tipo]() });
  function novoOperador(id, c) {
    const f = campo(id);
    c.op = OPERADORES[f.tipo][0][0];
    if (f.tipo === 'escolha') c.valor = f.opcoes[0]?.[0] ?? '';
    else c.valor = '';
  }
  /** Leva o que a pessoa escolheu para a regra. Devolve se a tela precisa ser refeita, por haver outros controles agora. */
  function levar(caminho, valor) {
    if (caminho === 'nome') { R.nome = valor; return false; }
    const partes = caminho.split('.'), nome = partes.at(-1), alvo = partes[0] === 'quando' ? R.quando : R[partes[0]][Number(partes[1])];
    if (partes[0] === 'quando') {
      if (nome === 'tipo') {
        R.quando = { tipo: valor, ...NOVO_QUANDO[valor]() };
        if (valor === 'agenda') { R.se = []; R.entao = R.entao.filter((a) => a.tipo === 'criar'); if (!R.entao.length) R.entao = [acao('criar')]; }
        return true;
      }
      if (nome === 'quantos') { alvo.dias = Math.sign(alvo.dias) * (Math.abs(Number(valor)) || 1); return false; } // vazio não passa pelo "required"
      if (nome === 'lado') { alvo.dias = { antes: -1, no: 0, depois: 1 }[valor] * (Math.abs(alvo.dias) || 1); return true; }
      if (nome === 'cada') { alvo.cada = valor; alvo.dia = valor === 'mes' ? 1 : 0; return true; }
      if (nome === 'campo' && alvo.tipo === 'muda') delete alvo.valor;
      if (nome === 'valor' && valor === QUALQUER) { delete alvo.valor; return false; }
      if ((nome === 'nivel' || nome === 'pessoa') && !valor) { delete alvo[nome]; return false; }
    }
    if (partes[0] === 'se') {
      if (nome === 'campo') { alvo.campo = valor; novoOperador(valor, alvo); return true; }
      if (nome === 'op') { alvo.op = valor; return true; }
    }
    if (partes[0] === 'entao') {
      if (nome === 'tipo') { R.entao[Number(partes[1])] = acao(valor); return true; }
      if (nome === 'mais') { if (valor) alvo.quem.push(valor); return true; }
      if (nome === 'campo' && alvo.tipo === 'campo') { alvo.campo = valor; alvo.valor = campo(valor).tipo === 'escolha' ? campo(valor).opcoes[0]?.[0] ?? '' : ''; return true; }
      if (nome === 'modo') { alvo.modo = valor; return true; }
      if (nome === 'uteis') { alvo.uteis = valor === 'sim'; return false; }
    }
    alvo[nome] = ['hora', 'dia', 'dias'].includes(nome) ? (valor === '' ? null : Number(valor)) : valor;
    return nome === 'campo';
  }
  const abrirEditor = (regra, extra = {}) => {
    R = { id: '', nome: '', se: [], ...structuredClone(regra), ...extra };
    mostrar('editor', 'quando.tipo');
  };

  // ------------------------------------------------------------ servidor
  async function fazer(corpo, url = API) {
    if (ocupado) return null;
    ocupado = true;
    dlg.setAttribute('aria-busy', 'true');
    const erro = dlg.querySelector('.gq-erro');
    if (erro) erro.textContent = '';
    try { return await pedir(url, corpo); } catch (falha) {
      const onde = dlg.querySelector('.gq-erro');
      if (onde) onde.textContent = falha.message; else avisar(falha.message, { erro: true });
      return null;
    } finally {
      ocupado = false;
      dlg.removeAttribute('aria-busy');
    }
  }
  async function mudar(corpo, texto, foco) {
    const novo = await fazer(corpo);
    if (!novo || !dlg.isConnected) return;
    E = novo;
    avisar(texto);
    mostrar('lista', foco);
  }
  const achar = (id) => E.automacoes.find((a) => a.id === id);
  const OPS = {
    fechar: () => dlg.close(),
    voltar: () => mostrar('lista', R?.id ? `editar:${R.id}` : 'nova'),
    nova: () => { R = null; mostrar('modelos', 'receita:0'); },
    zero: () => { R = { quando: {} }; abrirEditor({ quando: { tipo: 'muda', ...NOVO_QUANDO.muda() }, entao: [{ tipo: 'mover', grupo: '' }] }); },
    receita: (i) => { const r = RECEITAS[Number(i)]; abrirEditor(r.regra(), { nome: r.nome }); },
    editar: (id) => { const a = achar(id); abrirEditor(a.regra, { id, nome: a.nome }); },
    ligar: (id) => { const a = achar(id); void mudar({ acao: 'ligar', id, ativa: !a.ativa }, a.ativa ? 'Automação desligada.' : 'Automação ligada.', `ligar:${id}`); },
    async excluir(id) {
      const a = achar(id);
      if (await confirmar({ titulo: `Excluir “${a.nome}”?`, texto: 'O histórico dela também sai. O que ela já fez nas tarefas continua.', acao: 'Excluir', perigo: true })) await mudar({ acao: 'excluir', id }, 'Automação excluída.', 'nova');
    },
    async historico(id) {
      const r = await fazer(undefined, `${API}?historico=${id}`);
      if (r) { R = { id, nome: achar(id).nome, linhas: r.historico }; mostrar('historico', 'voltar'); }
    },
    'mais-se': () => { const c = { campo: 'status' }; novoOperador('status', c); R.se.push(c); desenhar(`se.${R.se.length - 1}.campo`); },
    'mais-entao': () => { R.entao.push(acao('avisar')); desenhar(`entao.${R.entao.length - 1}.tipo`); },
    tirar: (onde) => { const [parte, i] = onde.split('.'); R[parte].splice(Number(i), 1); desenhar(`mais-${parte}`); },
    'sem-pessoa': (v) => { const i = v.indexOf(':'), a = R.entao[Number(v.slice(0, i))]; a.quem = a.quem.filter((q) => q !== v.slice(i + 1)); desenhar(`entao.${v.slice(0, i)}.mais`); },
  };

  async function abrir() {
    if (dlg) return;
    dlg = document.createElement('dialog');
    dlg.className = 'gq-dialogo ar-janela';
    dlg.setAttribute('aria-labelledby', 'ar-titulo');
    dlg.innerHTML = '<div class="ar-palco"><header><h2 id="ar-titulo">Automações</h2></header><div class="ar-corpo"><p role="status">Carregando…</p></div><p class="gq-erro" role="alert"></p></div>';
    document.body.append(dlg);
    tela = window.orbitaTela.criarTela(dlg.firstElementChild);
    dlg.addEventListener('close', () => { dlg.remove(); dlg = null; botao.focus(); });
    dlg.addEventListener('cancel', (e) => { if (vista === 'editor') { e.preventDefault(); OPS.voltar(); } });
    dlg.addEventListener('click', (e) => {
      const b = e.target.closest('[data-op]');
      if (b && !ocupado) void OPS[b.dataset.op](b.dataset.valor);
    });
    dlg.addEventListener('input', (e) => { if (e.target.dataset.c && e.target.matches('input')) levar(e.target.dataset.c, e.target.value); });
    dlg.addEventListener('change', (e) => { if (e.target.dataset.c && e.target.matches('select') && levar(e.target.dataset.c, e.target.value)) desenhar(); });
    dlg.addEventListener('submit', (e) => {
      e.preventDefault();
      const { quando, se, entao } = R;
      void mudar({ acao: 'salvar', ...(R.id ? { id: R.id } : {}), nome: R.nome.trim(), regra: { quando, se, entao } }, R.id ? 'Automação salva.' : 'Automação criada e ligada.', R.id ? `editar:${R.id}` : 'nova');
    });
    vista = 'lista';
    dlg.showModal();
    const dados = await fazer(undefined);
    if (dados && dlg) { E = dados; mostrar('lista', E.automacoes.length ? 'nova' : 'receita:0'); }
  }
  botao.addEventListener('click', () => void abrir());
  // a página Automações da área abre o quadro já nesta janela
  const url = new URL(location.href);
  if (url.searchParams.has('automacoes')) {
    url.searchParams.delete('automacoes');
    history.replaceState(history.state, '', url);
    window.addEventListener('load', () => void abrir(), { once: true });
  }
})();
