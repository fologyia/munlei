/* Importar CSV/XLSX: escolher o arquivo, conferir o mapeamento e a prévia, e só então gravar.
   O servidor lê e valida tudo; aqui só mostramos o resultado. */
window.criarImportador = function (ctx) {
  'use strict';
  const { raiz, esc, anunciar } = ctx;
  const painel = document.getElementById('qd-compartilhado');
  const url = painel?.dataset.planilha;
  if (!url) return null;
  const ACOES = { nova: 'Nova', atualizar: 'Atualizar', igual: 'Sem mudança', erro: 'Fora da importação' };
  const LIMITE = 200;
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  let dialogo, arquivo = null, previa = null, pedido = 0, gravando = false, criarPessoas = false;

  function criar() {
    dialogo = document.createElement('dialog');
    dialogo.className = 'qm-registro qi-importar';
    dialogo.setAttribute('aria-labelledby', 'qi-titulo');
    dialogo.innerHTML = `<header><h2 id="qi-titulo">Importar planilha</h2><form method="dialog"><button aria-label="Fechar importação">×</button></form></header>
      <p class="qm-nota">CSV ou XLSX de até 5 MB, com os títulos das colunas em uma das primeiras linhas. Com uma coluna de código, ID ou EAP, importar de novo atualiza as mesmas tarefas.</p>
      <label class="qi-arquivo">Planilha<input type="file" accept=".csv,.xlsx,text/csv" data-arquivo></label>
      <p class="qm-feriados__erro" role="alert" data-erro></p>
      <div data-previa aria-live="polite"></div>
      <footer><button type="button" class="qd-btn qd-btn--primario" data-gravar disabled>Importar</button></footer>`;
    raiz.append(dialogo);
    dialogo.temRascunho = () => !!arquivo;
    dialogo.addEventListener('change', (e) => {
      if (e.target.matches('[data-arquivo]')) {
        arquivo = e.target.files[0] || null;
        previa = null;
        criarPessoas = false;
        desenhar();
        if (arquivo) conferir({});
      } else if (e.target.matches('[data-aba]')) conferir({ aba: e.target.value });
      else if (e.target.matches('[data-pessoas]')) {
        criarPessoas = e.target.checked;
        conferir({ aba: previa.aba, mapa: previa.mapa, foco: '[data-pessoas]' });
      } else if (e.target.matches('[data-campo]')) {
        const { campo } = e.target.dataset, mapa = { ...previa.mapa }, valor = e.target.value;
        // uma coluna alimenta um campo só: a escolha nova tira a anterior
        for (const k of Object.keys(mapa)) if (String(mapa[k]) === valor) delete mapa[k];
        if (valor === '') delete mapa[campo];
        else mapa[campo] = Number(valor);
        conferir({ aba: previa.aba, mapa, foco: `[data-campo="${campo}"]` });
      }
    });
    dialogo.querySelector('[data-gravar]').onclick = importar;
    // o quadro usa setas e atalhos: nada digitado aqui deve chegar nele
    dialogo.addEventListener('keydown', (e) => e.stopPropagation());
  }

  async function enviar({ aba, mapa, confirmar }) {
    const dados = new FormData();
    dados.set('arquivo', arquivo);
    if (aba) dados.set('aba', aba);
    if (mapa) dados.set('mapa', JSON.stringify(mapa));
    if (criarPessoas) dados.set('criar_pessoas', '1');
    if (confirmar) { dados.set('confirmar', '1'); dados.set('revisao', previa.revisao); }
    try {
      const r = await fetch(url, {
        method: 'POST', credentials: 'same-origin', body: dados,
        headers: { 'X-CSRFToken': painel.querySelector('[name=csrfmiddlewaretoken]').value, Accept: 'application/json' },
      });
      const corpo = await r.json().catch(() => ({}));
      return { ok: r.ok, corpo, erro: corpo.erro || (r.ok ? '' : 'Não foi possível ler a planilha.') };
    } catch {
      return { ok: false, corpo: {}, erro: 'Sem conexão, ou o arquivo mudou no disco. Escolha a planilha de novo.' };
    }
  }

  async function conferir(opcoes) {
    const meu = ++pedido;
    dialogo.querySelector('[data-gravar]').disabled = true;
    erro('');
    if (!previa) dialogo.querySelector('[data-previa]').innerHTML = '<p class="qm-nota" role="status">Lendo a planilha…</p>';
    const r = await enviar(opcoes);
    if (meu !== pedido) return;
    if (r.ok) previa = r.corpo;
    erro(r.erro);
    desenhar();
    if (opcoes.foco) dialogo.querySelector(opcoes.foco)?.focus();
  }

  async function importar() {
    if (gravando || !previa) return;
    gravando = true;
    const botao = dialogo.querySelector('[data-gravar]');
    botao.disabled = true;
    botao.textContent = 'Importando…';
    const r = await enviar({ aba: previa.aba, mapa: previa.mapa, confirmar: true });
    gravando = false;
    if (r.corpo.linhas) previa = r.corpo;
    if (!r.ok) {
      erro(r.erro);
      desenhar();
      return;
    }
    const { nova, atualizar, erro: fora } = previa.totais;
    raiz.dispatchEvent(new CustomEvent('qd-recarregar'));
    raiz.dispatchEvent(new CustomEvent('qd-salvo'));
    dialogo.close();
    anunciar(`Planilha importada: ${plural(nova, 'tarefa nova', 'tarefas novas')} e ${plural(atualizar, 'atualizada', 'atualizadas')}${fora ? `; ${plural(fora, 'linha ficou', 'linhas ficaram')} de fora` : ''}.`);
  }

  const erro = (texto) => { dialogo.querySelector('[data-erro]').textContent = texto || ''; };

  function desenhar() {
    const caixa = dialogo.querySelector('[data-previa]'), botao = dialogo.querySelector('[data-gravar]');
    if (!previa) {
      caixa.innerHTML = '';
      botao.disabled = true;
      botao.textContent = 'Importar';
      return;
    }
    const p = previa, t = p.totais, mudam = (t.nova || 0) + (t.atualizar || 0);
    const aberto = caixa.querySelector('details') ? caixa.querySelector('details').open : !('nome' in p.mapa);
    const ordem = { erro: 0 };
    const linhas = [...p.linhas].sort((a, b) => (ordem[a.acao] ?? (a.avisos.length ? 1 : 2)) - (ordem[b.acao] ?? (b.avisos.length ? 1 : 2)) || a.linha - b.linha);
    const comAviso = p.linhas.filter((l) => l.acao !== 'erro' && l.avisos.length).length;
    caixa.innerHTML = `
      ${p.abas.length > 1 ? `<label class="qi-arquivo">Aba da planilha<select data-aba>${p.abas.map((a) => `<option${a === p.aba ? ' selected' : ''}>${esc(a)}</option>`).join('')}</select></label>` : ''}
      <details class="qi-mapa"${aberto ? ' open' : ''}><summary>Colunas reconhecidas: ${Object.keys(p.mapa).length} de ${p.colunas.length}</summary><div>${p.campos.map(([campo, rotulo]) => `<label>${esc(rotulo)}<select data-campo="${campo}"><option value="">Não importar</option>${p.colunas.map((c, i) => `<option value="${i}"${p.mapa[campo] === i ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>`).join('')}</div></details>
      ${p.fora.length && 'nome' in p.mapa ? `<p class="qm-nota">Ficam de fora: ${esc(p.fora.join(', '))}.</p>` : ''}
      ${p.erro_geral ? `<p class="qm-feriados__erro" role="alert">${esc(p.erro_geral)}</p>` : ''}
      ${p.linhas.length ? `<p class="qi-totais"><b>${t.nova}</b> novas · <b>${t.atualizar}</b> para atualizar · <b>${t.igual}</b> sem mudança · <b class="${t.erro ? 'is-erro' : ''}">${t.erro}</b> com erro${comAviso ? ` · <b>${comAviso}</b> com aviso` : ''}</p>
        ${p.linha_base ? `<p class="qm-nota">Também cria uma nova versão da linha de base, com ${plural(p.linha_base, 'tarefa', 'tarefas')}.</p>` : ''}
        ${p.pessoas_fora.length ? `<label class="qi-pessoas"><input type="checkbox" data-pessoas${p.criar_pessoas ? ' checked' : ''}><span>Cadastrar ${p.pessoas_fora.length === 1 ? 'a pessoa que falta' : `as ${p.pessoas_fora.length} pessoas que faltam`} como responsáveis sem acesso<small>${esc(p.pessoas_fora.join(', '))}</small></span></label>` : ''}
        <div class="qi-tabela"><table><thead><tr><th scope="col">Linha</th><th scope="col">EAP</th><th scope="col">Tarefa</th><th scope="col">Resultado</th></tr></thead><tbody>${linhas.slice(0, LIMITE).map((l) => `<tr class="is-${l.acao}"><td>${l.linha}</td><td>${esc(l.eap)}</td><td>${esc(l.nome) || '—'}${l.grupo ? `<small>${esc(l.grupo)}</small>` : ''}</td><td><b>${ACOES[l.acao]}</b>${[...l.erros, ...l.avisos].map((x) => `<small>${esc(x)}</small>`).join('')}</td></tr>`).join('')}</tbody></table></div>
        ${linhas.length > LIMITE ? `<p class="qm-nota">Mostrando ${LIMITE} de ${linhas.length} linhas; erros e avisos vêm primeiro.</p>` : ''}` : 'nome' in p.mapa ? '<p class="qm-nota">Nenhuma tarefa abaixo dos títulos.</p>' : ''}`;
    botao.disabled = Boolean(p.erro_geral) || !(mudam || p.linha_base);
    botao.textContent = mudam ? `Importar ${plural(mudam, 'tarefa', 'tarefas')}${t.erro ? ` e deixar ${t.erro} de fora` : ''}` : 'Importar';
  }

  return {
    abrir() {
      if (!dialogo) criar();
      arquivo = previa = null;
      pedido++;
      dialogo.querySelector('[data-arquivo]').value = '';
      erro('');
      desenhar();
      dialogo.showModal();
    },
  };
};
