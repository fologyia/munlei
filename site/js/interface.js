/* Peças usadas em todas as páginas do aplicativo: aviso rápido com desfazer, confirmação,
   popover preso a um botão, pedidos ao servidor e tempo relativo. O quadro tem as suas próprias. */
window.orbita = (() => {
  'use strict';
  const TROCAS = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (texto) => String(texto ?? '').replace(/[&<>"']/g, (c) => TROCAS[c]);
  const normal = (texto) => texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

  // ------------------------------------------------------------ servidor
  /** GET sem corpo; com corpo, POST em JSON (ou FormData). Erros chegam com a mensagem pronta para a tela. */
  async function pedir(url, corpo, { sinal } = {}) {
    const formulario = corpo instanceof FormData;
    const cabecalhos = { Accept: 'application/json' };
    if (corpo !== undefined) {
      cabecalhos['X-CSRFToken'] = document.querySelector('[name=csrfmiddlewaretoken]')?.value || '';
      if (!formulario) cabecalhos['Content-Type'] = 'application/json';
    }
    const falha = (mensagem, extra) => Object.assign(new Error(mensagem), extra);
    let resposta, dados = null;
    try {
      resposta = await fetch(url, {
        method: corpo === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store', headers: cabecalhos,
        body: corpo === undefined || formulario ? corpo : JSON.stringify(corpo), keepalive: corpo !== undefined && !formulario,
        signal: sinal || AbortSignal.timeout(15000),
      });
      if ((resposta.headers.get('Content-Type') || '').includes('json')) dados = await resposta.json();
    } catch (erro) {
      if (erro.name === 'AbortError') throw erro;
      throw falha(erro.name === 'TimeoutError' ? 'O servidor demorou a responder. Tente novamente.' : 'Sem conexão com o servidor. Tente novamente.');
    }
    if (resposta.status === 401 || (resposta.redirected && !dados)) throw falha('Sua sessão terminou. Entre novamente.', { status: 401 });
    if (!resposta.ok || !dados) throw falha(dados?.erro || 'Não foi possível concluir. Tente novamente.', { status: resposta.status, dados });
    return dados;
  }

  // ------------------------------------------------------------ aviso rápido
  let aviso = null;
  /** Aviso no rodapé; com `desfazer`, ganha o botão e fica mais tempo na tela. */
  function avisar(texto, { erro = false, desfazer } = {}) {
    if (!aviso) {
      aviso = document.createElement('div');
      aviso.className = 'orb-toast';
      aviso.setAttribute('role', 'status');
      document.body.append(aviso);
    }
    clearTimeout(aviso.relogio);
    aviso.replaceChildren(Object.assign(document.createElement('span'), { textContent: texto }));
    aviso.classList.toggle('is-erro', erro);
    const fechar = () => aviso.classList.remove('is-visivel');
    if (desfazer) {
      const botao = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Desfazer' });
      botao.addEventListener('click', () => { fechar(); desfazer(); });
      aviso.append(botao);
    }
    void aviso.offsetWidth; // o aviso seguinte também entra animado
    aviso.classList.add('is-visivel');
    aviso.relogio = setTimeout(fechar, desfazer ? 10000 : erro ? 6000 : 3500);
  }

  // ------------------------------------------------------------ confirmação
  /** Pergunta numa janela no estilo do aplicativo. Resolve com true ou false. */
  function confirmar({ titulo, texto = '', acao = 'Confirmar', perigo = false }) {
    const janela = document.createElement('dialog');
    janela.className = 'orb-dialogo';
    janela.setAttribute('aria-labelledby', 'orb-dialogo-titulo');
    janela.innerHTML = `<form method="dialog"><h2 id="orb-dialogo-titulo">${esc(titulo)}</h2>${texto ? `<p>${esc(texto)}</p>` : ''}
      <footer><button class="orb-botao orb-botao--secundario" value="nao">Cancelar</button><button class="orb-botao${perigo ? ' orb-botao--perigo' : ''}" value="sim">${esc(acao)}</button></footer></form>`;
    const origem = document.activeElement;
    document.body.append(janela);
    janela.showModal();
    janela.querySelector(perigo ? '[value=nao]' : '[value=sim]').focus();
    janela.addEventListener('pointerdown', (e) => { if (e.target === janela) janela.close('nao'); });
    return new Promise((resolver) => {
      janela.addEventListener('close', () => {
        janela.remove();
        if (origem?.isConnected) origem.focus();
        resolver(janela.returnValue === 'sim');
      });
    });
  }

  // ------------------------------------------------------------ popover
  let aberto = null;
  /**
   * Abre um popover preso ao botão; o mesmo botão fecha. Um de cada vez, com Esc e clique fora.
   * `papel: 'menu'` liga as setas do teclado entre os itens. Devolve { el, fechar, posicionar } ou null.
   */
  function popover(gatilho, op = {}) {
    const { html = '', classe = '', rotulo = '', papel = 'dialog', alinhar = 'inicio', aoFechar } = op;
    const mesmo = aberto?.gatilho === gatilho;
    aberto?.fechar(mesmo);
    if (mesmo) return null;
    const el = document.createElement('div');
    el.className = `orb-pop ${classe}`;
    el.setAttribute('role', papel);
    if (rotulo) el.setAttribute('aria-label', rotulo);
    el.tabIndex = -1;
    el.innerHTML = html;
    // dentro de uma janela aberta, o popover precisa estar nela para receber cliques
    (gatilho.closest('dialog[open]') || document.body).append(el);
    if (el.showPopover) { el.popover = 'manual'; el.showPopover(); }

    function posicionar() {
      const r = gatilho.getBoundingClientRect(), margem = 8;
      const largura = el.offsetWidth, altura = el.offsetHeight;
      const x = alinhar === 'fim' ? r.right - largura : r.left;
      const cabeAbaixo = r.bottom + 6 + altura <= innerHeight - margem;
      const y = cabeAbaixo || r.top < innerHeight - r.bottom ? r.bottom + 6 : r.top - altura - 6;
      el.style.left = `${Math.max(margem, Math.min(x, innerWidth - largura - margem))}px`;
      el.style.top = `${Math.max(margem, Math.min(y, innerHeight - altura - margem))}px`;
    }
    function fechar(devolverFoco = false) {
      if (aberto !== vez) return;
      aberto = null;
      document.removeEventListener('pointerdown', fora, true);
      window.removeEventListener('scroll', posicionar, true);
      window.removeEventListener('resize', posicionar);
      gatilho.setAttribute('aria-expanded', 'false');
      const focado = el.contains(document.activeElement);
      el.remove();
      if ((devolverFoco || focado) && gatilho.isConnected) gatilho.focus();
      aoFechar?.();
    }
    function fora(e) {
      if (!el.contains(e.target) && !gatilho.contains(e.target) && !aviso?.contains(e.target)) fechar();
    }
    const vez = { el, gatilho, fechar, posicionar };
    aberto = vez;
    gatilho.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', fora, true);
    window.addEventListener('scroll', posicionar, true);
    window.addEventListener('resize', posicionar);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        fechar(true);
      } else if (papel === 'menu' && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        e.preventDefault();
        const itens = [...el.querySelectorAll('[role^=menuitem]:not([hidden], :disabled)')];
        const i = itens.indexOf(document.activeElement);
        const proximo = { ArrowDown: i + 1, ArrowUp: i < 0 ? -1 : i - 1, Home: 0, End: -1 }[e.key];
        itens.at(proximo % itens.length)?.focus();
      } else if (papel === 'menu' && e.key === 'Tab') fechar(true);
    });
    posicionar();
    const primeiro = el.querySelector('[autofocus], [aria-current=true], [aria-checked=true]') ||
      (papel === 'menu' ? el.querySelector('[role^=menuitem]') : el);
    primeiro?.focus({ preventScroll: true });
    return vez;
  }

  // ------------------------------------------------------------ tempo e tarefas
  const relativo = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' });
  /** "há 5 minutos", "ontem", e a data por extenso quando passa de uma semana. */
  function tempo(iso) {
    const quando = new Date(iso), agora = new Date(), segundos = (agora - quando) / 1000;
    if (segundos < 60) return 'agora mesmo';
    if (segundos < 3600) return relativo.format(-Math.floor(segundos / 60), 'minute');
    const dia = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const dias = Math.round((dia(agora) - dia(quando)) / 864e5);
    if (!dias) return relativo.format(-Math.floor(segundos / 3600), 'hour');
    if (dias < 7) return `${relativo.format(-dias, 'day')} às ${quando.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
    return quando.toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: quando.getFullYear() === agora.getFullYear() ? undefined : 'numeric' });
  }
  const dataHora = (iso) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'long', timeStyle: 'short' });

  /** Abre a tarefa no próprio quadro, quando ele é o que está na tela; senão, vai até ele. */
  function abrirTarefa(url, quadro, tarefa) {
    const conversa = new URL(url, location.href).searchParams.get('aba') === 'conversa';
    const pedido = new CustomEvent('orbita:abrir-tarefa', { cancelable: true, detail: { quadro, tarefa, conversa } });
    if (document.dispatchEvent(pedido)) location.assign(url);
  }

  return { esc, normal, plural, pedir, avisar, confirmar, popover, tempo, dataHora, abrirTarefa };
})();
