/* Projeto novo de uma vez: número, nome, coordenador, prazo, moldes e pessoas; nasce a linha da carteira já com as etapas.
   Quem confere e grava é o servidor (orbita/projeto_novo.py). */
window.criarProjetoNovo = function (ctx) {
  'use strict';
  const { raiz, esc, dados, ui, plano, hoje, avisar, registrarDesfazer } = ctx, { plural } = window.orbita;
  const opcoes = (pares, v = '') => pares.map(([k, n]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(n)}</option>`).join('');
  const comPeso = (m) => m.passos.every((p) => p.peso);

  function abrir({ molde = '' } = {}) {
    const el = document.createElement('dialog');
    el.className = 'qm-registro pn-janela';
    el.setAttribute('aria-labelledby', 'pn-titulo');
    el.innerHTML = `<header><h2 id="pn-titulo">Novo projeto</h2><button type="button" data-cancelar aria-label="Fechar">×</button></header>
      <p class="pn-sub">A linha entra em ${esc(dados().titulo)} já com as etapas e com quem faz cada parte.</p>
      <form class="qm-form"><p class="qm-nota" role="status">Carregando…</p></form>`;
    raiz.append(el);
    let mexeu = false, gravando = false, mexeuInicio = false, moldes = [], cargos = {};
    const quem = {}; // cargo → pessoa, guardado ao marcar e desmarcar moldes
    const form = el.querySelector('form');
    el.temRascunho = () => mexeu && !gravando;
    el.addEventListener('cancel', (e) => { if (gravando) e.preventDefault(); });
    el.addEventListener('close', () => el.remove());
    el.addEventListener('keydown', (e) => e.stopPropagation()); // as setas e os atalhos são do quadro
    el.addEventListener('click', (e) => { if (e.target.closest('[data-cancelar]') && !gravando) el.close(); });
    const erro = (texto) => { const lugar = form.querySelector('[role=alert]'); if (lugar) lugar.textContent = texto || ''; };
    const marcados = () => [...form.querySelectorAll('[name=molde]:checked')].map((c) => moldes.find((m) => String(m.chave) === c.value));
    el.showModal();

    function atualizar() {
      const usados = marcados(), lista = [...new Set(usados.flatMap((m) => m.passos.map((p) => p.cargo)))].sort((a, b) => !a - !b);
      const pessoas = [['', 'Definir depois'], ...dados().pessoas.filter((p) => !p.sem_acesso).map((p) => [p.id, p.nome])];
      form.querySelector('[data-quem]').innerHTML = lista.length ? `<legend>Quem faz</legend><div class="pn-quem">${lista.map((c) => `<label>${esc(c ? cargos[c] || c : 'Etapas sem cargo')}
        <select data-cargo="${esc(c)}">${opcoes(pessoas, quem[c])}</select></label>`).join('')}</div>` : '';
      // os marcos com peso medem só o %; os outros moldes montam o cronograma
      if (!mexeuInicio) form.elements.inicio.value = usados.length && usados.every(comPeso) ? '' : hoje();
      const pesados = usados.filter(comPeso).length, etapas = usados.reduce((n, m) => n + m.passos.length, 0);
      form.querySelector('[data-aviso]').textContent = pesados && pesados < usados.length ? 'Um dos moldes usa peso e outro não: o % do projeto vai contar pela duração das etapas.' : '';
      form.querySelector('[data-resumo]').textContent = !usados.length ? 'Sem molde, nasce só a linha.' : `${plural(etapas, 'etapa', 'etapas')}${usados.length > 1 ? `, em ${usados.length} subitens` : ''}`;
    }

    function desenhar({ codigo, coordenador }) {
      const pessoas = dados().pessoas.filter((p) => !p.sem_acesso).map((p) => [p.id, p.nome]), grupos = dados().grupos;
      const campoCoordenador = !coordenador || (coordenador.tipo === 'lista' && !coordenador.opcoes.length) ? '' : `<label>${esc(coordenador.nome)}${coordenador.tipo === 'texto' ? '<input name="coordenador" maxlength="120" autocomplete="off">'
        : `<select name="coordenador">${opcoes([['', 'Definir depois'], ...(coordenador.tipo === 'pessoa' ? pessoas : coordenador.opcoes.map((o) => [o, o]))])}</select>`}</label>`;
      form.innerHTML = `<div class="pn-linha${codigo ? ' is-codigo' : ''}"${codigo ? '' : ' style="grid-template-columns:minmax(0,1fr)"'}>${codigo ? `<label>${esc(codigo)}<input name="codigo" maxlength="60" autocomplete="off"></label>` : ''}
          <label>Nome do projeto<input name="nome" maxlength="120" required autocomplete="off"></label></div>
        <div class="pn-linha">${campoCoordenador}<label>Responsável<select name="pessoa">${opcoes([['', 'Definir depois'], ...pessoas])}</select></label>
          <label>Prazo original<input type="date" name="prazo"></label><label>Começa em<input type="date" name="inicio" value="${hoje()}"></label>
          ${grupos.length > 1 ? `<label>Grupo<select name="grupo">${opcoes(grupos.map((g) => [g.id, g.nome]))}</select></label>` : ''}</div>
        <fieldset><legend>Moldes</legend><p class="qm-nota">Marque um ou mais. Com dois ou mais, cada um fica em um subitem com o nome dele.</p>
          <div class="pn-moldes">${moldes.map((m) => `<label><input type="checkbox" name="molde" value="${esc(m.chave)}"${String(m.chave) === molde ? ' checked' : ''}><span>${esc(m.nome)}<small>${plural(m.passos.length, 'etapa', 'etapas')}${comPeso(m) ? ' · com peso' : ''}</small></span></label>`).join('')}</div></fieldset>
        <fieldset data-quem></fieldset>
        <p class="qm-nota" data-aviso role="status"></p>
        <p class="qm-feriados__erro" role="alert"></p>
        <footer><span data-resumo role="status"></span><button type="button" class="qd-btn qd-btn--sutil" data-cancelar>Cancelar</button><button type="submit" class="qd-btn qd-btn--primario">Criar projeto</button></footer>`;
      atualizar();
      (form.elements.codigo || form.elements.nome).focus();
    }

    form.addEventListener('input', (e) => {
      mexeu = true;
      if (e.target.name === 'inicio') mexeuInicio = true;
      if (e.target.dataset.cargo !== undefined) quem[e.target.dataset.cargo] = e.target.value;
      if (e.target.name === 'molde') atualizar();
      erro();
    });
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (gravando) return;
      const campo = (nome) => form.elements[nome]?.value.trim() || '', escolhidos = marcados(), enviar = form.querySelector('[type=submit]');
      if (!campo('nome')) { erro('Dê um nome ao projeto.'); form.elements.nome.focus(); return; }
      gravando = enviar.disabled = true;
      erro();
      const usados = new Set(escolhidos.flatMap((m) => m.passos.map((p) => p.cargo)));
      const r = await plano.projetoNovo({
        ...Object.fromEntries(['codigo', 'nome', 'coordenador', 'pessoa', 'prazo', 'inicio', 'grupo'].map((n) => [n, campo(n)])),
        moldes: escolhidos.map((m) => m.chave), pessoas: Object.fromEntries(Object.entries(quem).filter(([c, p]) => p && usados.has(c))),
      });
      gravando = false;
      if (!r.ok) {
        enviar.disabled = false;
        if (el.isConnected) erro(r.erro); else avisar(r.erro);
        return;
      }
      const criadas = new Set(r.criadas), nome = campo('nome');
      r.criadas.forEach((id) => ui.novos.add(id));
      if (r.criadas.length > 1) ui.expandidos.add(r.id);
      el.close();
      setTimeout(() => ctx.mostrarLinha(r.id), 400); // depois de o quadro receber a linha
      registrarDesfazer({
        manter: true, msg: `“${nome}” foi criado${escolhidos.length ? ` com ${plural(escolhidos.reduce((n, m) => n + m.passos.length, 0), 'etapa', 'etapas')}` : ''}.`,
        desfazer: () => { dados().tarefas = dados().tarefas.filter((x) => !criadas.has(x.id)); return { msg: 'projeto retirado' }; },
      });
    };

    plano.projetoNovo().then((r) => {
      if (!el.isConnected) return;
      if (!r.ok) { form.innerHTML = `<p class="qm-feriados__erro" role="alert">${esc(r.erro)}</p>`; return; }
      ({ moldes, cargos } = r);
      desenhar(r);
    });
  }

  return { abrir };
};
