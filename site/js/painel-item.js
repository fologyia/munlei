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

window.criarPainelItem = function ({ raiz, dados, tarefa, esc, salvar, modulos, arquivos, render, colunas, celula, vazia, caminho, estilo, aoFechar, nomeStatus, conversar, podePlanejar, repeticao, menu }) {
  const dlg = document.createElement('dialog');
  dlg.className = 'qi-drawer';
  dlg.setAttribute('aria-labelledby', 'qi-titulo');
  dlg.innerHTML =
    '<header><button type="button" data-fechar aria-label="Fechar tarefa" title="Fechar (Esc)"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15"/></svg></button><div class="qi-cab"><h2 id="qi-titulo"></h2><p class="qi-caminho"></p></div>' +
    (document.querySelector('.ia-barra') ? '<button type="button" class="qi-ia" data-ia-tarefa aria-label="Perguntar à IA sobre esta tarefa" title="Perguntar à IA sobre esta tarefa"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 3.5c.7 4.9 2.6 6.8 7.5 7.5-4.9.7-6.8 2.6-7.5 7.5-.7-4.9-2.6-6.8-7.5-7.5 4.9-.7 6.8-2.6 7.5-7.5Z"/><path d="M18.5 15c.3 2.1 1.1 2.9 3 3.2-1.9.3-2.7 1.1-3 3.2-.3-2.1-1.1-2.9-3-3.2 1.9-.3 2.7-1.1 3-3.2Z"/></svg></button>' : '') +
    '<button type="button" data-menu-tarefa data-k="menu-item" aria-haspopup="menu" aria-expanded="false" aria-label="Mais ações da tarefa" title="Mais ações"><svg viewBox="0 0 20 20" aria-hidden="true"><path stroke-width="2.6" d="M4.5 10h.01M10 10h.01M15.5 10h.01"/></svg></button></header><nav aria-label="Detalhes da tarefa"></nav><section class="qi-corpo"></section>';
  raiz.append(dlg);
  const corpo = dlg.querySelector('section'),
    abas = ['Atualizações', 'Arquivos', 'Log de atividade', 'Campos'],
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
  /** As células são as mesmas da tabela: editar aqui ou lá é a mesma coisa. */
  function htmlCampos(t) {
    const mostradas = colunas().filter((c) => !soCheios || !vazia(c, t));
    return (
      `<div class="qi-campos" data-campos-de="${esc(t.id)}" style="${estilo(t)}">` +
      mostradas
        .map(
          (c) =>
            `<div class="qi-campo" data-campo-coluna="${esc(c.id)}"><span class="qi-campo__nome" title="${esc(c.nome)}">${esc(c.nome)}</span><div class="qi-campo__valor qd-c-${esc(c.tipo)}">${celula(c, t)}</div></div>`,
        )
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
  function pintarAbas() {
    const t = tarefa(id), notas = t ? conversa.contar(t) : 0;
    dlg.querySelector('nav').innerHTML = [CAMPOS, 0, 1, 2]
      .map((i) => `<button type="button" aria-pressed="${i === aba}" data-aba="${i}">${abas[i]}${i === 0 && notas ? ` / ${notas}` : ''}</button>`)
      .join('');
  }
  /** Chamado a cada desenho do quadro, para o painel acompanhar o que mudou. */
  function repintar() {
    if (!dlg.open) return;
    const t = tarefa(id);
    if (!t) return dlg.close();
    pintarTitulo(t);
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
    if (chave && aba === CAMPOS) url.searchParams.set('aba', 'campos');
    history.replaceState(history.state, '', url);
  }
  function linkTarefa() {
    const url = new URL(location.href);
    url.searchParams.set('tarefa', id);
    return url.href;
  }
  async function copiarLink() {
    try { await navigator.clipboard.writeText(linkTarefa()); return true; } catch { return false; }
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
      pintarTitulo(t);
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
  async function arquivosDaTarefa(t, seq) {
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
        if (seq !== versao) return;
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
    if (seq !== versao) return;
    const filtro = corpo.querySelector('[type=search]'),
      lista = corpo.querySelector('.qi-files');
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
  function pintar() {
    const seq = ++versao,
      t = tarefa(id);
    if (!t) {
      dlg.close();
      return;
    }
    pintarTitulo(t);
    pintarAbas();
    if (aba === CAMPOS) {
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
      corpo.innerHTML =
        '<div class="qi-tools"><button data-add>＋ Adicionar arquivo</button><input type="search" aria-label="Pesquisar arquivos" placeholder="Pesquisar arquivos"><button data-grade aria-label="Alternar grade e lista">' +
        (grade ? 'Lista' : 'Grade') +
        '</button></div><p role="status" data-nota-status></p><div class="qi-files ' +
        (grade ? 'grade' : '') +
        '">Carregando…</div>';
      if (envio?.id === id && !envio.ocupado) {
        const tentar = document.createElement('button');
        tentar.type = 'button';
        tentar.textContent = 'Reenviar ' + envio.arquivo.name;
        tentar.onclick = () => void subir(envio.arquivo);
        corpo.querySelector('.qi-tools').append(tentar);
      }
      arquivosDaTarefa(t, seq).catch(() => {
        if (seq === versao)
          corpo.querySelector('.qi-files').textContent = 'Não foi possível carregar os anexos.';
      });
    } else if (arquivos) {
      corpo.textContent = 'Carregando atividade…';
      const url = document
        .querySelector('#qd-arquivos-tarefa')
        .dataset.tarefaUrl.replace('__tarefa__', encodeURIComponent(id));
      fetch(url + '?atividade=1', { cache: 'no-store' })
        .then((r) => {
          if (!r.ok) throw Error();
          return r.json();
        })
        .then((d) => {
          if (seq === versao) mostrarHistorico(d.atividade);
        })
        .catch(() => {
          if (seq === versao) corpo.textContent = 'Não foi possível carregar o registro.';
        });
    } else
      mostrarHistorico(
        (t.conversa || [])
          .filter((m) => m.tipo === 'atividade')
          .slice()
          .reverse(),
      );
  }
  corpo.addEventListener('change', (e) => {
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
    if (!e.target.matches('[data-conversa-form]')) return;
    e.preventDefault();
    conversa.submeter(id, e.target);
  });
  corpo.addEventListener('input', (e) => {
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
      const texto = corpo.querySelector('textarea').value;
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
    if (b.hasAttribute('data-menu-tarefa')) return menu(b, id, { copiarLink, exportarNotas });
    if (b.hasAttribute('data-ia-tarefa')) {
      const t = tarefa(id);
      dlg.close();
      document.dispatchEvent(new CustomEvent('orbita:ia', { detail: { tarefa: { id: t.id, nome: t.nome } } }));
      return;
    }
    if (b.hasAttribute('data-fechar')) dlg.close();
    else if (b.hasAttribute('data-aba')) {
      aba = Number(b.dataset.aba);
      pintar();
    } else if (b.hasAttribute('data-anexos')) {
      aba = 1;
      pintar();
    } else if (b.hasAttribute('data-add')) seletor.click();
    else if (b.hasAttribute('data-grade')) {
      grade = !grade;
      pintar();
    } else if (b.hasAttribute('data-ref')) modulos.abrirReferencia(b, tarefa(id), Number(b.dataset.ref));
  });
  dlg.addEventListener('dragover', (e) => {
    if (aba === 1 && e.dataTransfer.types.includes('Files')) e.preventDefault();
  });
  dlg.addEventListener('drop', (e) => {
    if (aba === 1 && e.dataTransfer.files.length) {
      e.preventDefault();
      if(e.dataTransfer.files.length>1){mensagem('Arraste um arquivo de cada vez.');return;}
      void subir(e.dataTransfer.files[0]);
    }
  });
  document.querySelector('#qd-arquivos-tarefa')?.addEventListener('close', () => {
    if (dlg.open && aba === 1) pintar();
  });
  raiz.addEventListener('qd-salvo', () => {
    if (dlg.open && aba === 2) pintar();
  });
  dlg.onclose = () => {
    versao++;
    endereco(null);
    aoFechar(id);
  };
  return {
    registrar,
    sincronizar,
    repintar,
    CAMPOS,
    endereco,
    abrir(chave, abaInicial = 0) {
      if (chave !== id) conversa.fechar();
      id = chave;
      aba = abaInicial;
      endereco(id);
      pintar();
      if (!dlg.open) dlg.showModal();
    },
  };
};
