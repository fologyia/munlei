/** "1.234,56", "1234.5" e "12 h" viram "1234.56", "1234.5" e "12"; '' continua vazio e o que não é número volta null. */
window.lerNumeroBR = function (texto) {
  let s = String(texto ?? '').trim().replace(/^R\$\s*/i, '').replace(/\s*(h|%)$/i, '').replace(/\s/g, '');
  if (!s) return '';
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replaceAll('.', '').replace(',', '.');
  else if (/^-?\d{1,3}(,\d{3})+\.\d+$/.test(s)) s = s.replaceAll(',', '');
  else s = s.replace(',', '.');
  return /^-?(\d+(\.\d*)?|\.\d+)$/.test(s) ? String(Number(s)) : null;
};
window.editarCelulaItem = function (botao, valor, coluna, salvar) {
  const input = document.createElement('input');
  input.className = 'qd-edit qi-inline';
  input.maxLength = 4000;
  input.value = coluna.tipo === 'numero' ? valor.replace('.', ',') : valor;
  input.setAttribute('aria-label', coluna.nome);
  if (coluna.tipo === 'numero') input.inputMode = 'decimal';
  if (coluna.dica) input.placeholder = coluna.dica;
  botao.replaceWith(input);
  input.focus();
  input.select();
  let terminou = false;
  function terminar(cancelar, foco) {
    if (terminou) return;
    let novo = input.value.trim();
    if (!cancelar && coluna.tipo === 'numero' && novo) {
      novo = window.lerNumeroBR(novo);
      if (novo === null) {
        input.setCustomValidity('Digite um número válido.');
        input.reportValidity();
        input.focus();
        return;
      }
    }
    terminou = true;
    input.replaceWith(botao);
    if (!cancelar && novo !== valor) salvar(novo);
    if (foco) botao.focus();
  }
  input.oninput = () => input.setCustomValidity('');
  input.onblur = () => terminar(false, false);
  input.onkeydown = (e) => {
    if (['Enter', 'Escape'].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      terminar(e.key === 'Escape', true);
    }
  };
};

