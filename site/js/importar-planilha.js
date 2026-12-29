/* Importar um arquivo em três passos: enviar, mapear as colunas e tratar as tarefas que já existem.
   O servidor lê, reconhece e valida tudo (orbita/importacao.py); aqui ficam as escolhas. Nada é gravado antes de Importar. */
window.criarImportador = function (ctx) {
  'use strict';
  const { raiz, esc, ico, dados, modulos, anunciar, normalizar, plural } = ctx;
  const painel = document.getElementById('qd-compartilhado');
  const url = painel?.dataset.planilha;
  if (!url) return null;
  const PASSOS = ['Enviar', 'Mapear colunas', 'Tratar correspondências'];
  const ACOES = { nova: 'Nova', atualizar: 'Atualizar', igual: 'Sem mudança', pular: 'Já existe', erro: 'Fora da importação' };
  const ICONE = { tarefa: 'identificador', id: 'identificador', eap: 'eap', grupo: 'lista', responsaveis: 'pessoa', status: 'status', inicio: 'crono', fim: 'crono', conclusao: 'conclusao', prazo: 'prazo', dias: 'numero', avanco: 'avanco', hh: 'hh', peso: 'peso', predecessoras: 'depende', base_inicio: 'crono', base_fim: 'crono' };
  const NOVAS = { texto: 'Texto', longo: 'Texto longo', numero: 'Números', prazo: 'Data', lista: 'Lista suspensa', check: 'Confirmação (Sim ou Não)' };
  const MODOS = [
    ['novas', 'mais', 'Adicionar como novas', 'Importa todas as linhas, mesmo as que já existem no quadro.'],
    ['pular', 'fechar', 'Pular', 'Não importa as linhas que já existem no quadro. Elas são reconhecidas por:'],
    ['atualizar', 'trocar', 'Atualizar', 'Troca os dados das tarefas que já existem pelos da planilha. Elas são reconhecidas por:'],
  ];
  const LIMITE = 200, MAX_MB = 5;
  let janela, $, arquivo, p, passo, mapa, novas, destino, chave, modo, criarPessoas, previa, pedido = 0, gravando = false;

  const rotuloDe = (campo) => p.campos.find(([id]) => id === campo)?.[1] || '';
  const tipoDe = (campo) => ICONE[campo] || modulos.coluna(campo.replace(/^col:/, ''))?.tipo || 'texto';
  const icone = (tipo) => { const [, letra, cor] = modulos.tipos[tipo] || modulos.tipos.texto; return `<i class="imp-tipo" style="background:${cor}" aria-hidden="true">${letra}</i>`; };
  const campoDaColuna = (i) => Object.keys(mapa).find((k) => mapa[k] === i);
  const erro = (texto) => { $('[data-erro]').textContent = texto || ''; };

  async function enviar(extras = {}) {
    const corpo = new FormData();
    corpo.set('arquivo', arquivo);
    for (const [k, v] of Object.entries(extras)) if (v !== undefined && v !== '') corpo.set(k, typeof v === 'object' ? JSON.stringify(v) : v);
    try {
      const r = await fetch(url, {
        method: 'POST', credentials: 'same-origin', body: corpo,
        headers: { 'X-CSRFToken': painel.querySelector('[name=csrfmiddlewaretoken]').value, Accept: 'application/json' },
      });
      const resposta = await r.json().catch(() => ({}));
      return { ok: r.ok, corpo: resposta, erro: resposta.erro || (r.ok ? '' : 'Não foi possível ler a planilha.') };
    } catch {
      return { ok: false, corpo: {}, erro: 'Sem conexão, ou o arquivo mudou no disco. Escolha a planilha de novo.' };
    }
  }

  // ---------------------------------------------------------------- 1. enviar
  async function receber(escolhido, aba) {
    if (!escolhido) return;
    if (!/\.(csv|xlsx)$/i.test(escolhido.name)) {
      erro(/\.xls$/i.test(escolhido.name) ? 'Este é o formato antigo do Excel (.xls). No Excel, use Salvar como e escolha .xlsx.' : 'Escolha um arquivo .xlsx ou .csv.');
      return;
    }
    if (escolhido.size > MAX_MB * 1024 * 1024) { erro(`A planilha passa do limite de ${MAX_MB} MB.`); return; }
    const meu = ++pedido;
    arquivo = escolhido;
    erro('');
    janela.classList.add('is-lendo');
    const r = await enviar({ analisar: '1', aba });
    if (meu !== pedido) return;
    janela.classList.remove('is-lendo');
    if (!r.ok) { if (passo === 0) arquivo = null; erro(r.erro); return; }
    p = r.corpo;
    mapa = { ...p.mapa };
    novas = {};
    destino = 'grupo' in mapa ? '' : 'novo';
    chave = 'auto';
    modo = 'atualizar';
    criarPessoas = false;
    irPara(1);
  }
  const htmlEnviar = () => `<div class="imp-soltar"><button type="button" class="qd-btn qd-btn--primario" data-explorar>Explorar</button>
      <strong>ou arraste e solte seu arquivo aqui</strong><span>Formatos .xlsx e .csv, de até ${MAX_MB} MB</span>
      <input type="file" accept=".csv,.xlsx,text/csv" data-arquivo tabindex="-1" aria-label="Arquivo para importar"></div>
    <p class="imp-dica">Os títulos das colunas devem estar em uma das primeiras linhas. Uma planilha exportada pelo Órbita pode ser editada e importada de volta: as mesmas tarefas são atualizadas.</p>`;

  // ---------------------------------------------------------------- 2. mapear
  const importavel = (i) => !p.calculadas.includes(i) && p.amostras[i].length > 0;
  const semDestino = () => p.colunas.map((_, i) => i).filter((i) => campoDaColuna(i) === undefined && !(i in novas));
  function htmlEscolha(i) {
    const campo = campoDaColuna(i), nova = novas[i], cheio = campo !== undefined || nova;
    const texto = campo !== undefined ? `${icone(tipoDe(campo))}<span>${esc(rotuloDe(campo))}</span>` : nova ? `<b class="imp-mais" aria-hidden="true">+</b><span>Criar coluna · ${NOVAS[nova]}</span>` : `<span class="is-vazio">${p.calculadas.includes(i) ? 'Calculada pelo Órbita' : 'Selecionar coluna'}</span>`;
    return `<div class="imp-escolha${cheio ? ' is-cheia' : ''}"><button type="button" data-escolher="${i}" aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(p.colunas[i])}: ${campo !== undefined ? esc(rotuloDe(campo)) : nova ? `criar coluna ${NOVAS[nova]}` : 'não importar'}">${texto}${ico('seta')}</button>${cheio ? `<button type="button" class="imp-tirar" data-tirar="${i}" aria-label="Não importar ${esc(p.colunas[i])}">${ico('fechar')}</button>` : ''}</div>`;
  }
  function htmlMapear() {
    const grupos = dados().grupos, seta = `<span class="imp-seta" aria-hidden="true">${ico('seta')}</span>`;
    const criando = Object.keys(novas).length > 0;
    return `<h3 tabindex="-1">Mapeie as colunas do seu arquivo para o quadro</h3>
      <div class="imp-ajustes">
        ${p.abas.length > 1 ? `<label>Aba da planilha<select data-aba>${p.abas.map((a) => `<option${a === p.aba ? ' selected' : ''}>${esc(a)}</option>`).join('')}</select></label>` : ''}
        <label>Adicionar tarefas a<select data-destino>${'grupo' in mapa ? `<option value="">Grupos da coluna “${esc(p.colunas[mapa.grupo])}”</option>` : ''}<option value="novo">Novo grupo: ${esc(p.novo_grupo)}</option>${grupos.map((g) => `<option value="grupo:${esc(g.id)}">${esc(g.nome)}</option>`).join('')}</select></label>
        <label>Colunas não mapeadas<select data-restantes><option value="">Não importar</option><option value="criar"${criando ? ' selected' : ''}>Criar colunas novas</option></select></label></div>
      <div class="imp-mapa" role="table" aria-label="Colunas do arquivo e do quadro">
        <div class="imp-mapa__cab" role="row"><span role="columnheader">${esc(arquivo.name)}</span><span role="columnheader">Colunas do quadro</span></div>
        <div class="imp-mapa__nome" role="row"><span role="cell"><select data-nome aria-label="Coluna com o nome da tarefa"><option value="">Escolha a coluna com o nome…</option>${p.colunas.map((c, i) => `<option value="${i}"${mapa.nome === i ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></span>${seta}<span role="cell" class="imp-fixo">${icone('texto')}<strong>${esc(tituloDaTarefa())}</strong></span></div>
        ${p.colunas.map((c, i) => (mapa.nome === i ? '' : `<div role="row"><span role="cell"><strong>${esc(c)}</strong><small>${esc(p.amostras[i].join(' · ')) || 'Coluna vazia'}</small></span>${seta}<span role="cell">${htmlEscolha(i)}</span></div>`)).join('')}
      </div>`;
  }
  const tituloDaTarefa = () => modulos.aba().nome_tarefa || 'Tarefa';
  /** `campo`: um campo do quadro; `tipo`: uma coluna nova; nada: não importar. */
  function mapear(i, { campo, tipo } = {}) {
    const antes = campoDaColuna(i);
    if (antes !== undefined) delete mapa[antes];
    delete novas[i];
    if (campo) mapa[campo] = i;
    if (tipo) novas[i] = tipo;
    if ('grupo' in mapa && (campo === 'grupo' || antes === 'grupo')) destino = '';
    if (!('grupo' in mapa) && !destino) destino = 'novo';
    chave = 'auto';
  }
  let fecharLista = null;
  function abrirLista(botao) {
    if (fecharLista) { const mesma = fecharLista.botao === botao; fecharLista(); if (mesma) return; }
    const i = Number(botao.dataset.escolher), atual = campoDaColuna(i), caixa = document.createElement('div');
    const usado = (campo) => campo in mapa && mapa[campo] !== i;
    const opcao = (valor, conteudo, busca, marcada, nota = '') => `<button type="button" role="option" tabindex="-1" aria-selected="${marcada}" data-valor="${esc(valor)}" data-busca="${esc(normalizar(busca))}">${conteudo}${nota ? `<small>${nota}</small>` : ''}</button>`;
    const tipos = [p.tipos[i], ...Object.keys(NOVAS).filter((t) => t !== p.tipos[i])];
    caixa.className = 'imp-lista';
    caixa.innerHTML = `<input type="search" placeholder="Pesquisar" aria-label="Pesquisar coluna" autocomplete="off"><div role="listbox" aria-label="Coluna do quadro para ${esc(p.colunas[i])}">
      <p>Colunas do quadro</p>${p.campos.filter(([campo]) => campo !== 'nome').map(([campo, nome]) => opcao(`campo:${campo}`, `${icone(tipoDe(campo))}<span>${esc(nome)}</span>`, nome, campo === atual, usado(campo) ? `em uso: ${esc(p.colunas[mapa[campo]])}` : '')).join('')}
      <p>Criar nova coluna</p>${tipos.map((t, n) => opcao(`tipo:${t}`, `${icone(t)}<span>${NOVAS[t]}</span>`, `criar nova coluna ${NOVAS[t]}`, novas[i] === t, n ? '' : 'sugerido')).join('')}
      <p class="imp-nada" hidden>Nada encontrado.</p></div>`;
    janela.append(caixa);
    botao.setAttribute('aria-expanded', 'true');
    const r = botao.parentElement.getBoundingClientRect(), base = janela.getBoundingClientRect(), altura = Math.min(340, base.height - 24);
    const abaixo = base.bottom - r.bottom > 250 || r.top - base.top < altura;
    Object.assign(caixa.style, { left: `${Math.max(8, Math.min(r.left - base.left, base.width - 288))}px`, maxHeight: `${Math.min(altura, abaixo ? base.bottom - r.bottom - 12 : r.top - base.top - 12)}px`, [abaixo ? 'top' : 'bottom']: `${abaixo ? r.bottom - base.top + 4 : base.bottom - r.top + 4}px` });
    const campo = caixa.querySelector('input'), itens = () => [...caixa.querySelectorAll('[role=option]:not([hidden])')];
    const fora = (e) => { if (!caixa.contains(e.target) && !botao.contains(e.target)) fechar(); };
    function fechar(foco) {
      caixa.remove();
      botao.setAttribute('aria-expanded', 'false');
      janela.removeEventListener('pointerdown', fora);
      fecharLista = null;
      if (foco) botao.focus();
    }
    fecharLista = fechar;
    fechar.botao = botao;
    janela.addEventListener('pointerdown', fora);
    campo.oninput = () => {
      const q = normalizar(campo.value);
      for (const o of caixa.querySelectorAll('[role=option]')) o.hidden = !o.dataset.busca.includes(q);
      caixa.querySelector('.imp-nada').hidden = itens().length > 0;
    };
    caixa.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fechar(true); return; }
      if (e.key === 'Tab') { fechar(true); return; }
      if (e.key === 'Enter' && e.target === campo) { e.preventDefault(); itens()[0]?.click(); return; }
      const passoDaSeta = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (!passoDaSeta) return;
      e.preventDefault();
      const lista = itens(), n = lista.indexOf(document.activeElement) + passoDaSeta;
      (n < 0 ? campo : lista[Math.min(n, lista.length - 1)])?.focus();
    });
    caixa.addEventListener('click', (e) => {
      const valor = e.target.closest('[data-valor]')?.dataset.valor;
      if (!valor) return;
      fechar();
      mapear(i, valor.startsWith('campo:') ? { campo: valor.slice(6) } : { tipo: valor.slice(5) });
      desenhar(`[data-escolher="${i}"]`);
    });
    (caixa.querySelector('[aria-selected=true]') || caixa).scrollIntoView?.({ block: 'nearest' });
    campo.focus();
  }

  // ---------------------------------------------------------------- 3. correspondências
  const escolhas = () => ({ aba: p.aba, mapa, novas, destino, chave: modo === 'novas' ? undefined : chave, modo, criar_pessoas: criarPessoas ? '1' : '' });
  async function conferir(foco) {
    const meu = ++pedido;
    erro('');
    janela.classList.add('is-lendo');
    const r = await enviar(escolhas());
    if (meu !== pedido) return;
    janela.classList.remove('is-lendo');
    previa = r.ok ? r.corpo : null;
    if (r.ok && modo !== 'novas') chave = previa.chave;
    if (passo === 2) desenhar(foco);
    erro(r.erro);
  }
  function htmlTratar() {
    const semNome = !('nome' in mapa), chaves = previa?.chaves || [];
    const cartoes = MODOS.map(([id, icon, titulo, texto]) => {
      const preso = semNome && id !== 'atualizar';
      return `<label class="imp-modo is-${id}${modo === id ? ' is-marcado' : ''}${preso ? ' is-preso' : ''}"><input type="radio" name="imp-modo" value="${id}"${modo === id ? ' checked' : ''}${preso ? ' disabled' : ''}>
        <strong>${ico(icon)}${titulo}</strong><span>${texto}</span>${id === 'novas' ? '' : `<select data-chave="${id}" aria-label="${titulo}: coluna que reconhece as tarefas"${modo === id ? '' : ' disabled'}>${chaves.map((k) => `<option value="${esc(k)}"${k === chave ? ' selected' : ''}>${esc(k === 'nome' ? `Nome (${tituloDaTarefa()})` : rotuloDe(k))}</option>`).join('')}</select>`}</label>`;
    }).join('');
    return `<h3 tabindex="-1">O que fazer com as tarefas que já existem?</h3>
      <p class="imp-sub">Escolha o que acontece quando uma linha da planilha corresponde a uma tarefa do quadro.</p>
      ${semNome ? `<p class="imp-aviso">${ico('alerta')}Para liberar todas as opções, volte e escolha a coluna com o nome da tarefa.</p>` : ''}
      <div class="imp-tratar"><div class="imp-modos" role="radiogroup" aria-label="Tarefas que já existem">${cartoes}</div><div class="imp-previa">${htmlPrevia()}</div></div>`;
  }
  function htmlPrevia() {
    if (!previa) return '';
    const t = previa.totais, comAviso = previa.linhas.filter((l) => l.acao !== 'erro' && l.avisos.length).length;
    const ordem = (l) => (l.acao === 'erro' ? 0 : l.avisos.length ? 1 : 2);
    const linhas = [...previa.linhas].sort((a, b) => ordem(a) - ordem(b) || a.linha - b.linha);
    const total = (n, texto, classe = '') => `<span class="${classe}"><b>${n}</b> ${texto}</span>`;
    return `<h4>Como vai ficar</h4>
      ${previa.erro_geral ? `<p class="qm-feriados__erro">${esc(previa.erro_geral)}</p>` : ''}
      ${linhas.length ? `<p class="imp-totais">${total(t.nova, t.nova === 1 ? 'nova' : 'novas', 'is-nova')}${total(t.atualizar, 'para atualizar', 'is-atualizar')}${modo === 'pular' ? total(t.pular, t.pular === 1 ? 'pulada' : 'puladas') : ''}${t.igual ? total(t.igual, 'sem mudança') : ''}${t.erro ? total(t.erro, 'com erro', 'is-erro') : ''}${comAviso ? total(comAviso, 'com aviso', 'is-aviso') : ''}</p>
        ${previa.linha_base ? `<p class="qm-nota">Também cria uma nova versão da linha de base, com ${plural(previa.linha_base, 'tarefa', 'tarefas')}.</p>` : ''}
        ${previa.pessoas_fora.length ? `<label class="imp-pessoas"><input type="checkbox" data-pessoas${previa.criar_pessoas ? ' checked' : ''}><span>Cadastrar ${previa.pessoas_fora.length === 1 ? 'a pessoa que falta como responsável' : `as ${previa.pessoas_fora.length} pessoas que faltam como responsáveis`}, sem acesso ao sistema<small>${esc(previa.pessoas_fora.join(', '))}</small></span></label>` : ''}
        <div class="qi-tabela"><table><thead><tr><th scope="col">Linha</th><th scope="col">Tarefa</th><th scope="col">Resultado</th></tr></thead><tbody>${linhas.slice(0, LIMITE).map((l) => `<tr class="is-${l.acao}"><td>${l.linha}</td><td>${esc(l.nome) || '—'}${l.grupo ? `<small>${esc(l.grupo)}</small>` : ''}</td><td><b>${ACOES[l.acao]}</b>${[...l.erros, ...l.avisos].map((x) => `<small>${esc(x)}</small>`).join('')}</td></tr>`).join('')}</tbody></table></div>
        ${linhas.length > LIMITE ? `<p class="qm-nota">Mostrando ${LIMITE} de ${linhas.length} linhas; erros e avisos vêm primeiro.</p>` : ''}` : '<p class="qm-nota">Nenhuma tarefa abaixo dos títulos.</p>'}`;
  }
  async function importar() {
    if (gravando || !previa) return;
    gravando = true;
    desenharRodape();
    const r = await enviar({ ...escolhas(), confirmar: '1', revisao: previa.revisao });
    gravando = false;
    if (r.corpo.linhas) previa = r.corpo;
    if (!r.ok) { desenhar(); erro(r.erro); return; }
    const { nova, atualizar, erro: fora } = previa.totais;
    arquivo = null;
    raiz.dispatchEvent(new CustomEvent('qd-recarregar'));
    raiz.dispatchEvent(new CustomEvent('qd-salvo'));
    janela.close();
    anunciar(`Planilha importada: ${plural(nova, 'tarefa nova', 'tarefas novas')} e ${plural(atualizar, 'atualizada', 'atualizadas')}${fora ? `; ${plural(fora, 'linha ficou', 'linhas ficaram')} de fora` : ''}.`);
  }

  // ---------------------------------------------------------------- a janela
  function irPara(novo) {
    passo = novo;
    previa = null;
    desenhar('h3');
    $('.imp-corpo').scrollTop = 0;
    if (passo === 2) void conferir('h3');
  }
  function desenharRodape() {
    const t = previa?.totais, mudam = t ? t.nova + t.atualizar : 0, avancar = $('[data-avancar]'), pode = 'nome' in (mapa || {}) || (p && Object.keys(mapa).some((k) => ['tarefa', 'id', 'eap'].includes(k) || k.startsWith('col:')));
    $('footer').hidden = passo === 0;
    $('[data-voltar]').disabled = gravando;
    $('[data-nota]').textContent = passo !== 1 ? '' : !pode ? 'Escolha a coluna com o nome da tarefa.' : ((n) => (n ? `${plural(n, 'coluna não será importada', 'colunas não serão importadas')}.` : ''))(semDestino().length);
    avancar.disabled = passo === 1 ? !pode : gravando || !previa || Boolean(previa.erro_geral) || !(mudam || previa.linha_base);
    avancar.textContent = passo === 1 ? 'Avançar' : gravando ? 'Importando…' : mudam ? `Importar ${plural(mudam, 'tarefa', 'tarefas')}` : 'Importar';
  }
  function desenhar(foco) {
    fecharLista?.();
    $('.imp-passos').innerHTML = PASSOS.map((nome, i) => `<li class="${i < passo ? 'is-feito' : i === passo ? 'is-atual' : ''}"${i === passo ? ' aria-current="step"' : ''}><i>${i < passo ? ico('check') : i + 1}</i><span>${nome}</span></li>`).join('');
    const corpo = $('.imp-corpo'), rolagem = corpo.scrollTop;
    corpo.innerHTML = [htmlEnviar, htmlMapear, htmlTratar][passo]();
    corpo.scrollTop = rolagem;
    corpo.dataset.passo = passo;
    if (passo === 1) corpo.querySelector('[data-destino]').value = destino;
    desenharRodape();
    if (foco) corpo.querySelector(foco)?.focus({ preventScroll: foco === 'h3' });
  }
  function criar() {
    janela = document.createElement('dialog');
    $ = (s) => janela.querySelector(s);
    janela.className = 'qm-registro imp-importar';
    janela.setAttribute('aria-labelledby', 'imp-titulo');
    janela.innerHTML = `<header><h2 id="imp-titulo">Importar arquivo</h2><ol class="imp-passos" aria-label="Passos da importação"></ol><button type="button" data-fechar aria-label="Fechar">×</button></header>
      <div class="imp-corpo"></div>
      <p class="qm-feriados__erro" role="alert" data-erro></p><p class="imp-lendo" role="status">Lendo a planilha…</p>
      <footer hidden><button type="button" class="qd-btn qd-btn--sutil" data-voltar>Voltar</button><span data-nota></span><button type="button" class="qd-btn qd-btn--primario" data-avancar>Avançar</button></footer>`;
    raiz.append(janela);
    janela.temRascunho = () => !!arquivo && !gravando;
    // gravando, a janela espera a resposta: fechar no meio esconderia o resultado
    janela.addEventListener('cancel', (e) => { if (gravando) e.preventDefault(); });
    janela.addEventListener('close', () => { arquivo = null; pedido++; janela.classList.remove('is-lendo'); });
    // o quadro usa setas e atalhos: nada digitado aqui deve chegar nele
    janela.addEventListener('keydown', (e) => e.stopPropagation());
    janela.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || gravando) return;
      if ('fechar' in b.dataset) { if (janela.dispatchEvent(new CustomEvent('cancel', { cancelable: true }))) void sair(); }
      else if ('explorar' in b.dataset) $('[data-arquivo]').click();
      else if ('escolher' in b.dataset) abrirLista(b);
      else if ('tirar' in b.dataset) { mapear(Number(b.dataset.tirar)); desenhar(`[data-escolher="${b.dataset.tirar}"]`); }
      else if ('voltar' in b.dataset) { erro(''); pedido++; janela.classList.remove('is-lendo'); if (passo === 1) arquivo = null; irPara(passo - 1); }
      else if ('avancar' in b.dataset) { if (passo === 1) { chave = 'auto'; if (!('nome' in mapa)) modo = 'atualizar'; irPara(2); } else void importar(); }
    });
    janela.addEventListener('change', (e) => {
      const el = e.target;
      if (el.matches('[data-arquivo]')) { const [f] = el.files; el.value = ''; void receber(f); }
      else if (el.matches('[data-aba]')) void receber(arquivo, el.value);
      else if (el.matches('[data-destino]')) { destino = el.value; if (destino && 'grupo' in mapa) { delete mapa.grupo; desenhar('[data-destino]'); } }
      else if (el.matches('[data-restantes]')) {
        if (el.value) { for (const i of semDestino()) if (importavel(i)) novas[i] = p.tipos[i]; } else novas = {};
        desenhar('[data-restantes]');
      } else if (el.matches('[data-nome]')) {
        if (el.value === '') delete mapa.nome; else mapear(Number(el.value), { campo: 'nome' });
        desenhar('[data-nome]');
      } else if (el.matches('[name="imp-modo"]')) { modo = el.value; void conferir(`[name="imp-modo"][value="${modo}"]`); }
      else if (el.matches('[data-chave]')) { chave = el.value; void conferir(`[data-chave="${el.dataset.chave}"]`); }
      else if (el.matches('[data-pessoas]')) { criarPessoas = el.checked; void conferir('[data-pessoas]'); }
    });
    for (const tipo of ['dragenter', 'dragover', 'dragleave', 'drop']) janela.addEventListener(tipo, (e) => {
      e.preventDefault();
      e.stopPropagation();
      const area = $('.imp-soltar');
      area?.classList.toggle('is-sobre', tipo === 'dragenter' || tipo === 'dragover');
      if (tipo === 'drop' && area) void receber(e.dataTransfer.files[0]);
    });
  }
  async function sair() {
    if (janela.temRascunho() && !(await window.orbita.confirmar({ titulo: 'Sair da importação?', texto: 'Nada foi gravado no quadro ainda.', acao: 'Sair', cancelar: 'Continuar importando', perigo: true }))) return;
    janela.close();
  }

  return {
    abrir() {
      if (!janela) criar();
      arquivo = p = null;
      mapa = {};
      novas = {};
      erro('');
      irPara(0);
      janela.showModal();
      $('[data-explorar]').focus();
    },
  };
};
