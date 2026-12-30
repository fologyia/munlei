/* A janela "Automações" do quadro: Criar (modelos e a frase "quando isto acontecer, então faça isto") e Gerir (a lista e o histórico).
   O que existe para escolher e a regra em palavras vêm do servidor (orbita/automacoes.py), que confere tudo de novo ao salvar. */
(() => {
  'use strict';
  const painel = document.getElementById('qd-compartilhado'), botao = document.querySelector('[data-automatizar]');
  const API = painel?.dataset.automacoes;
  if (!API || !botao) return;
  const { esc, pedir, avisar, confirmar, plural, tempo, dataHora, icone, normal, popover } = window.orbita;
  const RAIO = '<path d="m13 3-8 11h6l-1 7 9-11h-6l1-7Z"/>';
  const SINAIS = {
    status: '<rect x="4" y="5" width="16" height="14" rx="1.5"/><path d="M4 9.7h16M4 14.3h16"/>', coluna: '<rect x="4" y="5" width="16" height="14" rx="1.5"/><path d="M10 5v14m5-14v14"/>',
    nova: '<circle cx="12" cy="12" r="8"/><path d="M12 8.5v7M8.5 12h7"/>', relogio: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
    data: '<rect x="4" y="5.5" width="16" height="14" rx="1.5"/><path d="M4 10h16M8.5 3.5v4m7-4v4"/>', pessoa: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
    sub: '<path d="M6 4v11a2 2 0 0 0 2 2h4"/><rect x="12" y="13.5" width="8" height="7" rx="1.5"/><rect x="3.5" y="3" width="8" height="5" rx="1.5"/>', mover: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
    tocar: '<path d="M8 5.5v13l10.5-6.5L8 5.5Z"/>',
    sino: '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2H5l1.5-2ZM10 21h4"/>', certo: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', desce: '<path d="M12 4v15m-6-6 6 6 6-6"/>',
  };
  const QUANDO = { muda: 'uma coluna mudar', criada: 'uma tarefa for criada', atribuida: 'alguém receber a tarefa', subitens: 'todos os subitens forem concluídos', prazo: 'uma data chegar', agenda: 'chegar um dia e horário' };
  const ENTAO = { campo: 'mudar uma coluna', mover: 'mover para um grupo', pessoa: 'mudar os responsáveis', data: 'definir uma data', subitem: 'criar um subitem', criar: 'criar uma tarefa', avisar: 'avisar alguém',
    criar_fora: 'criar uma tarefa em outro quadro', mover_fora: 'mover a tarefa para outro quadro', ligadas: 'mudar as tarefas ligadas em outro quadro' };
  const FORA = ['criar_fora', 'mover_fora', 'ligadas'];
  const DE_HORARIO = ['criar', 'criar_fora', 'avisar']; // sem uma tarefa, só cabem estas
  /** O que aparece ao abrir "Quando isto acontecer" e "Então faça isto": [grupo, sinal, texto, o que muda no começo padrão do tipo]. */
  const LISTA_QUANDO = [
    ['Mais usados', 'status', 'o status mudar para um valor', () => quandoNovo('muda')], ['Mais usados', 'nova', 'uma tarefa for criada', () => quandoNovo('criada')],
    ['Mais usados', 'data', 'faltarem dias para uma data', () => quandoNovo('prazo')], ['Mais usados', 'relogio', 'chegar um dia e horário', () => quandoNovo('agenda')],
    ['Mudanças', 'coluna', 'uma coluna mudar', () => ({ tipo: 'muda', campo: '' })],
    ['Mudanças', 'status', 'o status mudar de um valor para outro', () => ({ ...quandoNovo('muda'), de: opcoesDe('status').find(([v]) => v !== concluido())?.[0] })],
    ['Mudanças', 'sub', 'o status de um subitem mudar', () => ({ ...quandoNovo('muda'), nivel: 'subitem' })], ['Mudanças', 'mover', 'a tarefa mudar de grupo', () => ({ tipo: 'muda', campo: 'grupo' })],
    ['Mudanças', 'pessoa', 'alguém receber a tarefa', () => quandoNovo('atribuida')], ['Mudanças', 'certo', 'todos os subitens forem concluídos', () => quandoNovo('subitens')],
    ['Datas e horários', 'data', 'chegar o dia de uma data', () => ({ ...quandoNovo('prazo'), dias: 0 })], ['Datas e horários', 'data', 'uma data passar', () => ({ ...quandoNovo('prazo'), dias: 1 })],
    ['Datas e horários', 'relogio', 'for um dia útil', () => ({ ...quandoNovo('agenda'), cada: 'util' })], ['Datas e horários', 'relogio', 'for um dia da semana', () => quandoNovo('agenda')],
    ['Datas e horários', 'relogio', 'for um dia do mês', () => ({ ...quandoNovo('agenda'), cada: 'mes', dia: 1 })],
  ];
  const LISTA_ENTAO = [
    ['Mais usados', 'mover', 'mover para um grupo', () => acao('mover')], ['Mais usados', 'status', 'mudar o status', () => acao('campo')], ['Mais usados', 'sino', 'avisar alguém', () => acao('avisar')],
    ['Mais usados', 'data', 'definir uma data', () => acao('data')], ['Mais usados', 'sub', 'criar um subitem', () => acao('subitem')],
    ['Na tarefa', 'coluna', 'mudar uma coluna', () => ({ tipo: 'campo', campo: '', valor: '' })], ['Na tarefa', 'data', 'colocar a data de hoje', () => ({ ...acao('data'), dias: 0, uteis: false })],
    ['Na tarefa', 'pessoa', 'atribuir a alguém', () => acao('pessoa')], ['Na tarefa', 'pessoa', 'tirar os responsáveis', () => ({ tipo: 'pessoa', modo: 'tirar' })],
    ['No quadro', 'nova', 'criar uma tarefa', () => acao('criar')],
    ['Em outro quadro', 'nova', 'criar uma tarefa em outro quadro', () => acao('criar_fora')], ['Em outro quadro', 'mover', 'mover a tarefa para outro quadro', () => acao('mover_fora')],
    ['Em outro quadro', 'coluna', 'mudar as tarefas ligadas em outro quadro', () => acao('ligadas')],
  ];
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
  let E = null, dlg = null, tela = null, vista = 'lista', R = null, inicial = '', H = null, ocupado = false;
  const filtro = { texto: '', estado: '' };

  // ------------------------------------------------------------ o que há no quadro
  const campo = (id) => E.campos.find((c) => c.id === id);
  const opcoesDe = (id) => (campo(id)?.opcoes || []).map(([v, nome]) => [v, nome]);
  const grupos = () => opcoesDe('grupo');
  const pessoas = () => E.pessoas.map(([id, nome]) => [id, nome]);
  const definiveis = () => E.campos.filter((c) => c.define && c.tipo !== 'data').map((c) => [c.id, c.nome]);
  const datas = (so) => E.campos.filter((c) => c.tipo === 'data' && (!so || c.define)).map((c) => [c.id, c.nome]);
  const concluido = () => (campo('status').opcoes.find(([v]) => v === 'feito') || campo('status').opcoes[0])[0];
  /** Os outros quadros em que esta pessoa pode agir, com os grupos e as colunas deles. */
  const vizinho = (id) => E.quadros.find((q) => q.id === id);
  const padraoFora = () => (E.quadros.find((q) => q.ligado) || E.quadros[0])?.id || '';
  const campoFora = (q, id) => vizinho(q)?.campos.find((c) => c.id === id);
  const prontoFora = (q) => (campoFora(q, 'status')?.opcoes.find(([v]) => v === 'feito') || campoFora(q, 'status')?.opcoes[0] || [''])[0];
  const outraData = () => datas(true).find(([id]) => id !== 'prazo')?.[0];
  const eu = painel.dataset.pessoa;

  // ------------------------------------------------------------ modelos prontos
  const RECEITAS = [
    { nome: 'Arrumar o que terminou', texto: 'Quando o status for concluído, mover para outro grupo', regra: () => ({ quando: { tipo: 'muda', campo: 'status', valor: concluido() }, entao: [{ tipo: 'mover', grupo: grupos().at(-1)[0] }] }) },
    { nome: 'Anotar quando terminou', texto: 'Quando o status for concluído, colocar a data de hoje numa coluna', cabe: () => !!outraData(), regra: () => ({ quando: { tipo: 'muda', campo: 'status', valor: concluido() }, entao: [{ tipo: 'data', campo: outraData(), dias: 0, uteis: false }] }) },
    { nome: 'Avisar na véspera', texto: 'Quando faltar 1 dia para o término e não estiver concluído, avisar os responsáveis', regra: () => ({ quando: { tipo: 'prazo', campo: 'fim', dias: -1, hora: 8 }, se: [{ campo: 'status', op: 'diferente', valor: concluido() }], entao: [{ tipo: 'avisar', quem: ['responsaveis'], texto: '«{tarefa}» termina amanhã e está {status}.' }] }) },
    { nome: 'Dar um responsável', texto: 'Quando uma tarefa for criada, atribuir a alguém', regra: () => ({ quando: { tipo: 'criada', nivel: 'principal' }, se: [{ campo: 'pessoa', op: 'vazio' }], entao: [{ tipo: 'pessoa', modo: 'trocar', pessoa: '' }] }) },
    { nome: 'Lembrar do prazo', texto: 'Quando faltarem 3 dias, avisar os responsáveis', regra: () => ({ quando: { tipo: 'prazo', campo: 'prazo', dias: -3, hora: 8 }, entao: [{ tipo: 'avisar', quem: ['responsaveis'], texto: '«{tarefa}» vence em {prazo}.' }] }) },
    { nome: 'Cobrar o atraso', texto: 'Quando o prazo passar, avisar responsáveis e planejamento', regra: () => ({ quando: { tipo: 'prazo', campo: 'prazo', dias: 1, hora: 8 }, entao: [{ tipo: 'avisar', quem: ['responsaveis', 'planejamento'], texto: '«{tarefa}» venceu em {prazo} e está {status}.' }] }) },
    { nome: 'Dar um prazo', texto: 'Quando alguém receber a tarefa, prazo em 5 dias úteis', regra: () => ({ quando: { tipo: 'atribuida' }, se: [{ campo: 'prazo', op: 'vazio' }], entao: [{ tipo: 'data', campo: 'prazo', dias: 5, uteis: true }] }) },
    { nome: 'Fechar com os subitens', texto: 'Quando todos os subitens terminarem, concluir a tarefa', regra: () => ({ quando: { tipo: 'subitens' }, entao: [{ tipo: 'campo', campo: 'status', valor: concluido() }] }) },
    { nome: 'Pedir a conferência', texto: 'Quando o status mudar, criar um subitem de revisão', regra: () => ({ quando: { tipo: 'muda', campo: 'status', valor: opcoesDe('status').some(([v]) => v === 'verificacao') ? 'verificacao' : concluido(), nivel: 'principal' }, entao: [{ tipo: 'subitem', nome: 'Conferir {tarefa}', pessoa: '' }] }) },
    { nome: 'Passar para o outro quadro', texto: 'Quando o status mudar, criar a tarefa em outro quadro, já com os dados', cabe: () => !!E.quadros.length, regra: () => ({ quando: { tipo: 'muda', campo: 'status', valor: opcoesDe('status').some(([v]) => v === 'andamento') ? 'andamento' : concluido(), nivel: 'principal' }, entao: [{ ...acao('criar_fora'), nome: '{tarefa}' }] }) },
    { nome: 'Dar baixa no outro quadro', texto: 'Quando concluir aqui, concluir as tarefas ligadas em outro quadro', cabe: () => E.quadros.some((q) => q.ligado), regra: () => ({ quando: { tipo: 'muda', campo: 'status', valor: concluido() }, entao: [acao('ligadas')] }) },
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
  function valorDe(c, id, atual, f = campo(id)) {
    if (f.tipo === 'escolha') return lista(c, f.opcoes.map(([v, nome]) => [v, nome]), atual, `Valor de ${esc(f.nome)}`, 'Escolha…');
    return entrada(c, f.tipo === 'data' ? 'date' : 'text', atual, `Valor de ${esc(f.nome)}`, `maxlength="200" placeholder="Valor"${f.tipo === 'numero' ? ' inputmode="decimal"' : ''}`);
  }
  function editarQuando(q) {
    const p = [];
    if (q.tipo === 'muda') {
      const c = campo(q.campo);
      p.push(lista('quando.campo', E.campos.map((x) => [x.id, x.nome]), q.campo, 'Coluna', 'Escolha…'));
      if (c?.tipo === 'escolha') p.push('<span>de</span>', lista('quando.de', [[QUALQUER, 'qualquer valor'], ...opcoesDe(q.campo)], q.de ?? QUALQUER, 'Valor anterior'), '<span>para</span>', lista('quando.valor', [[QUALQUER, 'qualquer valor'], ...opcoesDe(q.campo)], q.valor ?? QUALQUER, 'Novo valor'));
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
  /** A parte grande da frase: um botão que abre a lista de escolhas. Sem escolha ainda, é o convite. */
  const titulo = (onde, antes, escolha) => `<button type="button" class="ar-grande" data-op="escolher" data-valor="${onde}" data-k="escolher:${onde}" aria-haspopup="dialog">${escolha ? `${antes} <u>${escolha}</u>` : `<u>${antes}</u>`}</button>`;
  const PISTA = '<small class="ar-pista">Pode usar {tarefa}, {status}, {grupo}, {prazo}, {responsavel}, {quadro} e {data}.</small>';
  const PISTA_HORARIO = '<small class="ar-pista">Pode usar {quadro} e {data}.</small>';
  function editarAcao(a, i, comTarefa) {
    const b = `entao.${i}`, p = [];
    let resto = '';
    const fora = FORA.includes(a.tipo), la = fora && vizinho(a.quadro);
    const onde = () => [lista(`${b}.quadro`, E.quadros.map((q) => [q.id, q.nome]), a.quadro, 'Outro quadro', 'Escolha…'),
      ...(la && a.tipo !== 'ligadas' ? ['<span>no grupo</span>', lista(`${b}.grupo`, la.grupos, a.grupo, 'Grupo', 'Escolha…')] : [])];
    if (fora && !E.quadros.length) resto = '<small class="ar-alerta">Não há outro quadro nesta área que você possa editar.</small>';
    else if (a.tipo === 'ligadas') {
      const f = campoFora(a.quadro, a.campo);
      p.push('<span>em</span>', ...onde(), ...(la ? [lista(`${b}.campo`, la.campos.map((c) => [c.id, c.nome]), a.campo, 'Coluna', 'Escolha…')] : []),
        ...(f ? ['<span>para</span>', f.tipo === 'escolha' && a.campo !== 'status' && !f.opcoes.some(([v]) => v === '')
          ? lista(`${b}.valor`, [['', '(em branco)'], ...f.opcoes.map(([v, nome]) => [v, nome])], a.valor || '', 'Novo valor') : valorDe(`${b}.valor`, a.campo, a.valor, f)] : []));
      resto = la && !la.ligado ? '<small class="ar-alerta">Estes quadros ainda não estão ligados. Crie num deles uma coluna Conectar tarefas que aponte para o outro.</small>'
        : '<small class="ar-pista">Vale para as tarefas conectadas pela coluna Conectar tarefas, neste quadro ou no outro.</small>';
    } else if (a.tipo === 'mover_fora') {
      p.push('<span>para</span>', ...onde());
      resto = '<small class="ar-pista">Subitens, conversa, arquivos e horas vão junto. As colunas que faltarem são criadas lá.</small>';
    } else if (a.tipo === 'campo') p.push(lista(`${b}.campo`, definiveis(), a.campo, 'Coluna', 'Escolha…'), ...(campo(a.campo) ? ['<span>para</span>', campo(a.campo).tipo === 'escolha' && a.campo !== 'status' && !opcoesDe(a.campo).some(([v]) => v === '')
      ? lista(`${b}.valor`, [['', '(em branco)'], ...opcoesDe(a.campo)], a.valor || '', 'Novo valor') : valorDe(`${b}.valor`, a.campo, a.valor)] : []));
    else if (a.tipo === 'mover') p.push(lista(`${b}.grupo`, grupos(), a.grupo, 'Grupo', 'Escolha…'));
    else if (a.tipo === 'pessoa') p.push(lista(`${b}.modo`, [['trocar', 'atribuir só a'], ['somar', 'incluir também'], ['tirar', 'tirar todos']], a.modo, 'Como'), a.modo === 'tirar' ? '' : lista(`${b}.pessoa`, pessoas(), a.pessoa, 'Pessoa', 'Escolha…'));
    else if (a.tipo === 'data') p.push(lista(`${b}.campo`, datas(true), a.campo, 'Data', 'Escolha…'), '<span>para</span>', lista(`${b}.lado`, [['hoje', 'hoje'], ['daqui', 'daqui a']], a.dias ? 'daqui' : 'hoje', 'Qual dia'),
      ...(a.dias ? [numero(`${b}.quantos`, a.dias, 'Dias', 1, 366), lista(`${b}.uteis`, [['nao', 'dias corridos'], ['sim', 'dias úteis']], a.uteis ? 'sim' : 'nao', 'Tipo de dia')] : []));
    else if (a.tipo === 'avisar') {
      const nomes = { responsaveis: 'Responsáveis pela tarefa', planejamento: 'Quem planeja' }, quem = a.quem || [];
      const nome = (q) => nomes[q] || E.pessoas.find(([id]) => id === q)?.[1] || 'Pessoa que saiu', fora = quem.filter((q) => E.pessoas.some(([id, , ve]) => id === q && !ve));
      const faltam = [...(comTarefa ? ['responsaveis'] : []), 'planejamento', ...E.pessoas.map(([id]) => id)].filter((q) => !quem.includes(q));
      p.push(...quem.map((q) => `<span class="ar-quem">${esc(nome(q))}<button type="button" data-op="sem-pessoa" data-valor="${i}:${esc(q)}" data-k="${b}.quem.${esc(q)}" aria-label="Não avisar ${esc(nome(q))}">×</button></span>`),
        faltam.length ? lista(`${b}.mais`, [['', '+ Pessoa'], ...faltam.map((q) => [q, nome(q)])], '', 'Adicionar quem recebe o aviso') : '');
      resto = `${entrada(`${b}.texto`, 'text', a.texto, 'Texto do aviso', `maxlength="200" placeholder="${comTarefa ? 'Texto do aviso (opcional)' : 'Texto do aviso'}" class="ar-largo"`)}${comTarefa ? PISTA : PISTA_HORARIO}
        ${fora.length ? `<small class="ar-alerta">${esc(fora.map(nome).join(', '))} não ${fora.length === 1 ? 'vê' : 'veem'} este quadro e não ${fora.length === 1 ? 'recebe' : 'recebem'} o aviso.</small>` : ''}`;
    } else {
      p.push(...(fora ? ['<span>em</span>', ...onde()] : a.tipo === 'criar' ? ['<span>em</span>', lista(`${b}.grupo`, grupos(), a.grupo, 'Grupo', 'Escolha…')] : []), '<span>para</span>', lista(`${b}.pessoa`, [['', 'ninguém'], ...pessoas()], a.pessoa || '', 'Responsável'));
      resto = `${entrada(`${b}.nome`, 'text', a.nome, 'Nome da tarefa', 'maxlength="120" placeholder="Nome da nova tarefa" class="ar-largo" required')}${comTarefa ? PISTA : PISTA_HORARIO}`;
      if (fora && comTarefa) resto += `${lista(`${b}.levar`, [['sim', 'levar datas, responsáveis e colunas de mesmo nome'], ['nao', 'começar em branco']], a.levar ? 'sim' : 'nao', 'O que vai junto')}
        <small class="ar-pista">${la?.ligado ? 'Se a ligação for por uma coluna Conectar tarefas deste quadro, a nova já entra nela.' : 'Com uma coluna Conectar tarefas neste quadro, a nova já nasceria ligada a esta.'}</small>`;
    }
    return `<li class="ar-passo">${titulo(b, i ? 'e também' : 'Então', ENTAO[a.tipo])}
      <button type="button" class="ar-tirar" data-op="tirar" data-valor="${b}" data-k="tirar:${b}" aria-label="Remover: ${ENTAO[a.tipo]}">×</button>
      <div class="ar-partes">${p.join('')}${resto}</div></li>`;
  }

  // ------------------------------------------------------------ vistas
  const semQuando = (f) => f.quando.replace(/^Quando /, '');
  const emFrase = (f) => `${f.quando.startsWith('Quando ') ? 'Quando ' : ''}<b>${esc(semQuando(f))}</b>${f.se ? `, se <b>${esc(f.se)}</b>` : ''}, <b>${esc(f.entao)}</b>`;
  /** O nome que alguém escolheu. Sem ele, o servidor repete o que a automação faz, e aqui não vale a pena repetir de novo. */
  const nomeProprio = (a) => (a.frase && a.nome.toLowerCase() === a.frase.entao.slice(0, 80).toLowerCase() ? '' : a.nome);
  function cartao(a) {
    const uso = a.usos ? `Rodou ${plural(a.usos, 'vez', 'vezes')} em 30 dias, a última ${tempo(a.ultima)}` : 'Não rodou nos últimos 30 dias';
    return `<li class="ar-cartao${a.ativa ? '' : ' is-desligada'}" data-busca="${esc(normal(`${a.nome} ${a.frase ? Object.values(a.frase).join(' ') : ''}`))}" data-estado="${a.problema ? 'problema' : a.ativa ? 'ligada' : 'desligada'}">
      <div>${a.frase ? `<p class="ar-frase">${emFrase(a.frase)}</p>` : `<p class="ar-frase"><b>${esc(a.nome)}</b></p>`}
        ${a.problema ? `<p class="ar-alerta" role="status">Não está rodando. ${esc(a.problema)} Edite para ajustar.</p>` : ''}
        <ul class="ar-dados">${[a.frase && nomeProprio(a) && `<b>${esc(a.nome)}</b>`, `Atualizada ${tempo(a.atualizada)}`, a.autor && `Criada por ${esc(a.autor)}`, uso, a.falhas && `<span class="ar-falhas">${plural(a.falhas, 'vez não pôde', 'vezes não pôde')} agir</span>`].filter(Boolean).map((x) => `<li>${x}</li>`).join('')}</ul></div>
      <button type="button" class="orb-botao orb-botao--secundario ar-executar" data-op="executar" data-valor="${a.id}" data-k="executar:${a.id}" aria-label="Executar agora: ${esc(a.nome)}" title="${a.problema ? 'Ajuste a automação antes de executar' : 'Aplicar já às tarefas que estão no quadro'}"${a.problema ? ' disabled' : ''}>${icone(SINAIS.tocar)}<span>Executar agora</span></button>
      <button type="button" class="orb-chave" role="switch" aria-checked="${a.ativa}" aria-label="Ligada: ${esc(a.nome)}" title="${a.ativa ? 'Ligada' : 'Desligada'}" data-op="ligar" data-valor="${a.id}" data-k="ligar:${a.id}"><i></i></button>
      <button type="button" class="ar-mais" data-op="menu" data-valor="${a.id}" data-k="menu:${a.id}" aria-haspopup="menu" aria-label="Opções de ${esc(a.nome)}">${icone(window.orbitaTela.DESENHOS.pontos)}</button></li>`;
  }
  const modelos = () => `<button type="button" class="ar-zero" data-op="zero" data-k="zero"><span><u>Quando isto acontecer</u></span>${icone(SINAIS.desce)}<span><u>Então faça isto</u></span><b class="orb-botao">Criar do zero</b></button>
    <h3 class="ar-sub">Ou comece por um modelo</h3>
    <ul class="ar-receitas">${RECEITAS.map((r, i) => (r.cabe && !r.cabe() ? '' : `<li><button type="button" data-op="receita" data-valor="${i}" data-k="receita:${i}"><b>${r.nome}</b><small>${r.texto}</small></button></li>`)).join('')}</ul>`;
  const abas = () => `<div class="ar-abas" role="group" aria-label="Gerir">${[['gerir', 'lista', 'Automações'], ['historico', 'execucoes', 'Histórico de execuções']].map(([op, v, nome]) => `<button type="button" data-op="${op}" data-k="aba:${v}" aria-pressed="${vista === v}">${nome}</button>`).join('')}</div>`;
  const VISTAS = {
    lista: () => [`<div class="ar-topo"><h3>Automações deste quadro</h3><button type="button" class="orb-botao" data-op="criar" data-k="nova"${E.automacoes.length >= E.limite ? ` disabled title="O quadro aceita até ${E.limite}"` : ''}>Criar automação</button></div>${abas()}
      ${E.automacoes.length > 1 ? `<div class="ar-filtros"><input type="search" data-filtro="texto" data-k="busca" value="${esc(filtro.texto)}" placeholder="Pesquisar" aria-label="Pesquisar automações" autocomplete="off">
        <select data-filtro="estado" data-k="estado" aria-label="Mostrar">${[['', 'Todas'], ['ligada', 'Ligadas'], ['desligada', 'Desligadas'], ['problema', 'Com problema']].map(([v, n]) => `<option value="${v}"${v === filtro.estado ? ' selected' : ''}>${n}</option>`).join('')}</select></div>` : ''}
      ${E.automacoes.length ? `<ul class="ar-lista">${E.automacoes.map(cartao).join('')}</ul><p class="ar-abertura" data-nada hidden>Nenhuma automação encontrada.</p>` : '<p class="ar-abertura">Este quadro ainda não tem automações.</p>'}`],
    modelos: () => [`<p class="ar-abertura">O quadro faz sozinho o que se repete.</p>${modelos()}`],
    editor() {
      const q = R.quando, comTarefa = q?.tipo !== 'agenda';
      return [`<form id="ar-form" class="ar-editor">
        <section class="ar-passo">${titulo('quando', q ? 'Quando' : 'Quando isto acontecer', q && QUANDO[q.tipo])}${q ? `<div class="ar-partes">${editarQuando(q)}</div>` : ''}</section>
        ${q && comTarefa ? `<section class="ar-se">${R.se.length ? `<h3>Só se <small>todas precisam valer</small></h3><ul>${R.se.map(editarCondicao).join('')}</ul>` : ''}
          ${R.se.length < MAXIMO ? '<button type="button" class="orb-link" data-op="mais-se" data-k="mais-se">+ Condição</button>' : ''}</section>` : ''}
        <span class="ar-seta">${icone(SINAIS.desce)}</span>
        <ul class="ar-passos">${R.entao.map((a, i) => editarAcao(a, i, comTarefa)).join('')}${R.entao.length ? '' : `<li class="ar-passo">${titulo('entao', 'Então faça isto').replace('<button ', q ? '<button ' : '<button disabled ')}</li>`}</ul>
        ${R.entao.length && R.entao.length < MAXIMO ? '<button type="button" class="orb-link" data-op="escolher" data-valor="entao" data-k="escolher:entao">+ Fazer mais uma coisa</button>' : ''}
        <label class="ar-nome">Nome<input type="text" ${chave('nome')} maxlength="80" value="${esc(R.nome)}" placeholder="Opcional: sem nome, usamos o que ela faz"></label></form>`,
      `<button type="button" class="orb-botao orb-botao--secundario" data-op="voltar" data-k="voltar">Cancelar</button><button type="button" class="orb-botao orb-botao--secundario" data-op="salvar-executar" data-k="salvar-executar" title="Aplicar também às tarefas que já estão no quadro"${q && R.entao.length ? '' : ' disabled'}>${R.id ? 'Salvar e executar' : 'Criar e executar agora'}</button><button type="submit" form="ar-form" class="orb-botao" data-k="salvar"${q && R.entao.length ? '' : ' disabled'}>${R.id ? 'Salvar' : 'Criar automação'}</button>`];
    },
    execucoes: () => [`<div class="ar-topo"><h3>Automações deste quadro</h3></div>${abas()}
      ${H.id ? `<p class="ar-so">Só de <b>${esc(H.nome)}</b> <button type="button" class="orb-link" data-op="historico" data-k="todas">Ver de todas</button></p>` : ''}
      ${H.linhas.length ? `<ul class="ar-historico">${H.linhas.map((l) => `<li${l.erro ? ' class="is-falha"' : ''}><time datetime="${l.em}" title="${esc(dataHora(l.em))}">${esc(tempo(l.em))}</time>
        <span>${l.tarefa_nome ? `<b>${esc(l.tarefa_nome)}</b>` : ''}${esc(l.erro ? `Não rodou: ${l.erro}` : l.resumo)}${H.id || l.resumo?.toLowerCase().startsWith(l.nome.toLowerCase()) ? '' : `<small>${esc(l.nome)}</small>`}</span></li>`).join('')}</ul>` : '<p class="ar-abertura">Nada rodou nos últimos 90 dias.</p>'}`],
  };
  function desenhar(foco) {
    const [corpo, rodape] = VISTAS[vista](), criando = vista === 'modelos' || (vista === 'editor' && !R.id), n = E.automacoes.length;
    tela.pintar(`<header><h2 id="ar-titulo">${icone(RAIO)}Automações <small>${esc(document.getElementById('qd-page-title')?.textContent || '')}</small></h2>
      <div class="ar-modos" role="group" aria-label="Automações"><button type="button" data-op="criar" data-k="modo:criar" aria-pressed="${criando}">Criar</button><button type="button" data-op="gerir" data-k="modo:gerir" aria-pressed="${!criando}">Gerir${n ? ` / ${n}` : ''}</button></div>
      <button type="button" aria-label="Fechar" data-op="fechar" data-k="fechar">×</button></header>
      <div class="ar-corpo">${corpo}</div><p class="gq-erro" role="alert"></p>${rodape ? `<footer>${rodape}</footer>` : ''}`, foco === undefined ? {} : { foco });
    if (vista === 'lista') filtrar();
  }
  function filtrar() {
    const q = normal(filtro.texto.trim()), poucas = E.automacoes.length < 2, cartoes = [...dlg.querySelectorAll('.ar-cartao')];
    for (const c of cartoes) c.hidden = !poucas && !(c.dataset.busca.includes(q) && (!filtro.estado || c.dataset.estado === filtro.estado));
    const nada = dlg.querySelector('[data-nada]');
    if (nada) nada.hidden = cartoes.some((c) => !c.hidden);
  }
  const mostrar = (nova, foco) => { vista = nova; desenhar(foco); dlg.querySelector('.ar-corpo').scrollTop = 0; };

  // ------------------------------------------------------------ a lista com busca que completa a frase
  function escolherParte(b, onde) {
    const [parte, i] = onde.split('.'), quando = parte === 'quando';
    const itens = quando ? LISTA_QUANDO : LISTA_ENTAO.filter(([, , , faz]) => R.quando.tipo !== 'agenda' || DE_HORARIO.includes(faz().tipo));
    let grupo = '';
    const pop = popover(b, {
      classe: 'ar-escolha', rotulo: quando ? 'Quando isto acontecer' : 'Então faça isto',
      html: `<input type="search" autocomplete="off" autofocus placeholder="Pesquisar" aria-label="Pesquisar">
        <div>${itens.map(([g, sinal, texto], n) => `${g === grupo ? '' : `<h4>${(grupo = g)}</h4>`}<button type="button" data-n="${n}">${icone(SINAIS[sinal])}<span>${texto}</span></button>`).join('')}<p hidden>Nada encontrado.</p></div>`,
    });
    if (!pop) return;
    const busca = pop.el.querySelector('input'), caixa = pop.el.querySelector('div'), botoes = [...caixa.querySelectorAll('button')];
    const visiveis = () => botoes.filter((x) => !x.hidden);
    busca.addEventListener('input', () => {
      const q = normal(busca.value.trim());
      for (const x of botoes) x.hidden = !normal(x.textContent).includes(q);
      for (const h of caixa.querySelectorAll('h4')) { let x = h.nextElementSibling, tem = false; for (; x?.matches('button'); x = x.nextElementSibling) tem ||= !x.hidden; h.hidden = !tem; }
      caixa.lastElementChild.hidden = visiveis().length > 0;
    });
    pop.el.addEventListener('keydown', (e) => {
      const passo = { ArrowDown: 1, ArrowUp: -1 }[e.key], pontos = [busca, ...visiveis()];
      if (passo) { e.preventDefault(); pontos[Math.max(0, Math.min(pontos.indexOf(document.activeElement) + passo, pontos.length - 1))].focus(); }
      else if (e.key === 'Enter' && e.target === busca) { e.preventDefault(); if (busca.value.trim()) visiveis()[0]?.click(); }
    });
    caixa.addEventListener('click', (e) => {
      const x = e.target.closest('[data-n]');
      if (!x) return;
      pop.fechar();
      const novo = itens[x.dataset.n][3]();
      if (quando) usarQuando(novo);
      else if (i === undefined) R.entao.push(novo);
      else R.entao[Number(i)] = novo;
      const base = quando ? 'quando' : `entao.${i ?? R.entao.length - 1}`;
      desenhar(null);
      // continua no primeiro controle do que foi escolhido; sem nenhum, na próxima parte da frase
      (dlg.querySelector(`[data-c^="${base}."]`) || dlg.querySelector('[data-k="escolher:entao"]') || dlg.querySelector('[data-k=salvar]')).focus({ preventScroll: true });
      dlg.querySelector(`[data-k="escolher:${base}"]`)?.scrollIntoView({ block: 'nearest' });
    });
  }
  function usarQuando(novo) {
    R.quando = novo;
    if (novo.tipo === 'agenda') { R.se = []; R.entao = R.entao.filter((a) => ['criar', 'criar_fora'].includes(a.tipo)); }
  }

  // ------------------------------------------------------------ editar
  const NOVA_ACAO = {
    campo: () => ({ campo: 'status', valor: concluido() }), mover: () => ({ grupo: '' }), pessoa: () => ({ modo: 'trocar', pessoa: '' }), data: () => ({ campo: 'prazo', dias: 3, uteis: true }),
    subitem: () => ({ nome: '', pessoa: '' }), criar: () => ({ nome: '', grupo: grupos()[0][0], pessoa: '' }), criar_fora: () => ({ nome: '', quadro: padraoFora(), grupo: vizinho(padraoFora())?.grupos[0][0] || '', pessoa: '', levar: true }),
    mover_fora: () => ({ quadro: padraoFora(), grupo: vizinho(padraoFora())?.grupos[0][0] || '' }), ligadas: () => ({ quadro: padraoFora(), campo: 'status', valor: prontoFora(padraoFora()) }),
    avisar: () => ({ quem: [R.quando.tipo === 'agenda' ? eu : 'responsaveis'], texto: '' }),
  };
  const NOVO_QUANDO = {
    muda: () => ({ campo: 'status', valor: concluido() }), criada: () => ({ nivel: 'principal' }), atribuida: () => ({}), subitens: () => ({}),
    prazo: () => ({ campo: 'prazo', dias: -1, hora: 8 }), agenda: () => ({ cada: 'semana', dia: 0, hora: 8 }),
  };
  const acao = (tipo) => ({ tipo, ...NOVA_ACAO[tipo]() });
  const quandoNovo = (tipo) => ({ tipo, ...NOVO_QUANDO[tipo]() });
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
      if (nome === 'quantos') { alvo.dias = Math.sign(alvo.dias) * (Math.abs(Number(valor)) || 1); return false; } // vazio não passa pelo "required"
      if (nome === 'lado') { alvo.dias = { antes: -1, no: 0, depois: 1 }[valor] * (Math.abs(alvo.dias) || 1); return true; }
      if (nome === 'cada') { alvo.cada = valor; alvo.dia = valor === 'mes' ? 1 : 0; return true; }
      if (nome === 'campo' && alvo.tipo === 'muda') { delete alvo.valor; delete alvo.de; }
      if ((nome === 'valor' || nome === 'de') && valor === QUALQUER) { delete alvo[nome]; return false; }
      if ((nome === 'nivel' || nome === 'pessoa') && !valor) { delete alvo[nome]; return false; }
    }
    if (partes[0] === 'se') {
      if (nome === 'campo') { alvo.campo = valor; novoOperador(valor, alvo); return true; }
      if (nome === 'op') { alvo.op = valor; return true; }
    }
    if (partes[0] === 'entao') {
      if (nome === 'quadro') {
        alvo.quadro = valor;
        if (alvo.tipo === 'ligadas') Object.assign(alvo, { campo: 'status', valor: prontoFora(valor) });
        else alvo.grupo = vizinho(valor)?.grupos[0][0] || '';
        return true;
      }
      if (nome === 'levar') { alvo.levar = valor === 'sim'; return false; }
      if (nome === 'campo' && alvo.tipo === 'ligadas') { const f = campoFora(alvo.quadro, valor); alvo.campo = valor; alvo.valor = f.tipo === 'escolha' ? f.opcoes[0]?.[0] ?? '' : ''; return true; }
      if (nome === 'lado') { alvo.dias = valor === 'hoje' ? 0 : 3; return true; }
      if (nome === 'quantos') { alvo.dias = Number(valor) || 1; return false; }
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
    inicial = JSON.stringify(R);
    mostrar('editor', 'escolher:quando');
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
    if (!novo || !dlg?.isConnected) return null;
    E = novo;
    avisar(texto);
    mostrar('lista', foco);
    return novo;
  }
  const salvar = () => mudar({ acao: 'salvar', ...(R.id ? { id: R.id } : {}), nome: R.nome.trim(), regra: { quando: R.quando, se: R.se, entao: R.entao } },
    R.id ? 'Automação salva.' : 'Automação criada e ligada.', R.id ? `menu:${R.id}` : 'nova');
  const naoPode = (n) => `${plural(n, 'tarefa', 'tarefas')} não ${n === 1 ? 'pôde' : 'puderam'} mudar`;
  /** Roda a automação já. Antes, o servidor diz em quantas tarefas ela vai agir, e a pessoa confirma. */
  async function executar(id) {
    const a = achar(id), previa = (await fazer({ acao: 'conferir', id }))?.execucao;
    if (!previa || !dlg?.isConnected) return;
    const { total, falhas, tarefas, erro } = previa, horario = a.regra.quando.tipo === 'agenda';
    if (!total) {
      avisar(falhas ? `Nada foi executado. ${erro}` : 'Nenhuma tarefa precisa desta automação agora.', falhas ? { erro: true } : {});
      return;
    }
    const nomes = tarefas.map((n) => `“${n}”`).join(', '), resto = total - tarefas.length;
    const texto = horario ? `Ela vai ${a.frase.entao}. O horário marcado continua valendo.`
      : `Ela vai ${a.frase.entao}. Vale para ${nomes}${resto ? ` e mais ${resto}` : ''}.${falhas ? ` ${naoPode(falhas)}: ${erro}` : ''}`;
    if (!(await confirmar({ titulo: horario ? 'Executar agora?' : `Executar agora em ${plural(total, 'tarefa', 'tarefas')}?`, texto, acao: 'Executar agora' })) || !dlg?.isConnected) return;
    const novo = await fazer({ acao: 'executar', id });
    if (!novo) return;
    document.dispatchEvent(new CustomEvent('orbita:quadro-mudou', { detail: [painel.dataset.quadro] })); // o quadro atrás da janela mostra já
    const feito = novo.execucao;
    avisar(`${horario ? 'Automação executada.' : `Automação executada em ${plural(feito.total, 'tarefa', 'tarefas')}.`}${feito.falhas ? ` ${naoPode(feito.falhas)}.` : ''}`);
    if (!dlg?.isConnected) return;
    E = novo;
    mostrar('lista', `executar:${id}`);
  }
  const achar = (id) => E.automacoes.find((a) => a.id === id);
  const OPS = {
    fechar: () => dlg.close(),
    voltar: () => (R.id ? mostrar('lista', `menu:${R.id}`) : mostrar('modelos', 'zero')),
    gerir: () => mostrar('lista', 'modo:gerir'),
    criar: () => mostrar('modelos', 'zero'),
    zero: () => abrirEditor({ quando: null, entao: [] }),
    escolher: (onde, b) => escolherParte(b, onde),
    receita: (i) => { const r = RECEITAS[Number(i)]; abrirEditor(r.regra(), { nome: r.nome }); },
    duplicar: (id) => { const a = achar(id); abrirEditor(a.regra, { nome: nomeProprio(a) && `${a.nome.slice(0, 72)} (cópia)` }); },
    menu: (id, b) => tela.menu(b, `Opções de ${achar(id).nome}`, [
      { op: 'editar', nome: 'Editar', valor: id }, E.automacoes.length < E.limite && { op: 'duplicar', nome: 'Duplicar', valor: id }, { op: 'historico', nome: 'Histórico', valor: id }, '-', { op: 'excluir', nome: 'Excluir', valor: id, perigo: true },
    ], (op, valor) => void OPS[op](valor)),
    editar: (id) => { const a = achar(id); abrirEditor(a.regra, { id, nome: nomeProprio(a) }); },
    ligar: (id) => { const a = achar(id); void mudar({ acao: 'ligar', id, ativa: !a.ativa }, a.ativa ? 'Automação desligada.' : 'Automação ligada.', `ligar:${id}`); },
    executar: (id) => void executar(id),
    async 'salvar-executar'() {
      if (!dlg.querySelector('#ar-form').reportValidity()) return;
      const novo = await salvar();
      if (novo) await executar(novo.salva);
    },
    async excluir(id) {
      const a = achar(id);
      if (await confirmar({ titulo: `Excluir “${a.nome}”?`, texto: 'O histórico dela também sai. O que ela já fez nas tarefas continua.', acao: 'Excluir', perigo: true })) await mudar({ acao: 'excluir', id }, 'Automação excluída.', 'nova');
    },
    async historico(id) {
      const r = await fazer(undefined, `${API}?historico=${id || 'todas'}`);
      if (r) { H = { id, nome: id && achar(id).nome, linhas: r.historico }; mostrar('execucoes', 'aba:execucoes'); }
    },
    'mais-se': () => { const c = { campo: 'status' }; novoOperador('status', c); R.se.push(c); desenhar(`se.${R.se.length - 1}.campo`); },
    tirar: (onde) => { const [parte, i] = onde.split('.'); R[parte].splice(Number(i), 1); desenhar(parte === 'se' ? 'mais-se' : 'escolher:entao'); },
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
    dlg.temRascunho = () => vista === 'editor' && JSON.stringify(R) !== inicial;
    dlg.addEventListener('cancel', (e) => { if (vista === 'editor' && !e.detail?.tudo) { e.preventDefault(); OPS.voltar(); } }); // o Esc volta à lista; o clique fora fecha tudo
    dlg.addEventListener('click', (e) => {
      const b = e.target.closest('[data-op]');
      if (b && !ocupado && dlg.firstElementChild.contains(b)) void OPS[b.dataset.op](b.dataset.valor, b); // os menus respondem sozinhos
    });
    dlg.addEventListener('input', (e) => { if (e.target.dataset.filtro) { filtro[e.target.dataset.filtro] = e.target.value; filtrar(); } });
    dlg.addEventListener('input', (e) => { if (e.target.dataset.c && e.target.matches('input')) levar(e.target.dataset.c, e.target.value); });
    dlg.addEventListener('change', (e) => { if (e.target.dataset.c && e.target.matches('select') && levar(e.target.dataset.c, e.target.value)) desenhar(); });
    dlg.addEventListener('submit', (e) => {
      e.preventDefault();
      if (R.quando && R.entao.length) void salvar();
    });
    vista = 'lista';
    Object.assign(filtro, { texto: '', estado: '' });
    dlg.showModal();
    const dados = await fazer(undefined);
    if (dados && dlg) { E = dados; if (E.automacoes.length) mostrar('lista', 'nova'); else mostrar('modelos', 'zero'); }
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
