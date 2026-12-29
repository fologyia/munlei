/* Quem entra no quadro: a janela "Compartilhar" (privado, pessoas e convidados) e o modo só leitura.
   As permissões são conferidas no servidor (orbita/acesso.py); aqui a tela só evita oferecer o que não vale. */
(() => {
  'use strict';
  const painel = document.getElementById('qd-compartilhado'), raiz = document.getElementById('quadro');
  if (!painel || !raiz) return;
  const { esc, avisar, pedir, avatar } = window.orbita;
  const LIDO = 'Você pode ver este quadro, mas não alterar.';

  // ------------------------------------------------------------ só leitura
  if (painel.dataset.edita === 'nao') {
    raiz.classList.add('is-leitura');
    const ACOES = new Set(['nova-tarefa', 'nova-tarefa-status', 'lote', 'editar-nome', 'status', 'renomear', 'prazo', 'pessoa', 'novo-grupo',
      'excluir', 'editar-titulo', 'editar-grupo', 'crono', 'menu-criar', 'menu-coluna-k', 'menu-tarefa', 'menu-grupo', 'menu-card', 'kb-arquivo']);
    const MODULOS = new Set(['coluna', 'valor', 'andamento', 'referencia', 'cronometro', 'linha-base', 'vinculos', 'widget', 'realce', 'colunas', 'painel-quadros', 'ferramentas']);
    const muda = (el) => el?.closest?.('[data-acao], [data-mod]');
    const recusar = (e) => {
      const b = muda(e.target);
      if (!b || !raiz.contains(b) || e.target.closest('a[href]') || 'consulta' in b.dataset || !(ACOES.has(b.dataset.acao) || MODULOS.has(b.dataset.mod))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type === 'click') avisar(LIDO);
    };
    for (const tipo of ['click', 'dblclick', 'contextmenu']) document.addEventListener(tipo, recusar, true);
    for (const tipo of ['dragstart', 'submit']) raiz.addEventListener(tipo, (e) => {
      if (tipo === 'submit' && !e.target.matches('[data-subform], .qi-drawer form')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
    raiz.addEventListener('beforeinput', (e) => {
      if (e.target.closest('.qi-drawer, .qd-vista') && !e.target.matches('[type=search]')) { e.preventDefault(); avisar(LIDO); }
    }, true);
    document.querySelector('.qd-topo .qd-titulo')?.insertAdjacentHTML('beforeend', '<span class="aq-selo" title="Seu acesso a este quadro é só de leitura.">Só leitura</span>');
  }

  // ------------------------------------------------------------ compartilhar
  const api = painel.dataset.acesso, botao = document.querySelector('[data-compartilhar]');
  if (!api || !botao) return;
  const NIVEIS = [['editar', 'Pode editar'], ['ver', 'Pode ver']];
  const opcoes = (atual, tirar) => NIVEIS.map(([v, nome]) => `<option value="${v}"${v === atual ? ' selected' : ''}>${nome}</option>`).join('')
    + (tirar ? '<option value="">Remover do quadro</option>' : '');
  const nomes = (lista) => (lista.length > 3 ? `${lista.slice(0, 3).map((p) => p.nome).join(', ')} e mais ${lista.length - 3}` : lista.map((p) => p.nome).join(', '));

  function linha(p, q) {
    const nivel = p.fixo ? `<span class="aq-fixo">${p.nivel === 'ver' ? 'Pode ver' : 'Pode editar'}</span>`
      : `<select data-pessoa="${p.id}" aria-label="O que ${esc(p.nome)} pode fazer"${p.id === painel.dataset.pessoa && q.privado ? ' disabled' : ''}>${p.so_le ? opcoes('ver', true).replace(/<option value="editar">.*?<\/option>/, '') : opcoes(p.nivel, true)}</select>`;
    return `<li>${avatar(p, 30)}
      <span class="aq-nome"><b>${esc(p.nome)}</b><small>${esc(p.papel)}</small></span>${nivel}</li>`;
  }

  function desenhar(dlg, q) {
    const semVer = q.privado ? q.candidatos.filter((p) => p.responsavel) : [];
    const corpo = dlg.querySelector('.gq-campos');
    corpo.innerHTML = `<label class="aq-privado"><input type="checkbox" role="switch" data-privado${q.privado ? ' checked' : ''}>
        <span><b>Quadro privado</b><small>${q.privado ? 'Só quem está nesta lista e o dono da área veem este quadro.' : 'Todos da área veem este quadro. Convidados só entram se estiverem na lista.'}</small></span></label>
      ${semVer.length ? `<p class="aq-alerta">${esc(nomes(semVer))} ${semVer.length === 1 ? 'tem tarefas aqui e não vê' : 'têm tarefas aqui e não veem'} o quadro. Adicione abaixo, se for o caso.</p>` : ''}
      <ul class="aq-lista" aria-label="Quem vê este quadro">${q.pessoas.map((p) => linha(p, q)).join('')}</ul>
      ${q.candidatos.length ? `<div class="aq-linha" data-adicionar><select name="quem" aria-label="Pessoa da área">${q.candidatos.map((p) => `<option value="${p.id}">${esc(p.nome)} · ${esc(p.papel)}</option>`).join('')}</select>
        <select name="nivel" aria-label="O que a pessoa pode fazer">${opcoes('editar')}</select><button type="button" class="orb-botao orb-botao--secundario" data-op="adicionar">Adicionar</button></div>` : ''}
      ${q.pode_convidar ? `<form class="aq-convite" data-convidar><b>Convidar alguém de fora</b><small>O convidado vê só os quadros que você compartilhar com ele, nunca a área inteira.</small>
        <div class="aq-linha"><input type="email" name="email" required maxlength="254" autocomplete="off" placeholder="email@empresa.com" aria-label="E-mail do convidado">
        <select name="nivel" aria-label="O que o convidado pode fazer">${opcoes('ver')}</select><button class="orb-botao orb-botao--secundario">Convidar</button></div></form>` : ''}`;
  }

  async function abrir() {
    const dlg = document.createElement('dialog');
    dlg.className = 'gq-dialogo aq-janela';
    dlg.setAttribute('aria-labelledby', 'aq-titulo');
    dlg.innerHTML = `<div class="aq-corpo"><header><h2 id="aq-titulo">Compartilhar quadro</h2><button type="button" aria-label="Fechar" data-fechar>×</button></header>
      <div class="gq-campos"><p role="status">Carregando…</p></div><p class="gq-erro" role="alert"></p></div>`;
    document.body.append(dlg);
    dlg.addEventListener('close', () => { dlg.remove(); botao.focus(); });
    dlg.querySelector('[data-fechar]').addEventListener('click', () => dlg.close());
    dlg.showModal();
    const erro = dlg.querySelector('.gq-erro');
    let q = null, ocupado = false;
    async function fazer(corpo, url = api) {
      if (ocupado) return null;
      ocupado = true;
      erro.textContent = '';
      dlg.setAttribute('aria-busy', 'true');
      try { return await pedir(url, corpo); } catch (falha) {
        erro.textContent = falha.message;
        if (q) desenhar(dlg, q);
        return null;
      } finally {
        ocupado = false;
        dlg.removeAttribute('aria-busy');
      }
    }
    async function mudar(corpo, texto) {
      const novo = await fazer(corpo);
      if (!novo) return;
      q = novo;
      desenhar(dlg, q);
      document.querySelectorAll('[data-cadeado-quadro]').forEach((el) => { el.hidden = !q.privado; });
      if (texto) avisar(texto);
    }
    dlg.addEventListener('change', (e) => {
      if (e.target.matches('[data-privado]')) void mudar({ privado: e.target.checked }, e.target.checked ? 'Quadro privado: só a lista vê.' : 'Quadro aberto para a área.');
      else if (e.target.dataset.pessoa) void mudar({ pessoa: e.target.dataset.pessoa, nivel: e.target.value }, e.target.value ? 'Acesso atualizado.' : 'Pessoa removida do quadro.');
    });
    dlg.addEventListener('click', (e) => {
      const linha = e.target.closest('[data-op="adicionar"]')?.closest('[data-adicionar]');
      if (linha) void mudar({ pessoa: linha.querySelector('[name=quem]').value, nivel: linha.querySelector('[name=nivel]').value }, 'Pessoa adicionada ao quadro.');
    });
    dlg.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target), email = f.get('email').trim();
      const r = await fazer({ acao: 'convidar', papel: 'convidado', email, quadro: painel.dataset.quadro, nivel: f.get('nivel') }, painel.dataset.pessoas);
      if (!r) return;
      e.target.reset();
      window.orbita.mostrarConvite(r, 'este quadro');
    });
    q = await fazer(undefined);
    if (q) desenhar(dlg, q);
    else dlg.querySelector('.gq-campos').innerHTML = '';
  }
  botao.addEventListener('click', () => void abrir());
})();
