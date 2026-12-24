/* Resumo do dia: na primeira visita de cada dia, em qualquer página, mostra o que a pessoa tem para hoje, amanhã e a
   semana e, se ela permitiu, manda o mesmo resumo como notificação do navegador. O conteúdo vem pronto do servidor
   (orbita/afazeres.py). As cores e os ícones do To Do também ficam aqui, porque a página dele usa os mesmos. */
window.orbitaDia = (() => {
  'use strict';
  const { esc, plural, pedir, avisar, icone, abrirTarefa } = window.orbita;
  const { api, pagina, pessoa, aviso, icone: imagem } = document.currentScript.dataset;
  const PRIORIDADES = {
    urgente: { nome: 'Urgente', cor: '#333333' }, alta: { nome: 'Alta', cor: '#482098' },
    media: { nome: 'Média', cor: '#565bce' }, baixa: { nome: 'Baixa', cor: '#377bc9' },
  };
  const TIPOS = {
    tarefa: { nome: 'Tarefa', cor: '#0073ea', desenho: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8.4 12.3 2.5 2.5 4.7-5.3"/>' },
    reuniao: { nome: 'Reunião', cor: '#a25ddc', desenho: '<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0M15.5 5.8a3 3 0 0 1 0 5.4M17.5 14.2a5.5 5.5 0 0 1 3 4.8"/>' },
    projeto: { nome: 'Projeto', cor: '#037f4c', desenho: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>' },
    outro: { nome: 'Outro', cor: '#c27a00', desenho: '<path d="M7 4h10v16l-5-4-5 4Z"/>' },
  };
  const SINO = '<path d="M7 9a5 5 0 0 1 10 0c0 4 1 5 2 7H5c1-2 2-3 2-7m3 10a2 2 0 0 0 4 0"/>';

  // ------------------------------------------------------------ preferências deste navegador
  const CHAVE = `orbita:dia:${pessoa}`;
  function preferencias() {
    try { return JSON.parse(localStorage.getItem(CHAVE)) || {}; } catch { return {}; }
  }
  function guardar(mudou) {
    try { localStorage.setItem(CHAVE, JSON.stringify({ ...preferencias(), ...mudou })); } catch { /* navegação privada */ }
  }

  // ------------------------------------------------------------ textos
  const em = (iso) => new Date(`${iso}T12:00:00`);
  const limpo = (texto) => texto.replace(/[.,]/g, '').replace(/ de /g, ' ');
  function saudacao() {
    const h = new Date().getHours();
    return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  }
  const NADA = 'Nada marcado para os próximos dias.';
  const grupo = (dados, chave) => dados.grupos.find((g) => g.chave === chave);
  const total = (dados) => dados.grupos.reduce((n, g) => n + g.total, 0);
  function frase(dados) {
    const partes = [['hoje', 'para hoje'], ['amanha', 'para amanhã'], ['semana', 'até domingo'], ['proxima', 'na próxima semana']]
      .map(([chave, quando]) => [grupo(dados, chave)?.total, quando]).filter(([n]) => n).map(([n, quando]) => `${n} ${quando}`);
    const atrasadas = grupo(dados, 'atrasadas').total;
    if (atrasadas) partes.push(plural(atrasadas, 'atrasada', 'atrasadas'));
    return partes.length ? `Você tem ${new Intl.ListFormat('pt-BR').format(partes)}.` : `${NADA} Escreva no Meu To Do o que precisa fazer, ou acompanhe um quadro para ver os prazos dele.`;
  }

  // ------------------------------------------------------------ notificação do navegador
  /** "sem" (o navegador não tem), "default" (ainda não perguntou), "granted" ou "denied". */
  const situacao = () => ('Notification' in window && window.isSecureContext ? Notification.permission : 'sem');
  const ligada = () => situacao() === 'granted' && preferencias().navegador !== false;
  async function registro() {
    const r = await navigator.serviceWorker.register(aviso);
    if (!r.active) {
      const novo = r.installing || r.waiting;
      await new Promise((pronto, falhou) => novo.addEventListener('statechange', () => {
        if (novo.state === 'activated') pronto();
        else if (novo.state === 'redundant') falhou(new Error('O aviso não pôde ser preparado.'));
      }));
    }
    return r;
  }
  async function notificar(dados) {
    const hoje = grupo(dados, 'hoje');
    const linhas = hoje.itens.slice(0, 3).map((i) => [i.nome_prioridade || PRIORIDADES[i.prioridade]?.nome, i.hora, i.titulo].filter(Boolean).join(' · '));
    if (hoje.total > linhas.length) linhas.push(`e mais ${hoje.total - linhas.length}`);
    const resto = dados.grupos.filter((g) => g !== hoje && g.total).map((g) => `${g.nome}: ${g.total}`).join(' · ');
    const titulo = `${saudacao()}, ${dados.nome}! ${hoje.total ? plural(hoje.total, 'item para hoje', 'itens para hoje') : 'Nada para hoje'}`;
    const op = { body: [...linhas, resto].filter(Boolean).join('\n'), icon: imagem, tag: 'orbita-dia', lang: 'pt-BR', data: { url: pagina } };
    try {
      await (await registro()).showNotification(titulo, op);
    } catch { // sem service worker (janela privada, por exemplo)
      const n = new Notification(titulo, op);
      n.onclick = () => { window.focus(); n.close(); location.assign(pagina); };
    }
  }
  const ler = () => pedir(`${api}?resumo=1`);
  /** Pede a permissão (só funciona a partir de um clique) e mostra na hora como o aviso chega. */
  async function permitir() {
    const resposta = await Notification.requestPermission();
    if (resposta === 'granted') {
      guardar({ navegador: true });
      try { await notificar(await ler()); } catch (erro) { avisar(erro.message, { erro: true }); }
    }
    return resposta;
  }

  // ------------------------------------------------------------ painel
  function cartao(i, g) {
    const base = PRIORIDADES[i.prioridade], t = TIPOS[i.tipo];
    const p = i.nome_prioridade ? { nome: i.nome_prioridade, cor: i.cor_prioridade || base?.cor } : base;
    const dia = g.chave === 'atrasadas' ? em(i.data).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' })
      : ['semana', 'proxima'].includes(g.chave) ? em(i.data).toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric' }) : '';
    const detalhe = [[limpo(dia), i.hora].filter(Boolean).join(' '), i.onde, i.com].filter(Boolean).join(' · ');
    return `<li><a href="${esc(i.url)}"${i.tarefa ? ` data-quadro="${esc(i.quadro)}" data-tarefa="${esc(i.tarefa)}"` : ''} style="--p:${p?.cor || '#d0d4e4'}">
      <span class="orb-dia__tipo" style="--cor:${t.cor}" title="${t.nome}">${icone(t.desenho)}<span class="sr-only">${t.nome}: </span></span>
      <span class="orb-dia__texto"><b>${esc(i.titulo)}</b>${detalhe ? `<small>${esc(detalhe)}</small>` : ''}</span>
      ${p ? `<span class="orb-dia__prioridade"><span class="sr-only">Prioridade </span>${esc(p.nome)}</span>` : ''}</a></li>`;
  }
  function coluna(g) {
    const sobra = g.total - g.itens.length;
    return `<section style="--g:${g.cor}" aria-label="${esc(g.nome)}"><h3>${esc(g.nome)}<span>${g.total}</span></h3>
      ${g.total ? `<ul>${g.itens.map((i) => cartao(i, g)).join('')}</ul>${sobra ? `<a class="orb-dia__mais" href="${esc(pagina)}">Mais ${sobra} no meu To Do</a>` : ''}` : '<p>Nada marcado.</p>'}</section>`;
  }
  function rodape() {
    const s = situacao();
    if (s === 'default') return `<button type="button" class="orb-link" data-dia="permitir">${icone(SINO)}Avisar também pelo navegador</button>`;
    if (s === 'denied') return '<small>As notificações estão bloqueadas neste navegador. Para liberar, clique no ícone ao lado do endereço do site.</small>';
    return ligada() ? `<small class="orb-dia__ligado">${icone(SINO)}Este navegador também avisa</small>` : '';
  }
  let janela = null;
  function abrir(dados) {
    janela?.close();
    const colunas = dados.grupos.filter((g) => g.total || ['hoje', 'amanha'].includes(g.chave) || (g.chave === 'semana' && !grupo(dados, 'proxima')) || g.chave === 'proxima');
    // no celular, com uma coluna só, o dia de hoje vem antes das atrasadas
    if (window.matchMedia('(max-width: 640px)').matches) colunas.sort((a, b) => (b.chave === 'hoje') - (a.chave === 'hoje'));
    const vez = janela = document.createElement('dialog');
    vez.className = 'orb-dia';
    vez.setAttribute('aria-labelledby', 'orb-dia-titulo');
    vez.innerHTML = `<header><div><p>${esc(em(dados.hoje).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }))}</p>
        <h2 id="orb-dia-titulo">${saudacao()}, ${esc(dados.nome)}!</h2><p>${esc(frase(dados))}</p></div>
        <button type="button" data-dia="fechar" aria-label="Fechar" title="Fechar">×</button></header>
      <div class="orb-dia__colunas" tabindex="0" role="region" aria-label="O que você tem para fazer">${colunas.map(coluna).join('')}</div>
      <footer><span data-dia-navegador>${rodape()}</span><button type="button" class="orb-link" data-dia="parar">Não mostrar ao entrar</button>
        <a class="orb-botao" href="${esc(pagina)}" autofocus>Abrir meu To Do</a></footer>`;
    document.body.append(vez);
    vez.showModal();
    vez.addEventListener('close', () => { vez.remove(); if (janela === vez) janela = null; });
    vez.addEventListener('pointerdown', (e) => { if (e.target === vez) vez.close(); });
    vez.addEventListener('click', async (e) => {
      const link = e.target.closest('a[data-tarefa]');
      if (link && !(e.ctrlKey || e.metaKey || e.shiftKey)) {
        e.preventDefault();
        vez.close();
        abrirTarefa(link.href, link.dataset.quadro, link.dataset.tarefa);
        return;
      }
      const acao = e.target.closest('[data-dia]')?.dataset.dia;
      if (acao === 'fechar') vez.close();
      else if (acao === 'parar') {
        guardar({ resumo: false });
        vez.close();
        avisar('O resumo não aparece mais ao entrar. Para voltar, use “Aviso diário” no Meu To Do.', { desfazer: () => { guardar({ resumo: true }); avisar('O resumo volta a aparecer todo dia.'); } });
      } else if (acao === 'permitir') {
        await permitir();
        vez.querySelector('[data-dia-navegador]').innerHTML = rodape();
      }
    });
  }

  // ------------------------------------------------------------ uma vez por dia
  let conferindo = false;
  const naPagina = location.pathname === pagina; // a própria lista já mostra tudo
  function hojeAqui() {
    const d = new Date();
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  }
  /** Não interrompe quem está escrevendo nem quem está com uma janela aberta: tenta de novo no minuto seguinte. */
  const ocupada = () => document.hidden || document.querySelector('dialog[open], .orb-pop, .qd-pop') || document.activeElement?.matches('input, textarea, select, [contenteditable=true]');
  async function conferir() {
    const antes = preferencias(), dia = hojeAqui();
    if (conferindo || antes.dia === dia || (antes.resumo === false && !ligada()) || ocupada()) return;
    conferindo = true;
    try {
      const dados = await ler();
      if (ocupada()) return;
      const repetido = preferencias().visto === dados.hoje; // outra aba acabou de mostrar
      guardar({ dia, visto: dados.hoje });
      if (repetido || preferencias().visto !== dados.hoje) return;
      if (ligada()) void notificar(dados).catch(() => {});
      if (antes.resumo === false || naPagina) return;
      // na primeira vez de todas a janela aparece mesmo vazia, para apresentar o To Do
      if (total(dados) || !antes.dia) abrir(dados);
      else avisar(`${saudacao()}, ${dados.nome}! ${NADA}`);
    } catch { /* sem conexão: tenta de novo no minuto seguinte */ } finally { conferindo = false; }
  }
  void conferir();
  setInterval(conferir, 60000);
  document.addEventListener('visibilitychange', conferir);

  return { PRIORIDADES, TIPOS, saudacao, preferencias, guardar, situacao, ligada, permitir, mostrar: async () => abrir(await ler()) };
})();
