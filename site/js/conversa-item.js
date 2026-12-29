/* Conversa da tarefa: respostas em fio, edição, exclusão, reações e atualização fixada.

   No quadro da equipe cada ação é um pedido próprio ao servidor (orbita/conversas.py), que confere quem escreveu.
   Na demonstração a mudança é feita direto na tarefa deste navegador. */
window.criarConversa = function (ctx) {
  'use strict';
  const { esc, formatar, tarefa, dados, enviar, salvar, eu, autor, podePlanejar, mensagem, redesenhar } = ctx;
  const REACOES = ['👍', '❤️', '🎉', '😄', '👀', '✅'];
  const EXCLUIDA = 'Atualização excluída';
  const EU = eu || 'eu';
  const VAZIO = `<div class="qi-vazio"><svg viewBox="0 0 190 130" aria-hidden="true"><ellipse cx="95" cy="119" rx="70" ry="7" fill="#eef0f6"/>
    <rect x="26" y="22" width="104" height="62" rx="12" fill="#e3e9ff"/><path d="M48 82v18l19-18z" fill="#e3e9ff"/><path d="M42 42h60M42 54h72M42 66h38" stroke="#9aaaf0" stroke-width="5" stroke-linecap="round"/>
    <rect x="84" y="52" width="84" height="48" rx="12" fill="#fff" stroke="#6161ff" stroke-width="2.5"/><path d="M146 99v15l-16-15" fill="#fff" stroke="#6161ff" stroke-width="2.5" stroke-linejoin="round"/>
    <circle cx="106" cy="76" r="5" fill="#ff5a7a"/><circle cx="126" cy="76" r="5" fill="#fdab3d"/><circle cx="146" cy="76" r="5" fill="#00c875"/></svg>
    <strong>Nenhuma atualização ainda</strong><p>Compartilhe o progresso, mencione um colega ou envie um arquivo para dar andamento às coisas.</p></div>`;
  let aberto = null; // { acao: 'responder' | 'editar' | 'excluir' | 'reagir', nota, texto }
  let ocupado = false;

  const chave = (m) => m.id || m.data;
  const minha = (m) => (enviar ? !!m.autor_id && m.autor_id === EU : true);
  const nomePessoa = (id) => (id === EU ? 'Você' : dados().pessoas.find((p) => p.id === id)?.nome || 'Alguém');
  const notas = (id) => (tarefa(id)?.conversa || []).filter((m) => m.tipo === 'nota');
  const contar = (t) => (t.conversa || []).filter((m) => m.tipo === 'nota' && !m.excluida).length;

  function editor(rotulo, texto, botao) {
    return `<form class="qi-resposta" data-conversa-form><label class="sr-only" for="qi-resposta-texto">${rotulo}</label>${window.orbitaTexto.barra()}
      <textarea id="qi-resposta-texto" maxlength="4000" rows="3" required placeholder="${rotulo}">${esc(texto)}</textarea><div data-pessoas hidden></div>${window.orbitaTexto.editorLink()}
      <footer><button type="button" data-mencionar aria-label="Mencionar colega">@</button><span></span><button type="button" class="qd-btn qd-btn--sutil" data-conversa="cancelar">Cancelar</button><button class="qd-btn qd-btn--primario">${botao}</button></footer></form>`;
  }
  function htmlNota(m, resposta) {
    const k = esc(chave(m)), agora = aberto?.nota === chave(m) ? aberto : null;
    const b = (acao, texto, extra = '') => `<button type="button" data-conversa="${acao}" data-nota="${k}"${extra}>${texto}</button>`;
    const reacoes = Object.entries(m.reacoes || {}).map(([emoji, pessoas]) => {
      const nomes = pessoas.map(nomePessoa).join(', '), marcada = pessoas.includes(EU);
      return `<button type="button" class="qi-reacao" data-conversa="reagir" data-nota="${k}" data-emoji="${emoji}" aria-pressed="${marcada}" title="${esc(nomes)}" aria-label="${emoji} ${pessoas.length}: ${esc(nomes)}">${emoji} ${pessoas.length}</button>`;
    }).join('');
    if (m.excluida) return `<p class="qi-excluida">${EXCLUIDA}</p>`;
    return `<header><b>${esc(m.autor)}</b><small>${m.fixada ? '<span class="qi-fixada">Fixada</span> ' : ''}${esc(new Date(m.data).toLocaleString('pt-BR'))}${m.editada ? ' · editada' : ''}</small></header>
      ${agora?.acao === 'editar' ? editor('Editar atualização', aberto.texto, 'Salvar') : `<p>${formatar(m.texto)}</p>`}
      ${agora?.acao === 'excluir' ? `<div class="qi-confirma" role="alertdialog" aria-label="Excluir atualização"><span>Excluir esta atualização?</span><button type="button" class="qd-btn qd-btn--sutil" data-conversa="cancelar">Cancelar</button><button type="button" class="qd-btn qd-btn--primario kb-perigo" data-conversa="confirmar">Excluir</button></div>`
        : `<div class="qi-acoes">${reacoes}${b('escolher', agora?.acao === 'reagir' ? 'Fechar' : 'Reagir', ` aria-expanded="${agora?.acao === 'reagir'}"`)}${b('responder', 'Responder')}${resposta ? '' : b('fixar', m.fixada ? 'Desafixar' : 'Fixar')}${minha(m) ? b('editar', 'Editar') : ''}${minha(m) || podePlanejar ? b('excluir', 'Excluir') : ''}</div>
      ${agora?.acao === 'reagir' ? `<div class="qi-emojis" role="group" aria-label="Escolher reação">${REACOES.map((e) => `<button type="button" data-conversa="reagir" data-nota="${k}" data-emoji="${e}" aria-label="Reagir com ${e}">${e}</button>`).join('')}</div>` : ''}`}`;
  }
  /** As principais vêm da mais nova para a mais antiga, com as fixadas antes; as respostas, em ordem de leitura. */
  function html(id) {
    const todas = notas(id), ids = new Set(todas.map(chave)), respostas = new Map();
    const principais = todas.filter((m) => {
      if (!m.resposta || !ids.has(m.resposta)) return true;
      if (!respostas.has(m.resposta)) respostas.set(m.resposta, []);
      if (!m.excluida) respostas.get(m.resposta).push(m);
      return false;
    }).filter((m) => !m.excluida || respostas.get(chave(m))?.length).reverse();
    principais.sort((a, b) => !!b.fixada - !!a.fixada);
    if (!principais.length) return VAZIO;
    return principais.map((m) => {
      const fio = respostas.get(chave(m)) || [], alvo = aberto?.acao === 'responder' && (aberto.nota === chave(m) || fio.some((r) => chave(r) === aberto.nota));
      return `<article${m.fixada ? ' class="is-fixada"' : ''} data-nota-id="${esc(chave(m))}">${htmlNota(m, false)}${fio.length || alvo ? `<div class="qi-fio">${fio.map((r) => `<div data-nota-id="${esc(chave(r))}">${htmlNota(r, true)}</div>`).join('')}${alvo ? editor('Escreva uma resposta', aberto.texto, 'Responder') : ''}</div>` : ''}</article>`;
    }).join('');
  }

  function aplicarLocal(id, op) {
    const t = tarefa(id), m = notas(id).find((x) => chave(x) === op.nota);
    if (!m) return;
    m.id ||= crypto.randomUUID();
    if (op.acao === 'responder') t.conversa.push({ tipo: 'nota', texto: op.texto, autor: autor(), data: new Date().toISOString(), id: crypto.randomUUID(), resposta: m.resposta || m.id });
    else if (op.acao === 'editar' && op.texto !== m.texto) Object.assign(m, { texto: op.texto, editada: true });
    else if (op.acao === 'excluir') { for (const k of ['reacoes', 'fixada', 'editada']) delete m[k]; Object.assign(m, { texto: EXCLUIDA, excluida: true }); }
    else if (op.acao === 'fixar') { if (op.ligar) m.fixada = true; else delete m.fixada; }
    else if (op.acao === 'reagir') {
      const pessoas = (m.reacoes?.[op.emoji] || []).filter((p) => p !== EU).concat(op.ligar ? [EU] : []);
      m.reacoes = { ...m.reacoes, [op.emoji]: pessoas };
      if (!pessoas.length) delete m.reacoes[op.emoji];
      if (!Object.keys(m.reacoes).length) delete m.reacoes;
    }
    salvar();
  }
  async function executar(id, op, aviso) {
    if (ocupado) return;
    ocupado = true;
    mensagem('');
    try {
      if (enviar) await enviar({ tipo: 'conversa', tarefa: id, ...op });
      else aplicarLocal(id, op);
      aberto = null;
      if (aviso) mensagem(aviso);
    } catch (erro) {
      mensagem(erro.message || 'Não foi possível salvar. Tente novamente.');
    } finally {
      ocupado = false;
      redesenhar();
    }
  }
  const guardarTexto = (el) => { if (aberto) aberto.texto = el.value; };
  function abrir(acao, nota, texto = '') {
    aberto = { acao, nota, texto };
    redesenhar();
  }
  /** Devolve o foco ao campo aberto depois de cada redesenho. */
  const foco = () => (['responder', 'editar'].includes(aberto?.acao) ? '#qi-resposta-texto' : aberto?.acao === 'excluir' ? '[data-conversa="confirmar"]' : aberto?.acao === 'reagir' ? '.qi-emojis button' : '');
  function clique(id, b) {
    const nota = b.dataset.nota, m = notas(id).find((x) => chave(x) === nota);
    switch (b.dataset.conversa) {
      case 'cancelar': aberto = null; return redesenhar();
      case 'confirmar': return void executar(id, { acao: 'excluir', nota: aberto.nota }, 'Atualização excluída.');
      case 'escolher': return aberto?.acao === 'reagir' && aberto.nota === nota ? (aberto = null, redesenhar()) : abrir('reagir', nota);
      case 'reagir': return m && void executar(id, { acao: 'reagir', nota, emoji: b.dataset.emoji, ligar: !m.reacoes?.[b.dataset.emoji]?.includes(EU) });
      case 'fixar': return m && void executar(id, { acao: 'fixar', nota, ligar: !m.fixada });
      case 'editar': return m && abrir('editar', nota, m.texto);
      default: return m && abrir(b.dataset.conversa, nota);
    }
  }
  function submeter(id, form) {
    const texto = form.querySelector('textarea').value.trim();
    if (!texto || !aberto) return;
    aberto.texto = texto;
    const editar = aberto.acao === 'editar';
    void executar(id, { acao: aberto.acao, nota: aberto.nota, texto }, editar ? 'Atualização editada.' : 'Resposta publicada.');
  }
  return { html, clique, submeter, guardarTexto, foco, contar, fechar: () => { aberto = null; } };
};
