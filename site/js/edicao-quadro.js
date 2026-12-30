/* Preencher o quadro como numa planilha: digitar sobre a célula, Tab, copiar, colar, apagar e a lista de atalhos. */
(() => {
  'use strict';

  const pad = (n) => String(n).padStart(2, '0');
  const isoDe = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const dataBR = (s) => (s ? s.split('-').reverse().join('/') : '');

  /** "5/3", "05/03/26", "2026-03-05", "hoje" → AAAA-MM-DD; '' continua vazio e o que não é data volta null. */
  window.lerDataBR = function (texto, agora = new Date()) {
    const s = String(texto ?? '').trim().toLowerCase();
    if (!s) return '';
    const salto = { hoje: 0, amanhã: 1, amanha: 1, ontem: -1 }[s];
    if (salto !== undefined) return isoDe(new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() + salto));
    let ano, mes, dia;
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[t ].*)?$/.exec(s);
    if (m) [ano, mes, dia] = m.slice(1).map(Number);
    else {
      m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?(?: .*)?$/.exec(s);
      if (!m) return null;
      [dia, mes, ano] = [Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : agora.getFullYear()];
      if (ano < 100) ano += 2000;
    }
    const d = new Date(ano, mes - 1, dia);
    return ano >= 1900 && d.getFullYear() === ano && d.getMonth() === mes - 1 && d.getDate() === dia ? isoDe(d) : null;
  };
  /** "01/02/2026 - 10/02/2026" → [início, fim]; uma data só vale para as duas pontas. */
  window.lerPeriodoBR = function (texto) {
    const partes = String(texto ?? '').match(/\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?/g) || [texto];
    if (partes.length > 2) return null;
    const [a, f = a] = partes.map((p) => window.lerDataBR(p));
    return a === null || f === null ? null : [a, f];
  };
  /** Texto copiado de uma planilha (tabulações e quebras de linha, com aspas quando a célula tem quebra) → matriz. */
  window.lerTabelaColada = function (texto) {
    const s = String(texto ?? '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    const linhas = [[]], entreAspas = /"((?:[^"]|"")*)"(?=[\t\n]|$)/y;
    for (let i = 0; i <= s.length; ) {
      let valor;
      entreAspas.lastIndex = i;
      const m = s[i] === '"' && entreAspas.exec(s);
      if (m) {
        valor = m[1].replaceAll('""', '"');
        i += m[0].length;
      } else {
        const fim = s.slice(i).search(/[\t\n]/);
        valor = fim < 0 ? s.slice(i) : s.slice(i, i + fim);
        i += valor.length;
      }
      linhas[linhas.length - 1].push(valor);
      if (i >= s.length) break;
      if (s[i] === '\n') linhas.push([]);
      i += 1;
    }
    return linhas;
  };

  window.criarEdicaoQuadro = function (ctx) {
    const {
      raiz, dados, ui, modulos, ST, CARGOS, tarefa, pessoa, grupo, normalizar, plural, responsaveis, definirResponsaveis,
      aplicarStatus, encerrada, ehMarco, datasDosSubitens, podePlanejar, hoje, porChave, focavelDa, ordemColunas, selecionadas,
      salvar, render, agendarRender, anunciar, avisar, registrarDesfazer, popAberto, editarNome, novaTarefaBase, inserirNoFimDoGrupo,
      garantirVisivel, desenharLinha, MAX_NOME, MAX_RESPONSAVEIS,
    } = ctx;
    const NOME = { id: 'nome', tipo: 'nome', nome: 'Tarefa' };
    const MAX_CELULAS = 2000, MAX_NOVAS = 500;
    const CELULA = '.qd-tabela tbody tr[data-id] > :is(td, th)';

    /* -------------------------------------------------------- valor em texto */
    /** O que a célula mostra, em texto simples (dd/mm/aaaa e vírgula decimal); '' = vazia. */
    function textoCelula(c, t) {
      switch (c.id) {
        case 'nome': return t.nome;
        case 'pessoa': return responsaveis(t).map((id) => pessoa(id)?.nome).filter(Boolean).join(', ');
        case 'status': return ST[t.campos?.status || t.status].rotulo;
        case 'crono': return !t.inicio ? '' : t.inicio === t.fim ? dataBR(t.fim) : `${dataBR(t.inicio)} - ${dataBR(t.fim)}`;
        case 'prazo': return dataBR(t.prazo);
        case 'cargo': return CARGOS[t.cargo] || '';
        case 'dias': return ehMarco(t) ? '0' : String(t.dias || '');
        default: return modulos.textoCelula(c, t);
      }
    }
    /** Escreve um texto na célula. Devolve '' ou o motivo da recusa: nada inválido chega a ser salvo. */
    function aplicarTexto(c, t, bruto) {
      const texto = String(bruto ?? '').replace(/\s+/g, ' ').trim();
      if (modulos.travada(c)) return `a coluna “${c.nome}” só é alterada por pessoas escolhidas pelo planejamento`;
      const guardar = (v) => {
        if (v || t.campos?.[c.id]) (t.campos ||= {})[c.id] = v;
        return '';
      };
      const escolher = (itens, motivo) => {
        const achado = texto && itens.find(([, nome]) => normalizar(nome) === normalizar(texto));
        return texto && !achado ? motivo : guardar(achado ? achado[0] : '');
      };
      const numero = window.lerNumeroBR(texto);
      switch (c.id) {
        case 'nome':
          if (!texto) return 'o nome não pode ficar vazio';
          t.nome = texto.slice(0, MAX_NOME);
          return '';
        case 'pessoa': {
          if (!podePlanejar) return 'os responsáveis são definidos pelo planejamento';
          const ids = texto.split(/[,;]/).filter((n) => n.trim())
            .map((n) => dados().pessoas.find((p) => normalizar(p.nome) === normalizar(n))?.id);
          if (ids.includes(undefined)) return 'pessoa não encontrada na equipe';
          if (new Set(ids).size > MAX_RESPONSAVEIS) return `use até ${MAX_RESPONSAVEIS} responsáveis`;
          definirResponsaveis(t, [...new Set(ids)]);
          return '';
        }
        case 'status': {
          const achado = texto ? Object.values(ST).find((s) => normalizar(s.rotulo) === normalizar(texto)) : ST.nao;
          if (!achado) return 'status não reconhecido';
          if (achado.id !== (t.campos?.status || t.status)) aplicarStatus(t, achado.id);
          return '';
        }
        case 'crono': {
          if (datasDosSubitens(t)) return 'as datas desta tarefa vêm dos subitens';
          const datas = window.lerPeriodoBR(texto);
          if (!datas) return 'data não reconhecida';
          if (datas[0] > datas[1]) return 'o término é anterior ao início';
          if (ehMarco(t) && datas[0] !== datas[1]) return 'marco tem uma data só';
          [t.inicio, t.fim] = datas;
          return '';
        }
        case 'prazo': {
          const d = window.lerDataBR(texto);
          if (d === null) return 'data não reconhecida';
          t.prazo = d;
          return '';
        }
        case 'cargo':
        case 'dias': return 'cargo e duração são definidos em Planejar etapas';
        default:
      }
      switch (c.tipo) {
        case 'avanco':
          if (modulos.temSubitens(t)) return 'o avanço desta tarefa vem dos subitens';
          if (encerrada(t)) return 'o avanço é definido pelo status';
          if (modulos.ligadoDe(t)) return 'o avanço vem do cronograma de outro quadro';
          if (numero === '') delete t.avanco;
          else if (numero === null || !/^\d+$/.test(numero) || Number(numero) > 100) return 'use um número inteiro de 0 a 100';
          else t.avanco = Number(numero);
          return '';
        case 'peso':
        case 'hh':
          if (!podePlanejar) return 'peso e horas planejadas são definidos pelo planejamento';
          if (c.tipo === 'hh' && modulos.temSubitens(t)) return 'as horas desta tarefa são a soma dos subitens';
          if (c.tipo === 'hh' && ehMarco(t)) return 'marco não tem horas planejadas';
          if (numero === '') delete t[c.tipo];
          else if (numero === null || !(Number(numero) > 0 && Number(numero) <= 100000)) return 'use um número maior que zero';
          else t[c.tipo] = Number(numero);
          return '';
        case 'conclusao': {
          if (t.status !== 'feito') return 'só tarefas concluídas têm data de conclusão';
          const d = window.lerDataBR(texto);
          if (d === null) return 'data não reconhecida';
          if (d > hoje()) return 'a data de conclusão não pode ficar no futuro';
          if (d) t.conclusao = d;
          else delete t.conclusao;
          return '';
        }
        case 'numero': return numero === null ? 'não é um número' : guardar(numero);
        case 'prazo': {
          const d = window.lerDataBR(texto);
          return d === null ? 'data não reconhecida' : guardar(d);
        }
        case 'crono': {
          const datas = window.lerPeriodoBR(texto);
          if (!datas) return 'data não reconhecida';
          if (datas[0] > datas[1]) return 'o término é anterior ao início';
          return guardar(datas[0] ? datas.join('/') : '');
        }
        case 'check': {
          const v = normalizar(texto);
          if (['', 'nao', 'n', '0', 'falso', 'false', '☐'].includes(v)) return guardar('');
          return ['sim', 's', 'x', '1', 'ok', 'verdadeiro', 'true', '✓', '☑'].includes(v) ? guardar('sim') : 'use sim ou não';
        }
        case 'status':
        case 'prioridade': return escolher(modulos.etiquetas(c), 'etiqueta não reconhecida');
        case 'pessoa': return escolher(dados().pessoas.map((p) => [p.id, p.nome]), 'pessoa não encontrada na equipe');
        case 'quadro': return escolher(modulos.quadros, 'quadro não encontrado');
        case 'lista': {
          const nova = texto.slice(0, 80);
          const igual = (c.opcoes ||= []).find((o) => normalizar(o) === normalizar(nova));
          if (nova && !igual && c.opcoes.length >= 80) return 'a lista já tem 80 opções';
          if (nova && !igual) c.opcoes.push(nova);
          return guardar(igual || nova);
        }
        case 'link': {
          const url = modulos.linkValido(texto);
          return url === null ? 'não parece um endereço' : guardar(url);
        }
        case 'tags': {
          const tags = modulos.tagsDe(texto).join(', ');
          return tags.length > 4000 ? 'use até 4.000 caracteres nas etiquetas' : guardar(tags);
        }
        case 'semana': {
          const dia = window.lerDataBR(texto);
          return dia === null ? 'data não reconhecida' : guardar(modulos.segunda(dia));
        }
        case 'cronometro': case 'avaliacao': case 'telefone': case 'email': case 'hora': case 'local':
        case 'cor': case 'pais': case 'fuso': case 'votacao': case 'botao': {
          const r = window.orbitaColunas.ler(c.tipo, texto);
          return r.erro || guardar(r.valor);
        }
        case 'longo':
        case 'texto':
        case 'doc': return guardar(String(bruto ?? '').trim().slice(0, 4000));
        case 'itens': return 'as tarefas conectadas são escolhidas pela própria célula';
        case 'arquivos': return 'os arquivos são anexados pela própria célula';
        case 'realizado': return 'as horas apontadas são lançadas pela própria célula';
        case 'depende': return 'os vínculos são escolhidos pela própria célula';
        default: return 'esta coluna é calculada';
      }
    }

    /* -------------------------------------------------------- onde está o foco */
    /** Célula da tabela ou campo do painel em que o elemento está: { el, t, c, i }. */
    function celulaDe(el) {
      if (!(el instanceof Element)) return null;
      const campo = el.closest('[data-campo-coluna]');
      if (campo) {
        const t = tarefa(campo.closest('[data-campos-de]').dataset.camposDe);
        const c = ctx.colunasDoPainel().find((x) => x.id === campo.dataset.campoColuna);
        return t && c ? { el: campo, t, c, painel: true } : null;
      }
      const cel = el.closest(CELULA);
      if (!cel) return null;
      const t = tarefa(cel.parentElement.dataset.id);
      const i = [...cel.parentElement.children].indexOf(cel) - 1; // a primeira célula tem a alça e a seleção
      const c = [NOME, ...ordemColunas(t)][i];
      return t && c ? { el: cel, t, c, i } : null;
    }
    const linhasVisiveis = () => [...raiz.querySelectorAll('.qd-tabela tbody tr[data-id]')];
    const controle = (cel, indice) => (indice === 1 ? cel?.querySelector('.qd-nome') : focavelDa(cel));
    /** Célula seguinte (ou anterior) com algo para preencher; no fim da linha passa para a próxima tarefa. */
    function vizinha(cel, passo) {
      const linhas = linhasVisiveis();
      let l = linhas.indexOf(cel.parentElement), i = [...cel.parentElement.children].indexOf(cel);
      const ultima = () => linhas[l].children.length - 2; // depois dela só há a lixeira
      while (linhas[l]) {
        i += passo;
        if (i < 1 || i > ultima()) {
          l += passo;
          if (!linhas[l]) return null;
          desenharLinha(linhas[l].dataset.id);
          i = passo > 0 ? 1 : ultima();
        }
        if (controle(linhas[l].children[i], i)) return { id: linhas[l].dataset.id, i };
      }
      return null;
    }
    function focarCelula({ id, i }) {
      const tr = raiz.querySelector(`.qd-tabela tbody tr[data-id="${CSS.escape(id)}"]`);
      desenharLinha(id);
      controle(tr?.children[i], i)?.focus();
    }

    /* -------------------------------------------------------- mudanças */
    const frase = (motivo) => motivo[0].toUpperCase() + motivo.slice(1) + '.';
    /** Sem foco definido, o desenho espera o clique ou o Tab que encerrou a edição. */
    function gravar(foco) {
      salvar();
      if (foco === undefined) agendarRender();
      else render({ foco });
    }
    /** Aplica [tarefa, coluna, texto][] de uma vez; devolve quantas mudaram e por que as outras ficaram de fora. */
    function aplicarVarias(itens) {
      const recusas = new Map();
      let feitas = 0;
      // o status vem antes: avanço e data de conclusão dependem dele
      for (const [t, c, v] of [...itens].sort(([, a], [, b]) => (b.id === 'status') - (a.id === 'status'))) {
        const texto = String(v ?? '').trim();
        if (textoCelula(c, t) === texto) continue;
        const motivo = aplicarTexto(c, t, v);
        if (!motivo) feitas++;
        else if (texto) recusas.set(motivo, (recusas.get(motivo) || 0) + 1);
      }
      return { feitas, recusas };
    }
    const resumoRecusas = (recusas) => {
      const n = [...recusas.values()].reduce((a, v) => a + v, 0);
      return n ? ` ${plural(n, 'ficou', 'ficaram')} de fora: ${[...recusas].map(([m, q]) => `${m} (${q})`).join('; ')}.` : '';
    };
    let saindoComTab = false;
    function editarUma({ t, c }, texto, foco) {
      const fim = t.fim;
      if (textoCelula(c, t) === texto) return;
      const motivo = aplicarTexto(c, t, texto);
      if (motivo) { avisar(frase(motivo)); return; }
      gravar(foco);
      anunciar(texto ? `${c.nome}: ${textoCelula(c, t)}` : `${c.nome}: célula limpa`);
      // quem segue para a célula ao lado não é interrompido: a coluna Reprogramações avisa que falta o motivo
      if (c.id === 'crono' && fim && fim !== t.fim && !encerrada(t) && !saindoComTab)
        setTimeout(() => { if (!popAberto()) modulos.pedirMotivo(porChave(`crono:${t.id}`), t); }, 60);
    }
    /** Digitar sobre a célula abre o editor dela já com o que foi digitado. */
    const ACEITA_TEXTO = ['texto', 'lista', 'pessoa', 'quadro', 'status', 'prioridade', 'link', 'depende', 'email', 'local', 'pais', 'fuso', 'telefone'];
    const ACEITA_DATA = ['prazo', 'crono', 'conclusao'];
    const ACEITA_NUMERO = ['numero', 'hh', 'peso', 'avanco', 'realizado', 'cronometro', ...ACEITA_DATA];
    function digitar({ el, t, c }, tecla) {
      const b = c.id === 'nome' ? el.querySelector('.qd-nome') : focavelDa(el);
      if (!b || !(c.id === 'nome' || ACEITA_TEXTO.includes(c.tipo) || (/[\d,-]/.test(tecla) && ACEITA_NUMERO.includes(c.tipo)))) return false;
      if (c.id === 'nome') editarNome(b, t.id);
      else if (ACEITA_DATA.includes(c.tipo)) {
        window.editarCelulaItem(b, textoCelula(c, t), { nome: `${c.nome} de ${t.nome}, em dia/mês/ano`, tipo: 'texto', dica: c.tipo === 'crono' ? '01/03 a 15/03' : 'dd/mm/aaaa' },
          (novo) => editarUma({ t, c }, novo));
      } else b.click();
      const campo = document.activeElement;
      const alvo = campo?.matches('.qd-edit, .qd-pessoa-busca, .qm-form [name="v"], [name="horas"]') ? campo
        : campo?.closest('.qd-pop')?.querySelector('[data-num]');
      if (alvo) {
        alvo.focus();
        alvo.value = tecla;
        alvo.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        // etiquetas: a letra leva à primeira que começa com ela
        [...(campo?.closest('.qd-pop')?.querySelectorAll('.qd-op-status') || [])]
          .find((x) => normalizar(x.textContent).startsWith(normalizar(tecla)))?.focus();
      }
      return true;
    }

    /* -------------------------------------------------------- copiar e colar */
    const digitando = (el) => el instanceof Element && el.closest('input:not([type="checkbox"]), textarea, select, [contenteditable]');
    const paraPlanilha = (s) => (/["\t\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
    function copiar(e) {
      const el = document.activeElement;
      if (digitando(el) || !document.getSelection().isCollapsed || (el !== document.body && !raiz.contains(el))) return null;
      const onde = celulaDe(el);
      let texto;
      if (onde) texto = paraPlanilha(textoCelula(onde.c, onde.t));
      else {
        const marcadas = new Set(selecionadas().map((t) => t.id));
        if (!marcadas.size || modulos.aba().tipo !== 'tabela' || raiz.querySelector('.qi-drawer[open]')) return null;
        const ts = linhasVisiveis().map((tr) => tarefa(tr.dataset.id)).filter((t) => marcadas.has(t.id));
        const colunas = [NOME, ...ordemColunas(ts.every(t => t.pai) ? ts[0] : null)];
        texto = ts.map((t) => colunas.map((c) => paraPlanilha(textoCelula(c, t))).join('\t')).join('\n');
        avisar(`${plural(ts.length, 'tarefa copiada', 'tarefas copiadas')}. Cole numa planilha ou em “+ Adicionar tarefa”.`);
      }
      e.preventDefault();
      e.clipboardData.setData('text/plain', texto);
      if (onde) {
        onde.el.classList.add('is-copiada');
        setTimeout(() => onde.el.classList.remove('is-copiada'), 1500);
        anunciar(texto ? `Copiado: ${texto}` : 'Célula vazia copiada');
      }
      return onde;
    }
    document.addEventListener('copy', copiar);
    document.addEventListener('cut', (e) => {
      const onde = copiar(e);
      if (onde) editarUma(onde, '', document.activeElement.getAttribute('data-k'));
    });
    document.addEventListener('paste', (e) => {
      const el = document.activeElement;
      const texto = e.clipboardData?.getData('text/plain') || '';
      if (!texto.trim() || !raiz.contains(el) || popAberto()) return;
      if (el.matches('.qd-add')) {
        // uma linha só entra no campo como texto normal; várias viram uma tarefa cada
        if (!/[\n\t]/.test(texto.trim())) return;
        e.preventDefault();
        criarVarias(el.dataset.add, window.lerTabelaColada(texto));
        return;
      }
      const onde = !digitando(el) && celulaDe(el);
      if (!onde) return;
      e.preventDefault();
      const foco = el.getAttribute('data-k'), tabela = window.lerTabelaColada(texto);
      if (onde.painel || (tabela.length === 1 && tabela[0].length === 1)) { editarUma(onde, tabela[0][0].trim(), foco); return; }
      if (tabela.reduce((a, l) => a + l.length, 0) > MAX_CELULAS) { avisar(`Cole até ${MAX_CELULAS.toLocaleString('pt-BR')} células por vez.`); return; }
      // Uma colagem vertical nunca atravessa para outra subtabela com colunas diferentes.
      const linhas = [...onde.el.closest('tbody').querySelectorAll(':scope > tr[data-id]')].map(tr => tarefa(tr.dataset.id));
      const colunas = [NOME, ...ordemColunas(onde.t)];
      const primeira = linhas.indexOf(onde.t), itens = [];
      let fora = 0;
      tabela.forEach((l, y) => l.forEach((v, x) => {
        const t = linhas[primeira + y], c = colunas[onde.i + x];
        if (t && c) itens.push([t, c, v]);
        else if (v.trim()) fora++;
      }));
      const { feitas, recusas } = aplicarVarias(itens);
      if (fora) recusas.set('não há linha ou coluna no quadro para elas', fora);
      if (!feitas) { avisar(`Nada mudou.${resumoRecusas(recusas)}`); return; }
      gravar(foco);
      registrarDesfazer({ msg: `${plural(feitas, 'célula preenchida', 'células preenchidas')}.${resumoRecusas(recusas)}` });
    });
    /** Cada linha colada em "+ Adicionar tarefa" vira uma tarefa; as colunas seguintes preenchem as do quadro. */
    function criarVarias(gid, tabela) {
      const linhas = tabela.filter((l) => l[0].trim());
      if (!podePlanejar || !grupo(gid) || !linhas.length) return;
      if (linhas.length > MAX_NOVAS) { avisar(`Cole até ${MAX_NOVAS} linhas por vez, ou use Importar planilha.`); return; }
      const novas = linhas.map((l) => novaTarefaBase(grupo(gid), { nome: l[0].replace(/\s+/g, ' ').trim().slice(0, MAX_NOME) }));
      inserirNoFimDoGrupo(novas, gid);
      modulos.recalcularArvore();
      const colunas = ordemColunas();
      const { recusas } = aplicarVarias(linhas.flatMap((l, y) => l.slice(1, colunas.length + 1).map((v, x) => [novas[y], colunas[x], v])));
      delete ui.rascunhos[gid];
      novas.some(garantirVisivel);
      gravar(`add:${gid}`);
      registrarDesfazer({ msg: `${plural(novas.length, 'tarefa criada', 'tarefas criadas')}.${resumoRecusas(recusas)}` });
    }

    /* -------------------------------------------------------- teclado */
    raiz.addEventListener('keydown', (e) => {
      const el = e.target;
      if (!(el instanceof Element) || popAberto() || e.altKey || e.defaultPrevented) return;
      const modificador = e.ctrlKey || e.metaKey;
      const cel = el.closest(CELULA);
      if (e.key === 'Tab' && cel && !modificador) {
        const destino = vizinha(cel, e.shiftKey ? -1 : 1);
        if (!destino) return;
        e.preventDefault();
        if (el.matches('.qd-edit')) {
          saindoComTab = true;
          el.blur(); // salva o que foi digitado
          saindoComTab = false;
          if (el.isConnected) return; // valor recusado: continua no campo
        }
        focarCelula(destino);
        return;
      }
      if (modificador || digitando(el)) return;
      if (e.key === '?') { e.preventDefault(); abrirAtalhos(); return; }
      const onde = celulaDe(el);
      if (!onde) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        editarUma(onde, '', el.getAttribute('data-k'));
      } else if (e.key === 'F2') {
        e.preventDefault();
        if (onde.c.id === 'nome') editarNome(onde.el.querySelector('.qd-nome'), onde.t.id);
        else focavelDa(onde.el)?.click();
      } else if (e.key.length === 1 && e.key !== ' ' && digitar(onde, e.key)) e.preventDefault();
    });

    /* -------------------------------------------------------- lista de atalhos */
    const ATALHOS = [
      ['Navegar', [
        [['↑', '↓', '←', '→'], 'Ir para a célula vizinha'],
        [['Tab'], 'Próxima célula para preencher (Shift + Tab volta)'],
        [['Enter'], 'Abrir a célula'],
        [['Esc'], 'Fechar ou cancelar'],
      ]],
      ['Preencher', [
        [['A–Z', '0–9'], 'Digitar sobre a célula já começa a edição'],
        [['F2'], 'Renomear a tarefa'],
        [['Delete'], 'Limpar a célula'],
        [['Ctrl', 'C'], 'Copiar a célula ou as tarefas marcadas'],
        [['Ctrl', 'V'], 'Colar uma célula ou um bloco de planilha'],
        [['Ctrl', 'Z'], 'Desfazer'],
      ]],
      ['Várias tarefas', [
        [['Shift', 'clique'], 'Marcar todas as linhas entre duas caixas'],
        [['Editar'], 'Com tarefas marcadas, mudar uma célula muda todas'],
        [['Colar'], 'Uma lista em “+ Adicionar tarefa” cria uma tarefa por linha'],
        [['Alt', '↑ ↓'], 'Mover a linha, com o foco na alça'],
      ]],
      ['Calendário e Gantt', [
        [['Arrastar'], 'Mudar as datas; pelas pontas da barra, esticar'],
        [['Alt', '← →'], 'Mover a tarefa um dia (no Calendário, ↑ ↓ movem uma semana)'],
        [['Alt', 'Shift', '← →'], 'Mudar só o fim'],
        [['Esc'], 'Desistir enquanto arrasta'],
      ]],
    ];
    let dialogo = null;
    function abrirAtalhos() {
      if (!dialogo) {
        dialogo = document.createElement('dialog');
        dialogo.className = 'qd-atalhos';
        dialogo.setAttribute('aria-labelledby', 'qd-atalhos-titulo');
        dialogo.innerHTML = `<header><h2 id="qd-atalhos-titulo">Atalhos do quadro</h2><form method="dialog"><button aria-label="Fechar atalhos">×</button></form></header><div>${ATALHOS.map(([titulo, itens]) =>
          `<section><h3>${titulo}</h3><dl>${itens.map(([teclas, efeito]) => `<div><dt>${teclas.map((k) => `<kbd>${k}</kbd>`).join('')}</dt><dd>${efeito}</dd></div>`).join('')}</dl></section>`).join('')}</div>`;
        raiz.append(dialogo);
      }
      dialogo.showModal();
    }

    return { textoCelula, aplicarTexto, abrirAtalhos };
  };
})();
