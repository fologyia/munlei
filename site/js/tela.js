/* O que as telas em tabela têm em comum (Meu To Do, Equipe, Automações, Capacidade, Planejamento e Atividade):
   - criarTela: redesenha sem perder o foco, o que está sendo digitado, a rolagem nem o popover aberto;
   - criarFila: grava uma mudança de cada vez e espera a conexão voltar;
   - ligarBusca, ligarAbas e manterAtual: a pesquisa, as abas e a releitura de tempos em tempos.
   O visual está em tabela.css; popover, avisos e pedidos ao servidor, em interface.js. */
window.orbitaTela = (() => {
  'use strict';
  const { esc, pedir, avisar, popover } = window.orbita;
  const DESENHOS = {
    seta: '<path d="m7 10 5 5 5-5"/>', notas: '<path d="M5 7h14M5 12h14M5 17h8"/>', certo: '<path d="m6.5 12.5 3.8 3.8 7.4-8.4"/>',
    cadeado: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
    pontos: '<circle cx="6" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18" cy="12" r="1"/>',
    pessoa: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
    quadro: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M3 10h18m-11 0v9.5"/>',
    equipe: '<circle cx="9" cy="9" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0m1.2-12.8a3 3 0 0 1 0 5.6m1.8 2a5.5 5.5 0 0 1 3 5.2"/>',
    lixeira: '<path d="M5 7h14M10 4h4M7 7l.8 12.2a1 1 0 0 0 1 .8h6.4a1 1 0 0 0 1-.8L17 7m-7 4v5m4-5v5"/>',
    trocar: '<path d="M4 9h14m-4-4 4 4-4 4M20 16H6m4-4-4 4 4 4"/>',
  };
  /** As mesmas cores de disciplina em Equipe, Capacidade e Planejamento. */
  const DISCIPLINAS = { civil: '#0b7ca8', eletrica: '#b86b00', mecanica: '#7e3b8a', outra: '#66707f' };
  /** Os status na ordem em que as faixas coloridas mostram, do concluído ao que não começou. */
  const STATUS = ['feito', 'aprovacao', 'verificacao', 'andamento', 'correcao', 'parado', 'nao'];

  /** Quanto do total está em cada etiqueta, como no rodapé das colunas do quadro: lista de [quantidade, nome, cor]. */
  function bateria(partes) {
    const cheias = partes.filter(([n]) => n), texto = cheias.map(([n, nome]) => `${nome}: ${n}`).join(', ');
    return `<span class="td-bateria" role="img" aria-label="${esc(texto || 'Nada ainda')}" title="${esc(texto)}">${cheias.map(([n, , cor]) => `<i style="flex:${n};background:${cor}"></i>`).join('')}</span>`;
  }
  const bateriaStatus = (contagem, nomes) => bateria(STATUS.map((id) => [contagem[id] || 0, nomes[id], `var(--st-${id})`]));
  const cor = (valor) => `<i class="orb-cor" style="--cor:${valor}" aria-hidden="true"></i>`;

  /**
   * `palco` é a parte redesenhada. Todo controle dentro dela tem um data-k que não muda: é por ele que o foco volta.
   * Dois tipos de campo já vêm prontos: [data-novo], a linha "+ Adicionar", e .td-campo, a célula que se escreve no lugar.
   */
  function criarTela(palco) {
    const rascunhos = new Map(); // o que foi escrito em "+ Adicionar" e ainda não foi criado
    let preso = null, pintando = false;
    const porChave = (chave) => palco.querySelector(`[data-k="${CSS.escape(chave)}"]`);

    /** `foco`: o data-k de quem recebe o foco, ou null para ninguém. Sem ele, o foco fica onde estava. */
    function pintar(html, { foco } = {}) {
      const ativo = document.activeElement, dentro = palco.contains(ativo);
      const k = foco === undefined && dentro ? ativo.getAttribute('data-k') : foco;
      const escrevendo = dentro && ativo.matches('input, textarea')
        ? { k: ativo.dataset.k, valor: ativo.value, mudou: ativo.value !== ativo.defaultValue, cursor: [ativo.selectionStart, ativo.selectionEnd] } : null;
      for (const c of palco.querySelectorAll('[data-novo]')) { if (c.value) rascunhos.set(c.dataset.k, c.value); else rascunhos.delete(c.dataset.k); }
      const rolagens = [...palco.querySelectorAll('[data-rolagem-m]')].map((el) => [el.dataset.rolagemM, el.scrollLeft]);
      pintando = true;
      palco.innerHTML = html;
      pintando = false;
      for (const [nome, x] of rolagens) { const el = palco.querySelector(`[data-rolagem-m="${CSS.escape(nome)}"]`); if (el) el.scrollLeft = x; }
      for (const c of palco.querySelectorAll('[data-novo]')) c.value = rascunhos.get(c.dataset.k) || '';
      const el = k && porChave(k);
      el?.focus({ preventScroll: true });
      if (escrevendo?.k === k && el?.matches('input, textarea')) { // o campo pode ter voltado a ser um botão
        if (escrevendo.mudou) el.value = escrevendo.valor;
        if (escrevendo.cursor[0] !== null) el.setSelectionRange(...escrevendo.cursor);
      }
      if (preso?.el.isConnected && !preso.gatilho.isConnected) {
        const dono = porChave(preso.gatilho.dataset.k || '');
        if (dono) { preso.gatilho = dono; dono.setAttribute('aria-expanded', 'true'); }
      }
    }
    /** Popover preso a um botão da tela; se ela for refeita com ele aberto, ele passa para o mesmo botão, já redesenhado. */
    function abrir(b, op) {
      preso = popover(b, op);
      return preso;
    }
    /** Etiquetas coloridas, como nas células do quadro: [id, nome, cor]. Sem cor, é a opção vazia. */
    function etiquetas(b, rotulo, opcoes, marcada, aoEscolher) {
      const pop = abrir(b, {
        papel: 'menu', classe: 'td-etiquetas', rotulo,
        html: opcoes.map(([id, nome, valor]) => `<button type="button" role="menuitemradio" aria-checked="${id === marcada}" data-id="${esc(id)}"${valor ? ` style="--cor:${valor}"` : ' class="is-vazia"'}>${esc(nome)}</button>`).join(''),
      });
      pop?.el.addEventListener('click', (e) => {
        const x = e.target.closest('[data-id]');
        if (!x) return;
        pop.fechar(true);
        if (x.dataset.id !== marcada) aoEscolher(x.dataset.id);
      });
    }
    /** O menu "⋯". Item: { op, nome, valor, perigo }, ou { url, nome, fora } para um link; '-' separa. */
    function menu(b, rotulo, itens, aoEscolher) {
      const pop = abrir(b, {
        papel: 'menu', classe: 'td-menu', rotulo, alinhar: 'fim',
        html: itens.filter(Boolean).map((i) => (i === '-' ? '<hr>'
          : i.url ? `<a role="menuitem" href="${esc(i.url)}"${i.fora ? ' target="_blank" rel="noopener"' : ''}>${esc(i.nome)}</a>`
            : `<button type="button" role="menuitem" data-op="${i.op}" data-valor="${esc(i.valor ?? '')}"${i.perigo ? ' class="is-perigo"' : ''}>${esc(i.nome)}</button>`)).join(''),
      });
      pop?.el.addEventListener('click', (e) => {
        const x = e.target.closest('[role=menuitem]');
        if (!x) return;
        pop.fechar(true);
        if (x.dataset.op) aoEscolher(x.dataset.op, x.dataset.valor);
      });
    }
    /** Enter na linha "+ Adicionar" cria e o campo fica pronto para o próximo. Se `aoCriar` devolver false, o texto volta para corrigir. */
    function novos(aoCriar) {
      palco.addEventListener('keydown', (e) => {
        const c = e.target;
        if (c.dataset?.novo === undefined || e.isComposing) return;
        if (e.key === 'Escape') { c.value = ''; return; }
        const texto = c.value.trim().replace(/\s+/g, ' '), { novo, k } = c.dataset;
        if (e.key !== 'Enter' || !texto) return;
        e.preventDefault();
        c.value = '';
        if (aoCriar(novo, texto) === false) (porChave(k) || c).value = texto;
      });
    }
    /**
     * Nas células .td-campo, sair grava e Esc volta ao que era. Enter e as setas gravam e vão para a mesma coluna da linha
     * de baixo ou de cima, como numa planilha. `aoMudar(campo, valor)` devolve false para recusar.
     */
    function campos(aoMudar) {
      palco.addEventListener('keydown', (e) => {
        const c = e.target, passo = { Enter: e.shiftKey ? -1 : 1, ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (!c.matches?.('.td-campo') || e.isComposing) return;
        if (passo) {
          const coluna = [...palco.querySelectorAll(`.td-campo[data-campo="${c.dataset.campo}"]`)];
          e.preventDefault();
          c.blur();
          (coluna[coluna.indexOf(c) + passo] || c).focus();
        } else if (e.key === 'Escape') { c.value = c.defaultValue; c.blur(); }
      });
      palco.addEventListener('focusin', (e) => { if (e.target.matches('.td-campo[inputmode]')) e.target.select(); });
      palco.addEventListener('change', (e) => {
        const c = e.target;
        if (pintando || !c.matches('.td-campo')) return;
        const valor = c.value.trim().replace(/\s+/g, ' ');
        setTimeout(() => { // depois que o foco já foi para a próxima célula
          const antes = c.defaultValue;
          c.defaultValue = c.value; // já não é rascunho: se o foco ficou aqui, vale o que a tela refeita mostrar
          if (aoMudar(c, valor) === false) c.value = c.defaultValue = antes;
        });
      });
    }
    return { porChave, pintar, abrir, etiquetas, menu, novos, campos };
  }

  /**
   * Grava uma mudança de cada vez, na ordem em que a tela mudou. Sem conexão, guarda e tenta de novo: por isso as APIs
   * usadas aqui aceitam o mesmo envio duas vezes. Se o servidor recusar, descarta o que falta e chama `recusou`, que
   * volta a tela ao que está gravado. `terminou` é chamada sempre que a fila para.
   */
  function criarFila({ recusou, terminou }) {
    const espera = [];
    let gravando = false, semConexao = false;
    async function esvaziar() {
      if (gravando) return;
      gravando = true;
      let recusa = null;
      while (espera.length) {
        const { url, corpo, depois } = espera[0];
        try {
          const dados = await pedir(url, corpo);
          espera.shift();
          if (semConexao) { semConexao = false; avisar('Conexão de volta. Tudo foi salvo.'); }
          depois?.(dados);
        } catch (erro) {
          if (!erro.status || erro.status >= 500) {
            if (!semConexao) avisar('Sem conexão com o servidor. O que você mudou será salvo assim que ela voltar.', { erro: true });
            semConexao = true;
            setTimeout(esvaziar, 5000);
            break;
          }
          espera.length = 0;
          recusa = erro;
        }
      }
      gravando = false;
      if (recusa) { avisar(recusa.message, { erro: true }); recusou(recusa); }
      terminou?.();
    }
    window.addEventListener('online', esvaziar);
    window.addEventListener('beforeunload', (e) => { if (semConexao || espera.length > 1) e.preventDefault(); });
    return {
      enviar(url, corpo, depois) { espera.push({ url, corpo, depois }); void esvaziar(); },
      parada: () => !gravando && !espera.length,
    };
  }

  /** Pesquisa enquanto a pessoa escreve; Esc limpa. */
  function ligarBusca(campo, aoMudar) {
    let relogio = 0;
    campo.addEventListener('input', () => {
      clearTimeout(relogio);
      relogio = setTimeout(() => aoMudar(campo.value), 140);
    });
    campo.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !campo.value) return;
      e.preventDefault();
      campo.value = '';
      aoMudar('');
    });
  }
  /** Abas [data-visao], no clique e nas setas do teclado. Quem marca a atual é a tela, em aria-selected. */
  function ligarAbas(abas, aoTrocar) {
    abas.addEventListener('click', (e) => { const b = e.target.closest('[data-visao]'); if (b) aoTrocar(b.dataset.visao); });
    abas.addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      const todas = [...abas.querySelectorAll('[data-visao]')], i = todas.indexOf(e.target.closest('[data-visao]'));
      const outra = todas.at((i + (e.key === 'ArrowRight' ? 1 : -1)) % todas.length);
      outra.focus();
      aoTrocar(outra.dataset.visao);
    });
  }
  /**
   * Traz o que mudou em outro lugar: de tempos em tempos e ao voltar para a aba, nunca no meio de uma edição.
   * `ocupada` diz que a tela está gravando ou arrastando; `venceu`, que não dá para esperar o intervalo; `dentro`, a parte da
   * tela que se atualiza mesmo com uma janela aberta, por estar nela.
   */
  function manterAtual(ler, { ocupada = () => false, venceu = () => false, intervalo = 60000, dentro = null } = {}) {
    let lidoEm = Date.now();
    async function conferir() {
      const ativo = document.activeElement;
      if (document.hidden || (Date.now() - lidoEm < intervalo && !venceu()) || ocupada()) return;
      if ([...document.querySelectorAll('.orb-pop, dialog[open]')].some((x) => !x.contains(dentro))) return;
      if (!dentro && ativo?.matches('input, textarea') && ativo.value !== ativo.defaultValue) return;
      lidoEm = Date.now();
      await ler().catch(() => {}); // sem conexão: tenta na próxima vez
    }
    setInterval(conferir, intervalo);
    document.addEventListener('visibilitychange', conferir);
    window.addEventListener('focus', conferir);
  }

  return { DESENHOS, DISCIPLINAS, STATUS, cor, bateria, bateriaStatus, criarTela, criarFila, ligarBusca, ligarAbas, manterAtual };
})();
