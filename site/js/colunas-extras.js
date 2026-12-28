/* Tipos de coluna com valor próprio: cronômetro, avaliação, telefone, e-mail, hora, localização, botão, votação, cor, país e fuso.
   Também cuida do formato e do resumo dos números, que servem às colunas Números e Fórmula.

   Valor guardado na célula (sempre texto):
     cronometro "segundos" ou "segundos|início em ms" enquanto conta · avaliacao "1" a "5" · hora "HH:MM" · cor "#rrggbb"
     votacao "id,id" de quem votou · pais "BR" · fuso "America/Sao_Paulo" · botao não guarda nada */
(function (raizGlobal) {
  'use strict';
  const TIPOS = {
    cronometro: ['Cronômetro', '◷', '#0f7f8c'],
    avaliacao: ['Avaliação', '★', '#b78006'],
    telefone: ['Telefone', '☏', '#037f4c'],
    email: ['E-mail', '@', '#3371bc'],
    hora: ['Hora', '◔', '#9552cb'],
    local: ['Localização', '⌖', '#cb536c'],
    botao: ['Botão', '▣', '#0073ea'],
    votacao: ['Votação', '✋', '#bf7700'],
    cor: ['Cor', '◍', '#9747ce'],
    pais: ['País', '⚐', '#138883'],
    fuso: ['Fuso horário', '◎', '#5559df'],
  };
  const AGREGAR = [['soma', 'Soma'], ['media', 'Média'], ['mediana', 'Mediana'], ['min', 'Mínimo'], ['max', 'Máximo'], ['contar', 'Quantidade preenchida'], ['nenhum', 'Não mostrar']];
  const COM_FORMATO = ['numero', 'formula'];
  const ESTRELAS = 5;
  const MAX_SEGUNDOS = 36000000; // 10 mil horas
  const semAcento = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

  // ---------------------------------------------------------------- números
  const formatos = new Map(); // criar um formatador por célula pesava em quadros grandes
  function formatarNumero(c, n) {
    const casas = Number.isInteger(c?.casas) ? c.casas : null;
    if (!formatos.has(casas)) formatos.set(casas, new Intl.NumberFormat('pt-BR', casas === null ? { maximumFractionDigits: 10 } : { minimumFractionDigits: casas, maximumFractionDigits: casas }));
    const texto = formatos.get(casas).format(Number(n));
    if (!c?.unidade) return texto;
    if (c.lado === 'antes') return texto.startsWith('-') ? `-${c.unidade} ${texto.slice(1)}` : `${c.unidade} ${texto}`;
    return /^[%°]/.test(c.unidade) ? texto + c.unidade : `${texto} ${c.unidade}`;
  }
  /** O resumo de uma lista de números no modo escolhido; null quando não há o que mostrar. */
  function agregar(modo, valores) {
    const ns = valores.filter((n) => typeof n === 'number' && Number.isFinite(n));
    if (!ns.length || modo === 'nenhum') return null;
    const soma = () => ns.reduce((a, n) => a + n, 0);
    const limpo = (n) => Number(n.toPrecision(14)); // 0,1 + 0,2 = 0,3
    switch (modo) {
      case 'media': return limpo(soma() / ns.length);
      case 'mediana': {
        const o = [...ns].sort((a, b) => a - b), m = o.length >> 1;
        return o.length % 2 ? o[m] : limpo((o[m - 1] + o[m]) / 2);
      }
      case 'min': return Math.min(...ns);
      case 'max': return Math.max(...ns);
      case 'contar': return ns.length;
      default: return limpo(soma());
    }
  }

  // ---------------------------------------------------------------- cronômetro
  function lerCronometro(v) {
    const m = /^(\d{1,9})(?:\|(\d{1,15}))?$/.exec(String(v || ''));
    return m ? { segundos: Number(m[1]), inicio: m[2] ? Number(m[2]) : 0 } : { segundos: 0, inicio: 0 };
  }
  function segundosDe(v, agora) {
    const { segundos, inicio } = lerCronometro(v);
    return Math.min(MAX_SEGUNDOS, segundos + (inicio ? Math.max(0, Math.floor((agora - inicio) / 1000)) : 0));
  }
  const alternarCronometro = (v, agora) => (lerCronometro(v).inicio ? String(segundosDe(v, agora)) : `${segundosDe(v, agora)}|${agora}`);
  const dois = (n) => String(n).padStart(2, '0');
  const duracao = (s) => `${dois(Math.floor(s / 3600))}:${dois(Math.floor(s / 60) % 60)}:${dois(s % 60)}`;
  /** "1:30", "1:30:15", "1h30", "1,5 h", "45 min" → segundos; null quando não dá para entender. */
  function lerDuracao(texto) {
    const s = semAcento(texto).replace(/\s+/g, '');
    let m, n = null;
    if ((m = /^(\d{1,5}):([0-5]\d)(?::([0-5]\d))?$/.exec(s))) n = m[1] * 3600 + m[2] * 60 + Number(m[3] || 0);
    else if ((m = /^(\d{1,5})h(?:([0-5]?\d)(?:m|min)?)?$/.exec(s))) n = m[1] * 3600 + Number(m[2] || 0) * 60;
    else if ((m = /^(\d{1,5}(?:[.,]\d+)?)h?$/.exec(s))) n = Math.round(Number(m[1].replace(',', '.')) * 3600);
    else if ((m = /^(\d{1,6})(?:m|min)$/.exec(s))) n = m[1] * 60;
    return n === null || n > MAX_SEGUNDOS ? null : n;
  }

  // ---------------------------------------------------------------- hora, contatos, listas do navegador
  /** "14:30", "14h30", "9h", "930" → "HH:MM"; '' limpa; null não é hora. */
  function lerHora(texto) {
    const s = semAcento(texto).replace(/\s+/g, '');
    if (!s) return '';
    const m = /^(\d{1,2})(?:[:h](\d{2})?)?(?:min|m)?$/.exec(s) || /^(\d{1,2})(\d{2})$/.exec(s);
    if (!m || Number(m[1]) > 23 || Number(m[2] || 0) > 59) return null;
    return `${dois(Number(m[1]))}:${m[2] || '00'}`;
  }
  const emailValido = (s) => /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>".]{2,}$/.test(s) && s.length <= 254;
  const telefoneValido = (s) => /^[+(\d][\d\s().\-/]*(?:\s*(?:ramal|r\.?)\s*\d{1,6})?$/i.test(s) && s.replace(/\D/g, '').length >= 3 && s.length <= 60;
  const discar = (s) => s.replace(/\s*(?:ramal|r\.?)\s*(\d+)$/i, ',$1').replace(/[^\d+,]/g, '');
  const corValida = (s) => /^#[0-9a-f]{6}$/i.test(s);
  const PAISES = ('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ '
    + 'DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ '
    + 'LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW '
    + 'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW').split(' ');
  let nomesPais = null, listaPaises = null, listaFusos = null;
  function nomePais(codigo) {
    try {
      nomesPais ||= new Intl.DisplayNames('pt-BR', { type: 'region' });
      return /^[A-Z]{2}$/.test(codigo) ? nomesPais.of(codigo) : codigo;
    } catch { return codigo; }
  }
  const paises = () => (listaPaises ||= PAISES.map((k) => [k, nomePais(k)]).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR')));
  function fusos() {
    if (listaFusos) return listaFusos;
    let ids;
    try { ids = Intl.supportedValuesOf('timeZone'); } catch { ids = ['America/Sao_Paulo', 'America/Manaus', 'America/New_York', 'Europe/Lisbon', 'Europe/London', 'UTC']; }
    const brasil = (id) => /^America\/(Sao_Paulo|Bahia|Fortaleza|Recife|Belem|Manaus|Cuiaba|Campo_Grande|Porto_Velho|Boa_Vista|Rio_Branco|Maceio|Araguaina|Santarem|Eirunepe|Noronha)$/.test(id);
    return (listaFusos = ids.map((id) => [id, nomeFuso(id)]).sort((a, b) => brasil(b[0]) - brasil(a[0]) || a[1].localeCompare(b[1], 'pt-BR')));
  }
  const nomeFuso = (id) => id.replaceAll('_', ' ').split('/').reverse().slice(0, 2).join(', ');
  function horaNoFuso(id, agora) {
    try { return new Date(agora).toLocaleTimeString('pt-BR', { timeZone: id, hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
  }

  // ---------------------------------------------------------------- texto da célula, nos dois sentidos
  const estrelasDe = (v) => (/^[1-5]$/.test(v) ? Number(v) : 0);
  const votosDe = (v) => [...new Set(String(v || '').split(',').filter(Boolean))];
  /** Como o valor aparece por extenso. `nomePessoa` só é usado na votação. */
  function mostrar(tipo, v, { agora = Date.now(), nomePessoa = (id) => id } = {}) {
    if (!v) return '';
    switch (tipo) {
      case 'cronometro': return duracao(segundosDe(v, agora));
      case 'avaliacao': return estrelasDe(v) ? String(estrelasDe(v)) : '';
      case 'pais': return nomePais(v);
      case 'fuso': return nomeFuso(v);
      case 'votacao': return votosDe(v).map(nomePessoa).join(', ');
      default: return v;
    }
  }
  /** Texto digitado ou colado → { valor } ou { erro }. */
  function ler(tipo, texto) {
    const s = String(texto ?? '').replace(/\s+/g, ' ').trim();
    const aceitar = (ok, valor, erro) => (ok ? { valor } : { erro });
    if (tipo === 'botao') return { erro: 'o botão não guarda valor' };
    if (tipo === 'votacao') return { erro: 'cada pessoa vota pela própria célula' };
    if (!s) return { valor: '' };
    switch (tipo) {
      case 'cronometro': { const n = lerDuracao(s); return aceitar(n !== null, n ? String(n) : '', 'use horas e minutos, como 1:30'); }
      case 'avaliacao': { const n = /^[★⭐]+$/u.test(s) ? [...s].length : Number(s.replace(',', '.')); return n === 0 ? { valor: '' } : aceitar(Number.isInteger(n) && n > 0 && n <= ESTRELAS, String(n), `use de 1 a ${ESTRELAS}`); }
      case 'telefone': return aceitar(telefoneValido(s), s, 'não parece um telefone');
      case 'email': return aceitar(emailValido(s.replace(/^mailto:/i, '')), s.replace(/^mailto:/i, ''), 'não parece um e-mail');
      case 'hora': { const h = lerHora(s); return aceitar(h !== null, h, 'hora não reconhecida'); }
      case 'local': return { valor: s.slice(0, 300) };
      case 'cor': return aceitar(corValida(s), s.toLowerCase(), 'use uma cor como #0073ea');
      case 'pais': { const p = paises().find(([k, n]) => k === s.toUpperCase() || semAcento(n) === semAcento(s)); return aceitar(p, p?.[0], 'país não reconhecido'); }
      case 'fuso': { const f = fusos().find(([k, n]) => semAcento(k) === semAcento(s) || semAcento(n) === semAcento(s)); return aceitar(f, f?.[0], 'fuso não reconhecido'); }
      default: return { erro: 'tipo de coluna desconhecido' };
    }
  }

  const puro = { TIPOS, AGREGAR, COM_FORMATO, formatarNumero, agregar, lerCronometro, segundosDe, alternarCronometro, duracao, lerDuracao, lerHora, emailValido, telefoneValido, discar, mostrar, ler, votosDe, estrelasDe, horaNoFuso, nomePais, nomeFuso, paises, fusos };
  if (typeof module === 'object' && module.exports) { module.exports = puro; return; }
  raizGlobal.orbitaColunas = puro;

  // ================================================================ tela
  /** `api`: { coluna(id), colunas(), valor(c,t), etiquetas(c), concluir(foco), formulario, escolha, entrada, seletor, aplicar(c,t,texto) } */
  raizGlobal.criarColunasExtras = function (ctx, api) {
    const { raiz, esc, ico, pessoa, dados, anunciar } = ctx;
    const avisar = ctx.avisar || anunciar;
    const eu = document.getElementById('qd-compartilhado')?.dataset.pessoa || 'eu';
    const nomePessoa = (id) => pessoa(id)?.nome || (id === 'eu' ? 'Você' : 'Ex-membro');
    const tem = (c) => Object.hasOwn(TIPOS, c?.tipo || '');
    const texto = (c, v) => mostrar(c.tipo, v, { nomePessoa });

    /** `base` são os atributos do botão que abre o editor da célula. */
    function celula(c, t, v, base) {
      const rotulo = `${c.nome} de ${t.nome}`;
      const botao = (miolo, { classe = '', abre = 'dialog', aria = texto(c, v) || 'vazio', dica = texto(c, v), extra = '' } = {}) =>
        `<button ${base} class="qm-cel${classe}"${abre ? ` aria-haspopup="${abre}"` : ''} aria-label="${esc(rotulo)}: ${esc(aria)}"${dica ? ` title="${esc(dica)}"` : ''}${extra}>${miolo}</button>`;
      const contato = (href, fora) => `<span class="qm-link"><a href="${esc(href)}"${fora ? ' target="_blank" rel="noopener noreferrer"' : ''} title="${esc(v)}">${esc(v)}</a><button ${base} class="qd-ibtn" aria-haspopup="dialog" aria-label="Editar ${esc(rotulo)}: ${esc(v)}">${ico('lapis')}</button></span>`;
      switch (c.tipo) {
        case 'cronometro': {
          const contando = lerCronometro(v).inicio > 0, tempo = segundosDe(v, Date.now());
          return `<span class="qx-cron${contando ? ' is-contando' : ''}"><button type="button" class="qx-cron__btn" data-mod="cronometro" data-id="${esc(c.id)}" data-tarefa="${esc(t.id)}" data-k="cron:${esc(c.id)}:${esc(t.id)}" aria-pressed="${contando}" aria-label="${contando ? 'Pausar' : 'Iniciar'} ${esc(rotulo)}" title="${contando ? 'Pausar' : 'Iniciar'}"><i aria-hidden="true"></i></button>${
            botao(tempo || contando ? `<span data-cronometro="${esc(v)}">${duracao(tempo)}</span>` : '', { dica: 'Corrigir o tempo' })}</span>`;
        }
        case 'avaliacao': {
          const n = estrelasDe(v);
          return botao(`<span class="qx-estrelas" aria-hidden="true">${Array.from({ length: ESTRELAS }, (_, i) => `<i data-estrela="${i + 1}"${i < n ? ' class="is-cheia"' : ''}>★</i>`).join('')}</span>`,
            { classe: ' is-estrelas', abre: 'menu', aria: n ? `${n} de ${ESTRELAS}` : 'sem nota', dica: n ? `${n} de ${ESTRELAS}` : '' });
        }
        case 'telefone': if (telefoneValido(v)) return contato(`tel:${discar(v)}`); break;
        case 'email': if (emailValido(v)) return contato(`mailto:${v}`); break;
        case 'local': if (v) return contato(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(v)}`, true); break;
        case 'botao': {
          const alvo = c.alvo === 'grupo' ? { nome: 'Grupo' } : api.coluna(c.alvo);
          const { cor, texto: letra } = api.contraste(c.cor || '#0060b9');
          return `<button ${base} class="qx-botao" style="background:${cor};color:${letra}" aria-label="${esc(c.rotulo || c.nome)}: ${esc(t.nome)}" title="${esc(alvo ? `Muda ${alvo.nome} para ${valorDoBotao(c)}` : 'Configure o botão no menu da coluna')}">${esc(c.rotulo || c.nome)}</button>`;
        }
        case 'votacao': {
          const votos = votosDe(v), meu = votos.includes(eu);
          return botao(`${ico('check')}<b>${votos.length || ''}</b>`, { classe: ` is-voto${meu ? ' is-meu' : ''}`, abre: '', aria: `${votos.length} ${votos.length === 1 ? 'voto' : 'votos'}${meu ? ', com o seu' : ''}`,
            dica: votos.length ? votos.map(nomePessoa).join(', ') : 'Votar', extra: ` aria-pressed="${meu}"` });
        }
        case 'cor': return botao(corValida(v) ? `<span class="qx-cor"><i style="background:${v}"></i>${esc(v)}</span>` : '');
        case 'pais': return botao(esc(texto(c, v)), { abre: 'menu' });
        case 'fuso': return botao(v ? `<span class="qx-fuso">${esc(nomeFuso(v).split(',')[0])} <b data-fuso="${esc(v)}">${horaNoFuso(v, Date.now())}</b></span>` : '', { abre: 'menu' });
        default:
      }
      return botao(esc(texto(c, v)));
    }

    // os cronômetros e os fusos andam sem redesenhar o quadro
    setInterval(() => {
      if (document.hidden) return;
      const agora = Date.now();
      for (const el of raiz.querySelectorAll('.is-contando [data-cronometro]')) el.textContent = duracao(segundosDe(el.dataset.cronometro, agora));
      for (const el of raiz.querySelectorAll('[data-fuso]')) {
        const h = horaNoFuso(el.dataset.fuso, agora);
        if (el.textContent !== h) el.textContent = h;
      }
    }, 1000);

    function gravarEm(c, t, v, foco) {
      if (v) (t.campos ||= {})[c.id] = v;
      else if (t.campos) delete t.campos[c.id];
      api.concluir(foco);
    }
    function cronometro(b, c, t) {
      const v = alternarCronometro(api.valor(c, t), Date.now());
      gravarEm(c, t, v, b.dataset.k);
      anunciar(lerCronometro(v).inicio ? `Cronômetro de ${t.nome} contando.` : `Cronômetro de ${t.nome} pausado em ${duracao(segundosDe(v, Date.now()))}.`);
    }
    function votar(b, c, t) {
      const votos = votosDe(api.valor(c, t)), meu = votos.includes(eu);
      gravarEm(c, t, (meu ? votos.filter((id) => id !== eu) : [...votos, eu]).join(','), b.dataset.k);
      anunciar(meu ? 'Voto retirado.' : 'Voto registrado.');
    }

    /** Devolve true quando o tipo é daqui. `ev` diz em que estrela a pessoa clicou. */
    function editar(b, c, t, v, ev) {
      const gravar = (novo) => gravarEm(c, t, novo, b.dataset.k);
      const campo = (rotulo, tipo, extra, valor = v) => api.formulario(b, c.nome, api.entrada(rotulo, 'v', valor, tipo, extra), (f, form) => {
        const r = ler(c.tipo, f.get('v')), entrada = form.elements.v;
        entrada.oninput = () => entrada.setCustomValidity('');
        if (!r.erro) return gravar(r.valor);
        entrada.setCustomValidity(r.erro[0].toUpperCase() + r.erro.slice(1) + '.');
        entrada.reportValidity();
      });
      switch (c.tipo) {
        case 'avaliacao': {
          const estrela = ev?.detail && ev.target.closest('[data-estrela]')?.dataset.estrela;
          if (estrela) gravar(estrela === v ? '' : estrela);
          else api.seletor(b, c, v, [5, 4, 3, 2, 1].map((n) => [String(n), '★'.repeat(n) + '☆'.repeat(ESTRELAS - n)]), gravar);
          break;
        }
        case 'cronometro': {
          if (lerCronometro(v).inicio) { avisar('Pause o cronômetro para corrigir o tempo.'); break; }
          campo('Tempo em horas e minutos', 'text', 'maxlength="12" placeholder="1:30"', v ? duracao(segundosDe(v, 0)) : '');
          break;
        }
        case 'telefone': campo('Telefone', 'tel', 'maxlength="60" placeholder="(31) 99999-0000"'); break;
        case 'email': campo('E-mail', 'text', 'maxlength="254" inputmode="email" autocomplete="off" placeholder="nome@empresa.com"'); break;
        case 'hora': campo('Hora', 'time', ''); break;
        case 'local': campo('Endereço ou lugar', 'text', 'maxlength="300" placeholder="Rua, número, cidade"'); break;
        case 'cor': {
          const pop = campo('Cor', 'color', '', corValida(v) ? v : '#0073ea');
          if (v) {
            pop.querySelector('form').insertAdjacentHTML('beforeend', '<button type="button" class="qd-btn qd-btn--sutil" data-limpar>Limpar</button>');
            pop.querySelector('[data-limpar]').onclick = () => gravar('');
          }
          break;
        }
        case 'pais': api.seletor(b, c, v, paises(), gravar); break;
        case 'fuso': api.seletor(b, c, v, fusos(), gravar); break;
        case 'votacao': votar(b, c, t); break;
        case 'botao': acionar(b, c, t); break;
        default: return false;
      }
      return true;
    }

    // ---------------------------------------------------------------- botão
    const ALVOS = ['status', 'prioridade', 'lista', 'check', 'prazo', 'pessoa', 'texto', 'numero', 'avanco'];
    const NOMES_VALOR = { hoje: 'a data de hoje', eu: 'quem clicou', sim: 'marcado', '': 'em branco' };
    function opcoesDoAlvo(id) {
      if (id === 'grupo') return dados().grupos.map((g) => [g.id, g.nome]);
      const c = api.coluna(id);
      if (!c) return [];
      if (['status', 'prioridade'].includes(c.tipo)) return api.etiquetas(c);
      if (c.tipo === 'lista') return (c.opcoes || []).map((n) => [n, n]);
      if (c.tipo === 'check') return [['sim', 'Marcado'], ['', 'Desmarcado']];
      if (c.tipo === 'prazo') return [['hoje', 'Hoje, no dia do clique'], ['', 'Em branco']];
      if (c.tipo === 'pessoa') return [['eu', 'Quem clicou'], ...dados().pessoas.map((p) => [p.id, p.nome]), ['', 'Em branco']];
      return null; // valor digitado
    }
    const valorDoBotao = (c) => {
      const opcao = opcoesDoAlvo(c.alvo)?.find(([id]) => id === (c.valor || ''))?.[1];
      return opcao ? `“${opcao}”` : NOMES_VALOR[c.valor || ''] || `“${c.valor}”`;
    };
    function acionar(b, c, t) {
      if (!c.alvo || (c.alvo !== 'grupo' && !api.coluna(c.alvo))) return configurarBotao(b, c);
      const v = c.valor || '';
      let erro = '';
      if (c.alvo === 'grupo') {
        erro = !dados().grupos.some((g) => g.id === v) ? 'o grupo escolhido não existe mais' : t.pai ? 'subitens ficam no grupo da tarefa principal' : '';
        if (!erro && t.grupo !== v) return ctx.moverTarefa(t.id, v);
      } else {
        const alvo = api.coluna(c.alvo);
        const pronto = v === 'hoje' && alvo.tipo === 'prazo' ? ctx.hoje().split('-').reverse().join('/')
          : alvo.tipo === 'pessoa' ? (v ? nomePessoa(v === 'eu' ? eu : v) : '')
            : ['status', 'prioridade'].includes(alvo.tipo) ? api.etiquetas(alvo).find(([id]) => id === v)?.[1] ?? '\u0000' : v;
        erro = v === 'eu' && !pessoa(eu) ? 'entre na equipe para usar esta opção' : api.aplicar(alvo, t, pronto);
      }
      if (erro) return avisar(`O botão não mudou “${t.nome}”: ${erro}.`);
      api.concluir(b.dataset.k);
      anunciar(`${c.rotulo || c.nome}: ${t.nome}.`);
    }
    function configurarBotao(b, c) {
      if (!ctx.podePlanejar && document.getElementById('qd-compartilhado')) return avisar('Quem planeja o quadro define o que o botão faz.');
      const alvos = [['grupo', 'Grupo da tarefa'], ...api.colunas().filter((x) => ALVOS.includes(x.tipo)).map((x) => [x.id, x.nome])];
      const pop = api.formulario(b, 'O que o botão faz', api.entrada('Texto do botão', 'rotulo', c.rotulo || '', 'text', `maxlength="40" placeholder="${esc(c.nome)}"`) +
        api.escolha('Ao clicar, mudar', 'alvo', alvos, c.alvo) + '<div data-valor></div>', (f) => {
        if (!f.get('alvo')) return avisar('Escolha o que o botão muda.');
        if (f.get('rotulo').trim()) c.rotulo = f.get('rotulo').trim(); else delete c.rotulo;
        c.alvo = f.get('alvo');
        c.valor = (f.get('valor') || '').trim();
        api.concluir(b.dataset.k);
      });
      const form = pop.querySelector('form'), lugar = form.querySelector('[data-valor]');
      const pintar = () => {
        const id = form.elements.alvo.value, opcoes = opcoesDoAlvo(id);
        lugar.innerHTML = !id ? '' : opcoes ? `<label>Para<select name="valor">${opcoes.map(([k, n]) => `<option value="${esc(k)}"${k === (c.valor || '') ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`
          : api.entrada('Para', 'valor', c.valor || '', 'text', 'maxlength="200"');
      };
      form.elements.alvo.onchange = pintar;
      pintar();
    }

    // ---------------------------------------------------------------- formato e resumo dos números
    const camposFormato = (c) => (!COM_FORMATO.includes(c.tipo) ? '' : `<fieldset class="qx-formato"><legend>Formato do número</legend>
      ${api.entrada('Unidade', 'unidade', c.unidade || '', 'text', 'maxlength="8" list="qx-unidades" placeholder="Nenhuma"')}<datalist id="qx-unidades">${['R$', 'US$', '€', '%', 'h', 'kg', 't', 'm', 'm²', 'm³', 'un'].map((u) => `<option value="${u}">`).join('')}</datalist>
      <label>Posição<select name="lado"><option value="depois">Depois do número</option><option value="antes"${c.lado === 'antes' ? ' selected' : ''}>Antes do número</option></select></label>
      <label>Casas decimais<select name="casas"><option value="">Automático</option>${[0, 1, 2, 3, 4, 5, 6].map((n) => `<option value="${n}"${c.casas === n ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
      <label>No rodapé do grupo<select name="agregar">${AGREGAR.map(([k, n]) => `<option value="${k}"${(c.agregar || 'soma') === k ? ' selected' : ''}>${n}</option>`).join('')}</select></label></fieldset>`);
    function lerFormato(c, f) {
      if (!COM_FORMATO.includes(c.tipo)) return;
      const guardar = (k, v, padrao) => { if (v !== '' && v !== padrao) c[k] = v; else delete c[k]; };
      guardar('unidade', f.get('unidade').trim(), '');
      guardar('lado', f.get('lado'), 'depois');
      guardar('casas', f.get('casas') === '' ? '' : Number(f.get('casas')), '');
      guardar('agregar', f.get('agregar'), 'soma');
      if (!c.unidade) delete c.lado;
    }
    /** Rodapé dos tipos daqui: { valor, rotulo } ou null. */
    function resumo(c, valores) {
      if (c.tipo === 'cronometro') {
        const total = valores.reduce((a, v) => a + segundosDe(v, Date.now()), 0);
        return total ? { valor: duracao(total), rotulo: 'soma' } : null;
      }
      if (c.tipo === 'avaliacao') {
        const m = agregar('media', valores.map(estrelasDe).filter(Boolean));
        return m === null ? null : { valor: `${m.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ★`, rotulo: 'média' };
      }
      if (c.tipo === 'votacao') {
        const n = valores.reduce((a, v) => a + votosDe(v).length, 0);
        return n ? { valor: String(n), rotulo: n === 1 ? 'voto' : 'votos' } : null;
      }
      return null;
    }
    /** Número da célula, para ordenar, filtrar e calcular; undefined quando o tipo não é numérico. */
    function numero(c, v) {
      if (c.tipo === 'cronometro') return v ? segundosDe(v, Date.now()) / 3600 : null;
      if (c.tipo === 'avaliacao') return estrelasDe(v) || null;
      if (c.tipo === 'votacao') return votosDe(v).length;
      return undefined;
    }
    return { tem, texto, celula, editar, cronometro, configurarBotao, camposFormato, lerFormato, resumo, numero };
  };
})(typeof window === 'undefined' ? globalThis : window);
