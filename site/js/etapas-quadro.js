/* Etapas do projeto dentro da linha dele: um molde vira subitens com quem faz, dias úteis e peso.
   Com etapas, o % real da linha passa a vir delas; quem cria e confere é o servidor (orbita/etapas.py). */
window.criarEtapasQuadro = function (ctx) {
  'use strict';
  const { raiz, dados, ui, esc, avisar, registrarDesfazer, plano, hoje } = ctx;
  const moldesUrl = document.getElementById('qd-compartilhado')?.dataset.moldes;
  const opcoes = (pares, v = '') => pares.map(([k, n]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(n)}</option>`).join('');

  /** Etapas que o % informado à mão já cobre: só quando todas têm peso e a soma é 100. */
  function jaFeitas(passos, avanco) {
    let soma = 0;
    const comPeso = passos.reduce((s, p) => s + (p.peso || 0), 0) === 100 && passos.every((p) => p.peso);
    return passos.map((p) => { soma += p.peso || 0; return comPeso && Number.isInteger(avanco) && soma <= avanco; });
  }

  /** `molde`: já escolhido na tela de moldes; `juntar`: as etapas entram num subitem com o nome dele. */
  function criar(t, { molde = '', juntar = ctx.temSubitens(t) } = {}) {
    const el = document.createElement('dialog');
    el.className = 'qm-registro qm-etapas';
    el.setAttribute('aria-labelledby', 'qm-etapas-titulo');
    el.innerHTML = `<header><h2 id="qm-etapas-titulo">Adicionar etapas em ${esc(t.nome)}</h2><button type="button" data-cancelar aria-label="Fechar">×</button></header>
        <form class="qm-form"><label>Molde<select name="molde" required disabled><option value="">Carregando…</option></select></label>
          <div data-corpo></div>
          ${moldesUrl ? `<p class="qm-nota">Quer outras etapas ou pesos? Monte o seu em <a class="qd-link" href="${esc(moldesUrl)}">Moldes de projeto</a>.</p>` : ''}
          <p class="qm-feriados__erro" role="alert"></p>
          <footer><button type="button" class="qd-btn qd-btn--sutil" data-cancelar>Cancelar</button><button type="submit" class="qd-btn qd-btn--primario" disabled>Adicionar etapas</button></footer></form>`;
    raiz.append(el);
    let mexeu = false, gravando = false;
    el.temRascunho = () => mexeu && !gravando;
    el.addEventListener('cancel', (e) => { if (gravando) e.preventDefault(); });
    el.addEventListener('close', () => el.remove());
    el.addEventListener('keydown', (e) => e.stopPropagation()); // as setas e os atalhos são do quadro
    el.showModal();
    const temEtapas = ctx.temSubitens(t);
    const form = el.querySelector('form'), corpo = form.querySelector('[data-corpo]'), enviar = form.querySelector('[type=submit]');
    const erro = (texto) => { if (el.isConnected) form.querySelector('[role=alert]').textContent = texto || ''; };
    let moldes = [], cargos = {};
    const atual = () => moldes.find((m) => String(m.chave) === form.elements.molde.value);

    function desenhar() {
      const m = atual();
      enviar.disabled = !m;
      if (!m) { corpo.innerHTML = ''; return; }
      const comPeso = m.passos.every((p) => p.peso), soma = m.passos.reduce((s, p) => s + (p.peso || 0), 0);
      const feitas = jaFeitas(m.passos, temEtapas ? null : t.avanco), pessoas = dados().pessoas.filter((p) => !p.sem_acesso);
      const quem = [...new Set(m.passos.map((p) => p.cargo))];
      let fase = null;
      const folhas = temEtapas ? ctx.folhasDe(t).filter((f) => f.status !== 'cancelado') : [], pesadas = folhas.length > 0 && folhas.every((f) => f.peso);
      const mistura = pesadas && !comPeso ? 'As etapas que este projeto já tem usam peso e as deste molde não: o % dele deixa de contar pelo peso.'
        : folhas.length && !pesadas && comPeso ? 'As etapas que este projeto já tem não usam peso: o % dele continua sem contar pelo peso.' : '';
      corpo.innerHTML = `<label class="qm-etapas__juntar"><input type="checkbox" name="juntar"${juntar ? ' checked' : ''}><span>Juntar em um subitem</span></label>
        <label data-pacote${juntar ? '' : ' hidden'}>Nome do subitem<input type="text" name="pacote" maxlength="120" value="${esc(m.nome)}"></label>
        <div class="qm-etapas__quem" role="group" aria-label="Quem faz">${quem.map((c) => `<label>${esc(c ? cargos[c] || c : 'Etapas sem cargo')}
            <select data-cargo="${esc(c)}">${opcoes([['', 'Definir depois'], ...pessoas.map((p) => [p.id, p.nome])])}</select></label>`).join('')}</div>
        <label>Começam em<input type="date" name="inicio" value="${comPeso ? '' : esc(temEtapas && t.inicio < hoje() ? hoje() : t.inicio || hoje())}"></label>
        <p class="qm-nota">Com data, as etapas ficam em sequência, em dias úteis, e as datas desta linha passam a vir delas. Sem data, só o % é acompanhado.</p>
        <ol class="qm-etapas__lista">${m.passos.map((p, i) => {
          const titulo = p.fase !== fase ? `<li class="qm-etapas__fase">${esc(p.fase)}</li>` : '';
          fase = p.fase;
          const vale = comPeso ? `${Math.round((p.peso / soma) * 1000) / 10}%` : `${p.dias} dia${p.dias === 1 ? '' : 's'}`;
          return `${titulo}<li><span>${esc(p.nome)}<small>${esc([cargos[p.cargo], vale].filter(Boolean).join(' · '))}</small></span>
            <select data-passo aria-label="Situação de ${esc(p.nome)}">${opcoes([['', 'A fazer'], ['feita', 'Já feita'], ['fora', 'Não usar']], feitas[i] ? 'feita' : '')}</select></li>`;
        }).join('')}</ol>
        <p class="qm-nota">${temEtapas ? `O % desta linha passa a incluir também estas etapas. ${mistura}` : `O % desta linha passa a ser a soma das etapas concluídas, ${comPeso ? 'cada uma com o seu peso' : 'pela duração de cada uma'}.`} <b data-resultado role="status"></b></p>`;
      resultado();
    }
    /** Com quanto a linha fica assim que as etapas forem criadas. */
    function resultado() {
      const m = atual(), situacoes = [...corpo.querySelectorAll('[data-passo]')].map((s) => s.value);
      const vale = m.passos.every((p, i) => p.peso || situacoes[i] === 'fora') ? 'peso' : 'dias';
      const soma = (lista) => lista.reduce((s, p) => s + p[vale], 0), usadas = m.passos.filter((_, i) => situacoes[i] !== 'fora');
      const total = soma(usadas), pct = total ? Math.round((soma(m.passos.filter((_, i) => situacoes[i] === 'feita')) / total) * 100) : 0;
      enviar.disabled = !usadas.length;
      corpo.querySelector('[data-resultado]').textContent = usadas.length
        ? temEtapas ? '' : `Começa em ${pct}%${Number.isInteger(t.avanco) && t.avanco !== pct ? ` (hoje: ${t.avanco}%)` : ''}.` : 'Deixe pelo menos uma etapa.';
    }
    form.addEventListener('input', () => { mexeu = true; });
    corpo.onchange = (e) => {
      if (e.target.matches('[data-passo]')) resultado();
      if (e.target.name === 'juntar') {
        juntar = e.target.checked;
        corpo.querySelector('[data-pacote]').hidden = !juntar;
      }
    };

    plano.etapas(t.id).then((r) => {
      if (!el.isConnected) return;
      if (!r.ok) { form.elements.molde.innerHTML = '<option value="">Não carregou</option>'; return erro(r.erro); }
      ({ moldes, cargos } = r);
      form.elements.molde.innerHTML = opcoes([['', 'Selecionar…'], ...moldes.map((m) => [String(m.chave), m.nome])]);
      form.elements.molde.disabled = false;
      if (moldes.some((m) => String(m.chave) === molde)) form.elements.molde.value = molde;
      desenhar();
      (form.elements.molde.value ? corpo.querySelector('[data-cargo]') || form.elements.molde : form.elements.molde).focus();
    });
    form.elements.molde.onchange = () => { erro(); desenhar(); };
    el.querySelectorAll('[data-cancelar]').forEach((b) => { b.onclick = () => { if (!gravando) el.close(); }; });
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (enviar.disabled) return;
      const pacote = juntar ? form.elements.pacote.value.trim() : '';
      if (juntar && !pacote) { erro('Dê um nome ao subitem.'); form.elements.pacote.focus(); return; }
      gravando = enviar.disabled = true;
      erro();
      const r = await plano.etapas(t.id, {
        molde: form.elements.molde.value, inicio: form.elements.inicio.value, pacote,
        situacoes: [...corpo.querySelectorAll('[data-passo]')].map((s) => s.value),
        pessoas: Object.fromEntries([...corpo.querySelectorAll('[data-cargo]')].filter((s) => s.value).map((s) => [s.dataset.cargo, s.value])),
      });
      gravando = false;
      if (!r.ok) {
        enviar.disabled = false;
        if (el.isConnected) erro(r.erro); else avisar(r.erro);
        return;
      }
      const criadas = new Set(r.criadas);
      ui.expandidos.add(t.id);
      if (pacote) ui.expandidos.add(r.criadas[0]);
      r.criadas.forEach((id) => ui.novos.add(id));
      el.close();
      setTimeout(() => ctx.mostrarLinha(t.id), 400); // depois de o quadro receber as etapas
      registrarDesfazer({
        manter: true, msg: `${pacote ? `“${pacote}” foi adicionado` : 'Etapas adicionadas'} em ${t.nome}. O % agora vem das etapas.`,
        desfazer: () => { dados().tarefas = dados().tarefas.filter((x) => !criadas.has(x.id)); return { msg: 'etapas retiradas' }; },
      });
    };
  }

  return { criar };
};
