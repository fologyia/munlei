(() => {
  if (window.self !== window.top) {
    document.body.classList.add('orb-app--incorporado');
    document.addEventListener('keydown', evento => {
      if (evento.key !== 'Escape' || evento.defaultPrevented) return;
      try { window.frameElement?.closest('dialog[open]')?.close(); }
      catch { /* sem acesso ao contexto que incorporou a página */ }
    });
    // quadro e página da equipe não cabem no painel lateral: abrem na janela inteira
    try {
      if (document.querySelector('.orb-quadro')) window.top.location.replace(window.location.href);
      const titulo = window.frameElement?.closest('dialog')?.querySelector('header h2');
      const h1 = document.querySelector('.orb-conteudo h1');
      if (titulo && h1) {
        titulo.textContent = h1.textContent;
        h1.classList.add('sr-only');
      }
    } catch { /* idem */ }
    document.addEventListener('click', evento => {
      const link = evento.target.closest('a[href]');
      if (link && !link.target && link.origin === window.location.origin
          && /^\/app\/((equipes|quadros)\/[0-9a-f-]{36}\/)?$/.test(link.pathname)) link.target = '_top';
    }, true);
  }
  const menuMobile = document.querySelector('.orb-menu-mobile');
  menuMobile?.addEventListener('click', () => {
    const aberto = menuMobile.getAttribute('aria-expanded') !== 'true';
    menuMobile.setAttribute('aria-expanded', String(aberto));
    document.querySelector('#orb-menu-lateral')?.classList.toggle('orb-lateral--aberta', aberto);
  });
  const painelExtra = document.querySelector('#orb-painel-extra');
  if (painelExtra) {
    const quadro = painelExtra.querySelector('iframe');
    document.querySelector('#orb-menu-lateral')?.addEventListener('click', evento => {
      const link = evento.target.closest('.orb-mais a, a[data-abrir-extra]');
      if (!link || evento.button !== 0 || evento.ctrlKey || evento.metaKey || evento.shiftKey || evento.altKey) return;
      evento.preventDefault();
      const nome = link.querySelector('span')?.firstChild?.textContent.trim() || link.textContent.trim();
      painelExtra.querySelector('h2').textContent = nome;
      quadro.title = nome;
      quadro.src = link.href;
      painelExtra.showModal();
    });
    painelExtra.querySelector('[data-fechar-extra]').addEventListener('click', () => painelExtra.close());
    painelExtra.addEventListener('close', () => { quadro.src = 'about:blank'; });
  }
  const mais = document.querySelector('.orb-mais');
  if (mais?.querySelector('[aria-current="page"]')) mais.open = true;

  // menus suspensos: fecham com um clique fora ou com Esc, que devolve o foco ao botão
  const MENUS = ':is(.orb-conta, .orb-seletor-area, .orb-novo-quadro, .orb-quadro-nav__acoes, .orb-graficos__menu, .orb-acoes-quadro)[open]';
  document.addEventListener('pointerdown', evento => {
    for (const menu of document.querySelectorAll(MENUS)) if (!menu.contains(evento.target)) menu.open = false;
  });
  document.addEventListener('keydown', evento => {
    const menu = evento.key === 'Escape' && evento.target.closest?.(MENUS);
    if (!menu) return;
    menu.open = false;
    menu.querySelector('summary').focus();
  });
  document.querySelector('.orb-acoes-quadro .orb-relatorio-nav')?.addEventListener('click', evento => {
    if (evento.target.closest('a, button')) evento.currentTarget.parentElement.open = false;
  });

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

  const contador = document.querySelector('[data-contador-avisos]');
  if (contador) {
    async function atualizarContador() {
      if (document.visibilityState !== 'visible') return;
      try {
        const resposta = await fetch(contador.dataset.contadorAvisos, { signal: AbortSignal.timeout(5000) });
        if (!resposta.ok || resposta.redirected) return;
        const { pendentes } = await resposta.json();
        contador.textContent = pendentes > 99 ? '99+' : pendentes;
        contador.hidden = !pendentes;
      } catch { /* o contador volta a consultar na próxima atualização */ }
    }
    setInterval(atualizarContador, 30000);
    window.addEventListener('focus', atualizarContador);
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
    form.addEventListener('submit', (evento) => {
      if (!window.confirm(form.dataset.confirmar)) evento.preventDefault();
    });
  }

  const convite = document.querySelector('[data-copiar]');
  convite?.querySelector('button').addEventListener('click', async () => {
    const campo = convite.querySelector('input');
    const feedback = convite.querySelector('[role="status"]');
    try {
      await navigator.clipboard.writeText(campo.value);
      feedback.textContent = 'Link copiado.';
    } catch {
      campo.focus();
      campo.select();
      feedback.textContent = 'O link está selecionado para copiar.';
    }
  });

  const secao = document.querySelector('[data-importar]');
  if (!secao) return;
  const previa = secao.querySelector('[data-previa]');
  const feedback = secao.querySelector('[data-feedback]');
  const botao = secao.querySelector('button');
  let documento;
  try {
    const ativo = localStorage.getItem('orbita-demo-atual') || '';
    const chave = /^q[a-z0-9]{1,39}$/.test(ativo) ? `orbita-quadro-v1-${ativo}` : 'orbita-quadro-v1';
    const dados = JSON.parse(localStorage.getItem(chave));
    if (typeof dados?.titulo === 'string' && Array.isArray(dados.grupos) && Array.isArray(dados.tarefas)) {
      documento = { titulo: dados.titulo, grupos: dados.grupos, tarefas: dados.tarefas, layout: dados.layout };
    }
  } catch {
    previa.textContent = 'O quadro da demonstração não pôde ser lido neste navegador.';
    return;
  }
  if (!documento) {
    previa.textContent = 'Para importar, faça uma alteração no quadro de demonstração neste navegador.';
    return;
  }
  const { grupos, tarefas, titulo } = documento;
  previa.textContent = `“${titulo}” · Grupos ${grupos.length} · Tarefas ${tarefas.length}. Os responsáveis fictícios precisarão ser reatribuídos.`;
  botao.hidden = false;
  if (tarefas.some(t => t.referencias?.some(r => r.tipo === 'local'))) {
    previa.textContent += ' Envie os arquivos locais para a biblioteca após importar.';
  }
  let operacao;
  botao.addEventListener('click', async () => {
    botao.disabled = true;
    feedback.textContent = 'Importando o quadro…';
    try {
      operacao ||= crypto.randomUUID();
      const resposta = await fetch(secao.dataset.importar, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': document.querySelector('[name="csrfmiddlewaretoken"]').value,
        },
        body: JSON.stringify({ operacao, documento }),
        signal: AbortSignal.timeout(12000),
      });
      const dados = resposta.headers.get('Content-Type')?.includes('application/json') ? await resposta.json() : null;
      if (resposta.ok && dados?.url) window.location.assign(dados.url);
      else feedback.textContent = dados?.erro || 'O quadro não pôde ser importado. Verifique o acesso à equipe.';
    } catch {
      feedback.textContent = 'A importação não foi confirmada. Tente novamente.';
    } finally {
      botao.disabled = false;
    }
  });
})();
