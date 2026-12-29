/* Andamento de uma tarefa: % previsto, % real e desvio num lugar só, e o que falta preencher para eles existirem.
   Abre pelas três colunas, grava a cada clique e serve igual a quem planeja e a quem executa. O previsto e o % de quem
   tem etapas são calculados no servidor (orbita/avanco.py); aqui só se compara e se preenche. */
window.criarAndamentoQuadro = function (ctx, api) {
  'use strict';
  const { raiz, dados, plano, esc, ico, tarefa, pessoa, responsaveis, abrirPop, fecharPop, render, salvar, anunciar, avisar, registrarDesfazer } = ctx;
  const conta = document.getElementById('qd-compartilhado')?.dataset || {}, EU = conta.pessoa;
  const CARGOS = JSON.parse(document.getElementById('qd-cargos')?.textContent || '{}');
  const MARCOS = [[0, 'Não iniciado'], [10, 'Requisitos definidos'], [30, 'Desenvolvimento inicial'], [60, 'Técnico consolidado'],
    [80, 'Detalhamento concluído'], [90, 'Verificado'], [95, 'Emitido para aprovação'], [100, 'Aprovado']];
  /* Do pior para o melhor, com os limites do painel de saúde (orbita/avanco.py): [até, nome, cor, texto escuro?]. */
  const FAIXAS = {
    atrasado: [-10, 'Atrasado', 'var(--s-stuck)'],
    atencao: [-5, 'Atenção', '#fdab3d', true],
    certo: [5, 'Dentro do previsto', 'var(--s-done)', true],
    adiantado: [Infinity, 'Adiantado', '#0073ea'],
  };
  const { format: numero } = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
  const sinal = (d) => (d ? `${d > 0 ? '+' : '−'}${numero(Math.abs(d))}%` : '0%');
  const faixa = (d) => (d <= -10 ? 'atrasado' : d <= -5 ? 'atencao' : d < 5 ? 'certo' : 'adiantado');
  const dia = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
  const fechada = (t) => t.status === 'feito' || t.status === 'cancelado';
  const etapa = (t) => !!t.pai;
  let aberto = null; // { id, el, html, rascunho, esperando, todas }

  // ---------------------------------------------------------------- números
  /** Real menos previsto; null quando falta um dos dois ou a tarefa já terminou. */
  function desvioDe(t) {
    const real = api.avancoDe(t), previsto = api.previstoDe(t)?.valor;
    return fechada(t) || real == null || previsto == null ? null : Math.round((real - previsto) * 10) / 10;
  }
  const semData = (t) => !fechada(t) && !!plano.estado.dados && api.previstoDe(t)?.valor == null;
  const incompleta = (t) => !fechada(t) && !!plano.estado.dados && (semData(t) || api.avancoDe(t) === null);

  // ---------------------------------------------------------------- células
  function celula(tipo, t, base) {
    const nada = (dica) => `<span class="qm-folga is-vazia" title="${esc(dica)}">—</span>`;
    if (!plano.disponivel) return nada('Disponível nos quadros da equipe');
    if (!plano.estado.dados) return '<span class="qm-folga is-vazia">…</span>';
    if (t.status === 'cancelado') return nada('Cancelada: fora do cálculo');
    const p = api.previstoDe(t), real = api.avancoDe(t);
    const convite = (texto, dica) => `<button class="qm-cel an-convite" ${base} aria-haspopup="dialog" title="${esc(dica)}" aria-label="${esc(`${texto}: ${t.nome}`)}">${texto}</button>`;
    if (tipo === 'previsto') {
      if (p?.valor == null) return t.status === 'feito' ? nada('Concluída sem datas') : convite('Definir datas', 'O previsto sai do início e do prazo');
      return `<button class="qm-cel qm-avanco an-previsto" ${base} aria-haspopup="dialog" aria-label="Previsto para hoje em ${esc(t.nome)}: ${numero(p.valor)}%" title="${esc(origem(p))}">
        <span class="qm-avanco__trilho" aria-hidden="true"><i style="width:${p.valor}%"></i></span><b>${numero(p.valor)}%</b></button>`;
    }
    if (t.status === 'feito') return `<button class="qm-cel an-convite is-feita" ${base} aria-haspopup="dialog" aria-label="${esc(t.nome)}: concluída">Concluída</button>`;
    if (p?.valor == null) return nada('Defina as datas para calcular o desvio');
    if (real === null) return convite('Informar %', 'Em andamento sem % informado');
    const d = desvioDe(t), [, nome, cor, escuro] = FAIXAS[faixa(d)];
    return `<button class="qm-cel an-desvio" ${base} aria-haspopup="dialog" aria-label="Desvio de ${esc(t.nome)}: ${sinal(d)}, ${nome.toLowerCase()}" title="${esc(`${nome}: ${numero(real)}% feito, ${numero(p.valor)}% previsto`)}"><span class="an-selo${escuro ? ' is-escuro' : ''}" style="--faixa:${cor}">${sinal(d)}</span></button>`;
  }
  const origem = (p) => {
    const periodo = `${dia(p.inicio)} a ${dia(p.fim)}`;
    return { linha_base: `Pela linha de base: ${periodo}`, prazo: `Do início ao prazo original: ${periodo}`, original: `Pelas primeiras datas da etapa: ${periodo}`,
      previsao: `Do início à previsão atual: ${periodo}`, etapas: `Soma das etapas: ${periodo}` }[p.origem] || '';
  };

  // ---------------------------------------------------------------- gravação
  const livre = (id) => { const c = api.coluna(id); return !c || !api.travada(c); };
  /** A etiqueta que representa a categoria neste quadro; quem muda o que conta como concluído troca a etiqueta. */
  function etiquetaDe(categoria) {
    const c = api.coluna('status') || { tipo: 'status' }, ids = api.etiquetas(c).map(([id]) => id);
    return [categoria, ...(c.concluidos || []), ...ids].find((id) => ids.includes(id) && api.categoria(c, id) === categoria);
  }
  function trocarStatus(t, categoria) {
    const etiqueta = livre('status') && etiquetaDe(categoria);
    if (etiqueta) ctx.aplicarStatus(t, etiqueta);
    return !!etiqueta;
  }
  /** `v`: 0 a 100, ou 'andamento'. O status acompanha: 0 volta a não iniciada, 100 conclui, o meio deixa em andamento. */
  function definir(t, v) {
    if (v === 100) { if (!trocarStatus(t, 'feito')) t.avanco = 100; return; }
    if (v !== 'andamento') t.avanco = v;
    else if (livre('avanco') && !Number.isInteger(t.avanco)) t.avanco = 0;
    if (t.status === 'feito' || (v ? t.status === 'nao' : t.status === 'andamento')) trocarStatus(t, v ? 'andamento' : 'nao');
  }
  function gravar(msg) {
    if (salvar() === false) return; // o quadro voltou ao que era e já disse por quê
    aberto.esperando = plano.estado.dados;
    render();
    registrarDesfazer({ msg });
  }
  function mudarAvanco(id, v) {
    const t = tarefa(id);
    if (!t) return;
    if (v !== 'andamento' && !(Number.isInteger(v) && v >= 0 && v <= 100)) return avisar('Use um número inteiro de 0 a 100.');
    definir(t, v);
    gravar(v === 100 ? `${t.nome}: concluída.` : v === 'andamento' ? `${t.nome}: em andamento.` : `${t.nome}: ${v}%.`);
  }
  function mudarData(campo, v) {
    const t = tarefa(aberto.id);
    if (!t || (v && (v < '1900' || v > '2200'))) return; // ano ainda sendo digitado
    const antes = t.fim, eram = [t.inicio, t.fim, t.prazo].join(), par = { inicio: t.inicio, fim: t.fim, ...aberto.rascunho };
    aberto.erro = '';
    if (campo === 'prazo') {
      t.prazo = v;
      if (!par.fim) par.fim = v;
    } else {
      par[campo] = v;
      if (t.marco) par.inicio = v;
      if (!par.fim) par.fim = t.prazo;
      if (campo === 'fim' && v && !t.prazo) t.prazo = v; // o primeiro término combinado é o prazo
    }
    aberto.rascunho = {};
    if (!api.datasDosSubitens(t)) {
      if (par.inicio && par.fim && par.inicio <= par.fim) Object.assign(t, par);
      else if (par.inicio || par.fim) {
        aberto.rascunho = par; // início e término só valem juntos: espera o que falta
        if (par.inicio && par.fim) aberto.erro = 'O término precisa ser depois do início.';
      }
    }
    if ([t.inicio, t.fim, t.prazo].join() === eram) { repintar(); return aberto.erro ? anunciar(aberto.erro) : undefined; }
    if (antes && antes !== t.fim && !fechada(t)) aberto.motivo = !!plano.estado.dados?.reprogramacoes;
    gravar(`Datas de ${t.nome} atualizadas.`);
  }
  async function informarMotivo(motivo) {
    const minha = aberto, r = await plano.reprogramacoes(aberto.id, { motivo, observacao: '' });
    if (!r.ok) return avisar(r.erro);
    minha.motivo = false;
    anunciar('Motivo registrado.');
    repintar();
  }

  // ---------------------------------------------------------------- partes da janela
  function resumo(t) {
    const real = api.avancoDe(t), p = api.previstoDe(t), previsto = p?.valor ?? null, d = desvioDe(t);
    const calculando = aberto.esperando && aberto.esperando === plano.estado.dados;
    const nome = t.status === 'feito' ? 'certo' : d === null ? 'nd' : faixa(d);
    const frase = t.status === 'cancelado' ? 'Cancelada: fica fora do cálculo.'
      : t.status === 'feito' ? `Concluída${t.conclusao ? ` em ${dia(t.conclusao)}` : ''}.`
      : !plano.disponivel ? 'O previsto e o desvio aparecem nos quadros da equipe.'
      : previsto === null ? (plano.estado.dados ? 'Preencha as datas abaixo para saber quanto já deveria estar pronto.' : 'Calculando…')
      : real === null ? (api.subitens(t).length ? api.pacoteDe(t).motivo || 'Falta o % de alguma etapa.' : 'Diga abaixo quanto já está pronto.')
      : d <= -5 ? `Para hoje, faltam ${numero(-d)} pontos.`
      : d >= 5 ? `${numero(d)} pontos à frente do previsto.` : 'Dentro do previsto para hoje.';
    const valor = (v) => (v === null ? 'N/D' : `${numero(v)}%`);
    return `<div class="an-resumo" data-faixa="${nome}"${calculando ? ' aria-busy="true"' : ''}>
      <dl><div><dt>Previsto</dt><dd>${valor(previsto)}</dd></div><div><dt>Real</dt><dd>${valor(real)}</dd></div>
        <div class="an-resumo__desvio"><dt>Desvio</dt><dd>${d === null ? '—' : sinal(d)}</dd></div></dl>
      <div class="an-barra" aria-hidden="true"><i style="width:${real ?? 0}%"></i>${previsto === null ? '' : `<span style="left:${previsto}%"></span>`}</div>
      <p>${esc(frase)}</p>${p?.valor != null ? `<small>${esc(origem(p))}</small>` : ''}</div>`;
  }
  function datas(t) {
    if (t.status === 'cancelado') return '';
    const pelasEtapas = api.datasDosSubitens(t), par = { inicio: t.inicio, fim: t.fim, ...aberto.rascunho };
    const campo = (nome, rotulo, v, trava) => `<label${!v && !trava ? ' class="is-falta"' : ''}>${rotulo}<input type="date" name="${nome}" data-f="${nome}" value="${esc(v || '')}" min="1900-01-01" max="2199-12-31"${trava ? ' disabled' : ''}></label>`;
    const trava = pelasEtapas || !livre('crono');
    const campos = [...(t.marco ? [] : [campo('inicio', 'Início', par.inicio, trava)]),
      ...(etapa(t) ? [] : [campo('prazo', 'Prazo original', t.prazo, !livre('prazo'))]),
      campo('fim', etapa(t) ? 'Término' : 'Previsão atual', par.fim, trava)];
    const nota = aberto.erro || (pelasEtapas ? 'O início e a previsão vêm das datas das etapas.' : !par.inicio && par.fim ? 'Falta o início.' : par.inicio && !par.fim ? `Falta ${etapa(t) ? 'o término' : 'o prazo'}.` : '');
    return `<h4>Datas</h4><div class="an-datas">${campos.join('')}</div><p class="${aberto.erro ? 'qm-feriados__erro' : 'qm-nota'}" data-nota role="status">${esc(nota)}</p>`;
  }
  /** Parte separada das datas: aparece mesmo com o cursor ainda no campo que acabou de mudar. */
  function motivo(t) {
    const rep = plano.estado.dados?.reprogramacoes;
    if (!rep || fechada(t) || api.subitens(t).length || !(aberto.motivo || rep.tarefas?.[t.id]?.pendentes)) return '';
    return `<div class="an-motivo" role="group" aria-label="Motivo da mudança de data"><span>Por que a previsão mudou?</span>${rep.opcoes.map(([id, nome]) =>
      `<button type="button" data-op="motivo" data-v="${esc(id)}" data-f="motivo:${esc(id)}">${esc(nome)}</button>`).join('')}</div>`;
  }
  /** A fazer, fazendo ou pronta; no meio, quanto. */
  function controle(t) {
    const fazendo = !fechada(t) && t.status !== 'nao' || (t.status === 'nao' && t.avanco > 0), pct = Number.isInteger(t.avanco) ? t.avanco : null;
    const b = (v, nome, marcado, trava) => `<button type="button" data-op="passo" data-t="${esc(t.id)}" data-v="${v}" data-f="${esc(t.id)}:${v}" aria-pressed="${marcado}"${trava ? ' disabled' : ''}>${nome}</button>`;
    const semStatus = !livre('status'), semPct = !livre('avanco');
    return `<div class="an-seg" role="group" aria-label="Situação de ${esc(t.nome)}">${b(0, 'A fazer', !fazendo && t.status !== 'feito', semStatus || semPct)}${b('andamento', 'Fazendo', fazendo, semStatus)}${b(100, 'Pronta', t.status === 'feito', semStatus && semPct)}</div>
      ${fazendo ? `<div class="an-quanto" role="group" aria-label="Quanto de ${esc(t.nome)} está pronto">${[25, 50, 75].map((v) => b(v, `${v}%`, pct === v, semPct)).join('')}
        <label><input type="number" min="0" max="100" step="1" data-pct="${esc(t.id)}" data-f="${esc(t.id)}:pct" value="${pct ?? ''}" placeholder="–" aria-label="% exato de ${esc(t.nome)}"${semPct ? ' disabled' : ''}>%</label></div>` : ''}`;
  }
  function linhaEtapa(t) {
    const donos = responsaveis(t).map((id) => pessoa(id)).filter(Boolean), p = api.previstoDe(t), d = desvioDe(t);
    const quem = donos.map((x) => x.nome).join(', ') || CARGOS[t.cargo] || 'Sem responsável';
    const quando = t.status === 'feito' ? (t.conclusao ? `pronta em ${dia(t.conclusao)}` : '') : t.fim ? `até ${dia(t.fim)}` : '';
    return `<li class="an-etapa${t.status === 'feito' ? ' is-feita' : ''}${donos.some((x) => x.id === EU) ? ' is-minha' : ''}">
      <div class="an-etapa__nome">${esc(t.nome)}<small>${esc([quem, quando].filter(Boolean).join(' · '))}${d !== null && d <= -5 ? ` <b>deveria estar em ${numero(p.valor)}%</b>` : ''}</small></div>
      <div class="an-etapa__controle">${controle(t)}</div></li>`;
  }
  function listaEtapas(t) {
    const todas = api.folhasDe(t), minhas = todas.filter((f) => responsaveis(f).includes(EU));
    const parte = minhas.length && minhas.length < todas.length, soMinhas = parte && !(aberto.todas ?? ctx.podePlanejar);
    let fase = '';
    const linhas = (soMinhas ? minhas : todas).map((f) => {
      const pai = f.pai === t.id ? '' : tarefa(f.pai)?.nome || '', titulo = pai && pai !== fase ? `<li class="an-fase">${esc(pai)}</li>` : '';
      fase = pai;
      return titulo + linhaEtapa(f);
    });
    return `<h4>Etapas <small>${todas.filter((f) => f.status === 'feito').length} de ${todas.length} prontas</small>${parte ? `<button type="button" class="qd-link" data-op="todas" data-f="todas">${soMinhas ? 'Ver todas' : 'Só as minhas'}</button>` : ''}</h4>
      <ol class="an-etapas">${linhas.join('')}</ol>`;
  }
  function pronto(t) {
    if (t.status === 'cancelado') return '';
    if (api.subitens(t).length) return listaEtapas(t);
    const ligado = api.ligadoDe(t);
    if (ligado) return `<h4>Quanto já está pronto</h4><p class="qm-nota">O % vem do cronograma “${esc(ligado.titulo)}”. <button type="button" class="qd-link" data-op="ligar" data-f="ligar">Ver a ligação</button></p>`;
    if (etapa(t)) return `<h4>Quanto já está pronto</h4><div class="an-unica">${controle(t)}</div>`;
    const real = api.avancoDe(t), semPct = !livre('avanco'), semStatus = !livre('status'), preso = t.status === 'feito' && semStatus;
    const atual = MARCOS.filter(([v]) => real !== null && v <= real).pop()?.[0];
    return `<h4>Quanto já está pronto</h4><div class="an-marcos" role="group" aria-label="Marcos de medição">${MARCOS.map(([v, nome]) =>
      `<button type="button" data-op="passo" data-t="${esc(t.id)}" data-v="${v}" data-f="${esc(t.id)}:${v}" aria-pressed="${v === atual}" class="${real !== null && v < real ? 'is-passada' : ''}"${preso || (semPct && (v !== 100 || semStatus)) ? ' disabled' : ''}><b>${v}%</b><span>${nome}</span></button>`).join('')}</div>
      <div class="an-exato"><label>Outro valor <input type="number" min="0" max="100" step="1" data-pct="${esc(t.id)}" data-f="${esc(t.id)}:pct" value="${real ?? ''}" placeholder="–"${semPct || preso ? ' disabled' : ''}>%</label>
        ${Number.isInteger(t.avanco) && !fechada(t) && !semPct ? '<button type="button" class="qd-link" data-op="limpar" data-f="limpar" title="Fica N/D até alguém informar">Deixar sem %</button>' : ''}</div>
      ${semPct || preso ? '<p class="qm-nota">Só as pessoas escolhidas pelo planejamento alteram este valor.</p>' : ''}`;
  }
  function pe(t) {
    const itens = [];
    if (api.subitens(t).length) itens.push(['abrir', 'Ver as etapas no quadro']);
    else if (ctx.podePlanejar && plano.disponivel && !fechada(t) && !api.ligadoDe(t)) {
      if (api.podeEtapas(t)) itens.push(['etapas', etapa(t) ? 'Dividir em etapas' : 'Medir por etapas (projetista, CEDOC…)']);
      if (!etapa(t)) itens.push(['ligar', 'Trazer o % do cronograma de outro quadro']);
    }
    if (raiz.querySelector(`[data-acao="conversa"][data-id="${CSS.escape(t.id)}"]`)) itens.push(['contar', 'Escrever uma atualização']);
    return itens.map(([id, nome]) => `<button type="button" class="qd-link" data-op="${id}" data-f="${id}">${nome}</button>`).join('');
  }
  /** As tarefas em aberto da visualização, na ordem da tela: é por elas que "Próxima" passa. */
  function fila() {
    const ids = [...new Set([...raiz.querySelectorAll('.qd-tabela tr[data-id]')].map((tr) => tr.dataset.id))];
    return ids.filter((id) => { const t = tarefa(id); return t && (id === aberto?.id || (!fechada(t) && ctx.passa(t))); });
  }
  function topo(t) {
    const ids = fila(), i = ids.indexOf(t.id), pai = etapa(t) ? tarefa(t.pai) : null, raizDe = (x) => (x?.pai ? raizDe(tarefa(x.pai)) : x);
    const chave = api.colunas().find((c) => c.chave), codigo = chave && raizDe(t)?.campos?.[chave.id];
    const acima = [codigo && `${chave.nome} ${codigo}`, pai && pai !== raizDe(t) ? `${raizDe(t).nome} › ${pai.nome}` : pai?.nome].filter(Boolean).join(' · ');
    const seta = (d, nome, icone) => `<button type="button" class="qd-ibtn" data-op="ir" data-v="${d}" data-f="ir:${d}" aria-label="${nome}" title="${nome}"${ids[i + d] ? '' : ' disabled'}>${icone}</button>`;
    return `<div class="an-topo__nome">${acima ? `<small>${esc(acima)}</small>` : ''}<strong>${esc(t.nome)}</strong></div>
      ${i >= 0 && ids.length > 1 ? `<div class="an-topo__ir" role="group" aria-label="Passar pelas tarefas"><span>${i + 1} de ${ids.length}</span>${seta(-1, 'Tarefa anterior', '‹')}${seta(1, 'Próxima tarefa', '›')}</div>` : ''}
      <button type="button" class="qd-ibtn" data-op="fechar" data-f="fechar" aria-label="Fechar" title="Fechar">×</button>
      <style>#quadro .qd-tabela tr[data-id="${CSS.escape(t.id)}"] > * { box-shadow: inset 0 2px var(--c-primary), inset 0 -2px var(--c-primary); }</style>`;
  }
  const PARTES = { topo, resumo, datas, motivo, pronto, pe };

  // ---------------------------------------------------------------- janela
  function repintar() {
    if (!aberto) return;
    const { el, id } = aberto, t = tarefa(id);
    if (!el.isConnected) { aberto = null; return; }
    if (!t) return fecharPop(false);
    if (aberto.esperando && aberto.esperando !== plano.estado.dados) aberto.esperando = null;
    const ativo = document.activeElement, foco = el.contains(ativo) ? ativo.dataset.f : '';
    for (const [nome, montar] of Object.entries(PARTES)) {
      const no = el.querySelector(`[data-parte="${nome}"]`), html = montar(t);
      if (aberto.html[nome] === html) continue;
      if (no.contains(ativo) && ativo.matches('input')) {
        // quem está digitando não perde o campo: só os vizinhos se atualizam
        const novo = document.createElement('div');
        novo.innerHTML = html;
        for (const campo of novo.querySelectorAll('input[data-f]')) {
          const atual = no.querySelector(`[data-f="${CSS.escape(campo.dataset.f)}"]`);
          if (atual && atual !== ativo) atual.value = campo.value;
          atual?.closest('label')?.classList.toggle('is-falta', !!campo.closest('.is-falta'));
        }
        const nota = no.querySelector('[data-nota]'), nova = novo.querySelector('[data-nota]');
        if (nota && nova) { nota.textContent = nova.textContent; nota.className = nova.className; }
        aberto.html[nome] = '';
        continue;
      }
      no.innerHTML = aberto.html[nome] = html;
    }
    if (foco && !el.contains(document.activeElement)) (el.querySelector(`[data-f="${CSS.escape(foco)}"]:not(:disabled)`) || el).focus({ preventScroll: true });
  }
  function trocar(id) {
    aberto.id = id;
    Object.assign(aberto, { rascunho: {}, erro: '', motivo: false, esperando: null, todas: undefined });
    aberto.el.setAttribute('aria-label', `Andamento de ${tarefa(id).nome}`);
    repintar();
    aberto.el.querySelector('.an-corpo').scrollTop = 0;
    raiz.querySelector(`.qd-tabela tr[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
    anunciar(tarefa(id).nome);
  }
  /** Botão da tabela que representa a tarefa agora: a janela pode ter passado para outra, e a tela foi redesenhada. */
  const gatilho = (t, b) => ['avanco', 'desvio', 'previsto'].map((tipo) => api.colunas().find((c) => c.tipo === tipo)?.id)
    .map((id) => id && raiz.querySelector(`button[data-k="${CSS.escape(`campo:${id}:${t.id}`)}"]`)).find(Boolean)
    || (b.isConnected ? b : raiz.querySelector(`[data-k="${CSS.escape(b.dataset.k)}"]`) || raiz);
  function abrir(b, t) {
    const el = abrirPop(b, {
      tipo: 'dialog', rotulo: `Andamento de ${t.nome}`, classe: 'an-janela', focar: '[data-f="fechar"]',
      html: `<header class="an-topo" data-parte="topo"><button type="button" data-f="fechar"></button></header>
        <div class="an-corpo"><section data-parte="resumo" aria-live="polite"></section><section data-parte="datas"></section><section data-parte="motivo"></section><section data-parte="pronto"></section><footer data-parte="pe"></footer></div>`,
      aoAcao: (op, x) => {
        const atual = tarefa(aberto.id);
        if (!atual) return;
        if (op === 'fechar') return fecharPop(true);
        if (op === 'ir') { const ids = fila(); return trocar(ids[ids.indexOf(aberto.id) + Number(x.dataset.v)]); }
        if (op === 'passo') return mudarAvanco(x.dataset.t, x.dataset.v === 'andamento' ? 'andamento' : Number(x.dataset.v));
        if (op === 'motivo') return informarMotivo(x.dataset.v);
        if (op === 'todas') { aberto.todas = !(aberto.todas ?? ctx.podePlanejar); return repintar(); }
        if (op === 'limpar') { delete atual.avanco; return gravar(`${atual.nome}: sem % informado.`); }
        if (op === 'ligar') return api.ligarAvanco(gatilho(atual, b), atual);
        if (op === 'etapas') return api.etapas.criar(gatilho(atual, b), atual);
        fecharPop(false);
        if (op === 'contar') return raiz.querySelector(`[data-acao="conversa"][data-id="${CSS.escape(atual.id)}"]`)?.click();
        ctx.ui.expandidos.add(atual.id);
        render({ foco: `sub:${atual.id}` });
      },
    });
    aberto = { id: t.id, el, html: {}, rascunho: {}, erro: '', motivo: false, esperando: null, todas: undefined };
    repintar();
    el.addEventListener('change', (e) => {
      if (e.target.type === 'date') mudarData(e.target.name, e.target.value);
      else if (e.target.dataset.pct && e.target.value !== '') mudarAvanco(e.target.dataset.pct, Number(e.target.value));
    });
    el.addEventListener('focusout', () => setTimeout(() => { if (aberto?.el === el && Object.values(aberto.html).includes('')) repintar(); }, 0));
    // começa pelo que falta: a primeira data vazia ou a situação atual
    (el.querySelector('.is-falta input') || el.querySelector('[data-parte="pronto"] [aria-pressed="true"]') || el).focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- faixa da aba de cada pessoa
  /** Na visualização "minhas tarefas": quantas estão em aberto, quais pedem atenção e por onde começar. */
  function faixaMinha() {
    if (conta.edita === 'nao' || !plano.estado.dados || !api.colunas().some((c) => c.tipo === 'desvio' || c.tipo === 'previsto')) return '';
    const minhas = dados().tarefas.filter((t) => !fechada(t) && ctx.passa(t));
    if (!minhas.length) return '';
    const falta = minhas.filter(incompleta), abaixo = minhas.filter((t) => { const d = desvioDe(t); return d !== null && d <= -5; });
    const alvo = falta[0] || abaixo[0] || minhas[0], total = (lista, texto, classe = '') => (lista.length ? `<span class="${classe}"><b>${lista.length}</b> ${texto}</span>` : '');
    return `<div class="an-minha">${total(minhas, 'em aberto')}${total(abaixo, 'abaixo do previsto', 'is-abaixo')}${total(falta, 'sem data ou sem %', 'is-falta')}
      <button type="button" class="qd-btn qd-btn--primario" data-mod="andamento" data-tarefa="${esc(alvo.id)}" data-k="andamento" aria-haspopup="dialog">${falta.length ? 'Preencher o que falta' : 'Atualizar andamento'}</button></div>`;
  }
  return { abrir, celula, desvioDe, faixa, FAIXAS, sinal, faixaMinha, repintar };
};
