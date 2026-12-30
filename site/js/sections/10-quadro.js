/* Órbita — quadro com renderização compartilhada entre a demonstração local
   e os quadros autenticados. */
(() => {
  'use strict';

  const raiz = document.getElementById('quadro');
  if (!raiz) return;
  const tituloPagina = document.getElementById('qd-page-title');
  const compartilhado = tituloPagina && window.criarArmazenamentoQuadro?.(raiz);
  if (tituloPagina) {
    raiz.setAttribute('aria-labelledby', tituloPagina.id);
    if (!compartilhado) {
      raiz.hidden = true;
      document.querySelector('.orb-sincronia').textContent = 'Não foi possível abrir o quadro. Atualize a página.';
      return;
    }
  }

  const $ = (sel, el = raiz) => el.querySelector(sel);
  const $$ = (sel, el = raiz) => Array.from(el.querySelectorAll(sel));
  /** O painel da tarefa repete as células da tabela: com ele aberto, o foco volta para dentro dele. */
  const porChave = (k) => {
    if (!k) return null;
    const alvo = `[data-k="${CSS.escape(k)}"]`, achar = () => raiz.querySelector(`.qi-drawer[open] ${alvo}`) || raiz.querySelector(alvo);
    if (achar()) return achar();
    const id = k.slice(k.lastIndexOf(':') + 1);
    return desenharLinha(id) || desenharCartao(id) ? achar() : null;
  };
  const podePlanejar = !compartilhado || compartilhado.podePlanejar;
  const arquivos = compartilhado && window.criarArquivosTarefa?.(raiz);
  if (arquivos) raiz.classList.add('quadro--com-arquivos');
  if (tituloPagina) {
    // pessoas e opções do quadro dividem a linha do título. A sincronia vai para a barra
    // superior: ela fica fora do quadro, que é bloqueado (inert) quando há conflito.
    const lado = document.createElement('div');
    lado.className = 'qd-topo__lado';
    lado.append(...[$('#qd-equipe'), document.querySelector('[data-automatizar]'), document.querySelector('[data-compartilhar]'), document.querySelector('.orb-acoes-quadro')].filter(Boolean));
    $('.qd-topo').append(lado);
    const sincronia = document.getElementById('qd-compartilhado');
    const conta = document.querySelector('.orb-topo__inner > nav');
    if (sincronia && conta) {
      sincronia.classList.add('orb-sincronia--topo');
      conta.before(sincronia);
    }
    const barra = document.querySelector('.orb-quadro__barra');
    if (barra && !barra.children.length) barra.remove();
  }
  if (!podePlanejar) {
    raiz.classList.add('is-membro');
    $('.qd-nova-grupo').remove();
    $('#qd-dica-alca').textContent = 'Arraste a linha para movê-la, ou use Alt mais seta para cima ou para baixo. Enter abre as opções da tarefa.';
  }

  // ---------------------------------------------------------------- constantes
  const demoId = new URLSearchParams(location.search).get('demo');
  const demoAtual = !compartilhado && /^q[a-z0-9]{1,39}$/.test(demoId || '') ? demoId : 'principal';
  const CHAVE = demoAtual === 'principal' ? 'orbita-quadro-v1' : `orbita-quadro-v1-${demoAtual}`;
  const CARGOS = JSON.parse(document.getElementById('qd-cargos')?.textContent || '{}');
  const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const MESES_LONGOS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  // etiquetas sólidas (célula inteira pintada, texto branco), como nos quadros de referência
  const STATUS = [
    { id: 'nao', rotulo: 'Não iniciado', cor: 'var(--qd-nao)', texto: 'var(--qd-st-txt, #fff)' },
    { id: 'andamento', rotulo: 'Em andamento', cor: 'var(--s-working)', texto: 'var(--qd-st-txt, #fff)' },
    { id: 'verificacao', rotulo: 'Em verificação', cor: '#5559df', texto: '#fff' },
    { id: 'aprovacao', rotulo: 'Em aprovação', cor: '#9346c9', texto: '#fff' },
    { id: 'correcao', rotulo: 'Em correção', cor: '#c4500f', texto: '#fff' },
    { id: 'parado', rotulo: 'Parado', cor: 'var(--s-stuck)', texto: 'var(--qd-st-txt, #fff)' },
    { id: 'feito', rotulo: 'Feito', cor: 'var(--s-done)', texto: 'var(--qd-st-txt, #fff)' },
    { id: 'cancelado', rotulo: 'Cancelado', cor: '#66707f', texto: '#fff' },
  ];
  const ST = Object.fromEntries(STATUS.map((s) => [s.id, s]));
  const etiquetaStatus = t => t.campos?.status && Object.hasOwn(ST, t.campos.status) ? t.campos.status : t.status;
  const estiloStatus = (s) => `--st:${s.cor};--st-txt:${s.texto}`;
  const encerrada = (t) => t.status === 'feito' || t.status === 'cancelado';
  // cor: faixa, pontos e barras; texto: tom escuro da mesma cor, com 4,5:1 ou mais sobre o branco
  // paleta vívida dos grupos; o nome usa um tom mais fechado da mesma cor
  const CORES = {
    azul: { cor: '#579bfc', texto: '#1f6fd6' },
    roxo: { cor: '#a25ddc', texto: '#8338c4' },
    verde: { cor: '#00c875', texto: '#037f4c' },
    laranja: { cor: '#fdab3d', texto: '#b35f00' },
    rosa: { cor: '#ff5ac4', texto: '#c2187c' },
    grafite: { cor: '#808080', texto: '#5f6377' },
  };
  const AVATARES = ['a', 'b', 'c', 'd', 'e', 'f'];

  const ICONES = {
    arquivar: '<rect x="2.5" y="3" width="15" height="4" rx="1"/><path d="M4 7v10h12V7M8 10h4"/>',
    limite: '<rect x="3" y="3" width="14" height="14" rx="2"/><path d="M7 13V9m3 4V6m3 7v-2"/>',
    cadeado: '<rect x="4.5" y="9" width="11" height="8" rx="1.5"/><path d="M7 9V6.5a3 3 0 0 1 6 0V9"/>',
    ajustes: '<path d="M3 6h4m4 0h6M3 14h8m4 0h2"/><circle cx="9" cy="6" r="2"/><circle cx="13" cy="14" r="2"/>',
    ocultar: '<path d="M2 10q8-12 16 0-8 12-16 0M3 3l14 14"/><circle cx="10" cy="10" r="3"/>',
    alca: '<g fill="currentColor" stroke="none"><circle cx="7.5" cy="5" r="1.3"/><circle cx="12.5" cy="5" r="1.3"/><circle cx="7.5" cy="10" r="1.3"/><circle cx="12.5" cy="10" r="1.3"/><circle cx="7.5" cy="15" r="1.3"/><circle cx="12.5" cy="15" r="1.3"/></g>',
    pontos: '<g fill="currentColor" stroke="none"><circle cx="4.5" cy="10" r="1.4"/><circle cx="10" cy="10" r="1.4"/><circle cx="15.5" cy="10" r="1.4"/></g>',
    seta: '<path d="m5.5 8 4.5 4.5L14.5 8"/>',
    mais: '<path d="M10 4.5v11M4.5 10h11"/>',
    arquivo: '<path d="m13.5 7-6 6a1.6 1.6 0 0 0 2.3 2.2l6.5-6.5a3 3 0 0 0-4.3-4.3l-7 7a4.4 4.4 0 1 0 6.2 6.2l5-5"/>',
    usuario: '<circle cx="10" cy="7.2" r="3"/><path d="M4.6 16.5a5.4 5.4 0 0 1 10.8 0"/>',
    calendario: '<rect x="3" y="4.5" width="14" height="12.5" rx="2"/><path d="M3 8.5h14M7 3v3M13 3v3"/>',
    lixeira: '<path d="M4 6h12M8.2 6V4.2h3.6V6M5.8 6l.7 10.1a1 1 0 0 0 1 .9h5a1 1 0 0 0 1-.9L14.2 6M8.5 9v5M11.5 9v5"/>',
    filtro: '<path d="M3 4.5h14l-5.4 6.4v4.6l-3.2 1.4v-6z"/>',
    ordenar: '<path d="M6.5 15.5v-11M3.5 7.5l3-3 3 3M13.5 4.5v11M10.5 12.5l3 3 3-3"/>',
    largura: '<path d="M3 4v12M17 4v12M6 10h8M8 7.5 5.5 10 8 12.5M12 7.5l2.5 2.5-2.5 2.5"/>',
    info: '<circle cx="10" cy="10" r="7"/><path d="M10 9.2v4.3M10 6.4v.1"/>',
    lapis: '<path d="m12.5 4.5 3 3L8 15H5v-3zM11 6l3 3"/>',
    subir: '<path d="M10 16V4.5M5.5 9 10 4.5 14.5 9"/>',
    descer: '<path d="M10 4v11.5M5.5 11l4.5 4.5 4.5-4.5"/>',
    trocar: '<path d="M4 7.5h11.5M12.5 4.5l3 3-3 3M16 12.5H4.5M7.5 9.5l-3 3 3 3"/>',
    check: '<path d="m5 10.4 3.2 3.1L15 6.8"/>',
    fechar: '<path d="m5.5 5.5 9 9M14.5 5.5l-9 9"/>',
    alerta: '<circle cx="10" cy="10" r="7"/><path d="M10 6.4v4.4M10 13.6v.1"/>',
    expandir: '<path d="M11.5 4.5h4v4M15.5 4.5l-5 5M8.5 15.5h-4v-4M4.5 15.5l5-5"/>',
    balao: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h9A1.5 1.5 0 0 1 16 5.5v6a1.5 1.5 0 0 1-1.5 1.5H9l-3.5 3v-3h0A1.5 1.5 0 0 1 4 11.5z"/>',
    copiar: '<rect x="7" y="7" width="9" height="9" rx="1.5"/><path d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7"/>',
    exportar: '<path d="M10 3.5v9M6.5 9 10 12.5 13.5 9M4 14.5v1A1.5 1.5 0 0 0 5.5 17h9a1.5 1.5 0 0 0 1.5-1.5v-1"/>',
    elo: '<path d="M8.4 11.6a3.1 3.1 0 0 0 4.4 0l2.7-2.7a3.1 3.1 0 0 0-4.4-4.4l-1 1M11.6 8.4a3.1 3.1 0 0 0-4.4 0l-2.7 2.7a3.1 3.1 0 0 0 4.4 4.4l1-1"/>',
    grupo: '<rect x="3.5" y="4" width="13" height="4.5" rx="1.2"/><rect x="3.5" y="11.5" width="13" height="4.5" rx="1.2"/>',
    // visualizações e blocos do painel
    tabela: '<rect x="3" y="4" width="14" height="12" rx="1.6"/><path d="M3 8h14M3 12h14M8 4v12"/>',
    gantt: '<path stroke-width="2.6" d="M3.5 5.5h6M7 10h7M10.5 14.5h6"/>',
    grafico: '<path d="M3.5 3.5V15A1.5 1.5 0 0 0 5 16.5h11.5M7.2 13.5V10M10.7 13.5V6M14.2 13.5V8.5"/>',
    kanban: '<rect x="3" y="4" width="3.8" height="12" rx="1"/><rect x="8.1" y="4" width="3.8" height="7.5" rx="1"/><rect x="13.2" y="4" width="3.8" height="10" rx="1"/>',
    documento: '<path d="M5 3h6.5L15 6.5V17H5zM11.5 3v3.5H15M7.6 10.2h4.8M7.6 13.2h4.8"/>',
    galeria: '<rect x="3" y="4" width="14" height="12" rx="1.6"/><circle cx="7" cy="8" r="1.3"/><path d="m3.6 14.4 4-3.6 3 2.6 2.7-2.6 3.4 3.2"/>',
    formulario: '<rect x="3.5" y="3.5" width="13" height="13" rx="1.6"/><path d="M6.6 7.2h6.8M6.6 10.3h6.8M6.6 13.4h3.4"/>',
    painel: '<rect x="3" y="3.5" width="6" height="7" rx="1"/><rect x="11" y="3.5" width="6" height="4" rx="1"/><rect x="11" y="9.5" width="6" height="7" rx="1"/><rect x="3" y="12.5" width="6" height="4" rx="1"/>',
    saude: '<path d="M3 10.5h3l2-5 3.4 9 2-4H17"/>',
    curva: '<path d="M3.5 3.5V15A1.5 1.5 0 0 0 5 16.5h11.5M6.2 13.8c4.6 0 4.2-8.3 9.8-8.3"/>',
    farol: '<rect x="6.3" y="2.5" width="7.4" height="15" rx="3.4"/><g fill="currentColor" stroke="none"><circle cx="10" cy="6.3" r="1.3"/><circle cx="10" cy="10" r="1.3"/><circle cx="10" cy="13.7" r="1.3"/></g>',
    soma: '<path d="M14.5 6.5v-2h-9l5 5.5-5 5.5h9v-2"/>',
    bateria: '<rect x="2.5" y="6.5" width="13" height="7" rx="1.6"/><path d="M17.5 9v2"/><path stroke-width="3.4" stroke-linecap="butt" d="M4.6 10h5.6"/>',
  };
  const ico = (nome, classe = '') =>
    `<svg class="qd-ico${classe ? ` ${classe}` : ''}" viewBox="0 0 20 20" aria-hidden="true" focusable="false">${ICONES[nome]}</svg>`;

  // ---------------------------------------------------------------- utilidades
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clonar = (o) => JSON.parse(JSON.stringify(o));
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const uid = (p) => compartilhado ? crypto.randomUUID() : `${p}${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 7)}`;
  const normalizar = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

  const pad = (n) => String(n).padStart(2, '0');
  const isoDe = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const dataDe = (iso) => { const [a, m, d] = iso.split('-').map(Number); return new Date(a, m - 1, d); };
  // AAAA-MM-DD com ano de 4 dígitos e data que existe (a volta pelo Date recusa 30/02, mês 99 e anos < 100)
  const isoOk = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && isoDe(dataDe(s)) === s;
  const hoje = () => isoDe(new Date());
  // o ano só aparece quando não é o atual: "05 mar", "05 mar ’25"
  const outroAno = (iso) => iso.slice(0, 4) !== hoje().slice(0, 4);
  const semAno = (iso) => { const d = dataDe(iso); return `${pad(d.getDate())} ${MESES[d.getMonth()]}`; };
  const curta = (iso) => semAno(iso) + (outroAno(iso) ? ` ’${iso.slice(2, 4)}` : '');
  const longa = (iso) => { const d = dataDe(iso); return `${d.getDate()} de ${MESES_LONGOS[d.getMonth()]}${outroAno(iso) ? ` de ${iso.slice(0, 4)}` : ''}`; };
  function intervalo(a, b) {
    if (a === b) return curta(a);
    const mesmoAno = a.slice(0, 4) === b.slice(0, 4);
    if (mesmoAno && a.slice(5, 7) === b.slice(5, 7)) return `${a.slice(8)} – ${curta(b)}`;
    return `${mesmoAno ? semAno(a) : curta(a)} – ${curta(b)}`;
  }

  // ---------------------------------------------------------------- dados de exemplo
  const TITULO_EXEMPLO = 'Festival de oficinas';
  const MAX_TITULO = 80;
  const MAX_NOME = 120;
  const MAX_RESPONSAVEIS = 10;
  /** Todos os responsáveis da tarefa; o primeiro também fica em t.pessoa. */
  const responsaveis = (t) => (t.pessoas?.length ? t.pessoas : t.pessoa ? [t.pessoa] : []);
  function definirResponsaveis(t, lista) {
    t.pessoa = lista[0] || '';
    if (lista.length > 1) t.pessoas = [...lista];
    else delete t.pessoas;
  }
  function exemplo() {
    const h = new Date();
    const ano = h.getFullYear(), mes = h.getMonth();
    const dia = (m, d) => isoDe(new Date(ano, m, Math.min(d, new Date(ano, m + 1, 0).getDate())));
    const a = (d) => dia(mes, d);
    const p = (d) => dia(mes + 1, d);
    const t = (id, grupo, nome, pessoa, status, inicio, fim, prazo) => ({ id, grupo, nome, pessoa, status, inicio, fim, prazo });
    return {
      titulo: TITULO_EXEMPLO,
      visao: 'tabela',
      pessoas: [
        { id: 'p1', nome: 'Lia Moura', iniciais: 'LM', avatar: 'a' },
        { id: 'p2', nome: 'Caio Teixeira', iniciais: 'CT', avatar: 'b' },
        { id: 'p3', nome: 'Bruna Sato', iniciais: 'BS', avatar: 'c' },
        { id: 'p4', nome: 'Davi Ramos', iniciais: 'DR', avatar: 'd' },
        { id: 'p5', nome: 'Iara Quintela', iniciais: 'IQ', avatar: 'e' },
      ],
      grupos: [
        { id: 'g1', nome: 'Bastidores', cor: 'azul', recolhido: false },
        { id: 'g2', nome: 'Reta final', cor: 'roxo', recolhido: false },
      ],
      tarefas: [
        t('t1', 'g1', 'Mapear entregas do trimestre', 'p1', 'feito', a(1), a(5), a(5)),
        t('t2', 'g1', 'Revisar orçamento com o financeiro', 'p2', 'andamento', a(6), a(16), a(16)),
        t('t3', 'g1', 'Montar roteiro das oficinas', 'p3', 'feito', a(3), a(9), a(9)),
        t('t4', 'g1', 'Fechar contrato de áudio e vídeo', 'p4', 'parado', a(8), a(20), a(20)),
        t('t5', 'g1', 'Testar o formulário de inscrição', 'p5', 'andamento', a(12), a(24), a(24)),
        t('t6', 'g2', 'Convidar facilitadores externos', 'p1', 'nao', p(2), p(9), p(9)),
        t('t7', 'g2', 'Preparar kit de boas-vindas', 'p3', 'nao', p(5), p(14), p(14)),
        t('t8', 'g2', 'Publicar a agenda no portal', 'p2', 'nao', p(10), p(16), p(16)),
        t('t9', 'g2', 'Ensaiar a abertura do evento', '', 'nao', p(20), p(26), p(26)),
      ],
    };
  }

  // ---------------------------------------------------------------- persistência
  const idOk = (x) => typeof x === 'string' && /^[a-z0-9_-]{1,40}$/i.test(x);
  /** Filtro que deixa passar só a 1ª ocorrência de cada id (as ações acham o item pelo id). */
  const unico = () => { const vistos = new Set(); return (x) => !vistos.has(x.id) && !!vistos.add(x.id); };
  function sanear(d) {
    if (!d || typeof d !== 'object' || !Array.isArray(d.grupos) || !Array.isArray(d.tarefas) || !Array.isArray(d.pessoas)) return null;
    const grupos = d.grupos
      .filter((g) => g && idOk(g.id) && typeof g.nome === 'string')
      .filter(unico())
      .map((g) => ({ id: g.id, nome: g.nome.slice(0, MAX_NOME) || 'Grupo', cor: Object.hasOwn(CORES, g.cor) ? g.cor : 'azul', recolhido: !!g.recolhido }));
    if (!grupos.length) return null;
    let pessoas = d.pessoas
      .filter((p) => p && idOk(p.id) && typeof p.nome === 'string')
      .filter(unico())
      .map((p) => ({ id: p.id, nome: p.nome.slice(0, 60), iniciais: String(p.iniciais || p.nome).slice(0, 2).toUpperCase(), avatar: AVATARES.includes(p.avatar) ? p.avatar : 'a', sem_acesso: !!p.sem_acesso }));
    if (!pessoas.length && !compartilhado) pessoas = exemplo().pessoas;
    const idsG = new Set(grupos.map((g) => g.id));
    const idsP = new Set(pessoas.map((p) => p.id));
    const idsT = new Set();
    const tarefas = d.tarefas
      .filter((t) => t && idOk(t.id) && typeof t.nome === 'string' && idsG.has(t.grupo))
      .map((t) => {
        let inicio = isoOk(t.inicio) ? t.inicio : '';
        let fim = isoOk(t.fim) ? t.fim : '';
        if (!inicio || !fim || fim < inicio) { inicio = ''; fim = ''; }
        // id repetido: a tarefa é mantida, com um id novo
        let id = t.id;
        while (idsT.has(id)) id = uid('t');
        idsT.add(id);
        const lista = (Array.isArray(t.pessoas) && t.pessoas.length ? t.pessoas : [t.pessoa])
          .filter((p, i, todas) => idsP.has(p) && todas.indexOf(p) === i).slice(0, MAX_RESPONSAVEIS);
        return {
          id, grupo: t.grupo, pai: idOk(t.pai) ? t.pai : undefined, nome: t.nome.slice(0, MAX_NOME) || 'Tarefa',
          pessoa: lista[0] || '', pessoas: lista.length > 1 ? lista : undefined,
          conversa: clonar(t.conversa || []), campos: t.campos && typeof t.campos === 'object' ? { ...t.campos } : undefined,
          referencias: Array.isArray(t.referencias) ? clonar(t.referencias) : undefined,
          status: Object.hasOwn(ST, t.status) ? t.status : 'nao', inicio, fim, prazo: isoOk(t.prazo) ? t.prazo : '',
          cargo: Object.hasOwn(CARGOS, t.cargo) ? t.cargo : undefined,
          dias: Number.isInteger(t.dias) && t.dias > 0 ? t.dias : undefined,
          ordem_planejada: Number.isInteger(t.ordem_planejada) && t.ordem_planejada > 0 ? t.ordem_planejada : undefined,
          avanco: Number.isInteger(t.avanco) && t.avanco >= 0 && t.avanco <= 100 ? t.avanco : undefined,
          peso: typeof t.peso === 'number' && t.peso > 0 && t.peso <= 100000 ? t.peso : undefined,
          hh: typeof t.hh === 'number' && t.hh > 0 && t.hh <= 100000 ? t.hh : undefined,
          marco: t.marco === true ? true : undefined,
          conclusao: isoOk(t.conclusao) ? t.conclusao : undefined,
          ref_externa: typeof t.ref_externa === 'string' ? t.ref_externa : undefined,
          recorrencia: window.orbitaRepeticao.valida(t.recorrencia) ? { ...t.recorrencia } : undefined,
          proxima: idOk(t.proxima) ? t.proxima : undefined,
          inscritos: Array.isArray(t.inscritos) && t.inscritos.length ? [...t.inscritos] : undefined,
          elementos: t.elementos && typeof t.elementos === 'object' ? clonar(t.elementos) : undefined,
        };
      });
    const titulo = typeof d.titulo === 'string' && d.titulo.trim() ? d.titulo.slice(0, MAX_TITULO) : TITULO_EXEMPLO;
    return {
      arquivadas: !compartilhado && Array.isArray(d.arquivadas) ? clonar(d.arquivadas) : [],
      titulo, visao: idOk(d.visao) ? d.visao : 'tabela', layout: d.layout ? clonar(d.layout) : undefined, pessoas, grupos, tarefas,
      inicio_planejado: isoOk(d.inicio_planejado) ? d.inicio_planejado : undefined,
      molde: typeof d.molde === 'string' && d.molde.trim() ? d.molde.slice(0, MAX_TITULO) : undefined,
    };
  }

  function carregar() {
    try {
      const bruto = window.localStorage.getItem(CHAVE);
      return bruto ? sanear(JSON.parse(bruto)) : null;
    } catch (_) {
      return null; // storage bloqueado ou JSON inválido: segue com o exemplo
    }
  }

  function salvar() {
    const emLote = replicarNaSelecao();
    const limite = verificarLimites();
    if (limite) {
      dados = structuredClone(foto.quadro);
      painelItem.sincronizar();
      modulos.recalcularArvore();
      automatica = null;
      render();
      queueMicrotask(() => avisar(limite));
      return false;
    }
    painelItem.registrar(); dados.visao = ui.visao;
    if (!compartilhado) consolidarDatas();
    registrarEdicao();
    if (emLote) registrarDesfazer({ msg: emLote });
    if (compartilhado) {
      return compartilhado.salvar(dados) === false ? false : undefined;
    }
    try { window.localStorage.setItem(CHAVE, JSON.stringify(dados)); } catch (_) {
      anunciar('O navegador está sem armazenamento. Estas alterações duram apenas enquanto a página estiver aberta.');
    }
  }

  const ehMarco = (t) => Boolean(t.marco) && !modulos.temSubitens(t);
  /** Pacote cujas datas vêm dos subitens (basta um subitem com cronograma). */
  const datasDosSubitens = (t) => modulos.temSubitens(t) && modulos.folhasDe(t).some((f) => f.inicio && f.fim);
  /** Só na demonstração: nos quadros da equipe quem consolida é o servidor, para dois subitens editados juntos não conflitarem. */
  function consolidarDatas() {
    for (const t of dados.tarefas) {
      if (!datasDosSubitens(t)) continue;
      const folhas = modulos.folhasDe(t).filter((f) => f.inicio && f.fim);
      const fim = folhas.map((f) => f.fim).sort().pop();
      if (t.prazo && t.prazo === t.fim) t.prazo = fim;
      t.inicio = folhas.map((f) => f.inicio).sort()[0];
      t.fim = fim;
    }
  }

  // ---------------------------------------------------------------- estado
  let dados = compartilhado ? sanear(compartilhado.inicial()) : carregar() || exemplo();
  if (!dados) {
    raiz.hidden = true;
    document.querySelector('.orb-sincronia').textContent = 'O servidor enviou um quadro inválido.';
    return;
  }
  // rascunhos: texto digitado em "+ Adicionar tarefa" (por grupo), que sobrevive às re-renderizações
  const ui = { visao: dados.visao, busca: '', pessoa: '', status: '', rascunhos: Object.create(null), expandidos: new Set(), recolhidosFiltro: new Set(), recolhidosVisao: new Set(), selecionados: new Set(), novos: new Set(), presenca: [] };
  // seleção em lote e redimensionamento de colunas
  let barraLote = null;
  let barraHtml = '';
  let ultimaMarcada = null;
  let redim = null;

  const grupo = (id) => dados.grupos.find((g) => g.id === id);
  const MAX_NIVEIS = 6;
  const filhos = (id) => dados.tarefas.filter((t) => t.pai === id);
  /** Tudo o que está abaixo da tarefa, em qualquer nível. */
  const descendentes = (id) => filhos(id).flatMap((f) => [f, ...descendentes(f.id)]);
  const ancestrais = (t) => { const lista = []; for (let p = tarefa(t.pai); p; p = tarefa(p.pai)) lista.push(p); return lista; };
  const altura = (id) => 1 + Math.max(0, ...filhos(id).map((f) => altura(f.id)));
  const tarefa = (id) => dados.tarefas.find((t) => t.id === id);
  const pessoa = (id) => dados.pessoas.find((p) => p.id === id);
  const tarefasDo = (gid) => dados.tarefas.filter((t) => t.grupo === gid);
  let gruposNaTela = new Map(); // os do quadro ou, em "Agrupar por", os da visualização
  const corGrupo = (g) => CORES[g && g.cor] || CORES.azul;
  const estiloGrupo = (g) => {
    if (g?.tom) return `--g:${g.tom};--g-txt:color-mix(in srgb, ${g.tom} 50%, #000)`;
    const c = corGrupo(g);
    return `--g:${c.cor};--g-txt:${c.texto}`;
  };
  const atrasada = (t) => !!t.prazo && !encerrada(t) && t.prazo < hoje();

  const filtrando = () => !!(modulos.regras.atual() || ui.busca.trim() || ui.pessoa || ui.status || Object.keys(modulos.aba().filtros || {}).length);
  function passa(t) {
    return ui.novos.has(t.id) || (passaSimples(t) && modulos.regras.passa(t));
  }
  /** O que acabou de ser criado continua na tela mesmo fora do filtro, até os filtros ou a visualização mudarem. */
  let filtroDosNovos = '';
  function conferirNovos() {
    const a = modulos.aba(), filtro = JSON.stringify([ui.visao, ui.busca, ui.escopoBusca, ui.pessoa, ui.status, a.filtros || {}, a.agrupar || '', modulos.regras.atual()]);
    if (filtro !== filtroDosNovos) { ui.novos.clear(); ui.recolhidosFiltro.clear(); filtroDosNovos = filtro; }
  }
  function passaSimples(t) {
    if (ui.pessoa === '-' && t.pessoa) return false;
    if (ui.pessoa && ui.pessoa !== '-' && !responsaveis(t).includes(ui.pessoa)) return false;
    if (ui.status && etiquetaStatus(t) !== ui.status) return false;
    if (!modulos.filtrada(t)) return false;
    const q = normalizar(ui.busca);
    if (q) {
      const nomes = responsaveis(t).map((id) => pessoa(id)?.nome || '');
      const valores = [t.nome];
      if (ui.escopoBusca !== 'nome' && modulos.layout().colunas.some((c) => c.tipo === 'identificador')) valores.push(t.id);
      if (ui.escopoBusca !== 'nome') valores.push(...nomes, ...Object.values(t.campos || {}));
      const acha = valor => normalizar(valor).includes(q);
      if (!valores.some(acha) && (ui.escopoBusca === 'nome' || !modulos.achaNaTela(t, acha))) return false;
    }
    return true;
  }

  function progresso(t) {
    if (t.status === 'feito') return 1;
    if (!t.inicio || !t.fim) return 0;
    const ini = dataDe(t.inicio).getTime();
    const fim = dataDe(t.fim).getTime() + 864e5; // fim inclusivo
    return Math.max(0, Math.min(1, (Date.now() - ini) / (fim - ini)));
  }

  // ---------------------------------------------------------------- elementos fixos
  const painelTabela = $('#qd-painel-tabela');
  const painelKanban = $('#qd-painel-kanban');
  const painelModular = $('#qd-painel-modular');
  const campoBusca = $('#qd-busca');
  const selPessoa = $('#qd-f-pessoa');
  const selStatus = $('#qd-f-status');
  const info = $('#qd-filtro-info');
  const aviso = $('#qd-aviso');
  const toast = $('#qd-toast');
  const toastMsg = $('.qd-toast__msg', toast);
  const equipe = $('#qd-equipe');

  // ---------------------------------------------------------------- anúncios (aria-live)
  let avisoTimer = 0;
  function anunciar(msg) {
    clearTimeout(avisoTimer);
    aviso.textContent = '';
    avisoTimer = setTimeout(() => { aviso.textContent = msg; }, 50);
  }

  // ---------------------------------------------------------------- HTML: peças
  const htmlAvatar = (p, tam = 28) =>
    `<span class="avatar avatar--round avatar--${p.avatar}" style="--size:${tam}px" aria-hidden="true">${esc(p.iniciais)}</span>`;

  function btnPessoa(t) {
    const ps = responsaveis(t).map(pessoa).filter(Boolean);
    const nomes = ps.map((p) => p.nome).join(', ');
    // o nome acessível começa pelo que se vê (iniciais), para quem usa comando de voz
    const rotulo = ps.length
      ? `${ps.map((p) => p.iniciais).join(' ')}, ${ps.length > 1 ? 'responsáveis' : 'responsável'}: ${nomes}. Alterar`
      : 'Sem responsável. Definir';
    // até dois rostos sobrepostos; o restante vira "+N"
    const miolo = ps.length
      ? `<span class="qd-pessoas">${ps.slice(0, ps.length > 2 ? 1 : 2).map((p) => htmlAvatar(p)).join('')}${ps.length > 2 ? `<span class="qd-pessoas__mais">+${ps.length - 1}</span>` : ''}</span>`
      : `<span class="qd-sem-pessoa">${ico('usuario')}</span>`;
    if (!podePlanejar) {
      const nome = esc(nomes || 'Sem responsável');
      return `<span class="qd-pessoa" title="${nome}">${miolo}<span class="sr-only">${nome}</span></span>`;
    }
    return `<button type="button" class="qd-pessoa" data-acao="pessoa" data-id="${t.id}" data-k="pessoa:${t.id}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(rotulo)}" title="${esc(nomes || 'Sem responsável')}">${miolo}</button>`;
  }

  function btnCrono(t) {
    if (datasDosSubitens(t) && t.inicio && t.fim) {
      const pct = Math.round(progresso(t) * 100), datas = intervalo(t.inicio, t.fim);
      return `<span class="qd-crono is-pacote" title="${esc(datas)}, calculado pelos subitens"><span class="qd-crono__barra"><i style="width:${pct}%"></i><span class="qd-crono__txt">${esc(datas)}</span></span><span class="sr-only">. Datas calculadas pelos subitens</span></span>`;
    }
    const base = `type="button" data-acao="crono" data-id="${t.id}" data-k="crono:${t.id}" aria-haspopup="dialog" aria-expanded="false"`;
    if (!t.inicio || !t.fim) {
      return `<button ${base} class="qd-crono is-vazio" aria-label="Definir datas do cronograma"><span class="qd-crono__barra"><span class="qd-crono__txt" data-vazio="–">Definir datas</span></span></button>`;
    }
    if (ehMarco(t)) {
      return `<button ${base} class="qd-crono is-marco" aria-label="Marco em ${esc(longa(t.fim))}. Editar data" title="Marco: ${esc(longa(t.fim))}"><span class="qd-crono__losango" aria-hidden="true"></span><span class="qd-crono__data">${esc(curta(t.fim))}</span></button>`;
    }
    const pct = Math.round(progresso(t) * 100);
    const rotulo = `${intervalo(t.inicio, t.fim)}, cronograma: ${longa(t.inicio)} a ${longa(t.fim)}, ${pct}% concluído. Editar datas`;
    return `<button ${base} class="qd-crono" aria-label="${esc(rotulo)}" title="${esc(intervalo(t.inicio, t.fim))}"><span class="qd-crono__barra"><i style="width:${pct}%"></i><span class="qd-crono__txt">${esc(intervalo(t.inicio, t.fim))}</span></span></button>`;
  }

  function btnStatus(t) {
    const s = ST[etiquetaStatus(t)];
    return `<button type="button" class="qd-status" style="${estiloStatus(s)}" data-acao="status" data-id="${t.id}" data-k="status:${t.id}" data-status="${s.id}" aria-haspopup="menu" aria-expanded="false" aria-label="Status: ${esc(s.rotulo)}. Alterar">${esc(s.rotulo)}</button>`;
  }

  function btnPrazo(t) {
    const base = `type="button" data-acao="prazo" data-id="${t.id}" data-k="prazo:${t.id}" aria-haspopup="dialog" aria-expanded="false"`;
    if (!t.prazo) return `<button ${base} class="qd-prazo is-vazio" aria-label="Sem prazo. Definir">${ico('calendario')}</button>`;
    const late = atrasada(t);
    const marca = late
      ? `<span class="qd-prazo__marca is-atrasado" title="Atrasado">${ico('alerta')}</span>`
      : t.status === 'feito' ? `<span class="qd-prazo__marca is-ok">${ico('check')}</span>` : '';
    const rotulo = `${curta(t.prazo)}, prazo: ${longa(t.prazo)}${late ? ', atrasado' : ''}. Alterar`;
    return `<button ${base} class="qd-prazo${late ? ' is-atrasado' : ''}" aria-label="${esc(rotulo)}">${marca}<span>${curta(t.prazo)}</span></button>`;
  }

  function btnArquivos(t) {
    const quantidade = (arquivos?.rotulo(t.id, t.nome).quantidade || 0) + (t.referencias?.length || 0);
    const texto = quantidade || '+';
    const acessivel = `Arquivos de ${t.nome}, ${quantidade} anexos. Adicionar ou consultar`;
    return `<button type="button" class="qd-arquivos" data-acao="arquivos" data-id="${t.id}" data-k="arquivos:${t.id}"
      data-arquivos-tarefa="${t.id}" data-referencias="${t.referencias?.length || 0}" data-tarefa-nome="${esc(t.nome)}" ${quantidade ? 'data-tem-arquivos' : ''}
      aria-haspopup="dialog" aria-label="${esc(acessivel)}">${ico('arquivo')}<span data-arquivos-rotulo>${texto}</span></button>`;
  }

  /* Cargo e duração vêm do planejamento por etapas: colunas só de leitura, com uma
     linha por tarefa (antes eram uma segunda linha sob o nome). */
  const celulaCargo = (t) => {
    const cargo = CARGOS[t.cargo];
    return cargo ? `<span class="qd-plano" title="${esc(cargo)}">${esc(cargo)}</span>` : '<span class="qd-plano is-vazio" aria-label="Sem cargo"></span>';
  };
  const celulaDias = (t) => ehMarco(t)
    ? '<span class="qd-plano qd-plano--num">Marco</span>'
    : t.dias
    ? `<span class="qd-plano qd-plano--num">${esc(plural(t.dias, 'dia útil', 'dias úteis'))}</span>`
    : '<span class="qd-plano is-vazio" aria-label="Sem duração"></span>';

  /* Em telas estreitas o atalho de anexos usa uma coluna compacta junto à tarefa. */
  const COLUNAS = {
    pessoa: { rotulo: 'Responsável', celula: btnPessoa, resumo: (r) => r.pessoas },
    crono: { rotulo: 'Cronograma', celula: btnCrono, resumo: (r) => r.crono },
    status: { rotulo: 'Status', celula: btnStatus, resumo: (r) => r.status },
    prazo: { rotulo: 'Prazo', celula: btnPrazo, resumo: (r) => r.prazo },
    arquivos: { rotulo: 'Arquivos', celula: btnArquivos, resumo: () => '' },
    cargo: { rotulo: 'Cargo', celula: celulaCargo, resumo: () => '' },
    dias: { rotulo: 'Duração', celula: celulaDias, resumo: (r) => r.dias },
  };
  const COLUNAS_PLANO = [
    { id: 'cargo', tipo: 'cargo', nome: 'Cargo', plano: true },
    { id: 'dias', tipo: 'dias', nome: 'Duração', plano: true },
  ];
  /** Colunas do planejamento, presentes só quando alguma tarefa tem cargo ou duração. */
  const colunasPlano = () => (dados.tarefas.some((t) => t.cargo || t.dias) ? COLUNAS_PLANO : []);
  const mqEstreito = window.matchMedia('(max-width: 767px)');
  const mqMouse = window.matchMedia('(hover: hover) and (pointer: fine)');
  const plano = window.criarPlanoQuadro?.(raiz, () => agendarRender()) || { disponivel: false, estado: {} };
  const modulos = window.criarModulosQuadro({
    raiz, dados: () => dados, plano, abrirItem: id => painelItem.abrir(id, painelItem.CAMPOS), ui, uid, esc, ico, ST, pessoa, tarefa, responsaveis, passa, passaSimples, hoje, arquivos, podePlanejar, demoAtual, compartilhado, colunasPlano,
    abrirPop, fecharPop, render, salvar, anunciar, avisar, registrarDesfazer, criarNoGrupo, trocarVisao, btnArquivos,
    agendarRender, htmlAvatar, curta, intervalo, normalizar, mudarDatas, datasDosSubitens, moverTarefa,
    edicao: () => edicao, escolherSubcolunas: b => personalizarCampos(b, true), padraoSubitens: () => padraoSubitens(), etiquetaStatus, aplicarStatus,
    corDoGrupo: (t) => corGrupo(grupo(t.grupo)).cor,
    corDeGrupo: (g) => g?.tom || corGrupo(g).cor,
    mostrarLinha: (id) => linhaDe(id)?.scrollIntoView({ block: 'center' }), abrirArquivos: id => painelItem.abrir(id, 1), exportar: () => exportador.abrir(), submenu: (...a) => submenu(...a), larguraIdeal: (id, sub) => larguraIdeal(id, sub), colunasSubitens,
  });
  // O fim da tabela pode ficar dezenas de colunas à direita em uma carteira de OS.
  $('.qd-ferramentas [data-mod="agrupar"]')?.insertAdjacentHTML('afterend',
    `<button type="button" class="qd-btn qd-btn--sutil cc-abrir" data-mod="colunas" data-k="central-colunas" aria-haspopup="dialog" title="Central de colunas">${ico('mais')}Coluna</button>`);
  const padraoSubitens = () => {
    const ids = new Set(colunasDoPainel().map(c => c.id));
    return ['pessoa', 'status', ids.has('prazo') ? 'prazo' : 'crono'].filter(id => ids.has(id));
  };
  const ordemColunas = t => t?.pai ? colunasSubitens() : colunasDoPainel().filter(modulos.visivel);
  function colunasSubitens() {
    const porId = new Map(colunasDoPainel().map(c => [c.id, c]));
    return (modulos.aba().subcolunas ?? padraoSubitens()).map(id => porId.get(id)).filter(Boolean);
  }
  const cabecalhoColuna = modulos.cabecalho;
  const htmlCelula = (c, t) => {
    const html = Object.hasOwn(COLUNAS, c.id) ? COLUNAS[c.id].celula(t) : modulos.celula(c, t);
    return modulos.travada(c) ? html.replaceAll('type="button"', `type="button" aria-disabled="true" data-travada="${esc(c.nome)}"`) : html;
  };
  // antes de qualquer outro clique: a célula mostra o valor, mas só quem foi escolhido a edita (o servidor confere de novo)
  for (const evento of ['click', 'dblclick']) raiz.addEventListener(evento, (e) => {
    const nome = e.target.closest?.('[data-travada]')?.dataset.travada;
    if (nome === undefined) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (evento === 'click') avisar(`A coluna “${nome}” só pode ser alterada por pessoas escolhidas pelo planejamento.`);
  }, true);
  /** A tarefa de cima e a de baixo, na ordem em que o quadro as mostra; fora dele (um subitem recolhido), entre as irmãs. */
  function vizinhas(id) {
    let ids = [...new Set($$('.qd-vista :is(tr, .qd-card)[data-id]').map((el) => el.dataset.id))].filter(tarefa);
    if (!ids.includes(id)) {
      const t = tarefa(id);
      ids = t ? dados.tarefas.filter((x) => (x.pai || '') === (t.pai || '') && x.grupo === t.grupo).map((x) => x.id) : [];
    }
    const i = ids.indexOf(id);
    return [ids[i - 1], ids[i + 1]];
  }
  /** No painel aparecem todas as colunas, inclusive as que a visualização esconde. */
  const colunasDoPainel = () => [...modulos.layout().colunas, ...colunasPlano()];
  const painelItem = window.criarPainelItem({
    raiz, dados: () => dados, tarefa, esc, salvar, render, modulos, arquivos,
    conversar: compartilhado ? (op) => compartilhado.operar(op) : null, podePlanejar,
    colunas: colunasDoPainel, nomeStatus: t => ST[etiquetaStatus(t)].rotulo,
    celula: htmlCelula,
    vazia: (c, t) => !edicao.textoCelula(c, t),
    menu: (b, id, op) => menuPainel(b, id, op),
    vizinhas,
    visoes: {
      ico, itemMenu: (...a) => itemMenu(...a), avisar, uid, pessoa, responsaveis, filhos, plural, normalizar, hoje, intervalo, podeSubitem, criarSubitem, maxNome: MAX_NOME,
      avatar: htmlAvatar, abrirPop: (...a) => abrirPop(...a), fecharPop: (...a) => fecharPop(...a), registrarDesfazer: (...a) => registrarDesfazer(...a),
      status: () => STATUS.map((s) => [s.id, s.rotulo]), etiqueta: (t) => ST[etiquetaStatus(t)],
    },
    caminho: (t) => [grupo(t.grupo)?.nome, ...ancestrais(t).reverse().map((p) => p.nome)].filter(Boolean),
    repeticao: (t) => window.orbitaRepeticao.descrever(t.recorrencia),
    estilo: (t) => estiloGrupo(grupo(t.grupo)),
    aoFechar: (id) => {
      if (document.activeElement !== document.body) return;
      ['nome', 'cal', 'gantt'].map((parte) => porChave(`${parte}:${id}`)).find(Boolean)?.focus({ preventScroll: true });
    },
  });
  const acoesTarefa = window.criarAcoesTarefa({
    esc, tarefa, plural, avisar, registrarDesfazer, podePlanejar, salvar, render,
    abrirPop: (...a) => abrirPop(...a), fecharPop: (...a) => fecharPop(...a),
    atualizar: () => compartilhado.atualizar(),
    limparSelecao: () => ui.selecionados.clear(),
    /** `desfazer`: ação que só o servidor sabe reverter; devolve o que dizer quando deu certo. */
    avisarComLink(msg, url, texto, desfazer) {
      if (desfazer) {
        automatica = null;
        empilhar({ manter: true, msg: '', lote: -2, remoto: desfazer });
        mostrarToast(msg);
        anunciar(`${msg} Para reverter, use Desfazer ou Ctrl+Z.`);
      } else avisar(msg);
      const a = document.createElement('a');
      a.href = url;
      a.textContent = texto;
      toastMsg.append(' ', a);
    },
  });
  const edicao = window.criarEdicaoQuadro({
    raiz, dados: () => dados, ui, modulos, ST, CARGOS, tarefa, pessoa, grupo, normalizar, plural, responsaveis, definirResponsaveis,
    aplicarStatus, encerrada, ehMarco, datasDosSubitens, podePlanejar, hoje, porChave, ordemColunas, colunasDoPainel,
    selecionadas: () => selecionadas(), focavelDa: (c) => focavelDa(c), popAberto: () => !!pop,
    salvar, render, agendarRender, anunciar, avisar, registrarDesfazer, editarNome, novaTarefaBase, inserirNoFimDoGrupo,
    garantirVisivel, desenharLinha, MAX_NOME, MAX_RESPONSAVEIS,
  });
  /** Aparece no filtro quem passa ou tem alguém abaixo que passa. */
  const passaRamo = (t, subitens) => passa(t) || (subitens.get(t.id) || []).some((f) => passaRamo(f, subitens));
  // Uma linha fora da tela pode estar sem os controles por causa da renderização parcial.
  const abertosNaTabela = new Set();
  function tabelaSubitens(t, cols, largura) {
    const id = t.id, nome = esc(t.nome), vista = modulos.aba().subvista || {};
    const larguraSub = chave => vista.larguras?.[chave] ? ` style="width:${vista.larguras[chave]}px"` : '';
    const filtros = Object.keys(vista.filtros || {}).length;
    return `<tr class="qd-ramo" data-ramo="${id}"><td colspan="${largura}">
      <table class="qd-tabela qd-subtabela" style="--altura-sub:${vista.altura || 36}px" aria-label="Subitens de ${nome}">
        <colgroup><col class="qd-col-alca"><col class="qd-col-tarefa" data-col="nome"${larguraSub('nome')}>${cols.map(c => `<col class="qd-col-dado qd-col-${c.tipo}" data-col="${esc(c.id)}"${larguraSub(c.id)}>`).join('')}<col class="qd-col-fim"></colgroup>
        <thead><tr class="qd-sublegenda">
          <td class="qd-c-alca"><button type="button" class="qd-ibtn" data-acao="subitens" data-id="${id}" title="Recolher subitens" aria-label="Recolher subitens de ${nome}">${ico('seta')}</button></td>
          <th scope="col" class="qd-c-tarefa">
            ${modulos.botaoColuna({id:'nome', nome:vista.nome_tarefa || 'Subitem'}, `sub-${id}`)}
            ${modulos.alcaLargura('nome')}
          </th>
          ${cols.map(c => modulos.cabecalho(c, `sub-${id}`, true)).join('')}
          <th class="qd-c-fim">${podePlanejar ? `<button type="button" class="qd-ibtn" data-mod="colunas" data-subcolunas="${id}" data-k="submais:${id}" aria-label="Adicionar coluna aos subitens" title="Adicionar coluna aos subitens">${ico('mais')}</button>` : ''}</th>
        </tr>${filtros ? `<tr><td colspan="${cols.length + 3}"><button type="button" class="qd-link" data-acao="limpar-subfiltros">${plural(filtros,'filtro ativo','filtros ativos')} · Limpar filtros dos subitens</button></td></tr>` : ''}</thead>
        <tbody></tbody>
      </table>
    </td></tr>`;
  }
  function linhasDaTarefa(t, subitens, colunas, temFiltro, nivel = 0) {
    const itens = subitens.get(t.id) || [];
    const manual = ui.expandidos.has(t.id);
    const visiveis = temFiltro && !manual ? itens.filter(f => passaRamo(f, subitens)) : itens;
    // A busca revela o ramo até a pessoa recolhê-lo. Uma nova busca volta a revelar resultados.
    const aberta = nivel < MAX_NIVEIS - 1 && (manual ||
      (temFiltro && visiveis.length > 0 && !ui.recolhidosFiltro.has(t.id)));
    const linhas = [[`tarefa:${t.id}`, cheia => htmlLinha(t, colunas, itens.length, nivel, cheia, aberta), t.id]];
    if (!aberta) return linhas;
    abertosNaTabela.add(t.id);
    const cols = nivel ? colunas : colunasSubitens();
    const vista = modulos.aba().subvista || {};
    const passaSub = item => ui.novos.has(item.id) || modulos.combinaFiltros(item, vista.filtros)
      || (subitens.get(item.id) || []).some(passaSub);
    const lista = modulos.ordenar(visiveis.filter(passaSub), vista);
    const filhas = [];
    const adicionar = item => filhas.push(...linhasDaTarefa(item, subitens, cols, temFiltro, nivel + 1));
    if (vista.agrupar && !nivel) {
      const grupos = new Map();
      for (const item of lista) {
        const v = modulos.valorCampo(item, vista.agrupar);
        if (!grupos.has(v)) grupos.set(v, []);
        grupos.get(v).push(item);
      }
      for (const [v, rotulo] of modulos.gruposDaVisao(lista, vista)) {
        const itens = grupos.get(v);
        filhas.push([`subgrupo:${t.id}:${v}`, `<tr class="qd-subgrupo"><th scope="rowgroup" colspan="${cols.length + 3}">${esc(rotulo)} · ${itens.length}</th></tr>`]);
        itens.forEach(adicionar);
      }
    } else lista.forEach(adicionar);
    if (podePlanejar) {
      filhas.push([`adicionar:${t.id}`, `<tr class="qd-subadd" style="--nivel:${nivel + 1}"><td class="qd-c-alca"></td><td colspan="${cols.length + 2}"><form data-subform="${t.id}"><input name="nome" maxlength="${MAX_NOME}" required aria-label="Nome do subitem de ${esc(t.nome)}" placeholder="${nivel ? `Adicionar em ${esc(t.nome)}` : 'Adicionar subitem'}"><button type="submit" aria-label="Criar subitem">${ico('mais')}</button>${modulos.podeEtapas(t) ? `<button type="button" class="qd-subadd__molde" data-acao="usar-molde" data-id="${t.id}" data-k="molde:${t.id}" aria-label="Usar um molde em ${esc(t.nome)}">Usar um molde</button>` : ''}</form></td></tr>`]);
    }
    // Só o primeiro nível abre uma subtabela. Os demais mantêm o recuo e as mesmas colunas.
    if (nivel) linhas.push(...filhas);
    else linhas.push([`ramo:${t.id}`, tabelaSubitens(t, cols, colunas.length + 3), null, filhas]);
    return linhas;
  }
  function abrirSubitens(id, criar = false) {
    if (criar || !abertosNaTabela.has(id)) {
      ui.recolhidosFiltro.delete(id);
      ui.expandidos.add(id);
    } else {
      ui.expandidos.delete(id);
      if (filtrando()) ui.recolhidosFiltro.add(id);
    }
    arraste.deslizar(linhasAVista(), () => render({foco:`sub:${id}`}));
    const linha = ui.expandidos.has(id) && linhaDe(id);
    if (linha) arraste.surgir(blocoDaLinha(linha).slice(1));
    if (criar) $(`[data-subform="${CSS.escape(id)}"] input`)?.focus();
  }
  painelTabela.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || pop || e.isComposing) return;
    const form = e.target.closest('[data-subform]');
    if (!form) return;
    e.preventDefault();
    e.stopPropagation();
    abrirSubitens(form.dataset.subform);
  });
  raiz.addEventListener('submit', e => {
    const form = e.target.closest('[data-subform]');
    if (!form) return;
    e.preventDefault();
    const pai = tarefa(form.dataset.subform);
    const nome = form.elements.nome.value.trim();
    if (!criarSubitem(pai, nome)) return;
    const campo = $(`[data-subform="${CSS.escape(pai.id)}"] input`);
    if (campo) { campo.value = ''; campo.focus(); }
  });
  function podeSubitem(pai) { return podePlanejar && ancestrais(pai).length + 2 <= MAX_NIVEIS; }
  function criarSubitem(pai, nome) {
    if (!pai || !nome || !podeSubitem(pai)) return false;
    const novo = novaTarefaBase(grupo(pai.grupo), {pai:pai.id, nome, pessoa:''});
    dados.tarefas.push(novo);
    ui.expandidos.add(pai.id);
    ui.novos.add(novo.id);
    salvar();
    render();
    anunciar('Subitem criado.');
    return true;
  }
  /** Balão de atualizações: abre o painel da tarefa; mostra quantas notas há. */
  function htmlConversa(t) {
    const n = (t.conversa || []).filter((m) => m.tipo === 'nota' && !m.excluida).length;
    const rotulo = n ? `${plural(n, 'atualização', 'atualizações')} em ${t.nome}. Abrir` : `Escrever atualização em ${t.nome}`;
    const repete = window.orbitaRepeticao.descrever(t.recorrencia);
    return `${repete ? `<span class="qd-repete" role="img" aria-label="Repete: ${repete}" title="Repete: ${repete}">↻</span>` : ''}<button type="button" class="qd-conversa${n ? ' tem-notas' : ''}" data-acao="conversa" data-id="${t.id}" data-k="conversa:${t.id}" aria-label="${esc(rotulo)}" title="${n ? esc(plural(n, 'atualização', 'atualizações')) : 'Adicionar atualização'}">${ico('balao')}${n ? `<span class="qd-conversa__n">${n}</span>` : `<span class="qd-conversa__mais" aria-hidden="true">+</span>`}</button>`;
  }

  /** Sem `cheia`, a linha sai só com a seleção e o nome: ver desenharVisiveis. */
  function htmlLinha(t, colunas, totalFilhos, nivel, cheia, aberta = false) {
    const nome = esc(t.nome), cores = modulos.regras.cores(t);
    const estilo = [nivel && `--nivel:${nivel}`, cores?.linha && `--realce:${cores.linha}`].filter(Boolean).join(';');
    const pintada = (id) => (cores?.celulas[id] ? ` data-realce-cel style="--realce-cel:${cores.celulas[id]}"` : '');
    const abre = `<tr data-id="${t.id}"${atrasada(t) ? ' data-atrasada' : ''}${cores?.linha ? ' data-realce' : ''} class="${t.pai ? 'qd-subitem' : ''}"${estilo ? ` style="${estilo}"` : ''} draggable="true">`;
    const caixa = `<input type="checkbox" class="qd-sel" data-sel="${t.id}" data-k="sel:${t.id}" aria-label="Selecionar ${nome}"${ui.selecionados.has(t.id) ? ' checked' : ''}>`;
    if (!cheia) return `${abre}<td class="qd-c-alca"><div class="qd-alca-cel">${caixa}</div></td><th scope="row" class="qd-c-tarefa"${pintada('nome')}><button type="button" class="qd-nome" data-acao="editar-nome" data-id="${t.id}" data-k="nome:${t.id}">${nome}</button></th><td class="qd-c-espera" colspan="${colunas.length + 1}"></td></tr>`;
    return `${abre}
      <td class="qd-c-alca"><div class="qd-alca-cel"><button type="button" class="qd-ibtn qd-alca" data-acao="menu-tarefa" data-id="${t.id}" data-k="alca:${t.id}" aria-haspopup="menu" aria-expanded="false" aria-label="Opções de ${nome}" aria-describedby="qd-dica-alca" title="Arraste para mover · clique para opções">${ico('alca')}</button>${caixa}</div></td>
      <th scope="row" class="qd-c-tarefa"${pintada('nome')}><div class="qd-nome-linha">${nivel < MAX_NIVEIS - 1 && (podePlanejar || totalFilhos) ? `<button class="qd-ibtn qd-sub-toggle" data-acao="subitens" data-id="${t.id}" data-k="sub:${t.id}" aria-expanded="${aberta}" title="${aberta ? 'Recolher' : 'Expandir'} subitens" aria-label="Subitens de ${nome}">${ico('seta')}${totalFilhos || ''}</button>` : ''}<button type="button" class="qd-nome" data-acao="editar-nome" data-id="${t.id}" data-k="nome:${t.id}" aria-label="Abrir tarefa ${nome}"><span class="qd-nome__txt" data-txt>${nome}</span><span class="qd-nome__abrir" aria-hidden="true">${ico('expandir')}Abrir</span></button>${htmlConversa(t)}</div>${t.pai ? '<span class="qd-subaltura" aria-hidden="true" title="Arraste para ajustar a altura dos subitens"></span>' : ''}</th>
      ${colunas.map((c) => `<td class="qd-c-${c.tipo}"${pintada(c.id)}>${htmlCelula(c, t)}</td>`).join('')}
      <td class="qd-c-fim">${podePlanejar ? `<button type="button" class="qd-ibtn qd-excluir" data-acao="excluir" data-id="${t.id}" data-k="excluir:${t.id}" aria-label="Excluir ${nome}" title="Excluir tarefa">${ico('lixeira')}</button>` : ''}</td>
    </tr>`;
  }

  function htmlResumo(g, lista, cols) {
    const contagem = STATUS.map(({ id }) => [id, lista.filter((t) => etiquetaStatus(t) === id).length]).filter(([, n]) => n);
    const desc = contagem.length ? contagem.map(([id, n]) => `${ST[id].rotulo}: ${n}`).join(', ') : 'sem tarefas';
    const bateria = contagem
      .map(([id, n]) => `<span style="flex-grow:${n};background:${ST[id].cor}" title="${esc(ST[id].rotulo)}: ${n}"></span>`)
      .join('');
    const datas = lista.flatMap((t) => [t.inicio, t.fim]).filter(Boolean).sort();
    const prazos = lista.map((t) => t.prazo).filter(Boolean).sort();
    const ids = [...new Set(lista.flatMap(responsaveis))];
    const pessoas = ids.map(pessoa).filter(Boolean);
    const stack = pessoas.slice(0, 3).map((p) => htmlAvatar(p, 22)).join('') + (pessoas.length > 3 ? `<span class="qd-sum-mais">+${pessoas.length - 3}</span>` : '');
    const partes = {
      pessoas: `<span class="qd-sum-pessoas" ${pessoas.length ? `role="img" aria-label="${esc(pessoas.map((p) => p.nome).join(', '))}"` : ''}>${stack}</span>`,
      crono: datas.length ? `<span class="qd-sum-crono">${esc(intervalo(datas[0], datas[datas.length - 1]))}</span>` : '',
      status: `<span class="qd-bateria" role="img" aria-label="Resumo de status: ${esc(desc)}">${bateria}</span>`,
      prazo: `<span class="qd-sum-prazo">${prazos.length ? esc(intervalo(prazos[0], prazos[prazos.length - 1])) : ''}</span>`,
      dias: (() => {
        const total = lista.reduce((s, t) => s + (Number(t.dias) || 0), 0);
        return total ? `<span class="qd-sum-num"><span><strong>${total}</strong> ${total === 1 ? 'dia útil' : 'dias úteis'}</span><span class="qd-sum-rotulo">soma</span></span>` : '';
      })(),
    };
    const celulas = cols.map((c, i) => {
      const extra = i === 0 ? ' qd-sum--primeira' : i === cols.length - 1 ? ' qd-sum--ultima' : '';
      return `<td class="qd-sum qd-sum--${c.tipo}${extra}">${Object.hasOwn(COLUNAS, c.id) ? COLUNAS[c.id].resumo(partes) : modulos.resumo(c, lista)}</td>`;
    });
    return `<tr class="qd-resumo">
      <td class="qd-c-alca"></td>
      <td class="qd-c-tarefa"><span class="sr-only">Resumo do grupo ${esc(g.nome)}</span></td>
      ${celulas.join('')}
      <td class="qd-c-fim"></td>
    </tr>`;
  }

  const colunaDados = c => `<col class="qd-col-dado qd-col-${c.tipo}" data-col="${esc(c.id)}"${c.largura ? ` style="width:${c.largura}px"` : ''}>`;
  function htmlGrupo(g, lista, todas, cols, virtual, nSub) {
    const nome = esc(g.nome);
    const idT = `qd-gt-${g.id}`;
    const idB = `qd-gb-${g.id}`;
    const qtd = lista.length === todas.length ? plural(todas.length, 'tarefa', 'tarefas') : `${lista.length} de ${plural(todas.length, 'tarefa', 'tarefas')}`;
    const vazio = lista.length
      ? ''
      : `<tr class="qd-linha-vazia"><td class="qd-c-alca"></td><td class="qd-c-tarefa" colspan="${cols.length + 2}">Nenhuma tarefa neste grupo.${podePlanejar ? ' Adicione abaixo ou arraste uma linha para cá.' : ''}</td></tr>`;
    const estrutura = `<div class="qd-grupo${g.recolhido ? ' is-recolhido' : ''}" style="${estiloGrupo(g)}" data-grupo="${g.id}" ${virtual ? `data-agrupado="${esc(g.valor)}"` : ''}>
      <div class="qd-grupo__cab"${virtual ? '' : ` data-arrastar="grupo" data-chave="${g.id}" draggable="true"`}>
              <button type="button" class="qd-ibtn qd-recolher" data-acao="recolher" data-id="${g.id}" data-k="recolher:${g.id}" aria-expanded="${!g.recolhido}" aria-controls="${idB}" aria-label="${g.recolhido ? 'Expandir' : 'Recolher'} grupo ${nome}">${ico('seta')}</button>
              ${virtual ? `<strong id="${idT}">${nome}</strong>` : `<button type="button" class="qd-grupo__nome" data-acao="editar-grupo" data-id="${g.id}" data-k="gnome:${g.id}" aria-label="${nome}, renomear grupo"><span id="${idT}" data-txt>${nome}</span></button>`}
              <span class="qd-grupo__qtd">${qtd}${!modulos.aba().contar_itens && nSub ? ` / ${plural(nSub, 'subitem', 'subitens')}` : ''}</span>
              <button type="button" class="qd-ibtn qd-grupo__menu" data-acao="menu-grupo" data-id="${g.id}" data-k="gmenu:${g.id}" aria-haspopup="menu" aria-expanded="false" aria-label="Opções do grupo ${nome}">${ico('pontos')}</button>
      </div>
      <table class="qd-tabela" style="--qd-cols:${cols.length}" aria-labelledby="${idT}" ${g.recolhido ? 'hidden' : ''}>
        <colgroup><col class="qd-col-alca"><col class="qd-col-tarefa" data-col="tarefa"${modulos.aba().largura_tarefa ? ` style="width:${modulos.aba().largura_tarefa}px"` : ''}>${cols.map(colunaDados).join('')}<col class="qd-col-fim"></colgroup>
        <thead><tr>
            <td class="qd-c-alca"><div class="qd-alca-cel"><input type="checkbox" class="qd-sel" data-sel-grupo="${g.id}" data-k="selg:${g.id}" aria-label="Selecionar as tarefas de ${nome}"></div></td><th scope="col" class="qd-c-tarefa">${modulos.tituloTarefa(g.id)}<span class="qd-redim" data-redim="tarefa" title="Arraste para mudar a largura. Dois cliques ajustam ao conteúdo." aria-hidden="true"></span></th>
            ${cols.map((c) => cabecalhoColuna(c, g.id)).join('')}
            <th scope="col" class="qd-c-fim"><button type="button" class="qd-ibtn" data-mod="colunas" data-k="colunas:${g.id}" aria-label="Adicionar coluna" title="Adicionar coluna">${ico('mais')}</button></th>
          </tr>
        </thead>
        <tbody id="${idB}"></tbody>
        <tfoot></tfoot>
      </table>
    </div>`;
    const adicionar = podePlanejar && !virtual ? `<tr class="qd-linha-add">
      <td class="qd-c-alca"></td>
      <td class="qd-c-tarefa"><input type="text" class="qd-add" data-add="${g.id}" data-k="add:${g.id}" value="${esc(ui.rascunhos[g.id] || '')}" placeholder="+ Adicionar tarefa" aria-label="Adicionar tarefa em ${nome}" maxlength="${MAX_NOME}" autocomplete="off" enterkeyhint="done"></td>
      <td class="qd-c-add-resto" colspan="${cols.length + 1}"></td>
    </tr>` : '';
    return { estrutura, vazio, adicionar };

  }

  function htmlVazio() {
    return `<div class="qd-vazio">
      <svg viewBox="0 0 160 110" aria-hidden="true" focusable="false">
        <rect x="18" y="14" width="96" height="74" rx="8" fill="#fff" stroke="#c3c6d4" stroke-width="2"/>
        <path d="M18 34h96" stroke="#c3c6d4" stroke-width="2"/>
        <rect x="28" y="44" width="40" height="8" rx="4" fill="#e6e9ef"/><rect x="74" y="44" width="30" height="8" rx="2" fill="#c4f0dc"/>
        <rect x="28" y="60" width="32" height="8" rx="4" fill="#e6e9ef"/><rect x="74" y="60" width="30" height="8" rx="2" fill="#fee3bf"/>
        <circle cx="112" cy="70" r="20" fill="#f0f0ff" stroke="#6161ff" stroke-width="3"/>
        <path d="m126 85 16 16" stroke="#6161ff" stroke-width="5" stroke-linecap="round"/>
        <path d="M104 70h16" stroke="#6161ff" stroke-width="3" stroke-linecap="round"/>
      </svg>
      <p class="qd-vazio__titulo">Nenhuma tarefa por aqui</p>
      <p class="qd-vazio__texto">Nada combina com a busca e os filtros atuais. Tente outro termo ou volte a ver o quadro inteiro.</p>
      <button type="button" class="qd-btn qd-btn--contorno" data-acao="limpar-filtros" data-k="limpar-vazio">Limpar filtros</button>
    </div>`;
  }

  let tabelaAtual = new Map();
  /* Em quadros grandes, toda linha está na página com a seleção e o nome, mas o resto só é montado perto da
     área visível: com mil tarefas, montar tudo levava segundos a cada abertura e travava cada clique. */
  const POUCAS = 80, linhasNaTela = new Map(), cheias = new Set();
  const moldeLinha = document.createElement('template');
  /** Monta (ou esvazia) uma linha sem trocar o <tr>, para o arraste e quem guarda a linha continuarem valendo. */
  function desenharLinha(id, cheia = true) {
    const item = linhasNaTela.get(id);
    if (!item || item.cheia === cheia) return false;
    // se a tarefa mudou desde o último desenho, a própria linha também precisa sair nova no próximo
    const igual = cheia && item.montar(false) === item.html, foco = item.no.contains(document.activeElement) && document.activeElement.dataset.k;
    if (cheia) cheias.add(id); else cheias.delete(id);
    item.cheia = cheia;
    item.html = item.montar(cheia);
    moldeLinha.innerHTML = item.html;
    item.no.replaceChildren(...moldeLinha.content.firstElementChild.children);
    if (!igual) item.html = '';
    if (foco) item.no.querySelector(`[data-k="${CSS.escape(foco)}"]`)?.focus({ preventScroll: true });
    return true;
  }
  function desenharVisiveis() {
    if (!linhasNaTela.size || dados.tarefas.length <= POUCAS) return;
    const trs = $$('.qd-tabela tbody tr[data-id]:not(.is-arrastando)', painelTabela), folga = window.innerHeight * 0.7, perto = new Set();
    let a = 0, b = trs.length;
    while (a < b) {
      const meio = (a + b) >> 1;
      if (trs[meio].getBoundingClientRect().bottom < -folga) a = meio + 1; else b = meio;
    }
    for (; a < trs.length && trs[a].getBoundingClientRect().top < window.innerHeight + folga; a++) perto.add(trs[a].dataset.id);
    let novas = 0;
    for (const id of perto) if (desenharLinha(id)) novas++;
    if (cheias.size > perto.size + POUCAS) for (const id of [...cheias]) {
      const no = linhasNaTela.get(id)?.no;
      if (!no) cheias.delete(id);
      else if (!perto.has(id) && !no.contains(document.activeElement) && !no.contains(pop?.gatilho || null) && !no.querySelector('.qd-edit')) desenharLinha(id, false);
    }
    if (novas && ui.presenca?.length) aplicarPresenca();
  }
  /* No Kanban é igual: longe da área visível, o cartão só tem o nome e a altura do último desenho, para a rolagem não pular. */
  const alturasCartao = new Map();
  let cartaoCheio = null;
  function desenharCartao(id, li = $(`.qd-card[data-espera][data-id="${CSS.escape(id)}"]`, painelKanban)) {
    if (!li || !cartaoCheio) return false;
    const foco = li.contains(document.activeElement) && document.activeElement.dataset.k;
    moldeLinha.innerHTML = cartaoCheio(id);
    const novo = moldeLinha.content.firstElementChild;
    li.replaceWith(novo);
    if (foco) novo.querySelector(`[data-k="${CSS.escape(foco)}"]`)?.focus({ preventScroll: true });
    return true;
  }
  function desenharCartoes() {
    if (!cartaoCheio) return;
    const folga = window.innerHeight * 0.7, perto = [];
    for (const lista of $$('.qd-coluna__lista', painelKanban)) {
      const { left, right } = lista.getBoundingClientRect(), cartoes = lista.children;
      if (right < -folga || left > window.innerWidth + folga) continue;
      let a = 0, b = cartoes.length;
      while (a < b) {
        const meio = (a + b) >> 1;
        if (cartoes[meio].getBoundingClientRect().bottom < -folga) a = meio + 1; else b = meio;
      }
      for (; a < cartoes.length && cartoes[a].getBoundingClientRect().top < window.innerHeight + folga; a++) if ('espera' in cartoes[a].dataset) perto.push(cartoes[a]);
    }
    for (const li of perto) desenharCartao(li.dataset.id, li);
    if (perto.length && ui.presenca?.length) aplicarPresenca();
  }
  let quadroPedido = 0;
  const aoRolar = () => { quadroPedido ||= requestAnimationFrame(() => { quadroPedido = 0; desenharVisiveis(); desenharCartoes(); }); };
  document.addEventListener('scroll', aoRolar, { capture: true, passive: true });
  window.addEventListener('resize', aoRolar);
  window.addEventListener('beforeprint', () => {
    for (const id of linhasNaTela.keys()) desenharLinha(id);
    for (const li of $$('.qd-card[data-espera]', painelKanban)) desenharCartao(li.dataset.id, li);
  });

  function atualizarLinhas(tbody, anteriores, linhas) {
    const novas = new Map(linhas);
    for (const [chave, item] of anteriores) {
      if (!novas.has(chave)) { item.no.remove(); anteriores.delete(chave); }
    }
    const contexto = document.createRange();
    contexto.selectNodeContents(tbody);
    let cursor = tbody.firstElementChild;
    for (const [chave, montar, id, filhas] of linhas) {
      const cheia = !id || dados.tarefas.length <= POUCAS || cheias.has(id), html = id ? montar(cheia) : montar;
      let item = anteriores.get(chave);
      if (item?.html !== html) {
        const no = contexto.createContextualFragment(html).firstElementChild;
        if (item?.no === cursor) cursor = cursor.nextElementSibling;
        item?.no.remove();
        item = {no, html};
        anteriores.set(chave, item);
      }
      if (id) {
        Object.assign(item, { montar, cheia });
        linhasNaTela.set(id, item);
        if (cheia) cheias.add(id);
      }
      if (filhas) atualizarLinhas(item.no.querySelector('tbody'), item.filhas ||= new Map(), filhas);
      if (item.no !== cursor) tbody.insertBefore(item.no, cursor);
      cursor = item.no.nextElementSibling;
    }
  }

  const ramosPorGrupo = new Map();
  function atualizarTabela() {
    ramosPorGrupo.clear();
    modulos.recalcularArvore();
    linhasNaTela.clear();
    abertosNaTabela.clear();
    const agrupar = modulos.aba().agrupar;
    const temFiltro = filtrando();
    const colunas = ordemColunas();
    const porGrupo = new Map();
    const subitens = new Map();
    const principais = [];
    for (const t of dados.tarefas) {
      if (t.pai) {
        if (!subitens.has(t.pai)) subitens.set(t.pai, []);
        subitens.get(t.pai).push(t);
      } else {
        principais.push(t);
        const chave = agrupar ? modulos.valorAgrupado(t) : t.grupo;
        if (!porGrupo.has(chave)) porGrupo.set(chave, []);
        porGrupo.get(chave).push(t);
      }
    }
    const grupos = agrupar ? modulos.gruposDaVisao(principais)
      .map(([valor,nome], i) => ({ id:'v'+i, nome, valor, cor:Object.keys(CORES)[i % 6], tom:modulos.corDaOpcao(agrupar, valor),
        recolhido:ui.recolhidosVisao.has(chaveVirtual(valor)) })) : dados.grupos;
    gruposNaTela = new Map(grupos.map(g => [g.id, g]));
    const visiveis = grupos.map(g => {
      const todas = porGrupo.get(agrupar ? g.valor : g.id) || [];
      const lista = modulos.ordenar(temFiltro ? todas.filter(t => passaRamo(t, subitens)) : [...todas]);
      return {g, todas, lista};
    }).filter(({g, lista}) => !temFiltro || lista.length || ui.novos.has(g.id));

    if (temFiltro && !visiveis.length) {
      tabelaAtual.clear();
      if (!painelTabela.querySelector('.qd-vazio')) painelTabela.innerHTML = htmlVazio();
      return;
    }
    let trilho = painelTabela.querySelector('[data-rolagem]');
    if (!trilho) {
      tabelaAtual.clear();
      // "Novo grupo" fica no fim da área rolável; os grupos entram sempre antes dele
      painelTabela.innerHTML = `<div class="qd-rolagem-moldura"><div class="qd-rolagem" data-rolagem>
        <button type="button" class="qd-btn qd-btn--contorno qd-novo-grupo" data-acao="novo-grupo" data-k="novo-grupo">${ico('mais')}Adicionar novo grupo</button></div></div>`;
      trilho = painelTabela.querySelector('[data-rolagem]');
    }
    painelTabela.querySelector('.qd-novo-grupo').hidden = !!agrupar;
    const ids = new Set(visiveis.map(({g})=>g.id));
    for (const [id, item] of tabelaAtual) {
      if (!ids.has(id)) { item.no.remove(); tabelaAtual.delete(id); }
    }
    let cursor = trilho.firstElementChild;
    const modelo = document.createElement('template');
    for (const {g, lista, todas} of visiveis) {
      const pais = [], incluir = t => {
        const filhos = subitens.get(t.id);
        if (!filhos) return 0;
        pais.push(t.id);
        return filhos.reduce((n, f) => n + 1 + incluir(f), 0);
      };
      const nSub = lista.reduce((n, t) => n + incluir(t), 0);
      ramosPorGrupo.set(g.id, { lista, pais });
      const {estrutura, vazio, adicionar} = htmlGrupo(g, lista, todas, colunas, !!agrupar, nSub);
      let item = tabelaAtual.get(g.id);
      if (item?.estrutura !== estrutura) {
        modelo.innerHTML = estrutura;
        if (item?.no === cursor) cursor = cursor.nextElementSibling;
        item?.no.remove();
        item = {no:modelo.content.firstElementChild, estrutura, linhas:new Map()};
        tabelaAtual.set(g.id, item);
      }
      if (item.no !== cursor) trilho.insertBefore(item.no, cursor);
      cursor = item.no.nextElementSibling;
      const linhas = g.recolhido ? [] : lista.flatMap(t => linhasDaTarefa(t, subitens, colunas, temFiltro));
      if (!g.recolhido && vazio) linhas.push(['vazio', vazio]);
      if (!g.recolhido && adicionar) linhas.push(['adicionar', adicionar]);
      atualizarLinhas(item.no.querySelector('tbody'), item.linhas, linhas);
      const resumo = g.recolhido ? '' : htmlResumo(g, lista, colunas);
      if (item.resumo !== resumo) {
        item.no.querySelector('tfoot').innerHTML = resumo;
        item.resumo = resumo;
      }
    }
  }

  // Cada aba guarda a dimensão do Kanban e os campos visíveis de seus cartões.
  const barraKanban = document.createElement('div');
  barraKanban.className = 'kb-barra';
  barraKanban.hidden = true;
  painelKanban.before(barraKanban);

  function agrupamentosKanban() {
    const colunas = modulos.layout().colunas;
    const status = colunas.find(c => c.id === 'status') || { id: 'status', tipo: 'status', nome: 'Status' };
    const responsavel = { id: 'pessoa', tipo: 'pessoa', nome: 'Responsável' };
    return [status, ...colunas.filter(c => c.tipo === 'prioridade'), responsavel,
      ...colunas.filter(c => c.tipo === 'status' && c.id !== 'status')];
  }
  function agrupamentoKanban() {
    const campos = agrupamentosKanban();
    return campos.find(c => c.id === modulos.aba().agrupar) || campos[0];
  }
  function nomeAgrupamento(c) {
    const tipo = c.tipo === 'prioridade' ? 'Prioridade' : 'Status';
    return c.tipo === 'pessoa' || c.nome === tipo ? c.nome : `${tipo} · ${c.nome}`;
  }
  function escolherAgrupamento(b) {
    const campos = agrupamentosKanban(), atual = agrupamentoKanban();
    const itens = campos.map(c => `<button type="button" class="qd-menu-item" role="menuitemradio" aria-checked="${c.id === atual.id}" data-op="${esc(c.id)}">
      ${ico(c.tipo === 'pessoa' ? 'usuario' : 'kanban')}<span>${esc(nomeAgrupamento(c))}</span>${c.id === atual.id ? ico('check') : ''}</button>`);
    if (!campos.some(c => c.tipo === 'prioridade') && podePlanejar)
      itens.splice(1, 0, itemMenu('@nova', 'Adicionar coluna Prioridade', 'mais'));
    abrirPop(b, { rotulo: 'Agrupar por', classe: 'qd-pop--menu kb-menu', html: itens.join(''), alinhar: 'inicio',
      aoAcao: id => {
        fecharPop(true);
        if (id === '@nova') {
          const cols = modulos.layout().colunas;
          if (cols.length >= 80) return avisar('O quadro já tem 80 colunas. Remova uma para incluir Prioridade.');
          id = uid('c');
          cols.push({ id, tipo: 'prioridade', nome: 'Prioridade' });
        }
        if (id === atual.id) return;
        modulos.aba().agrupar = id;
        salvar();
        render({ foco: 'kb-grupo' });
        $('[data-rolagem-k]')?.scrollTo(0, 0);
        anunciar('Kanban agrupado por ' + nomeAgrupamento(agrupamentoKanban()));
      },
    });
  }

  function camposCartao() {
    const cols = modulos.layout().colunas;
    const itens = [{ id: '@grupo', nome: 'Grupo' }];
    for (const id of ['status', 'pessoa', 'prazo', 'crono'])
      itens.push(cols.find(c => c.id === id) || { id, tipo: id, nome: COLUNAS[id].rotulo });
    itens.push(...cols.filter(c => !Object.hasOwn(COLUNAS, c.id)), ...COLUNAS_PLANO,
      { id: 'arquivos', nome: 'Arquivos' }, { id: '@notas', nome: 'Atualizações' }, { id: '@sub', nome: 'Subitens' });
    return itens;
  }
  function padraoCartao(campos) {
    const agrupamento = agrupamentoKanban();
    return campos.filter(c => c.chave || ['prioridade', 'farol', 'pendencias'].includes(c.tipo) ||
      (c.id === 'status' && agrupamento.id !== 'status') ||
      ['@grupo', 'pessoa', 'prazo', 'cargo', 'dias', 'arquivos', '@notas', '@sub'].includes(c.id)).map(c => c.id);
  }
  /** Seletor compartilhado entre os cartões e a subtabela. */
  function personalizarCampos(b, subitens = false) {
    const aba = modulos.aba(), campos = subitens ? colunasDoPainel() : camposCartao();
    const padrao = subitens ? padraoSubitens() : padraoCartao(campos);
    const atuais = subitens ? aba.subcolunas : aba.cartao;
    const ativos = new Set(atuais ?? padrao);
    const titulo = subitens ? 'Colunas dos subitens' : 'Personalizar cartões';
    const el = abrirPop(b, { tipo: 'dialog', classe: 'kb-config', rotulo: titulo, focar: 'input[type=search]',
      html: `<form>
        <strong>${titulo}</strong>
        <p>${subitens ? 'Escolha o que aparece nos subitens desta aba. Ocultar uma coluna mantém os dados.' : 'O nome da tarefa sempre aparece. As escolhas valem para todos nesta aba.'}</p>
        <input class="qd-input" type="search" aria-label="Pesquisar campos" placeholder="Pesquisar campos">
        <div class="kb-acoes"><button type="button" data-todos>Selecionar todos</button><button type="button" data-padrao>Restaurar padrão</button></div>
        <div class="kb-campos">${campos.map(c => `<label><input type="checkbox" name="campo" value="${esc(c.id)}" ${ativos.has(c.id) ? 'checked' : ''}>${esc(c.nome)}</label>`).join('')}
          <p hidden>Nenhum campo encontrado.</p></div>
        ${subitens ? '<button type="button" class="qd-link" data-igual>Usar as colunas do item principal</button>' :
          `<label class="kb-vazios"><input type="checkbox" name="vazios" ${aba.vazios !== false ? 'checked' : ''}>Mostrar colunas vazias</label>`}
        <footer><button type="button" class="qd-btn qd-btn--sutil" data-cancelar>Cancelar</button>
        <button class="qd-btn qd-btn--primario" type="submit">Salvar</button></footer></form>` });
    const form = el.querySelector('form'), busca = form.querySelector('[type=search]');
    const caixas = [...form.querySelectorAll('[name=campo]')], todos = form.querySelector('[data-todos]');
    const visiveis = () => caixas.filter(x => !x.parentElement.hidden);
    function atualizar() {
      const lista = visiveis();
      todos.disabled = !lista.length;
      todos.textContent = lista.every(x => x.checked) ? 'Desmarcar todos' : 'Selecionar todos';
      form.querySelector('.kb-campos p').hidden = !!lista.length;
    }
    busca.oninput = () => {
      caixas.forEach(x => { x.parentElement.hidden = !normalizar(x.parentElement.textContent).includes(normalizar(busca.value)); });
      atualizar();
    };
    form.onchange = atualizar;
    todos.onclick = () => {
      const lista = visiveis(), marcar = !lista.every(x => x.checked);
      lista.forEach(x => { x.checked = marcar; });
      atualizar();
    };
    let ordem = [...ativos];
    function marcar(ids) {
      ordem = ids;
      caixas.forEach(x => { x.checked = ids.includes(x.value); });
      if (!subitens) form.elements.vazios.checked = true;
      busca.value = '';
      busca.oninput();
    }
    form.querySelector('[data-padrao]').onclick = () => marcar(padrao);
    if (subitens) form.querySelector('[data-igual]').onclick = () => marcar(ordemColunas().map(c => c.id));
    form.querySelector('[data-cancelar]').onclick = () => fecharPop(true);
    form.onsubmit = e => {
      e.preventDefault();
      const ids = new FormData(form).getAll('campo');
      if (subitens) {
        aba.subcolunas = [...new Set([...ordem, ...ids])].filter(id => ids.includes(id));
        fecharPop(false);
        salvar();
        render({ foco: b.dataset.k });
        anunciar('Colunas dos subitens atualizadas.');
        return;
      }
      aba.cartao = ids;
      if (form.elements.vazios.checked) delete aba.vazios;
      else aba.vazios = false;
      fecharPop(false);
      salvar();
      render({ foco: 'kb-campos' });
      anunciar('Cartões atualizados.');
    };
    atualizar();
  }

  function colunasKanban(c = agrupamentoKanban()) {
    if (c.id === 'status') return STATUS;
    const vazio = { id: '', rotulo: c.id === 'pessoa' ? 'Sem responsável' : c.tipo === 'prioridade' ? 'Sem prioridade' : 'Em branco',
      cor: '#e1e5f0', texto: '#394363' };
    if (c.id === 'pessoa') {
      const cores = ['#2466bd', '#8840ab', '#08776c', '#aa4b27', '#4550a8', '#a03464'];
      return [vazio, ...dados.pessoas.map((p, i) => ({ id: p.id, rotulo: p.nome, cor: cores[i % cores.length], texto: '#fff' }))];
    }
    return [vazio, ...modulos.etiquetas(c).map(([id, rotulo]) => ({ id, rotulo, ...modulos.estiloOpcao(c, id) }))];
  }
  function valorKanban(t, c) {
    return c.id === 'status' ? etiquetaStatus(t) : c.id === 'pessoa' ? t.pessoa : t.campos?.[c.id] || '';
  }
  function novaNaColuna(valor) {
    const c = agrupamentoKanban();
    if (c.id === 'status') return novaTarefa({ status: valor });
    if (c.id === 'pessoa') return novaTarefa({ pessoa: valor });
    novaTarefa({ campos: { [c.id]: valor } });
  }
  function moverCartao(id, destino) {
    const c = agrupamentoKanban(), t = tarefa(id);
    if (!t || valorKanban(t, c) === destino) return;
    if (c.id === 'status') return definirStatus(id, destino);
    const coluna = colunasKanban(c).find(s => s.id === destino);
    if (!coluna) return;
    if (c.id === 'pessoa') {
      if (!podePlanejar) return;
      // Troca o responsável principal e mantém os demais sem duplicar nomes.
      const outros = responsaveis(t).slice(1).filter(x => x !== destino);
      definirResponsaveis(t, destino ? [destino, ...outros] : []);
    } else if (destino) (t.campos ||= {})[c.id] = destino;
    else if (t.campos) delete t.campos[c.id];
    if (salvar() === false) return;
    render({ foco: `mover:${id}` });
    registrarDesfazer({ msg: `“${t.nome}” movida para ${coluna.rotulo}.` });
  }
  function menuMoverCartao(b, id) {
    const c = agrupamentoKanban(), t = tarefa(id);
    if (c.id === 'status') return abrirStatus(b, id, true);
    const opcoes = colunasKanban(c);
    const html = opcoes.map((s, i) => `<button type="button" class="qd-menu-item" role="menuitemradio" data-op="${i}" aria-checked="${s.id === valorKanban(t, c)}">
      <i style="background:${s.cor}"></i><span>${esc(s.rotulo)}</span>${s.id === valorKanban(t, c) ? ico('check') : ''}</button>`).join('');
    abrirPop(b, { classe: 'qd-pop--menu kb-menu', rotulo: 'Mover para outra coluna', html,
      aoAcao: i => { fecharPop(true); moverCartao(id, opcoes[i].id); } });
  }

  // Limites da dimensão atual de cada Kanban, inclusive das abas que não estão abertas.
  function limitesAtivos() {
    return modulos.layout().abas.filter(a => a.tipo === 'kanban' && a.limites?.[a.agrupar || 'status']);
  }
  function contarCartoes(lista, campo) {
    const totais = new Map();
    for (const t of lista) {
      const valor = valorKanban(t, { id: campo });
      totais.set(valor, (totais.get(valor) || 0) + 1);
    }
    return totais;
  }
  function verificarLimites() {
    if (!foto?.quadro) return '';
    for (const a of limitesAtivos()) {
      const campo = a.agrupar || 'status', limites = a.limites[campo];
      const antes = contarCartoes(foto.quadro.tarefas, campo), depois = contarCartoes(dados.tarefas, campo);
      for (const [valor, n] of Object.entries(limites)) {
        if ((depois.get(valor) || 0) <= Math.max(n, antes.get(valor) || 0)) continue;
        const c = agrupamentosKanban().find(c => c.id === campo);
        const nome = c && colunasKanban(c).find(s => s.id === valor)?.rotulo;
        return `“${nome || a.nome}” atingiu o limite de ${plural(n, 'cartão', 'cartões')}. Libere espaço ou ajuste o limite em “${a.nome}”.`;
      }
    }
    return '';
  }

  function editarLimite(b, c, s) {
    const aba = modulos.aba(), atual = aba.limites?.[c.id]?.[s.id];
    const total = contarCartoes(dados.tarefas, c.id).get(s.id) || 0;
    const el = abrirPop(b, { tipo: 'dialog', classe: 'kb-config', rotulo: 'Limite de cartões', focar: 'input',
      html: `<form><strong>Limite de cartões · ${esc(s.rotulo)}</strong>
        <p>${plural(total, 'cartão nesta coluna', 'cartões nesta coluna')}, incluindo subitens e cartões ocultos por filtros.</p>
        <label class="kb-max">Máximo de cartões
          <input type="number" class="qd-input" min="1" max="99999" step="1" name="maximo" required value="${atual || ''}" placeholder="Ex. 10">
        </label>
        <p>Ao atingir o limite, a coluna bloqueia novas entradas em todo o quadro enquanto esta aba estiver agrupada por ${esc(c.nome)}. Os cartões atuais permanecem.</p>
        <footer>${atual ? '<button type="button" class="qd-link" data-retirar-limite>Remover limite</button>' : ''}
        <button type="button" class="qd-btn qd-btn--sutil" data-cancelar>Cancelar</button>
        <button type="submit" class="qd-btn qd-btn--primario">Salvar</button></footer></form>` });
    const form = el.querySelector('form');
    function aplicar(n) {
      const limites = { ...aba.limites?.[c.id] };
      if (n) limites[s.id] = n;
      else delete limites[s.id];
      aba.limites = { ...aba.limites, [c.id]: limites };
      if (!Object.keys(limites).length) delete aba.limites[c.id];
      if (!Object.keys(aba.limites).length) delete aba.limites;
      fecharPop(false);
      salvar();
      render({ foco: b.dataset.k });
      avisar(n ? `Limite de ${plural(n, 'cartão', 'cartões')} em “${s.rotulo}”.` : 'Limite removido.');
    }
    form.onsubmit = e => { e.preventDefault(); aplicar(form.elements.maximo.valueAsNumber); };
    form.querySelector('[data-cancelar]').onclick = () => fecharPop(true);
    form.querySelector('[data-retirar-limite]')?.addEventListener('click', () => aplicar(null));
  }
  function menuColunaKanban(b) {
    const c = agrupamentoKanban(), s = colunasKanban(c).find(x => x.id === b.dataset.valor);
    if (!s) return;
    const limite = modulos.aba().limites?.[c.id]?.[s.id];
    const editar = c.tipo !== 'pessoa' && modulos.layout().colunas.includes(c);
    const html = (podePlanejar ? itemMenu('nova', 'Adicionar cartão', 'mais') +
      itemMenu('limite', limite ? 'Editar limite de cartões' : 'Definir limite de cartões', 'limite') : '') +
      (editar ? itemMenu('opcoes', 'Editar opções e padrão', 'lapis') : '') +
      itemMenu('campos', 'Personalizar cartões', 'ajustes');
    abrirPop(b, { classe: 'qd-pop--menu', rotulo: 'Opções da coluna', html, aoAcao: op => {
      fecharPop(false);
      if (op === 'nova') novaNaColuna(s.id);
      if (op === 'limite') editarLimite(b, c, s);
      if (op === 'opcoes') modulos.editarEtiquetas(b, c);
      if (op === 'campos') personalizarCampos(b);
    } });
  }

  const arquivadas = () => compartilhado ? compartilhado.arquivadas() : dados.arquivadas || [];
  async function alterarArquivo(tipo, id) {
    const arquivar = tipo === 'arquivar' || tipo === 'arquivar_grupo';
    const emGrupo = tipo === 'arquivar_grupo' || id.startsWith('grupo:');
    fecharPop(false);
    if (compartilhado) {
      try { await compartilhado.alterarArquivo(tipo, id); }
      catch (erro) { avisar(erro.message || 'Não foi possível atualizar o arquivo.'); return; }
    } else {
      // A demonstração local não usa o serviço de sincronização.
      if (emGrupo && arquivar) {
        const g = grupo(id), bloco = tarefasDo(id), pos = dados.grupos.indexOf(g);
        if (!g || !bloco.length) return;
        (dados.arquivadas ||= []).unshift({ id: 'grupo:' + id, nome: g.nome, total: bloco.length, bloco, pos, grupo: g });
        dados.tarefas = dados.tarefas.filter(t => t.grupo !== id);
        dados.grupos.splice(pos, 1);
        if (!dados.grupos.length) dados.grupos.push({ id: uid('g'), nome: 'Novo grupo', cor: 'azul', recolhido: false });
      } else if (emGrupo) {
        const item = arquivadas().find(x => x.id === id);
        if (!item) return;
        dados.grupos.splice(item.pos, 0, item.grupo);
        dados.tarefas.push(...item.bloco);
        dados.arquivadas = arquivadas().filter(x => x !== item);
      } else if (arquivar) {
        const t = tarefa(id), bloco = retirarBloco(t);
        (dados.arquivadas ||= []).unshift({ id, nome: t.nome, total: bloco.length, bloco });
      } else {
        const item = arquivadas().find(x => x.id === id);
        if (!item) return;
        const principal = item.bloco.find(t => t.id === id);
        const pai = tarefa(principal.pai);
        if (!pai) delete principal.pai;
        const gid = pai?.grupo || grupo(principal.grupo)?.id || dados.grupos[0].id;
        for (const t of item.bloco) dados.tarefas.push({ ...paraDevolver(t), grupo: gid });
        dados.arquivadas = arquivadas().filter(x => x !== item);
      }
      if (salvar() === false) return;
      render();
    }
    if (emGrupo) {
      avisar(arquivar ? 'Grupo arquivado. Para restaurar, abra Grupos arquivados no menu de um grupo.' : 'Grupo restaurado.');
      return;
    }
    if (!arquivar && tarefa(id) && garantirVisivel(tarefa(id))) { salvar(); render(); }
    porChave(arquivar ? 'kb-arquivo' : `mover:${id}`)?.focus();
    avisar(arquivar ? 'Cartão arquivado. Você pode restaurá-lo em Arquivados.' : 'Cartão restaurado.');
  }
  function confirmarArquivoGrupo(b, g, total) {
    abrirPop(b, { tipo: 'dialog', classe: 'qd-pop--dialogo', rotulo: 'Arquivar grupo', focar: '[data-op="cancelar"]',
      html: `<strong>Arquivar “${esc(g.nome)}”?</strong>
        <p>O grupo inteiro vai para Grupos arquivados, incluindo subitens e linhas ocultas por filtros (${plural(total, 'linha', 'linhas')}). Você pode restaurar o grupo por esse menu.</p>
        ${dados.grupos.length === 1 ? '<p>Um novo grupo vazio ficará no quadro.</p>' : ''}
        <div class="qd-pop__acoes"><button type="button" class="qd-btn" data-op="cancelar">Cancelar</button>
        <button type="button" class="qd-btn qd-btn--primario" data-op="confirmar">Arquivar grupo</button></div>`,
      aoAcao: op => op === 'confirmar' ? alterarArquivo('arquivar_grupo', g.id) : fecharPop(true) });
  }
  function abrirArquivo(b, grupos = false) {
    const lista = arquivadas().filter(x => !!x.grupo === grupos);
    const titulo = grupos ? 'Grupos arquivados' : 'Cartões arquivados';
    const el = abrirPop(b, { tipo: 'dialog', classe: 'kb-config kb-arquivo', rotulo: titulo, focar: 'input',
      html: `<strong>${titulo} · ${lista.length}</strong>
        <input class="qd-input" type="search" placeholder="Pesquisar no arquivo" aria-label="Pesquisar no arquivo">
        <div class="kb-campos">${lista.map(item => `<div class="kb-arquivado">
          <span>${esc(item.nome)}${grupos ? `<small>${plural(item.total, 'linha', 'linhas')}</small>` : item.total > 1 ? `<small>${plural(item.total - 1, 'subitem', 'subitens')}</small>` : ''}</span>
          <button class="qd-link" type="button" data-voltar="${esc(item.id)}">Restaurar</button></div>`).join('')}
        <p ${lista.length ? 'hidden' : ''}>Nenhum ${grupos ? 'grupo' : 'cartão'} encontrado.</p></div>
        <footer><button type="button" class="qd-btn qd-btn--contorno" data-cancelar>Fechar</button></footer>` });
    const busca = el.querySelector('input');
    busca.oninput = () => {
      for (const linha of el.querySelectorAll('.kb-arquivado')) linha.hidden = !normalizar(linha.firstElementChild.textContent).includes(normalizar(busca.value));
      el.querySelector('p').hidden = !!el.querySelector('.kb-arquivado:not([hidden])');
    };
    el.querySelector('[data-cancelar]').onclick = () => fecharPop(true);
    el.addEventListener('click', e => {
      const voltar = e.target.closest('[data-voltar]');
      if (voltar) alterarArquivo('restaurar_arquivo', voltar.dataset.voltar);
    });
  }
  function confirmarSaida(b, t, arquivar) {
    const n = descendentes(t.id).length;
    const acao = arquivar ? 'Arquivar' : 'Excluir';
    const el = abrirPop(b, { tipo: 'dialog', classe: 'kb-config', rotulo: acao + ' tarefa', focar: '[data-cancelar]',
      html: `<form><strong>${acao} tarefa?</strong>
        <p>“${esc(t.nome)}”${n ? ` e ${plural(n, 'subitem', 'subitens')}` : ''} ${n ? 'sairão' : 'sairá'} do quadro em todas as visualizações.</p>
        <p>${arquivar ? 'Você poderá restaurar pelo botão Arquivados do Kanban.' : 'Ela não vai para Arquivados. Para recuperar, use Desfazer logo após a exclusão.'}</p>
        <footer><button type="button" data-cancelar class="qd-btn qd-btn--sutil">Cancelar</button>
        <button type="submit" class="qd-btn qd-btn--primario${arquivar ? '' : ' kb-perigo'}">${acao}</button></footer></form>` });
    el.querySelector('[data-cancelar]').onclick = () => fecharPop(true);
    el.querySelector('form').onsubmit = e => {
      e.preventDefault();
      fecharPop(false);
      if (arquivar) alterarArquivo('arquivar', t.id);
      else excluirTarefa(t.id, 'mover');
    };
  }
  function menuCartao(b, id) {
    const t = tarefa(id);
    if (!t) return;
    const html = itemMenu('abrir', 'Abrir tarefa', 'lapis') +
      (podePlanejar || agrupamentoKanban().id !== 'pessoa' ? itemMenu('mover', 'Mover para…', 'trocar') : '') +
      (podePlanejar ? itemMenu('duplicar', 'Duplicar', 'copiar') : '') +
      (acoesTarefa.podeRepetir ? itemMenu('repetir', t.recorrencia ? 'Mudar a repetição…' : 'Repetir tarefa…', 'calendario') : '') +
      (acoesTarefa.podeTransferir ? itemMenu('transferir', 'Outro quadro…', 'trocar') : '') +
      itemMenu('campos', 'Personalizar cartões', 'ajustes') +
      (podePlanejar ? SEP + itemMenu('arquivar', 'Arquivar', 'arquivar') + itemMenu('excluir', 'Excluir', 'lixeira', { perigo: true }) : '');
    abrirPop(b, { classe: 'qd-pop--menu', rotulo: 'Ações do cartão', html, aoAcao: op => {
      fecharPop(false);
      if (op === 'abrir') painelItem.abrir(id, painelItem.CAMPOS);
      if (op === 'mover') menuMoverCartao(b, id);
      if (op === 'duplicar') duplicarEmLote([t], true);
      if (op === 'campos') personalizarCampos(b);
      if (op === 'repetir') acoesTarefa.repetir(b, id);
      if (op === 'transferir') acoesTarefa.transferir(b, [id]);
      if (op === 'arquivar' || op === 'excluir') confirmarSaida(b, t, op === 'arquivar');
    } });
  }

  /** O menu "…" da janela da tarefa. */
  function menuPainel(b, id, { copiarLink, exportarNotas, inscritos }) {
    const t = tarefa(id);
    if (!t) return;
    const grupos = podePlanejar && !t.pai ? dados.grupos.filter((g) => g.id !== t.grupo) : [];
    const html = (raiz.classList.contains('is-leitura') ? '' : itemMenu('inscritos', 'Gerenciar inscritos', 'usuario')) + itemMenu('link', 'Copiar link da tarefa', 'elo') + itemMenu('exportar', 'Exportar atualizações para o Excel', 'exportar')
      + (grupos.length ? itemMenu('mover', 'Mover para o grupo…', 'trocar') : '')
      + (acoesTarefa.podeTransferir ? itemMenu('transferir', 'Mover ou copiar para outro quadro…', 'trocar') : '')
      + (acoesTarefa.podeRepetir ? itemMenu('repetir', t.recorrencia ? 'Mudar a repetição…' : 'Repetir tarefa…', 'calendario') : '')
      + (podePlanejar ? itemMenu('duplicar', 'Duplicar', 'copiar') + SEP + itemMenu('arquivar', 'Arquivar', 'arquivar') + itemMenu('excluir', 'Excluir', 'lixeira', { perigo: true }) : '');
    abrirPop(b, { classe: 'qd-pop--menu', rotulo: `Ações de “${t.nome}”`, html, aoAcao: async (op) => {
      fecharPop(op === 'link' || op === 'exportar');
      if (op === 'inscritos') inscritos();
      if (op === 'link') avisar((await copiarLink()) ? 'Link copiado.' : 'O navegador não deixou copiar. Copie o endereço da página: ele já é o desta tarefa.');
      if (op === 'exportar' && !exportarNotas(tarefa(id))) avisar('Esta tarefa ainda não tem atualizações.');
      if (op === 'transferir') acoesTarefa.transferir(b, [id]);
      if (op === 'repetir') acoesTarefa.repetir(b, id);
      if (op === 'duplicar') duplicarEmLote([t], true);
      if (op === 'arquivar' || op === 'excluir') confirmarSaida(b, t, op === 'arquivar');
      if (op === 'mover') abrirPop(b, { classe: 'qd-pop--menu', rotulo: 'Mover para o grupo', aoAcao: (gid) => { fecharPop(true); moverTarefa(id, gid, {}, b.dataset.k); },
        html: `<p class="qd-menu-rotulo" aria-hidden="true">Mover para o grupo</p>${grupos.map((g) => `<button type="button" role="menuitem" tabindex="-1" class="qd-menu-item" data-op="${esc(g.id)}" style="${estiloGrupo(g)}"><span class="qd-ponto" aria-hidden="true"></span><span>${esc(g.nome)}</span></button>`).join('')}` });
    } });
  }

  function detalheCartao(c, t) {
    let texto = edicao.textoCelula(c, t);
    if (texto === '' || texto == null) return '';
    const titulo = esc(c.nome + ' · ' + texto);
    if (c.tipo === 'pendencias') {
      const trava = modulos.pendencias.travando(t);
      return `<span class="kb-dado pd-cartao${trava ? ' is-trava' : ''}" title="${titulo}">${trava ? ico('cadeado') : ''}${esc(modulos.pendencias.de(t).tipo_nome)}</span>`;
    }
    if (['prioridade', 'status'].includes(c.tipo)) {
      const v = c.id === 'status' ? etiquetaStatus(t) : t.campos?.[c.id];
      const cor = modulos.corDaOpcao(c.id, v) || '#8590aa';
      return `<span class="kb-tag" title="${titulo}" style="--kb-cor:${cor}"><span class="sr-only">${esc(c.nome)} </span>${esc(texto)}</span>`;
    }
    if (c.id === 'crono')
      return `<span class="kb-crono${t.status === 'feito' ? ' feito' : !encerrada(t) && t.fim && t.fim < hoje() ? ' vencido' : ''}" title="${titulo}">${ico(t.status === 'feito' ? 'check' : 'calendario')}${esc(intervalo(t.inicio, t.fim || t.inicio))}</span>`;
    if (c.id === 'dias') texto = ehMarco(t) ? 'Marco' : plural(t.dias, 'dia útil', 'dias úteis');
    if (['hh', 'realizado'].includes(c.id)) texto += ' h';
    const cor = c.id === 'farol' ? modulos.corDaOpcao(c.id, modulos.valorCampo(t, c.id)) : '';
    return `<span class="kb-dado${cor ? ' kb-tag' : ''}" style="--kb-cor:${cor}" title="${titulo}"><small>${esc(c.nome)}</small> ${esc(texto)}</span>`;
  }
  function htmlCard(t, cfg) {
    const g = grupo(t.grupo), nome = esc(t.nome), late = atrasada(t);
    const { tem, detalhes, subitens } = cfg;
    const ps = tem.has('pessoa') ? responsaveis(t).map(pessoa).filter(Boolean) : [];
    const pessoas = ps.map(p => p.nome).join(', ');
    const chips = detalhes.map(c => detalheCartao(c, t)).join('');
    const n = subitens.get(t.id) || 0, cores = modulos.regras.cores(t), faixa = cores && Object.values(cores.celulas)[0];
    return `<li class="qd-card" data-id="${t.id}" draggable="true"${cores?.linha ? ' data-realce' : ''}${faixa ? ' data-realce-cel' : ''} style="${estiloGrupo(g)}${cores?.linha ? `;--realce:${cores.linha}` : ''}${faixa ? `;--realce-cel:${faixa}` : ''}">
      ${tem.has('@grupo') ? `<p class="qd-card__grupo"><span class="qd-card__ponto" aria-hidden="true"></span><span class="sr-only">Grupo: </span><span class="qd-card__gnome" title="${esc(g.nome)}">${esc(g.nome)}</span></p>` : ''}
      <button type="button" class="qd-card__nome" data-acao="editar-nome" data-id="${t.id}" data-k="nome:${t.id}" aria-label="Abrir tarefa ${nome}"><span data-txt>${nome}</span></button>
      ${chips ? `<div class="kb-dados">${chips}</div>` : ''}
      <div class="qd-card__meta">${tem.has('pessoa') ? `${ps[0] ? htmlAvatar(ps[0], 23) : ''}<span class="qd-card__pessoa" title="${esc(pessoas)}">${esc(pessoas || 'Sem responsável')}</span>` : ''}${tem.has('prazo') && t.prazo ? `<span class="qd-card__prazo${late ? ' is-atrasado' : ''}">${ico(late ? 'alerta' : 'calendario')}<span class="sr-only">Prazo: </span>${curta(t.prazo)}${late ? '<span class="sr-only"> (atrasado)</span>' : ''}</span>` : ''}</div>
      <div class="kb-rodape">${tem.has('@sub') && n ? `<button type="button" data-acao="editar-nome" data-id="${t.id}" class="kb-sub">${plural(n, 'subitem', 'subitens')}</button>` : ''}${tem.has('arquivos') ? btnArquivos(t) : ''}${tem.has('@notas') ? htmlConversa(t) : ''}</div>
      <button type="button" class="cfg-alca kb-alca" data-ordenar-cartao data-k="kpos:${t.id}" title="Arrastar ou usar ↑ e ↓ para reordenar" aria-label="Reordenar cartão ${nome}">${ico('alca')}</button>
      <button type="button" class="qd-ibtn qd-card__mover" data-acao="menu-card" data-id="${t.id}" data-k="mover:${t.id}" aria-haspopup="menu" aria-expanded="false" aria-label="Ações do cartão ${nome}" aria-describedby="qd-dica-card" title="Ações do cartão">${ico('pontos')}</button>
    </li>`;
  }

  function htmlCartaoEmEspera(t) {
    if (!alturasCartao.has(t.id)) alturasCartao.set(t.id, 120);
    return `<li class="qd-card" data-id="${t.id}" data-espera draggable="true" style="${estiloGrupo(grupo(t.grupo))};height:${alturasCartao.get(t.id)}px">
      <button type="button" class="qd-card__nome" data-acao="editar-nome" data-id="${t.id}" data-k="nome:${t.id}"><span data-txt>${esc(t.nome)}</span></button></li>`;
  }

  // A ordem manual existe só na aba e no agrupamento atuais. Cada cartão novo
  // conserva seu lugar na tabela até participar de uma ordenação do Kanban.
  function listaKanban() {
    const aba = modulos.aba(), campo = aba.agrupar || 'status';
    const ids = aba.ordem_cartoes?.[campo];
    let lista = dados.tarefas.slice();
    if (ids?.length) {
      const porId = new Map(lista.map(t => [t.id, t]));
      const ordenadas = ids.map(id => porId.get(id)).filter(Boolean);
      const conhecidas = new Set(ids);
      let i = 0;
      lista = lista.map(t => conhecidas.has(t.id) ? ordenadas[i++] : t);
    }
    return modulos.ordenar(lista);
  }

  function guardarOrdemCartoes(itens, id, alca = false) {
    const aba = modulos.aba(), campo = aba.agrupar || 'status';
    const nova = itens.map(el => el.dataset.id), visiveis = new Set(nova);
    const ordem = listaKanban().map(t => t.id);
    const antes = ordem.filter(chave => visiveis.has(chave));
    if (antes.length !== nova.length || antes.every((v, i) => v === nova[i])) return;
    // Substitui só as posições visíveis da coluna. Uma busca ou filtro nunca
    // traz os cartões ocultos para a frente ou para o fim da fila.
    let proximo = 0;
    const sequencia = ordem.map(chave => visiveis.has(chave) ? nova[proximo++] : chave);
    const classificada = aba.ordenar || aba.ordens?.length;
    const foco = `${alca ? 'kpos' : 'mover'}:${id}`;
    const msg = `${classificada ? 'Ordem manual aplicada. ' : ''}Cartão na posição ${nova.indexOf(id) + 1} de ${nova.length}.`;
    modulos.aplicarOrdemCartoes(aba, campo, sequencia, msg, foco);
  }

  function deslocarCartao(card, destino) {
    const itens = [...card.parentElement.children], atual = itens.indexOf(card);
    if (atual === destino || !itens[destino]) return;
    itens.splice(atual, 1);
    itens.splice(destino, 0, card);
    guardarOrdemCartoes(itens, card.dataset.id);
  }

  function htmlKanban() {
    cartaoCheio = null;
    const lista = listaKanban().filter(passa), aba = modulos.aba(), c = agrupamentoKanban();
    const nArquivo = arquivadas().filter(x => !x.grupo).length;
    const campos = camposCartao(), tem = new Set(aba.cartao || padraoCartao(campos));
    const especiais = ['@grupo', 'pessoa', 'prazo', 'arquivos', '@notas', '@sub'];
    const cfg = { tem, detalhes: campos.filter(x => tem.has(x.id) && !especiais.includes(x.id)),
      mover: c.id !== 'pessoa' || podePlanejar, subitens: new Map() };
    if (tem.has('@sub')) for (const t of dados.tarefas) if (t.pai)
      cfg.subitens.set(t.pai, (cfg.subitens.get(t.pai) || 0) + 1);
    const todas = colunasKanban(c), porColuna = new Map(todas.map(s => [s.id, []]));
    for (const t of lista) {
      const valor = valorKanban(t, c);
      (porColuna.get(valor) || porColuna.get('') || porColuna.get('nao')).push(t);
    }
    const exibidas = todas.filter(s => aba.vazios !== false || porColuna.get(s.id).length);
    barraKanban.innerHTML = `<button type="button" class="qd-btn qd-btn--sutil kb-grupo" data-acao="kb-grupo" data-k="kb-grupo" aria-haspopup="menu">${ico('kanban')}<span>Agrupar por</span> <b>${esc(nomeAgrupamento(c))}</b>${ico('seta')}</button>
      <span class="kb-contagem">${plural(lista.length, 'cartão', 'cartões')}${c.id === 'pessoa' ? ' · Por responsável principal' : ''}</span>
      ${podePlanejar ? `<button type="button" class="qd-btn qd-btn--sutil kb-arquivos" data-acao="kb-arquivo" data-k="kb-arquivo" aria-haspopup="dialog" aria-label="Cartões arquivados" title="Cartões arquivados">${ico('arquivar')}<span>Arquivados${nArquivo ? ' · ' + nArquivo : ''}</span></button>` : ''}
      <button type="button" class="qd-btn qd-btn--sutil" data-acao="kb-campos" data-k="kb-campos" aria-haspopup="dialog">${ico('ajustes')}Personalizar cartões</button>`;
    if (filtrando() && !lista.length) return htmlVazio();
    if (!exibidas.length) return '<p class="kb-vazio">Crie uma tarefa ou ative “Mostrar colunas vazias” em Personalizar cartões.</p>';
    cartaoCheio = lista.length > POUCAS ? (id) => htmlCard(tarefa(id), cfg) : null;
    const htmlCartao = cartaoCheio ? htmlCartaoEmEspera : (t) => htmlCard(t, cfg);
    const editavel = c.tipo !== 'pessoa' && modulos.layout().colunas.includes(c);
    const totais = contarCartoes(dados.tarefas, c.id);
    const colunas = exibidas.map((s, i) => {
      const cards = porColuna.get(s.id);
      const limite = aba.limites?.[c.id]?.[s.id], total = totais.get(s.id) || 0;
      const classe = total > limite ? ' excedido' : total === limite ? ' cheio' : '';
      const dica = limite ? `${total} de ${limite} cartões no total. ${cards.length} visíveis.` : plural(cards.length, 'cartão', 'cartões');
      return `<div class="qd-coluna" role="group" aria-labelledby="qd-kc-${i}" data-drop-status="${esc(s.id)}" style="${estiloStatus(s)}">
        <div class="qd-coluna__cab">
          ${editavel && s.id ? `<button type="button" data-ordenar-etiqueta class="cfg-alca" data-k="kordem:${esc(s.id)}" title="Arrastar ou usar as setas para mover" aria-label="Mover coluna ${esc(s.rotulo)}">${ico('alca')}</button>` : ''}
          <h4 class="qd-coluna__titulo" title="${esc(s.rotulo)}" id="qd-kc-${i}">${esc(s.rotulo)}</h4>
          <span class="qd-coluna__qtd${limite ? ' kb-ocupacao' + classe : ''}" title="${esc(dica)}" aria-label="${esc(dica)}">${limite ? `${total}/${limite}` : cards.length}</span>
          <button type="button" class="qd-ibtn" data-acao="menu-coluna-k" aria-haspopup="menu" data-valor="${esc(s.id)}" data-k="kcfg:${esc(s.id)}" aria-label="Opções da coluna ${esc(s.rotulo)}" title="Opções da coluna">${ico('pontos')}</button>
          ${podePlanejar ? `<button type="button" class="qd-ibtn" data-acao="nova-tarefa-status" data-status="${esc(s.id)}" title="Criar tarefa em ${esc(s.rotulo)}" aria-label="Criar tarefa em ${esc(s.rotulo)}">${ico('mais')}</button>` : ''}
        </div>
        ${limite ? `<div class="kb-medidor${classe}" title="${esc(dica)}"><i style="width:${Math.min(100, 100 * total / limite)}%"></i></div>` : ''}
        <ul class="qd-coluna__lista">${cards.map((t) => htmlCartao(t)).join('') || `<li class="qd-coluna__vazia">${cfg.mover ? 'Solte um cartão aqui' : 'Sem tarefas'}</li>`}</ul>
        ${podePlanejar ? `<button type="button" class="qd-coluna__add" data-acao="nova-tarefa-status" data-status="${esc(s.id)}" data-k="kadd:${esc(s.id)}" aria-label="Nova tarefa em ${esc(s.rotulo)}">${ico('mais')}Nova tarefa</button>` : ''}
      </div>`;
    });
    return `<div class="qd-kanban" data-rolagem-k>${colunas.join('')}</div>`;
  }

  // ---------------------------------------------------------------- renderização
  const painelAtual = () => ({ tabela: painelTabela, kanban: painelKanban }[modulos.aba().tipo] || painelModular);
  const focarPainel = () => painelAtual().focus({ preventScroll: true });

  function renderTitulo() {
    modulos.navegacaoDemo();
    if (tituloPagina) {
      tituloPagina.textContent = dados.titulo;
      document.title = `${dados.titulo} · Órbita`;
      const atalho = document.querySelector('[data-titulo-quadro]');
      if (atalho) atalho.textContent = dados.titulo;
    }
    const b = $('.qd-titulo-btn');
    if (!b) return;
    b.textContent = dados.titulo;
    b.setAttribute('aria-label', `${dados.titulo}, editar título do quadro`);
  }

  function renderEquipe() {
    const ps = dados.pessoas;
    equipe.innerHTML = `<span class="avatar-stack" role="img" aria-label="Equipe do quadro: ${esc(ps.map((p) => p.nome).join(', '))}">${ps.slice(0, 5).map((p) => htmlAvatar(p, 30)).join('')}</span><span class="qd-equipe__txt" aria-hidden="true">${plural(ps.length, 'pessoa', 'pessoas')}</span>`;
    if (compartilhado) equipe.insertAdjacentHTML('afterbegin','<button class="qd-btn qd-btn--contorno" data-mod="registro">Registro</button>');
  }

  function preencherPessoas() {
    const atual = selPessoa.value;
    const eu = document.querySelector('[data-quadro][data-pessoa]')?.dataset.pessoa;
    selPessoa.innerHTML = `<option value="">Todas as pessoas</option>${dados.pessoas.map((p) => `<option value="${esc(p.id)}">${esc(p.nome)}${eu === p.id ? " (eu)" : ""}</option>`).join('')}<option value="-">Sem responsável</option>`;
    selPessoa.value = atual === '-' || dados.pessoas.some((p) => p.id === atual) ? atual : '';
  }

  function sincronizarFiltros() {
    campoBusca.value = ui.busca;
    selPessoa.value = ui.pessoa;
    selStatus.value = ui.status;
    [campoBusca, selPessoa, selStatus].forEach((el) => el.classList.toggle('is-ativo', !!el.value));
  }

  function renderInfo() {
    if (!filtrando()) { info.hidden = true; info.innerHTML = ''; return; }
    const n = dados.tarefas.filter(passa).length;
    const minhas = modulos.regras.minhas(), faixa = minhas ? modulos.andamento.faixaMinha() : '';
    info.hidden = false;
    if (faixa && minhas.so && !ui.busca && !ui.pessoa && !ui.status && !modulos.ajustes('filtros')) { info.innerHTML = faixa; return; }
    info.innerHTML = `${faixa}<span>Mostrando <strong>${n}</strong> de ${plural(dados.tarefas.length, 'tarefa', 'tarefas')}</span><button type="button" class="qd-link" data-acao="limpar-filtros" data-k="limpar-info">Limpar filtros</button>`;
  }

  const linkPainel = document.querySelector('[data-painel-quadro]');
  const linkQuadro = document.querySelector('[data-titulo-quadro]')?.closest('a');
  function sincronizarAbas() {
    modulos.abas();
    if (linkPainel && linkQuadro) {
      const noPainel = modulos.aba().tipo === 'painel';
      (noPainel ? linkQuadro : linkPainel).removeAttribute('aria-current');
      (noPainel ? linkPainel : linkQuadro).setAttribute('aria-current', 'page');
    }
    $$('.qd-abas [role="tab"]').forEach((a) => {
      const sel = a.dataset.visao === ui.visao;
      a.setAttribute('aria-selected', String(sel));
      a.tabIndex = sel ? 0 : -1;
    });
  }

  /** Onde estão as áreas roláveis das visualizações. No Gantt a conta parte da linha de hoje:
      se o período crescer, as datas na tela ficam paradas. Na primeira vez, ele abre em hoje,
      e a semana do calendário também, quando não cabe na tela. */
  const hojeNa = (el) => $('.qm-g-hoje, .qc-dia.is-hoje', el)?.offsetLeft || 0;
  const lerRolagens = () => new Map($$('[data-rolagem-m]', painelModular).map((el) => [el.dataset.rolagemM, [el.scrollLeft - hojeNa(el), el.scrollTop]]));
  function devolverRolagens(antes) {
    for (const el of $$('[data-rolagem-m]', painelModular)) {
      const x = hojeNa(el), [dx, y] = antes.get(el.dataset.rolagemM) || [x && -el.clientWidth / 4, 0];
      el.scrollLeft = x + dx;
      el.scrollTop = y;
    }
  }

  /** Re-renderiza a visão atual a partir do estado. Mantém o foco no controle
      equivalente (data-k) e a rolagem horizontal; op.foco força o alvo. */
  function render(op = {}) {
    renderPendente = false;
    const ativo = document.activeElement;
    const ativoDentro = !!ativo && ativo !== document.body && raiz.contains(ativo);
    const explicito = 'foco' in op;
    const chave = explicito ? op.foco : ativoDentro ? ativo.getAttribute('data-k') : null;
    // cursor de um campo de texto focado (ex.: rascunho em "+ Adicionar tarefa")
    const cursor = ativoDentro && ativo.matches('input.qd-add') ? [ativo.selectionStart, ativo.selectionEnd] : null;
    const rol = $('[data-rolagem]');
    const rolX = rol ? rol.scrollLeft : 0;
    const kan = $('[data-rolagem-k]');
    const kanX = kan ? kan.scrollLeft : 0;
    const alturasKanban = new Map($$('.qd-coluna__lista', painelKanban).map(el => [el.parentElement.dataset.dropStatus, el.scrollTop]));
    const rolagens = lerRolagens();

    const statusColuna = modulos.layout().colunas.find(c => c.id === 'status') || { tipo: 'status' };
    for (const s of STATUS) if (s.extra) delete ST[s.id];
    STATUS.length = 0;
    for (const [id, nome] of modulos.etiquetas(statusColuna)) {
      if (!Object.hasOwn(ST, id)) {
        if (!/^e_[a-zA-Z0-9_-]{1,38}$/.test(id)) continue;
        ST[id] = { id, extra: true };
      }
      STATUS.push(ST[id]);
      Object.assign(ST[id], { rotulo: nome, concluido: modulos.categoria(statusColuna, id) === 'feito' },
        modulos.estiloOpcao(statusColuna, id));
    }
    if (ui.status && !Object.hasOwn(ST, ui.status)) ui.status = '';
    selStatus.replaceChildren(new Option('Todos os status', ''), ...STATUS.map(s => new Option(s.rotulo, s.id)));
    selStatus.value = ui.status;
    sincronizarAbas();
    conferirNovos();
    const tipo = modulos.aba().tipo;
    const central = $('.cc-abrir');
    if (central) central.hidden = tipo !== 'tabela';
    $$('[data-tabela]').forEach((b) => {
      b.hidden = tipo !== 'tabela' && !(tipo === 'kanban' && ['filtros', 'ordenar'].includes(b.dataset.mod));
      const n = modulos.ajustes(b.dataset.mod);
      b.classList.toggle('is-ativo', n > 0);
      if (n) b.dataset.n = n; else delete b.dataset.n;
    });
    const avancado = $('[data-mod="avancado"]');
    if (avancado) {
      avancado.hidden = ['doc', 'formulario'].includes(tipo);
      const filtro = modulos.regras.atual();
      avancado.classList.toggle('is-ativo', !!filtro);
      avancado.title = filtro?.daVisao ? 'Filtro salvo nesta visualização' : 'Filtros avançados';
      avancado.querySelector('span').textContent = filtro ? `Avançado · ${filtro.regras.length}` : 'Avançado';
    }
    const realce = $('[data-mod="realce"]');
    if (realce) {
      realce.hidden = !['tabela', 'kanban'].includes(tipo);
      realce.classList.toggle('is-ativo', !!modulos.aba().realce?.length);
    }
    if (tipo === 'tabela') {
      atualizarTabela();
      painelKanban.innerHTML = '';
    } else if (tipo === 'kanban') {
      for (const li of $$('.qd-card:not([data-espera])', painelKanban)) alturasCartao.set(li.dataset.id, li.offsetHeight);
      painelKanban.innerHTML = htmlKanban();
      painelTabela.replaceChildren();
      tabelaAtual.clear();
    } else {
      painelKanban.innerHTML = painelTabela.innerHTML = '';
      tabelaAtual.clear();
      painelModular.innerHTML = modulos.vista();
    }
    if (tipo === 'tabela' || tipo === 'kanban') painelModular.replaceChildren();
    painelTabela.hidden = tipo !== 'tabela';
    painelKanban.hidden = barraKanban.hidden = tipo !== 'kanban';
    painelModular.hidden = painelTabela === painelAtual() || painelKanban === painelAtual();
    painelAtual().setAttribute('aria-labelledby', `qd-aba-${ui.visao}`);
    const rol2 = $('[data-rolagem]');
    if (rol2) rol2.scrollLeft = rolX;
    const kan2 = $('[data-rolagem-k]');
    if (kan2) {
      kan2.scrollLeft = kanX;
      for (const el of $$('.qd-coluna__lista', kan2)) el.scrollTop = alturasKanban.get(el.parentElement.dataset.dropStatus) || 0;
    }
    devolverRolagens(rolagens);
    if (tipo === 'tabela') desenharVisiveis(); else linhasNaTela.clear();
    if (tipo === 'kanban') desenharCartoes(); else cartaoCheio = null;
    if (painelModular === painelAtual()) modulos.vistaDesenhada();
    renderInfo();
    painelItem.repintar();
    modulos.andamento.repintar();

    let alvo = porChave(chave);
    if (!alvo && op.reserva) for (const k of op.reserva) { alvo = porChave(k); if (alvo) break; }
    if (alvo) {
      if (alvo !== document.activeElement) alvo.focus({ preventScroll: !explicito });
      if (cursor && alvo.matches('input.qd-add') && !explicito) { try { alvo.setSelectionRange(cursor[0], cursor[1]); } catch (_) { /* ignora */ } }
    } else if ((!document.activeElement || document.activeElement === document.body) && (ativoDentro || (explicito && op.foco))) focarPainel();

    // popover aberto cujo gatilho foi recriado: liga-o ao gatilho novo
    if (pop && !pop.gatilho.isConnected) {
      const g = porChave(pop.chave);
      if (g) {
        pop.gatilho = g;
        g.setAttribute('aria-expanded', 'true');
        g.setAttribute('aria-controls', 'qd-pop');
        posicionar();
      } else fecharPop(false);
    }
    atualizarRolagem();
    sincronizarSelecao();
    aplicarPresenca();
  }

  /* Re-render adiado: espera terminar o gesto em curso (clique, toque, arraste) e a
     edição inline aberta, para não trocar o elemento sob o ponteiro nem fechar o editor. */
  let renderPendente = false;
  let ponteiroBaixo = false;
  function agendarRender() {
    renderPendente = true;
    setTimeout(talvezRender, 0);
  }
  function talvezRender() {
    if (!renderPendente || ponteiroBaixo || arrastando || raiz.querySelector('.qd-edit')) return;
    render();
  }
  document.addEventListener('pointerdown', () => { ponteiroBaixo = true; }, true);
  const soltouPonteiro = () => { ponteiroBaixo = false; setTimeout(talvezRender, 0); };
  document.addEventListener('pointerup', soltouPonteiro, true);
  document.addEventListener('pointercancel', soltouPonteiro, true);
  window.addEventListener('blur', soltouPonteiro); // botão solto fora da janela
  mqEstreito.addEventListener('change', agendarRender);

  // sombras que indicam rolagem horizontal da tabela (borda direita e coluna fixa)
  function atualizarRolagem() {
    const rol = $('[data-rolagem]');
    if (!rol) return;
    const resto = rol.scrollWidth - rol.clientWidth - rol.scrollLeft;
    rol.classList.toggle('is-rolada', rol.scrollLeft > 1);
    if (rol.parentElement) rol.parentElement.classList.toggle('is-mais', resto > 1);
  }

  // ---------------------------------------------------------------- fotografia do quadro
  /* A cada gravação o quadro é comparado com a fotografia anterior. Daí saem o desfazer das
     edições e a edição em lote, sem que cada editor precise saber de um ou do outro.
     Campos que só fazem sentido juntos (datas, status e conclusão, grupo e nível) andam juntos. */
  let foto = null;
  function retratar(t) {
    const r = {
      nome: t.nome, prazo: t.prazo || '', avanco: t.avanco ?? '', peso: t.peso ?? '', hh: t.hh ?? '',
      status: JSON.stringify([t.status, t.conclusao || '', t.campos?.status || '']),
      datas: JSON.stringify([t.inicio || '', t.fim || '', Boolean(t.marco), t.dias ?? '']),
      lugar: JSON.stringify([t.grupo, t.pai || '']),
      pessoas: JSON.stringify(responsaveis(t)), recorrencia: t.recorrencia ? JSON.stringify(t.recorrencia) : '',
    };
    for (const [k, v] of Object.entries(t.campos || {})) if (v && k !== 'status') r[`campos.${k}`] = v;
    return r;
  }
  function devolver(t, chave, v) {
    const por = (campo, x) => { if (x === '' || x === false) delete t[campo]; else t[campo] = x; };
    if (chave === 'nome' || chave === 'prazo') t[chave] = v;
    else if (chave === 'status') {
      const [st, dia, etiqueta] = JSON.parse(v);
      t.status = st;
      por('conclusao', dia);
      if (etiqueta) (t.campos ||= {}).status = etiqueta;
      else if (t.campos) delete t.campos.status;
    }
    else if (chave === 'datas') { const [i, f, marco, dias] = JSON.parse(v); t.inicio = i; t.fim = f; por('marco', marco); por('dias', dias); }
    else if (chave === 'lugar') { const [g, pai] = JSON.parse(v); t.grupo = g; por('pai', pai); }
    else if (chave === 'pessoas') definirResponsaveis(t, JSON.parse(v).filter(pessoa));
    else if (chave === 'recorrencia') por(chave, v && JSON.parse(v));
    else if (chave.startsWith('campos.')) (t.campos ||= {})[chave.slice(7)] = v;
    else por(chave, v);
  }
  const fotografar = () => ({
    quadro: limitesAtivos().length ? structuredClone(dados) : null,
    itens: new Map(dados.tarefas.map((t) => [t.id, retratar(t)])),
    colunas: modulos.layout().colunas.map((c) => ({ id: c.id, tipo: c.tipo, opcoes: [...(c.opcoes || [])], regras: JSON.stringify([c.extras, c.concluidos]) })),
  });
  function diferencas(antes, depois) {
    const campos = [];
    for (const [id, novo] of depois.itens) {
      const velho = antes.itens.get(id);
      if (!velho) continue;
      for (const chave of new Set([...Object.keys(velho), ...Object.keys(novo)])) {
        const a = velho[chave] ?? '', d = novo[chave] ?? '';
        if (a !== d) campos.push({ id, chave, antes: a, depois: d });
      }
    }
    const ordem = [...antes.itens.keys()].filter((id) => depois.itens.has(id));
    const ordemNova = [...depois.itens.keys()].filter((id) => antes.itens.has(id));
    return {
      campos,
      criadas: [...depois.itens.keys()].filter((id) => !antes.itens.has(id)),
      excluidas: antes.itens.size > ordem.length,
      ordem: ordem.some((id, i) => id !== ordemNova[i]) ? ordem : null,
    };
  }
  /** Criar, excluir ou converter colunas e renomear opções também mexe em tarefas, mas não é preencher uma célula. */
  const colunasMudaram = (a, b) => a.colunas.length !== b.colunas.length || a.colunas.some((c, i) => {
    const nova = b.colunas[i];
    return nova.id !== c.id || nova.tipo !== c.tipo || nova.regras !== c.regras || c.opcoes.some((o) => !nova.opcoes.includes(o));
  });
  const colunaDoCampo = (chave) => {
    const id = { datas: 'crono', pessoas: 'pessoa' }[chave] || chave.replace(/^campos\./, '');
    return modulos.layout().colunas.find((c) => c.id === id)?.nome || { nome: 'Nome', lugar: 'Posição' }[chave] || 'Campo';
  };

  /** Com várias tarefas marcadas, mudar uma célula de uma delas muda todas. Devolve o texto do aviso. */
  function replicarNaSelecao() {
    if (desfazendo || !foto || ui.selecionados.size < 2 || modulos.aba().tipo !== 'tabela' || $('.qi-drawer[open]')) return '';
    const agora = fotografar();
    const m = diferencas(foto, agora);
    const id = m.campos[0]?.id;
    if (!id || !ui.selecionados.has(id) || m.criadas.length || m.excluidas || m.campos.some((c) => c.id !== id)) return '';
    if (colunasMudaram(foto, agora)) return '';
    const datas = m.campos.find((c) => c.chave === 'datas');
    if (datas && JSON.parse(datas.antes)[2] !== JSON.parse(datas.depois)[2]) return ''; // converter em marco vale só para ela
    const origem = tarefa(id);
    const mudaram = selecionadas().filter((t) => {
      if (t === origem) return false;
      const antes = JSON.stringify(retratar(t));
      for (const c of m.campos) copiarCampo(origem, t, c);
      return JSON.stringify(retratar(t)) !== antes;
    });
    return mudaram.length ? `${colunaDoCampo(m.campos[0].chave)}: ${mudaram.length + 1} tarefas selecionadas alteradas.` : '';
  }
  /** Leva o valor que acabou de mudar em `origem` para t, quando t aceita esse valor. */
  function copiarCampo(origem, t, { chave, antes }) {
    const igualar = (campo) => { if (origem[campo] === undefined) delete t[campo]; else t[campo] = origem[campo]; };
    const pacote = modulos.temSubitens(t);
    if (chave === 'status') {
      const [codigo, , apelido] = JSON.parse(antes);
      if ((apelido || codigo) === etiquetaStatus(origem)) { if (t.status === 'feito') igualar('conclusao'); }
      else if (etiquetaStatus(t) !== etiquetaStatus(origem)) aplicarStatus(t, etiquetaStatus(origem));
    } else if (chave === 'datas') {
      if (!datasDosSubitens(t)) { t.inicio = ehMarco(t) ? origem.fim : origem.inicio; t.fim = origem.fim; }
    } else if (chave === 'pessoas') {
      // entra e sai quem entrou e saiu, sem apagar os outros responsáveis de cada tarefa
      const velhos = JSON.parse(antes), novos = responsaveis(origem);
      const lista = responsaveis(t).filter((p) => novos.includes(p) || !velhos.includes(p));
      definirResponsaveis(t, novos.length ? [...new Set([...lista, ...novos.filter((p) => !velhos.includes(p))])].slice(0, MAX_RESPONSAVEIS) : []);
    } else if (chave === 'avanco') {
      if (!pacote && !encerrada(t) && !modulos.ligadoDe(t)) igualar('avanco');
    } else if (chave === 'hh') {
      if (!pacote && !ehMarco(t)) igualar('hh');
    } else if (chave === 'peso' || chave === 'prazo') igualar(chave);
    else if (chave.startsWith('campos.')) {
      // cada tarefa tem o seu tempo e os seus votos: estes dois não se copiam para as outras marcadas
      if (['cronometro', 'votacao'].includes(modulos.coluna(chave.slice(7))?.tipo)) return;
      (t.campos ||= {})[chave.slice(7)] = origem.campos?.[chave.slice(7)] || '';
    }
  }

  // ---------------------------------------------------------------- desfazer
  /* Pilha de ações reversíveis. As exclusões sabem se desfazer sozinhas (reinserem só o que
     saiu); as edições voltam campo a campo pela fotografia, sem mexer no que outra pessoa
     mudou depois. O aviso some depois de alguns segundos, mas Ctrl+Z continua valendo
     enquanto a página estiver aberta (sem limite de tempo para quem navega pelo teclado). */
  const pilha = [];
  const MAX_PILHA = 30;
  let automatica = null; // desfazer da gravação em curso, ainda sem aviso na tela
  let desfazendo = false;
  function empilhar(entrada) {
    pilha.push(entrada);
    if (pilha.length > MAX_PILHA) pilha.shift();
  }
  function registrarEdicao() {
    const antes = foto;
    foto = fotografar();
    automatica = null;
    if (!antes || desfazendo) return;
    const m = diferencas(antes, foto);
    if (m.excluidas || colunasMudaram(antes, foto) || !(m.campos.length || m.criadas.length || m.ordem)) return; // exclusões e colunas têm o próprio desfazer
    // com um subitem datado, o servidor troca as datas dos pacotes acima dele: guarda as que eles tinham
    const mexidas = [...m.criadas, ...m.campos.filter((c) => ['datas', 'lugar'].includes(c.chave)).map((c) => c.id)];
    m.pacotes = [...new Set(mexidas.flatMap((id) => ancestrais(tarefa(id)).map((p) => p.id)))]
      .filter((id) => antes.itens.has(id)).map((id) => [id, antes.itens.get(id)]);
    const esta = { manter: true, msg: '', lote: -1, desfazer: () => reverterEdicao(m) };
    empilhar(esta);
    automatica = esta;
    queueMicrotask(() => {
      if (automatica !== esta) return;
      automatica = null;
      if (!toast.hidden && !toastDesfazer.hidden) esconderToast(); // o botão do aviso já não vale para o último passo
    });
  }
  const FOCO_DO_CAMPO = { nome: 'nome', status: 'status', datas: 'crono', prazo: 'prazo', pessoas: 'pessoa', lugar: 'alca' };
  /** O que identifica o valor: a data de conclusão e a duração podem ter sido completadas pelo servidor. */
  const essencial = (chave, v) => (v && chave === 'status' ? JSON.parse(v)[0] : v && chave === 'datas' ? JSON.parse(v).slice(0, 3).join() : v);
  function reverterEdicao({ campos, criadas, ordem, pacotes }) {
    const voltas = [];
    const colunas = new Set(modulos.layout().colunas.map((c) => `campos.${c.id}`));
    for (const { id, chave, antes, depois } of campos) {
      const t = tarefa(id);
      if (chave.startsWith('campos.') && !colunas.has(chave)) continue; // a coluna foi excluída depois
      if (!t || essencial(chave, retratar(t)[chave] ?? '') !== essencial(chave, depois)) continue; // mudou de novo: fica o mais recente
      if (chave === 'lugar') {
        const [g, pai] = JSON.parse(antes);
        if (!grupo(g) || (pai && (!tarefa(pai) || descendentes(id).some((x) => x.id === pai)
          || ancestrais(tarefa(pai)).length + 1 + altura(id) > MAX_NIVEIS))) continue;
      }
      devolver(t, chave, antes);
      voltas.push({ id, chave });
    }
    // tarefas criadas nesse passo saem, a menos que já tenham conteúdo de outras pessoas
    const novas = new Set(criadas);
    const saem = new Set(criadas.filter((id) => {
      const t = tarefa(id);
      return t && !(t.conversa || []).some((n) => n.tipo === 'nota') && !t.referencias?.length
        && !arquivos?.rotulo(id, t.nome).quantidade && descendentes(id).every((f) => novas.has(f.id));
    }));
    dados.tarefas = dados.tarefas.filter((t) => !saem.has(t.id));
    modulos.recalcularArvore();
    for (const [id, tinha] of pacotes) {
      const p = tarefa(id);
      if (!p || datasDosSubitens(p)) continue; // outros subitens ainda dizem as datas dele
      if (p.prazo && p.prazo === p.fim) devolver(p, 'prazo', tinha.prazo);
      devolver(p, 'datas', tinha.datas);
    }
    if (ordem) {
      const lugar = new Map(ordem.map((id, i) => [id, i]));
      let ultimo = -1;
      const posicao = new Map(dados.tarefas.map((t) => {
        if (lugar.has(t.id)) ultimo = lugar.get(t.id);
        return [t.id, lugar.has(t.id) ? ultimo : ultimo + 0.5]; // quem chegou depois continua junto da vizinha
      }));
      dados.tarefas.sort((a, b) => posicao.get(a.id) - posicao.get(b.id));
    }
    for (const t of dados.tarefas) if (t.pai) t.grupo = ancestrais(t).pop()?.grupo || t.grupo; // subitem acompanha o grupo da principal
    if (!voltas.length && !saem.size && !ordem) return { msg: 'nada mudou, porque o conteúdo foi alterado depois' };
    if (!voltas.length) return { msg: saem.size ? plural(saem.size, 'tarefa retirada', 'tarefas retiradas') : 'ordem anterior restaurada' };
    const { id, chave } = voltas[0];
    const quantas = new Set(voltas.map((v) => v.id)).size;
    return {
      foco: `${FOCO_DO_CAMPO[chave] || `campo:${chave.replace(/^campos\./, '')}`}:${id}`,
      msg: quantas > 1 ? `${quantas} tarefas voltaram ao valor anterior`
        : voltas.length > 1 ? `${voltas.length} células de “${tarefa(id).nome}” voltaram ao valor anterior`
        : `${colunaDoCampo(chave)} de “${tarefa(id).nome}” voltou ao valor anterior`,
    };
  }
  /** Cópia de uma tarefa excluída, só com os responsáveis que ainda estão na equipe. */
  function paraDevolver(t) {
    const volta = clonar(t);
    definirResponsaveis(volta, responsaveis(volta).filter(pessoa));
    return volta;
  }
  let lote = 0; // ações feitas com o mesmo aviso aberto
  let toastTimer = 0;
  function armarToast() {
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toast.contains(document.activeElement) || toast.matches(':hover')) armarToast();
      else esconderToast();
    }, toastDesfazer.hidden ? 6000 : 10000);
  }
  const toastDesfazer = $('[data-acao="desfazer"]', toast);
  function mostrarToast(msg, reversivel = true) {
    toastMsg.textContent = msg;
    toastDesfazer.hidden = !reversivel;
    // o painel da tarefa é modal: o aviso precisa estar dentro dele para aparecer
    const casa = $('.qi-drawer[open]') || raiz;
    if (toast.parentElement !== casa) casa.append(toast);
    toast.hidden = false;
    armarToast();
  }
  raiz.addEventListener('close', (e) => { if (e.target === toast.parentElement) raiz.append(toast); }, true);
  /** Explica na tela por que um clique não mudou nada (ou o que ficou de fora). */
  function avisar(msg) {
    mostrarToast(msg, false);
    anunciar(msg);
  }
  /** Mostra o aviso com "Desfazer". Sem `desfazer` próprio, vale o da gravação que acabou de acontecer. */
  function registrarDesfazer(acao) {
    const daEdicao = automatica && pilha[pilha.length - 1] === automatica ? pilha.pop() : null;
    automatica = null;
    if (!acao.desfazer && !daEdicao) { avisar(acao.msg); return; }
    if (toast.hidden || toastDesfazer.hidden) lote += 1;
    empilhar(acao.desfazer ? { ...acao, lote } : { ...daEdicao, msg: acao.msg, lote });
    mostrarToast(acao.msg);
    anunciar(`${acao.msg} Para reverter, use Desfazer ou Ctrl+Z.`);
  }
  function esconderToast() {
    clearTimeout(toastTimer);
    const tinhaFoco = toast.contains(document.activeElement);
    toast.hidden = true;
    if (tinhaFoco) focarPainel();
  }
  function desfazer() {
    const acao = pilha.pop();
    if (!acao) { anunciar('Não há nada para desfazer'); return; }
    if (acao.remoto) {
      esconderToast();
      acao.remoto().then((msg) => avisar(msg), (erro) => avisar(erro.message));
      return;
    }
    const aberto = !toast.hidden && !toastDesfazer.hidden;
    desfazendo = true;
    const r = acao.desfazer() || {};
    const resultado = salvar();
    desfazendo = false;
    if (resultado === false) { pilha.push(acao); return; }
    preencherPessoas();
    renderTitulo();
    renderEquipe();
    // a ação anterior do mesmo lote continua à mão no aviso
    const anterior = pilha[pilha.length - 1];
    const seguir = aberto && anterior && anterior.msg && anterior.lote === acao.lote;
    if (seguir) mostrarToast(anterior.msg);
    else mostrarToast(`Desfeito: ${r.msg || 'ação revertida'}.`, false);
    render({ foco: r.foco || null, reserva: r.reserva });
    anunciar(`Desfeito: ${r.msg || 'ação revertida'}.${seguir ? ` Ainda dá para desfazer: ${anterior.msg}` : ''}`);
  }

  // ---------------------------------------------------------------- popovers
  let pop = null;
  const SEP = '<div role="separator" class="qd-menu-sep"></div>';
  const itemMenu = (op, texto, icone, { desativado = false, perigo = false } = {}) =>
    `<button type="button" role="menuitem" tabindex="-1" class="qd-menu-item${perigo ? ' is-perigo' : ''}" data-op="${esc(op)}"${desativado ? ' aria-disabled="true"' : ''}>${ico(icone)}<span>${esc(texto)}</span></button>`;

  /** Item que abre um submenu ao lado (no celular, logo abaixo dele). */
  const submenu = (texto, icone, itens) =>
    `<div class="qd-submenu" role="none"><button type="button" role="menuitem" tabindex="-1" class="qd-menu-item" data-sub aria-haspopup="menu" aria-expanded="false">${ico(icone)}<span>${esc(texto)}</span>${ico('seta', 'qd-submenu__seta')}</button><div class="qd-sub" role="menu" aria-label="${esc(texto)}" hidden>${itens.join('')}</div></div>`;
  const subEmLinha = window.matchMedia('(max-width: 640px)');
  function abrirSubmenu(b, focar) {
    if (!b?.isConnected) return;
    fecharSubmenus(b.closest('.qd-pop'), b);
    const sub = b.nextElementSibling;
    b.setAttribute('aria-expanded', 'true');
    sub.hidden = false;
    if (!subEmLinha.matches) {
      const r = b.getBoundingClientRect(), fora = b.closest('.qd-pop').getBoundingClientRect(), vw = document.documentElement.clientWidth;
      const x = fora.right + sub.offsetWidth + 4 <= vw ? fora.right - 2 : Math.max(8, fora.left - sub.offsetWidth + 2);
      sub.style.left = `${Math.round(x)}px`;
      sub.style.top = `${Math.round(Math.max(8, Math.min(r.top - 8, window.innerHeight - sub.offsetHeight - 8)))}px`;
    }
    if (focar) sub.querySelector('[role^="menuitem"]')?.focus({ preventScroll: true });
  }
  function fecharSubmenus(el, menos) {
    for (const b of $$('[data-sub][aria-expanded="true"]', el)) if (b !== menos) {
      b.setAttribute('aria-expanded', 'false');
      b.nextElementSibling.hidden = true;
    }
  }
  /** Com o mouse, abre ao passar por cima; a pequena espera deixa cruzar outros itens na diagonal até o submenu. */
  function ligarSubmenus(el) {
    let espera = 0;
    el.addEventListener('pointerover', (e) => {
      if (e.pointerType !== 'mouse' || subEmLinha.matches) return;
      const item = e.target.closest('.qd-menu-item');
      clearTimeout(espera);
      if (e.target.closest('.qd-sub') || !item) return;
      const aberto = el.querySelector('[data-sub][aria-expanded="true"]');
      if (item !== aberto) espera = setTimeout(() => {
        if (pop?.el !== el) return;
        if ('sub' in item.dataset) abrirSubmenu(item); else fecharSubmenus(el);
      }, aberto ? 220 : 90);
    });
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-sub]');
      if (!b) return;
      clearTimeout(espera);
      const mouse = e.detail > 0 && !subEmLinha.matches && window.matchMedia('(hover: hover)').matches; // já abriu ao passar por cima
      if (b.getAttribute('aria-expanded') === 'true' && !mouse) fecharSubmenus(el); else abrirSubmenu(b, !e.detail);
    });
    el.addEventListener('scroll', () => { if (!subEmLinha.matches) fecharSubmenus(el); });
  }

  function posicionar() {
    if (!pop || !pop.gatilho.isConnected) return;
    const { el, gatilho } = pop;
    const r = gatilho.getBoundingClientRect();
    const base = el.closest('.qi-drawer')?.getBoundingClientRect() || raiz.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let x = pop.alinhar === 'inicio' ? r.left - 4 : r.left + r.width / 2 - w / 2;
    x = Math.max(8, Math.min(x, vw - w - 8));
    let y = r.bottom + 6;
    if (y + h > window.innerHeight - 8 && r.top - h - 6 > 8) y = r.top - h - 6;
    el.style.left = `${Math.round(x - base.left)}px`;
    y = Math.max(8, Math.min(y, window.innerHeight - h - 8));
    el.style.top = `${Math.round(y - base.top)}px`;
  }

  function abrirPop(gatilho, { html, tipo = 'menu', rotulo = '', rotuloId = '', classe = '', aoAcao, focar = '', alinhar = 'centro' }) {
    fecharPop(false);
    const el = document.createElement('div');
    el.className = `qd-pop ${classe}`.trim();
    el.id = 'qd-pop';
    el.setAttribute('role', tipo);
    if (rotuloId) el.setAttribute('aria-labelledby', rotuloId);
    else if (rotulo) el.setAttribute('aria-label', rotulo);
    el.tabIndex = -1;
    // diálogos: sentinelas nas pontas prendem o Tab e o Shift+Tab, inclusive a partir
    // de um segmento do campo de data ou do rádio marcado (o teclado não sai do diálogo)
    el.innerHTML = tipo === 'dialog'
      ? `<span class="qd-guarda" tabindex="0" data-guarda="inicio"></span>${html}<span class="qd-guarda" tabindex="0" data-guarda="fim"></span>`
      : html;
    (gatilho.closest('.qi-drawer') || raiz).appendChild(el);
    if (tipo === 'dialog') {
      el.addEventListener('focusin', (e) => {
        const lado = e.target.dataset && e.target.dataset.guarda;
        if (!lado) return;
        const foc = tabulaveis(el);
        const alvo = lado === 'inicio' ? foc[foc.length - 1] : foc[0];
        (alvo || el).focus();
      });
    }
    gatilho.setAttribute('aria-expanded', 'true');
    gatilho.setAttribute('aria-controls', 'qd-pop');
    pop = { el, gatilho, chave: gatilho.getAttribute('data-k'), tipo, alinhar };
    posicionar();
    // quando a lista chega do servidor a janela cresce: se passar do fim da tela, volta a caber
    new ResizeObserver(() => { if (pop?.el === el && el.getBoundingClientRect().bottom > window.innerHeight - 8) posicionar(); }).observe(el);
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-op]');
      if (!b || b.disabled || b.getAttribute('aria-disabled') === 'true') return;
      e.stopPropagation();
      if (aoAcao) aoAcao(b.dataset.op, b, el);
    });
    el.addEventListener('keydown', teclaPop);
    if (el.querySelector('[data-sub]')) ligarSubmenus(el);
    const alvo = (focar && el.querySelector(focar))
      || el.querySelector('[role^="menuitem"][aria-checked="true"]')
      || el.querySelector('[role^="menuitem"]:not([aria-disabled="true"])')
      || el.querySelector('input, select, button')
      || el;
    alvo.focus({ preventScroll: true });
    return el;
  }

  /** Elementos que o Tab visita dentro do popover (um só rádio por grupo). */
  function tabulaveis(el) {
    return $$('input, select, button, [tabindex]', el).filter((x) => {
      if (x.disabled || x.tabIndex < 0 || x.dataset.guarda || x.offsetParent === null) return false;
      if (x.type === 'radio') {
        const marcado = el.querySelector(`input[type="radio"][name="${CSS.escape(x.name)}"]:checked`);
        return marcado ? marcado === x : el.querySelector(`input[type="radio"][name="${CSS.escape(x.name)}"]`) === x;
      }
      return true;
    });
  }

  function fecharPop(devolverFoco) {
    if (!pop) return;
    const { el, gatilho, chave } = pop;
    pop = null;
    el.remove();
    const g = gatilho.isConnected ? gatilho : porChave(chave);
    if (!g) return;
    g.setAttribute('aria-expanded', 'false');
    g.removeAttribute('aria-controls');
    if (devolverFoco) g.focus({ preventScroll: true });
  }

  function teclaPop(e) {
    if (!pop) return;
    const sub = e.target.closest('.qd-sub'), dono = sub?.previousElementSibling;
    if (sub ? ['Escape', 'ArrowLeft'].includes(e.key) : e.key === 'ArrowLeft' && e.target.matches('[data-sub]')) {
      e.preventDefault(); e.stopPropagation(); fecharSubmenus(pop.el); dono?.focus(); return;
    }
    if (e.key === 'ArrowRight' && e.target.matches('[data-sub]')) { e.preventDefault(); abrirSubmenu(e.target, true); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fecharPop(true); return; }
    if (pop.tipo === 'menu') {
      const itens = $$('[role^="menuitem"]', pop.el).filter((x) => x.offsetParent !== null && x.closest('.qd-sub') === sub); // a busca esconde itens
      const i = itens.indexOf(document.activeElement);
      let n = null;
      if (e.key === 'ArrowDown') n = (i + 1) % itens.length;
      else if (e.key === 'ArrowUp') n = (i - 1 + itens.length) % itens.length;
      else if (e.key === 'Home') n = 0;
      else if (e.key === 'End') n = itens.length - 1;
      else if (e.key === 'Tab') { fecharPop(true); return; } // o Tab segue a partir do gatilho
      if (n !== null && itens[n]) { e.preventDefault(); itens[n].focus(); }
    }
    // diálogos: o Tab é preso pelas sentinelas (.qd-guarda)
  }

  // clique fora fecha e devolve o foco ao gatilho (se o clique não levou o foco a outro controle)
  document.addEventListener('pointerdown', (e) => {
    if (!pop || pop.el.contains(e.target) || pop.gatilho.contains(e.target)) return;
    const { gatilho, chave } = pop;
    fecharPop(false);
    setTimeout(() => {
      const a = document.activeElement;
      if (!a || a === document.body) {
        const g = gatilho.isConnected ? gatilho : porChave(chave);
        if (g) g.focus({ preventScroll: true });
      }
    }, 0);
  }, true);
  document.addEventListener('focusin', (e) => {
    if (pop && !pop.el.contains(e.target) && e.target !== pop.gatilho) fecharPop(false);
  });
  window.addEventListener('resize', posicionar);
  raiz.addEventListener('scroll', (e) => { if (pop && !pop.el.contains(e.target)) posicionar(); }, true);

  // ---- status
  function abrirStatus(gatilho, id, kanban) {
    const t = tarefa(id);
    if (!t) return;
    const coluna=modulos.layout().colunas.find(c=>c.id==='status');
    const html = STATUS.map((s) => `<button type="button" role="menuitemradio" tabindex="-1" aria-checked="${s.id === etiquetaStatus(t)}" class="qd-op-status" style="${estiloStatus(s)}" data-op="${s.id}"${s.concluido ? ' title="Conta como concluído"' : ''}>${esc(s.rotulo)}${ico('check', 'qd-check')}</button>`).join('');
    const sugestao = t.status === 'nao' && t.inicio && t.inicio <= hoje() && t.fim >= hoje() ? 'andamento' : '';
    const atalho = sugestao ? itemMenu('sugerido:'+sugestao, 'Sugerir '+ST[sugestao].rotulo.toLowerCase()+' pelo cronograma', 'calendario') : '';
    abrirPop(gatilho, {
      html: html+atalho+(coluna?itemMenu('etiquetas','Editar etiquetas','lapis'):''),
      rotulo: kanban ? `Mover “${t.nome}” para a coluna` : `Status de “${t.nome}”`,
      classe: 'qd-pop--status',
      aoAcao: (op) => { if(op==='etiquetas')return modulos.editarEtiquetas(gatilho,coluna); fecharPop(true); definirStatus(id, op.replace(/^sugerido:/,'')); },
    });
  }

  /** Cancelar um pacote cancela o que ainda está aberto dentro dele; os outros status valem só para a própria tarefa. */
  function aplicarStatus(t, etiqueta, coluna = modulos.layout().colunas.find(c => c.id === 'status') || {}) {
    const st = modulos.categoria(coluna, etiqueta);
    if (etiqueta !== st) (t.campos ||= {}).status = etiqueta;
    else if (t.campos) delete t.campos.status;
    // nos quadros da equipe quem registra a data de conclusão é o servidor
    if (st !== 'feito') delete t.conclusao;
    else if (!compartilhado) t.conclusao ||= hoje();
    t.status = st;
    if (st === 'cancelado') descendentes(t.id).filter((x) => !encerrada(x)).forEach((x) => { x.status = st; if (x.campos) delete x.campos.status; });
  }

  function definirStatus(id, st) {
    const t = tarefa(id);
    if (!t || !ST[st]) return;
    const mudou = etiquetaStatus(t) !== st;
    if (mudou && st === 'cancelado' && descendentes(id).some((x) => !encerrada(x))) { statusEmLote([t], st); return; } // com desfazer
    aplicarStatus(t, st);
    if (mudou && salvar() === false) return;
    render({ foco: modulos.aba().tipo === 'kanban' && !$('.qi-drawer[open]') ? `mover:${id}` : `status:${id}` });
    anunciar(mudou ? `Status alterado para ${ST[st].rotulo}` : `Status mantido: ${ST[st].rotulo}`);
  }

  // ---- responsável
  function abrirPessoa(gatilho, id) {
    const t = tarefa(id);
    if (!t) return;
    const atuais = responsaveis(t);
    // escolhidos viram etiquetas com "×"; a lista abaixo só oferece quem ainda não está
    const chips = atuais.map(pessoa).filter(Boolean).map((p) =>
      `<button type="button" role="menuitem" tabindex="-1" class="qd-chip-pessoa" data-op="rem:${esc(p.id)}" aria-label="Remover ${esc(p.nome)}">${htmlAvatar(p, 22)}<span>${esc(p.nome)}</span><span aria-hidden="true">×</span></button>`).join('');
    const livres = dados.pessoas.filter((p) => !atuais.includes(p.id));
    const cheio = atuais.length >= MAX_RESPONSAVEIS;
    const itens = livres.map((p) => `<button type="button" role="menuitem" tabindex="-1" class="qd-menu-item" data-op="add:${esc(p.id)}" data-nome="${esc(normalizar(p.nome))}"${cheio ? ' aria-disabled="true"' : ''}>${htmlAvatar(p, 26)}<span>${esc(p.nome)}${p.sem_acesso ? '<small class="qd-pessoa-sem-acesso">Sem acesso</small>' : ''}</span></button>`).join('');
    const nenhum = atuais.length ? `${SEP}<button type="button" role="menuitem" tabindex="-1" class="qd-menu-item" data-op="-">${ico('lixeira')}<span>Remover todos</span></button>` : '';
    const cadastro = document.getElementById('qd-compartilhado');
    const adicionar = cadastro?.dataset.criarResponsavel
      ? `${SEP}<button type="button" role="menuitem" tabindex="-1" class="qd-menu-item" data-op="criar">${ico('mais')}<span>Criar pessoa sem e-mail</span></button>` : '';
    const el = abrirPop(gatilho, {
      html: `${chips ? `<div class="qd-chips-pessoas">${chips}</div>` : ''}<input type="search" class="qd-pessoa-busca" placeholder="Procurar nomes" aria-label="Procurar pessoas">
        <p class="qd-menu-rotulo" aria-hidden="true">${livres.length ? 'Pessoas sugeridas' : 'Toda a equipe já está na tarefa'}</p><div data-livres>${itens}</div>${adicionar}${nenhum}`,
      rotulo: `Responsáveis por “${t.nome}”`,
      classe: 'qd-pop--menu qd-pop--pessoas',
      focar: '.qd-pessoa-busca',
      aoAcao: (op) => {
        if (op === 'criar') {
          abrirCadastroPessoa(gatilho, id, cadastro, el.querySelector('input').value, cheio);
          return;
        }
        const lista = op === '-' ? [] : op.startsWith('rem:') ? atuais.filter((x) => x !== op.slice(4)) : [...atuais, op.slice(4)];
        definirPessoas(id, lista);
        // o seletor continua aberto para escolher mais de uma pessoa
        const novo = porChave(`pessoa:${id}`);
        if (novo && op !== '-') abrirPessoa(novo, id);
        else fecharPop(true);
      },
    });
    const busca = el.querySelector('.qd-pessoa-busca');
    busca.addEventListener('input', () => {
      const q = normalizar(busca.value);
      el.querySelectorAll('[data-livres] [data-nome]').forEach((b) => { b.hidden = !b.dataset.nome.includes(q); });
    });
    busca.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); el.querySelector('[data-livres] [data-nome]:not([hidden])')?.click(); }
    });
  }

  function abrirCadastroPessoa(gatilho, id, cadastro, nome, cheio) {
    const el = abrirPop(gatilho, {
      tipo: 'dialog',
      rotuloId: 'qd-nova-pessoa-titulo',
      classe: 'qd-pop--pessoas',
      focar: '[name="nome"]',
      html: `<form class="qd-cadastro-pessoa">
        <h3 id="qd-nova-pessoa-titulo">Criar pessoa sem e-mail</h3>
        <label>Nome <input class="qd-pessoa-busca" name="nome" maxlength="60" value="${esc(nome.slice(0, 60))}" required></label>
        <p>${cheio ? 'A tarefa atingiu o limite de responsáveis. O nome ficará disponível para outras tarefas.' : 'A pessoa será atribuída à tarefa e ficará disponível para a equipe.'}</p>
        <p data-erro role="alert" hidden></p>
        <div><button type="button" class="qd-btn qd-btn--contorno" data-op="voltar">Voltar</button>
        <button type="submit" class="qd-btn qd-btn--primario">${cheio ? 'Criar pessoa' : 'Criar e atribuir'}</button></div>
      </form>`,
      aoAcao: () => abrirPessoa(gatilho, id),
    });
    const form = el.querySelector('form');
    const botao = form.querySelector('[type="submit"]');
    const erro = form.querySelector('[data-erro]');
    form.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      if (botao.disabled) return;
      botao.disabled = true;
      erro.hidden = true;
      try {
        const resposta = await fetch(cadastro.dataset.criarResponsavel, {
          method: 'POST',
          headers: { Accept: 'application/json', 'X-CSRFToken': cadastro.querySelector('[name="csrfmiddlewaretoken"]').value },
          body: new FormData(form),
          signal: AbortSignal.timeout(12000),
        });
        const nova = resposta.headers.get('Content-Type')?.includes('application/json') ? await resposta.json() : null;
        if (resposta.status !== 201 || !nova?.id) throw new Error(nova?.erro || 'Não foi possível criar a pessoa.');
        if (!pessoa(nova.id)) dados.pessoas.push(nova);
        dados.pessoas.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
        preencherPessoas();
        renderEquipe();
        if (pop?.el === el) fecharPop(true);
        const item = tarefa(id);
        if (item && responsaveis(item).length < MAX_RESPONSAVEIS) {
          definirPessoas(id, [...responsaveis(item), nova.id]);
        } else {
          anunciar(`${nova.nome} está disponível como responsável`);
        }
      } catch (falha) {
        erro.textContent = falha.name === 'TimeoutError' || falha instanceof TypeError
          ? 'Não foi possível confirmar a criação. Confira a lista antes de tentar novamente.' : falha.message;
        erro.hidden = false;
        if (!el.isConnected) anunciar(erro.textContent);
      } finally {
        botao.disabled = false;
      }
    });
  }

  function definirPessoas(id, lista) {
    const t = tarefa(id);
    if (!t) return;
    const antes = responsaveis(t);
    definirResponsaveis(t, lista);
    salvar();
    render({ foco: `pessoa:${id}` });
    const entrou = lista.find((x) => !antes.includes(x));
    const saiu = antes.find((x) => !lista.includes(x));
    anunciar(!lista.length ? 'Responsáveis removidos'
      : entrou ? `${pessoa(entrou)?.nome} adicionado aos responsáveis`
      : saiu ? `${pessoa(saiu)?.nome} removido dos responsáveis` : 'Responsáveis atualizados');
  }

  // ---- datas (cronograma e prazo)
  /** Dia de trabalho da equipe: nem fim de semana, nem feriado cadastrado. */
  const diaUtil = (dia) => !window.orbitaDatas.fimDeSemana(dia) && !(plano.estado.dados?.feriados || []).some((f) => f.inicio <= dia && dia <= f.fim);
  function abrirCrono(b,id) {
    const t=tarefa(id);
    if (ehMarco(t)) window.calendarioItem(b,t.fim,null,a=>definirCrono(id,a,a),abrirPop,fecharPop,'','Data do marco');
    else window.calendarioItem(b,t.inicio,t.fim,(a,f)=>definirCrono(id,a,f),abrirPop,fecharPop,t.dias&&{dias:t.dias,util:diaUtil});
  }
  function definirCrono(id, inicio, fim) {
    const t = tarefa(id);
    if (!t) return;
    const anterior = t.fim;
    t.inicio = inicio;
    t.fim = fim;
    salvar();
    render({ foco: `crono:${id}` });
    anunciar(inicio ? `Cronograma definido: ${longa(inicio)} a ${longa(fim)}` : 'Datas do cronograma removidas');
    if (anterior && anterior !== fim && !encerrada(t)) modulos.pedirMotivo(porChave(`crono:${id}`), t);
  }

  /** Datas mudadas arrastando no Calendário ou no Gantt: valem só para a tarefa arrastada, com o Desfazer à mão. */
  function mudarDatas(id, { campos, ...datas }, foco) {
    const t = tarefa(id);
    if (!t) return;
    const previsao = t.fim;
    Object.assign(t, datas);
    if (campos) Object.assign(t.campos ||= {}, campos);
    const [i, f] = campos ? Object.values(campos)[0].split('/') : 'prazo' in datas ? [datas.prazo] : [datas.inicio, datas.fim];
    salvar();
    render({ foco });
    registrarDesfazer({ msg: i ? `${t.nome}: ${intervalo(i, f || i)}.` : `${t.nome} ficou sem data.` });
    if ('fim' in datas && previsao && previsao !== t.fim && !encerrada(t)) modulos.pedirMotivo(porChave(foco), t);
  }

  function abrirPrazo(b,id) {
    window.calendarioItem(b,tarefa(id).prazo,null,a=>definirPrazo(id,a),abrirPop,fecharPop,tarefa(id).fim);
  }
  function definirPrazo(id, prazo) {
    const t = tarefa(id);
    if (!t) return;
    t.prazo = prazo;
    salvar();
    render({ foco: `prazo:${id}` });
    anunciar(prazo ? `Prazo definido para ${longa(prazo)}` : 'Prazo removido');
  }

  // ---- menu da tarefa (alternativa de teclado ao arrastar)
  function abrirMenuTarefa(gatilho, id) {
    const t = tarefa(id);
    if (!t) return;
    const irmas = tarefasDo(t.grupo).filter(item => item.pai === t.pai && passa(item)); // só as visíveis: a mesma ordem que se vê
    const i = irmas.indexOf(t);
    const outros = t.pai ? [] : dados.grupos.filter((g) => g.id !== t.grupo);
    let html = itemMenu('renomear', 'Editar nome', 'lapis')
      + itemMenu('cima', 'Mover para cima', 'subir', { desativado: i <= 0 })
      + itemMenu('baixo', 'Mover para baixo', 'descer', { desativado: i >= irmas.length - 1 });
    if (outros.length) {
      html += `${SEP}<div role="group" aria-labelledby="qd-pop-grupos"><p class="qd-menu-rotulo" id="qd-pop-grupos">Mover para o grupo</p>${outros
        .map((g) => `<button type="button" role="menuitem" tabindex="-1" class="qd-menu-item" data-op="grupo:${esc(g.id)}" style="${estiloGrupo(g)}" aria-label="Mover para o grupo ${esc(g.nome)}"><span class="qd-ponto" aria-hidden="true"></span><span>${esc(g.nome)}</span></button>`)
        .join('')}</div>`;
    }
    const nivel = ancestrais(t).length + 1;
    if (podePlanejar && nivel < MAX_NIVEIS) html += itemMenu('subitem', 'Adicionar subitem', 'mais');
    if (nivel < MAX_NIVEIS && modulos.podeEtapas(t)) html += itemMenu('etapas', 'Adicionar etapas de um molde…', 'grupo');
    if (podePlanejar && i > 0) html += itemMenu('rebaixar', `Colocar dentro de “${irmas[i - 1].nome}”`, 'seta', { desativado: nivel + altura(id) > MAX_NIVEIS });
    if (podePlanejar && t.pai) html += itemMenu('promover', 'Subir um nível', 'subir');
    if (podePlanejar && !modulos.temSubitens(t)) html += itemMenu('marco', t.marco ? 'Converter em tarefa' : 'Converter em marco', 'calendario');
    if (compartilhado && modulos.pendencias) html += itemMenu('pendencias', 'Pendências…', 'cadeado');
    if (acoesTarefa.podeRepetir) html += itemMenu('repetir', t.recorrencia ? 'Mudar a repetição…' : 'Repetir tarefa…', 'calendario');
    if (acoesTarefa.podeTransferir) html += itemMenu('transferir', 'Mover ou copiar para outro quadro…', 'trocar');
    if (podePlanejar) html += SEP + itemMenu('excluir', 'Excluir tarefa', 'lixeira', { perigo: true });
    abrirPop(gatilho, {
      html,
      rotulo: `Ações de “${t.nome}”`,
      classe: 'qd-pop--menu',
      alinhar: 'inicio',
      aoAcao: (op) => {
        fecharPop(false);
        if (op === 'subitem') abrirSubitens(id, true);
        else if (op === 'etapas') modulos.etapas.criar(t);
        else if (op === 'pendencias') modulos.pendencias.abrir(t);
        else if (op === 'renomear') { const b = porChave(`nome:${id}`); if (b) editarNome(b, id); }
        else if (op === 'cima' || op === 'baixo') moverRelativo(id, op === 'cima' ? -1 : 1);
        else if (op.startsWith('grupo:')) moverTarefa(id, op.slice(6), {}, `alca:${id}`);
        else if (op === 'rebaixar') mudarNivel(id, irmas[i - 1]);
        else if (op === 'promover') mudarNivel(id, tarefa(tarefa(t.pai)?.pai), tarefa(t.pai));
        else if (op === 'marco') alternarMarco(id);
        else if (op === 'repetir') acoesTarefa.repetir(gatilho, id);
        else if (op === 'transferir') acoesTarefa.transferir(gatilho, [id]);
        else if (op === 'excluir') excluirTarefa(id, 'alca');
      },
    });
  }

  /** Marco: duração zero, uma data só, sem horas nem dias úteis. */
  function alternarMarco(id) {
    const t = tarefa(id);
    if (!t || !podePlanejar) return;
    if (t.marco) delete t.marco;
    else {
      t.marco = true;
      t.inicio = t.fim = t.fim || t.prazo || '';
      delete t.hh;
      delete t.dias;
    }
    salvar();
    render({ foco: `alca:${id}` });
    registrarDesfazer({ msg: t.marco ? `“${t.nome}” agora é um marco.` : `“${t.nome}” agora é uma tarefa.` });
  }

  // ---- seta ao lado de "Criar tarefa": as outras formas de criar
  const importador = window.criarImportador?.({ raiz, esc, ico, dados: () => dados, modulos, anunciar, normalizar, plural });
  const exportador = window.criarExportador({
    raiz, esc, ico, dados: () => dados, modulos, edicao: () => edicao, tarefa, anunciar, avisar, plural, dataValida: (s) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s),
    filtrando, passaRamo, ordemColunas, todasColunas: colunasDoPainel, corDeGrupo: (g) => g.tom || corGrupo(g).cor,
    corDoStatus: (t) => modulos.estiloOpcao(modulos.coluna('status') || { id: 'status', tipo: 'status' }, etiquetaStatus(t)),
  });
  const projetoNovo = podePlanejar && plano.disponivel && document.getElementById('qd-compartilhado')?.dataset.projetoNovo
    ? window.criarProjetoNovo?.({ raiz, esc, dados: () => dados, ui, plano, hoje, avisar, registrarDesfazer, mostrarLinha: (id) => linhaDe(id)?.scrollIntoView({ block: 'center' }) }) : null;
  const fecharOpcoes = (b) => b.closest('.orb-acoes-quadro')?.removeAttribute('open');
  function abrirMenuCriar(gatilho) {
    const html = itemMenu('tarefa', 'Nova tarefa', 'mais')
      + (projetoNovo ? itemMenu('projeto', 'Novo projeto com etapas', 'documento') : '')
      + itemMenu('grupo', 'Novo grupo de tarefas', 'grupo')
      + (importador ? itemMenu('importar', 'Importar Excel ou CSV', 'subir') : '');
    abrirPop(gatilho, {
      html,
      rotulo: 'Criar',
      classe: 'qd-pop--menu',
      alinhar: 'inicio',
      aoAcao: (op) => {
        fecharPop(false);
        if (op === 'importar') importador.abrir();
        else if (op === 'projeto') projetoNovo.abrir();
        else if (op === 'grupo') {
          if (modulos.aba().tipo !== 'tabela') trocarVisao('tabela');
          novoGrupo();
        } else novaTarefa();
      },
    });
  }

  // ---- menu do grupo
  function abrirMenuGrupo(gatilho, gid) {
    const g = grupoNaTela(gid);
    if (!g) return;
    const virtual = g.valor !== undefined, unico = dados.grupos.length <= 1;
    const recolher = [...gruposNaTela.values()].some((x) => !x.recolhido);
    const { lista, pais } = ramosPorGrupo.get(gid);
    const marcadas = lista.length && lista.every(t => ui.selecionados.has(t.id));
    const pos = dados.grupos.indexOf(g), total = tarefasDo(gid).length;
    const somente = modulos.aba().contar_itens;
    let html = itemMenu('recolher', g.recolhido ? 'Expandir grupo' : 'Recolher grupo', 'seta')
      + (gruposNaTela.size > 1 ? itemMenu('recolher-todos', recolher ? 'Recolher todos os grupos' : 'Expandir todos os grupos', 'seta') : '')
      + (lista.length ? itemMenu('selecionar', (marcadas ? 'Desmarcar' : 'Selecionar') + ` ${plural(lista.length, 'item', 'itens')}${filtrando() ? ' à vista' : ''}`, 'check') : '')
      + (pais.length ? itemMenu('abrir-sub', 'Expandir todos os subitens', 'grupo') + itemMenu('fechar-sub', 'Recolher todos os subitens', 'grupo') : '')
      + itemMenu('contagem', somente ? 'Contar itens e subitens' : 'Contar só itens principais', 'soma');
    if (podePlanejar && !virtual) {
      html += SEP + itemMenu('adicionar', 'Adicionar tarefa', 'mais')
        + itemMenu('novo-grupo', 'Adicionar grupo abaixo', 'grupo')
        + submenu('Duplicar grupo', 'copiar', [itemMenu('copia', 'Com tarefas e subitens', 'copiar'), itemMenu('estrutura', 'Apenas o grupo', 'grupo')]);
      if (!unico) html += submenu('Mover grupo', 'trocar', [
        itemMenu('inicio', 'Para o início', 'subir', { desativado: !pos }),
        itemMenu('acima', 'Uma posição acima', 'subir', { desativado: !pos }),
        itemMenu('abaixo', 'Uma posição abaixo', 'descer', { desativado: pos === dados.grupos.length - 1 }),
        itemMenu('fim', 'Para o fim', 'descer', { desativado: pos === dados.grupos.length - 1 })]);
    }
    if (!virtual) {
      html += SEP + itemMenu('renomear', 'Renomear grupo', 'lapis')
        + submenu('Alterar cor do grupo', 'galeria', Object.entries(CORES).map(([chave, cor]) =>
          `<button class="qd-menu-item" type="button" role="menuitemradio" aria-checked="${g.cor === chave}" tabindex="-1" data-op="cor:${chave}"><i class="qd-amostra" style="background:${cor.cor}"></i><span>${chave[0].toUpperCase() + chave.slice(1)}</span>${g.cor === chave ? ico('check') : ''}</button>`))
        + itemMenu('exportar', 'Exportar grupo para Excel', 'exportar');
    }
    if (podePlanejar) {
      html += SEP;
      if (arquivadas().some(item => item.grupo)) html += itemMenu('arquivo', 'Grupos arquivados', 'arquivar');
      if (!virtual && total) html += itemMenu('arquivar', 'Arquivar grupo…', 'arquivar');
    }
    if (!virtual && (podePlanejar || !total))
      html += itemMenu('excluir', unico ? 'Excluir grupo (é o único)' : 'Excluir grupo…', 'lixeira', { desativado: unico, perigo: true });
    abrirPop(gatilho, {
      html,
      rotulo: `Opções do grupo ${g.nome}`,
      classe: 'qd-pop--menu qd-menu-grupo',
      alinhar: 'inicio',
      aoAcao: (op) => {
        if (op === 'arquivo') return abrirArquivo(gatilho, true);
        if (op === 'arquivar') return confirmarArquivoGrupo(gatilho, g, total);
        if (op === 'excluir') { pedirExcluirGrupo(gatilho, gid); return; }
        fecharPop(false);
        if (op === 'selecionar') {
          marcar(lista.map(t => t.id), !marcadas);
          ultimaMarcada = null;
          render();
          return;
        }
        if (op === 'abrir-sub' || op === 'fechar-sub') {
          const abrir = op === 'abrir-sub';
          if (abrir && g.recolhido) dobrar([g], false);
          for (const id of pais) {
            ui.expandidos[abrir ? 'add' : 'delete'](id);
            ui.recolhidosFiltro[abrir ? 'delete' : 'add'](id);
          }
          render({ foco: `gmenu:${gid}` });
          return;
        }
        if (op === 'novo-grupo') return novoGrupo(g);
        if (op === 'copia' || op === 'estrutura') return duplicarGrupo(g, op === 'copia');
        const destinos = { inicio: 0, acima: pos - 1, abaixo: pos + 1, fim: dados.grupos.length - 1 };
        if (Object.hasOwn(destinos, op) || op.startsWith('cor:') || op === 'contagem') {
          if (op === 'contagem') {
            if (somente) delete modulos.aba().contar_itens;
            else modulos.aba().contar_itens = true;
          } else if (op.startsWith('cor:')) g.cor = op.slice(4);
          else dados.grupos.splice(destinos[op], 0, dados.grupos.splice(pos, 1)[0]);
          salvar();
          render({ foco: `gmenu:${gid}` });
          porChave(`gmenu:${gid}`)?.scrollIntoView({ block:'nearest', inline:'nearest' });
          return;
        }
        if (op === 'renomear') { const b = porChave(`gnome:${gid}`); if (b) editarGrupo(b, gid); }
        else if (op === 'recolher') alternarGrupo(gid, `gmenu:${gid}`);
        else if (op === 'recolher-todos') {
          dobrar([...gruposNaTela.values()], recolher);
          render({ foco: `gmenu:${gid}` });
          anunciar(recolher ? 'Todos os grupos recolhidos' : 'Todos os grupos expandidos');
        }
        else if (op === 'exportar') exportador.abrir({ grupo: gid, voltar: () => porChave(`gmenu:${gid}`)?.focus() });
        else if (op === 'adicionar') { g.recolhido = false; salvar(); render({ foco: `add:${gid}` }); }
      },
    });
  }

  function pedirExcluirGrupo(gatilho, gid) {
    const g = grupo(gid);
    if (!g || dados.grupos.length <= 1) return;
    const n = tarefasDo(gid).length;
    if (!n) { fecharPop(false); excluirGrupo(gid, null); return; }
    const outros = dados.grupos.filter((x) => x.id !== gid);
    const html = `<p class="qd-pop__titulo" id="qd-pop-titulo">Excluir “${esc(g.nome)}”?</p>
      <p class="qd-pop__texto">O grupo tem ${plural(n, 'tarefa', 'tarefas')}. O que fazer com ${n === 1 ? 'ela' : 'elas'}?</p>
      <fieldset class="qd-pop__opcoes">
        <legend class="sr-only">Destino das tarefas</legend>
        <label class="qd-radio"><input type="radio" name="destino" value="mover" checked><span>Mover para</span></label>
        <select class="qd-select qd-select--mini" name="grupo-destino" aria-label="Grupo de destino">${outros.map((o) => `<option value="${esc(o.id)}">${esc(o.nome)}</option>`).join('')}</select>
        <label class="qd-radio"><input type="radio" name="destino" value="apagar"><span>Excluir as tarefas também</span></label>
      </fieldset>
      <div class="qd-pop__acoes"><span class="qd-pop__espaco"></span>
        <button type="button" class="qd-btn qd-btn--sutil" data-op="cancelar">Cancelar</button>
        <button type="button" class="qd-btn qd-btn--perigo" data-op="confirmar">Excluir grupo</button>
      </div>`;
    const el = abrirPop(gatilho, {
      html, tipo: 'dialog', rotuloId: 'qd-pop-titulo', classe: 'qd-pop--dialogo', focar: '[data-op="cancelar"]',
      aoAcao: (op, _b, caixa) => {
        if (op === 'cancelar') { fecharPop(true); return; }
        const modo = $('[name="destino"]:checked', caixa).value;
        const destino = $('[name="grupo-destino"]', caixa).value;
        fecharPop(false);
        excluirGrupo(gid, modo === 'mover' ? destino : 'apagar');
      },
    });
    const sel = $('[name="grupo-destino"]', el);
    const radios = $$('[name="destino"]', el);
    radios.forEach((r) => r.addEventListener('change', () => { sel.disabled = radios[1].checked; }));
    sel.addEventListener('focus', () => { radios[0].checked = true; sel.disabled = false; });
  }

  // ---------------------------------------------------------------- edição inline
  function editarInline(botao, { valor, rotulo, classe = '', max = MAX_NOME, aoSalvar, aoTerminar }) {
    if (!botao || !botao.isConnected) return;
    fecharPop(false);
    const input = document.createElement('input');
    input.type = 'text';
    input.className = `qd-edit ${classe}`.trim();
    input.value = valor;
    input.maxLength = max; // o mesmo limite que é gravado: nada é cortado em silêncio
    input.autocomplete = 'off';
    input.setAttribute('aria-label', rotulo);
    const arrastavel = botao.closest('[draggable="true"]');
    if (arrastavel) arrastavel.draggable = false;
    botao.replaceWith(input);
    input.focus();
    input.select();
    let encerrado = false;
    const terminar = (salvarValor, viaTeclado) => {
      if (encerrado) return;
      encerrado = true;
      const novo = input.value.replace(/\s+/g, ' ').trim();
      const mudou = salvarValor && !!novo && novo !== valor;
      if (mudou) aoSalvar(novo);
      if (input.isConnected) input.replaceWith(botao);
      if (arrastavel) arrastavel.draggable = true;
      aoTerminar({ mudou, novo: mudou ? novo : valor, viaTeclado, botao });
      setTimeout(talvezRender, 0); // re-render que ficou esperando o fim da edição
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); terminar(true, true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); terminar(false, true); }
    });
    // no blur: salva e atualiza o botão na hora; o re-render completo (rótulos, filtro,
    // contagem) espera o fim do clique/Tab que causou o blur, para não engolir esse clique
    input.addEventListener('blur', () => terminar(true, false));
  }

  function editarNome(botao, id) {
    const t = tarefa(id);
    if (!t) return;
    editarInline(botao, {
      valor: t.nome,
      rotulo: 'Nome da tarefa',
      classe: 'qd-edit--nome',
      aoSalvar: (novo) => { t.nome = novo.slice(0, MAX_NOME); salvar(); },
      aoTerminar: ({ mudou, novo, viaTeclado, botao: b }) => {
        const txt = b.querySelector('[data-txt]') || b;
        txt.textContent = novo;
        if (viaTeclado) { if (mudou) render({ foco: b.dataset.k }); else b.focus(); }
        else if (mudou) agendarRender();
        if (mudou) anunciar(`Tarefa renomeada para “${novo}”`);
      },
    });
  }

  function editarGrupo(botao, gid) {
    const g = grupo(gid);
    if (!g) return;
    editarInline(botao, {
      valor: g.nome,
      rotulo: 'Nome do grupo',
      classe: 'qd-edit--grupo',
      aoSalvar: (novo) => { g.nome = novo.slice(0, MAX_NOME); salvar(); },
      aoTerminar: ({ mudou, novo, viaTeclado, botao: b }) => {
        const txt = b.querySelector('[data-txt]') || b;
        txt.textContent = novo;
        b.setAttribute('aria-label', `${novo}, renomear grupo`);
        if (viaTeclado) { if (mudou) render({ foco: b.dataset.k }); else b.focus(); }
        else if (mudou) agendarRender();
        if (mudou) anunciar(`Grupo renomeado para “${novo}”`);
      },
    });
  }

  function editarTitulo(botao) {
    editarInline(botao, {
      valor: dados.titulo,
      rotulo: 'Título do quadro',
      classe: 'qd-edit--titulo',
      max: MAX_TITULO,
      aoSalvar: (novo) => { dados.titulo = novo.slice(0, MAX_TITULO); salvar(); },
      aoTerminar: ({ mudou, viaTeclado, botao: b }) => {
        renderTitulo();
        if (viaTeclado) b.focus();
        if (mudou) anunciar(`Título do quadro alterado para “${dados.titulo}”`);
      },
    });
  }

  // ---------------------------------------------------------------- ações
  function garantirVisivel(t) {
    if (passa(t)) return false;
    ui.novos.add(t.id);
    return true;
  }

  function novaTarefaBase(g, extras = {}) {
    const colunas = modulos.layout().colunas;
    const inicial = colunas.find(c => c.id === 'status')?.padrao;
    const nova = {
      id: uid('t'),
      grupo: g.id,
      nome: 'Nova tarefa',
      pessoa: ui.pessoa && ui.pessoa !== '-' ? ui.pessoa : modulos.regras.pessoaDoFiltro(),
      status: ui.status || inicial || 'nao',
      inicio: '', fim: '', prazo: '',
      ...extras,
    };
    for (const c of colunas) {
      if (c.id !== 'status' && c.padrao && !Object.hasOwn(nova.campos || {}, c.id)) (nova.campos ||= {})[c.id] = c.padrao;
    }
    aplicarStatus(nova, nova.status);
    if (nova.status === 'feito') nova.conclusao = hoje();
    return nova;
  }

  function novaTarefa(extras = {}) {
    if (!['tabela', 'kanban'].includes(modulos.aba().tipo)) ui.visao = 'tabela';
    const g = dados.grupos[0];
    const t = novaTarefaBase(g, extras);
    const idx = dados.tarefas.findIndex((x) => x.grupo === g.id);
    dados.tarefas.splice(idx === -1 ? dados.tarefas.length : idx, 0, t);
    g.recolhido = false;
    const limpou = garantirVisivel(t);
    if (salvar() === false) return;
    render({ foco: `nome:${t.id}` });
    anunciar(`Tarefa criada em ${g.nome}${limpou ? ', à mostra mesmo fora do filtro' : ''}. Digite o nome e pressione Enter.`);
    const b = porChave(`nome:${t.id}`);
    if (b) editarNome(b, t.id);
  }

  function criarNoGrupo(gid, nome, extras = {}, foco = `add:${gid}`) {
    const g = grupo(gid);
    if (!g) return;
    const t = novaTarefaBase(g, { nome: nome.slice(0, MAX_NOME), ...extras });
    let ult = -1;
    dados.tarefas.forEach((x, i) => { if (x.grupo === gid) ult = i; });
    dados.tarefas.splice(ult === -1 ? dados.tarefas.length : ult + 1, 0, t);
    delete ui.rascunhos[gid];
    const limpou = garantirVisivel(t);
    salvar();
    render({ foco });
    anunciar(`Tarefa “${t.nome}” adicionada em ${g.nome}${limpou ? '; à mostra mesmo fora do filtro' : ''}`);
  }

  /** Insere a tarefa t no grupo dela: antes de `depois`, senão logo após `antes`, senão no fim do grupo. */
  function inserirNoGrupo(t, { antes, depois } = {}) {
    let idx = depois ? dados.tarefas.findIndex((x) => x.id === depois && x.grupo === t.grupo) : -1;
    if (idx === -1 && antes) { idx = dados.tarefas.findIndex((x) => x.id === antes && x.grupo === t.grupo); if (idx !== -1) idx += 1; }
    if (idx === -1) {
      let ult = -1;
      dados.tarefas.forEach((x, i) => { if (x.grupo === t.grupo) ult = i; });
      idx = ult === -1 ? dados.tarefas.length : ult + 1;
    }
    dados.tarefas.splice(idx, 0, t);
  }

  function excluirTarefa(id, origem = 'excluir') {
    const t = tarefa(id);
    if (!t) return;
    const ordem = $$('tr[data-id], li.qd-card[data-id]').map((el) => el.dataset.id);
    const i = ordem.indexOf(id);
    const vizinhos = [ordem[i + 1], ordem[i - 1]].filter((x) => x && tarefa(x) && tarefa(x).grupo === t.grupo);
    // vizinhas no grupo (com ou sem filtro), para reinserir no mesmo lugar ao desfazer
    const irmas = tarefasDo(t.grupo);
    const pos = irmas.indexOf(t);
    const lugar = { antes: irmas[pos - 1] && irmas[pos - 1].id, depois: irmas[pos + 1] && irmas[pos + 1].id };
    const copia = clonar(t);
    const subitens = clonar(descendentes(id));
    const fora = new Set([id, ...subitens.map((s) => s.id)]);
    dados.tarefas = dados.tarefas.filter((x) => !fora.has(x.id));
    salvar();
    render({ foco: vizinhos[0] ? `${origem}:${vizinhos[0]}` : `add:${t.grupo}`, reserva: [vizinhos[1] && `${origem}:${vizinhos[1]}`, `add:${t.grupo}`].filter(Boolean) });
    registrarDesfazer({
      manter: true,
      msg: `Tarefa “${t.nome}” excluída${subitens.length ? ` com ${plural(subitens.length, 'subitem', 'subitens')}` : ''}.`,
      desfazer: () => {
        if (tarefa(copia.id)) return { foco: `nome:${copia.id}`, msg: `tarefa “${copia.nome}” já estava no quadro` };
        const volta = paraDevolver(copia);
        if (!grupo(volta.grupo)) volta.grupo = dados.grupos[0].id;
        if (volta.pai && tarefa(volta.pai)?.grupo !== volta.grupo) delete volta.pai; // a principal saiu ou mudou de grupo
        inserirNoGrupo(volta, lugar);
        dados.tarefas.push(...subitens.map((item) => ({ ...paraDevolver(item), grupo: volta.grupo })));
        grupo(volta.grupo).recolhido = false;
        const limpou = garantirVisivel(volta);
        return { foco: `nome:${volta.id}`, msg: `tarefa “${volta.nome}” restaurada${limpou ? '; à mostra mesmo fora do filtro' : ''}` };
      },
    });
  }

  /** Põe a tarefa (com tudo abaixo dela) sob `pai`, ou na raiz sem ele; `apos` define a posição ao subir de nível. */
  function mudarNivel(id, pai, apos) {
    const t = tarefa(id);
    if (!t || !podePlanejar || pai === t || (pai && descendentes(id).includes(pai))) return;
    if ((pai ? ancestrais(pai).length + 1 : 0) + altura(id) > MAX_NIVEIS) { anunciar(`Use até ${MAX_NIVEIS} níveis de tarefas.`); return; }
    const irma = apos || filhos(pai.id).pop() || pai;
    dados.tarefas.splice(dados.tarefas.indexOf(t), 1);
    dados.tarefas.splice(dados.tarefas.indexOf(irma) + 1, 0, t);
    if (pai) { delete pai.marco; t.pai = pai.id; ui.expandidos.add(pai.id); } else delete t.pai;
    salvar();
    render({ foco: `alca:${id}` });
    registrarDesfazer({
      msg: pai ? `“${t.nome}” agora fica dentro de “${pai.nome}”.` : `“${t.nome}” agora é uma tarefa principal.`,
    });
  }

  function ordemManualSubitens() {
    const v = modulos.aba().subvista;
    if (!v?.agrupar && !v?.ordenar) return;
    delete v.ordenar;
    delete v.desc;
    delete v.agrupar;
    avisar('Ordem manual aplicada aos subitens desta aba.');
  }

  /** Alt+Seta / "Mover para cima/baixo": troca com a vizinha VISÍVEL (respeita busca e filtros). */
  function moverRelativo(id, dir) {
    const t = tarefa(id);
    if (!t) return;
    const visiveis = t.pai ? $$('tr.qd-subitem[data-id]', painelTabela).map(tr => tarefa(tr.dataset.id)).filter(item => item?.pai === t.pai)
      : tarefasDo(t.grupo).filter(item => !item.pai && passa(item));
    const i = visiveis.indexOf(t);
    if (i === -1) return;
    const outra = visiveis[i + dir];
    if (!outra) { anunciar(dir < 0 ? 'Já é a primeira do grupo' : 'Já é a última do grupo'); return; }
    if (t.pai) ordemManualSubitens();
    dados.tarefas.splice(dados.tarefas.indexOf(t), 1);
    const j = dados.tarefas.indexOf(outra);
    dados.tarefas.splice(dir < 0 ? j : j + 1, 0, t);
    salvar();
    render({ foco: `alca:${id}` });
    anunciar(`“${t.nome}” agora é a ${i + dir + 1}ª de ${plural(visiveis.length, 'tarefa', 'tarefas')}${filtrando() ? ' visíveis' : ''} em ${grupo(t.grupo).nome}`);
  }

  /** Move a tarefa para o grupo gid; pos = {antes: id} | {depois: id} | {} (fim do grupo). */
  function moverTarefa(id, gid, pos = {}, foco) {
    const t = tarefa(id);
    const g = grupo(gid);
    if (!t || !g || pos.antes === id || pos.depois === id) return;
    const origem = t.grupo;
    const lista = dados.tarefas.filter((x) => x !== t);
    let idx = -1;
    if (pos.antes) idx = lista.findIndex((x) => x.id === pos.antes);
    else if (pos.depois) { idx = lista.findIndex((x) => x.id === pos.depois); if (idx !== -1) idx += 1; }
    if (idx === -1) {
      let ult = -1;
      lista.forEach((x, i) => { if (x.grupo === gid) ult = i; });
      idx = ult === -1 ? lista.length : ult + 1;
    }
    if (t.pai && (t.grupo !== gid || tarefa(pos.antes || pos.depois)?.pai !== t.pai)) return;
    t.grupo = gid;
    descendentes(id).forEach(item => { item.grupo = gid; });
    lista.splice(idx, 0, t);
    dados.tarefas = lista;
    g.recolhido = false;
    salvar();
    const pintar = () => render(foco ? { foco } : {});
    if (pos.solta) pintar(); else arraste.deslizar(linhasAVista(), pintar); // solta com o mouse, as linhas já estão no lugar
    anunciar(origem === gid ? `“${t.nome}” reordenada em ${g.nome}` : `“${t.nome}” movida para ${g.nome}`);
  }

  const grupoNaTela = (gid) => grupo(gid) || gruposNaTela.get(gid);
  const chaveVirtual = (valor) => [modulos.aba().id, modulos.aba().agrupar, valor].join('\n');
  /** O grupo do quadro guarda se está recolhido; o de "Agrupar por", só enquanto a página está aberta. */
  function dobrar(lista, fechar) {
    for (const g of lista) {
      if (g.valor === undefined) g.recolhido = fechar;
      else ui.recolhidosVisao[fechar ? 'add' : 'delete'](chaveVirtual(g.valor));
    }
    if (lista.some((g) => g.valor === undefined)) salvar();
  }
  function alternarGrupo(gid, foco) {
    const g = grupoNaTela(gid);
    if (!g) return;
    const fechar = !g.recolhido;
    dobrar([g], fechar);
    arraste.deslizar(linhasAVista(), () => render({ foco: foco || `recolher:${gid}` }));
    if (!fechar) arraste.surgir($$(`.qd-grupo[data-grupo="${CSS.escape(gid)}"] tbody tr`, painelTabela));
    anunciar(`Grupo ${g.nome} ${fechar ? 'recolhido' : 'expandido'}`);
  }

  function novoGrupo(abaixo) {
    const usadas = new Set(dados.grupos.map((g) => g.cor));
    const nomes = Object.keys(CORES);
    const cor = nomes.find((c) => !usadas.has(c)) || nomes[dados.grupos.length % nomes.length];
    const g = { id: uid('g'), nome: 'Novo grupo', cor, recolhido: false };
    dados.grupos.splice(abaixo ? dados.grupos.indexOf(abaixo) + 1 : dados.grupos.length, 0, g);
    // os grupos de "Agrupar por" não são os do quadro: sem desligá-lo, o novo não teria onde aparecer
    if (modulos.aba().agrupar) { delete modulos.aba().agrupar; avisar('“Agrupar por” foi desligado para mostrar o novo grupo.'); }
    conferirNovos();
    ui.novos.add(g.id);
    salvar();
    render({ foco: `gnome:${g.id}` });
    anunciar('Grupo criado. Digite o nome e pressione Enter.');
    const b = porChave(`gnome:${g.id}`);
    if (b) editarGrupo(b, g.id);
  }

  function excluirGrupo(gid, destino) {
    const g = grupo(gid);
    if (!g || dados.grupos.length <= 1) return;
    const copiaG = clonar(g);
    const idx = dados.grupos.indexOf(g);
    const minhas = tarefasDo(gid);
    const ids = minhas.map((t) => t.id);
    const copias = clonar(minhas);
    const moveu = !!(minhas.length && destino && destino !== 'apagar' && grupo(destino));
    let msg = `Grupo “${g.nome}” excluído.`;
    if (moveu) {
      const dst = grupo(destino);
      const resto = dados.tarefas.filter((t) => t.grupo !== gid);
      let ult = -1;
      resto.forEach((t, i) => { if (t.grupo === destino) ult = i; });
      minhas.forEach((t) => { t.grupo = destino; });
      resto.splice(ult === -1 ? resto.length : ult + 1, 0, ...minhas);
      dados.tarefas = resto;
      dst.recolhido = false;
      msg = `Grupo “${g.nome}” excluído; ${plural(minhas.length, 'tarefa movida', 'tarefas movidas')} para ${dst.nome}.`;
    } else if (minhas.length) {
      dados.tarefas = dados.tarefas.filter((t) => t.grupo !== gid);
      msg = `Grupo “${g.nome}” excluído com ${plural(minhas.length, 'tarefa', 'tarefas')}.`;
    }
    dados.grupos.splice(idx, 1);
    delete ui.rascunhos[gid];
    salvar();
    const viz = dados.grupos[idx] || dados.grupos[idx - 1];
    render({ foco: `gnome:${viz.id}`, reserva: ['novo-grupo'] });
    registrarDesfazer({
      manter: true,
      msg,
      // devolve o grupo e as tarefas dele, mantendo o que foi editado nelas depois
      desfazer: () => {
        if (grupo(copiaG.id)) return { foco: `gnome:${copiaG.id}`, msg: `grupo “${copiaG.nome}” já estava no quadro` };
        dados.grupos.splice(Math.min(idx, dados.grupos.length), 0, clonar(copiaG));
        let voltam;
        if (moveu) {
          voltam = ids.map(tarefa).filter(Boolean);
          dados.tarefas = dados.tarefas.filter((t) => !voltam.includes(t));
        } else {
          voltam = copias.filter((c) => !tarefa(c.id)).map(paraDevolver);
        }
        voltam.forEach((t) => { t.grupo = copiaG.id; });
        dados.tarefas.push(...voltam);
        return { foco: `gnome:${copiaG.id}`, msg: `grupo “${copiaG.nome}” restaurado${voltam.length ? ` com ${plural(voltam.length, 'tarefa', 'tarefas')}` : ''}` };
      },
    });
  }

  function restaurar() {
    if (compartilhado) return;
    const snap = clonar(dados);
    dados = exemplo();
    modulos.regras.limpar(); ui.busca = ''; ui.pessoa = ''; ui.status = ''; ui.rascunhos = Object.create(null);
    preencherPessoas();
    sincronizarFiltros();
    salvar();
    renderTitulo();
    renderEquipe();
    render({ foco: 'restaurar' });
    registrarDesfazer({
      msg: 'Quadro restaurado para o exemplo.',
      // aqui desfazer é voltar ao quadro anterior inteiro (é o que a ação substituiu)
      desfazer: () => { dados = snap; return { foco: 'restaurar', msg: 'quadro anterior recuperado' }; },
    });
  }

  function limparFiltros(foco = 'busca') {
    modulos.regras.limpar(); ui.busca = ''; ui.pessoa = ''; ui.status = '';
    delete modulos.aba().filtros;
    salvar();
    sincronizarFiltros();
    render({ foco });
    anunciar('Filtros limpos. Mostrando todas as tarefas.');
  }

  function trocarVisao(v, focarAba) {
    const destino = modulos.layout().abas.find(a => a.id === v);
    if (!destino) return;
    fecharPop(false);
    if (v === ui.visao && destino.tipo === 'painel') {
      painelModular.scrollTop = 0;
      if (focarAba) porChave(`aba:${v}`)?.focus();
      if (toast.hidden || toastDesfazer.hidden) avisar(`Painel aberto · ${dados.titulo}`);
      return;
    }
    ui.visao = v;
    salvar();
    render(focarAba ? { foco: `aba:${v}` } : {});
    if (destino.tipo === 'painel') painelModular.scrollTop = 0;
  }

  // A navegação lateral acompanha a aba, inclusive quando o quadro restaura a última visita.
  function navegarNoQuadro(e, visao) {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || raiz.inert) return;
    e.preventDefault();
    if (document.querySelector('.orb-lateral--aberta')) document.querySelector('.orb-menu-mobile')?.click(); // só o do celular cobre a página
    if (visao === 'tabela') trocarVisao('tabela', true);
    else modulos.abrirTipo('painel');
  }
  linkPainel?.addEventListener('click', e => navegarNoQuadro(e, 'painel'));
  linkQuadro?.addEventListener('click', e => {
    if (modulos.aba().tipo === 'painel') navegarNoQuadro(e, 'tabela');
  });

  let contagemTimer = 0;
  function anunciarContagem() {
    clearTimeout(contagemTimer);
    contagemTimer = setTimeout(() => {
      if (!filtrando()) { anunciar('Mostrando todas as tarefas.'); return; }
      const n = dados.tarefas.filter(passa).length;
      anunciar(n ? plural(n, 'tarefa encontrada', 'tarefas encontradas') : 'Nenhuma tarefa encontrada');
    }, 450);
  }

  // ---------------------------------------------------------------- eventos: cliques
  const SEM_REPETIR = new Set(['excluir', 'nova-tarefa', 'nova-tarefa-status', 'novo-grupo', 'restaurar', 'desfazer']);
  raiz.addEventListener('click', (e) => {
    const b = e.target.closest('[data-acao]');
    if (!b || !raiz.contains(b)) return;
    const id = b.dataset.id;
    const acao = b.dataset.acao;
    // segundo clique no gatilho de um popover aberto apenas fecha
    if (pop && pop.gatilho === b) { fecharPop(true); return; }
    // duplo clique não repete ações que criam, excluem ou desfazem: depois do 1º clique
    // outro controle pode estar sob o ponteiro (a linha de baixo sobe, o editor abre)
    if (e.detail > 1 && SEM_REPETIR.has(acao)) return;
    switch (acao) {
      case 'subitens': abrirSubitens(id); break;
      case 'limpar-subfiltros':
        delete modulos.aba().subvista.filtros;
        salvar(); render(); break;
      case 'arquivos': modulos.menuArquivos(b, tarefa(id)); break;
      case 'editar-titulo': editarTitulo(b); break;
      case 'editar-nome':
        // clicar no texto renomeia ali mesmo; "Abrir", o resto da célula, o toque e o Enter abrem a tarefa
        if (e.detail && b.matches('.qd-nome') && e.target.closest('[data-txt]') && mqMouse.matches) editarNome(b, id);
        else painelItem.abrirInicial(id);
        break;
      case 'renomear': editarNome(b, id); break;
      case 'atalhos': edicao.abrirAtalhos(); break;
      case 'usar-molde': modulos.etapas.criar(tarefa(id)); break;
      case 'exportar-excel': fecharOpcoes(b); exportador.abrir(); break;
      case 'importar-arquivo': fecharOpcoes(b); importador?.abrir(); break;
      case 'editar-grupo': editarGrupo(b, id); break;
      case 'recolher': alternarGrupo(id); break;
      case 'status': abrirStatus(b, id, false); break;
      case 'menu-card': menuCartao(b, id); break;
      case 'kb-arquivo': abrirArquivo(b); break;
      case 'kb-grupo': escolherAgrupamento(b); break;
      case 'kb-campos': personalizarCampos(b); break;
      case 'pessoa': abrirPessoa(b, id); break;
      case 'crono': abrirCrono(b, id); break;
      case 'prazo': abrirPrazo(b, id); break;
      case 'menu-tarefa': abrirMenuTarefa(b, id); break;
      case 'menu-grupo': abrirMenuGrupo(b, id); break;
      case 'excluir': excluirTarefa(id); break;
      case 'novo-grupo': novoGrupo(); break;
      case 'nova-tarefa': novaTarefa(); break;
      case 'menu-criar': abrirMenuCriar(b); break;
      case 'conversa': painelItem.abrir(id); break;
      case 'lote': acaoEmLote(b, b.dataset.op); break;
      case 'menu-coluna-k': menuColunaKanban(b); break;
      case 'nova-tarefa-status': novaNaColuna(b.dataset.status); break;
      case 'restaurar': restaurar(); break;
      case 'limpar-filtros': limparFiltros(); break;
      case 'desfazer': desfazer(); break;
      case 'fechar-toast': esconderToast(); break;
      default: break;
    }
  });

  // ---------------------------------------------------------------- eventos: teclado
  raiz.addEventListener('keydown', (e) => {
    const alvo = e.target;
    if (!(alvo instanceof Element)) return;

    // linha "+ Adicionar tarefa"
    if (alvo.matches('.qd-add')) {
      if (e.key === 'Enter') {
        e.preventDefault();
        const nome = alvo.value.replace(/\s+/g, ' ').trim();
        if (nome) criarNoGrupo(alvo.dataset.add, nome);
        else anunciar('Digite um nome para a tarefa');
      } else if (e.key === 'Escape') {
        alvo.value = '';
        delete ui.rascunhos[alvo.dataset.add];
      }
      return;
    }

    // Alt + setas: reordenar linha / trocar cartão de coluna
    if (e.altKey && alvo.matches('.qd-alca') && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      moverRelativo(alvo.dataset.id, e.key === 'ArrowUp' ? -1 : 1);
      return;
    }
    if (e.altKey && alvo.matches('.qd-card__mover') && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      const card = alvo.closest('.qd-card'), pos = [...card.parentElement.children].indexOf(card);
      deslocarCartao(card, pos + (e.key === 'ArrowUp' ? -1 : 1));
      return;
    }
    if (e.altKey && alvo.matches('.qd-card__mover') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      const t = tarefa(alvo.dataset.id);
      if (!t) return;
      if (agrupamentoKanban().id === 'pessoa' && !podePlanejar) return;
      const colunas = [...painelKanban.querySelectorAll('[data-drop-status]')];
      const i = colunas.indexOf(alvo.closest('[data-drop-status]')) + (e.key === 'ArrowLeft' ? -1 : 1);
      if (i < 0 || i >= colunas.length) { anunciar('Não há coluna nessa direção'); return; }
      moverCartao(t.id, colunas[i].dataset.dropStatus);
      return;
    }

    // abas: setas, Home, End (ativação automática)
    if (alvo.matches('.qd-abas [role="tab"]')) {
      const abas = $$('.qd-abas [role="tab"]');
      const i = abas.indexOf(alvo);
      let n = null;
      if (e.key === 'ArrowRight') n = (i + 1) % abas.length;
      else if (e.key === 'ArrowLeft') n = (i - 1 + abas.length) % abas.length;
      else if (e.key === 'Home') n = 0;
      else if (e.key === 'End') n = abas.length - 1;
      if (n !== null) { e.preventDefault(); trocarVisao(abas[n].dataset.visao, true); }
      return;
    }
  });
  // Ctrl/Cmd + Z desfaz o último passo (sem prazo: vale depois que o aviso some), com o foco no quadro ou em lugar nenhum
  document.addEventListener('keydown', (e) => {
    const alvo = e.target;
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z' || pop || !pilha.length || !(alvo instanceof Element)) return;
    if (!alvo.contains(raiz) && !raiz.contains(alvo)) return; // um clique no espaço vazio leva o foco ao contêiner da página
    // num campo de texto o Ctrl+Z é do próprio campo; em "+ Adicionar tarefa" vazio não há o que desfazer nele
    if (alvo.matches('input:not([type="checkbox"]), textarea, select') && !(alvo.matches('.qd-add') && !alvo.value)) return;
    e.preventDefault();
    desfazer();
  });

  $('.qd-abas').addEventListener('click', e => {
    const aba = e.target.closest('[data-visao]');
    if (aba) trocarVisao(aba.dataset.visao, true);
  });

  // rascunho da linha "+ Adicionar tarefa"
  raiz.addEventListener('input', (e) => {
    const el = e.target;
    if (el instanceof HTMLInputElement && el.matches('.qd-add')) {
      if (el.value) ui.rascunhos[el.dataset.add] = el.value;
      else delete ui.rascunhos[el.dataset.add];
    }
  });

  // ---------------------------------------------------------------- foco sempre à vista
  /* Ao navegar pelo teclado, o controle focado não pode ficar escondido sob as colunas
     fixas da tabela (alça + Tarefa, quando ela rola na horizontal) nem sob o cabeçalho
     fixo da página. O navegador só rola se o elemento estiver fora da área visível. */
  raiz.addEventListener('focusin', (e) => {
    const el = e.target;
    // só foco de teclado: rolar durante um clique/toque tiraria o alvo de baixo do ponteiro
    if (!(el instanceof Element) || el.closest('.qd-pop, .qd-toast') || !el.matches(':focus-visible')) return;
    const rol = el.closest('[data-rolagem]');
    const tr = rol && el.closest('tr');
    if (tr && !el.closest('.qd-c-alca, .qd-c-tarefa')) {
      // o Chrome não rola um controle que já aparece em parte (sob a coluna fixa ou
      // cortado na borda direita); aqui ele é trazido inteiro para a área livre
      const fixa = tr.querySelector('.qd-c-tarefa');
      const esq = fixa ? fixa.getBoundingClientRect().right : rol.getBoundingClientRect().left;
      const dir = rol.getBoundingClientRect().right;
      const r = el.getBoundingClientRect();
      if (r.left < esq) rol.scrollLeft -= esq - r.left + 8;
      else if (r.right > dir) rol.scrollLeft += Math.min(r.right - dir + 8, r.left - esq);
    }
    let topo = 0;
    for (const x of document.querySelectorAll('body > header, body > .topo')) {
      const pos = getComputedStyle(x).position;
      if (pos === 'sticky' || pos === 'fixed') topo = Math.max(topo, x.getBoundingClientRect().bottom);
    }
    const r = el.getBoundingClientRect();
    if (topo > 0 && r.top < topo + 8) window.scrollBy({ top: r.top - topo - 16, behavior: 'instant' });
  });
  raiz.addEventListener('scroll', (e) => {
    if (!(e.target instanceof Element) || !e.target.matches('[data-rolagem], [data-rolagem-k], .qd-coluna__lista, .qd-vista')) return;
    if (e.target.matches('[data-rolagem]')) atualizarRolagem();
    // no app a tabela rola dentro da própria área: o popover acompanha o gatilho
    if (pop && e.target.contains(pop.gatilho)) posicionar();
  }, true);
  window.addEventListener('resize', atualizarRolagem);

  // ---------------------------------------------------------------- busca e filtros
  campoBusca.addEventListener('input', () => {
    ui.busca = campoBusca.value;
    campoBusca.classList.toggle('is-ativo', !!campoBusca.value);
    agendarRender();
    anunciarContagem();
  });
  selPessoa.addEventListener('change', () => {
    ui.pessoa = selPessoa.value;
    selPessoa.classList.toggle('is-ativo', !!selPessoa.value);
    render();
    anunciarContagem();
  });
  selStatus.addEventListener('change', () => {
    ui.status = selStatus.value;
    selStatus.classList.toggle('is-ativo', !!selStatus.value);
    render();
    anunciarContagem();
  });

  // ---------------------------------------------------------------- arrastar e soltar
  let arrastando = null;
  const arraste = window.orbitaArraste;
  // o lugar tracejado onde a linha vai ficar
  const linhaVaga = document.createElement('tr');
  linhaVaga.className = 'qd-vaga';
  linhaVaga.setAttribute('aria-hidden', 'true');
  linhaVaga.innerHTML = '<td class="qd-c-alca"></td><td><i></i></td>';

  function limparMarcas() {
    $$('.is-drop-alvo').forEach((el) => el.classList.remove('is-drop-alvo'));
  }
  function encerrarArraste() {
    limparMarcas();
    linhaVaga.remove();
    if (arrastando?.tipo === 'card') abrirVagaCartao(null);
    $$('.is-arrastando').forEach((el) => el.classList.remove('is-arrastando'));
    arrastando = null;
    setTimeout(talvezRender, 0); // re-render que esperava o fim do arraste
  }
  const linhaDe = (id, onde = painelTabela) => onde.querySelector(`tbody tr[data-id="${CSS.escape(id)}"]`);
  const descende = (id, pai) => { for (let t = tarefa(id); t; t = tarefa(t.pai)) if (t.id === pai) return true; return false; };
  /** A linha e tudo o que está aberto embaixo dela: a legenda, os subitens e o campo de novo subitem. */
  function blocoDaLinha(tr) {
    const bloco = [tr], id = tr.dataset.id;
    for (let n = tr.nextElementSibling; n; n = n.nextElementSibling) {
      const dono = n.dataset.id || n.dataset.ramo || n.querySelector('[data-subform]')?.dataset.subform;
      if (n === linhaVaga || (dono && descende(dono, id))) bloco.push(n);
      else break;
    }
    if (bloco[bloco.length - 1] === linhaVaga) bloco.pop();
    return bloco;
  }
  /** O que está à vista na tabela, para deslizar quando a ordem muda. */
  function linhasAVista() {
    const naTela = (el) => { const r = el.getBoundingClientRect(); return r.bottom > -80 && r.top < window.innerHeight + 80; };
    return $$('.qd-grupo', painelTabela).filter(naTela).flatMap((g) => [...g.querySelectorAll('.qd-grupo__cab, tr')].filter((el) => el !== linhaVaga && naTela(el)));
  }
  /** Cópia da linha para voar com o ponteiro: mesma cor de grupo, mesmas larguras e a mesma parte que a rolagem mostra. */
  function copiaDaLinha(tr) {
    const tabela = tr.closest('table'), copia = document.createElement('div'), nova = tabela.cloneNode(false), corpo = document.createElement('tbody'), linha = tr.cloneNode(true);
    copia.className = 'qd-voo__linha';
    copia.setAttribute('style', tr.closest('.qd-grupo').getAttribute('style') || '');
    for (const el of [linha, ...linha.querySelectorAll('[data-id], [data-k], [id]')]) for (const nome of ['data-id', 'data-k', 'id']) el.removeAttribute(nome);
    nova.removeAttribute('aria-labelledby');
    corpo.append(linha);
    nova.append(tabela.querySelector('colgroup').cloneNode(true), corpo);
    copia.append(nova);
    return copia;
  }

  // Tabela: linhas entre/dentro de grupos
  painelTabela.addEventListener('dragstart', (e) => {
    const tr = e.target instanceof Element ? e.target.closest('tr[data-id]') : null;
    if (!tr || tr.querySelector('.qd-edit')) { if (tr) e.preventDefault(); return; }
    fecharPop(false);
    const a = arrastando = { id: tr.dataset.id, tipo: 'linha', pai: tarefa(tr.dataset.id)?.pai || '', linhas: blocoDaLinha(tr), virtual: tr.closest('.qd-grupo').dataset.agrupado, alvo: null, chave: '', calma: 0 };
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', a.id); } catch (_) { /* ignora */ }
    const r = tr.getBoundingClientRect(), moldura = tr.closest('[data-rolagem]').getBoundingClientRect(), esq = Math.max(r.left, moldura.left);
    const copia = copiaDaLinha(tr);
    arraste.voar(e, copia, raiz, { left: esq, top: r.top, width: Math.min(r.right, moldura.right, esq + 860) - esq, height: r.height });
    copia.scrollLeft = esq - r.left;
    requestAnimationFrame(() => {
      if (arrastando !== a) return;
      linhaVaga.lastElementChild.colSpan = tr.closest('table').querySelectorAll(':scope > colgroup > col').length - 1;
      linhaVaga.style.height = `${r.height}px`;
      arraste.deslizar(linhasAVista().filter((el) => !a.linhas.includes(el)), () => {
        tr.before(linhaVaga);
        a.linhas.forEach((l) => l.classList.add('is-arrastando'));
      });
    });
  });

  /** Onde a linha cairia: um alvo, null para ficar onde a vaga está, ou undefined quando ali não se solta. */
  function alvoLinha(e) {
    const a = arrastando, no = e.target;
    if (!(no instanceof Element)) return undefined;
    const bloco = no.closest('.qd-grupo[data-grupo]');
    if (!bloco) return null; // o vão entre dois grupos
    const grupoId = a.pai ? tarefa(a.id).grupo : bloco.dataset.grupo;
    if (a.virtual !== undefined && !a.pai) { // "Agrupar por": soltar em outro grupo muda o valor; a ordem não é a do quadro
      const campo = modulos.aba().agrupar, destino = bloco.dataset.agrupado;
      if (a.pai || !(campo === 'status' ? Object.hasOwn(ST, destino) : campo === 'pessoa' && podePlanejar)) return undefined;
      return { bloco, grupo: grupoId, casa: destino === a.virtual, valor: destino };
    }
    if (performance.now() < a.calma || no.closest('.qd-vaga')) return null; // as linhas ainda estão deslizando sob o ponteiro
    const tr = no.closest('tr[data-id]');
    if (!tr) {
      if (a.pai) return undefined;
      const primeira = no.closest('thead, .qd-grupo__cab') && !bloco.classList.contains('is-recolhido') && bloco.querySelector('tbody tr[data-id]:not(.is-arrastando)');
      return primeira ? { bloco, grupo: grupoId, ref: primeira.dataset.id, depois: false } : { bloco, grupo: grupoId };
    }
    // sobre um subitem alheio, vale a tarefa dele que é irmã da arrastada
    let t = tarefa(tr.dataset.id), subiu = false;
    while (t && (t.pai || '') !== a.pai) { t = tarefa(t.pai); subiu = true; }
    if (!t) return undefined;
    if (t.id === a.id) return null;
    const r = tr.getBoundingClientRect();
    const abaixo = a.linhas[0].compareDocumentPosition(tr) & Node.DOCUMENT_POSITION_FOLLOWING;
    return { bloco, grupo: grupoId, ref: t.id, depois: subiu || e.clientY > r.top + r.height / 2 + (abaixo ? -2 : 2) };
  }
  /** Leva a vaga até o alvo, com as outras linhas abrindo espaço. */
  function mirar(alvo) {
    const a = arrastando, chave = alvo ? [alvo.bloco.dataset.grupo, alvo.ref, alvo.depois, alvo.casa].join('|') : '';
    if (a.chave === chave) return;
    Object.assign(a, { chave, alvo });
    limparMarcas();
    let corpo = a.linhas[0].parentElement, antes = a.linhas[0];
    if (alvo?.ref) {
      const linha = linhaDe(alvo.ref, alvo.bloco);
      corpo = linha.parentElement;
      antes = alvo.depois ? blocoDaLinha(linha).pop().nextElementSibling : linha;
    } else if (alvo && !alvo.casa) {
      alvo.bloco.classList.add('is-drop-alvo');
      if (!alvo.bloco.classList.contains('is-recolhido')) { corpo = alvo.bloco.querySelector('tbody'); antes = corpo.querySelector(':scope > .qd-linha-add'); }
    }
    if (antes === linhaVaga || (linhaVaga.parentElement === corpo && linhaVaga.nextElementSibling === antes)) return;
    arraste.deslizar(linhasAVista(), () => corpo.insertBefore(linhaVaga, antes));
    a.calma = arraste.calmo() ? 0 : performance.now() + 150;
  }

  painelTabela.addEventListener('dragover', (e) => {
    if (arrastando?.tipo !== 'linha') return;
    const alvo = alvoLinha(e);
    if (alvo === undefined) { mirar(null); return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (alvo) mirar(alvo);
  });
  // ao entrar em outro elemento (até na vaga que acabou de abrir) o navegador só deixa soltar se este evento também for aceito
  painelTabela.addEventListener('dragenter', (e) => { if (arrastando?.tipo === 'linha' && alvoLinha(e) !== undefined) e.preventDefault(); });
  painelTabela.addEventListener('dragleave', (e) => {
    if (arrastando?.tipo === 'linha' && (!e.relatedTarget || !painelTabela.contains(e.relatedTarget))) mirar(null);
  });
  painelTabela.addEventListener('drop', (e) => {
    if (arrastando?.tipo !== 'linha') return;
    e.preventDefault();
    const { id, alvo, virtual, pai } = arrastando, vaga = linhaVaga.getBoundingClientRect();
    encerrarArraste();
    if (alvo && !alvo.casa) {
      if (virtual !== undefined && !pai) {
        if (modulos.aba().agrupar === 'status') definirStatus(id, alvo.valor);
        else definirPessoas(id, alvo.valor ? [alvo.valor] : []);
      } else {
        const a = modulos.aba();
        if (pai) ordemManualSubitens();
        else if (a.ordenar || a.ordens) { delete a.ordenar; delete a.desc; delete a.ordens; }
        moverTarefa(id, alvo.grupo, { ...(alvo.ref ? { [alvo.depois ? 'depois' : 'antes']: alvo.ref } : {}), solta: true });
      }
    }
    const nova = linhaDe(id)?.getBoundingClientRect();
    arraste.pousar({ left: Math.max(nova?.left ?? vaga.left, painelTabela.getBoundingClientRect().left), top: (nova?.height ? nova : vaga).top, width: 1 });
  });
  painelTabela.addEventListener('dragend', () => {
    if (arrastando?.tipo !== 'linha') return;
    const tr = arrastando.linhas[0];
    encerrarArraste(); // solta fora dos grupos: volta para onde estava
    const r = tr.getBoundingClientRect();
    arraste.pousar({ left: Math.max(r.left, painelTabela.getBoundingClientRect().left), top: r.top, width: 1 });
  });

  // Arrastar pelo corpo do cartão permite trocar de posição ou de coluna.
  painelKanban.addEventListener('dragstart', e => {
    const card = e.target instanceof Element ? e.target.closest('.qd-card[data-id]') : null;
    if (!card || card.querySelector('.qd-edit') || card.parentElement.classList.contains('cfg-movendo')) {
      if (card) e.preventDefault();
      return;
    }
    fecharPop(false);
    arrastando = { id: card.dataset.id, tipo: 'card', card, origem: card.closest('[data-drop-status]') };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', card.dataset.id);
    const copia = card.cloneNode(true);
    for (const el of [copia, ...copia.querySelectorAll('[data-id], [data-k], [id]')]) for (const nome of ['data-id', 'data-k', 'id']) el.removeAttribute(nome);
    arraste.voar(e, copia, raiz, card.getBoundingClientRect());
    requestAnimationFrame(() => { if (arrastando?.card === card) card.classList.add('is-arrastando'); });
  });

  /** Os cartões entre a origem e o destino deslizam, e o tracejado ocupa a vaga. É só visual: a ordem na página não muda. */
  function abrirVagaCartao(pos) {
    const { card } = arrastando, lista = card.parentElement;
    if (!lista) return;
    const itens = [...lista.children], de = itens.indexOf(card), vao = parseFloat(getComputedStyle(lista).rowGap) || 0;
    let desvio = 0;
    itens.forEach((li, i) => {
      const passou = pos !== null && li !== card && (i > de ? i <= pos : i >= pos);
      if (passou) desvio += (i > de ? 1 : -1) * (li.offsetHeight + vao);
      if (li !== card) li.style.translate = passou ? `0 ${(i > de ? -1 : 1) * (card.offsetHeight + vao)}px` : '';
    });
    card.style.translate = desvio ? `0 ${desvio}px` : '';
  }
  function destinoCartao(e) {
    if (arrastando?.tipo !== 'card' || !(e.target instanceof Element)) return null;
    const col = e.target.closest('[data-drop-status]');
    if (!col) return null;
    const { origem, card } = arrastando;
    if (col !== origem) return agrupamentoKanban().id === 'pessoa' && !podePlanejar ? null : { col };
    const itens = [...card.parentElement.children], de = itens.indexOf(card);
    // Localiza a divisão mais próxima, inclusive sobre o espaço entre cartões
    // de alturas diferentes. No centro exato, vale a posição do cartão alvo.
    // As posições são as do repouso (offsetTop), não as de quem está deslizando.
    const lista = card.parentElement, topo = lista.getBoundingClientRect().top + lista.clientTop + parseFloat(getComputedStyle(lista).paddingTop) - lista.scrollTop - itens[0].offsetTop;
    let inicio = 0, fim = itens.length;
    while (inicio < fim) {
      const i = (inicio + fim) >> 1;
      if (e.clientY < topo + itens[i].offsetTop + itens[i].offsetHeight / 2 + (i < de ? 2 : -2)) fim = i;
      else inicio = i + 1;
    }
    const pos = inicio > de ? inicio - 1 : inicio;
    return { col, pos };
  }
  painelKanban.addEventListener('dragover', e => {
    if (arrastando?.tipo !== 'card') return;
    const alvo = destinoCartao(e);
    const chave = alvo ? alvo.pos ?? alvo.col.dataset.dropStatus + '|' : '';
    if (alvo) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    }
    if (arrastando.chave === chave) return;
    arrastando.chave = chave;
    limparMarcas();
    abrirVagaCartao(alvo?.pos ?? null);
    if (alvo && alvo.pos === undefined) alvo.col.classList.add('is-drop-alvo');
  });
  painelKanban.addEventListener('dragleave', e => {
    if (arrastando?.tipo !== 'card' || (e.relatedTarget && painelKanban.contains(e.relatedTarget))) return;
    arrastando.chave = '';
    limparMarcas();
    abrirVagaCartao(null);
  });
  painelKanban.addEventListener('dragenter', (e) => { if (destinoCartao(e)) e.preventDefault(); });
  painelKanban.addEventListener('drop', e => {
    if (arrastando?.tipo !== 'card') return;
    const alvo = destinoCartao(e), { card, id } = arrastando;
    e.preventDefault();
    encerrarArraste();
    if (alvo?.pos !== undefined) deslocarCartao(card, alvo.pos);
    else if (alvo) moverCartao(id, alvo.col.dataset.dropStatus);
    pousarCartao(id);
  });
  const pousarCartao = (id) => arraste.pousar(painelKanban.querySelector(`.qd-card[data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect());
  painelKanban.addEventListener('dragend', () => {
    if (arrastando?.tipo !== 'card') return;
    const { id } = arrastando;
    encerrarArraste();
    pousarCartao(id);
  });

  // ---------------------------------------------------------------- sincronização
  // ---------------------------------------------------------------- seleção e ações em lote
  const selecionadas = () => dados.tarefas.filter((t) => ui.selecionados.has(t.id));
  const marcar = (ids, valor) => ids.forEach((id) => (valor ? ui.selecionados.add(id) : ui.selecionados.delete(id)));

  function htmlBarraLote() {
    const lista = selecionadas();
    const cores = [...new Set(lista.map((t) => t.grupo))].slice(0, 8)
      .map((gid) => `<i style="${estiloGrupo(grupo(gid))}"></i>`).join('');
    const botao = (op, icone, texto, menu = false) =>
      `<button type="button" class="qd-lote__acao" data-acao="lote" data-op="${op}" data-k="lote:${op}"${menu ? ' aria-haspopup="menu" aria-expanded="false"' : ''}>${ico(icone)}<span>${texto}</span></button>`;
    return `<div class="qd-lote__qtd" aria-hidden="true">${lista.length}</div>
      <div class="qd-lote__txt"><strong>${lista.length === 1 ? 'Tarefa selecionada' : 'Tarefas selecionadas'}</strong><span class="qd-lote__cores" aria-hidden="true">${cores}</span></div>
      <div class="qd-lote__acoes">
        ${podePlanejar ? botao('duplicar', 'copiar', 'Duplicar') : ''}
        ${botao('status', 'check', 'Status', true)}
        ${podePlanejar ? botao('mover', 'trocar', 'Mover para', true) : ''}
        ${botao('exportar', 'exportar', 'Exportar')}
        ${podePlanejar ? botao('excluir', 'lixeira', 'Excluir') : ''}
      </div>
      <button type="button" class="qd-lote__fechar" data-acao="lote" data-op="limpar" data-k="lote:limpar" aria-label="Limpar seleção" title="Limpar seleção (Esc)">${ico('fechar')}</button>`;
  }

  /** Caixas "selecionar todas" de cada grupo e a barra flutuante de ações. */
  function sincronizarSelecao() {
    for (const id of ui.selecionados) if (!tarefa(id)) ui.selecionados.delete(id);
    $$('[data-sel-grupo]').forEach((cb) => {
      const caixas = $$('[data-sel]', cb.closest('.qd-grupo'));
      const marcadas = caixas.filter((c) => c.checked).length;
      cb.checked = caixas.length > 0 && marcadas === caixas.length;
      cb.indeterminate = marcadas > 0 && marcadas < caixas.length;
    });
    const n = ui.selecionados.size;
    raiz.classList.toggle('tem-selecao', n > 0);
    if (!barraLote) {
      barraLote = document.createElement('div');
      barraLote.className = 'qd-lote';
      barraLote.setAttribute('role', 'region');
      barraLote.setAttribute('aria-label', 'Ações nas tarefas selecionadas');
      raiz.append(barraLote);
    }
    const visivel = n > 0 && modulos.aba().tipo === 'tabela';
    barraLote.hidden = !visivel;
    if (!visivel) { barraHtml = ''; return; }
    const html = htmlBarraLote();
    if (html === barraHtml) return;
    const k = barraLote.contains(document.activeElement) ? document.activeElement.getAttribute('data-k') : null;
    barraLote.innerHTML = html;
    barraHtml = html;
    if (k) barraLote.querySelector(`[data-k="${CSS.escape(k)}"]`)?.focus({ preventScroll: true });
  }

  function limparSelecao(foco = null) {
    ui.selecionados.clear();
    ultimaMarcada = null;
    render(foco ? { foco } : {});
    anunciar('Seleção limpa');
  }

  raiz.addEventListener('click', (e) => {
    const cb = e.target instanceof Element && e.target.closest('input.qd-sel');
    if (!cb) return;
    if (cb.hasAttribute('data-sel-grupo')) {
      marcar($$('[data-sel]', cb.closest('.qd-grupo')).map((c) => c.dataset.sel), cb.checked);
      ultimaMarcada = null;
    } else {
      const id = cb.dataset.sel;
      // Shift+clique marca o intervalo desde a última caixa clicada
      if (e.shiftKey && ultimaMarcada) {
        const todas = $$('[data-sel]').map((c) => c.dataset.sel);
        const [a, b] = [todas.indexOf(ultimaMarcada), todas.indexOf(id)].sort((x, y) => x - y);
        marcar(a >= 0 ? todas.slice(a, b + 1) : [id], cb.checked);
      } else marcar([id], cb.checked);
      ultimaMarcada = id;
    }
    render();
    const n = ui.selecionados.size;
    anunciar(n ? plural(n, 'tarefa selecionada', 'tarefas selecionadas') : 'Seleção limpa');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || pop || !ui.selecionados.size || e.defaultPrevented) return;
    if (document.querySelector('dialog[open]') || (e.target instanceof Element && e.target.closest('.qd-edit, input[type="text"], input[type="search"], textarea'))) return;
    limparSelecao();
  });

  /** Tarefas selecionadas que não estão abaixo de outra também selecionada. */
  const raizesDaSelecao = (lista) => lista.filter((t) => !ancestrais(t).some((p) => ui.selecionados.has(p.id)));

  function acaoEmLote(b, op) {
    if (op === 'limpar') { limparSelecao('busca'); return; }
    const lista = selecionadas();
    if (!lista.length) return;
    if (op === 'status') {
      abrirPop(b, {
        html: STATUS.map((s) => `<button type="button" role="menuitem" tabindex="-1" class="qd-op-status" data-op="${s.id}" style="${estiloStatus(s)}">${esc(s.rotulo)}</button>`).join(''),
        rotulo: 'Definir status das tarefas selecionadas',
        classe: 'qd-pop--status',
        aoAcao: (st) => { fecharPop(false); statusEmLote(lista, st); },
      });
    } else if (op === 'mover') {
      const html = dados.grupos.map((g) => `<button type="button" role="menuitem" tabindex="-1" class="qd-menu-item" data-op="${esc(g.id)}" style="${estiloGrupo(g)}"><span class="qd-ponto" aria-hidden="true"></span><span>${esc(g.nome)}</span></button>`).join('');
      abrirPop(b, {
        html: `<p class="qd-menu-rotulo" aria-hidden="true">Mover para o grupo</p>${html}${acoesTarefa.podeTransferir ? SEP + itemMenu('outro-quadro', 'Outro quadro…', 'trocar') : ''}`,
        rotulo: 'Mover as tarefas selecionadas',
        classe: 'qd-pop--menu',
        alinhar: 'inicio',
        aoAcao: (gid) => {
          fecharPop(false);
          if (gid === 'outro-quadro') acoesTarefa.transferir(b, raizesDaSelecao(lista).map((t) => t.id));
          else moverEmLote(lista, gid);
        },
      });
    } else if (op === 'duplicar') duplicarEmLote(lista);
    else if (op === 'excluir') excluirEmLote(lista);
    else if (op === 'exportar') exportador.abrir({ selecionadas: lista.map((t) => t.id), voltar: () => porChave('lote:exportar')?.focus() });
  }

  function statusEmLote(lista, st) {
    const antes = new Map(dados.tarefas.map((t) => [t.id, etiquetaStatus(t)]));
    lista.forEach((t) => aplicarStatus(t, st));
    for (const [id, valor] of antes) if (etiquetaStatus(tarefa(id)) === valor) antes.delete(id);
    salvar();
    render();
    registrarDesfazer({ msg: `Status “${ST[st].rotulo}” aplicado a ${plural(antes.size, 'tarefa', 'tarefas')}.` });
  }

  /** Tira a tarefa (e os subitens) da lista e devolve o bloco, na ordem. */
  function retirarBloco(t) {
    const ids = new Set([t.id, ...descendentes(t.id).map((x) => x.id)]);
    const bloco = dados.tarefas.filter((x) => ids.has(x.id));
    dados.tarefas = dados.tarefas.filter((x) => !bloco.includes(x));
    return bloco;
  }
  function inserirNoFimDoGrupo(bloco, gid) {
    let ult = -1;
    dados.tarefas.forEach((x, i) => { if (x.grupo === gid) ult = i; });
    dados.tarefas.splice(ult === -1 ? dados.tarefas.length : ult + 1, 0, ...bloco);
  }

  function moverEmLote(lista, gid) {
    const destino = grupo(gid);
    const movidas = raizesDaSelecao(lista).filter((t) => !t.pai && t.grupo !== gid);
    if (!destino || !movidas.length) { anunciar('As tarefas já estão neste grupo'); return; }
    for (const t of movidas) {
      const bloco = retirarBloco(t);
      bloco.forEach((x) => { x.grupo = gid; });
      inserirNoFimDoGrupo(bloco, gid);
    }
    destino.recolhido = false;
    salvar();
    render();
    registrarDesfazer({ msg: `${plural(movidas.length, 'tarefa movida', 'tarefas movidas')} para ${destino.nome}.` });
  }

  function copiarTarefa(t, ids) {
    const copia = clonar(t);
    for (const k of ['conversa', 'ref_externa', 'conclusao', 'recorrencia', 'proxima', 'inscritos']) delete copia[k];
    copia.id = ids.get(t.id);
    if (t.pai && ids.has(t.pai)) copia.pai = ids.get(t.pai);
    return copia;
  }

  function duplicarGrupo(g, completo) {
    const novo = { ...g, id: uid('g'), nome: `${g.nome.slice(0, 112)} (cópia)`, recolhido: false };
    const originais = completo ? tarefasDo(g.id) : [];
    const ids = new Map(originais.map(t => [t.id, uid('t')]));
    dados.grupos.splice(dados.grupos.indexOf(g) + 1, 0, novo);
    for (const t of originais) dados.tarefas.push({ ...copiarTarefa(t, ids), grupo: novo.id });
    ui.novos.add(novo.id);
    if (salvar() === false) return;
    render({ foco: `gnome:${novo.id}` });
    porChave(`gnome:${novo.id}`)?.scrollIntoView({block:'nearest'});
    avisar(`Grupo duplicado com ${plural(ids.size, 'linha', 'linhas')}.`);
  }

  function duplicarEmLote(lista, cartao = false) {
    const copias = [], raizes = cartao ? lista : raizesDaSelecao(lista);
    let foco;
    for (const t of raizes) {
      const ids = new Map([t, ...descendentes(t.id)].map((x) => [x.id, uid('t')]));
      if (cartao) foco = `mover:${ids.get(t.id)}`;
      const bloco = dados.tarefas.filter((x) => ids.has(x.id));
      const clones = bloco.map(x => {
        const c = copiarTarefa(x, ids);
        if (x === t) c.nome = `${t.nome.slice(0, MAX_NOME - 8)} (cópia)`;
        return c;
      });
      const ultimo = dados.tarefas.indexOf(bloco[bloco.length - 1]);
      dados.tarefas.splice(ultimo + 1, 0, ...clones);
      copias.push(...clones.map((c) => c.id));
    }
    if (!cartao) ui.selecionados = new Set(copias.filter((id) => !tarefa(id)?.pai || !copias.includes(tarefa(id).pai)));
    if (salvar() === false) return;
    render(cartao ? { foco } : {});
    registrarDesfazer({ msg: `${plural(raizes.length, 'tarefa duplicada', 'tarefas duplicadas')}.` });
  }

  function excluirEmLote(lista) {
    const ids = new Set(lista.map((t) => t.id));
    lista.forEach((t) => descendentes(t.id).forEach((f) => ids.add(f.id)));
    const removidas = dados.tarefas
      .map((t, i) => ({ t, antes: i > 0 ? dados.tarefas[i - 1].id : null }))
      .filter(({ t }) => ids.has(t.id))
      .map(({ t, antes }) => ({ antes, t: clonar(t) }));
    dados.tarefas = dados.tarefas.filter((t) => !ids.has(t.id));
    ui.selecionados.clear();
    salvar();
    render({ foco: null });
    registrarDesfazer({
      manter: true,
      msg: `${plural(removidas.length, 'tarefa excluída', 'tarefas excluídas')}.`,
      desfazer: () => {
        const voltam = new Set(removidas.map((r) => r.t.id));
        for (const r of removidas) {
          if (tarefa(r.t.id)) continue;
          const volta = paraDevolver(r.t);
          if (!grupo(volta.grupo)) volta.grupo = dados.grupos[0].id;
          if (volta.pai && !tarefa(volta.pai) && !voltam.has(volta.pai)) continue;
          const i = r.antes ? dados.tarefas.findIndex((x) => x.id === r.antes) : -1;
          if (r.antes === null) dados.tarefas.unshift(volta);
          else if (i === -1) inserirNoFimDoGrupo([volta], volta.grupo);
          else dados.tarefas.splice(i + 1, 0, volta);
        }
        return { msg: `${plural(removidas.length, 'tarefa restaurada', 'tarefas restauradas')}` };
      },
    });
  }

  // ---------------------------------------------------------------- largura das colunas
  /* Arrastar a borda direita do título da coluna; dois cliques nela ajustam ao conteúdo. A largura vale para todos os
     grupos e fica salva no quadro (colunas: "largura"; Tarefa: "largura_tarefa" da aba). */
  const limitesLargura = (id) => (id === 'tarefa' || id === 'nome' ? [160, 900] : [60, 800]);
  /** A largura em que o maior conteúdo da coluna cabe inteiro. As linhas longe da tela estão vazias, por isso as células são montadas à parte. */
  function larguraIdeal(id, sub = false) {
    const eNome = id === 'nome' || id === 'tarefa', c = eNome ? null : colunasDoPainel().find((x) => x.id === id);
    if (!eNome && !c) return 0;
    const texto = eNome ? (t) => t.nome : (t) => String(modulos.textoCelula(c, t) || '');
    const nivel = (t) => { let n = 0; for (let p = tarefa(t.pai); p && n < MAX_NIVEIS; p = tarefa(p.pai)) n++; return n; };
    const filhos = new Map();
    for (const t of dados.tarefas) if (t.pai) filhos.set(t.pai, (filhos.get(t.pai) || 0) + 1);
    // o texto mais comprido costuma ser a célula mais larga; medir as maiores basta e não trava um quadro grande
    const maiores = dados.tarefas.filter(t => !!t.pai === sub).map((t) => [t, texto(t).length + (eNome ? nivel(t) * 4 : 0)]).sort((a, b) => b[1] - a[1]).slice(0, 80).map(([t]) => t);
    const banca = document.createElement('div');
    banca.className = 'qd-banca';
    banca.setAttribute('aria-hidden', 'true');
    banca.innerHTML = `<table class="qd-tabela"><thead><tr>${eNome ? `<th class="qd-c-tarefa">${modulos.tituloTarefa('banca')}</th>` : modulos.cabecalho(c, 'banca')}</tr></thead><tbody>${maiores.map((t) =>
      `<tr${eNome ? ` style="--nivel:${nivel(t)}"` : ''}>${eNome ? '' : `<td class="qd-c-${c.tipo}">${htmlCelula(c, t)}</td>`}</tr>`).join('')}</tbody></table>`;
    if (eNome) {
      const molde = document.createElement('template');
      const linhas = banca.querySelectorAll('tbody tr');
      maiores.forEach((t, i) => {
        molde.innerHTML = htmlLinha(t, [], filhos.get(t.id) || 0, nivel(t), true);
        linhas[i].className = t.pai ? 'qd-subitem' : '';
        linhas[i].append(molde.content.querySelector('.qd-c-tarefa'));
      });
    }
    raiz.append(banca);
    const largura = Math.ceil(banca.querySelector('table').getBoundingClientRect().width);
    banca.remove();
    const [min] = limitesLargura(id);
    return Math.min(eNome ? 640 : 480, Math.max(min, largura + 2));
  }
  function gravarLargura(id, largura, sub) {
    if (sub) ((modulos.aba().subvista ||= {}).larguras ||= {})[id] = largura;
    else if (id === 'tarefa') modulos.aba().largura_tarefa = largura;
    else {
      const c = modulos.layout().colunas.find((x) => x.id === id);
      if (!c) { render(); return; }
      c.largura = largura;
    }
    salvar();
    render();
  }
  const guiaLargura = document.createElement('div');
  guiaLargura.className = 'qd-guia-largura';
  raiz.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !e.isPrimary) return;
    if (e.target.matches('.qd-subaltura')) {
      e.preventDefault();
      e.stopPropagation();
      const tr = e.target.closest('tr');
      redim = { linha: true, y: e.clientY, altura: tr.offsetHeight, atual: 0 };
      e.target.setPointerCapture(e.pointerId);
      return;
    }
    const alca = e.target.closest('[data-redim]');
    if (!alca) return;
    e.preventDefault();
    e.stopPropagation();
    const th = alca.closest('th'), tabela = th.closest('table').getBoundingClientRect();
    redim = { sub: !!th.closest('.qd-subtabela'), id: alca.dataset.redim, x: e.clientX, largura: th.getBoundingClientRect().width, atual: 0, th, topo: tabela.top, base: tabela.bottom };
    raiz.classList.add('is-redimensionando');
    try { alca.setPointerCapture(e.pointerId); } catch (_) { /* sem captura, o pointerup na raiz encerra */ }
  });
  raiz.addEventListener('pointermove', (e) => {
    if (redim?.linha) {
      if (!redim.atual && Math.abs(e.clientY - redim.y) < 3) return;
      redim.atual = Math.max(36, Math.min(144, Math.round(redim.altura + e.clientY - redim.y)));
      for (const tabela of $$('.qd-subtabela', painelTabela)) tabela.style.setProperty('--altura-sub', `${redim.atual}px`);
      return;
    }
    if (!redim || (!redim.atual && Math.abs(e.clientX - redim.x) < 3)) return; // tremer a mão entre dois cliques não é arrastar
    const [min, max] = limitesLargura(redim.id);
    redim.atual = Math.round(Math.min(max, Math.max(min, redim.largura + e.clientX - redim.x)));
    $$(`col[data-col="${CSS.escape(redim.id)}"]`).forEach((c) => { if (!!c.closest('.qd-subtabela') === redim.sub) c.style.width = `${redim.atual}px`; });
    const moldura = redim.th.closest('[data-rolagem]').getBoundingClientRect(), topo = Math.max(redim.topo, moldura.top);
    Object.assign(guiaLargura.style, { left: `${redim.th.getBoundingClientRect().right - 1}px`, top: `${topo}px`, height: `${Math.min(redim.base, window.innerHeight) - topo}px` });
    guiaLargura.dataset.px = `${redim.atual} px`;
    if (!guiaLargura.isConnected) raiz.append(guiaLargura);
  });
  function soltarRedim() {
    if (!redim) return;
    const { id, atual, sub, linha } = redim;
    redim = null;
    raiz.classList.remove('is-redimensionando');
    guiaLargura.remove();
    if (!atual) return;
    if (linha) {
      (modulos.aba().subvista ||= {}).altura = atual;
      salvar();
      render();
      anunciar(`Altura dos subitens ajustada para ${atual} pixels`);
      return;
    }
    gravarLargura(id, atual, sub);
    anunciar(`Largura da coluna ajustada para ${atual} pixels`);
  }
  raiz.addEventListener('pointerup', soltarRedim);
  raiz.addEventListener('pointercancel', soltarRedim);
  raiz.addEventListener('dblclick', (e) => {
    const alca = e.target instanceof Element && e.target.closest('[data-redim]');
    if (!alca) return;
    e.preventDefault();
    e.stopPropagation();
    const sub = !!alca.closest('.qd-subtabela');
    const largura = larguraIdeal(alca.dataset.redim, sub);
    if (!largura) return;
    gravarLargura(alca.dataset.redim, largura, sub);
    anunciar(`Largura ajustada ao conteúdo: ${largura} pixels`);
  });
  raiz.addEventListener('dragstart', (e) => {
    if (redim || (e.target instanceof Element && e.target.closest('[data-redim]'))) e.preventDefault();
  }, true);

  // ---------------------------------------------------------------- setas entre as células
  /* Como numa planilha: as setas levam o foco à célula vizinha; Enter abre o editor dela
     e Esc fecha. Alt+seta continua movendo a linha. */
  const focavelDa = (c) => c && c.querySelector('button:not([disabled]), input, [tabindex="0"]');
  raiz.addEventListener('keydown', (e) => {
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || pop) return;
    const el = e.target;
    if (!(el instanceof Element) || el.matches('input:not([type="checkbox"]), textarea, select, [contenteditable]')) return;
    const cel = el.closest('.qd-tabela tbody tr[data-id] > :is(td, th)');
    if (!cel) return;
    let alvo = null;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      // dentro da célula da tarefa há mais de um controle (subitens, nome, balão)
      const dentro = $$('button:not([disabled]), input', cel);
      const i = dentro.indexOf(el);
      const passo = e.key === 'ArrowLeft' ? -1 : 1;
      if (i !== -1 && dentro[i + passo]) alvo = dentro[i + passo];
      else {
        let c = cel;
        do { c = passo < 0 ? c.previousElementSibling : c.nextElementSibling; } while (c && !focavelDa(c));
        const controles = c ? $$('button:not([disabled]), input', c) : [];
        alvo = passo < 0 ? controles[controles.length - 1] : controles[0];
      }
    } else {
      const linhas = $$('.qd-tabela tbody tr[data-id]');
      const coluna = [...cel.parentElement.children].indexOf(cel);
      const i = linhas.indexOf(cel.parentElement) + (e.key === 'ArrowUp' ? -1 : 1);
      desenharLinha(linhas[i]?.dataset.id);
      const destino = linhas[i];
      let indice = coluna;
      if (destino && coluna > 1 && destino.closest('table') !== cel.closest('table')) {
        const campo = ordemColunas(tarefa(cel.parentElement.dataset.id))[coluna - 2];
        indice = campo ? ordemColunas(tarefa(destino.dataset.id)).findIndex(c => c.id === campo.id) + 2 : destino.children.length - 1;
      }
      alvo = focavelDa(destino?.children[indice]);
    }
    if (!alvo) return;
    e.preventDefault();
    alvo.focus();
  });

  // ---------------------------------------------------------------- presença
  raiz.addEventListener('qd-presenca', (e) => {
    ui.presenca = Array.isArray(e.detail) ? e.detail : [];
    aplicarPresenca();
  });
  /** Rostos de quem mais está no quadro e o contorno da célula em que cada um está. */
  function aplicarPresenca() {
    $$('.is-foco-outro').forEach((el) => { el.classList.remove('is-foco-outro'); el.removeAttribute('data-quem'); });
    const lado = $('.qd-topo__lado');
    if (!lado || !compartilhado) return;
    let caixa = $('.qd-presenca', lado);
    if (!caixa) {
      caixa = document.createElement('div');
      caixa.className = 'qd-presenca';
      lado.prepend(caixa);
    }
    const ps = ui.presenca;
    caixa.hidden = !ps.length;
    const html = ps.length
      ? `<span class="qd-presenca__rostos" role="img" aria-label="Vendo o quadro agora: ${esc(ps.map((p) => p.nome).join(', '))}">${ps.slice(0, 4).map((p) => htmlAvatar(pessoa(p.id) || { iniciais: String(p.nome || '?').slice(0, 2).toUpperCase(), avatar: 'e' }, 26)).join('')}</span><span class="qd-presenca__txt" aria-hidden="true">${ps.length === 1 ? `${esc(ps[0].nome)} está aqui` : `${ps.length} pessoas aqui`}</span>`
      : '';
    if (caixa.innerHTML !== html) caixa.innerHTML = html;
    for (const p of ps) {
      const el = p.foco && $(`.qd-vista [data-k="${CSS.escape(p.foco)}"]`)?.closest('td, th, .qd-card');
      if (el) { el.classList.add('is-foco-outro'); el.dataset.quem = p.nome; }
    }
  }

  raiz.addEventListener('qd-limite', e => avisar(e.detail));
  compartilhado?.iniciar({
    disponivel: () => {
      const ativo = document.activeElement;
      const digitandoSubitem = ativo?.matches('[data-subform] input') && ativo.value;
      return !ponteiroBaixo && !arrastando && !modulos.arrastando() && !pop && !$('.qd-edit') &&
        !ativo?.closest('.qm-form') && !digitandoSubitem;
    },
    atualizar: (estado) => {
      const recolhidos = dados.grupos.filter((g) => g.recolhido).map((g) => g.id);
      const novosDados = sanear(compartilhado.dadosDaInterface(estado, { visao: ui.visao, recolhidos }));
      if (!novosDados) return;
      dados = novosDados; painelItem.sincronizar();
      if (ui.pessoa && ui.pessoa !== '-' && !pessoa(ui.pessoa)) ui.pessoa = '';
      // as ações que guardam referências ao documento antigo deixam de valer
      if (!toast.hidden && !toastDesfazer.hidden && !pilha[pilha.length - 1]?.manter) esconderToast();
      pilha.splice(0, pilha.length, ...pilha.filter((a) => a.manter));
      foto = fotografar();
      fecharPop(false);
      preencherPessoas();
      sincronizarFiltros();
      renderTitulo();
      renderEquipe();
      render();
      plano.carregar?.();
    },
  });

  // ---------------------------------------------------------------- início
  foto = fotografar();
  preencherPessoas();
  sincronizarFiltros();
  renderTitulo();
  renderEquipe();
  raiz.classList.add('quadro--pronto');
  render({ foco: null });
  // ?tarefa=id abre o painel dela; &aba=campos ou &aba=arquivos vai direto a eles
  const pedido = new URLSearchParams(location.search), itemDaUrl = pedido.get('tarefa');
  if (tarefa(itemDaUrl)) painelItem.abrir(itemDaUrl, painelItem.abaDoEndereco(pedido.get('aba')));
  else if (itemDaUrl) {
    painelItem.endereco(null);
    avisar('Essa tarefa não está mais neste quadro.');
  }
  document.addEventListener('orbita:abrir-tarefa', (e) => {
    const { quadro, tarefa: id, conversa } = e.detail;
    if (quadro !== document.querySelector('#qd-compartilhado')?.dataset.quadro || !tarefa(id) || raiz.inert) return;
    e.preventDefault();
    fecharPop(false);
    painelItem.abrir(id, conversa ? 0 : painelItem.CAMPOS);
  });
  // ?receber=tarefa&molde=chave vem da tela de moldes: abre as etapas dele, para conferir antes de criar
  if (pedido.get('receber')) {
    const url = new URL(location.href), destino = tarefa(pedido.get('receber'));
    ['receber', 'molde'].forEach((p) => url.searchParams.delete(p));
    history.replaceState(null, '', url);
    if (!destino) avisar('Esse projeto não está mais neste quadro.');
    else if (!modulos.podeEtapas(destino) || ancestrais(destino).length + 1 >= MAX_NIVEIS) avisar(`“${destino.nome}” não pode receber etapas agora.`);
    else modulos.etapas.criar(destino, { molde: pedido.get('molde'), juntar: true });
  }
  // ?projeto-novo=1&molde=chave também vem da tela de moldes
  if (pedido.get('projeto-novo')) {
    const url = new URL(location.href);
    ['projeto-novo', 'molde'].forEach((p) => url.searchParams.delete(p));
    history.replaceState(null, '', url);
    if (projetoNovo) projetoNovo.abrir({ molde: pedido.get('molde') }); else avisar('Só o planejamento pode criar projetos com etapas.');
  }
  // ?pendencias=tarefa vem do aviso, da carteira e de Minhas atividades
  if (pedido.get('pendencias')) {
    const url = new URL(location.href), t = tarefa(pedido.get('pendencias'));
    url.searchParams.delete('pendencias');
    history.replaceState(null, '', url);
    if (t) modulos.pendencias?.abrir(t); else avisar('Essa tarefa não está mais neste quadro.');
  }
  // Abre a visualização pedida mesmo quando o navegador guardou outra aba.
  const visaoDaUrl = new URLSearchParams(location.search).get('visao');
  if (compartilhado && ['saude', 'curva', 'gantt', 'painel'].includes(visaoDaUrl)) {
    modulos.abrirTipo(visaoDaUrl);
    const url = new URL(location.href);
    url.searchParams.delete('visao');
    // &vinculos=tarefa abre a janela dos vínculos dela, assim que o planejamento chega
    const ligar = tarefa(url.searchParams.get('vinculos'));
    url.searchParams.delete('vinculos');
    history.replaceState(null, '', url);
    if (ligar) {
      const relogio = setInterval(() => {
        const elo = porChave(`gantt-elo:${ligar.id}`);
        if (!elo && !plano.estado.dados) return;
        clearInterval(relogio);
        if (elo) elo.click();
        else painelItem.abrir(ligar.id, painelItem.CAMPOS); // sem datas, a tarefa não aparece no Gantt
      }, 150);
    }
  }
})();
