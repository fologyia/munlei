/* Edição de colunas. Só alteramos o quadro ao confirmar o formulário. */
window.criarConfiguracaoColunas = function (ctx, funcoes) {
  'use strict';
  const { raiz, dados, esc, ico, normalizar, abrirPop, fecharPop, uid, edicao, ui, registrarDesfazer } = ctx;
  const { extras, guardarDescricao, larguraIdeal, trocarNaFormula, usaNaFormula, layout, aba, tipos, unicas, quadros, categoria, etiquetas, tagsDe, valor, visivel, concluir, escolha, entrada, escolhasDe } = funcoes;
  const paleta = ['#0073ea', '#00a779', '#fdab3d', '#df2f4a', '#784bd1', '#0086a8', '#ef6a98', '#536178'];
  const padrao = {
    feito: '#00c875', andamento: '#fdab3d', parado: '#df2f4a', nao: '#c4c4c4',
    verificacao: '#5559df', aprovacao: '#9346c9', correcao: '#c4500f', cancelado: '#66707f',
    Urgente: '#333333', Alta: '#482098', Média: '#565bce', Baixa: '#377bc9',
  };
  const hex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  const fixa = (c) => ['status', 'prioridade'].includes(c.tipo);
  const vinculada = (c) => unicas.includes(c.tipo) || ['pessoa', 'status', 'crono', 'prazo'].includes(c.id);
  function contraste(cor) {
    const [r, g, b] = cor.slice(1).match(/../g).map(x => {
      const v = parseInt(x, 16) / 255;
      return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
    });
    return r * .2126 + g * .7152 + b * .0722 > .215 ? '#101425' : '#ffffff';
  }
  function estiloOpcao(c, v) {
    if (!fixa(c) && !c.cores?.length) return { cor: '', texto: '' };
    const i = fixa(c) ? etiquetas(c, true).findIndex(([id]) => id === v)
      : c.opcoes?.findIndex(x => normalizar(x) === normalizar(v)) ?? -1;
    const cor = hex(c.cores?.[i]) ? c.cores[i] : fixa(c) && hex(padrao[v]) ? padrao[v] : '';
    return { cor, texto: cor ? contraste(cor) : '' };
  }
  function dialogo(b, titulo, corpo, botao, salvar, classe = '') {
    const el = abrirPop(b, {
      tipo: 'dialog', rotulo: titulo, classe: 'qm-editor cfg-col ' + classe, focar: 'input[type=text],select,[data-cancelar]',
      html: `<form class="qm-form"><strong>${esc(titulo)}</strong>${corpo}
        <div class="cfg-erro" role="alert"></div><footer>
        <button type="button" data-cancelar class="qd-btn qd-btn--sutil">Cancelar</button>
        <button type="submit" class="qd-btn qd-btn--primario">${esc(botao)}</button></footer></form>`,
    });
    const form = el.querySelector('form');
    form.querySelector('[data-cancelar]').onclick = () => fecharPop(true);
    form.onsubmit = e => {
      e.preventDefault();
      const erro = salvar(new FormData(form), form);
      if (erro) form.querySelector('[role=alert]').textContent = erro;
    };
    return form;
  }
  function localizar(id, b) {
    const grupo = b.closest('.qd-grupo')?.dataset.grupo, ramo = b.closest('[data-ramo]')?.dataset.ramo;
    concluir();
    const seletor = (ramo ? `[data-ramo="${CSS.escape(ramo)}"] ` : '.qd-grupo > .qd-tabela > thead ') + `[data-mod="coluna"][data-id="${CSS.escape(id)}"]`;
    const alvo = (grupo && raiz.querySelector(`.qd-grupo[data-grupo="${CSS.escape(grupo)}"] ${seletor}`)) || raiz.querySelector(seletor);
    alvo?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    alvo?.focus({ preventScroll: true });
  }
  function configurar(b, c) {
    const tarefa = c.id === 'nome', [min, max] = tarefa ? [160, 900] : [60, 800];
    const sub = !!b.closest('.qd-subtabela');
    const guardada = sub ? aba().subvista?.larguras?.[c.id] : tarefa ? aba().largura_tarefa : c.largura;
    const naTela = Math.round(b.closest('th')?.getBoundingClientRect().width || 0);
    const cores = [...new Set([...paleta, ...(hex(c.cor) ? [c.cor.toLowerCase()] : [])])];
    const form = dialogo(b, 'Personalizar coluna', entrada('Nome', 'nome', c.nome, 'text', 'required maxlength="80"') +
      (tarefa ? '' : `<label>Descrição<textarea name="descricao" rows="2" maxlength="1000" placeholder="O que esta coluna significa. Aparece no ⓘ do cabeçalho.">${esc(c.descricao || '')}</textarea></label>`) +
      `<fieldset class="cfg-largura"><legend>Largura</legend>
        <div><input type="range" name="largura" min="${min}" max="${max}" value="${Math.min(max, Math.max(min, guardada || naTela || 140))}" aria-label="Largura da coluna"><output></output></div>
        <div><button type="button" data-largura="conteudo">Ajustar ao conteúdo</button><button type="button" data-largura="padrao">Largura padrão</button></div></fieldset>` +
      (tarefa ? '<p class="qm-nota">O nome e a largura da primeira coluna valem para esta visualização.</p>' :
        `<fieldset class="cfg-cores"><legend>Cor do cabeçalho</legend>
          <label title="Sem cor"><input type="radio" name="cor" value=""${c.cor ? '' : ' checked'} aria-label="Sem cor"><i></i></label>
          ${cores.map((x, i) => `<label><input type="radio" name="cor" value="${x}"${c.cor?.toLowerCase() === x ? ' checked' : ''} aria-label="Cor ${i + 1}"><i style="background:${x}"></i></label>`).join('')}
          <label class="cfg-cores__outra" title="Outra cor"><input type="color" aria-label="Escolher outra cor" value="${hex(c.cor) ? c.cor : '#0073ea'}"></label></fieldset>${extras.camposFormato(c)}`),
      'Salvar', f => {
        const nome = f.get('nome').trim();
        if (!nome) return 'Informe um nome.';
        const vista = sub ? (aba().subvista ||= {}) : aba();
        if (tarefa) vista.nome_tarefa = nome; else c.nome = nome;
        const obj = sub ? (vista.larguras ||= {}) : tarefa ? vista : c;
        const k = sub ? c.id : tarefa ? 'largura_tarefa' : 'largura';
        if (escolhida) obj[k] = escolhida; else delete obj[k];
        if (sub && !Object.keys(obj).length) delete vista.larguras;
        if (!tarefa) {
          guardarDescricao(c, f.get('descricao'));
          if (hex(f.get('cor'))) c.cor = f.get('cor'); else delete c.cor;
          extras.lerFormato(c, f);
        }
        concluir(b.dataset.k);
      });
    // sem mexer no controle, a coluna continua na largura padrão do tipo dela
    let escolhida = guardada;
    const regua = form.elements.largura, medida = form.querySelector('output');
    const mostrar = () => { medida.textContent = escolhida ? `${escolhida} px` : 'Padrão'; };
    regua.oninput = () => { escolhida = Number(regua.value); mostrar(); };
    form.querySelector('.cfg-largura').onclick = e => {
      const modo = e.target.dataset.largura;
      if (!modo) return;
      escolhida = modo === 'conteudo' ? larguraIdeal(c.id, sub) : undefined;
      if (escolhida) regua.value = escolhida;
      mostrar();
    };
    mostrar();
    if (!tarefa) form.querySelector('.cfg-cores__outra input').oninput = e => {
      const outra = e.target.value, bola = form.querySelector('.cfg-cores [data-outra]') || e.target.parentElement.previousElementSibling.cloneNode(true);
      bola.dataset.outra = '';
      Object.assign(bola.querySelector('input'), { value: outra, checked: true });
      bola.querySelector('input').setAttribute('aria-label', 'Outra cor');
      bola.querySelector('i').style.background = outra;
      e.target.parentElement.before(bola);
    };
  }
  /** Arraste por ponteiro e teclado para opções, colunas e cartões. */
  function ordenarPorAlca(raizLista, tipo, confirmar) {
    const horizontal = tipo === 'coluna', cartao = tipo === 'cartao';
    const eixo = horizontal ? 'clientX' : 'clientY', inicio = horizontal ? 'left' : 'top';
    const tamanho = horizontal ? 'width' : 'height', rolagem = horizontal ? 'scrollLeft' : 'scrollTop';
    const seletor = horizontal ? '[data-drop-status]' : cartao ? '.qd-card' : '.cfg-item';
    const alca = e => e.target.closest(cartao ? '[data-ordenar-cartao]' : '[data-ordenar-etiqueta]');
    const mover = (item, pos) => {
      const lista = item.parentElement;
      const alvo = lista.children[pos];
      if (!alvo || alvo === item) return;
      lista.insertBefore(item, [...lista.children].indexOf(item) < pos ? alvo.nextSibling : alvo);
    };
    function salvar(item) {
      const itens = [...item.parentElement.children];
      ctx.anunciar(`Posição ${itens.indexOf(item) + 1} de ${itens.length}.`);
      confirmar(itens, cartao ? item.dataset.id : item.dataset.dropStatus || item.dataset.chave);
    }
    raizLista.addEventListener('keydown', e => {
      const botao = alca(e);
      if (!botao) return;
      const item = botao.closest(seletor), itens = [...item.parentElement.children], i = itens.indexOf(item);
      const pos = { Home: 0, End: itens.length - 1,
        [horizontal ? 'ArrowLeft' : 'ArrowUp']: i - 1, [horizontal ? 'ArrowRight' : 'ArrowDown']: i + 1 }[e.key];
      if (pos == null) return;
      e.preventDefault();
      e.stopPropagation();
      if (!itens[pos] || i === pos) return;
      mover(item, pos);
      botao.focus({ preventScroll: true });
      botao.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      salvar(item);
    });
    raizLista.addEventListener('pointerdown', e => {
      const botao = alca(e);
      if (!botao || e.button !== 0 || !e.isPrimary) return;
      e.preventDefault();
      const item = botao.closest(seletor), lista = item.parentElement;
      const itens = [...lista.children], original = itens.indexOf(item);
      // No layout móvel, a página pode rolar no lugar da lista de cartões.
      const rolarPagina = cartao && lista.scrollHeight <= lista.clientHeight;
      const area = rolarPagina ? document.scrollingElement : lista;
      const base = item.getBoundingClientRect()[inicio], deslocamento = area[rolagem];
      const centros = itens.map(x => {
        const r = x.getBoundingClientRect();
        return r[inicio] + r[tamanho] / 2;
      });
      const eventos = new AbortController(), opt = { signal: eventos.signal };
      const id = e.pointerId;
      let ponto = e[eixo], quadro, pos = original, ativo = false;
      function pintar() {
        if (!lista.isConnected) return terminar(true);
        const r = lista.getBoundingClientRect();
        const min = rolarPagina ? 0 : r[inicio];
        const max = rolarPagina ? window.innerHeight : min + r[tamanho];
        const velocidade = ponto < min + 32 ? -1 : ponto > max - 32 ? 1 : 0;
        if (velocidade && (!rolarPagina || (velocidade > 0 ? r.bottom > max : r.top < min))) {
          area[rolagem] += velocidade * (horizontal ? 12 : 6);
        }
        // A alça do Kanban fica na borda. Compare o centro da coluna com as divisões.
        const local = centros[original] + ponto - e[eixo] + area[rolagem] - deslocamento;
        while (pos < centros.length - 1 && local > (centros[pos] + centros[pos + 1]) / 2) pos++;
        while (pos > 0 && local < (centros[pos] + centros[pos - 1]) / 2) pos--;
        mover(item, pos);
        item.style.transform = '';
        const delta = base + ponto - e[eixo] - item.getBoundingClientRect()[inicio];
        item.style.transform = `translate${horizontal ? 'X' : 'Y'}(${delta}px)`;
      }
      function rolar() {
        pintar();
        if (!eventos.signal.aborted) quadro = requestAnimationFrame(rolar);
      }
      function terminar(cancelado) {
        eventos.abort();
        cancelAnimationFrame(quadro);
        if (lista.hasPointerCapture(id)) lista.releasePointerCapture(id);
        lista.classList.remove('cfg-movendo');
        item.classList.remove('cfg-arrastando');
        item.style.transform = '';
        if (!lista.isConnected) return;
        if (cancelado) mover(item, original);
        else if (ativo && pos !== original) salvar(item);
      }
      lista.setPointerCapture(id);
      lista.addEventListener('pointermove', ev => {
        if (ev.pointerId !== id) return;
        ponto = ev[eixo];
        if (!ativo && Math.abs(ponto - e[eixo]) >= 4) {
          ativo = true;
          lista.classList.add('cfg-movendo');
          item.classList.add('cfg-arrastando');
          rolar();
        }
      }, opt);
      lista.addEventListener('pointerup', ev => {
        if (ev.pointerId !== id) return;
        if (ativo) { ponto = ev[eixo]; pintar(); }
        terminar(false);
      }, opt);
      lista.addEventListener('lostpointercapture', ev => { if (ev.pointerId === id) terminar(true); }, opt);
      lista.addEventListener('pointercancel', ev => { if (ev.pointerId === id) terminar(true); }, opt);
      window.addEventListener('blur', () => terminar(true), opt);
      window.addEventListener('keydown', ev => {
        if (ev.key !== 'Escape') return;
        ev.preventDefault();
        ev.stopPropagation();
        terminar(true);
      }, { capture: true, ...opt });
    });
  }
  function editarEtiquetas(b, c) {
    const status = c.tipo === 'status', principal = c.id === 'status';
    const base = new Map(etiquetas({ tipo: c.tipo }, true)), atuais = etiquetas(c);
    const idsBase = [...base.keys()];
    const chave = t => principal ? ctx.etiquetaStatus(t) : valor(c, t);
    const contagem = new Map();
    for (const t of dados().tarefas) {
      const id = chave(t);
      if (id) contagem.set(id, (contagem.get(id) || 0) + 1);
    }
    const linha = ([id, nome], i) => {
      const cor = estiloOpcao(c, id).cor || paleta[i % paleta.length];
      const n = contagem.get(id) || 0, bloqueio = id === 'nao' || id === 'cancelado';
      const tipo = status ? 'status' : 'prioridade';
      const dica = bloqueio ? 'Reservado para ' + base.get(id) : 'Conta como concluído';
      return `<div class="cfg-item" data-chave="${esc(id)}">
        <button type="button" class="cfg-alca" data-ordenar-etiqueta title="Arrastar ou usar ↑ e ↓ para mover" aria-label="Mover ${esc(nome || tipo)}">${ico('alca')}</button>
        <input type="color" value="${cor}" aria-label="Cor de ${esc(nome || tipo)}">
        <input type="text" required maxlength="80" value="${esc(nome)}" placeholder="Nome do ${tipo === 'status' ? 'status' : 'nível'}" aria-label="${status ? 'Status' : 'Prioridade'} ${i + 1}">
        <small title="${esc(base.get(id) || 'Personalizado')}">${n}</small>
        ${status ? `<label title="${dica}" class="cfg-fim"><input type="checkbox" data-concluido aria-label="${dica} · ${esc(nome || 'novo status')}" ${bloqueio ? 'disabled' : ''} ${categoria(c,id) === 'feito' ? 'checked' : ''}></label>` : ''}
        ${!base.has(id) ? `<button type="button" data-retirar class="qd-ibtn" aria-label="Remover ${esc(nome || tipo)}">${ico('fechar')}</button>` : '<span class="cfg-reserva"></span>'}
      </div>`;
    };
    const nota = principal ? 'Arraste para ordenar também no Kanban. Marque Conclui para encerrar a tarefa.'
      : status ? 'Arraste para ordenar. As opções marcadas contam no Progresso por etapas.'
      : 'Arraste para ordenar as prioridades. Elas não alteram o andamento da tarefa.';
    const form = dialogo(b, 'Opções e cores · ' + c.nome, `<p class="qm-nota">${nota}</p>
      <div class="cfg-padrao"><label for="cfg-inicial">Padrão para novas tarefas</label><select name="padrao" id="cfg-inicial"></select></div>
      <div class="cfg-legenda"><span>Cor e nome</span><span>Uso</span>${status ? '<span>Conclui</span>' : ''}</div>
      <div class="cfg-itens">${atuais.map(linha).join('')}</div>
      <button type="button" data-adicionar class="qd-btn qd-btn--sutil">+ Adicionar ${status ? 'status' : 'prioridade'}</button>
      <div class="cfg-impacto" role="status"></div><div class="cfg-substituir"></div>`, 'Salvar', () => {
        const linhas = itens(), ids = linhas.map(x => x.dataset.chave);
        const nomes = linhas.map(nome);
        if (nomes.some(n => !n)) return 'Preencha o nome de cada opção.';
        if (new Set(nomes.map(normalizar)).size !== nomes.length) return 'Use nomes diferentes para cada opção.';
        const fechados = linhas.filter(marcada).map(x => x.dataset.chave);
        if (status && !fechados.length) return 'Escolha pelo menos um status de conclusão.';
        const trocas = new Map();
        for (const [id] of atuais) if (!ids.includes(id)) {
          const destino = form.elements.namedItem('troca-' + id)?.value;
          if (!destino && contagem.get(id)) return 'Escolha o destino das tarefas que usam a opção removida.';
          trocas.set(id, destino || '');
        }
        // A ordem de exibição é independente das posições usadas por importações e históricos.
        c.extras = [...(c.extras || []).filter(id => ids.includes(id)), ...ids.filter(id => !base.has(id) && !c.extras?.includes(id))];
        const chaves = [...idsBase, ...c.extras];
        c.ordem = ids;
        c.opcoes = chaves.map(id => nomes[ids.indexOf(id)]);
        c.cores = chaves.map(id => linhas[ids.indexOf(id)].querySelector('[type=color]').value);
        if (status) c.concluidos = chaves.filter(id => fechados.includes(id));
        if (padrao.value) c.padrao = padrao.value;
        else delete c.padrao;
        for (const t of dados().tarefas) {
          const antes = chave(t), depois = trocas.get(antes) || antes;
          if (principal) {
            if (antes !== depois || t.status !== categoria(c, depois)) ctx.aplicarStatus(t, depois, c);
          } else if (antes !== depois) (t.campos ||= {})[c.id] = depois;
        }
        for (const a of layout().abas) {
          if (a.limites?.[c.id]) {
            for (const id of trocas.keys()) delete a.limites[c.id][id];
            if (!Object.keys(a.limites[c.id]).length) delete a.limites[c.id];
            if (!Object.keys(a.limites).length) delete a.limites;
          }
          if (principal) for (const w of a.widgets || []) if (trocas.has(w.status)) {
            if (trocas.get(w.status)) w.status = trocas.get(w.status); else delete w.status;
          }
          if (!a.filtros?.[c.id]) continue;
          const corrigir = v => v.startsWith('valor:') && trocas.has(v.slice(6)) ? 'valor:' + trocas.get(v.slice(6)) : v;
          const filtro = [...new Set(escolhasDe(a.filtros[c.id]).map(corrigir))].filter(v => v !== 'valor:').join('\n');
          if (filtro) a.filtros[c.id] = filtro; else delete a.filtros[c.id];
        }
        if (principal && trocas.has(ui.status)) ui.status = trocas.get(ui.status);
        funcoes.regras().trocarValor(c.id, (v) => (trocas.has(v) ? trocas.get(v) : v));
        concluir(b.dataset.k);
      }, 'cfg-etiquetas');
    const lista = form.querySelector('.cfg-itens'), adicionar = form.querySelector('[data-adicionar]');
    const padrao = form.elements.padrao;
    const itens = () => [...lista.children], nome = x => x.querySelector('[type=text]').value.trim();
    const marcada = x => !!x.querySelector('[data-concluido]')?.checked;
    function atualizar() {
      adicionar.disabled = lista.childElementCount >= 80;
      const linhas = itens(), opcoes = linhas.map(x => [x.dataset.chave, nome(x) || 'Nova opção']);
      const antes = padrao.options.length ? padrao.value : c.padrao;
      const opcional = principal ? [] : [new Option('Em branco', '')];
      padrao.replaceChildren(...opcional, ...opcoes.map(([id, n]) => new Option(n, id)));
      padrao.value = opcoes.some(([id]) => id === antes) ? antes : principal ? 'nao' : '';
      const destino = form.querySelector('.cfg-substituir');
      const retiradas = atuais.filter(([id]) => contagem.get(id) && !opcoes.some(([k]) => k === id));
      destino.innerHTML = retiradas.map(([id, n]) => escolha(`Mover ${contagem.get(id)} tarefa(s) de “${n}” para`,
        'troca-' + id, opcoes.filter(([k]) => !principal || k !== 'cancelado'), form.elements.namedItem('troca-' + id)?.value)).join('');
      const afetadas = linhas.reduce((s, x) => s + (marcada(x) !== (categoria(c, x.dataset.chave) === 'feito') ? contagem.get(x.dataset.chave) || 0 : 0), 0);
      form.querySelector('.cfg-impacto').textContent = status && afetadas ? `Ao salvar, a conclusão ${principal ? 'da tarefa' : 'da etapa'} muda em ${afetadas} linha(s).` : '';
    }
    adicionar.onclick = () => {
      lista.insertAdjacentHTML('beforeend', linha(['e_' + uid('o'), ''], lista.childElementCount));
      lista.lastElementChild.querySelector('[type=text]').focus();
      atualizar();
    };
    ordenarPorAlca(lista, 'opcao', atualizar);
    lista.oninput = atualizar;
    lista.onclick = e => {
      const remover = e.target.closest('[data-retirar]');
      if (remover) {
        const item = remover.closest('.cfg-item');
        const inicial = padrao.value === item.dataset.chave;
        item.remove();
        atualizar();
        if (inicial) form.querySelector('.cfg-impacto').textContent = principal ?
          'Padrão removido. Confira o novo status inicial antes de salvar.' : 'Padrão removido. Novas tarefas começarão com este campo em branco.';
      }
    };
    atualizar();
  }
  function editarOpcoes(b, c) {
    if (fixa(c)) return editarEtiquetas(b, c);
    const tags = c.tipo === 'tags';
    const antigas = (c.opcoes || []).map(n => [n, n]);
    const valores = t => tags ? tagsDe(valor(c, t)) : [valor(c, t)].filter(Boolean);
    const usadas = new Map();
    for (const t of dados().tarefas) for (const v of valores(t)) {
      const k = normalizar(v);
      usadas.set(k, (usadas.get(k) || 0) + 1);
      if (tags && antigas.length < 80 && v.length <= 80 && !antigas.some(([n]) => normalizar(n) === k)) antigas.push([v, v]);
    }
    const linha = ([id, nome], i) => {
      const cor = estiloOpcao(c, id).cor || paleta[i % paleta.length];
      const n = usadas.get(normalizar(id)) || 0;
      return `<div class="cfg-item" data-i="${i}">
        <input type="color" value="${cor}" aria-label="Cor de ${esc(nome || 'nova opção')}">
        <input type="text" maxlength="80" required value="${esc(nome)}" aria-label="Opção ${i + 1}" placeholder="Nova opção">
        <button type="button" data-subir class="qd-ibtn" aria-label="Subir opção" title="Subir opção">${ico('subir')}</button>
          <button type="button" data-retirar class="qd-ibtn" aria-label="Remover ${esc(nome)}" title="${n ? 'Limpar em ' + n + ' linha(s)' : 'Remover opção'}">${ico('fechar')}</button></div>`;
    };
    const nota = 'Ao renomear, as linhas e os filtros acompanham a mudança.';
    const form = dialogo(b, 'Opções e cores · ' + c.nome,
      `<p class="qm-nota">${nota}</p><div class="cfg-itens">${antigas.map(linha).join('')}</div>
      <button type="button" data-adicionar class="qd-btn qd-btn--sutil">+ Adicionar opção</button><div data-aviso></div>`,
      'Salvar', () => {
        const itens = [...form.querySelectorAll('.cfg-item')];
        const opcoes = itens.map(x => x.querySelector('[type=text]').value.trim());
        if (opcoes.some(n => !n)) return 'Preencha o nome de cada opção.';
        if (tags && opcoes.some(n => /[,;]/.test(n))) return 'Use uma tag por campo, sem vírgula ou ponto e vírgula.';
        if (new Set(opcoes.map(normalizar)).size !== opcoes.length) return 'Use nomes diferentes para cada opção.';
        const trocas = new Map(antigas.map(([id]) => [normalizar(id), '']));
        itens.forEach((x, i) => {
          const antiga = antigas[Number(x.dataset.i)];
          if (antiga) trocas.set(normalizar(antiga[0]), opcoes[i]);
        });
        const mudar = v => trocas.get(normalizar(v)) ?? v;
        const alteracoes = [];
        for (const t of dados().tarefas) {
          const atual = valor(c, t);
          if (!atual) continue;
          const v = tags ? tagsDe(valores(t).map(mudar).filter(Boolean).join(', ')).join(', ') : mudar(atual);
          if (v.length > 4000) return 'A alteração excede o limite de 4.000 caracteres em uma célula.';
          if (v !== atual) alteracoes.push([t, v]);
        }
        for (const [t, v] of alteracoes) {
          if (v) t.campos[c.id] = v; else delete t.campos[c.id];
        }
        funcoes.regras().trocarValor(c.id, mudar);
        for (const a of layout().abas) if (a.filtros?.[c.id]) {
          const filtro = escolhasDe(a.filtros[c.id]).map(v => v.startsWith('valor:') ? 'valor:' + mudar(v.slice(6)) : v)
            .filter(v => v !== 'valor:').join('\n');
          if (filtro) a.filtros[c.id] = filtro; else delete a.filtros[c.id];
        }
        c.opcoes = opcoes;
        c.cores = itens.map(x => x.querySelector('[type=color]').value);
        concluir(b.dataset.k);
      }, 'cfg-opcoes');
    const lista = form.querySelector('.cfg-itens');
    const adicionar = form.querySelector('[data-adicionar]');
    const atualizar = () => {
      adicionar.disabled = lista.childElementCount >= 80;
      const presentes = new Set([...lista.children].map(x => +x.dataset.i));
      const n = antigas.reduce((s, [id], i) => s + (presentes.has(i) ? 0 : usadas.get(normalizar(id)) || 0), 0);
      form.querySelector('[data-aviso]').innerHTML = n ? `<label><input type="checkbox" required> Confirmo a remoção de ${n} valor(es) nas tarefas.</label>` : '';
    };
    let proxima = antigas.length;
    adicionar.onclick = () => {
      lista.insertAdjacentHTML('beforeend', linha(['', ''], proxima++));
      lista.lastElementChild.querySelector('[type=text]').focus();
      atualizar();
    };
    lista.onclick = e => {
      if (e.target.closest('[data-subir]')) {
        const item = e.target.closest('.cfg-item');
        if (item.previousElementSibling) lista.insertBefore(item, item.previousElementSibling);
        item.querySelector('[type=text]').focus();
        return;
      }
      const botao = e.target.closest('[data-retirar]');
      if (botao) { botao.closest('.cfg-item').remove(); atualizar(); }
    };
    atualizar();
  }
  function mover(b, c) {
    const sub = !!b.closest('.qd-subtabela');
    const lista = sub ? ctx.colunasSubitens() : layout().colunas, opcoes = lista.filter(x => x.id !== c.id);
    const lugares = [['inicio', sub ? 'Início dos subitens' : 'Início do quadro'], ...opcoes.map((x, i) =>
      [String(i), `Depois de ${x.nome}${sub || visivel(x) ? '' : ' (oculta)'}`]), ['fim', sub ? 'Fim dos subitens' : 'Fim do quadro']];
    dialogo(b, 'Mover · ' + c.nome, escolha('Posição', 'posicao', lugares, lista.indexOf(c) ? String(lista.indexOf(c) - 1) : 'inicio'),
      'Mover', f => {
        const pos = f.get('posicao');
        if (!pos) return 'Escolha uma posição.';
        lista.splice(lista.indexOf(c), 1);
        lista.splice(pos === 'fim' ? lista.length : pos === 'inicio' ? 0 : Number(pos) + 1, 0, c);
        if (sub) aba().subcolunas = lista.map(x => x.id);
        localizar(c.id, b);
      });
  }
  function duplicar(b, c) {
    const sub = !!b.closest('.qd-subtabela');
    const lista = layout().colunas;
    if (lista.length >= 80) return ctx.avisar('O limite é de 80 colunas por quadro.');
    const retrato = unicas.includes(c.tipo) || c.plano || c.id === 'nome';
    let titulo = c.nome.slice(0, 72) + ' (cópia)';
    for (let n = 2; lista.some(x => x.nome === titulo); n++) titulo = c.nome.slice(0, 68) + ' (cópia ' + n + ')';
    const opcoes = retrato ? '<p class="qm-nota">A cópia registra em texto o que aparece agora. Arquivos, vínculos e cálculos permanecem na origem.</p>' :
      c.tipo === 'formula' || c.tipo === 'info' ? '<p class="qm-nota">A cópia usará a mesma fonte de dados.</p>' :
        '<label><input type="checkbox" name="valores" checked> Copiar os valores das tarefas</label>';
    dialogo(b, 'Duplicar coluna', entrada('Nome da cópia', 'nome', titulo, 'text', 'required maxlength="80"') + opcoes +
      (c.id === 'pessoa' ? '<p class="qm-nota">A cópia usa o primeiro responsável de cada tarefa.</p>' : ''), 'Duplicar', f => {
      const nome = f.get('nome').trim();
      if (!nome) return 'Informe um nome.';
      const copia = { ...(retrato ? { tipo: 'texto' } : structuredClone(c)), id: uid('c'), nome };
      delete copia.chave;
      delete copia.oculta;
      const valores = [];
      if (retrato || f.has('valores')) for (const t of dados().tarefas) {
        if (sub && !t.pai) continue;
        const v = retrato ? edicao().textoCelula(c, t) : c.id === 'crono' ? [t.inicio, t.fim].filter(Boolean).join('/')
          : c.id === 'status' ? ctx.etiquetaStatus(t) : vinculada(c) ? t[c.id] : valor(c, t);
        if (v?.length > 4000) return 'Um dos valores excede 4.000 caracteres.';
        if (v) valores.push([t, v]);
      }
      if (sub) funcoes.incluirSubcoluna(copia, c.id);
      lista.splice(sub || c.plano ? lista.length : lista.indexOf(c) + 1, 0, copia);
      for (const [t, v] of valores) (t.campos ||= {})[copia.id] = v;
      localizar(copia.id, b);
      registrarDesfazer({
        manter: true, msg: `Coluna “${c.nome}” duplicada.`,
        desfazer() {
          const atuais = layout().colunas, i = atuais.findIndex(x => x.id === copia.id);
          if (i >= 0) atuais.splice(i, 1);
          for (const a of layout().abas) {
            if (a.ocultas) a.ocultas = a.ocultas.filter(id => id !== copia.id);
            if (a.subcolunas) a.subcolunas = a.subcolunas.filter(id => id !== copia.id);
            ajustarSubvista(a, copia.id);
          }
          for (const t of dados().tarefas) if (t.campos) delete t.campos[copia.id];
          return { msg: 'cópia da coluna retirada' };
        },
      });
    });
  }
  function dependencias(c) {
    const formulas = layout().colunas.filter(x => usaNaFormula(x, c.id));
    const paineis = layout().abas.filter(a => a.widgets?.some(w => w.coluna === c.id) || a.data?.split(':')[0] === c.id);
    const nomes = [...formulas, ...paineis].map(x => x.nome);
    return nomes.length ? `Confira as referências em ${nomes.join(', ')}. Elas deixarão de receber estes valores.` : '';
  }
  function excluir(b, c, confirmar) {
    const n = dados().tarefas.filter(t => valor(c, t)).length;
    const aviso = vinculada(c) ? 'Os dados das tarefas e os arquivos permanecem disponíveis ao adicionar a coluna novamente.'
      : n ? `Isso removerá os valores de ${n} tarefa(s) em todo o quadro.` : 'A coluna sairá de todas as visualizações do quadro.';
    dialogo(b, 'Excluir “' + c.nome + '”?', `<p>${aviso}</p><p class="cfg-erro">${esc(dependencias(c))}</p>`,
      'Excluir coluna', () => { confirmar(); }, 'cfg-perigo');
  }
  function ajustarSubvista(a, id, novo) {
    const v = a.subvista;
    if (!v) return;
    for (const k of ['larguras', 'filtros']) if (v[k] && Object.hasOwn(v[k], id)) {
      const anterior = v[k][id];
      delete v[k][id];
      if (novo && k === 'larguras') v[k][novo] = anterior;
      if (!Object.keys(v[k]).length) delete v[k];
    }
    for (const k of ['ordenar', 'agrupar']) if (v[k] === id) {
      if (novo) v[k] = novo;
      else delete v[k];
    }
    if (!v.ordenar) delete v.desc;
  }
  function alterarTipo(b, c) {
    const lista = layout().colunas;
    const opcoes = Object.entries(tipos).filter(([id]) => id !== c.tipo && !unicas.includes(id)
      && !['itens', 'reflexo'].includes(id) && (id !== 'quadro' || quadros.length)).map(([id, [nome]]) => [id, nome]);
    const form = dialogo(b, 'Alterar tipo · ' + c.nome,
      escolha('De ' + tipos[c.tipo][0] + ' para', 'tipo', opcoes) +
      '<div data-previa class="cfg-previa"></div><label data-backup hidden><input type="checkbox" name="backup"> Manter a coluna original ao lado</label>',
      'Alterar tipo', () => {
        if (!preparar()) return;
        const { nova, valores } = plano;
        const manter = form.elements.backup.checked;
        if (manter) {
          nova.id = uid('c');
          nova.nome = c.nome.slice(0, 55) + ' (' + tipos[nova.tipo][0] + ')';
          if (b.closest('.qd-subtabela')) funcoes.incluirSubcoluna(nova, c.id);
          lista.splice(lista.indexOf(c) + 1, 0, nova);
        } else {
          if (c.oculta) nova.oculta = true;
          lista.splice(lista.indexOf(c), 1, nova);
          for (const a of layout().abas) {
            if (a.filtros) delete a.filtros[c.id];
            if (a.agrupar === c.id) {
              if (a.tipo === 'kanban' && !['prioridade', 'status'].includes(nova.tipo) && nova.id !== 'pessoa') delete a.agrupar;
              else a.agrupar = nova.id;
            }
            if (a.ordem_cartoes?.[c.id]) {
              delete a.ordem_cartoes[c.id];
              if (!Object.keys(a.ordem_cartoes).length) delete a.ordem_cartoes;
            }
            if (a.limites?.[c.id]) {
              delete a.limites[c.id];
              if (!Object.keys(a.limites).length) delete a.limites;
            }
            ajustarSubvista(a, c.id, nova.id);
            if (a.subcolunas) a.subcolunas = a.subcolunas.map(id => id === c.id ? nova.id : id);
            if (a.cartao) a.cartao = a.cartao.map(id => id === c.id ? nova.id : id);
            if (a.ordenar === c.id) a.ordenar = nova.id;
            for (const ordem of a.ordens || []) if (ordem.coluna === c.id) ordem.coluna = nova.id;
            if (a.ocultas) a.ocultas = a.ocultas.map(id => id === c.id ? nova.id : id);
            if (a.data?.split(':')[0] === c.id) delete a.data;
            for (const w of a.widgets || []) if (w.coluna === c.id) delete w.coluna;
          }
          funcoes.regras().tirarColuna(c.id);
        }
        if (!manter && c.id === 'status') {
          for (const t of dados().tarefas) if (t.campos) delete t.campos.status;
          for (const a of layout().abas) for (const w of a.widgets || []) if (c.extras?.includes(w.status)) delete w.status;
        }
        if (!manter && nova.id !== c.id) trocarNaFormula(c.id, nova.id);
        for (const [t, v] of valores) {
          if (v) (t.campos ||= {})[nova.id] = v;
          else if (t.campos) delete t.campos[nova.id];
        }
        localizar(nova.id, b);
      });
    let plano;
    function preparar() {
      const tipo = form.elements.tipo.value;
      const previa = form.querySelector('[data-previa]'), backup = form.elements.backup;
      const aplicar = form.querySelector('[type=submit]');
      aplicar.disabled = true;
      form.querySelector('[data-backup]').hidden = !tipo;
      previa.textContent = '';
      if (!tipo) return false;
      const nova = { id: vinculada(c) ? uid('c') : c.id, tipo, nome: c.nome };
      if (c.cor) nova.cor = c.cor;
      if (c.descricao) nova.descricao = c.descricao;
      if (c.largura) nova.largura = c.largura;
      if (tipo === 'lista') nova.opcoes = [];
      const valores = [], falhas = [];
      const calculada = ['formula', 'info', 'botao', 'votacao', 'itens', 'reflexo'].includes(tipo);
      let total = 0;
      for (const t of dados().tarefas) {
        const texto = edicao().textoCelula(c, t);
        const teste = {};
        if (texto) {
          total++;
          const erro = calculada ? 'a nova coluna tem valores calculados' : texto.length > 4000 || (tipo === 'lista' && texto.length > 80) ? 'valor muito longo'
            : edicao().aplicarTexto(nova, teste, texto);
          if (erro) falhas.push(t.nome + ' · ' + erro);
        }
        valores.push([t, teste.campos?.[nova.id] || '']);
      }
      plano = { nova, valores };
      const aviso = dependencias(c);
      backup.disabled = falhas.length > 0;
      if (backup.disabled) backup.checked = true;
      const limite = backup.checked && lista.length >= 80;
      previa.innerHTML = `<b>${total - falhas.length} de ${total} valores compatíveis</b>
        ${calculada ? '<p>A nova coluna usa dados do quadro. Os valores originais preenchidos ficam preservados na origem.</p>' : falhas.length ? `<p>${falhas.length} célula(s) ficarão vazias na nova coluna. A original será preservada.</p><small>${esc(falhas[0])}</small>` : ''}
        ${!backup.checked && vinculada(c) ? '<p>A coluna convertida ficará independente dos dados originais da tarefa.</p>' : ''}
        ${!backup.checked && c.chave ? '<p>Esta coluna deixará de ser o código de importação.</p>' : ''}
        ${!backup.checked && aviso ? `<p>${esc(aviso)}</p>` : ''}
        ${limite ? '<p>O quadro já tem 80 colunas. Libere espaço para a cópia.</p>' : ''}`;
      aplicar.disabled = limite;
      aplicar.textContent = backup.checked ? 'Criar cópia' : 'Alterar tipo';
      return !limite;
    }
    form.elements.tipo.onchange = () => { form.elements.backup.checked = false; preparar(); };
    form.elements.backup.onchange = preparar;
    preparar();
  }
  return { ajustarSubvista, ordenarPorAlca, estiloOpcao, contraste, configurar, editarOpcoes, mover, duplicar, excluir, alterarTipo, hex };
};
