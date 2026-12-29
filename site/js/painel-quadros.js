/* Painel com vários quadros: a aba guarda só os ids (aba.quadros) e as tarefas vêm da versão atual de cada quadro
   (orbita/conexoes.py). Status e colunas se encontram pelo nome, porque cada quadro tem as próprias etiquetas. */
window.criarPainelQuadros = function (ctx) {
  'use strict';
  const { dados, aba, esc, ico, ST, ui, normalizar } = ctx;
  const painel = document.getElementById('qd-compartilhado');
  const X = window.orbitaColunas;
  const outros = ctx.quadros || [];
  const disponivel = !!painel?.dataset.painelQuadros && outros.length > 0;
  const MAX_LISTA = 30;
  let remoto = {}, chave = '', erro = false, versao = 0, timer = 0;

  const escolhidos = () => (disponivel && aba().tipo === 'painel' ? (aba().quadros || []).filter((id) => outros.some((q) => q.id === id)) : []);
  const varios = () => escolhidos().length > 0;
  async function carregar() {
    const ids = escolhidos();
    if (!ids.length || document.hidden) return;
    const pedida = ids.join(','), atual = ++versao;
    try {
      const { quadros } = await window.orbita.pedir(`${painel.dataset.painelQuadros}?quadros=${pedida}`);
      if (atual !== versao) return;
      const igual = pedida === chave && !erro && JSON.stringify(quadros) === JSON.stringify(remoto);
      [remoto, chave, erro] = [quadros, pedida, false];
      if (!igual) ctx.agendarRender();
    } catch {
      if (atual !== versao || erro) return;
      erro = true;
      ctx.agendarRender();
    }
  }
  /** Chamado a cada desenho do painel: busca quando a lista de quadros mudou. */
  function conferir() {
    const pedida = escolhidos().join(',');
    if (!pedida || pedida === chave || timer) return;
    timer = setTimeout(() => { timer = 0; carregar(); }, 0);
  }
  if (disponivel) {
    setInterval(carregar, 60000);
    document.addEventListener('visibilitychange', carregar);
  }

  const etiquetasDe = (q) => {
    const c = q.colunas.find((x) => x.id === 'status') || { id: 'status', tipo: 'status', nome: 'Status' };
    return { nome: (t) => ctx.nomeStatus(c, t.campos?.status || t.status), cor: (t) => ctx.corStatus(c, t.campos?.status || t.status) };
  };
  /** A busca, a pessoa e o status da barra valem também para as tarefas dos outros quadros. */
  function passaFora(t, nomeStatus) {
    const donos = t.pessoas?.length ? t.pessoas : [t.pessoa].filter(Boolean);
    if (ui.pessoa === '-' && donos.length) return false;
    if (ui.pessoa && ui.pessoa !== '-' && !donos.includes(ui.pessoa)) return false;
    if (ui.status && normalizar(nomeStatus) !== normalizar(ST[ui.status].rotulo)) return false;
    return !ui.busca.trim() || normalizar(t.nome).includes(normalizar(ui.busca));
  }
  /** Um item por quadro, o atual primeiro: { id, titulo, url, tarefas: [{ t, nome, cor }], colunas }. */
  function fontes(ts) {
    const lista = [{ id: painel?.dataset.quadro || '', titulo: dados().titulo, url: '', colunas: ctx.layout().colunas,
      tarefas: ts.map((t) => { const s = ST[ctx.etiquetaStatus(t)]; return { t, nome: s.rotulo, cor: s.cor }; }) }];
    for (const id of escolhidos()) {
      const q = remoto[id];
      if (!q) continue;
      const e = etiquetasDe(q);
      lista.push({ id, titulo: q.titulo, url: q.url, colunas: q.colunas, grupos: q.grupos, pais: new Set(q.tarefas.map((t) => t.pai).filter(Boolean)), avancos: q.avancos, arquivos: q.arquivos, anexos: q.anexos, tarefas: q.tarefas.map((t) => ({ t, nome: e.nome(t), cor: e.cor(t) })).filter((x) => passaFora(x.t, x.nome)) });
    }
    return lista;
  }
  const tarefasDe = (fs, w) => fs.flatMap((f) => f.tarefas.map((x) => ({ ...x, f }))).filter((x) => !w.status || x.nome === ST[w.status]?.rotulo);
  function porStatus(itens) {
    const mapa = new Map();
    for (const { nome, cor } of itens) {
      const k = normalizar(nome);
      if (!mapa.has(k)) mapa.set(k, { nome, cor, n: 0 });
      mapa.get(k).n++;
    }
    return [...mapa.values()].sort((a, b) => b.n - a.n);
  }
  // ---------------------------------------------------------------- valores das tarefas de outro quadro
  const F = window.orbitaFormulas, SO_LA = 'Esta coluna só é calculada no próprio quadro.';
  const enderecoDe = (f, t, onde = 'campos') => `${f.url}?tarefa=${encodeURIComponent(t.id)}&aba=${onde}`;
  /** Quem tem subitens traz a conta pronta do servidor; a mesma regra do quadro dela. */
  const avancoFora = (f, t) => f.avancos[t.id] ?? (f.pais.has(t.id) ? null : ctx.fora.numero({ id: 'avanco', tipo: 'avanco' }, t));
  const dia = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? { data: d } : null);
  function valorFora(f, id, t, caminho) {
    if (id === 'nome') return t.nome;
    if (id === 'grupo') return f.grupos.find((g) => g.id === t.grupo)?.nome || null;
    const c = f.colunas.find((x) => x.id === id);
    if (!c) throw new F.ErroFormula('A fórmula usa uma coluna que não existe mais.');
    const v = ctx.fora.valor(c, t);
    switch (c.tipo) {
      case 'avanco': return avancoFora(f, t);
      case 'arquivos': return (f.arquivos[t.id] || 0) + (f.anexos[t.id]?.length || 0);
      case 'prazo': case 'semana': case 'conclusao': return dia(v);
      case 'crono': { const [inicio, fim] = v.split('/'); return dia(inicio) ? { inicio, fim: dia(fim) ? fim : inicio } : null; }
      case 'check': return Boolean(v);
      case 'formula': {
        if (caminho.includes(id)) throw new F.ErroFormula('A fórmula depende dela mesma.');
        const r = contaFora(f, c, t, [...caminho, id]);
        if (r.erro) throw new F.ErroFormula(r.erro);
        return r.v;
      }
      default:
        // vínculos, folga, horas apontadas e espelhos dependem do quadro inteiro, que não vem para cá
        if (!ctx.fora.tem(c)) throw new F.ErroFormula(SO_LA);
        return ctx.fora.numero(c, t) ?? (ctx.fora.texto(c, t) || null);
    }
  }
  const contaFora = (f, c, t, caminho = [c.id]) => ctx.calcular(c, t, caminho, (id) => valorFora(f, id, t, caminho));
  function numeroFora(f, c, t) {
    if (c.tipo !== 'formula') return Number(t.campos?.[c.id]) || 0;
    const { v, erro } = contaFora(f, c, t);
    if (erro === SO_LA) f.falhou = true;
    return typeof v === 'number' ? v : 0;
  }

  /** Soma pelo nome da coluna: a escolhida aqui e as de mesmo nome nos outros quadros. */
  function numero(fs, w) {
    const numerica = (c) => c.tipo === 'numero' || c.tipo === 'formula', simples = (c) => c.tipo === 'numero', propria = ctx.layout().colunas;
    const modelo = propria.find((c) => c.id === w.coluna && numerica(c)) || propria.find(simples) || fs.flatMap((f) => f.colunas).find(simples);
    if (!modelo) return null;
    let total = 0, usados = 0, outraUnidade = false;
    for (const f of fs) {
      const c = f.url ? f.colunas.find((x) => numerica(x) && normalizar(x.nome) === normalizar(modelo.nome)) : propria.find((x) => x === modelo) || propria.find((x) => numerica(x) && normalizar(x.nome) === normalizar(modelo.nome));
      if (!c) continue;
      if ((c.unidade || '') !== (modelo.unidade || '')) { outraUnidade = true; continue; }
      usados++;
      for (const { t } of tarefasDe([f], w)) total += (f.url ? numeroFora(f, c, t) : ctx.numeroDe(c, t)) || 0;
    }
    return { modelo, total, usados, outraUnidade, falhou: fs.some((f) => f.falhou) };
  }
  const abertaE = (t, hoje) => !['feito', 'cancelado'].includes(t.status) && !!t.prazo && t.prazo < hoje;
  const nomeDono = (t) => (t.pessoas?.length ? t.pessoas : [t.pessoa]).filter(Boolean).map((id) => ctx.pessoa(id)?.nome).filter(Boolean).join(', ') || 'Sem responsável';
  function atrasadas(itens) {
    const hoje = ctx.hoje(), lista = itens.filter((x) => abertaE(x.t, hoje)).sort((a, b) => a.t.prazo.localeCompare(b.t.prazo));
    if (!lista.length) return '<p class="qm-vazio">Nenhuma tarefa atrasada.</p>';
    const muitos = varios();
    return `<ul class="pq-atrasadas">${lista.slice(0, MAX_LISTA).map(({ t, f }) => {
      const dias = Math.round((new Date(hoje + 'T12:00') - new Date(t.prazo + 'T12:00')) / 864e5);
      const nome = f.url ? `<a href="${esc(enderecoDe(f, t))}">${esc(t.nome)}</a>` : `<button type="button" class="qm-tarefa" data-mod="item" data-id="${esc(t.id)}" data-k="atrasada:${esc(t.id)}">${esc(t.nome)}</button>`;
      return `<li><span>${nome}<small>${esc([muitos ? f.titulo : '', nomeDono(t)].filter(Boolean).join(' · '))}</small></span><b>${dias} ${dias === 1 ? 'dia' : 'dias'}</b></li>`;
    }).join('')}</ul>${lista.length > MAX_LISTA ? `<p class="qm-nota">E mais ${lista.length - MAX_LISTA}.</p>` : ''}`;
  }
  function tabela(fs, w) {
    const hoje = ctx.hoje();
    const linhas = fs.map((f) => {
      const ts = tarefasDe([f], w).map((x) => x.t), escopo = ts.filter((t) => t.status !== 'cancelado'), feitas = escopo.filter((t) => t.status === 'feito').length;
      const pct = escopo.length ? Math.round((100 * feitas) / escopo.length) : 0, tarde = ts.filter((t) => abertaE(t, hoje)).length;
      return `<tr><th scope="row">${f.url ? `<a href="${esc(f.url)}">${esc(f.titulo)}</a>` : `${esc(f.titulo)}<small>este quadro</small>`}</th><td>${escopo.length}</td>
        <td><span class="qm-pan-avanco"><progress max="100" value="${pct}"></progress>${pct}%</span></td><td>${tarde ? `<b class="is-vencida">${tarde}</b>` : '0'}</td><td>${ts.filter((t) => t.status === 'parado').length}</td></tr>`;
    }).join('');
    return `<div class="qi-tabela" data-rolagem-m="quadros:${esc(w.id)}"><table><thead><tr><th scope="col">Quadro</th><th scope="col">Tarefas</th><th scope="col">Concluídas</th><th scope="col">Atrasadas</th><th scope="col">Paradas</th></tr></thead><tbody>${linhas}</tbody></table></div>
      <p class="qm-nota">Canceladas ficam fora da contagem.</p>`;
  }

  /** De onde vêm os números, acima das ferramentas. */
  function origem() {
    if (!disponivel) return '';
    const ids = escolhidos(), faltam = ids.filter((id) => !remoto[id]), nomes = [dados().titulo, ...ids.map((id) => outros.find((q) => q.id === id).documento__titulo)];
    const aviso = !ids.length ? '' : erro ? 'Não foi possível ler os outros quadros. Nova tentativa automática.' : chave !== ids.join(',') ? 'Carregando os outros quadros…' : faltam.length ? 'Um dos quadros não está mais disponível.' : ctx.filtroAtual() ? 'O filtro avançado vale só para as tarefas deste quadro.' : '';
    return `<button type="button" class="qd-btn qd-btn--contorno pq-escolher" data-mod="painel-quadros" data-k="painel-quadros" aria-haspopup="dialog">${ico('tabela')} ${ids.length ? `${ids.length + 1} quadros` : 'Reunir outros quadros'}</button>
      ${ids.length ? `<p class="qm-nota pq-origem">Dados de ${esc(nomes.join(', '))}.</p>` : ''}${aviso ? `<p class="qm-nota pq-origem" role="status">${esc(aviso)}</p>` : ''}`;
  }
  function escolher(b) {
    const marcados = new Set(escolhidos());
    const pop = ctx.abrirPop(b, {
      tipo: 'dialog', rotulo: 'Quadros do painel', classe: 'qm-editor qx-conectar', focar: 'input',
      html: `<form class="qm-form"><strong>Quadros do painel</strong><p class="qm-nota">As ferramentas somam este quadro e os marcados abaixo. Quem abre o painel vê os dados atuais de cada um.</p>
        ${outros.length > 8 ? '<input class="qm-pesquisa" type="search" aria-label="Buscar quadro" placeholder="Buscar quadro" autocomplete="off">' : ''}
        <div class="qx-conectar__lista" role="group" aria-label="Outros quadros">${outros.map((q) => `<label data-busca="${esc(normalizar(q.documento__titulo))}"><input type="checkbox" name="quadro" value="${esc(q.id)}"${marcados.has(q.id) ? ' checked' : ''}><span><b>${esc(q.documento__titulo)}</b></span></label>`).join('')}</div>
        <footer><button type="button" class="qd-btn qd-btn--sutil" data-fechar>Cancelar</button><button class="qd-btn qd-btn--primario">Salvar</button></footer></form>`,
    });
    const form = pop.querySelector('form'), busca = pop.querySelector('.qm-pesquisa');
    pop.querySelector('[data-fechar]').onclick = () => ctx.fecharPop(true);
    if (busca) busca.oninput = () => pop.querySelectorAll('[data-busca]').forEach((x) => { x.hidden = !x.dataset.busca.includes(normalizar(busca.value)); });
    form.onsubmit = (e) => {
      e.preventDefault();
      const ids = new FormData(form).getAll('quadro');
      if (ids.length > 20) return ctx.avisar('Um painel reúne até 20 outros quadros.');
      if (ids.length) aba().quadros = ids; else delete aba().quadros;
      ctx.concluir(b.dataset.k);
    };
  }
  return { disponivel, varios, enderecoDe, avancoFora, fontes, tarefasDe, porStatus, numero, atrasadas, tabela, origem, escolher, conferir, formatar: X.formatarNumero };
};
