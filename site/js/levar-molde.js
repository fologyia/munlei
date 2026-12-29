/* Tela de moldes: escolher o projeto que vai receber as etapas. A escolha abre o quadro dele já com o molde pronto para
   conferir responsáveis e datas (site/js/etapas-quadro.js); nada é criado aqui. */
(() => {
  'use strict';
  const { esc, pedir, plural } = window.orbita, api = document.currentScript.dataset.destinos;

  function abrir({ levar: molde, nome, tarefas }) {
    const janela = document.createElement('dialog');
    janela.className = 'qm-registro orb-levar';
    janela.setAttribute('aria-labelledby', 'orb-levar-titulo');
    janela.innerHTML = `<header><h2 id="orb-levar-titulo">Adicionar a um projeto</h2><button type="button" data-fechar aria-label="Fechar">×</button></header>
      <p><strong>${esc(nome)}</strong> · ${plural(Number(tarefas), 'etapa', 'etapas')}. Escolha onde colocar. Depois você confere os responsáveis e as datas.</p>
      <input type="search" placeholder="Pesquisar projeto, código ou quadro" aria-label="Pesquisar projeto" autocomplete="off">
      <div class="orb-levar__novo" hidden></div>
      <ul class="orb-levar__lista" aria-label="Projetos"></ul><p role="status">Carregando…</p>`;
    document.body.append(janela);
    const campo = janela.querySelector('input'), novo = janela.querySelector('.orb-levar__novo'), lista = janela.querySelector('ul'), situacao = janela.querySelector('[role=status]');
    let vez = 0, relogio;

    async function procurar() {
      const minha = ++vez, q = campo.value.trim();
      try {
        const r = await pedir(`${api}?${new URLSearchParams({ q })}`);
        if (minha !== vez) return;
        lista.innerHTML = r.tarefas.map((t) => `<li><a href="${esc(t.url)}?${esc(new URLSearchParams({ receber: t.id, molde }))}"><strong>${esc(t.nome)}</strong>
          <small>${esc([t.codigo, t.quadro, t.dentro_de && `dentro de ${t.dentro_de}`].filter(Boolean).join(' · '))}</small><span>${esc(t.status)}</span></a></li>`).join('');
        lista.scrollTop = 0;
        // não depende da pesquisa: quem não achou a NTI cria uma
        novo.hidden = !r.carteiras.length;
        if (!novo.innerHTML) novo.innerHTML = `<span>Projeto novo em</span>${r.carteiras.map((c) => `<a href="${esc(c.url)}?${esc(new URLSearchParams({ 'projeto-novo': 1, molde }))}">${esc(c.nome)}</a>`).join('')}`;
        situacao.textContent = !r.total ? (q ? 'Nenhum projeto em aberto com esse nome.' : 'Nenhum projeto em aberto. Crie um quadro com este molde ou adicione o projeto primeiro.')
          : r.total > r.tarefas.length ? `Mostrando ${r.tarefas.length} de ${r.total}. Pesquise para achar os outros.` : '';
      } catch (erro) {
        if (minha === vez) situacao.textContent = erro.message;
      }
    }
    campo.addEventListener('input', () => { clearTimeout(relogio); relogio = setTimeout(procurar, 250); });
    janela.addEventListener('keydown', (e) => {
      const passo = { ArrowDown: 1, ArrowUp: -1 }[e.key], itens = [...lista.querySelectorAll('a')];
      if (!passo || !itens.length) return;
      e.preventDefault();
      const n = itens.indexOf(document.activeElement) + passo;
      (n < 0 ? campo : itens[Math.min(n, itens.length - 1)]).focus();
    });
    janela.querySelector('[data-fechar]').onclick = () => janela.close();
    janela.addEventListener('close', () => { vez++; clearTimeout(relogio); janela.remove(); });
    janela.showModal();
    campo.focus();
    void procurar();
  }

  document.addEventListener('click', (e) => {
    const botao = e.target.closest('[data-levar]');
    if (botao) abrir(botao.dataset);
  });
})();
