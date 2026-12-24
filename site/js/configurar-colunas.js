/* Edição de colunas. Só alteramos o quadro ao confirmar o formulário. */
window.criarConfiguracaoColunas = function (ctx, funcoes) {
  'use strict';
  const { raiz, dados, esc, ico, normalizar, abrirPop, fecharPop, uid, edicao, ui, registrarDesfazer } = ctx;
  const { layout, aba, tipos, unicas, quadros, etiquetas, tagsDe, valor, visivel, concluir, escolha, entrada, escolhasDe } = funcoes;
  const paleta = ['#0073ea', '#00a779', '#fdab3d', '#df2f4a', '#784bd1', '#0086a8', '#ef6a98', '#536178'];
  const padrao = {
    feito: '#00c875', andamento: '#fdab3d', parado: '#df2f4a', nao: '#c4c4c4',
    verificacao: '#5559df', aprovacao: '#9346c9', correcao: '#c4500f', cancelado: '#66707f',
    Urgente: '#333333', Alta: '#482098', Média: '#565bce', Baixa: '#377bc9',
  };
  const hex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  const fixa = (c) => ['status', 'prioridade'].includes(c.tipo);
  const vinculada = (c) => unicas.includes(c.tipo) || ['pessoa', 'status', 'crono', 'prazo'].includes(c.id);
  function contraste(cor) {
    const [r, g, b] = cor.slice(1).match(/../g).map(x => {
      const v = parseInt(x, 16) / 255;
      return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
    });
    return r * .2126 + g * .7152 + b * .0722 > .18 ? '#101425' : '#ffffff';
  }
  function estiloOpcao(c, v) {
    if (!fixa(c) && !c.cores?.length) return { cor: '', texto: '' };
    const i = fixa(c) ? etiquetas(c).findIndex(([id]) => id === v)
      : c.opcoes?.findIndex(x => normalizar(x) === normalizar(v)) ?? -1;
    const cor = hex(c.cores?.[i]) ? c.cores[i] : fixa(c) && hex(padrao[v]) ? padrao[v] : '';
    return { cor, texto: cor ? contraste(cor) : '' };
  }
  function dialogo(b, titulo, corpo, botao, salvar, classe = '') {
    const el = abrirPop(b, {
      tipo: 'dialog', rotulo: titulo, classe: 'qm-editor cfg-col ' + classe, focar: 'input[type=text],select,[data-cancelar]',
      html: `<form class="qm-form"><strong>${esc(titulo)}</strong>${corpo}
        <div class="cfg-erro" role="alert"></div><footer>
        <button type="button" data-cancelar class="qd-btn qd-btn--sutil">Cancelar</button>
        <button type="submit" class="qd-btn qd-btn--primario">${esc(botao)}</button></footer></form>`,
    });
    const form = el.querySelector('form');
    form.querySelector('[data-cancelar]').onclick = () => fecharPop(true);
    form.onsubmit = e => {
      e.preventDefault();
      const erro = salvar(new FormData(form), form);
      if (erro) form.querySelector('[role=alert]').textContent = erro;
    };
    return form;
  }
  function localizar(id, b) {
    const grupo = b.closest('.qd-grupo')?.dataset.grupo;
    concluir();
    const seletor = `[data-mod="coluna"][data-id="${CSS.escape(id)}"]`;
    const alvo = (grupo && raiz.querySelector(`.qd-grupo[data-grupo="${CSS.escape(grupo)}"] ${seletor}`)) || raiz.querySelector(seletor);
    alvo?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    alvo?.focus({ preventScroll: true });
  }
  function configurar(b, c) {
    const tarefa = c.id === 'nome';
    const largura = tarefa ? aba().largura_tarefa : c.largura;
    const fundo = hex(c.cor) ? c.cor : '#0073ea';
    const form = dialogo(b, 'Configurar coluna', entrada('Nome', 'nome', c.nome, 'text', 'required maxlength="80"') +
      entrada('Largura em pixels', 'largura', largura || '', 'number', `placeholder="Automática" ${tarefa ? 'min="160" max="900"' : 'min="60" max="800"'}`) +
      (tarefa ? '<p class="qm-nota">O nome e a largura da primeira coluna valem para esta visualização.</p>' :
        `<div class="cfg-cor"><label><input type="checkbox" name="destacar" ${c.cor ? 'checked' : ''}> Destacar cabeçalho</label>
          <input type="color" name="cor" aria-label="Cor do cabeçalho" value="${fundo}"></div>`),
      'Salvar', f => {
        const nome = f.get('nome').trim();
        if (!nome) return 'Informe um nome.';
        const obj = tarefa ? aba() : c;
        obj[tarefa ? 'nome_tarefa' : 'nome'] = nome;
        const k = tarefa ? 'largura_tarefa' : 'largura';
        if (f.get('largura')) obj[k] = Number(f.get('largura')); else delete obj[k];
        if (!tarefa) {
          if (f.has('destacar')) c.cor = f.get('cor'); else delete c.cor;
        }
        concluir(b.dataset.k);
      });
    if (!tarefa) form.elements.cor.oninput = () => { form.elements.destacar.checked = true; };
  }
  function editarOpcoes(b, c) {
    const bloqueada = fixa(c), tags = c.tipo === 'tags';
    const originais = bloqueada ? etiquetas({ tipo: c.tipo }) : [];
    const antigas = bloqueada ? etiquetas(c) : (c.opcoes || []).map(n => [n, n]);
    const valores = t => tags ? tagsDe(valor(c, t)) : [valor(c, t)].filter(Boolean);
    const usadas = new Map();
    if (!bloqueada) {
      for (const t of dados().tarefas) for (const v of valores(t)) {
        const k = normalizar(v);
        usadas.set(k, (usadas.get(k) || 0) + 1);
        if (tags && antigas.length < 80 && v.length <= 80 && !antigas.some(([n]) => normalizar(n) === k)) antigas.push([v, v]);
      }
    }
    const linha = ([id, nome], i) => {
      const cor = estiloOpcao(c, id).cor || paleta[i % paleta.length];
      const n = usadas.get(normalizar(id)) || 0;
      return `<div class="cfg-item" data-i="${i}">
        <input type="color" value="${cor}" aria-label="Cor de ${esc(nome || 'nova opção')}">
        <input type="text" maxlength="80" required value="${esc(nome)}" aria-label="Opção ${i + 1}" placeholder="Nova opção">
        ${bloqueada ? `<small title="Função original">${esc(originais[i][1])}</small>` :
          `<button type="button" data-subir class="qd-ibtn" aria-label="Subir opção" title="Subir opção">${ico('subir')}</button>
          <button type="button" data-retirar class="qd-ibtn" aria-label="Remover ${esc(nome)}" title="${n ? 'Limpar em ' + n + ' linha(s)' : 'Remover opção'}">${ico('fechar')}</button>`}</div>`;
    };
    const nota = bloqueada ? 'Edite os nomes e as cores. Cada etapa mantém sua função no quadro.' :
      'Ao renomear, as linhas e os filtros acompanham a mudança.';
    const form = dialogo(b, 'Opções e cores · ' + c.nome,
      `<p class="qm-nota">${nota}</p><div class="cfg-itens">${antigas.map(linha).join('')}</div>
      ${bloqueada ? '' : '<button type="button" data-adicionar class="qd-btn qd-btn--sutil">+ Adicionar opção</button><div data-aviso></div>'}`,
      'Salvar', () => {
        const itens = [...form.querySelectorAll('.cfg-item')];
        const opcoes = itens.map(x => x.querySelector('[type=text]').value.trim());
        if (opcoes.some(n => !n)) return 'Preencha o nome de cada opção.';
        if (tags && opcoes.some(n => /[,;]/.test(n))) return 'Use uma tag por campo, sem vírgula ou ponto e vírgula.';
        if (new Set(opcoes.map(normalizar)).size !== opcoes.length) return 'Use nomes diferentes para cada opção.';
        if (!bloqueada) {
          const trocas = new Map(antigas.map(([id]) => [normalizar(id), '']));
          itens.forEach((x, i) => {
            const antiga = antigas[Number(x.dataset.i)];
            if (antiga) trocas.set(normalizar(antiga[0]), opcoes[i]);
          });
          const mudar = v => trocas.get(normalizar(v)) ?? v;
          const alteracoes = [];
          for (const t of dados().tarefas) {
            const atual = valor(c, t);
            if (!atual) continue;
            const v = tags ? tagsDe(valores(t).map(mudar).filter(Boolean).join(', ')).join(', ') : mudar(atual);
            if (v.length > 4000) return 'A alteração excede o limite de 4.000 caracteres em uma célula.';
            if (v !== atual) alteracoes.push([t, v]);
          }
          for (const [t, v] of alteracoes) {
            if (v) t.campos[c.id] = v; else delete t.campos[c.id];
          }
          for (const r of ui.avancado?.regras || []) {
            if (r.campo === c.id && r.valor) r.valor = mudar(r.valor);
          }
          for (const a of layout().abas) if (a.filtros?.[c.id]) {
            const filtro = escolhasDe(a.filtros[c.id]).map(v => v.startsWith('valor:') ? 'valor:' + mudar(v.slice(6)) : v)
              .filter(v => v !== 'valor:').join('\n');
            if (filtro) a.filtros[c.id] = filtro; else delete a.filtros[c.id];
          }
        }
        c.opcoes = opcoes;
        c.cores = itens.map(x => x.querySelector('[type=color]').value);
        concluir(b.dataset.k);
      }, 'cfg-opcoes');
    const lista = form.querySelector('.cfg-itens');
    if (bloqueada) return;
    const adicionar = form.querySelector('[data-adicionar]');
    const atualizar = () => {
      adicionar.disabled = lista.childElementCount >= 80;
      const presentes = new Set([...lista.children].map(x => +x.dataset.i));
      const n = antigas.reduce((s, [id], i) => s + (presentes.has(i) ? 0 : usadas.get(normalizar(id)) || 0), 0);
      form.querySelector('[data-aviso]').innerHTML = n ? `<label><input type="checkbox" required> Confirmo a remoção de ${n} valor(es) nas tarefas.</label>` : '';
    };
    let proxima = antigas.length;
    adicionar.onclick = () => {
      lista.insertAdjacentHTML('beforeend', linha(['', ''], proxima++));
      lista.lastElementChild.querySelector('[type=text]').focus();
      atualizar();
    };
    lista.onclick = e => {
      if (e.target.closest('[data-subir]')) {
        const item = e.target.closest('.cfg-item');
        if (item.previousElementSibling) lista.insertBefore(item, item.previousElementSibling);
        item.querySelector('[type=text]').focus();
        return;
      }
      const botao = e.target.closest('[data-retirar]');
      if (botao) { botao.closest('.cfg-item').remove(); atualizar(); }
    };
    atualizar();
  }
  function mover(b, c) {
    const lista = layout().colunas, opcoes = lista.filter(x => x !== c);
    const lugares = [['inicio', 'Início do quadro'], ...opcoes.map((x, i) =>
      [String(i), `Depois de ${x.nome}${visivel(x) ? '' : ' (oculta)'}`]), ['fim', 'Fim do quadro']];
    dialogo(b, 'Mover · ' + c.nome, escolha('Posição', 'posicao', lugares, lista.indexOf(c) ? String(lista.indexOf(c) - 1) : 'inicio'),
      'Mover', f => {
        const pos = f.get('posicao');
        if (!pos) return 'Escolha uma posição.';
        lista.splice(lista.indexOf(c), 1);
        lista.splice(pos === 'fim' ? lista.length : pos === 'inicio' ? 0 : Number(pos) + 1, 0, c);
        localizar(c.id, b);
      });
  }
  function duplicar(b, c) {
    const lista = layout().colunas;
    if (lista.length >= 80) return ctx.avisar('O limite é de 80 colunas por quadro.');
    const retrato = unicas.includes(c.tipo) || c.plano || c.id === 'nome';
    let titulo = c.nome.slice(0, 72) + ' (cópia)';
    for (let n = 2; lista.some(x => x.nome === titulo); n++) titulo = c.nome.slice(0, 68) + ' (cópia ' + n + ')';
    const opcoes = retrato ? '<p class="qm-nota">A cópia registra em texto o que aparece agora. Arquivos, vínculos e cálculos permanecem na origem.</p>' :
      c.tipo === 'formula' || c.tipo === 'info' ? '<p class="qm-nota">A cópia usará a mesma fonte de dados.</p>' :
        '<label><input type="checkbox" name="valores" checked> Copiar os valores das tarefas</label>';
    dialogo(b, 'Duplicar coluna', entrada('Nome da cópia', 'nome', titulo, 'text', 'required maxlength="80"') + opcoes +
      (c.id === 'pessoa' ? '<p class="qm-nota">A cópia usa o primeiro responsável de cada tarefa.</p>' : ''), 'Duplicar', f => {
      const nome = f.get('nome').trim();
      if (!nome) return 'Informe um nome.';
      const copia = { ...(retrato ? { tipo: 'texto' } : structuredClone(c)), id: uid('c'), nome };
      delete copia.chave;
      delete copia.oculta;
      const valores = [];
      if (retrato || f.has('valores')) for (const t of dados().tarefas) {
        const v = retrato ? edicao().textoCelula(c, t) : c.id === 'crono' ? [t.inicio, t.fim].filter(Boolean).join('/')
          : vinculada(c) ? t[c.id] : valor(c, t);
        if (v?.length > 4000) return 'Um dos valores excede 4.000 caracteres.';
        if (v) valores.push([t, v]);
      }
      lista.splice(c.plano ? lista.length : lista.indexOf(c) + 1, 0, copia);
      for (const [t, v] of valores) (t.campos ||= {})[copia.id] = v;
      localizar(copia.id, b);
      registrarDesfazer({
        manter: true, msg: `Coluna “${c.nome}” duplicada.`,
        desfazer() {
          const atuais = layout().colunas, i = atuais.findIndex(x => x.id === copia.id);
          if (i >= 0) atuais.splice(i, 1);
          for (const t of dados().tarefas) if (t.campos) delete t.campos[copia.id];
          return { msg: 'cópia da coluna retirada' };
        },
      });
    });
  }
  function dependencias(c) {
    const formulas = layout().colunas.filter(x => x.tipo === 'formula' && x.formula?.split(' ').includes(c.id));
    const paineis = layout().abas.filter(a => a.widgets?.some(w => w.coluna === c.id) || a.data?.split(':')[0] === c.id);
    const nomes = [...formulas, ...paineis].map(x => x.nome);
    return nomes.length ? `Confira as referências em ${nomes.join(', ')}. Elas deixarão de receber estes valores.` : '';
  }
  function excluir(b, c, confirmar) {
    const n = dados().tarefas.filter(t => valor(c, t)).length;
    const aviso = vinculada(c) ? 'Os dados das tarefas e os arquivos permanecem disponíveis ao adicionar a coluna novamente.'
      : n ? `Isso removerá os valores de ${n} tarefa(s) em todo o quadro.` : 'A coluna sairá de todas as visualizações do quadro.';
    dialogo(b, 'Excluir “' + c.nome + '”?', `<p>${aviso}</p><p class="cfg-erro">${esc(dependencias(c))}</p>`,
      'Excluir coluna', () => { confirmar(); }, 'cfg-perigo');
  }
  function alterarTipo(b, c) {
    const lista = layout().colunas;
    const opcoes = Object.entries(tipos).filter(([id]) => id !== c.tipo && !unicas.includes(id)
      && (id !== 'quadro' || quadros.length)).map(([id, [nome]]) => [id, nome]);
    const form = dialogo(b, 'Alterar tipo · ' + c.nome,
      escolha('De ' + tipos[c.tipo][0] + ' para', 'tipo', opcoes) +
      '<div data-previa class="cfg-previa"></div><label data-backup hidden><input type="checkbox" name="backup"> Manter a coluna original ao lado</label>',
      'Alterar tipo', () => {
        if (!preparar()) return;
        const { nova, valores } = plano;
        const manter = form.elements.backup.checked;
        if (manter) {
          nova.id = uid('c');
          nova.nome = c.nome.slice(0, 55) + ' (' + tipos[nova.tipo][0] + ')';
          lista.splice(lista.indexOf(c) + 1, 0, nova);
        } else {
          lista.splice(lista.indexOf(c), 1, nova);
          for (const a of layout().abas) {
            if (a.filtros) delete a.filtros[c.id];
            if (a.agrupar === c.id) a.agrupar = nova.id;
            if (a.ordenar === c.id) a.ordenar = nova.id;
            for (const ordem of a.ordens || []) if (ordem.coluna === c.id) ordem.coluna = nova.id;
            if (a.ocultas) a.ocultas = a.ocultas.map(id => id === c.id ? nova.id : id);
            if (a.data?.split(':')[0] === c.id) delete a.data;
            for (const w of a.widgets || []) if (w.coluna === c.id) delete w.coluna;
          }
          if (ui.avancado?.regras.some(r => r.campo === c.id)) ui.avancado = null;
        }
        for (const [t, v] of valores) {
          if (v) (t.campos ||= {})[nova.id] = v;
          else if (t.campos) delete t.campos[nova.id];
        }
        localizar(nova.id, b);
      });
    let plano;
    function preparar() {
      const tipo = form.elements.tipo.value;
      const previa = form.querySelector('[data-previa]'), backup = form.elements.backup;
      const aplicar = form.querySelector('[type=submit]');
      aplicar.disabled = true;
      form.querySelector('[data-backup]').hidden = !tipo;
      previa.textContent = '';
      if (!tipo) return false;
      const nova = { id: vinculada(c) ? uid('c') : c.id, tipo, nome: c.nome };
      if (c.cor) nova.cor = c.cor;
      if (c.largura) nova.largura = c.largura;
      if (tipo === 'lista') nova.opcoes = [];
      const valores = [], falhas = [];
      const calculada = ['formula', 'info'].includes(tipo);
      let total = 0;
      for (const t of dados().tarefas) {
        const texto = edicao().textoCelula(c, t);
        const teste = {};
        if (texto) {
          total++;
          const erro = calculada ? 'a nova coluna tem valores calculados' : texto.length > 4000 || (tipo === 'lista' && texto.length > 80) ? 'valor muito longo'
            : edicao().aplicarTexto(nova, teste, texto);
          if (erro) falhas.push(t.nome + ' · ' + erro);
        }
        valores.push([t, teste.campos?.[nova.id] || '']);
      }
      plano = { nova, valores };
      const aviso = dependencias(c);
      backup.disabled = falhas.length > 0;
      if (backup.disabled) backup.checked = true;
      const limite = backup.checked && lista.length >= 80;
      previa.innerHTML = `<b>${total - falhas.length} de ${total} valores compatíveis</b>
        ${calculada ? '<p>A nova coluna usa dados do quadro. Os valores originais preenchidos ficam preservados na origem.</p>' : falhas.length ? `<p>${falhas.length} célula(s) ficarão vazias na nova coluna. A original será preservada.</p><small>${esc(falhas[0])}</small>` : ''}
        ${!backup.checked && vinculada(c) ? '<p>A coluna convertida ficará independente dos dados originais da tarefa.</p>' : ''}
        ${!backup.checked && c.chave ? '<p>Esta coluna deixará de ser o código de importação.</p>' : ''}
        ${!backup.checked && aviso ? `<p>${esc(aviso)}</p>` : ''}
        ${limite ? '<p>O quadro já tem 80 colunas. Libere espaço para a cópia.</p>' : ''}`;
      aplicar.disabled = limite;
      aplicar.textContent = backup.checked ? 'Criar cópia' : 'Alterar tipo';
      return !limite;
    }
    form.elements.tipo.onchange = () => { form.elements.backup.checked = false; preparar(); };
    form.elements.backup.onchange = preparar;
    preparar();
  }
  return { estiloOpcao, configurar, editarOpcoes, mover, duplicar, excluir, alterarTipo, hex };
};
