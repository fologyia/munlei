(() => {
  const menuMobile = document.querySelector('.orb-menu-mobile');
  menuMobile?.addEventListener('click', () => {
    const aberto = menuMobile.getAttribute('aria-expanded') !== 'true';
    menuMobile.setAttribute('aria-expanded', String(aberto));
    document.querySelector('#orb-menu-lateral')?.classList.toggle('orb-lateral--aberta', aberto);
  });
  // "Mais" fica como a pessoa deixou, e abre quando a página atual está dentro dele
  const mais = document.querySelector('.orb-mais');
  if (mais) {
    const CHAVE = 'orbita-menu-mais';
    try { mais.open = localStorage.getItem(CHAVE) === '1'; } catch { /* sem armazenamento, começa fechado */ }
    if (mais.querySelector('[aria-current="page"]')) mais.open = true;
    mais.querySelector('summary').addEventListener('click', () => {
      try { localStorage.setItem(CHAVE, mais.open ? '0' : '1'); } catch { /* idem */ }
    });
  }

  // menus suspensos: fecham com um clique fora ou com Esc, que devolve o foco ao botão
  const MENUS = ':is(.orb-conta, .ga-opcoes, .orb-seletor-area, .orb-novo-quadro, .orb-menu-lista, .orb-quadro-nav__acoes, .orb-graficos__menu, .orb-acoes-quadro)[open]';
  document.addEventListener('pointerdown', evento => {
    for (const menu of document.querySelectorAll(MENUS)) if (!menu.contains(evento.target)) menu.open = false;
  });
  document.addEventListener('keydown', evento => {
    const menu = evento.key === 'Escape' && evento.target.closest?.(MENUS);
    if (!menu) return;
    menu.open = false;
    menu.querySelector('summary').focus();
  });
  // Os menus precisam sair da área de rolagem lateral, inclusive na última linha.
  for (const menu of document.querySelectorAll('.gq-menu, .orb-novo-quadro > form')) {
    const caixa = menu.parentElement;
    const gatilho = caixa.querySelector('summary');
    const topo = caixa.matches('.orb-acoes-quadro, .ga-opcoes:not(.ga-opcoes--lateral)');
    if (menu.showPopover) menu.popover = 'manual';
    function posicionar() {
      const r = gatilho.getBoundingClientRect();
      const x = topo ? r.right - menu.offsetWidth : r.right + 12;
      const y = topo ? r.bottom + 6 : r.top;
      menu.style.left = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 12)) + 'px';
      menu.style.top = Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 12)) + 'px';
    }
    caixa.addEventListener('toggle', () => {
      if (!caixa.open) {
        menu.hidePopover?.();
        window.removeEventListener('resize', posicionar);
        document.removeEventListener('scroll', rolar, true);
        return;
      }
      menu.showPopover?.();
      menu.scrollTop = 0;
      posicionar();
      window.addEventListener('resize', posicionar);
      document.addEventListener('scroll', rolar, true);
    });
    function rolar(e) {
      if (!menu.contains(e.target)) posicionar();
    }
    menu.querySelector('.gq-atalhos')?.addEventListener('toggle', posicionar);
    if (menu.classList.contains('gq-menu')) {
      menu.addEventListener('click', (e) => {
        if (e.target.closest('button, a')) {
          caixa.open = false;
          gatilho.focus({ preventScroll: true });
        }
      });
    }
  }

  // filtros valem na hora: a página recarrega e o foco volta ao campo que mudou
  const FOCO_FILTRO = 'orbita-foco-filtro';
  try {
    const [pagina, id] = (sessionStorage.getItem(FOCO_FILTRO) || '').split('#');
    sessionStorage.removeItem(FOCO_FILTRO);
    if (id && pagina === window.location.pathname) document.getElementById(id)?.focus({ preventScroll: true });
  } catch { /* sem armazenamento, o foco começa no início da página */ }
  const conteudo = document.querySelector('.orb-conteudo');
  window.addEventListener('pageshow', () => conteudo?.removeAttribute('aria-busy'));
  for (const form of document.querySelectorAll('form[data-auto]')) {
    form.querySelector('button[type="submit"]').hidden = true;
    let espera;
    const enviar = campo => {
      try { sessionStorage.setItem(FOCO_FILTRO, `${window.location.pathname}#${campo.id}`); } catch { /* idem */ }
      form.requestSubmit();
    };
    form.addEventListener('submit', () => {
      clearTimeout(espera);
      conteudo?.setAttribute('aria-busy', 'true');
    });
    form.addEventListener('change', evento => {
      const campo = evento.target;
      clearTimeout(espera);
      if (!['date', 'month'].includes(campo.type)) enviar(campo);
      // digitada, a data muda a cada parte: espera o ano ficar completo
      else if (!campo.value || campo.value >= '1990') espera = setTimeout(enviar, 700, campo);
    });
  }

  for (const form of document.querySelectorAll('[data-consultar-assistente]')) {
    const modo = form.elements.modo;
    const opcoesOnline = form.querySelectorAll('[data-opcao-online]');
    function atualizarModo() {
      for (const opcao of opcoesOnline) opcao.hidden = modo.value !== 'online';
    }
    modo.addEventListener('change', atualizarModo);
    atualizarModo();
    form.addEventListener('submit', () => {
      const botao = form.querySelector('button[type="submit"]');
      botao.textContent = 'Consultando…';
      botao.disabled = true;
    });
  }

  for (const form of document.querySelectorAll('[data-confirmar]')) {
    form.addEventListener('submit', async (evento) => {
      if (form.confirmado) return;
      evento.preventDefault();
      form.confirmado = await window.orbita.confirmar({
        titulo: form.dataset.confirmar, texto: form.dataset.confirmarTexto,
        acao: form.dataset.confirmarAcao || 'Remover', perigo: true,
      });
      if (form.confirmado) form.requestSubmit(evento.submitter);
    });
  }
})();
