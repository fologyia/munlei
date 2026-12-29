/* Pendências: o que um projeto ou uma etapa espera para andar, com quem está e até quando. A que trava deixa o projeto
   travado no quadro, no farol e na carteira. Quem grava, soma e avisa é o servidor (orbita/pendencias.py). */
window.criarPendenciasQuadro = function (ctx, apoio) {
  'use strict';
  const { plano, dataBR } = apoio;
  const { raiz, dados, esc, ico, avisar, hoje } = ctx;
  const FORA = 'fora', plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const de = (t) => plano.estado.dados?.pendencias?.tarefas?.[t.id] || null;
  const travando = (t) => !['feito', 'cancelado'].includes(t.status) && de(t)?.travam > 0;
  /** Travada por uma pendência ou pelo status Parado, que diz o mesmo sem explicar. */
  const travada = (t) => t.status === 'parado' || travando(t);
  const vencida = (p) => !!p.prazo && p.prazo < hoje();
  const quando = (p) => (p.prazo ? `${vencida(p) ? 'venceu em' : 'até'} ${dataBR(p.prazo)}` : '');
  /** A mais urgente, em uma linha. */
  const frase = (t) => {
    const p = de(t);
    return p?.n ? [`${p.tipo_nome}: ${p.texto}`, p.quem && `com ${p.quem}`, quando(p), p.n > 1 && `mais ${p.n - 1}`].filter(Boolean).join(' · ') : '';
  };

  // quem só lê também abre a lista: `data-consulta` libera o clique (site/js/acesso-quadro.js)
  const soLeitura = () => raiz.classList.contains('is-leitura') || document.getElementById('qd-compartilhado')?.dataset.edita === 'nao';
  function celula(base, t) {
    const p = de(t);
    if (!p?.n && !p?.resolvidas && soLeitura()) return `<span class="qm-cel pd-cel is-vazia">—</span>`;
    base += ' data-consulta';
    if (!p?.n) {
      const feitas = p?.resolvidas ? plural(p.resolvidas, 'resolvida', 'resolvidas') : '';
      return `<button class="qm-cel pd-cel is-vazia" ${base} aria-haspopup="dialog" title="${feitas ? 'Ver as pendências resolvidas' : 'Registrar uma pendência'}" aria-label="Pendências de ${esc(t.nome)}: ${feitas || 'nenhuma'}">${feitas || '<span aria-hidden="true">+</span>'}</button>`;
    }
    const trava = travando(t), atrasada = trava && vencida(p);
    return `<button class="qm-cel pd-cel${trava ? ' is-trava' : ''}" ${base} aria-haspopup="dialog" title="${esc(frase(t))}" aria-label="Pendências de ${esc(t.nome)}: ${trava ? 'travada. ' : ''}${esc(frase(t))}">${
      trava ? ico(atrasada ? 'alerta' : 'cadeado') : ''}<span>${esc(p.tipo_nome)}</span>${p.n > 1 ? `<b>+${p.n - 1}</b>` : ''}</button>`;
  }

  // ------------------------------------------------------------ janela
  function abrir(t, { nova = false } = {}) {
    const leitura = soLeitura();
    const el = document.createElement('dialog');
    el.className = 'qm-registro pd-janela';
    el.setAttribute('aria-labelledby', 'pd-titulo');
    el.innerHTML = `<header><h2 id="pd-titulo">Pendências de ${esc(t.nome)}</h2><button type="button" data-fechar aria-label="Fechar">×</button></header>
      <p class="pd-sub">O que falta para ${t.pai ? 'esta etapa' : 'este projeto'} andar, com quem está e até quando.</p>
      <div data-form></div><div data-lista><p class="qm-nota" role="status">Carregando…</p></div>`;
    raiz.append(el);
    let itens = [], gravando = false, mexeu = false, aberto = null; // aberto: { op: 'resolver' | 'remover', id } da linha em uso
    const lugar = el.querySelector('[data-form]'), lista = el.querySelector('[data-lista]');
    const opcoes = () => plano.estado.dados?.pendencias?.opcoes || [];
    el.temRascunho = () => mexeu && !gravando;
    el.addEventListener('cancel', (e) => { if (gravando) e.preventDefault(); });
    el.addEventListener('close', () => { el.remove(); (document.querySelector('dialog[open]') || raiz).querySelector(`[data-k="${CSS.escape(`campo:pendencias:${t.id}`)}"]`)?.focus({ preventScroll: true }); });
    el.addEventListener('keydown', (e) => e.stopPropagation()); // as setas e os atalhos são do quadro
    el.showModal();

    async function enviar(corpo, mensagem, onde) {
      if (gravando) return false;
      gravando = true;
      el.toggleAttribute('data-gravando', true);
      const r = await plano.pendencias(t.id, corpo);
      gravando = false;
      el.removeAttribute('data-gravando');
      if (!r.ok) {
        const alerta = el.isConnected && onde?.querySelector('[role=alert]');
        if (alerta) alerta.textContent = r.erro; else avisar(r.erro);
        return false;
      }
      itens = r.itens;
      ctx.anunciar(mensagem);
      return true;
    }

    // ---------------------------------------------------------- formulário
    function formulario(p = null) {
      const pessoas = dados().pessoas.map((x) => [x.id, x.nome]), quem = p?.responsavel || (p?.quem ? FORA : '');
      if (p?.responsavel && !pessoas.some(([id]) => id === p.responsavel)) pessoas.push([p.responsavel, p.quem]);
      const op = (v, nome) => `<option value="${esc(v)}"${v === quem ? ' selected' : ''}>${esc(nome)}</option>`;
      mexeu = false;
      lugar.innerHTML = `<form class="qm-form pd-form"><strong>${p ? 'Editar pendência' : 'Nova pendência'}</strong>
        <fieldset class="pd-tipos"><legend>O que falta</legend>${opcoes().map(([id, nome]) => `<label><input type="radio" name="tipo" value="${esc(id)}" required${id === p?.tipo ? ' checked' : ''}><span>${esc(nome)}</span></label>`).join('')}</fieldset>
        <label>Descrição<textarea name="descricao" rows="2" maxlength="300" required placeholder="Ex.: medida do vão da porta no local">${esc(p?.descricao || '')}</textarea></label>
        <div class="pd-linha"><label>Com quem está<select name="responsavel">${op('', 'Definir depois')}${pessoas.map(([id, nome]) => op(id, nome)).join('')}${op(FORA, 'Alguém de fora (cliente, fornecedor…)')}</select></label>
          <label>Resolver até<input type="date" name="prazo" value="${esc(p?.prazo || '')}"></label></div>
        <label data-quem${quem === FORA ? '' : ' hidden'}>Nome de quem é de fora<input name="quem" maxlength="60" autocomplete="off" value="${esc(quem === FORA ? p.quem : '')}"></label>
        <label class="pd-trava"><input type="checkbox" name="trava"${!p || p.trava ? ' checked' : ''}><span>Trava o projeto <small>Ele aparece como travado até isto ser resolvido</small></span></label>
        <p class="qm-feriados__erro" role="alert"></p>
        <footer><button type="button" class="qd-btn qd-btn--sutil" data-cancelar>Cancelar</button><button type="submit" class="qd-btn qd-btn--primario">${p ? 'Salvar' : 'Registrar'}</button></footer></form>`;
      const form = lugar.querySelector('form');
      form.addEventListener('input', () => { mexeu = true; });
      form.elements.responsavel.onchange = (e) => {
        const fora = e.target.value === FORA;
        form.querySelector('[data-quem]').hidden = !fora;
        if (fora) form.elements.quem.focus();
      };
      form.querySelector('[data-cancelar]').onclick = () => fecharForm(p?.id);
      form.onsubmit = async (e) => {
        e.preventDefault();
        const v = Object.fromEntries(new FormData(form)), fora = v.responsavel === FORA;
        const corpo = { tipo: v.tipo, descricao: v.descricao, prazo: v.prazo, trava: form.elements.trava.checked, responsavel: fora ? '' : v.responsavel, quem: fora ? v.quem : '' };
        if (p) corpo.id = p.id;
        const antes = new Set(itens.map((x) => x.id));
        if (await enviar(corpo, p ? 'Pendência alterada.' : 'Pendência registrada.', form) && el.isConnected) fecharForm(p?.id || itens.find((x) => !antes.has(x.id))?.id);
      };
      form.querySelector(p ? 'textarea' : 'input[name=tipo]').focus();
    }
    function fecharForm(foco) {
      mexeu = false;
      lugar.innerHTML = leitura ? '' : `<button type="button" class="qd-btn qd-btn--contorno" data-nova>${ico('mais')}Nova pendência</button>`;
      listar();
      (lista.querySelector(`[data-item="${foco}"] button`) || lugar.querySelector('button') || el.querySelector('[data-fechar]')).focus({ preventScroll: !foco });
    }

    // ---------------------------------------------------------- lista
    const detalhes = (p) => [p.quem && `com ${p.quem}`, p.resolvida_em ? '' : quando(p), p.etapa && `em ${p.etapa}`].filter(Boolean);
    function acoes(p) {
      if (leitura) return '';
      if (aberto?.id === p.id && aberto.op === 'resolver') {
        return `<form class="pd-resolver" data-resolver><label>Como foi resolvida? (opcional)<input name="solucao" maxlength="300" autocomplete="off"></label>
          <button type="submit" class="qd-btn qd-btn--primario">Resolver</button><button type="button" class="qd-btn qd-btn--sutil" data-op="voltar">Cancelar</button><p class="qm-feriados__erro" role="alert"></p></form>`;
      }
      if (aberto?.id === p.id) {
        return `<div class="pd-acoes" role="group" aria-label="Excluir pendência"><span>Excluir de vez? Se já foi atendida, prefira resolver.</span><button type="button" class="qd-link pd-perigo" data-op="excluir">Excluir</button><button type="button" class="qd-link" data-op="voltar">Cancelar</button><p class="qm-feriados__erro" role="alert"></p></div>`;
      }
      const botao = (op, nome) => `<button type="button" class="qd-link" data-op="${op}" aria-label="${nome}: ${esc(p.descricao)}">${nome}</button>`;
      return `<div class="pd-acoes">${p.resolvida_em ? botao('reabrir', 'Reabrir') : `<button type="button" class="qd-btn qd-btn--contorno" data-op="resolver" aria-label="Resolver: ${esc(p.descricao)}">Resolver</button>${p.pode_editar ? botao('editar', 'Editar') : ''}`}${p.pode_editar ? botao('remover', 'Excluir') : ''}<p class="qm-feriados__erro" role="alert"></p></div>`;
    }
    const item = (p) => `<li data-item="${p.id}" class="${p.resolvida_em ? 'is-resolvida' : p.trava ? 'is-trava' : ''}">
      <p class="pd-topo"><span class="pd-tipo">${!p.resolvida_em && p.trava ? ico('cadeado') : ''}${esc(p.tipo_nome)}</span>${p.vencida ? '<span class="pd-vencida">Vencida</span>' : ''}</p>
      <p class="pd-texto">${esc(p.descricao)}</p>
      ${p.solucao ? `<p class="pd-solucao">${esc(p.solucao)}</p>` : ''}
      <p class="pd-meta">${detalhes(p).map((x) => `<b>${esc(x)}</b>`).join('')}<span>${p.resolvida_em ? `resolvida por ${esc(p.resolvida_por)} em ${dataBR(p.resolvida_em)}` : `registrada por ${esc(p.aberta_por)} em ${dataBR(p.aberta_em)}`}</span></p>
      ${acoes(p)}</li>`;
    let verResolvidas = false;
    function listar() {
      const abertas = itens.filter((p) => !p.resolvida_em), feitas = itens.filter((p) => p.resolvida_em);
      lista.innerHTML = `${abertas.length ? `<ul class="pd-lista">${abertas.map(item).join('')}</ul>` : `<p class="pd-vazio">Nada travando no momento.</p>`}
        ${feitas.length ? `<details class="pd-feitas"${verResolvidas ? ' open' : ''}><summary>${plural(feitas.length, 'resolvida', 'resolvidas')}</summary><ul class="pd-lista">${feitas.map(item).join('')}</ul></details>` : ''}`;
      const caixa = lista.querySelector('details');
      if (caixa) caixa.ontoggle = () => { verResolvidas = caixa.open; };
    }
    lista.onclick = async (e) => {
      const b = e.target.closest('[data-op]'), linha = b?.closest('[data-item]'), p = linha && itens.find((x) => x.id === Number(linha.dataset.item));
      if (!p || gravando) return;
      const { op } = b.dataset;
      if (op === 'editar') {
        if (mexeu && !(await window.orbita.confirmar({ titulo: 'Trocar de pendência?', texto: 'O que você escreveu na outra ainda não foi salvo.', acao: 'Trocar sem salvar', cancelar: 'Continuar escrevendo', perigo: true }))) return;
        return formulario(p);
      }
      if (['resolver', 'remover', 'voltar'].includes(op)) {
        aberto = op === 'voltar' ? null : { op, id: p.id };
        listar();
        lista.querySelector(`[data-item="${p.id}"] :is(input, [data-op=voltar], button)`)?.focus();
        return;
      }
      const feito = op === 'reabrir' ? await enviar({ reabrir: p.id }, 'Pendência reaberta.', linha) : await enviar({ remover: p.id }, 'Pendência excluída.', linha);
      if (feito && el.isConnected) { aberto = null; listar(); (lista.querySelector(`[data-item="${p.id}"] button`) || lugar.querySelector('button, input'))?.focus(); }
    };
    lista.onsubmit = async (e) => {
      e.preventDefault();
      const linha = e.target.closest('[data-item]');
      if (await enviar({ resolver: Number(linha.dataset.item), solucao: e.target.elements.solucao.value }, 'Pendência resolvida.', linha) && el.isConnected) {
        aberto = null;
        listar();
        (lista.querySelector('button') || lugar.querySelector('button, input') || el.querySelector('[data-fechar]')).focus();
      }
    };
    lugar.onclick = (e) => { if (e.target.closest('[data-nova]')) formulario(); };
    el.querySelector('[data-fechar]').onclick = () => { if (!gravando) el.close(); };

    plano.pendencias(t.id).then((r) => {
      if (!el.isConnected) return;
      if (!r.ok) { lista.innerHTML = `<p class="qm-feriados__erro" role="alert">${esc(r.erro)}</p>`; return; }
      itens = r.itens;
      if (!leitura && (nova || !itens.length)) { listar(); formulario(); } else fecharForm();
    });
  }

  return { de, travada, travando, frase, celula, abrir };
};
