/* A IA do Órbita: a barra discreta no rodapé e o painel que ela abre. O servidor (orbita/agente.py) trabalha em passos curtos;
   enquanto a resposta disser `continua`, esta tela pede o próximo. A conversa fica guardada lá, então trocar de página não a perde. */
(() => {
  'use strict';
  const { api, pessoa, nome, onde } = document.currentScript.dataset;
  const { esc, pedir, icone, avisar, abrirTarefa } = window.orbita, { formatar } = window.orbitaTextoIA;
  const CHAVE = `orbita-ia:${pessoa}`, ABERTA = 'orbita-ia-aberta', RODANDO = 'orbita-ia-rodando', ESPERA = 130000;
  const quadro = document.getElementById('qd-compartilhado')?.dataset.quadro || '';
  const BRILHO = '<svg class="ia-brilho" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M11 3.5c.7 4.9 2.6 6.8 7.5 7.5-4.9.7-6.8 2.6-7.5 7.5-.7-4.9-2.6-6.8-7.5-7.5 4.9-.7 6.8-2.6 7.5-7.5Z"/><path d="M18.5 15c.3 2.1 1.1 2.9 3 3.2-1.9.3-2.7 1.1-3 3.2-.3-2.1-1.1-2.9-3-3.2 1.9-.3 2.7-1.1 3-3.2Z"/></svg>';
  const D = {
    expandir: '<path d="M14 4h6v6m0-6-7 7M10 20H4v-6m0 6 7-7"/>', recolher: '<path d="M20 10h-6V4m0 6 6-6M4 14h6v6m0-6-6 6"/>', fechar: '<path d="m6 6 12 12M18 6 6 18"/>',
    nova: '<path d="M12 5v14M5 12h14"/>', enviar: '<path d="M12 19V5m-6 6 6-6 6 6"/>', feito: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', abrir: '<path d="M7 17 17 7M9 7h8v8"/>', nao: '<path d="M6 12h12"/>',
  };
  const SUGESTOES = quadro
    ? ['Resuma este quadro', 'O que está atrasado aqui e com quem?', 'Me ajude a planejar um projeto novo neste quadro', 'Com o que você pode me ajudar?']
    : ['O que está atrasado comigo?', 'Me ajude a criar um plano para um projeto', 'Ajude-me a começar', 'Com o que você pode me ajudar?'];

  const barra = document.createElement('button');
  barra.type = 'button';
  barra.className = 'ia-barra';
  barra.setAttribute('aria-expanded', 'false');
  barra.setAttribute('aria-controls', 'ia-painel');
  barra.setAttribute('aria-label', 'Pergunte, crie, analise: abrir a IA do Órbita');
  barra.innerHTML = `${BRILHO}<span>Pergunte, crie, analise</span>`;
  const painel = document.createElement('section');
  painel.id = 'ia-painel';
  painel.className = 'ia-painel';
  painel.hidden = true;
  painel.setAttribute('role', 'dialog');
  painel.setAttribute('aria-label', 'IA do Órbita');
  painel.innerHTML = `<header><strong title="${esc(onde)}">${esc(onde)}</strong>
      <button type="button" data-ia="nova" title="Nova conversa" aria-label="Nova conversa" hidden>${icone(D.nova)}</button>
      <button type="button" data-ia="expandir" title="Expandir" aria-label="Expandir" aria-pressed="false">${icone(D.expandir)}</button>
      <button type="button" data-ia="fechar" title="Fechar (Esc)" aria-label="Fechar">${icone(D.fechar)}</button></header>
    <div class="ia-conversa" role="log" aria-live="polite" tabindex="0" aria-label="Conversa"></div>
    <form><div class="ia-caixa"><p class="ia-sobre" hidden></p>
      <textarea rows="1" maxlength="4000" aria-label="O que você quer que a IA faça?" placeholder="Diga o que você precisa…"></textarea>
      <button class="ia-enviar" aria-label="Enviar" title="Enviar (Enter)">${icone(D.enviar)}</button></div>
      <small>O que a IA lê para responder é enviado à OpenAI. Confira o que for importante.</small></form>`;
  document.body.append(barra, painel);
  const lista = painel.querySelector('.ia-conversa'), form = painel.querySelector('form'), campo = painel.querySelector('textarea');
  const enviar = painel.querySelector('.ia-enviar'), sobre = painel.querySelector('.ia-sobre'), nova = painel.querySelector('[data-ia=nova]');

  const guardado = (armario, chave, valor) => {
    try {
      if (valor === undefined) return armario.getItem(chave) || '';
      if (valor) armario.setItem(chave, valor); else armario.removeItem(chave);
    } catch { /* sem armazenamento: a conversa vale só nesta página */ }
    return '';
  };
  let conversa = guardado(localStorage, CHAVE), estado = { mensagens: [], confirmar: [] }, ligada = true;
  let carregada = false, ocupado = false, parando = false, falha = '', tarefa = null, enviada = '', mudou = false, saindo = false;

  // ------------------------------------------------------------ desenho
  const botao = (acao, texto, extra = '') => `<button type="button" data-ia="${acao}" ${extra}>${texto}</button>`;
  function mensagem(m) {
    if (m.de === 'eu') return `<div class="ia-eu">${esc(m.texto)}</div>`;
    if (m.de === 'ia') return `<div class="ia-ela">${formatar(m.texto)}</div>`;
    if (m.de === 'erro') return `<p class="ia-erro">${esc(m.texto)}</p>`;
    const nota = [m.onde && esc(m.onde), m.desfeita && 'Desfeito'].filter(Boolean).join(' · ');
    return `<div class="ia-acao${m.cancelada ? ' is-cancelada' : ''}${m.desfeita ? ' is-desfeita' : ''}${m.link ? ' is-link' : ''}"><i>${icone(m.link ? D.abrir : m.cancelada || m.desfeita ? D.nao : D.feito)}</i>
      <span>${esc(m.texto)}${nota ? `<small>${nota}</small>` : ''}</span>
      ${m.desfazer ? botao('desfazer', 'Desfazer', `data-id="${esc(m.id)}"${ocupado ? ' disabled' : ''}`) : ''}${m.url && !m.desfeita ? `<a href="${esc(m.url)}" data-quadro="${esc(m.quadro || '')}">Abrir</a>` : ''}</div>`;
  }
  function pintar(rolar = true) {
    const { mensagens, confirmar } = estado, partes = mensagens.map(mensagem);
    if (enviada) partes.push(`<div class="ia-eu">${esc(enviada)}</div>`);
    if (!carregada) partes.push('<p class="ia-pensando">Abrindo a conversa</p>');
    else if (!ligada) partes.push('<div class="ia-vazia"><h2>A IA ainda não foi ligada</h2><p>Falta cadastrar a chave da OpenAI na configuração do servidor (<code>OPENAI_API_KEY</code>). Depois disso, é só escrever aqui o que você precisa.</p></div>');
    else if (!mensagens.length && !enviada && !falha) partes.push(`<div class="ia-vazia">${BRILHO}<h2>Olá${nome ? `, ${esc(nome)}` : ''}! O que vamos fazer?</h2><p>Eu consulto seus quadros, crio projetos e tarefas, mudo prazos e responsáveis e respondo perguntas.</p>
      <div class="ia-sugestoes">${SUGESTOES.map((s) => botao('sugestao', esc(s))).join('')}</div></div>`);
    if (confirmar.length && !enviada) partes.push(`<div class="ia-confirmar" role="group" aria-label="Confirmação">${confirmar.map((p) => `<p>${esc(p)}</p>`).join('')}<div>${botao('nao', 'Cancelar', ocupado ? 'disabled' : '')}${botao('sim', 'Confirmar', ocupado ? 'disabled' : '')}</div></div>`);
    if (falha) partes.push(`<div class="ia-erro" role="alert"><p>${esc(falha)}</p></div>`);
    if (ocupado) partes.push(`<p class="ia-pensando">${parando ? 'Parando' : mensagens.at(-1)?.de === 'acao' ? 'Trabalhando' : 'Pensando'}</p>`);
    else if (estado.continua) partes.push(`<p class="ia-retomar">${botao('continuar', falha ? 'Tentar de novo' : 'Continuar de onde parou')}</p>`);
    else if (mudou) partes.push(`<p class="ia-retomar">${botao('recarregar', 'Atualizar esta página para ver as mudanças')}</p>`);
    lista.innerHTML = partes.join('');
    nova.hidden = !mensagens.length;
    campo.disabled = !ligada;
    enviar.classList.toggle('is-parar', ocupado);
    enviar.innerHTML = ocupado ? '<i></i>' : icone(D.enviar);
    enviar.disabled = !ligada || parando || (!ocupado && !campo.value.trim());
    enviar.setAttribute('aria-label', ocupado ? 'Parar' : 'Enviar');
    enviar.title = ocupado ? 'Parar' : 'Enviar (Enter)';
    sobre.hidden = !tarefa;
    if (tarefa) sobre.innerHTML = `Sobre <b>${esc(tarefa.nome)}</b>${botao('sem-tarefa', '×', 'aria-label="Falar do quadro todo"')}`;
    if (rolar) lista.scrollTop = lista.scrollHeight;
  }
  function crescer() {
    campo.style.height = 'auto';
    campo.style.height = `${Math.min(campo.scrollHeight, 160)}px`;
    if (!ocupado) enviar.disabled = !ligada || !campo.value.trim();
  }

  // ------------------------------------------------------------ conversa com o servidor
  const contexto = () => ({ quadro, tarefa: tarefa?.id || '' });
  function receber(dados) {
    const vistas = new Set(estado.mensagens.map((m) => m.id)), desfeitas = new Set(estado.mensagens.filter((m) => m.desfeita).map((m) => m.id));
    const feitas = (dados.mensagens || []).filter((m) => m.de === 'acao' && !m.link && !m.cancelada && (!vistas.has(m.id) || (m.desfeita && !desfeitas.has(m.id))));
    estado = dados;
    conversa = dados.conversa || '';
    guardado(localStorage, CHAVE, conversa);
    if (!feitas.length || !carregada) return;
    document.dispatchEvent(new CustomEvent('orbita:quadro-mudou', { detail: feitas.map((m) => m.quadro).filter(Boolean) }));
    mudou ||= !quadro; // o quadro aberto se atualiza sozinho; as outras telas, só recarregando
  }
  async function passo(corpo) {
    for (let vez = 0; ; vez++) {
      try {
        return receber(await pedir(api, { ...corpo, conversa, ...contexto() }, { sinal: AbortSignal.timeout(ESPERA) }));
      } catch (erro) {
        if (erro.dados?.codigo === 'ocupada' && vez < 60) { await new Promise((r) => setTimeout(r, 1500)); continue; }
        if (erro.dados?.mensagens) receber(erro.dados);
        if (erro.dados?.codigo === 'sem_chave') ligada = false;
        if (erro.status === 404) { conversa = ''; guardado(localStorage, CHAVE, ''); }
        throw erro;
      }
    }
  }
  /** Um pedido e todos os passos dele. */
  async function rodar(corpo) {
    if (ocupado) return;
    ocupado = true;
    falha = '';
    guardado(sessionStorage, RODANDO, 'sim');
    pintar();
    try {
      await passo(corpo);
      enviada = '';
      while (estado.continua && !parando) {
        pintar();
        await passo({ acao: 'continuar' });
      }
    } catch (erro) {
      falha = erro.message;
      if (enviada && estado.mensagens.at(-1)?.texto !== enviada) { campo.value ||= enviada; crescer(); } // o pedido não chegou: volta para o campo
      enviada = '';
    }
    if (saindo) return; // a próxima página segue daqui
    ocupado = parando = false;
    guardado(sessionStorage, RODANDO, '');
    pintar();
    if (painel.hidden) {
      barra.classList.add('is-pronta');
      const fim = falha || estado.confirmar.length ? 'A IA precisa de você.' : 'A IA terminou.';
      avisar(`${fim} Abra a barra no rodapé para ver.`, { erro: Boolean(falha) });
    }
  }
  function mandar(texto) {
    const limpo = texto.trim();
    if (!limpo || ocupado || !ligada || !carregada) return;
    enviada = limpo;
    if (!conversa) guardado(localStorage, CHAVE, conversa = crypto.randomUUID());
    campo.value = '';
    crescer();
    void rodar({ acao: 'enviar', texto: limpo });
  }
  async function carregar() {
    try {
      const dados = await pedir(`${api}?conversa=${encodeURIComponent(conversa)}`);
      ligada = dados.ligada;
      receber(dados);
      carregada = true;
    } catch (erro) {
      carregada = true;
      falha = erro.message;
    }
    // o pedido continuava em andamento quando a página foi trocada
    if (guardado(sessionStorage, RODANDO) && (estado.ocupada || estado.continua)) void rodar({ acao: 'continuar' });
    else pintar();
  }

  // ------------------------------------------------------------ abrir e fechar
  function abrir() {
    if (!painel.hidden) return;
    window.orbita.fecharPopover();
    painel.hidden = false;
    barra.setAttribute('aria-expanded', 'true');
    barra.classList.remove('is-pronta');
    guardado(sessionStorage, ABERTA, 'sim');
    if (!carregada) void carregar();
    pintar();
    crescer();
    campo.focus({ preventScroll: true });
  }
  function fechar() {
    if (painel.hidden) return;
    const focado = painel.contains(document.activeElement);
    painel.hidden = true;
    barra.setAttribute('aria-expanded', 'false');
    guardado(sessionStorage, ABERTA, '');
    if (focado) barra.focus({ preventScroll: true });
  }
  window.addEventListener('pagehide', () => { saindo = true; });
  window.addEventListener('pageshow', () => { saindo = false; });
  barra.addEventListener('click', () => (painel.hidden ? abrir() : fechar()));
  document.addEventListener('pointerdown', (e) => {
    if (!painel.hidden && !painel.contains(e.target) && !barra.contains(e.target) && !e.target.closest?.('.orb-toast')) fechar();
  }, true);
  /** Outras telas chamam a IA já com o assunto: a janela da tarefa, por exemplo. */
  document.addEventListener('orbita:ia', ({ detail }) => { tarefa = detail?.tarefa || null; abrir(); pintar(); });

  painel.addEventListener('keydown', (e) => {
    e.stopPropagation(); // os atalhos do quadro não valem enquanto se escreve aqui
    if (e.key === 'Escape') { e.preventDefault(); fechar(); }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target === campo) { e.preventDefault(); mandar(campo.value); }
  });
  campo.addEventListener('input', crescer);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!ocupado) return mandar(campo.value);
    parando = true;
    pintar(false);
    pedir(api, { acao: 'parar', conversa }).catch(() => {});
  });
  painel.addEventListener('click', (e) => {
    const link = e.target.closest('a[href]');
    if (link && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      const alvo = new URL(link.href), chave = alvo.searchParams.get('tarefa');
      if (chave && link.dataset.quadro) {
        e.preventDefault();
        fechar();
        abrirTarefa(alvo.href, link.dataset.quadro, chave);
      } else if (matchMedia('(max-width: 640px)').matches) fechar(); // no celular o painel cobre a página que vai abrir
      return;
    }
    const b = e.target.closest('[data-ia]');
    if (!b) return;
    const acao = b.dataset.ia;
    if (acao === 'fechar') fechar();
    else if (acao === 'expandir') {
      const grande = painel.classList.toggle('is-grande');
      b.setAttribute('aria-pressed', String(grande));
      b.title = grande ? 'Recolher' : 'Expandir';
      b.setAttribute('aria-label', b.title);
      b.innerHTML = icone(grande ? D.recolher : D.expandir);
    } else if (acao === 'sugestao') mandar(b.textContent);
    else if (acao === 'sim' || acao === 'nao') void rodar({ acao: 'confirmar', aceita: acao === 'sim' });
    else if (acao === 'continuar') void rodar({ acao: 'continuar' });
    else if (acao === 'recarregar') location.reload();
    else if (acao === 'desfazer') void rodar({ acao: 'desfazer', mensagem: b.dataset.id });
    else if (acao === 'sem-tarefa') { tarefa = null; pintar(false); campo.focus(); }
    else if (acao === 'nova' && !ocupado) {
      if (conversa) pedir(api, { acao: 'apagar', conversa }).catch(() => {});
      conversa = falha = '';
      mudou = false;
      guardado(localStorage, CHAVE, '');
      estado = { mensagens: [], confirmar: [] };
      pintar();
      campo.focus();
    }
  });
  // veio de um link da própria conversa; no celular ela cobriria a página que a pessoa pediu para ver
  if (guardado(sessionStorage, ABERTA) && !matchMedia('(max-width: 640px)').matches) { abrir(); campo.blur(); }
  else if (guardado(sessionStorage, RODANDO)) void carregar();
})();
