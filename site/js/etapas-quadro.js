/* Etapas do projeto dentro da linha dele: um molde vira subitens com quem faz, dias úteis e peso.
   Com etapas, o % real da linha passa a vir delas; quem cria e confere é o servidor (orbita/etapas.py). */
window.criarEtapasQuadro = function (ctx, api) {
  'use strict';
  const { dados, ui, esc, abrirPop, fecharPop, render, avisar, anunciar, registrarDesfazer, plano, hoje, tarefa } = ctx;
  const moldesUrl = document.getElementById('qd-compartilhado')?.dataset.moldes;
  const CARGOS = JSON.parse(document.getElementById('qd-cargos')?.textContent || '{}');
  const opcoes = (pares, v = '') => pares.map(([k, n]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(n)}</option>`).join('');

  /** Etapas que o % informado à mão já cobre: só quando todas têm peso e a soma é 100. */
  function jaFeitas(passos, avanco) {
    let soma = 0;
    const comPeso = passos.reduce((s, p) => s + (p.peso || 0), 0) === 100 && passos.every((p) => p.peso);
    return passos.map((p) => { soma += p.peso || 0; return comPeso && Number.isInteger(avanco) && soma <= avanco; });
  }

  function criar(b, t) {
    const el = abrirPop(b, {
      tipo: 'dialog', rotulo: `Etapas de ${t.nome}`, classe: 'qm-editor qm-etapas', focar: 'select',
      html: `<strong>Etapas de ${esc(t.nome)}</strong>
        <form class="qm-form"><label>Molde<select name="molde" required disabled><option value="">Carregando…</option></select></label>
          <div data-corpo></div><p class="qm-feriados__erro" role="alert"></p>
          <footer><button type="button" class="qd-btn qd-btn--sutil" data-cancelar>Cancelar</button><button type="submit" class="qd-btn qd-btn--primario" disabled>Criar etapas</button></footer></form>
        ${moldesUrl ? `<p class="qm-nota">Quer outras etapas ou pesos? Monte o seu em <a class="qd-link" href="${esc(moldesUrl)}">Moldes de projeto</a>.</p>` : ''}`,
    });
    const form = el.querySelector('form'), corpo = form.querySelector('[data-corpo]'), enviar = form.querySelector('[type=submit]');
    const erro = (texto) => { if (el.isConnected) form.querySelector('[role=alert]').textContent = texto || ''; };
    let moldes = [], cargos = {};
    const atual = () => moldes.find((m) => String(m.chave) === form.elements.molde.value);

    function desenhar() {
      const m = atual();
      enviar.disabled = !m;
      if (!m) { corpo.innerHTML = ''; return; }
      const comPeso = m.passos.every((p) => p.peso), soma = m.passos.reduce((s, p) => s + (p.peso || 0), 0);
      const feitas = jaFeitas(m.passos, t.avanco), pessoas = dados().pessoas.filter((p) => !p.sem_acesso);
      const quem = [...new Set(m.passos.map((p) => p.cargo))];
      let fase = null;
      corpo.innerHTML = `<div class="qm-etapas__quem" role="group" aria-label="Quem faz">${quem.map((c) => `<label>${esc(c ? cargos[c] || c : 'Etapas sem cargo')}
            <select data-cargo="${esc(c)}">${opcoes([['', 'Definir depois'], ...pessoas.map((p) => [p.id, p.nome])])}</select></label>`).join('')}</div>
        <label>Começam em<input type="date" name="inicio" value="${comPeso ? '' : esc(t.inicio || hoje())}"></label>
        <p class="qm-nota">Com data, as etapas ficam em sequência, em dias úteis, e as datas desta linha passam a vir delas. Sem data, só o % é acompanhado.</p>
        <ol class="qm-etapas__lista">${m.passos.map((p, i) => {
          const titulo = p.fase !== fase ? `<li class="qm-etapas__fase">${esc(p.fase)}</li>` : '';
          fase = p.fase;
          const vale = comPeso ? `${Math.round((p.peso / soma) * 1000) / 10}%` : `${p.dias} dia${p.dias === 1 ? '' : 's'}`;
          return `${titulo}<li><span>${esc(p.nome)}<small>${esc([cargos[p.cargo], vale].filter(Boolean).join(' · '))}</small></span>
            <select data-passo aria-label="Situação de ${esc(p.nome)}">${opcoes([['', 'A fazer'], ['feita', 'Já feita'], ['fora', 'Não usar']], feitas[i] ? 'feita' : '')}</select></li>`;
        }).join('')}</ol>
        <p class="qm-nota">O % desta linha passa a ser a soma das etapas concluídas, ${comPeso ? 'cada uma com o seu peso' : 'pela duração de cada uma'}. <b data-resultado role="status"></b></p>`;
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
        ? `Começa em ${pct}%${Number.isInteger(t.avanco) && t.avanco !== pct ? ` (hoje: ${t.avanco}%)` : ''}.` : 'Deixe pelo menos uma etapa.';
    }
    corpo.onchange = (e) => { if (e.target.matches('[data-passo]')) resultado(); };

    plano.etapas(t.id).then((r) => {
      if (!el.isConnected) return;
      if (!r.ok) { form.elements.molde.innerHTML = '<option value="">Não carregou</option>'; return erro(r.erro); }
      ({ moldes, cargos } = r);
      form.elements.molde.innerHTML = opcoes([['', 'Selecionar…'], ...moldes.map((m) => [String(m.chave), m.nome])]);
      form.elements.molde.disabled = false;
      form.elements.molde.focus();
    });
    form.elements.molde.onchange = () => { erro(); desenhar(); };
    form.querySelector('[data-cancelar]').onclick = () => fecharPop(true);
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (enviar.disabled) return;
      enviar.disabled = true;
      erro();
      const r = await plano.etapas(t.id, {
        molde: form.elements.molde.value, inicio: form.elements.inicio.value,
        situacoes: [...corpo.querySelectorAll('[data-passo]')].map((s) => s.value),
        pessoas: Object.fromEntries([...corpo.querySelectorAll('[data-cargo]')].filter((s) => s.value).map((s) => [s.dataset.cargo, s.value])),
      });
      if (!r.ok) {
        enviar.disabled = false;
        if (el.isConnected) erro(r.erro); else avisar(r.erro);
        return;
      }
      const criadas = new Set(r.criadas);
      ui.expandidos.add(t.id);
      r.criadas.forEach((id) => ui.novos.add(id));
      if (el.isConnected) fecharPop(true);
      registrarDesfazer({
        manter: true, msg: `Etapas criadas em ${t.nome}. O % agora vem delas.`,
        desfazer: () => { dados().tarefas = dados().tarefas.filter((x) => !criadas.has(x.id)); return { msg: 'etapas retiradas' }; },
      });
    };
  }

  /** De onde vem o % de uma linha com subitens: uma por linha, sem abrir o quadro inteiro. */
  function ver(b, t) {
    const itens = api.subitens(t).filter((f) => f.status !== 'cancelado'), pct = api.avancoDe(t), pacote = api.pacoteDe(t);
    const nomes = (f) => {
      const dentro = api.subitens(f).filter((x) => x.status !== 'cancelado');
      if (dentro.length) return `${dentro.filter((x) => x.status === 'feito').length} de ${dentro.length} concluídas`;
      return ctx.responsaveis(f).map((id) => ctx.pessoa(id)?.nome).filter(Boolean).join(', ') || CARGOS[f.cargo];
    };
    abrirPop(b, {
      tipo: 'dialog', rotulo: `Avanço de ${t.nome}`, classe: 'qm-editor qm-etapas', focar: 'button',
      html: `<strong>${esc(t.nome)}: ${pct === null ? 'N/D' : `${pct.toLocaleString('pt-BR')}%`}</strong>
        <p class="qm-nota">${pct === null ? esc(pacote.motivo || 'Sem % calculável.') : 'O % vem das etapas. Marque cada uma como concluída para ele andar.'}</p>
        <ol class="qm-etapas__lista">${itens.map((f) => { const n = api.avancoDe(f); return `<li><span>${esc(f.nome)}<small>${esc(nomes(f) || 'Sem responsável')}</small></span><b>${n === null ? 'N/D' : `${n.toLocaleString('pt-BR')}%`}</b></li>`; }).join('')}</ol>
        <button type="button" class="qd-btn qd-btn--contorno" data-op="abrir">Ver as etapas no quadro</button>`,
      aoAcao: () => {
        fecharPop(false);
        ui.expandidos.add(t.id);
        render({ foco: `sub:${t.id}` });
        anunciar(`Etapas de ${tarefa(t.id)?.nome || t.nome} abertas.`);
      },
    });
  }
  return { criar, ver };
};