window.criarPainelItem = function ({ raiz, dados, tarefa, esc, salvar, modulos, arquivos, render, colunas, celula, vazia, caminho, estilo, aoFechar, nomeStatus, conversar, podePlanejar, repeticao, menu, vizinhas, visoes: ctxVisoes }) {
  const dlg = document.createElement('dialog');
  dlg.className = 'qi-drawer';
  dlg.setAttribute('aria-labelledby', 'qi-titulo');
  dlg.innerHTML =
    '<header><div class="qi-vizinhas"><button type="button" data-vizinha="-1" aria-label="Tarefa anterior" title="Tarefa anterior"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 15.5v-11M5.5 9 10 4.5 14.5 9"/></svg></button><button type="button" data-vizinha="1" aria-label="Próxima tarefa" title="Próxima tarefa"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4.5v11M5.5 11l4.5 4.5 4.5-4.5"/></svg></button></div>' +
    '<div class="qi-cab"><h2 id="qi-titulo"></h2><p class="qi-caminho"></p></div><span class="qi-quem" data-lugar-inscritos></span>' +
    '<button type="button" class="qi-notas" data-ir-conversa aria-label="Atualizações" title="Atualizações"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h9A1.5 1.5 0 0 1 16 5.5v6a1.5 1.5 0 0 1-1.5 1.5H9l-3.5 3v-3A1.5 1.5 0 0 1 4 11.5z"/></svg><b hidden></b></button>' +
    (document.querySelector('.ia-barra') ? '<button type="button" class="qi-ia" data-ia-tarefa aria-label="Perguntar à IA sobre esta tarefa" title="Perguntar à IA sobre esta tarefa"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 3.5c.7 4.9 2.6 6.8 7.5 7.5-4.9.7-6.8 2.6-7.5 7.5-.7-4.9-2.6-6.8-7.5-7.5 4.9-.7 6.8-2.6 7.5-7.5Z"/><path d="M18.5 15c.3 2.1 1.1 2.9 3 3.2-1.9.3-2.7 1.1-3 3.2-.3-2.1-1.1-2.9-3-3.2 1.9-.3 2.7-1.1 3-3.2Z"/></svg></button>' : '') +
    '<button type="button" data-menu-tarefa data-k="menu-item" aria-haspopup="menu" aria-expanded="false" aria-label="Mais ações da tarefa" title="Mais ações"><svg viewBox="0 0 20 20" aria-hidden="true"><path stroke-width="2.6" d="M4.5 10h.01M10 10h.01M15.5 10h.01"/></svg></button><button type="button" data-modo></button><button type="button" data-fechar autofocus aria-label="Fechar tarefa" title="Fechar (Esc)"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15"/></svg></button></header><nav aria-label="Detalhes da tarefa"></nav><section class="qi-corpo"></section>';
  raiz.append(dlg);
  const corpo = dlg.querySelector('section'),
    CAMPOS = 3;
  let id,
    aba,
    grade = true,
    versao = 0;
  let historico = [],
    envio = null;
  const CHAVE_CHEIOS = 'orbita-painel-so-preenchidos';
  let soCheios = false,
    camposHtml = '',
    tituloHtml = '';
  try {
    soCheios = localStorage.getItem(CHAVE_CHEIOS) === 'sim';
  } catch {
    /* sem armazenamento: mostra todos os campos */
  }
  const htmlCampo = (c, t) =>
    `<div class="qi-campo" data-campo-coluna="${esc(c.id)}"><span class="qi-campo__nome" title="${esc(c.nome)}">${esc(c.nome)}</span><div class="qi-campo__valor qd-c-${esc(c.tipo)}">${celula(c, t)}</div></div>`;
  /** As células são as mesmas da tabela: editar aqui ou lá é a mesma coisa. */
  function htmlCampos(t) {
    const mostradas = colunas().filter((c) => !soCheios || !vazia(c, t));
    return (
      `<div class="qi-campos" data-campos-de="${esc(t.id)}" style="${estilo(t)}">` +
      mostradas
        .map((c) => htmlCampo(c, t))
        .join('') +
      `</div>${mostradas.length ? '' : '<p class="qi-vazio">Nenhum campo preenchido.</p>'}` +
      `<label class="qi-so-cheios"><input type="checkbox" data-so-cheios${soCheios ? ' checked' : ''}> Mostrar só os campos preenchidos</label>`
    );
  }
  function pintarTitulo(t) {
    const h2 = dlg.querySelector('h2');
    const html = `<button type="button" class="qi-titulo-btn" data-acao="renomear" data-id="${esc(t.id)}" data-k="titulo-item:${esc(t.id)}" title="Clique para renomear"><span data-txt>${esc(t.nome)}</span></button>`;
    dlg.querySelector('.qi-caminho').textContent = caminho(t).join(' › ') + (repeticao(t) ? ` · ↻ ${repeticao(t)}` : '');
    if (h2.querySelector('.qd-edit') || (html === tituloHtml && h2.firstChild)) return;
    h2.innerHTML = tituloHtml = html;
  }
  let navHtml = '';
  function pintarAbas() {
    const t = tarefa(id), notas = t ? conversa.contar(t) : 0, atual = String(aba);
    const html = visoes.abas(atual).map(({ chave, nome, visao }) => {
      const botao = `<button type="button" aria-pressed="${chave === atual}" data-aba="${esc(chave)}">${esc(nome)}${chave === '0' && notas ? ` / ${notas}` : ''}</button>`;
      return visao ? `<span class="qi-aba${chave === atual ? ' is-atual' : ''}">${botao}<button type="button" class="qi-aba__menu" data-menu-aba="${esc(chave)}" data-k="menu-aba:${esc(chave)}" aria-haspopup="menu" aria-label="Opções de ${esc(nome)}" title="Opções da visualização">⋯</button></span>` : botao;
    }).join('') + '<button type="button" class="qi-mais-abas" data-mais-abas data-k="mais-abas" aria-haspopup="menu" aria-label="Adicionar ou gerenciar visualizações" title="Adicionar visualização">+</button>';
    const nav = dlg.querySelector('nav');
    if (html !== navHtml) {
      nav.innerHTML = navHtml = html;
      nav.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' }); // no celular a aba aberta pode estar fora da faixa
    }
    const aviso = dlg.querySelector('[data-ir-conversa] b');
    aviso.hidden = !notas;
    aviso.textContent = notas > 99 ? '99+' : notas;
  }
  /** Quem acompanha e se há tarefa antes e depois desta. */
  let quemHtml = '';
  function pintarCabecalho(t) {
    pintarTitulo(t);
    const quem = visoes.htmlInscritos(t), perto = vizinhas(id);
    if (quem !== quemHtml) dlg.querySelector('[data-lugar-inscritos]').innerHTML = quemHtml = quem;
    dlg.querySelectorAll('[data-vizinha]').forEach((b, i) => { b.disabled = !perto[i]; });
  }
  /** Chamado a cada desenho do quadro, para o painel acompanhar o que mudou. */
  function repintar() {
    if (!dlg.open) return;
    const t = tarefa(id);
    if (!t) return dlg.close();
    pintarCabecalho(t);
    pintarAbas();
    if (typeof aba === 'string') {
      const v = visoes.visao(aba);
      if (v) return visoes.repintar(corpo, t, v);
      aba = CAMPOS; // outra pessoa excluiu a visualização
      endereco(id);
      return pintar();
    }
    if (aba !== CAMPOS || corpo.querySelector('.qd-edit')) return;
    const html = htmlCampos(t);
    if (html !== camposHtml) corpo.innerHTML = camposHtml = html;
  }
  const seletor = document.createElement('input');
  seletor.type = 'file';
  seletor.accept = '.jpg,.jpeg,.png,.gif,.webp,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx';
  seletor.hidden = true;
  dlg.append(seletor);
  function mensagem(texto) {
    const status = corpo.querySelector('[data-nota-status]');
    if (status) status.textContent = texto;
  }
  async function subir(arquivo) {
    if (!arquivo || envio?.ocupado) return;
    const tarefaId = id;
    const anterior = envio?.arquivo === arquivo && envio.id === id;
    envio = { arquivo, id, token: anterior ? envio.token : crypto.randomUUID(), ocupado: true };
    mensagem('Enviando arquivo…');
    try {
      await modulos.anexarBinario(tarefa(tarefaId), arquivo, envio.token);
      envio = null;
      if (dlg.open && id === tarefaId) {
        if (aba === 1) pintar();
        else visoes.invalidar('arquivos', tarefa(id), visoes.visao(aba));
        mensagem('Arquivo enviado.');
      }
    } catch (erro) {
      envio.ocupado = false;
      if (id === tarefaId) mensagem(erro.message);
    }
  }
  seletor.onchange = () => {
    void subir(seletor.files[0]);
    seletor.value = '';
  };
  /** O endereço da página acompanha a tarefa aberta: dá para copiar, recarregar e favoritar. */
  function endereco(chave) {
    const url = new URL(location.href);
    url.searchParams.delete('aba');
    if (chave) url.searchParams.set('tarefa', chave);
    else url.searchParams.delete('tarefa');
    if (chave && aba !== 0) url.searchParams.set('aba', { 1: 'arquivos', 2: 'log', 3: 'campos' }[aba] || aba);
    history.replaceState(history.state, '', url);
  }
  function linkTarefa(visao) {
    const url = new URL(location.href);
    url.searchParams.set('tarefa', id);
    if (visao) url.searchParams.set('aba', visao);
    return url.href;
  }
  async function copiarLink(visao) {
    try { await navigator.clipboard.writeText(linkTarefa(visao)); return true; } catch { return false; }
  }
  const rascunhos = new Map();
  const autor = () => document.querySelector('#qd-compartilhado')?.dataset.autor || 'Você';
  function valores(t) {
    const p = dados().pessoas.find((p) => p.id === t.pessoa);
    const campos = {
      Tarefa: t.nome,
      Status: nomeStatus(t),
      Responsável: p?.nome || '',
      Prazo: t.prazo,
      Cronograma: [t.inicio, t.fim].filter(Boolean).join(' – '),
      Arquivos: (t.referencias || []).map((x) => x.nome).join(', '),
    };
    for (const [k, v] of Object.entries(t.campos || {}))
      campos[dados().layout?.colunas.find((c) => c.id === k)?.nome || k] = v;
    return campos;
  }
  const visoes = window.criarVisoesItem({
    ...ctxVisoes, raiz, dados, tarefa, esc, salvar, render, modulos, celula, estilo, caminho, autor, campo: htmlCampo,
    montarArquivos: (lugar) => montarArquivos(lugar), lerAtividade, copiarLink, pintarAbas,
    ir: (destino) => ir(destino), abrir: (chave) => abrir(chave, CAMPOS),
    botaoAba: (chave) => dlg.querySelector(`[data-menu-aba="${CSS.escape(chave)}"]`) || dlg.querySelector('[data-mais-abas]'),
  });
  const conversa = window.criarConversa({
    esc, dados, tarefa, salvar, mensagem, autor, podePlanejar, enviar: conversar,
    eu: document.querySelector('#qd-compartilhado')?.dataset.pessoa,
    formatar: window.orbitaTexto.formatar,
    redesenhar: () => pintarConversa(true),
  });
  /** Só a lista muda: o que está sendo escrito no campo principal continua lá. */
  function pintarConversa(focar) {
    const lugar = corpo.querySelector('[data-feed-notas]');
    if (!lugar) return;
    const escrevendo = lugar.contains(document.activeElement) && document.activeElement.matches('textarea') ? document.activeElement : null;
    const selecao = escrevendo && [escrevendo.selectionStart, escrevendo.selectionEnd];
    lugar.innerHTML = conversa.html(id);
    pintarAbas();
    if (!focar && !escrevendo) return;
    const campo = conversa.foco() && lugar.querySelector(conversa.foco());
    if (!campo) return;
    campo.focus({ preventScroll: !focar });
    if (campo.matches('textarea')) campo.setSelectionRange(...(selecao || [campo.value.length, campo.value.length]));
  }
  let anterior;
  const camposEditaveis = { Tarefa: 'nome', Status: 'status', Responsável: 'pessoa', Prazo: 'prazo' };
  function sincronizar() {
    if (arquivos) {
      if (!dlg.open) return;
      const t=tarefa(id);
      if (!t) {dlg.close();return;}
      pintarCabecalho(t);
      pintarConversa();
      return;
    }
    anterior = new Map(
      dados().tarefas.map((t) => [t.id, { campos: valores(t), brutos: structuredClone(t) }]),
    );
  }
  sincronizar();
  function adicionar(t, tipo, texto) {
    const itens = (t.conversa ||= []);
    if (itens.length >= 500) {
      const i = itens.findIndex((m) => m.tipo === 'atividade');
      if (i < 0) return false;
      itens.splice(i, 1);
    }
    const evento = { tipo, texto: texto.slice(0, 4000), autor: autor(), data: new Date().toISOString() };
    itens.push(evento);
    return evento;
  }
  function registrar() {
    if (arquivos) {
      if (dlg.open && aba === 1) queueMicrotask(pintar);
      else if (dlg.open && tarefa(id)) visoes.invalidar('arquivos', tarefa(id), visoes.visao(aba));
      return;
    }
    for (const t of dados().tarefas) {
      const velho = anterior.get(t.id),
        novo = valores(t);
      if (!velho) {
        adicionar(t, 'atividade', 'Tarefa criada');
        continue;
      }
      for (const k of new Set([...Object.keys(velho.campos), ...Object.keys(novo)])) {
        const antes = velho.campos[k] || '',
          depois = novo[k] || '';
        if (antes === depois) continue;
        const evento = adicionar(t, 'atividade', k + ' · ' + (antes || '—') + ' → ' + (depois || '—'));
        if (!evento) continue;
        Object.assign(evento, { campo: k, antes, depois });
        const campo = camposEditaveis[k];
        if (campo) evento.mudanca = { campo, antes: velho.brutos[campo] || '', depois: t[campo] || '' };
        if (k === 'Cronograma')
          evento.mudanca = {
            campo: 'inicio',
            antes: velho.brutos.inicio,
            depois: t.inicio,
            par: { antes: velho.brutos.fim, depois: t.fim },
          };
      }
    }
    sincronizar();
    if (dlg.open && aba === 1)
      queueMicrotask(() => {
        if (dlg.open && aba === 1) pintar();
      });
  }
  /** Os arquivos da tarefa em `lugar` (a aba ou uma ferramenta); `vale` diz se quem pediu ainda está na tela. */
  async function arquivosDaTarefa(t, lugar, vale) {
    const itens = (t.referencias || []).map((r, i) => ({
      nome: r.nome,
      html: '<button data-ref="' + i + '">' + esc(r.nome) + '</button>',
    }));
    if (arquivos) {
      const base = document
        .querySelector('#qd-arquivos-tarefa')
        .dataset.tarefaUrl.replace('__tarefa__', encodeURIComponent(id));
      for (let pagina = 1; ; pagina++) {
        const res = await fetch(base + '?pagina=' + pagina, {
          cache: 'no-store',
          signal: AbortSignal.timeout(12000),
        });
        if (!res.ok) throw Error();
        const dados = await res.json();
        if (!vale()) return;
        for (const ar of dados.arquivos)
          itens.push({
            nome: ar.nome,
            html:
              '<a target="_blank" rel="noopener" href="' +
              esc(ar.visualizar || ar.baixar) +
              '">' +
              esc(ar.nome) +
              '</a>',
          });
        if (pagina >= dados.paginas) break;
      }
    }
    if (!vale()) return;
    const filtro = lugar.querySelector('[type=search]'),
      lista = lugar.querySelector('.qi-files');
    const filtrar = () => {
      const matches = itens.filter((x) => x.nome.toLowerCase().includes(filtro.value.toLowerCase()));
      lista.innerHTML =
        matches.map((x) => x.html).join('') ||
        `<div class="qi-vazio"><strong>${itens.length ? 'Nenhum arquivo encontrado' : 'Nenhum arquivo ainda'}</strong>${itens.length ? '' : '<p>Arraste e solte um arquivo aqui, ou use “Adicionar arquivo”.</p>'}</div>`;
    };
    filtro.oninput = filtrar;
    filtrar();
  }
  const formatarCSV = (valor) => {
    const s = String(valor ?? '');
    return '"' + (/^[\s]*[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"';
  };
  function baixarCSV(nome, linhas) {
    const conteudo = linhas
      .map((linha) => linha.map(formatarCSV).join(';'))
      .join('\r\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(['\ufeff', conteudo], { type: 'text/csv;charset=utf-8' }));
    link.download = nome;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  const exportarLog = (linhas) => baixarCSV('atividade-tarefa.csv', [['Data', 'Pessoa', 'Campo', 'Antes', 'Depois'], ...linhas.map((m) => [m.data, m.autor, m.campo, m.antes, m.depois])]);
  /** As atualizações da tarefa numa planilha: as respostas dizem a quem respondem. */
  function exportarNotas(t) {
    const notas = (t.conversa || []).filter((m) => m.tipo === 'nota' && !m.excluida), autores = new Map(notas.map((m) => [m.id, m.autor]));
    if (!notas.length) return false;
    baixarCSV('atualizacoes-tarefa.csv', [['Tarefa', 'Data', 'Pessoa', 'Em resposta a', 'Atualização'],
      ...notas.map((m) => [t.nome, new Date(m.data).toLocaleString('pt-BR'), m.autor, m.resposta ? autores.get(m.resposta) || 'Atualização excluída' : '', m.texto.replace(/@\[([^\]]*)\]\{[^}]*\}/g, '@$1')])]);
    return true;
  }
  function compativel(m, t) {
    return m?.coluna
      ? dados().layout?.colunas.some((c) => c.id === m.coluna) && (t.campos?.[m.coluna] || '') === m.depois
      : Boolean(m?.campo && (t[m.campo] || '') === m.depois);
  }
  function reverter(m, t) {
    if (!compativel(m, t)) return false;
    if (m.coluna) {
      (t.campos ||= {})[m.coluna] = m.antes;
      salvar();
      render();
      return true;
    }
    const atual = (campo) => t[campo] || '';
    if (
      !m?.campo ||
      !['nome', 'status', 'pessoa', 'prazo', 'inicio', 'fim'].includes(m.campo) ||
      atual(m.campo) !== m.depois
    )
      return false;
    if (m.campo === 'pessoa' && m.antes && !dados().pessoas.some((p) => p.id === m.antes)) return false;
    if (['inicio', 'fim'].includes(m.campo)) {
      const par = m.campo === 'inicio' ? 'fim' : 'inicio';
      const parceiro = m.par || historico.find((l) => l.data === m.data && l.mudanca?.campo === par)?.mudanca;
      if (parceiro && atual(par) !== parceiro.depois) return false;
      const outro = parceiro ? parceiro.antes : atual(par);
      const [inicio, fim] = m.campo === 'inicio' ? [m.antes, outro] : [outro, m.antes];
      if (Boolean(inicio) !== Boolean(fim) || inicio > fim) return false;
      Object.assign(t, { inicio, fim });
    } else t[m.campo] = m.antes;
    salvar();
    render();
    return true;
  }
  function mostrarHistorico(eventos) {
    historico = eventos;
    const pessoas = new Map(eventos.map((m) => [m.pessoa || m.autor, m.autor]));
    const campos = [...new Set(eventos.map((m) => m.campo).filter(Boolean))];
    corpo.innerHTML = `<div class="qi-log-toolbar"><label>Pessoa<select data-log-pessoa><option value="">Todas as pessoas</option>${[...pessoas].map(([id, nome]) => `<option value="${esc(id)}">${esc(nome)}</option>`).join('')}</select></label><label>Alteração<select data-log-campo><option value="">Todos os campos</option>${campos.map((c) => `<option>${esc(c)}</option>`).join('')}</select></label><button data-log-refresh>Atualizar</button><button data-log-csv>Exportar CSV</button></div><p data-nota-status role="status"></p><div class="qi-log"></div>`;
    const pessoa = corpo.querySelector('[data-log-pessoa]'),
      campo = corpo.querySelector('[data-log-campo]');
    const filtrados = () =>
      eventos.filter(
        (m) =>
          (!pessoa.value || (m.pessoa || m.autor) === pessoa.value) &&
          (!campo.value || m.campo === campo.value),
      );
    const listar = () => {
      const t = tarefa(id);
      corpo.querySelector('.qi-log').innerHTML =
        filtrados()
          .map(
            (m) =>
              `<article><header><strong>${esc(m.autor)}</strong><time>${esc(new Date(m.data).toLocaleString('pt-BR'))}</time></header><div class="qi-log-mudanca"><b>${esc(m.campo || 'Tarefa')}</b><span>${esc(m.antes || '—')}</span><span aria-hidden="true">→</span><span>${esc(m.depois || m.texto || '—')}</span>${compativel(m.mudanca, t) ? `<button data-reverter="${eventos.indexOf(m)}">Desfazer</button>` : ''}</div></article>`,
          )
          .join('') || '<p class="qi-vazio">Nenhuma atividade encontrada.</p>';
    };
    pessoa.onchange = campo.onchange = listar;
    corpo.querySelector('[data-log-refresh]').onclick = pintar;
    corpo.querySelector('[data-log-csv]').onclick = () => exportarLog(filtrados());
    listar();
  }
  /** Escrever @ e o começo do nome abre a lista de colegas; Enter escolhe o primeiro. */
  const MENCAO = /(^|\s)@([\p{L}\p{N}.'-]{0,40})$/u;
  const igual = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  function sugerirPessoas(campo) {
    const lista = campo.form.querySelector('[data-pessoas]'), m = MENCAO.exec(campo.value.slice(0, campo.selectionStart));
    const achadas = m ? dados().pessoas.filter((p) => igual(p.nome).split(/\s+/).some((parte) => parte.startsWith(igual(m[2])))).slice(0, 8) : [];
    lista.hidden = !achadas.length;
    lista.innerHTML = achadas.map((p, i) => `<button type="button" data-mention="${esc(p.id)}"${i ? '' : ' class="is-primeira"'}>${esc(p.nome)}</button>`).join('');
  }
  function inserirTexto(texto, form) {
    const input = (form || corpo).querySelector('textarea');
    const max = input.maxLength - input.value.length + input.selectionEnd - input.selectionStart;
    if (texto.length > max) {
      mensagem('Limite de caracteres atingido.');
      return;
    }
    input.setRangeText(texto, input.selectionStart, input.selectionEnd, 'end');
    input.focus();
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function montarArquivos(lugar, vale = () => lugar.isConnected) {
    const t = tarefa(id);
    lugar.innerHTML =
      '<div class="qi-tools"><button type="button" data-add>＋ Adicionar arquivo</button><input type="search" aria-label="Pesquisar arquivos" placeholder="Pesquisar arquivos"><button type="button" data-grade aria-label="Alternar grade e lista">' +
      (grade ? 'Lista' : 'Grade') +
      '</button></div><p role="status" data-nota-status></p><div class="qi-files ' + (grade ? 'grade' : '') + '">Carregando…</div>';
    if (envio?.id === id && !envio.ocupado) {
      const tentar = document.createElement('button');
      tentar.type = 'button';
      tentar.textContent = 'Reenviar ' + envio.arquivo.name;
      tentar.onclick = () => void subir(envio.arquivo);
      lugar.querySelector('.qi-tools').append(tentar);
    }
    arquivosDaTarefa(t, lugar, vale).catch(() => {
      if (vale()) lugar.querySelector('.qi-files').textContent = 'Não foi possível carregar os anexos.';
    });
  }
  /** O que mudou na tarefa, do mais novo para o mais antigo. */
  async function lerAtividade(t) {
    if (!arquivos) return (t.conversa || []).filter((m) => m.tipo === 'atividade').reverse();
    const url = document.querySelector('#qd-arquivos-tarefa').dataset.tarefaUrl.replace('__tarefa__', encodeURIComponent(t.id));
    const r = await fetch(url + '?atividade=1', { cache: 'no-store' });
    if (!r.ok) throw Error();
    return (await r.json()).atividade;
  }
  function pintar() {
    visoes.guardarTexto();
    const seq = ++versao,
      t = tarefa(id);
    if (!t) {
      dlg.close();
      return;
    }
    if (typeof aba === 'string' && !visoes.visao(aba)) aba = CAMPOS;
    pintarCabecalho(t);
    pintarAbas();
    if (typeof aba === 'string') {
      visoes.pintar(corpo, t, visoes.visao(aba));
    } else if (aba === CAMPOS) {
      corpo.innerHTML = camposHtml = htmlCampos(t);
    } else if (aba === 0) {
      corpo.innerHTML =
        '<form class="qi-nota"><label for="qi-texto">Escrever atualização</label>' + window.orbitaTexto.barra() + '<textarea id="qi-texto" maxlength="4000" placeholder="Escreva uma atualização e mencione outros com @" required></textarea><footer><div><button type="button" data-mencionar aria-label="Mencionar colega">@</button><button type="button" data-add>＋ Arquivo</button><button type="button" data-email>' +
        (document.querySelector('#qd-compartilhado')?.dataset.emailUrl
          ? 'Publicar por e-mail'
          : 'Compartilhar por e-mail') +
        '</button></div><button class="qd-btn qd-btn--primario">Atualizar</button></footer><p role="status" data-nota-status></p><div data-pessoas hidden></div>' + window.orbitaTexto.editorLink() + '</form>' +
        '<div data-feed-notas>' + conversa.html(id) + '</div>';
      const input = corpo.querySelector('textarea');
      input.value = rascunhos.get(id) || '';
      const abrirCampo = () => input.form.classList.add('is-aberta');
      if (input.value || envio?.id === id) abrirCampo();
      input.addEventListener('focus', abrirCampo);
      input.oninput = () => {
        input.setCustomValidity('');
        rascunhos.set(id, input.value);
      };
      if (envio?.id === id && !envio.ocupado)
        mensagem('O envio falhou. Selecione o arquivo novamente ou tente reenviar pela aba Arquivos.');
      corpo.querySelector('form').onsubmit = (e) => {
        e.preventDefault();
        const v = input.value.trim();
        if (!v) return;
        // a tarefa atual, e não a de quando o formulário foi desenhado: outra pessoa pode ter mudado o quadro
        if (!adicionar(tarefa(id), 'nota', v)) {
          input.setCustomValidity('Limite de atualizações atingido.');
          input.reportValidity();
          return;
        }
        rascunhos.delete(id);
        salvar();
        pintar();
      };
    } else if (aba === 1) {
      montarArquivos(corpo, () => seq === versao);
    } else {
      corpo.textContent = 'Carregando atividade…';
      lerAtividade(t).then((eventos) => {
        if (seq === versao) mostrarHistorico(eventos);
      }).catch(() => {
        if (seq === versao) corpo.textContent = 'Não foi possível carregar o registro.';
      });
    }
  }
  corpo.addEventListener('change', (e) => {
    if (e.target.matches('[data-texto]')) return visoes.guardarTexto();
    if (!e.target.matches('[data-so-cheios]')) return;
    soCheios = e.target.checked;
    try {
      localStorage.setItem(CHAVE_CHEIOS, soCheios ? 'sim' : 'nao');
    } catch {
      /* a escolha vale só enquanto a página estiver aberta */
    }
    pintar();
    corpo.querySelector('[data-so-cheios]').focus();
  });
  corpo.addEventListener('submit', (e) => {
    if (visoes.enviar(id, e.target)) return e.preventDefault();
    if (!e.target.matches('[data-conversa-form]')) return;
    e.preventDefault();
    conversa.submeter(id, e.target);
  });
  corpo.addEventListener('input', (e) => {
    visoes.digitou(id, e.target);
    if (e.target.id === 'qi-resposta-texto') conversa.guardarTexto(e.target);
    if (e.target.matches('#qi-texto, #qi-resposta-texto')) sugerirPessoas(e.target);
  });
  corpo.addEventListener('keydown', (e) => {
    const marca = e.target.matches('#qi-texto, #qi-resposta-texto') && window.orbitaTexto.atalho(e);
    if (marca) {
      e.preventDefault();
      if (!window.orbitaTexto.aplicar(e.target, { marca })) mensagem('Limite de caracteres atingido.');
      return;
    }
    const primeira = e.target.matches('#qi-texto, #qi-resposta-texto') && e.target.form.querySelector('[data-pessoas]:not([hidden]) .is-primeira');
    if (primeira && ['Enter', 'Escape'].includes(e.key) && !e.shiftKey) {
      e.preventDefault();
      if (e.key === 'Enter') primeira.click(); else primeira.parentElement.hidden = true;
      return;
    }
    if (e.key === 'Enter' && e.target.matches('[data-link-editor] input')) { // não publica a atualização: insere o link
      e.preventDefault();
      e.target.closest('[data-link-editor]').querySelector('[data-inserir-link]').click();
      return;
    }
    if (e.key !== 'Escape' || !conversa.foco() || !e.target.closest('[data-feed-notas]')) return;
    e.preventDefault(); // fecha só o que está aberto na conversa, não a tarefa
    conversa.fechar();
    pintarConversa();
  });
  dlg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.conversa) return conversa.clique(id, b);
    if (b.dataset.marca || b.dataset.prefixo) {
      if (!window.orbitaTexto.aplicar(b.closest('form').querySelector('textarea'), b.dataset)) mensagem('Limite de caracteres atingido.');
      return;
    }
    if (b.hasAttribute('data-mencionar')) {
      const seletor = b.closest('form').querySelector('[data-pessoas]');
      seletor.hidden = !seletor.hidden;
      seletor.innerHTML =
        dados()
          .pessoas.map((p) => `<button type="button" data-mention="${esc(p.id)}">${esc(p.nome)}</button>`)
          .join('') || 'Nenhum colega neste quadro.';
      if (!seletor.hidden) seletor.querySelector('button')?.focus();
      return;
    }
    if (b.dataset.mention) {
      const pessoa = dados().pessoas.find((p) => p.id === b.dataset.mention);
      const form = b.closest('form');
      form.querySelector('[data-pessoas]').hidden = true;
      const campo = form.querySelector('textarea'), escrita = MENCAO.exec(campo.value.slice(0, campo.selectionStart));
      if (escrita) campo.setSelectionRange(campo.selectionStart - escrita[2].length - 1, campo.selectionEnd); // troca o "@fu" que estava sendo escrito
      const junto = /\S$/.test(campo.value.slice(0, campo.selectionStart));
      if (pessoa) inserirTexto((junto ? ' ' : '') + '@[' + pessoa.nome.replaceAll(']', '') + ']{' + pessoa.id + '} ', form);
      return;
    }
    if (b.hasAttribute('data-link')) {
      const editor = b.closest('form').querySelector('[data-link-editor]');
      editor.hidden = !editor.hidden;
      if (!editor.hidden) editor.querySelector('input').focus();
      return;
    }
    if (b.hasAttribute('data-inserir-link')) {
      const editor = b.closest('form').querySelector('[data-link-editor]'),
        input = editor.querySelector('input');
      const url = input.value.trim();
      if (!/^https?:\/\//i.test(url) || !input.reportValidity()) {
        mensagem('Informe um endereço HTTP ou HTTPS.');
        return;
      }
      editor.hidden = true;
      input.value = '';
      inserirTexto(url + ' ', b.closest('form'));
      return;
    }
    if (b.hasAttribute('data-email')) {
      const texto = corpo.querySelector('#qi-texto')?.value || '';
      const base = document.querySelector('#qd-compartilhado')?.dataset.emailUrl;
      const abrirEmail = (destino, assunto, body) => {
        location.href =
          'mailto:' +
          destino +
          '?subject=' +
          encodeURIComponent(assunto) +
          '&body=' +
          encodeURIComponent(body);
      };
      if (!base) {
        abrirEmail(
          '',
          'Atualização · ' + tarefa(id).nome,
          (texto || 'Atualização da tarefa') + '\n\n' + linkTarefa(),
        );
        return;
      }
      fetch(base.replace('__tarefa__', encodeURIComponent(id)), { cache: 'no-store' })
        .then((r) => {
          if (!r.ok) throw Error();
          return r.json();
        })
        .then((d) => abrirEmail(d.destino, d.assunto, texto))
        .catch(() => mensagem('Não foi possível preparar o e-mail. Tente novamente.'));
      return;
    }
    if (b.dataset.reverter) {
      if (reverter(historico[Number(b.dataset.reverter)]?.mudanca, tarefa(id))) {
        b.disabled = true;
        if (!arquivos) pintar();
        else mensagem('Salvando a reversão…');
      } else mensagem('A alteração não está mais disponível para desfazer.');
      return;
    }
    if (b.hasAttribute('data-menu-tarefa')) return menu(b, id, { copiarLink: () => copiarLink(), exportarNotas, inscritos: () => visoes.gerenciarInscritos(dlg.querySelector('[data-inscritos]'), id) });
    if (b.hasAttribute('data-inscritos')) return visoes.gerenciarInscritos(b, id);
    if (b.hasAttribute('data-mais-abas')) return visoes.menuNova(b);
    if (b.dataset.menuAba) return visoes.menuAba(b, b.dataset.menuAba);
    if (b.hasAttribute('data-ir-conversa')) return ir(0);
    if (b.dataset.vizinha) {
      const chave = vizinhas(id)[b.dataset.vizinha === '1' ? 1 : 0];
      if (chave) abrir(chave, aba);
      return;
    }
    if (b.hasAttribute('data-modo')) return trocarModo();
    if (typeof aba === 'string' && visoes.clique(id, aba, b)) return;
    if (b.hasAttribute('data-ia-tarefa')) {
      const t = tarefa(id);
      dlg.close();
      document.dispatchEvent(new CustomEvent('orbita:ia', { detail: { tarefa: { id: t.id, nome: t.nome } } }));
      return;
    }
    if (b.hasAttribute('data-fechar')) dlg.close();
    else if (b.hasAttribute('data-aba')) {
      ir(b.dataset.aba);
    } else if (b.hasAttribute('data-anexos')) {
      ir(1);
    } else if (b.hasAttribute('data-add')) seletor.click();
    else if (b.hasAttribute('data-grade')) {
      grade = !grade;
      pintar();
    } else if (b.hasAttribute('data-ref')) modulos.abrirReferencia(b, tarefa(id), Number(b.dataset.ref));
  });
  const recebeArquivos = () => aba === 1 || visoes.tem(aba, 'arquivos');
  dlg.addEventListener('dragover', (e) => {
    if (recebeArquivos() && e.dataTransfer.types.includes('Files')) e.preventDefault();
  });
  dlg.addEventListener('drop', (e) => {
    if (recebeArquivos() && e.dataTransfer.files.length) {
      e.preventDefault();
      if(e.dataTransfer.files.length>1){mensagem('Arraste um arquivo de cada vez.');return;}
      void subir(e.dataTransfer.files[0]);
    }
  });
  document.querySelector('#qd-arquivos-tarefa')?.addEventListener('close', () => {
    if (dlg.open && aba === 1) pintar();
    else if (dlg.open) visoes.invalidar('arquivos', tarefa(id), visoes.visao(aba));
  });
  raiz.addEventListener('qd-salvo', () => {
    if (dlg.open && aba === 2) pintar();
    else if (dlg.open && tarefa(id)) visoes.invalidar('atividade', tarefa(id), visoes.visao(aba));
  });

  // ------------------------------------------------------------ no meio da tela ou ao lado do quadro
  const CHAVE_MODO = 'orbita-painel-modo', estreita = matchMedia('(max-width: 900px)');
  let aoLado = false;
  try { aoLado = localStorage.getItem(CHAVE_MODO) === 'lado'; } catch { /* sem armazenamento: no meio da tela */ }
  const lateral = () => dlg.open && dlg.classList.contains('is-lado');
  function mostrar() {
    const lado = aoLado && !estreita.matches, b = dlg.querySelector('[data-modo]');
    dlg.classList.toggle('is-lado', lado);
    b.setAttribute('aria-label', lado ? 'Abrir no meio da tela' : 'Abrir ao lado do quadro');
    b.title = b.getAttribute('aria-label');
    b.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="4" width="14" height="12" rx="1.8"/>${lado ? '<rect x="6.5" y="7" width="7" height="6" rx="1" fill="currentColor"/>' : '<path d="M12 4v12"/><path d="M12.6 4.6h3.2a.6.6 0 0 1 .6.6v9.6a.6.6 0 0 1-.6.6h-3.2z" fill="currentColor" stroke="none"/>'}</svg>`;
    if (lado) dlg.show(); // sem escurecer a tela: o quadro continua valendo
    else dlg.showModal();
  }
  function trocarModo() {
    aoLado = !lateral();
    try { localStorage.setItem(CHAVE_MODO, aoLado ? 'lado' : 'meio'); } catch { /* vale só enquanto a página estiver aberta */ }
    dlg.close();
    mostrar();
    dlg.querySelector('[data-modo]').focus();
  }
  // ao lado, a janela não é modal: fechar com Esc e com um clique fora fica por conta daqui (no meio da tela, é janelas.js)
  const DE_CASA = '.qd-pop, .orb-pop, .orb-toast, .qd-toast, .ia-barra, .ia-painel, dialog';
  let fora = false;
  window.addEventListener('pointerdown', (e) => {
    fora = lateral() && e.button === 0 && e.target instanceof Element && !dlg.contains(e.target) && !e.target.closest(DE_CASA) && !document.querySelector('.qd-pop, .orb-pop, dialog:modal');
  }, true);
  window.addEventListener('click', (e) => {
    if (!fora || !lateral()) return;
    fora = false;
    if (e.target instanceof Element && e.target.closest('[data-acao="editar-nome"], [data-acao="conversa"]')) return; // outra tarefa: troca a que está aberta
    dlg.close();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !lateral() || document.querySelector('.qd-pop, .orb-pop, dialog:modal')) return;
    if (e.target !== document.body && !dlg.contains(e.target)) return;
    dlg.close();
  });
  dlg.onclose = () => {
    if (dlg.open) return; // só trocou de lugar
    visoes.guardarTexto();
    versao++;
    endereco(null);
    aoFechar(id);
  };
  const ABAS = { campos: CAMPOS, arquivos: 1, log: 2, conversa: 0 };
  /** Número: aba do Órbita; texto: a visualização criada pela equipe. */
  const paraAba = (v) => (typeof v === 'string' && /^\d$/.test(v) ? Number(v) : v);
  function ir(destino) {
    aba = paraAba(destino);
    endereco(id);
    pintar();
    corpo.scrollTop = 0;
  }
  function abrir(chave, destino = 0) {
    visoes.guardarTexto();
    if (chave !== id) conversa.fechar();
    id = chave;
    aba = paraAba(destino);
    pintar();
    endereco(id);
    if (!dlg.open) mostrar();
  }
  return {
    registrar,
    sincronizar,
    repintar,
    CAMPOS,
    endereco,
    /** A aba do endereço (?aba=): o nome de uma das fixas ou o id de uma visualização da equipe. */
    abaDoEndereco: (nome) => (Object.hasOwn(ABAS, nome || '') ? ABAS[nome] : visoes.visao(nome) ? nome : 0),
    /** O nome da tarefa abre a visualização fixada, se houver uma, ou os campos. */
    abrirInicial: (chave) => abrir(chave, visoes.inicial() ?? CAMPOS),
    aberta: () => (dlg.open ? id : null),
    abrir,
  };
};
