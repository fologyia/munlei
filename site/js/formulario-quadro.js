/* A aba "Formulário" de um quadro da equipe: o link, a situação e a janela que monta as perguntas.
   Cada pergunta grava numa coluna; quem confere e cria as colunas novas é o servidor (orbita/formularios.py). */
window.criarFormularioQuadro = function (ctx) {
  'use strict';
  const { raiz, desenhar, grupoNome } = ctx;
  const base = document.getElementById('qd-compartilhado')?.dataset.formularios;
  if (!base) return null;
  const { esc, pedir, avisar, confirmar, plural, tempo } = window.orbita;
  const TIPOS = { nome: 'Dá nome à tarefa', texto: 'Texto curto', longo: 'Texto longo', numero: 'Número', data: 'Data', opcao: 'Uma opção', opcoes: 'Várias opções', check: 'Caixa de confirmação',
    nota: 'Nota de 1 a 5', telefone: 'Telefone', email: 'E-mail', hora: 'Hora', local: 'Endereço', link: 'Link', arquivos: 'Arquivos' };
  const COM_OPCOES = ['lista', 'tags'];
  const VALE = 15000; // depois disto, mostra o que tem e busca de novo
  const abas = new Map(); // id da aba → { dados, em, buscando, erro }
  const url = (id) => base.replace('/_/', `/${encodeURIComponent(id)}/`);
  const endereco = (link) => location.origin + link;
  let atual = '';

  async function buscar(id) {
    const e = abas.get(id);
    if (e.buscando) return;
    e.buscando = true;
    try { Object.assign(e, { dados: await pedir(url(id)), erro: '' }); } catch (falha) { e.erro = falha.message; }
    Object.assign(e, { em: Date.now(), buscando: false });
    if (atual === id) desenhar();
  }
  /** O que a aba mostra agora. A primeira vez só avisa que está carregando. */
  function html(a) {
    atual = a.id;
    if (!abas.has(a.id)) abas.set(a.id, { dados: null, em: 0 });
    const e = abas.get(a.id);
    if (Date.now() - e.em > VALE) void buscar(a.id);
    if (!e.dados) return `<div class="fq-aba"><p class="qm-vazio" role="status">${e.erro ? `${esc(e.erro)} <button type="button" class="orb-link" data-form-op="de-novo" data-k="form-de-novo">Tentar de novo</button>` : 'Carregando…'}</p></div>`;
    return `<div class="fq-aba">${e.dados.planeja ? resumo(e.dados) : paraResponder(e.dados)}</div>`;
  }
  const paraResponder = (d) => (d.aberto
    ? `<section class="fq-cartao"><h3>${esc(d.titulo)}</h3><p>Responda pelo formulário: cada resposta vira uma tarefa deste quadro.</p><a class="qd-btn qd-btn--primario" href="${esc(d.link)}" target="_blank" rel="noopener">Abrir o formulário</a></section>`
    : '<p class="qm-vazio">Este formulário não está recebendo respostas.</p>');
  function resumo(d) {
    const c = d.config, tipo = (p) => TIPOS[d.campos.find((x) => x.id === p.campo).resposta];
    const estado = !d.existe ? ['novo', 'Ainda não publicado'] : d.aberto ? ['aberto', 'Recebendo respostas'] : ['fechado', 'Fechado'];
    return `<section class="fq-cartao">
        <header><h3>${esc(c.titulo)}</h3><span class="fq-estado" data-estado="${estado[0]}">${estado[1]}</span></header>
        ${d.existe ? `<div class="fq-link"><input type="url" readonly value="${esc(endereco(d.link))}" aria-label="Link do formulário" data-k="form-link">
            <button type="button" class="qd-btn qd-btn--contorno" data-form-op="copiar" data-k="form-copiar">Copiar</button>
            ${d.aberto ? `<a class="qd-btn qd-btn--contorno" href="${esc(d.link)}" target="_blank" rel="noopener">Abrir</a>` : ''}</div>
          <p>${d.publico ? 'Qualquer pessoa com o link pode responder, sem entrar no Órbita.' : 'Só quem vê este quadro pode responder.'} ${d.respostas ? `${plural(d.respostas, 'resposta', 'respostas')}, a última ${esc(tempo(d.ultima))}.` : 'Nenhuma resposta ainda.'}</p>`
    : '<p>Monte as perguntas, publique e mande o link. Cada resposta vira uma tarefa deste quadro.</p>'}
        <div class="fq-acoes"><button type="button" class="qd-btn qd-btn--primario" data-form-op="editar" data-k="form-editar">${d.existe ? 'Editar perguntas' : 'Montar formulário'}</button>
          ${d.existe ? `<button type="button" class="qd-btn qd-btn--contorno" data-form-op="abrir" data-k="form-abrir">${d.aberto ? 'Parar de receber' : 'Voltar a receber'}</button>
          <button type="button" class="qd-btn qd-btn--contorno" data-form-op="trocar" data-k="form-trocar">Trocar o link</button>` : ''}</div></section>
      <section class="fq-cartao"><h3>Perguntas</h3><ol class="fq-previa">${c.perguntas.map((p) => `<li><b>${esc(p.rotulo)}</b><small>${tipo(p)}${p.obrigatoria ? ' · obrigatória' : ''}</small></li>`).join('')}</ol>
        <p class="fq-nota">As respostas entram no grupo ${esc(grupoNome(c.grupo) || 'inicial')}.</p></section>`;
  }

  // ------------------------------------------------------------ ações da aba
  async function mudar(id, corpo, texto) {
    try {
      Object.assign(abas.get(id), { dados: await pedir(url(id), corpo), em: Date.now() });
      if (texto) avisar(texto);
      desenhar();
      return '';
    } catch (falha) { return falha.message; }
  }
  const OPS = {
    'de-novo': (id) => void buscar(id),
    async copiar(id) {
      const campo = raiz.querySelector('.fq-link input');
      try { await navigator.clipboard.writeText(endereco(abas.get(id).dados.link)); avisar('Link copiado.'); } catch { campo.select(); avisar('Link selecionado: copie com Ctrl C.'); }
    },
    editar: (id, b) => editar(id, b),
    async abrir(id) {
      const { aberto } = abas.get(id).dados, erro = await mudar(id, { acao: 'abrir', aberto: !aberto }, aberto ? 'O formulário parou de receber respostas.' : 'O formulário voltou a receber respostas.');
      if (erro) avisar(erro, { erro: true });
    },
    async trocar(id) {
      if (!await confirmar({ titulo: 'Trocar o link do formulário?', texto: 'O endereço atual para de funcionar na hora. Quem já tem o link vai precisar do novo.', acao: 'Trocar o link', perigo: true })) return;
      const erro = await mudar(id, { acao: 'trocar_link' }, 'Link trocado.');
      if (erro) avisar(erro, { erro: true });
    },
  };
  raiz.addEventListener('click', (e) => {
    const b = e.target.closest('[data-form-op]');
    if (b) void OPS[b.dataset.formOp](atual, b);
  });

  // ------------------------------------------------------------ montar as perguntas
  function editar(id, botao) {
    const D = abas.get(id).dados, F = structuredClone(D.config);
    Object.assign(F, { publico: D.publico, aberto: D.existe ? D.aberto : true });
    let ocupado = false;
    const dlg = document.createElement('dialog');
    dlg.className = 'gq-dialogo ar-janela fq-janela';
    dlg.setAttribute('aria-labelledby', 'fq-titulo');
    dlg.innerHTML = '<div class="ar-palco"></div>';
    document.body.append(dlg);
    const tela = window.orbitaTela.criarTela(dlg.firstElementChild);
    const chave = (c) => `data-c="${c}" data-k="${c}"`, marcado = (v) => (v ? ' checked' : '');
    const coluna = (p) => D.campos.find((c) => c.id === p.campo);

    function pergunta(p, i) {
      const c = coluna(p), k = `perguntas.${i}`, tipo = p.nova ? D.novas.find(([t]) => t === p.nova.tipo)[1] : TIPOS[c.resposta];
      const opcoes = p.nova && COM_OPCOES.includes(p.nova.tipo)
        ? `<label>Opções, uma por linha<textarea ${chave(`${k}.opcoes`)} rows="4">${esc(p.nova.opcoes)}</textarea></label>`
        : c?.opcoes?.length ? `<small>Opções da coluna: ${esc(c.opcoes.filter(([v]) => v).slice(0, 8).map(([, n]) => n).join(', '))}${c.opcoes.length > 8 ? '…' : ''}</small>` : '';
      return `<li class="fq-pergunta"><header><span><b>${tipo}</b>${p.nova ? 'cria uma coluna no quadro' : p.campo === 'nome' ? '' : `coluna ${esc(c.nome)}`}</span>
          <button type="button" data-op="subir" data-valor="${i}" data-k="subir:${i}" aria-label="Subir a pergunta ${i + 1}"${i ? '' : ' disabled'}>↑</button>
          <button type="button" data-op="descer" data-valor="${i}" data-k="descer:${i}" aria-label="Descer a pergunta ${i + 1}"${i < F.perguntas.length - 1 ? '' : ' disabled'}>↓</button>
          <button type="button" data-op="tirar" data-valor="${i}" data-k="tirar:${i}" aria-label="Remover a pergunta ${i + 1}"${p.campo === 'nome' ? ' hidden' : ''}>×</button></header>
        <input type="text" ${chave(`${k}.rotulo`)} value="${esc(p.rotulo)}" maxlength="200" required placeholder="Escreva a pergunta" aria-label="Pergunta ${i + 1}">
        <input type="text" ${chave(`${k}.ajuda`)} value="${esc(p.ajuda)}" maxlength="300" placeholder="Explicação (opcional)" aria-label="Explicação da pergunta ${i + 1}">
        ${opcoes}
        ${p.campo === 'nome' ? '' : `<label class="fq-marca"><input type="checkbox" ${chave(`${k}.obrigatoria`)}${marcado(p.obrigatoria)}>Obrigatória</label>`}</li>`;
    }
    function pintar(foco) {
      const usadas = new Set(F.perguntas.map((p) => p.campo)), livres = D.campos.filter((c) => !usadas.has(c.id));
      tela.pintar(`<header><h2 id="fq-titulo">${D.existe ? 'Editar formulário' : 'Montar formulário'}</h2><button type="button" aria-label="Fechar" data-op="fechar" data-k="fechar">×</button></header>
        <div class="ar-corpo"><form id="fq-form" class="ar-editor fq-form">
          <section><label>Título<input type="text" ${chave('titulo')} value="${esc(F.titulo)}" maxlength="120" required></label>
            <label>Apresentação<textarea ${chave('descricao')} rows="3" maxlength="1000" placeholder="Opcional: explique para que serve o formulário">${esc(F.descricao)}</textarea></label></section>
          <section><h3>Perguntas</h3><ol class="fq-lista">${F.perguntas.map(pergunta).join('')}</ol>
            <select ${chave('nova')} aria-label="Adicionar pergunta"><option value="">+ Pergunta…</option>
              <optgroup label="Pergunta nova (cria a coluna)">${D.novas.map(([t, n]) => `<option value="nova:${t}">${n}</option>`).join('')}</optgroup>
              ${livres.length ? `<optgroup label="Colunas deste quadro">${livres.map((c) => `<option value="coluna:${esc(c.id)}">${esc(c.nome)}</option>`).join('')}</optgroup>` : ''}</select></section>
          <section><h3>Quem pode responder</h3>
            <label class="fq-marca"><input type="radio" name="publico" value="sim" ${chave('publico.sim')}${marcado(F.publico)}>Qualquer pessoa com o link, sem entrar no Órbita</label>
            <label class="fq-marca"><input type="radio" name="publico" value="nao" ${chave('publico.nao')}${marcado(!F.publico)}>Só quem vê este quadro</label>
            <small>A página mostra só o que está aqui: nem o nome do quadro, nem as tarefas, nem as pessoas.</small></section>
          <section><h3>Depois do envio</h3>
            <label>Colocar as respostas no grupo<select ${chave('grupo')}>${D.grupos.map(([g, n]) => `<option value="${esc(g)}"${g === F.grupo ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
            <label>Mensagem para quem respondeu<textarea ${chave('final')} rows="2" maxlength="500" placeholder="Resposta enviada. Obrigado!">${esc(F.final)}</textarea></label>
            <label class="fq-marca"><input type="checkbox" ${chave('avisar')}${marcado(F.avisar)}>Avisar quem planeja a cada resposta</label></section></form></div>
        <p class="gq-erro" role="alert"></p><footer><button type="button" class="orb-botao orb-botao--secundario" data-op="fechar" data-k="cancelar">Cancelar</button>
          <button type="submit" form="fq-form" class="orb-botao" data-k="salvar">${D.existe ? 'Salvar' : 'Publicar'}</button></footer>`, foco === undefined ? {} : { foco });
    }
    /** Leva o que foi escrito para F. */
    function levar(alvo) {
      const [parte, i, nome] = alvo.dataset.c.split('.'), valor = alvo.type === 'checkbox' ? alvo.checked : alvo.value;
      if (parte === 'publico') F.publico = alvo.value === 'sim';
      else if (parte !== 'perguntas') F[parte] = valor;
      else if (nome === 'opcoes') F.perguntas[i].nova.opcoes = valor;
      else F.perguntas[i][nome] = valor;
    }
    function acrescentar(escolha) {
      const [de, qual] = escolha.split(':');
      const c = D.campos.find((x) => x.id === qual);
      F.perguntas.push(de === 'nova' ? { campo: '', nova: { tipo: qual, opcoes: '' }, rotulo: '', ajuda: '', obrigatoria: false } : { campo: qual, rotulo: c.nome, ajuda: '', obrigatoria: false });
      pintar(`perguntas.${F.perguntas.length - 1}.rotulo`);
    }
    const mover = (i, d) => { const [p] = F.perguntas.splice(i, 1); F.perguntas.splice(i + d, 0, p); pintar(`perguntas.${i + d}.rotulo`); };
    const ACOES = {
      fechar: () => dlg.close(), subir: (i) => mover(i, -1), descer: (i) => mover(i, 1),
      tirar: (i) => { F.perguntas.splice(i, 1); pintar('nova'); },
    };
    dlg.addEventListener('close', () => { dlg.remove(); (raiz.querySelector('[data-form-op=editar]') || botao).focus(); });
    dlg.addEventListener('click', (e) => { const b = e.target.closest('[data-op]'); if (b && !ocupado) ACOES[b.dataset.op](Number(b.dataset.valor)); });
    dlg.addEventListener('input', (e) => { if (e.target.dataset.c && e.target.dataset.c !== 'nova') levar(e.target); });
    dlg.addEventListener('change', (e) => { if (e.target.dataset.c === 'nova' && e.target.value) acrescentar(e.target.value); });
    dlg.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (ocupado) return;
      ocupado = true;
      dlg.setAttribute('aria-busy', 'true');
      const { publico, aberto, ...config } = F;
      config.perguntas = F.perguntas.map((p) => (p.nova ? { ...p, nova: { tipo: p.nova.tipo, opcoes: p.nova.opcoes.split('\n').map((x) => x.trim()).filter(Boolean) } } : p));
      const erro = await mudar(id, { acao: 'salvar', config, publico, aberto }, D.existe ? 'Formulário salvo.' : 'Formulário publicado. Copie o link para mandar.');
      ocupado = false;
      dlg.removeAttribute('aria-busy');
      if (erro) dlg.querySelector('.gq-erro').textContent = erro; else dlg.close();
    });
    pintar();
    dlg.showModal();
    dlg.querySelector('[data-c=titulo]').focus();
  }
  return { html };
};
