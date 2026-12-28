/* Barra lateral: ordem arrastável e favoritos da lista de quadros e procura de áreas de
   trabalho. Vale em todas as telas da equipe e na demonstração pública. */
(() => {
  const ler = (chave) => {
    try {
      return localStorage.getItem(chave);
    } catch {
      return null;
    }
  };
  const gravar = (chave, valor) => {
    try {
      localStorage.setItem(chave, valor);
    } catch {
      /* A preferência vale só nesta página. */
    }
  };

  /** Põe os quadros na ordem guardada; os que ainda não têm posição ficam no fim. */
  window.ordenarQuadros = (nav) => {
    let ordem;
    try {
      ordem = JSON.parse(ler('orbita-ordem-' + nav.dataset.ordemQuadros));
    } catch {
      return;
    }
    if (!Array.isArray(ordem)) return;
    const itens = new Map(
      [...nav.querySelectorAll('[data-quadro-id]')].map((el) => [el.dataset.quadroId, el]),
    );
    for (const id of ordem) {
      if (!itens.has(id)) continue;
      nav.append(itens.get(id));
      itens.delete(id);
    }
    nav.append(...itens.values());
  };

  for (const nav of document.querySelectorAll('[data-ordem-quadros]')) {
    window.ordenarQuadros(nav);
    for (const botao of nav.parentElement.querySelectorAll('[data-ordenar-quadros]')) {
      botao.addEventListener('click', () => {
        const itens = [...nav.querySelectorAll('[data-quadro-id]')];
        const nome = (el) => el.querySelector('a span').textContent;
        const favorito = (el) => Number(el.hasAttribute('data-favorito-ativo'));
        itens.sort((a, b) => botao.dataset.ordenarQuadros === 'favorito'
          ? favorito(b) - favorito(a) : nome(a).localeCompare(nome(b), 'pt-BR', { numeric: true }));
        nav.append(...itens);
        gravar('orbita-ordem-' + nav.dataset.ordemQuadros, JSON.stringify(itens.map((el) => el.dataset.quadroId)));
        botao.closest('details').open = false;
      });
    }
    let origem = null;
    nav.addEventListener('dragstart', (e) => {
      origem = e.target.closest('[data-quadro-id]');
      if (!origem) return;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', origem.dataset.quadroId);
    });
    nav.addEventListener('dragend', () => {
      origem = null;
    });
    nav.addEventListener('dragover', (e) => {
      if (origem) e.preventDefault();
    });
    nav.addEventListener('drop', (e) => {
      if (!origem) return;
      e.preventDefault();
      const alvo = e.target.closest('[data-quadro-id]');
      if (alvo && alvo !== origem) {
        const itens = [...nav.querySelectorAll('[data-quadro-id]')];
        if (itens.indexOf(origem) < itens.indexOf(alvo)) alvo.after(origem);
        else alvo.before(origem);
        gravar(
          'orbita-ordem-' + nav.dataset.ordemQuadros,
          JSON.stringify([...nav.querySelectorAll('[data-quadro-id]')].map((el) => el.dataset.quadroId)),
        );
      }
      origem = null;
    });
  }

  for (const botao of document.querySelectorAll('[data-favorito]')) {
    const item = botao.closest('[data-quadro-id]');
    const chave = `orbita-favorito:${item.closest('[data-ordem-quadros]').dataset.ordemQuadros}:${item.dataset.quadroId}`;
    let favorito = ler(chave) === '1';
    const atualizar = () => {
      (botao.querySelector('span') || botao).textContent = favorito ? 'Remover dos favoritos' : 'Marcar como favorito';
      item.toggleAttribute('data-favorito-ativo', favorito);
    };
    botao.addEventListener('click', () => {
      favorito = !favorito;
      gravar(chave, favorito ? '1' : '0');
      atualizar();
      botao.closest('details').open = false;
    });
    atualizar();
  }

  const areas = document.querySelector('[data-busca-areas]');
  areas?.addEventListener('input', () => {
    const texto = areas.value.trim().toLocaleLowerCase('pt-BR');
    for (const a of areas.closest('details').querySelectorAll('[data-area]'))
      a.hidden = !a.textContent.toLocaleLowerCase('pt-BR').includes(texto);
  });
})();
