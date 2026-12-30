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
    }
    const dono = [...document.querySelectorAll('dialog:modal')].at(-1) || document.body; // com uma janela aberta, só dentro dela ele aparece e recebe cliques
    if (aviso.parentNode !== dono) dono.append(aviso);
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
  function confirmar({ titulo, texto = '', acao = 'Confirmar', cancelar = 'Cancelar', perigo = false }) {
    const janela = document.createElement('dialog');
    janela.className = 'orb-dialogo';
    janela.setAttribute('aria-labelledby', 'orb-dialogo-titulo');
    janela.innerHTML = `<form method="dialog"><h2 id="orb-dialogo-titulo">${esc(titulo)}</h2>${texto ? `<p>${esc(texto)}</p>` : ''}
      <footer><button class="orb-botao orb-botao--secundario" value="nao">${esc(cancelar)}</button><button class="orb-botao${perigo ? ' orb-botao--perigo' : ''}" value="sim">${esc(acao)}</button></footer></form>`;
    const origem = document.activeElement;
    document.body.append(janela);
    janela.showModal();
    janela.querySelector(perigo ? '[value=nao]' : '[value=sim]').focus();
    return new Promise((resolver) => {
      janela.addEventListener('close', () => {
        janela.remove();
        if (origem?.isConnected) origem.focus();
        resolver(janela.returnValue === 'sim');
      });
    });
  }

  // ------------------------------------------------------------ convite
  /** O link só aparece uma vez: fica numa janela, que não some com um clique fora. `para`: "a equipe X" ou "este quadro". */
  function mostrarConvite({ convite: { email }, link, enviado }, para) {
    const janela = document.createElement('dialog');
    const assunto = encodeURIComponent('Convite para o Órbita'), corpo = encodeURIComponent(`Olá! Use este link para entrar n${para} no Órbita:\n\n${link}\n\nEle vale por 7 dias.`);
    janela.className = 'orb-dialogo orb-convite';
    janela.dataset.fixa = '';
    janela.setAttribute('aria-labelledby', 'orb-convite-titulo');
    janela.innerHTML = `<form method="dialog"><h2 id="orb-convite-titulo">${enviado ? 'Convite enviado' : 'Convite pronto'}</h2>
      <p>${enviado ? `O Órbita enviou o link para <strong>${esc(email)}</strong>. Se o e-mail não chegar, copie e envie você.` : `Envie este link para <strong>${esc(email)}</strong>. O Órbita não enviou o convite por e-mail.`} Ele vale por 7 dias, serve só para esse e-mail e não aparece de novo aqui.</p>
      <div class="orb-convite__link"><input type="url" readonly value="${esc(link)}" aria-label="Link do convite"><button type="button" class="orb-botao" data-copiar>Copiar link</button></div>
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

  // ------------------------------------------------------------ popover
  let aberto = null;
  /**
   * Abre um popover preso ao botão; o mesmo botão fecha. Um de cada vez, com Esc e clique fora.
   * `papel: 'menu'` liga as setas do teclado entre os itens. Devolve { el, gatilho, fechar } ou null;
   * quem redesenha a tela com ele aberto troca o `gatilho` pelo botão novo.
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
      if (!vez.gatilho.isConnected) return; // o botão saiu da tela: o popover fica onde está
      const r = vez.gatilho.getBoundingClientRect(), margem = 8;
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
      tamanho.disconnect();
      document.removeEventListener('pointerdown', fora, true);
      window.removeEventListener('scroll', posicionar, true);
      window.removeEventListener('resize', posicionar);
      const { gatilho: dono } = vez;
      dono.setAttribute('aria-expanded', 'false');
      const focado = el.contains(document.activeElement);
      el.remove();
      if ((devolverFoco || focado) && dono.isConnected) dono.focus({ preventScroll: !devolverFoco });
      aoFechar?.();
    }
    function fora(e) {
      if (!el.contains(e.target) && !vez.gatilho.contains(e.target) && !aviso?.contains(e.target)) fechar();
    }
    const vez = { el, gatilho, fechar }, tamanho = new ResizeObserver(posicionar); // o conteúdo pode crescer depois de aberto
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
    tamanho.observe(el);
    const primeiro = el.querySelector('[autofocus], [aria-current=true], [aria-checked=true]') ||
      (papel === 'menu' ? el.querySelector('[role^=menuitem]') : el);
    primeiro?.focus({ preventScroll: true });
    return vez;
  }

  /** Fecha o popover que estiver aberto, seja de quem for. */
  const fecharPopover = (devolverFoco = false) => aberto?.fechar(devolverFoco);

  /**
   * Lista de opções dentro de uma caixa: cada clique vale na hora. Item: { id, nome, sinal (HTML pronto antes do nome), nota }.
   * `aoMudar` recebe o Set das marcadas; com `unica`, só uma fica marcada, e `limite` é quantas cabem. `antes`: HTML no começo do cabeçalho.
   */
  function listar(caixa, { rotulo, itens, marcadas = [], unica = false, antes = '', limite = Infinity, aoMudar }) {
    const marcas = new Set(marcadas), longa = itens.length > 8;
    const opcao = (i) => `<button type="button" role="${unica ? 'radio' : 'checkbox'}" data-id="${esc(i.id)}" aria-checked="${marcas.has(i.id)}">${i.sinal || ''}<span>${esc(i.nome)}${i.nota ? `<small>${esc(i.nota)}</small>` : ''}</span></button>`;
    caixa.innerHTML = `<header>${antes}<strong>${esc(rotulo)}</strong>${unica ? '' : '<button type="button" class="orb-link" data-limpar>Limpar</button>'}</header>
      ${longa ? `<input type="search" autocomplete="off" placeholder="Pesquisar" aria-label="Pesquisar em ${esc(rotulo)}">` : ''}
      <div class="orb-escolha__itens" role="${unica ? 'radiogroup' : 'group'}" aria-label="${esc(rotulo)}">${itens.map(opcao).join('')}<p hidden>Nada encontrado.</p></div>`;
    const botoes = [...caixa.querySelectorAll('.orb-escolha__itens > button')], limpar = caixa.querySelector('[data-limpar]');
    const vazio = caixa.querySelector('.orb-escolha__itens > p'), busca = caixa.querySelector('input');
    function pintar() {
      for (const b of botoes) {
        b.setAttribute('aria-checked', String(marcas.has(b.dataset.id)));
        b.disabled = !unica && marcas.size >= limite && !marcas.has(b.dataset.id);
      }
      if (limpar) limpar.hidden = !marcas.size;
    }
    pintar();
    (busca || botoes.find((b) => marcas.has(b.dataset.id)) || botoes[0])?.focus({ preventScroll: true });
    caixa.onclick = (e) => {
      const b = e.target.closest('.orb-escolha__itens > button');
      if (b) {
        const { id } = b.dataset;
        if (unica) { marcas.clear(); marcas.add(id); } else if (!marcas.delete(id)) marcas.add(id);
      } else if (e.target.closest('[data-limpar]')) { marcas.clear(); (busca || botoes[0])?.focus({ preventScroll: true }); }
      else return;
      pintar();
      aoMudar(new Set(marcas));
    };
    caixa.oninput = () => {
      const termo = normal(busca.value.trim());
      itens.forEach((i, k) => { botoes[k].hidden = !normal(`${i.nome} ${i.nota || ''}`).includes(termo); });
      vazio.hidden = botoes.some((b) => !b.hidden);
    };
    caixa.onkeydown = (e) => {
      if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
      e.preventDefault();
      const visiveis = botoes.filter((b) => !b.hidden && !b.disabled), i = visiveis.indexOf(document.activeElement);
      visiveis.at(e.key === 'ArrowDown' ? (i + 1) % visiveis.length : i < 0 ? -1 : i - 1)?.focus();
    };
  }
  /** A mesma lista num popover preso ao botão; com `unica`, escolher fecha. */
  function escolher(gatilho, { alinhar, ...op }) {
    const pop = popover(gatilho, { classe: 'orb-escolha', rotulo: op.rotulo, alinhar });
    if (!pop) return null;
    listar(pop.el, { ...op, aoMudar: (marcas) => { op.aoMudar(marcas); if (op.unica) pop.fechar(true); } });
    return pop;
  }

  /** O desenho de um ícone no mesmo traço de orbita/icone.html. */
  const icone = (miolo) => `<svg class="orb-icone" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${miolo}</svg>`;
  /** A letra da cor da pessoa, a mesma de cor_pessoa em formatos.py. */
  const corDaPessoa = (id) => 'abcdef'[Number(BigInt(`0x${id.replaceAll('-', '')}`) % 6n)];
  /** Iniciais da pessoa num círculo; `p` vem de pessoas_da_equipe. */
  const avatar = (p, tamanho = 28) => `<span class="avatar avatar--round avatar--${p.avatar}" style="--size:${tamanho}px" aria-hidden="true">${esc(p.iniciais)}</span>`;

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

  return { esc, normal, plural, pedir, avisar, confirmar, mostrarConvite, popover, fecharPopover, listar, escolher, icone, avatar, corDaPessoa, tempo, dataHora, abrirTarefa };
})();
