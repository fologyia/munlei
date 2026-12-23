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

window.calendarioItem = function (b, inicio, fim, gravar, abrir, fechar, sugestao, titulo) {
  const intervalo = fim !== null;
  const iso = (d) =>
    [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join(
      '-',
    );
  const hoje = iso(new Date());
  let mes = new Date((inicio || hoje) + 'T12:00:00'),
    primeiro = '';
  if (!Number.isFinite(+mes) || mes.getFullYear() < 1900) mes = new Date();
  mes.setDate(1);
  const el = abrir(b, {
    tipo: 'dialog',
    rotulo: titulo || (intervalo ? 'Definir datas' : 'Prazo'),
    classe: 'qi-cal',
    html:
      '<div class="qi-cal-box"><header><strong>' +
      (titulo || (intervalo ? 'Definir datas' : 'Prazo')) +
      '</strong><div><button data-hoje>Hoje</button> <button data-amanha>Amanhã</button></div></header><form><div class="qi-datas"><input aria-label="Data inicial" name="inicio" type="date" required min="1900-01-01" max="9999-12-31">' +
      (intervalo ? '<input aria-label="Data final" name="fim" type="date" required max="9999-12-31">' : '') +
      '</div><header><button type="button" data-mes="-1" aria-label="Mês anterior">‹</button><select aria-label="Mês" data-mes-select></select><select aria-label="Ano" data-ano-select></select><button type="button" data-mes="1" aria-label="Próximo mês">›</button></header><div class="qi-dias"></div><footer>' +
      (sugestao ? '<button type="button" data-sugestao>Usar fim do cronograma</button>' : '') +
      '<button type="button" data-limpar>Limpar</button><button class="qd-btn qd-btn--primario">Aplicar</button></footer></form></div>',
  });
  const form = el.querySelector('form'),
    a = form.elements.inicio,
    f = form.elements.fim;
  a.value = inicio || '';
  if (f) f.value = fim || '';
  function aplicar(x, y) {
    fechar(true);
    gravar(x, y);
  }
  function pintar() {
    if (f) f.min = a.value || '1900-01-01';
    const meses = Array.from({ length: 12 }, (_, i) =>
      new Date(2020, i, 1).toLocaleDateString('pt-BR', { month: 'long' }),
    );
    const seletorMes = el.querySelector('[data-mes-select]'),
      seletorAno = el.querySelector('[data-ano-select]');
    seletorMes.innerHTML = meses.map((nome, i) => `<option value="${i}">${nome}</option>`).join('');
    seletorMes.value = mes.getMonth();
    const ano = mes.getFullYear(),
      inicioAno = Math.max(1900, ano - 15);
    seletorAno.innerHTML = Array.from(
      { length: Math.min(31, 10000 - inicioAno) },
      (_, i) => `<option>${inicioAno + i}</option>`,
    ).join('');
    seletorAno.value = ano;
    seletorMes.onchange = () => {
      mes.setMonth(Number(seletorMes.value));
      pintar();
    };
    seletorAno.onchange = () => {
      mes.setFullYear(Number(seletorAno.value));
      pintar();
    };
    const dias = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'].map((n) => '<small>' + n + '</small>');
    const d = new Date(mes);
    d.setDate(1 - ((d.getDay() + 6) % 7));
    for (let i = 0; i < 42; i++, d.setDate(d.getDate() + 1)) {
      const v = iso(d);
      const habilitado = d.getFullYear() >= 1900 && d.getFullYear() <= 9999;
      dias.push(
        '<button type="button" '+(habilitado?'':'disabled ')+'data-dia="' +
          v +
          '" aria-label="' +
          v +
          '" class="' +
          (v === a.value || v === f?.value
            ? 'sel'
            : v > a.value && v < f?.value
              ? 'faixa'
              : d.getMonth() !== mes.getMonth()
                ? 'fora'
                : '') +
          '">' +
          d.getDate() +
          '</button>',
      );
    }
    el.querySelector('.qi-dias').innerHTML = dias.join('');
  }
  form.oninput = (e) => {
    if (e.target.type !== 'date') return;
    primeiro = '';
    if (a.value) {
      mes = new Date(a.value + 'T12:00:00');
      mes.setDate(1);
    }
    pintar();
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    aplicar(a.value, f?.value);
  };
  el.onclick = (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.hasAttribute('data-limpar')) return aplicar('', '');
    if (btn.hasAttribute('data-sugestao')) return aplicar(sugestao);
    if (btn.dataset.mes) {
      const destino = new Date(mes);
      destino.setMonth(destino.getMonth() + Number(btn.dataset.mes));
      if(destino.getFullYear()>=1900 && destino.getFullYear()<=9999) {mes=destino;pintar();}
      return;
    }
    const amanha = new Date();
    amanha.setDate(amanha.getDate() + 1);
    const v = btn.hasAttribute('data-hoje')
      ? hoje
      : btn.hasAttribute('data-amanha')
        ? iso(amanha)
        : btn.dataset.dia;
    if (!v) return;
    if (!intervalo) return aplicar(v);
    if (primeiro) {
      const datas = [primeiro, v].sort();
      return aplicar(...datas);
    }
    primeiro = v;
    a.value = v;
    f.value = '';
    pintar();
  };
  pintar();
};
window.criarPainelItem = function ({ raiz, dados, tarefa, esc, salvar, modulos, arquivos, render, colunas, celula, vazia, caminho, estilo, aoFechar }) {
  const dlg = document.createElement('dialog');
  dlg.className = 'qi-drawer';
  dlg.setAttribute('aria-labelledby', 'qi-titulo');
  dlg.innerHTML =
    '<header><button data-fechar aria-label="Fechar tarefa" title="Fechar (Esc)">×</button><div class="qi-cab"><h2 id="qi-titulo"></h2><p class="qi-caminho"></p></div></header><nav aria-label="Detalhes da tarefa"></nav><section class="qi-corpo"></section>';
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
    dlg.querySelector('.qi-caminho').textContent = caminho(t).join(' › ');
    if (h2.querySelector('.qd-edit') || (html === tituloHtml && h2.firstChild)) return;
    h2.innerHTML = tituloHtml = html;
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
  const rascunhos = new Map();
  const autor = () => document.querySelector('#qd-compartilhado')?.dataset.autor || 'Você';
  function valores(t) {
    const p = dados().pessoas.find((p) => p.id === t.pessoa);
    const campos = {
      Tarefa: t.nome,
      Status: { feito: 'Feito', parado: 'Parado', andamento: 'Em andamento', nao: 'Não iniciado', verificacao: 'Em verificação',
        aprovacao: 'Em aprovação', correcao: 'Em correção', cancelado: 'Cancelado' }[t.status],
      Responsável: p?.nome || '',
      Prazo: t.prazo,
      Cronograma: [t.inicio, t.fim].filter(Boolean).join(' – '),
      Arquivos: (t.referencias || []).map((x) => x.nome).join(', '),
    };
    for (const [k, v] of Object.entries(t.campos || {}))
      campos[dados().layout?.colunas.find((c) => c.id === k)?.nome || k] = v;
    return campos;
  }
  let anterior;
  const camposEditaveis = { Tarefa: 'nome', Status: 'status', Responsável: 'pessoa', Prazo: 'prazo' };
  function sincronizar() {
    if (arquivos) {
      if (!dlg.open) return;
      const t=tarefa(id);
      if (!t) {dlg.close();return;}
      pintarTitulo(t);
      const feedNotas=corpo.querySelector('[data-feed-notas]');
      if(feedNotas) feedNotas.innerHTML=feed('nota');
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
  function formatarNota(texto) {
    return esc(texto)
      .replace(/@\[([^\]\n]+)\]\{([a-z0-9_-]+)\}/gi, '<mark class="qi-mention">@$1</mark>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/__([^_\n]+)__/g, '<u>$1</u>')
      .replace(/_([^_\n]+)_/g, '<em>$1</em>')
      .replace(/~~([^~\n]+)~~/g, '<s>$1</s>')
      .replace(/^## (.+)$/gm, '<strong class="qi-subtitulo">$1</strong>')
      .replace(/^- \[([ xX])\] (.+)$/gm, (_, marca, nome)=>'<span class="qi-bullet">'+(marca===' '?'☐':'☑')+' '+nome+'</span>')
      .replace(/^[-*] (.+)$/gm, '<span class="qi-bullet">• $1</span>')
      .replace(
        /(https?:\/\/[^\s<>]+)/g,
        (url) => '<a target="_blank" rel="noopener" href="' + url + '">' + url + '</a>',
      );
  }
  function feed(tipo, eventos) {
    const itens =
      eventos ||
      (tarefa(id)?.conversa || [])
        .filter((m) => m.tipo === tipo)
        .slice()
        .reverse();
    return itens.length
      ? itens
          .map(
            (m) =>
              '<article><header><b>' +
              esc(m.autor) +
              '</b><small>' +
              esc(new Date(m.data).toLocaleString('pt-BR')) +
              '</small></header><p>' +
              (tipo === 'nota' ? formatarNota(m.texto) : esc(m.texto)) +
              '</p></article>',
          )
          .join('')
      : '<div class="qi-vazio"><i>' +
          (tipo === 'nota' ? '☰' : '◷') +
          '</i><strong>' +
          (tipo === 'nota' ? 'Nenhuma atualização ainda' : 'Nenhuma atividade registrada') +
          '</strong></div>';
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
        '<div class="qi-vazio"><i>▤</i><strong>' +
          (itens.length ? 'Nenhum arquivo encontrado' : 'Arraste e solte ou adicione arquivos aqui') +
          '</strong></div>';
    };
    filtro.oninput = filtrar;
    filtrar();
  }
  const formatarCSV = (valor) => {
    const s = String(valor ?? '');
    return '"' + (/^[\s]*[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"';
  };
  function exportarLog(linhas) {
    const conteudo = [
      ['Data', 'Pessoa', 'Campo', 'Antes', 'Depois'],
      ...linhas.map((m) => [m.data, m.autor, m.campo, m.antes, m.depois]),
    ]
      .map((linha) => linha.map(formatarCSV).join(';'))
      .join('\r\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(['\ufeff', conteudo], { type: 'text/csv;charset=utf-8' }));
    link.download = 'atividade-tarefa.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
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
  function inserirTexto(texto) {
    const input = corpo.querySelector('textarea');
    const max = input.maxLength - input.value.length + input.selectionEnd - input.selectionStart;
    if (texto.length > max) {
      mensagem('Limite de caracteres atingido.');
      return;
    }
    input.setRangeText(texto, input.selectionStart, input.selectionEnd, 'end');
    input.focus();
    input.dispatchEvent(new Event('input'));
  }
  function pintar() {
    const seq = ++versao,
      t = tarefa(id);
    if (!t) {
      dlg.close();
      return;
    }
    pintarTitulo(t);
    dlg.querySelector('nav').innerHTML = [CAMPOS, 0, 1, 2]
      .map((i) => '<button aria-pressed="' + (i === aba) + '" data-aba="' + i + '">' + abas[i] + '</button>')
      .join('');
    if (aba === CAMPOS) {
      corpo.innerHTML = camposHtml = htmlCampos(t);
    } else if (aba === 0) {
      corpo.innerHTML =
        '<form class="qi-nota"><label for="qi-texto">Escrever atualização</label><div class="qi-format"><button type="button" data-marca="**" aria-label="Negrito"><b>B</b></button><button type="button" data-marca="_" aria-label="Itálico"><i>I</i></button><button type="button" data-marca="~~" aria-label="Tachado"><s>S</s></button><button type="button" data-marca="__" aria-label="Sublinhado"><u>U</u></button><button type="button" data-lista aria-label="Lista com marcadores">☷</button><button type="button" data-prefixo="1. " aria-label="Lista numerada">1.</button><button type="button" data-prefixo="- [ ] " aria-label="Lista de verificação">☑</button><button type="button" data-prefixo="## " aria-label="Subtítulo">H</button><button type="button" data-link aria-label="Inserir link">↗</button></div><textarea id="qi-texto" maxlength="4000" placeholder="Compartilhe o progresso desta tarefa…" required></textarea><footer><div><button type="button" data-mencionar aria-label="Mencionar colega">@</button><button type="button" data-add>＋ Arquivo</button><button type="button" data-email>' +
        (document.querySelector('#qd-compartilhado')?.dataset.emailUrl
          ? 'Publicar por e-mail'
          : 'Compartilhar por e-mail') +
        '</button></div><button class="qd-btn qd-btn--primario">Atualizar</button></footer><p role="status" data-nota-status></p><div data-pessoas hidden></div><div data-link-editor hidden><label>Link<input type="url" placeholder="https://"></label><button type="button" data-inserir-link>Inserir</button></div></form>' +
        '<div data-feed-notas>'+feed('nota')+'</div>';
      const input = corpo.querySelector('textarea');
      input.value = rascunhos.get(id) || '';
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
        if (!adicionar(t, 'nota', v)) {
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
  // clicar fora fecha o painel; com um seletor aberto, o primeiro clique fecha só o seletor
  let haviaSeletor = false;
  window.addEventListener('pointerdown', () => { haviaSeletor = !!dlg.querySelector('.qd-pop'); }, true);
  dlg.addEventListener('pointerdown', (e) => {
    const r = dlg.getBoundingClientRect();
    if (e.target === dlg && !haviaSeletor && (e.clientX < r.left || e.clientX > r.right)) dlg.close();
  });
  dlg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.marca) {
      const input = corpo.querySelector('textarea'),
        a = input.selectionStart,
        f = input.selectionEnd,
        m = b.dataset.marca;
      input.setRangeText(m + input.value.slice(a, f) + m, a, f, 'end');
      input.focus();
      input.setSelectionRange(a + m.length, f + m.length);
      rascunhos.set(id, input.value);
      return;
    }
    if (b.hasAttribute('data-mencionar')) {
      const seletor = corpo.querySelector('[data-pessoas]');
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
      corpo.querySelector('[data-pessoas]').hidden = true;
      if (pessoa) inserirTexto('@[' + pessoa.nome.replaceAll(']', '') + ']{' + pessoa.id + '} ');
      return;
    }
    if (b.hasAttribute('data-link')) {
      const editor = corpo.querySelector('[data-link-editor]');
      editor.hidden = !editor.hidden;
      if (!editor.hidden) editor.querySelector('input').focus();
      return;
    }
    if (b.hasAttribute('data-inserir-link')) {
      const editor = corpo.querySelector('[data-link-editor]'),
        input = editor.querySelector('input');
      const url = input.value.trim();
      if (!/^https?:\/\//i.test(url) || !input.reportValidity()) {
        mensagem('Informe um endereço HTTP ou HTTPS.');
        return;
      }
      editor.hidden = true;
      inserirTexto(url + ' ');
      return;
    }
    if (b.dataset.prefixo) {
      const input=corpo.querySelector('textarea');
      inserirTexto((input.selectionStart && input.value[input.selectionStart-1]!=='\n' ? '\n' : '') + b.dataset.prefixo + input.value.slice(input.selectionStart,input.selectionEnd));
      return;
    }
    if (b.hasAttribute('data-lista')) {
      inserirTexto('\n- ');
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
      id = chave;
      aba = abaInicial;
      endereco(id);
      pintar();
      if (!dlg.open) dlg.showModal();
    },
  };
};
