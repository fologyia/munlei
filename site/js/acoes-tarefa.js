/* Janelas de "Repetir tarefa" e "Mover ou copiar para outro quadro", só nos quadros da equipe e para quem planeja.
   As regras ficam no servidor: orbita/recorrencia.py e orbita/transferir.py. */
window.orbitaRepeticao = (() => {
  const UNIDADES = { dia: ['dia', 'dias'], util: ['dia útil', 'dias úteis'], semana: ['semana', 'semanas'], mes: ['mês', 'meses'], ano: ['ano', 'anos'] };
  const valida = (r) => !!r && Object.hasOwn(UNIDADES, r.unidade) && Number.isInteger(r.cada) && r.cada >= 1 && r.cada <= 99;
  function descrever(r) {
    if (!valida(r)) return '';
    const [um, varios] = UNIDADES[r.unidade];
    return (r.cada === 1 ? `A cada ${um}` : `A cada ${r.cada} ${varios}`) + (r.modo === 'data' ? ', no dia do prazo' : '') + (r.ate ? `, até ${r.ate.split('-').reverse().join('/')}` : '');
  }
  return { UNIDADES, valida, descrever };
})();

window.criarAcoesTarefa = function (ctx) {
  'use strict';
  const { esc, tarefa, abrirPop, fecharPop, avisar, plural } = ctx;
  const painel = document.getElementById('qd-compartilhado');
  const R = window.orbitaRepeticao;
  const base = painel?.dataset.transferir;
  const botoes = (texto) => `<footer><button type="button" class="qd-btn qd-btn--sutil" data-fechar>Cancelar</button><button class="qd-btn qd-btn--primario">${texto}</button></footer>`;
  function janela(b, rotulo, html, classe = '') {
    const pop = abrirPop(b, { tipo: 'dialog', rotulo, classe: `qm-editor at-janela ${classe}`, html: `<form class="qm-form"><strong>${esc(rotulo)}</strong>${html}</form>`, focar: 'input:not([type=radio]), select' });
    pop.querySelector('[data-fechar]').onclick = () => fecharPop(true);
    return pop;
  }

  function repetir(b, id) {
    const t = tarefa(id), r = t.recorrencia;
    const data = t.prazo || t.fim;
    const pop = janela(b, 'Repetir tarefa', `<p class="qm-nota">A próxima “${esc(t.nome)}” é criada sozinha, com ${data ? 'as datas adiante' : 'o prazo contado do dia da conclusão'}. Subitens e campos vão junto; conversa, arquivos e status recomeçam.</p>
      <label>Criar a próxima<select name="modo"><option value="">Quando esta for concluída</option><option value="data"${r?.modo === 'data' ? ' selected' : ''}${data ? '' : ' disabled'}>No dia do prazo, mesmo sem concluir${data ? '' : ' (defina um prazo antes)'}</option></select></label>
      <div class="at-linha"><label>A cada<input name="cada" type="number" min="1" max="99" step="1" required value="${r?.cada || 1}"></label>
      <label>Período<select name="unidade">${Object.entries(R.UNIDADES).map(([k, [, varios]]) => `<option value="${k}"${k === (r?.unidade || 'semana') ? ' selected' : ''}>${varios}</option>`).join('')}</select></label></div>
      <label>Repetir até (opcional)<input name="ate" type="date" value="${esc(r?.ate || '')}"${data ? ` min="${esc(data)}"` : ''}></label>
      <footer>${r ? '<button type="button" class="qd-btn qd-btn--sutil at-parar" data-parar>Parar de repetir</button>' : ''}<button type="button" class="qd-btn qd-btn--sutil" data-fechar>Cancelar</button><button class="qd-btn qd-btn--primario">Salvar</button></footer>`);
    const gravar = (regra, msg) => {
      const atual = tarefa(id);
      fecharPop(false);
      if (!atual) return;
      if (regra) atual.recorrencia = regra; else delete atual.recorrencia;
      ctx.salvar();
      ctx.render({ foco: b.dataset.k });
      ctx.registrarDesfazer({ msg });
    };
    pop.querySelector('[data-parar]')?.addEventListener('click', () => gravar(null, `“${t.nome}” não se repete mais.`));
    pop.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      const f = new FormData(e.target), regra = { cada: Number(f.get('cada')), unidade: f.get('unidade') };
      if (f.get('modo')) regra.modo = f.get('modo');
      if (f.get('ate')) regra.ate = f.get('ate');
      // o dia do mês original vale para sempre: 31 de janeiro, 28 de fevereiro, 31 de março
      if (r?.dia && r.unidade === regra.unidade) regra.dia = r.dia;
      gravar(regra, `“${t.nome}” se repete: ${R.descrever(regra).toLowerCase()}.`);
    };
  }

  async function transferir(b, ids) {
    const pop = janela(b, 'Mover ou copiar para outro quadro', `<div data-corpo><p class="qm-nota" role="status">Carregando…</p></div>${botoes('Mover')}`, 'at-transferir');
    const form = pop.querySelector('form'), corpo = pop.querySelector('[data-corpo]'), enviar = form.querySelector('.qd-btn--primario');
    form.onsubmit = (e) => e.preventDefault();
    enviar.disabled = true;
    const falhou = (erro) => { if (pop.isConnected) corpo.innerHTML = `<p class="qm-nota" role="alert">${esc(erro.message)}</p>`; };
    let quadros;
    try {
      await painel.aguardarSalvo();
      ({ quadros } = await window.orbita.pedir(base));
    } catch (erro) { return falhou(erro); }
    if (!pop.isConnected) return;
    if (!quadros.length) return falhou(new Error('Não há outro quadro nesta área.'));
    corpo.innerHTML = `<div class="at-modo" role="radiogroup" aria-label="Ação"><label><input type="radio" name="modo" value="mover" checked> Mover</label><label><input type="radio" name="modo" value="copiar"> Copiar</label></div>
      <label>Quadro<select name="destino">${quadros.map((q) => `<option value="${esc(q.id)}">${esc(q.titulo)}</option>`).join('')}</select></label>
      <label>Grupo<select name="grupo"></select></label>
      <div data-previa role="status"></div>`;
    const previa = corpo.querySelector('[data-previa]'), campo = form.elements;
    let versao = 0, criar = false;
    const pedido = (extra) => window.orbita.pedir(base, {
      tarefas: ids, destino: campo.destino.value, grupo: campo.grupo.value, copiar: campo.modo.value === 'copiar', criar_colunas: criar, ...extra });
    const grupos = () => { campo.grupo.innerHTML = quadros.find((q) => q.id === campo.destino.value).grupos.map((g) => `<option value="${esc(g.id)}">${esc(g.nome)}</option>`).join(''); };
    async function conferir() {
      const atual = ++versao, copiar = campo.modo.value === 'copiar';
      enviar.disabled = true;
      enviar.textContent = copiar ? 'Copiar' : 'Mover';
      try {
        const r = await pedido({ previa: true, criar_colunas: false });
        if (atual !== versao || !pop.isConnected) return;
        const extra = r.tarefas - ids.length;
        previa.innerHTML = `<p class="qm-nota">${plural(r.tarefas, 'tarefa', 'tarefas')}${extra > 0 ? `, contando ${plural(extra, 'subitem', 'subitens')}` : ''}. ${copiar ? 'A cópia não leva conversa, arquivos nem horas.' : 'Conversa, arquivos e horas vão junto.'}</p>${
          r.sem_par.length ? `<p class="at-aviso">${r.sem_par.length === 1 ? 'Esta coluna não existe' : 'Estas colunas não existem'} no quadro de destino: <b>${esc(r.sem_par.map((c) => c.nome).join(', '))}</b>.${copiar ? '' : ' Sem criar, os valores se perdem.'}</p><label class="at-criar"><input type="checkbox" name="criar"${criar ? ' checked' : ''}> Criar no destino</label>` : ''}`;
        enviar.disabled = false;
      } catch (erro) {
        if (atual === versao && pop.isConnected) previa.innerHTML = `<p class="at-aviso" role="alert">${esc(erro.message)}</p>`;
      }
    }
    // ao mover, o padrão é não perder nada; ao copiar, não encher o destino de colunas
    const acertarPadrao = () => { criar = campo.modo.value === 'mover'; };
    corpo.addEventListener('change', (e) => {
      if (e.target.name === 'criar') { criar = e.target.checked; return; }
      if (e.target.name === 'modo') acertarPadrao();
      if (e.target.name === 'destino') grupos();
      void conferir();
    });
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (enviar.disabled) return;
      enviar.disabled = true;
      const copiar = campo.modo.value === 'copiar';
      try {
        await painel.aguardarSalvo();
        const r = await pedido({});
        fecharPop(false);
        if (!copiar) ctx.limparSelecao();
        await ctx.atualizar();
        ctx.avisarComLink(`${plural(r.tarefas, copiar ? 'tarefa copiada' : 'tarefa movida', copiar ? 'tarefas copiadas' : 'tarefas movidas')} para ${r.titulo}.`, r.url, 'Abrir quadro', async () => {
          await painel.aguardarSalvo();
          const { tarefas } = await window.orbita.pedir(base, { desfazer: r.desfazer });
          await ctx.atualizar();
          return copiar ? `Desfeito: ${plural(tarefas, 'cópia retirada', 'cópias retiradas')} de ${r.titulo}.` : `Desfeito: ${plural(tarefas, 'tarefa voltou', 'tarefas voltaram')} de ${r.titulo}.`;
        });
      } catch (erro) {
        if (pop.isConnected) { previa.innerHTML = `<p class="at-aviso" role="alert">${esc(erro.message)}</p>`; enviar.disabled = false; } else avisar(erro.message);
      }
    };
    acertarPadrao();
    grupos();
    campo.destino.focus();
    void conferir();
  }
  return { repetir, transferir, podeRepetir: !!painel && ctx.podePlanejar, podeTransferir: !!base && ctx.podePlanejar };
};
