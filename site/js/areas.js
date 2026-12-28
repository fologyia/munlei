/* A área contém todos os quadros e participantes. Ações exclusivas do dono. */
(() => {
  const { esc, normal, pedir, plural } = window.orbita;
  const busca = document.querySelector('[data-filtrar-areas]');
  busca?.addEventListener('input', () => {
    const termo = normal(busca.value.trim());
    let total = 0;
    for (const el of document.querySelectorAll('[data-area-nome]')) {
      el.hidden = !normal(el.dataset.areaNome).includes(termo);
      if (!el.hidden) total++;
    }
    document.querySelector('[data-busca-vazia]').hidden = total > 0;
  });

  const titulos = {
    editar: ['Editar área de trabalho', 'Salvar alterações'],
    arquivar: ['Arquivar área de trabalho', 'Arquivar área'],
    excluir: ['Excluir área de trabalho', 'Mover para a lixeira'],
    restaurar: ['Restaurar área de trabalho', 'Restaurar área'],
  };
  function campos(a, acao) {
    if (acao === 'editar') {
      return `<div class="ga-identidade">
        <span data-amostra class="eq-inicial" data-cor-area="${esc(a.cor)}" aria-hidden="true">${esc(Array.from(a.nome)[0].toUpperCase())}</span>
        <label>Nome da área<input type="text" name="nome" required maxlength="80" value="${esc(a.nome)}"></label>
      </div>
      <fieldset><legend>Cor da área</legend><div class="ga-cores">
        ${a.cores.map(([cor, nome]) => `<label title="${esc(nome)}" data-cor-area="${esc(cor)}">
          <input aria-label="${esc(nome)}" type="radio" name="cor" value="${esc(cor)}" ${cor === a.cor ? 'checked' : ''}>
        </label>`).join('')}
      </div></fieldset>
      <label>Descrição (opcional)<textarea name="descricao" rows="3" maxlength="240" placeholder="Para que a equipe usa esta área?">${esc(a.descricao)}</textarea></label>`;
    }
    const mensagens = {
      arquivar: 'A área ficará indisponível para todos. Você poderá reativá-la em Áreas de trabalho → Arquivadas.',
      excluir: 'A área inteira vai para a lixeira. Os membros perdem o acesso e os convites pendentes são cancelados. Você poderá restaurar a área com seus dados.',
      restaurar: 'Os membros voltarão a ter acesso com as permissões anteriores. Quadros arquivados e excluídos continuam como estavam.',
    };
    return `<strong>${esc(a.nome)}</strong>
      <p>${plural(a.pessoas, 'pessoa', 'pessoas')} · ${plural(a.quadros, 'quadro ativo', 'quadros ativos')} · ${plural(a.projetos, 'projeto cadastrado', 'projetos cadastrados')}</p>
      <p>${mensagens[acao]}</p>
      ${acao === 'excluir' ? '<label class="gq-check"><input type="checkbox" name="confirmar" required>Quero excluir a área inteira e todos os seus quadros.</label>' : ''}`;
  }

  async function abrir(botao) {
    if (document.querySelector('.ga-dialogo[open]')) return;
    const { areaApi, areasUrl, areaUrl } = botao.closest('[data-area-api]').dataset;
    const acao = botao.dataset.acaoArea;
    const [titulo, confirmar] = titulos[acao];
    const painel = document.querySelector('#qd-compartilhado');
    const equipe = document.querySelector('[data-equipe]');
    const dlg = document.createElement('dialog');
    dlg.className = 'gq-dialogo ga-dialogo';
    dlg.setAttribute('aria-labelledby', 'ga-titulo');
    dlg.innerHTML = `<form><header><h2 id="ga-titulo">${titulo}</h2><button type="button" data-cancelar aria-label="Fechar">×</button></header>
      <div class="gq-campos"><p role="status">Carregando…</p></div>
      <p class="gq-erro" role="alert"></p>
      <footer><button type="button" data-cancelar>Cancelar</button>
      <button type="submit" class="orb-botao${acao === 'excluir' ? ' gq-perigo' : ''}" disabled>${confirmar}</button></footer></form>`;
    document.body.append(dlg);
    const form = dlg.querySelector('form');
    const bloco = form.querySelector('.gq-campos');
    const erro = form.querySelector('.gq-erro');
    const enviar = form.querySelector('[type=submit]');
    let ocupado = false;
    dlg.addEventListener('close', () => dlg.remove());
    dlg.addEventListener('cancel', (e) => { if (ocupado) e.preventDefault(); });
    for (const b of dlg.querySelectorAll('[data-cancelar]')) b.addEventListener('click', () => { if (!ocupado) dlg.close(); });
    dlg.showModal();
    let area;
    try {
      await painel?.aguardarSalvo?.();
      await equipe?.aguardarArea?.();
      area = await pedir(areaApi);
      if (!dlg.open) return;
      bloco.innerHTML = campos(area, acao);
      enviar.disabled = false;
      if (acao === 'editar') {
        const nome = form.elements.nome;
        const amostra = bloco.querySelector('[data-amostra]');
        form.addEventListener('input', () => {
          amostra.dataset.corArea = form.elements.cor.value;
          amostra.textContent = (Array.from(nome.value.trim())[0] || '·').toUpperCase();
          enviar.disabled = !nome.value.trim();
        });
        nome.focus();
        nome.select();
      }
      if (acao === 'excluir') {
        enviar.disabled = true;
        form.elements.confirmar.addEventListener('change', (e) => { enviar.disabled = !e.target.checked; });
      }
    } catch (e) {
      bloco.replaceChildren();
      erro.textContent = e.status === 404 ? 'A área está indisponível. Atualize a página.' : e.message;
      return;
    }
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (ocupado || enviar.disabled) return;
      ocupado = enviar.disabled = true;
      erro.textContent = '';
      try {
        const dados = { acao, revisao: area.revisao };
        if (acao === 'editar') Object.assign(dados, Object.fromEntries(new FormData(form)));
        if (acao === 'excluir') dados.confirmar = form.elements.confirmar.checked;
        await painel?.aguardarSalvo?.();
        if (painel && ['arquivar', 'excluir'].includes(acao)) painel.saindo = true;
        await pedir(areaApi, dados);
        if (acao === 'restaurar') location.assign(areaUrl);
        else if (acao === 'editar') location.reload();
        else location.assign(areasUrl + '?aba=' + (acao === 'arquivar' ? 'arquivadas' : 'lixeira'));
      } catch (e) {
        if (painel) painel.saindo = false;
        erro.textContent = e.message;
        ocupado = false;
        enviar.disabled = e.status === 409;
      }
    });
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-acao-area]');
    if (b) void abrir(b);
  });
})();
