/* Ações compartilhadas pela navegação, pelo quadro e pela biblioteca da equipe. */
(() => {
  'use strict';
  const nav = document.querySelector('[data-biblioteca]');
  if (!nav) return;
  const { esc, avisar, pedir, normal, plural } = window.orbita;
  const painel = document.querySelector('#qd-compartilhado');
  const tabela = document.querySelector('#quadro');
  const biblioteca = (aba) => nav.dataset.biblioteca + '?aba=' + aba;

  // Os menus precisam sair da área de rolagem lateral, inclusive na última linha.
  for (const menu of document.querySelectorAll('.gq-menu, .orb-novo-quadro > form')) {
    const caixa = menu.parentElement;
    const gatilho = caixa.querySelector('summary');
    const topo = caixa.classList.contains('orb-acoes-quadro');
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

  const busca = document.querySelector('.gq-busca');
  busca?.addEventListener('input', () => {
    let total = 0;
    for (const linha of document.querySelectorAll('.gq-biblioteca article')) {
      linha.hidden = !normal(linha.querySelector('h2').textContent).includes(normal(busca.value.trim()));
      if (!linha.hidden) total++;
    }
    document.querySelector('[data-sem-resultados]').hidden = total > 0;
  });

  const chave = (id) => `orbita-tabela:${nav.dataset.ordemQuadros}:${id}`;
  function preferencias(id) {
    try { return JSON.parse(localStorage.getItem(chave(id))) || {}; } catch { return {}; }
  }
  function aplicar(id, op) {
    if (painel?.dataset.quadro !== id || !tabela) return;
    for (const campo of ['linha', 'cabecalho']) {
      const altura = ['36', '48', '60'].includes(op[campo]) ? op[campo] : '36';
      tabela.style.setProperty('--gq-' + campo, altura + 'px');
    }
    tabela.toggleAttribute('data-soltar-tarefa', op.soltar === true);
    tabela.toggleAttribute('data-destacar-atraso', op.destacar === true);
  }
  if (painel && tabela) {
    const id = painel.dataset.quadro;
    aplicar(id, preferencias(id));
    tabela.querySelector('.qd-ferramentas')?.insertAdjacentHTML('beforeend',
      '<button type="button" class="qd-btn qd-btn--sutil gq-mais" title="Configurar tabela" aria-label="Configurar tabela" data-gerir="config">⋯</button>');
  }

  const rotulos = {
    renomear: ['Renomear', 'Salvar nome'], duplicar: ['Duplicar quadro', 'Duplicar'],
    modelo: ['Salvar como modelo', 'Salvar modelo'], usar: ['Usar modelo', 'Criar quadro'],
    tipo: ['Alterar tipo de quadro', 'Salvar tipo'],
    mover: ['Mover para projeto', 'Mover'], config: ['Configurar tabela', 'Salvar configuração'],
    resumo: ['Resumo do quadro', 'Abrir quadro'], restaurar: ['Restaurar', 'Restaurar'],
    arquivar: ['Arquivar quadro', 'Arquivar'], excluir: ['Excluir', 'Mover para a lixeira'],
  };

  function configuracao(op) {
    const altura = (campo, label) => `<label>${label}<select name="${campo}">
      ${['Padrão', 'Média', 'Alta'].map((nome, i) => {
        const h = String(36 + i * 12);
        return `<option value="${h}"${h === op[campo] ? ' selected' : ''}>${nome} · ${h} px</option>`;
      }).join('')}</select></label>`;
    return `<div class="gq-alturas">${altura('cabecalho', 'Altura do cabeçalho')}${altura('linha', 'Altura das linhas')}</div>
      <label class="gq-check"><input type="checkbox" name="fixar" ${op.soltar ? '' : 'checked'}>Fixar a coluna de tarefas</label>
      <label class="gq-check"><input type="checkbox" name="destacar" ${op.destacar ? 'checked' : ''}>Destacar tarefas atrasadas</label>
      <p>Estas preferências valem para sua conta neste navegador.</p>`;
  }

  function previa(q, info) {
    if (!q.linhas) throw new Error('Este quadro não está mais ativo.');
    return `<div class="gq-indicadores"><p>${info}</p><p>Projeto · ${esc(q.projeto_nome || 'Sem projeto')}</p></div>
      <input class="gq-busca" type="search" aria-label="Filtrar tarefas" placeholder="Buscar tarefa, grupo, pessoa ou status">
      <div class="gq-previa"><table>
        <thead><tr><th>Tarefa</th><th>Responsáveis</th><th>Status</th><th>Prazo ou fim</th></tr></thead>
        <tbody>${q.linhas.map((t) => `<tr>
          <td><a href="${esc(q.url)}?tarefa=${encodeURIComponent(t.id)}&amp;aba=campos">${esc(t.nome)}</a><small>${esc(t.grupo)}</small></td>
          <td>${esc(t.pessoas || '—')}</td><td><span data-situacao="${esc(t.status)}">${esc(t.rotulo)}</span></td>
          <td>${t.prazo ? esc(t.prazo.split('-').reverse().join('/')) : '—'}</td>
        </tr>`).join('')}</tbody></table>
        <p ${q.linhas.length ? 'hidden' : ''}>${q.linhas.length ? 'Nenhum resultado para esta busca.' : 'O quadro ainda não tem tarefas.'}</p></div>
      <p><a href="${esc(q.url)}?visao=gantt">Ver Gantt</a> · <a href="${esc(q.url)}?visao=painel">Ver painel</a></p>`;
  }

  function campos(acao, q, id) {
    const nome = (valor, label = 'Nome do quadro') =>
      `<label>${label}<input type="text" name="nome" required maxlength="80" value="${esc(valor.slice(0, 80))}"></label>`;
    const info = q.modelo ? 'Modelo de quadro' : `${plural(q.tarefas, 'tarefa', 'tarefas')} · ${plural(q.abertas, 'aberta', 'abertas')} · ${plural(q.arquivos, 'arquivo', 'arquivos')}`;
    switch (acao) {
      case 'config': return configuracao(preferencias(id));
      case 'renomear': return nome(q.nome, q.modelo ? 'Nome do modelo' : 'Nome do quadro');
      case 'duplicar': return nome('Cópia de ' + q.nome) + `<label>O que copiar
        <select name="conteudo"><option value="tudo">Estrutura e tarefas (${q.tarefas})</option>
        <option value="estrutura">Somente estrutura</option></select></label>
        <p>A cópia será criada sem projeto, anexos, conversas, histórico ou linhas de base.</p>`;
      case 'modelo': return nome(q.nome, 'Nome do modelo') + '<p>Guarde grupos, colunas e visualizações para outros quadros da equipe. As tarefas e o conteúdo dos documentos ficam no original.</p>';
      case 'usar': return nome(q.nome) + '<p>O novo quadro começa com a estrutura do modelo e sem tarefas.</p>';
      case 'tipo': return `<label>Tipo do quadro<select name="tipo">${q.tipos.map(([v, titulo]) =>
        `<option value="${esc(v)}"${v === q.tipo ? ' selected' : ''}>${esc(titulo)}</option>`).join('')}</select></label>
        <p>Em Carteira de projetos, cada linha principal conta como um projeto, mesmo sem NTI. Este quadro tem ${plural(q.principais, 'linha principal', 'linhas principais')}.</p>
        <p>Em Quadro de tarefas, as linhas ficam fora da carteira. O modo automático identifica projetos pela presença da coluna NTI.</p>
        <p>As colunas e as tarefas são preservadas.</p>`;
      case 'mover': {
        const opcoes = [['', 'Sem projeto'], ...q.projetos];
        if (!opcoes.some(([v]) => v === q.projeto)) opcoes.push([q.projeto, q.projeto_nome + ' (arquivado)']);
        return `<label>Projeto de destino<select name="projeto">${opcoes.map(([v, titulo]) =>
          `<option value="${esc(v)}"${v === q.projeto ? ' selected' : ''}>${esc(titulo)}</option>`).join('')}</select></label>
          <p>Projeto atual · ${esc(q.projeto_nome || 'Sem projeto')}</p>` +
          (q.projetos.length ? '' : `<p>Não há projetos disponíveis nesta equipe. <a href="${esc(nav.dataset.novoProjeto)}">Criar projeto</a></p>`);
      }
      case 'resumo': return previa(q, info);
      case 'restaurar': return `<p>${info}</p><p>${q.modelo ? 'O modelo voltará à biblioteca.' : 'O quadro voltará à lista da equipe com suas tarefas e arquivos.'}</p>`;
      case 'arquivar': return `<p>${info}</p><p>O quadro sairá da lista e dos painéis da equipe. Você poderá restaurá-lo em Arquivados.</p>`;
      case 'excluir': return `<p>${info}</p><p>${q.modelo ? 'O modelo irá para a lixeira. Quadros já criados continuam ativos.' : 'O quadro irá para a lixeira da equipe, com todas as tarefas e arquivos.'} Você poderá restaurá-lo depois.</p>`;
    }
  }

  let aberto = false;
  window.gerirQuadro = async (id, acao) => {
    if (aberto) return;
    const alvo = document.querySelector(`[data-gestao][data-id-quadro="${CSS.escape(id)}"]`);
    if (!alvo) return avisar('Atualize a página para carregar este quadro.', { erro: true });
    aberto = true;
    const api = alvo.dataset.gestao;
    const dlg = document.createElement('dialog');
    dlg.className = acao === 'resumo' ? 'gq-dialogo gq-amplo' : 'gq-dialogo';
    dlg.setAttribute('aria-labelledby', 'gq-titulo');
    const [titulo, confirmar] = rotulos[acao];
    dlg.innerHTML = `<form><header><h2 id="gq-titulo">${titulo}</h2><button type="button" aria-label="Fechar" data-cancelar>×</button></header>
      <div class="gq-campos"><p role="status">Carregando…</p></div><p class="gq-erro" role="alert"></p>
      <footer><button type="button" data-cancelar>Cancelar</button><button type="submit" disabled class="orb-botao${acao === 'excluir' ? ' gq-perigo' : ''}">${confirmar}</button></footer></form>`;
    document.body.append(dlg);
    const form = dlg.querySelector('form');
    const enviar = form.querySelector('[type=submit]');
    const erro = form.querySelector('.gq-erro');
    const bloco = form.querySelector('.gq-campos');
    let ocupado = false;
    dlg.addEventListener('close', () => { aberto = false; dlg.remove(); });
    dlg.addEventListener('cancel', (e) => { if (ocupado) e.preventDefault(); });
    dlg.querySelectorAll('[data-cancelar]').forEach((b) => b.addEventListener('click', () => { if (!ocupado) dlg.close(); }));
    dlg.showModal();
    let q;
    try {
      await painel?.aguardarSalvo?.();
      q = await pedir(api + (acao === 'resumo' ? '?previa=1' : ''));
      if (!dlg.open) return;
      if (['excluir', 'restaurar', 'renomear'].includes(acao)) {
        form.querySelector('h2').textContent = titulo + (q.modelo ? ' modelo' : ' quadro');
      }
      bloco.innerHTML = `<strong>${esc(q.nome)}</strong>${campos(acao, q, id)}`;
      if (acao === 'resumo') {
        const filtro = bloco.querySelector('input[type=search]');
        const linhas = [...bloco.querySelectorAll('tbody tr')].map((el) => [el, normal(el.textContent)]);
        filtro.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
        filtro.addEventListener('input', () => {
          const termo = normal(filtro.value.trim());
          for (const [el, texto] of linhas) el.hidden = !texto.includes(termo);
          bloco.querySelector('.gq-previa p').hidden = linhas.some(([el]) => !el.hidden);
        });
        filtro.focus();
      }
      const entrada = form.querySelector('input[type=text], select');
      entrada?.focus();
      entrada?.select?.();
      enviar.disabled = false;
      const destino = form.elements.projeto;
      if (destino) {
        const mudou = () => { enviar.disabled = destino.value === q.projeto; };
        destino.addEventListener('change', mudou);
        mudou();
      }
    } catch (e) {
      bloco.replaceChildren();
      erro.textContent = e.status === 404 ? 'Quadro indisponível. Atualize a página.' : e.message;
      return;
    }
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (ocupado || enviar.disabled) return;
      const dados = new FormData(form);
      ocupado = enviar.disabled = true;
      erro.textContent = '';
      try {
        if (acao === 'config') {
          const op = { linha: dados.get('linha'), cabecalho: dados.get('cabecalho'), soltar: !dados.has('fixar'), destacar: dados.has('destacar') };
          localStorage.setItem(chave(id), JSON.stringify(op));
          aplicar(id, op);
          dlg.close();
          avisar('Configuração da tabela salva.');
          return;
        }
        if (acao === 'resumo') return location.assign(q.url);
        await painel?.aguardarSalvo?.();
        const corpo = { acao, revisao: q.revisao };
        for (const k of ['nome', 'projeto', 'tipo']) if (dados.has(k)) corpo[k] = dados.get(k);
        if (acao === 'duplicar') corpo.estrutura = dados.get('conteudo') === 'estrutura';
        // Evita que o aviso de presença do clique chegue depois do arquivamento.
        if (id === painel?.dataset.quadro && ['excluir', 'arquivar'].includes(acao)) painel.saindo = true;
        const resultado = await pedir(api, corpo);
        if (acao === 'excluir') location.assign(biblioteca('lixeira'));
        else if (acao === 'arquivar') location.assign(biblioteca('arquivados'));
        else if (acao === 'modelo' || (acao === 'restaurar' && q.modelo)) location.assign(biblioteca('modelos'));
        else if (['duplicar', 'usar', 'restaurar'].includes(acao)) location.assign(resultado.url);
        else location.reload();
      } catch (e) {
        if (painel) painel.saindo = false;
        erro.textContent = e.status === 404 ? 'O quadro ou o projeto não está mais disponível.' : e.message;
        ocupado = false;
        enviar.disabled = e.status === 409;
      }
    });
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-gerir]');
    if (b) window.gerirQuadro(b.closest('[data-id-quadro]')?.dataset.idQuadro || painel.dataset.quadro, b.dataset.gerir);
  });
})();
