/* Fórmulas das colunas: lê o texto, monta a árvore e calcula. Não conhece a tela nem o quadro.

   Guardado:  =SE({c_ab12} > 10; "Alto"; "Baixo")   (as colunas vão pelo id, que não muda ao renomear)
   Na tela:   =SE({Horas} > 10; "Alto"; "Baixo")

   Um valor é número, texto, verdadeiro/falso, null (em branco), { data: 'AAAA-MM-DD' } ou { inicio, fim }. */
(function (raiz) {
  'use strict';
  class ErroFormula extends Error {}
  const falhar = (msg) => { throw new ErroFormula(msg); };
  const MAX = 1900;

  // ---------------------------------------------------------------- datas (meio-dia UTC: sem horário de verão)
  const DIA = 86400000;
  const em = (s) => new Date(s + 'T12:00:00Z');
  const iso = (d) => {
    if (!Number.isFinite(d.getTime()) || d.getUTCFullYear() < 100 || d.getUTCFullYear() > 9999) falhar('A data calculada está fora do intervalo aceito.');
    return d.toISOString().slice(0, 10);
  };
  const somar = (s, n) => { const d = em(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
  const somarMeses = (s, n) => {
    const d = em(s), dia = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + n);
    const ultimo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(dia, ultimo)); // 31/01 + 1 mês = 28/02
    return iso(d);
  };
  const entre = (a, b) => Math.round((em(b) - em(a)) / DIA);
  const ehData = (v) => v !== null && typeof v === 'object' && 'data' in v;
  const ehPeriodo = (v) => v !== null && typeof v === 'object' && 'inicio' in v;
  const vazio = (v) => v === null || v === '' || (ehPeriodo(v) && !v.inicio);
  function lerData(s) {
    const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s.trim());
    const texto = br ? `${br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}` : s.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return null;
    const d = em(texto);
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === texto ? texto : null;
  }
  const dataBR = (s) => s.split('-').reverse().join('/');

  // ---------------------------------------------------------------- conversões
  function numero(v) {
    if (v === null || v === '') return 0;
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'string') {
      const n = Number(v.trim().replace(/^R\$\s*/i, '').replace(/\.(?=\d{3}(\D|$))/g, (p, _q, i, s) => (s.includes(',') ? '' : p)).replace(',', '.'));
      if (v.trim() && Number.isFinite(n)) return n;
      return falhar(`“${v.slice(0, 40)}” não é um número.`);
    }
    return falhar(ehData(v) ? 'Use DIAS para fazer contas entre datas.' : 'Um período não é um número. Use INÍCIO, TÉRMINO ou DIAS.');
  }
  function data(v) {
    if (ehData(v)) return v.data;
    if (typeof v === 'string' && lerData(v)) return lerData(v);
    if (vazio(v)) return falhar('Falta uma data.');
    return falhar('O valor informado não é uma data.');
  }
  function texto(v) {
    if (v === null) return '';
    if (typeof v === 'string') return v;
    if (typeof v === 'boolean') return v ? 'Sim' : 'Não';
    if (typeof v === 'number') return Number.isFinite(v) ? v.toLocaleString('pt-BR', { maximumFractionDigits: 10, useGrouping: false }) : falhar('A conta não tem resultado.');
    if (ehData(v)) return dataBR(v.data);
    return v.inicio ? `${dataBR(v.inicio)} - ${dataBR(v.fim || v.inicio)}` : '';
  }
  function logico(v) {
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0;
    if (vazio(v)) return false;
    return falhar('A condição precisa ser uma comparação, como {Horas} > 10.');
  }
  const semAcento = (s) => s.normalize('NFD').replace(/\p{M}/gu, '');
  function comparar(a, b) {
    if (ehPeriodo(a) || ehPeriodo(b)) falhar('Um período não pode ser comparado. Use INÍCIO ou TÉRMINO.');
    if (ehData(a) || ehData(b)) {
      if (vazio(a) || vazio(b)) return vazio(a) && vazio(b) ? 0 : NaN; // sem data: só "diferente" é verdadeiro
      const x = data(a), y = data(b);
      return x < y ? -1 : x > y ? 1 : 0;
    }
    if (typeof a === 'string' || typeof b === 'string') {
      const x = texto(a).trim().toLocaleLowerCase('pt-BR'), y = texto(b).trim().toLocaleLowerCase('pt-BR');
      return x === y ? 0 : x.localeCompare(y, 'pt-BR', { numeric: true });
    }
    return numero(a) - numero(b);
  }

  // ---------------------------------------------------------------- funções
  const nums = (vs) => vs.filter((v) => !vazio(v)).map(numero);
  const inteiro = (v) => Math.trunc(numero(v));
  const arredondar = (n, casas, modo = Math.round) => {
    const c = Math.max(-10, Math.min(10, casas)), s = n < 0 ? -1 : 1;
    const f = Number(`${Math.abs(n)}e${c}`);
    return Number.isFinite(f) ? s * Number(`${modo(f)}e${-c}`) : n;
  };
  const util = (dia, c) => { const s = em(dia).getUTCDay(); return s !== 0 && s !== 6 && !c.feriado?.(dia); };
  const LIMITE_DIAS = 20000;
  function diasUteis(a, b, c) {
    if (a > b) return -diasUteis(b, a, c);
    if (entre(a, b) > LIMITE_DIAS) falhar('O período é longo demais para contar dias úteis.');
    let n = 0;
    for (let d = a; d <= b; d = somar(d, 1)) if (util(d, c)) n += 1;
    return n;
  }
  function somarUteis(d, n, c) {
    if (Math.abs(n) > LIMITE_DIAS / 2) falhar('São dias úteis demais para somar.');
    const passo = n < 0 ? -1 : 1;
    for (let falta = Math.abs(n), k = 0; falta > 0 && k < LIMITE_DIAS; k += 1) {
      d = somar(d, passo);
      if (util(d, c)) falta -= 1;
    }
    return d;
  }
  const ponta = (v, k) => (ehPeriodo(v) ? (v[k] ? { data: v[k] } : null) : vazio(v) ? null : { data: data(v) });
  const par = (v) => (v.length === 1 && ehPeriodo(v[0]) ? [ponta(v[0], 'inicio'), ponta(v[0], 'fim')] : v);

  /** "14:30" em minutos desde a meia-noite. */
  function minutos(v) {
    const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(typeof v === 'string' ? v.trim() : '');
    return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : falhar('O valor informado não é uma hora, como 14:30.');
  }
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const SEMANA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  /** "DD/MM/AAAA", "D de MMMM", "dddd"… Só troca palavras feitas inteiramente de D, M e A (ou Y); o resto fica como está. */
  function formatarData(dia, formato) {
    const d = em(dia), n = d.getUTCDate(), m = d.getUTCMonth(), a = dia.slice(0, 4);
    const parte = (p) => {
      const k = p.toUpperCase().replace(/Y/g, 'A');
      return { D: n, DD: dia.slice(8), DO: `${n}º`, DDD: SEMANA[d.getUTCDay()].slice(0, 3), DDDD: SEMANA[d.getUTCDay()], M: m + 1, MM: dia.slice(5, 7), MMM: MESES[m].slice(0, 3), MMMM: MESES[m], AA: a.slice(2), AAAA: a }[k];
    };
    return formato.replace(/\p{L}+/gu, (palavra) => (palavra === 'Do' ? parte(palavra) : /^(a{4}|y{4}|aa|yy|m{1,4}|d{1,4})+$/i.test(palavra) ? palavra.replace(/a{4}|y{4}|aa|yy|m{1,4}|d{1,4}/gi, parte) : palavra));
  }
  /** "R$ #.##0,00", "$#,##0.00", "0,0%": o último sinal seguido só de zeros separa as casas; o texto em volta fica. Sai sempre à brasileira. */
  function comMascara(n, formato) {
    const [, antes, miolo, depois] = /^([^#0]*)([#0.,]*)([\s\S]*)$/.exec(formato);
    if (!/[#0]/.test(miolo)) falhar('O formato precisa ter # ou 0, como em "#.##0,00".');
    const fim = /[.,](0+)$/.exec(miolo), qtd = Math.min(10, fim ? fim[1].length : 0), inteira = fim ? miolo.slice(0, fim.index) : miolo;
    const valor = depois.trimStart().startsWith('%') ? n * 100 : n;
    const s = Math.abs(arredondar(valor, qtd)).toLocaleString('pt-BR', { minimumFractionDigits: qtd, maximumFractionDigits: qtd, useGrouping: /[.,]/.test(inteira) ? 'always' : false });
    return `${arredondar(valor, qtd) < 0 ? '-' : ''}${antes}${s}${depois}`;
  }

  /* nome: [mínimo, máximo de argumentos, cálculo, modelo, explicação]. Com `preguicosa`, recebe funções. */
  const LISTA = {
    SE: [2, 3, (a) => (logico(a[0]()) ? a[1]() : a[2] ? a[2]() : ''), 'SE(condição; se sim; se não)', 'Escolhe entre dois resultados.', 'IF'],
    E: [1, 30, (a) => a.every((x) => logico(x())), 'E(condição; condição)', 'Verdadeiro quando todas valem.', 'AND'],
    OU: [1, 30, (a) => a.some((x) => logico(x())), 'OU(condição; condição)', 'Verdadeiro quando alguma vale.', 'OR'],
    NÃO: [1, 1, (v) => !logico(v[0]), 'NÃO(condição)', 'Inverte a condição.', 'NOT'],
    VAZIO: [1, 1, (v, c) => { c.tratou = true; return vazio(v[0]); }, 'VAZIO({coluna})', 'Verdadeiro quando a célula está em branco.', 'ISBLANK', 'ÉCÉL.VAZIA'],
    CASO: [3, 40, (a) => {
      const v = a[0]();
      for (let i = 1; i + 1 < a.length; i += 2) if (comparar(v, a[i]()) === 0) return a[i + 1]();
      return a.length % 2 ? '' : a[a.length - 1]();
    }, 'CASO({Prioridade}; "Alta"; 3; "Média"; 2; 1)', 'Um resultado para cada valor. O último, sozinho, vale para o resto.', 'SWITCH', 'PARÂMETRO'],
    EXATO: [2, 2, (v) => texto(v[0]) === texto(v[1]), 'EXATO({a}; {b})', 'Verdadeiro quando são iguais, com as mesmas maiúsculas.', 'EXACT'],
    OUEXCLUSIVO: [1, 30, (v) => v.filter(logico).length % 2 === 1, 'OUEXCLUSIVO(condição; condição)', 'De duas condições, verdadeiro quando só uma vale.', 'XOR', 'XOU'],
    SEERRO: [2, 2, (a, c) => {
      try { return a[0](); } catch (e) { if (!(e instanceof ErroFormula)) throw e; c.tratou = true; return a[1](); }
    }, 'SEERRO(conta; se der erro)', 'Troca o erro por outro valor.', 'IFERROR'],

    SOMA: [1, 30, (v) => nums(v).reduce((a, n) => a + n, 0), 'SOMA({a}; {b})', 'Soma e ignora as células em branco.', 'SUM'],
    MÉDIA: [1, 30, (v) => { const n = nums(v); return n.length ? n.reduce((a, x) => a + x, 0) / n.length : null; }, 'MÉDIA({a}; {b})', 'Média das células preenchidas.', 'AVERAGE'],
    MÍNIMO: [1, 30, (v) => extremo(v, -1), 'MÍNIMO({a}; {b})', 'O menor número ou a data mais antiga.', 'MIN'],
    MÁXIMO: [1, 30, (v) => extremo(v, 1), 'MÁXIMO({a}; {b})', 'O maior número ou a data mais recente.', 'MAX'],
    ARRED: [1, 2, (v) => arredondar(numero(v[0]), v.length > 1 ? inteiro(v[1]) : 0), 'ARRED({valor}; 2)', 'Arredonda para as casas decimais pedidas.', 'ROUND'],
    ABS: [1, 1, (v) => Math.abs(numero(v[0])), 'ABS({valor})', 'O número sem o sinal.'],
    RAIZ: [1, 1, (v) => { const n = numero(v[0]); return n < 0 ? falhar('Não há raiz de número negativo.') : Math.sqrt(n); }, 'RAIZ({valor})', 'Raiz quadrada.', 'SQRT'],
    POTÊNCIA: [2, 2, (v) => numero(v[0]) ** numero(v[1]), 'POTÊNCIA({valor}; 2)', 'O mesmo que {valor} ^ 2.', 'POWER'],
    CONTAR: [1, 30, (v) => v.filter((x) => typeof x === 'number').length, 'CONTAR({a}; {b})', 'Quantos dos itens são números.', 'COUNT', 'CONT.NÚM'],
    ARREDCIMA: [1, 2, (v) => arredondar(numero(v[0]), v.length > 1 ? inteiro(v[1]) : 0, Math.ceil), 'ARREDCIMA({valor}; 0)', 'Arredonda sempre para cima.', 'ROUNDUP', 'ARREDONDAR.PARA.CIMA'],
    ARREDBAIXO: [1, 2, (v) => arredondar(numero(v[0]), v.length > 1 ? inteiro(v[1]) : 0, Math.floor), 'ARREDBAIXO({valor}; 0)', 'Arredonda sempre para baixo.', 'ROUNDDOWN', 'ARREDONDAR.PARA.BAIXO'],
    SUBTRAIR: [2, 2, (v) => operar('-', v[0], v[1]), 'SUBTRAIR({a}; {b})', 'O mesmo que {a} - {b}.', 'MINUS'],
    MULTIPLICAR: [2, 2, (v) => operar('*', v[0], v[1]), 'MULTIPLICAR({a}; {b})', 'O mesmo que {a} * {b}.', 'MULTIPLY'],
    DIVIDIR: [2, 2, (v) => operar('/', v[0], v[1]), 'DIVIDIR({a}; {b})', 'O mesmo que {a} / {b}.', 'DIVIDE'],
    LOG: [1, 2, (v) => {
      const n = numero(v[0]), base = v.length > 1 ? numero(v[1]) : 10;
      if (n <= 0 || base <= 0 || base === 1) falhar('LOG pede números maiores que zero e uma base diferente de 1.');
      return arredondar(Math.log(n) / Math.log(base), 10);
    }, 'LOG({valor}; 10)', 'O logaritmo do número na base pedida.'],
    MOD: [2, 2, (v) => { const d = numero(v[1]); if (!d) falhar('Divisão por zero.'); const n = numero(v[0]); return n - d * Math.floor(n / d); }, 'MOD({valor}; 7)', 'O resto da divisão.'],
    PI: [0, 0, () => Math.PI, 'PI()', 'O número π.'],

    HOJE: [0, 0, (_v, c) => ({ data: c.hoje }), 'HOJE()', 'A data de hoje.', 'TODAY'],
    DATA: [3, 3, (v) => { const d = lerData(`${inteiro(v[2])}/${inteiro(v[1])}/${String(inteiro(v[0])).padStart(4, '0')}`); return d ? { data: d } : falhar('Esta data não existe.'); }, 'DATA(2027; 1; 31)', 'Monta uma data com ano, mês e dia.', 'DATE'],
    INÍCIO: [1, 1, (v) => ponta(v[0], 'inicio'), 'INÍCIO({Cronograma})', 'O primeiro dia do período.', 'START'],
    TÉRMINO: [1, 1, (v) => ponta(v[0], 'fim'), 'TÉRMINO({Cronograma})', 'O último dia do período.', 'FIM', 'END'],
    DIAS: [1, 2, (v) => { const [a, b] = par(v); return v.length === 1 ? entre(data(a), data(b)) + 1 : entre(data(b), data(a)); }, 'DIAS({Prazo}; HOJE())', 'Dias corridos da segunda data até a primeira. Com um cronograma, a duração dele.', 'DAYS'],
    DIASÚTEIS: [1, 2, (v, c) => { const [a, b] = par(v); return diasUteis(data(a), data(b), c); }, 'DIASÚTEIS({início}; {fim})', 'Dias úteis entre as datas, contando as duas.', 'DIATRABALHOTOTAL', 'WORKDAYS', 'NETWORKDAYS'],
    SOMADIAS: [2, 2, (v) => ({ data: somar(data(v[0]), inteiro(v[1])) }), 'SOMADIAS({Prazo}; 15)', 'Soma dias corridos a uma data.', 'ADDDAYS'],
    SUBTRAIRDIAS: [2, 2, (v) => ({ data: somar(data(v[0]), -inteiro(v[1])) }), 'SUBTRAIRDIAS({Prazo}; 15)', 'Tira dias corridos de uma data.', 'SUBTRACTDAYS'],
    SOMADIASÚTEIS: [2, 2, (v, c) => ({ data: somarUteis(data(v[0]), inteiro(v[1]), c) }), 'SOMADIASÚTEIS({Prazo}; 5)', 'Soma dias úteis a uma data.', 'DIATRABALHO', 'WORKDAY'],
    SOMAMESES: [2, 2, (v) => ({ data: somarMeses(data(v[0]), inteiro(v[1])) }), 'SOMAMESES({Prazo}; 12)', 'Soma meses a uma data.', 'DATAM', 'EDATE'],
    ANO: [1, 1, (v) => em(data(ponta(v[0], 'inicio'))).getUTCFullYear(), 'ANO({Prazo})', 'O ano da data.', 'YEAR'],
    MÊS: [1, 1, (v) => em(data(ponta(v[0], 'inicio'))).getUTCMonth() + 1, 'MÊS({Prazo})', 'O mês da data, de 1 a 12.', 'MONTH'],
    DIA: [1, 1, (v) => em(data(ponta(v[0], 'inicio'))).getUTCDate(), 'DIA({Prazo})', 'O dia do mês.', 'DAY'],
    DIASEMANA: [1, 1, (v) => SEMANA[em(data(ponta(v[0], 'inicio'))).getUTCDay()], 'DIASEMANA({Prazo})', 'O nome do dia da semana.', 'DIA.DA.SEMANA', 'WEEKDAY'],

    SEMANA: [1, 1, (v) => { const d = data(ponta(v[0], 'inicio')), um = `${d.slice(0, 4)}-01-01`; return Math.floor((entre(um, d) + em(um).getUTCDay()) / 7) + 1; }, 'SEMANA({Prazo})', 'O número da semana no ano, contando de domingo a sábado.', 'WEEKNUM', 'NÚMSEMANA'],
    SEMANAISO: [1, 1, (v) => { const d = data(ponta(v[0], 'inicio')), quinta = somar(d, 3 - ((em(d).getUTCDay() + 6) % 7)); return Math.floor(entre(`${quinta.slice(0, 4)}-01-01`, quinta) / 7) + 1; }, 'SEMANAISO({Prazo})', 'O número da semana no ano, de segunda a domingo (norma ISO).', 'ISOWEEKNUM', 'NÚMSEMANAISO'],
    FORMATARDATA: [1, 2, (v) => formatarData(data(ponta(v[0], 'inicio')), v.length > 1 ? texto(v[1]) : 'DD/MM/AAAA'), 'FORMATARDATA({Prazo}; "DD/MMM/AA")', 'A data escrita como você quiser: DDDD é o dia da semana e MMMM, o mês.', 'FORMATDATE'],
    HORA: [1, 1, (v) => (vazio(v[0]) ? null : Math.floor(minutos(v[0]) / 60)), 'HORA({Início da reunião})', 'A hora de uma coluna Hora, de 0 a 23.', 'HOUR'],
    MINUTO: [1, 1, (v) => (vazio(v[0]) ? null : minutos(v[0]) % 60), 'MINUTO({Início da reunião})', 'Os minutos de uma coluna Hora, de 0 a 59.', 'MINUTE'],
    DIFHORAS: [2, 2, (v) => {
      if (v.some(vazio)) return null;
      const n = minutos(v[0]) - minutos(v[1]), p = (x) => String(x).padStart(2, '0');
      return `${n < 0 ? '-' : ''}${p(Math.floor(Math.abs(n) / 60))}:${p(Math.abs(n) % 60)}`;
    }, 'DIFHORAS({Saída}; {Entrada})', 'O tempo entre duas colunas Hora, como 03:30.', 'HOURSDIFF'],
    CONCATENAR: [1, 30, (v) => v.map(texto).join(''), 'CONCATENAR({a}; " - "; {b})', 'Junta textos. O mesmo que {a} & {b}.', 'CONCAT', 'CONCATENATE'],
    MAIÚSCULA: [1, 1, (v) => texto(v[0]).toLocaleUpperCase('pt-BR'), 'MAIÚSCULA({Tarefa})', 'Tudo em letras maiúsculas.', 'UPPER'],
    MINÚSCULA: [1, 1, (v) => texto(v[0]).toLocaleLowerCase('pt-BR'), 'MINÚSCULA({Tarefa})', 'Tudo em letras minúsculas.', 'LOWER'],
    ESQUERDA: [1, 2, (v) => [...texto(v[0])].slice(0, v.length > 1 ? Math.max(0, inteiro(v[1])) : 1).join(''), 'ESQUERDA({Código}; 3)', 'As primeiras letras do texto.', 'LEFT'],
    DIREITA: [1, 2, (v) => { const s = [...texto(v[0])], n = v.length > 1 ? Math.max(0, inteiro(v[1])) : 1; return n ? s.slice(-n).join('') : ''; }, 'DIREITA({Código}; 3)', 'As últimas letras do texto.', 'RIGHT'],
    'NÚM.CARACT': [1, 1, (v) => [...texto(v[0])].length, 'NÚM.CARACT({Tarefa})', 'Quantas letras o texto tem.', 'LEN'],
    SUBSTITUIR: [3, 3, (v) => (texto(v[1]) ? texto(v[0]).replaceAll(texto(v[1]), texto(v[2]).replaceAll('$', '$$$$')) : texto(v[0])).slice(0, 4000), 'SUBSTITUIR({Código}; "-"; "/")', 'Troca um trecho por outro.', 'SUBSTITUTE'],
    MUDAR: [4, 4, (v) => { const s = [...texto(v[0])], i = Math.max(0, inteiro(v[1]) - 1); s.splice(i, Math.max(0, inteiro(v[2])), texto(v[3])); return s.join(''); }, 'MUDAR({Código}; 1; 2; "AB")', 'Troca letras pela posição: a partir da 1ª, duas letras.', 'REPLACE'],
    REPETIR: [2, 2, (v) => { const s = texto(v[0]), n = Math.max(0, inteiro(v[1])); return s && s.length * n > 4000 ? falhar('O texto repetido fica longo demais.') : s.repeat(s ? n : 0); }, 'REPETIR("★"; 3)', 'Repete o texto quantas vezes você pedir.', 'REPT'],
    ARRUMAR: [1, 1, (v) => texto(v[0]).trim().replace(/ +/g, ' '), 'ARRUMAR({Tarefa})', 'Tira os espaços que sobram.', 'TRIM'],
    PROCURAR: [2, 3, (v) => {
      const simples = (x) => [...texto(x)].map((l) => semAcento(l).toLocaleLowerCase('pt-BR') || l);
      const o = simples(v[0]), onde = simples(v[1]);
      for (let i = Math.max(0, v.length > 2 ? inteiro(v[2]) - 1 : 0); i + o.length <= onde.length; i += 1) if (o.every((l, k) => l === onde[i + k])) return i + 1;
      return 0;
    }, 'PROCURAR("bomba"; {Tarefa})', 'A posição do texto na célula, ou 0 quando ele não aparece.', 'SEARCH', 'LOCALIZAR'],
    CONTÉM: [2, 2, (v) => semAcento(texto(v[0]).toLocaleLowerCase('pt-BR')).includes(semAcento(texto(v[1]).toLocaleLowerCase('pt-BR'))), 'CONTÉM({Tarefa}; "bomba")', 'Verdadeiro quando o texto aparece na célula.', 'CONTAINS'],
    TEXTO: [1, 2, (v) => {
      if (v.length === 1) return texto(v[0]);
      if (typeof v[1] === 'string' && !/^\s*\d+\s*$/.test(v[1])) return ehData(v[0]) ? formatarData(v[0].data, v[1]) : comMascara(numero(v[0]), v[1]);
      return arredondar(numero(v[0]), casas(v[1])).toLocaleString('pt-BR', { signDisplay: 'negative', minimumFractionDigits: casas(v[1]), maximumFractionDigits: casas(v[1]) });
    }, 'TEXTO({valor}; "R$ #.##0,00")', 'O número como texto, com o formato ou só as casas pedidas.', 'TEXT'],
  };
  const casas = (v) => Math.max(0, Math.min(10, inteiro(v)));
  const PREGUICOSAS = new Set(['SE', 'E', 'OU', 'SEERRO', 'CASO']);
  function extremo(v, sentido) {
    const cheios = v.filter((x) => !vazio(x));
    if (!cheios.length) return null;
    if (!cheios.some(ehData)) return cheios.map(numero).reduce((a, n) => ((n - a) * sentido > 0 ? n : a));
    return { data: cheios.map(data).reduce((a, d) => ((d > a ? 1 : -1) * sentido > 0 ? d : a)) };
  }
  const CATEGORIAS = [
    ['Condição', ['SE', 'E', 'OU', 'NÃO', 'CASO', 'VAZIO', 'SEERRO', 'EXATO', 'OUEXCLUSIVO']],
    ['Números', ['SOMA', 'MÉDIA', 'MÍNIMO', 'MÁXIMO', 'ARRED', 'ARREDCIMA', 'ARREDBAIXO', 'CONTAR', 'ABS', 'SUBTRAIR', 'MULTIPLICAR', 'DIVIDIR', 'MOD', 'POTÊNCIA', 'RAIZ', 'LOG', 'PI']],
    ['Datas e horas', ['HOJE', 'DIAS', 'DIASÚTEIS', 'SOMADIAS', 'SUBTRAIRDIAS', 'SOMADIASÚTEIS', 'SOMAMESES', 'INÍCIO', 'TÉRMINO', 'FORMATARDATA', 'ANO', 'MÊS', 'DIA', 'DIASEMANA', 'SEMANA', 'SEMANAISO', 'DATA', 'HORA', 'MINUTO', 'DIFHORAS']],
    ['Texto', ['CONCATENAR', 'MAIÚSCULA', 'MINÚSCULA', 'ESQUERDA', 'DIREITA', 'NÚM.CARACT', 'CONTÉM', 'PROCURAR', 'SUBSTITUIR', 'MUDAR', 'ARRUMAR', 'REPETIR', 'TEXTO']],
  ];
  const chave = (nome) => semAcento(nome.toUpperCase()).replace(/[._]/g, '');
  const POR_NOME = new Map();
  for (const [nome, [, , , , , ...outros]] of Object.entries(LISTA)) for (const n of [nome, ...outros]) POR_NOME.set(chave(n), nome);

  // ---------------------------------------------------------------- leitura
  function separar(fonte) {
    const fichas = [];
    let i = 0;
    while (i < fonte.length) {
      const resto = fonte.slice(i);
      let m;
      if ((m = /^\s+/.exec(resto))) { i += m[0].length; continue; }
      if (resto[0] === '{') {
        const fim = fonte.indexOf('}', i);
        if (fim < 0) falhar('Falta fechar a chave } da coluna.');
        fichas.push({ t: 'ref', v: fonte.slice(i + 1, fim).trim(), i });
        i = fim + 1;
        continue;
      }
      if (/^["“”]/.test(resto)) {
        m = /^["“”]((?:[^"“”]|"")*)["“”]/.exec(resto);
        if (!m) falhar('Falta fechar as aspas do texto.');
        fichas.push({ t: 'texto', v: m[1].replaceAll('""', '"'), i });
      // depois de um valor, a vírgula separa itens: ROUND({a},2). Entre dois números colados ela é o decimal: 1,5
      } else if ((m = (['num', 'texto', 'ref', ')'].includes(fichas[fichas.length - 1]?.t) ? /^\d+(?:[.,]\d+)?/ : /^(\d+(?:[.,]\d+)?|[.,]\d+)/).exec(resto))) fichas.push({ t: 'num', v: Number(m[0].replace(',', '.')), i });
      else if ((m = /^[\p{L}_][\p{L}\p{M}\d_.]*/u.exec(resto))) fichas.push({ t: 'nome', v: m[0], i });
      else if ((m = /^(<=|>=|<>|!=|[-+*/^&=<>%();,])/.exec(resto))) fichas.push({ t: m[0] === ',' ? ';' : m[0] === '!=' ? '<>' : m[0], i });
      else falhar(`Não entendi “${[...resto][0]}”.`);
      i += m[0].length;
    }
    return fichas;
  }
  /** `=A + B` vira árvore. `achar(nome)` devolve o id da coluna escrita entre chaves, ou '' se não existir. */
  function analisar(fonte, achar = (id) => id) {
    const corpo = String(fonte ?? '').trim().replace(/^=/, '');
    if (!corpo.trim()) falhar('Escreva a fórmula.');
    if (corpo.length > MAX) falhar(`A fórmula passou de ${MAX} caracteres.`);
    const fichas = separar(corpo), refs = new Set();
    let p = 0, fundo = 0;
    const ver = (...ts) => p < fichas.length && ts.includes(fichas[p].t);
    const nivel = (ops, abaixo) => () => {
      let a = abaixo();
      while (ver(...ops)) { const op = fichas[p++].t; a = { t: 'op', op, a, b: abaixo() }; }
      return a;
    };
    function atomo() {
      const f = fichas[p++];
      if (!f) falhar('A fórmula está incompleta.');
      if (f.t === 'num' || f.t === 'texto') return { t: 'val', v: f.v };
      if (f.t === 'ref') {
        const id = achar(f.v);
        if (!id) falhar(`Não existe a coluna “${f.v}”.`);
        refs.add(id);
        return { t: 'ref', id };
      }
      if (f.t === '(') {
        const a = expressao();
        if (!ver(')')) falhar('Falta fechar um parêntese.');
        p++;
        return a;
      }
      if (f.t === 'nome') {
        const k = chave(f.v);
        if (!ver('(')) {
          if (k === 'VERDADEIRO' || k === 'TRUE') return { t: 'val', v: true };
          if (k === 'FALSO' || k === 'FALSE') return { t: 'val', v: false };
          return falhar(POR_NOME.has(k) ? `Falta abrir parênteses depois de ${POR_NOME.get(k)}.` : `Não entendi “${f.v}”. Escreva textos entre aspas e colunas entre chaves.`);
        }
        const nome = POR_NOME.get(k);
        if (!nome) falhar(`A função ${f.v} não existe aqui.`);
        p++;
        const args = [];
        if (!ver(')')) do args.push(expressao()); while (ver(';') && ++p);
        if (!ver(')')) falhar(`Falta fechar o parêntese de ${nome}.`);
        p++;
        const [min, max, , modelo] = LISTA[nome];
        if (args.length < min || args.length > max) falhar(`Confira os itens de ${nome}: ${modelo}. Separe-os com ponto e vírgula.`);
        // WORKDAYS vem de quem escreve a data final primeiro; aqui vale nas duas ordens
        return k === 'WORKDAYS' ? { t: 'fn', nome: 'ABS', args: [{ t: 'fn', nome, args }] } : { t: 'fn', nome, args };
      }
      return falhar(f.t === ')' || f.t === ';' ? 'A fórmula está incompleta.' : `O sinal ${f.t} está fora do lugar.`);
    }
    function sufixo() {
      let a = atomo();
      while (ver('%')) { p++; a = { t: 'pct', a }; }
      return a;
    }
    function sinal() {
      if (ver('-')) { p++; return { t: 'neg', a: sinal() }; }
      if (ver('+')) { p++; return sinal(); }
      return sufixo();
    }
    const potencia = nivel(['^'], sinal), produto = nivel(['*', '/'], potencia), soma = nivel(['+', '-'], produto);
    const juncao = nivel(['&'], soma), comparacao = nivel(['=', '<>', '<', '>', '<=', '>='], juncao);
    function expressao() {
      if (++fundo > 60) falhar('A fórmula tem parênteses demais.');
      const a = comparacao();
      fundo--;
      return a;
    }
    const arvore = expressao();
    if (p < fichas.length) {
      const f = fichas[p];
      falhar(f.t === ')' ? 'Há um parêntese a mais.' : f.t === ';' ? 'O ponto e vírgula só separa itens dentro de uma função.' : 'Falta um sinal entre dois valores, como + ou &.');
    }
    return { arvore, refs: [...refs] };
  }

  // ---------------------------------------------------------------- cálculo
  function operar(op, a, b) {
    if (op === '&') return texto(a) + texto(b);
    if (['=', '<>', '<', '>', '<=', '>='].includes(op)) {
      const c = comparar(a, b);
      return { '=': c === 0, '<>': c !== 0, '<': c < 0, '>': c > 0, '<=': c <= 0, '>=': c >= 0 }[op];
    }
    if (op === '+' || op === '-') {
      if (ehData(a) && ehData(b)) return op === '-' ? entre(b.data, a.data) : falhar('Não dá para somar duas datas.');
      if (ehData(a)) return vazio(b) && b !== 0 ? a : { data: somar(a.data, (op === '-' ? -1 : 1) * inteiro(b)) };
      if (ehData(b)) return op === '+' ? (vazio(a) ? b : { data: somar(b.data, inteiro(a)) }) : falhar('Falta uma data.');
    }
    const x = numero(a), y = numero(b);
    if (op === '/' && !y) falhar('Divisão por zero.');
    return { '+': x + y, '-': x - y, '*': x * y, '/': x / y, '^': x ** y }[op];
  }
  /** `ctx`: { valor(id), hoje, feriado(dia) }. Devolve { v } ou { erro }; em branco quando nada foi preenchido. */
  function calcular({ arvore, refs }, ctx) {
    const c = { hoje: ctx.hoje, feriado: ctx.feriado, tratou: false };
    const lidos = new Map();
    const ler = (id) => {
      if (!lidos.has(id)) lidos.set(id, ctx.valor(id));
      return lidos.get(id);
    };
    function visitar(n) {
      switch (n.t) {
        case 'val': return n.v;
        case 'ref': return ler(n.id);
        case 'neg': return -numero(visitar(n.a));
        case 'pct': return numero(visitar(n.a)) / 100;
        case 'op': return operar(n.op, visitar(n.a), visitar(n.b));
        default: {
          const f = LISTA[n.nome][2];
          return PREGUICOSAS.has(n.nome) ? f(n.args.map((a) => () => visitar(a)), c) : f(n.args.map(visitar), c);
        }
      }
    }
    // uma linha ainda sem dados mostra a célula em branco, e não zero nem erro
    const semDados = () => refs.length > 0 && !c.tratou && refs.every((id) => {
      try { return vazio(ler(id)); } catch (e) { if (e instanceof ErroFormula) return false; throw e; }
    });
    try {
      const v = visitar(arvore);
      if (typeof v === 'number' && !Number.isFinite(v)) falhar('A conta não tem resultado.');
      return { v: typeof v === 'number' && semDados() ? null : typeof v === 'string' ? v.slice(0, 4000) : v };
    } catch (e) {
      if (!(e instanceof ErroFormula)) throw e;
      return semDados() ? { v: null } : { erro: e.message };
    }
  }

  // ---------------------------------------------------------------- nomes de coluna na tela, ids no arquivo
  /** Um nome por coluna, sem chaves e sem repetição: a segunda “Horas” vira “Horas (2)”. */
  function rotular(colunas) {
    const usados = new Set(), mapa = new Map();
    for (const { id, nome } of colunas) {
      const base = nome.replace(/[{}]/g, '').trim() || id;
      let r = base;
      for (let n = 2; usados.has(chaveNome(r)); n++) r = `${base} (${n})`;
      usados.add(chaveNome(r));
      mapa.set(id, r);
    }
    return mapa;
  }
  const chaveNome = (s) => semAcento(s.trim().toLocaleLowerCase('pt-BR')).replace(/\s+/g, ' ');
  // o que está entre aspas é texto e não muda
  const trocar = (fonte, f) => fonte.replace(/["“”](?:[^"“”]|"")*["“”]|\{([^}]*)\}/g, (tudo, ref) => (ref === undefined ? tudo : `{${f(ref.trim())}}`));
  const paraTela = (fonte, colunas) => { const m = rotular(colunas); return trocar(fonte, (id) => m.get(id) || `coluna removida`); };
  const PONTA = /^(.+?)\s*#\s*(start|in[ií]cio|end|fim|t[eé]rmino)$/i;
  /** {Cronograma#End}, como em outros programas, é o mesmo que TÉRMINO({Cronograma}). */
  const trocarPontas = (fonte, existe) => fonte.replace(/["“”](?:[^"“”]|"")*["“”]|\{([^}]*)\}/g, (tudo, ref) => {
    const m = ref !== undefined && !existe(ref) && PONTA.exec(ref.trim());
    return m && existe(m[1]) ? `${/^(start|in)/i.test(m[2]) ? 'INÍCIO' : 'TÉRMINO'}({${m[1]}})` : tudo;
  });
  function paraArquivo(fonte, colunas) {
    const ids = new Map([...rotular(colunas)].map(([id, nome]) => [chaveNome(nome), id]));
    fonte = trocarPontas(fonte, (nome) => ids.has(chaveNome(nome)));
    const achar = (nome) => ids.get(chaveNome(nome)) || '';
    analisar(fonte, achar); // recusa antes de guardar
    return '=' + trocar(fonte.trim().replace(/^=/, '').trim(), achar);
  }
  /** A fórmula em pedaços para pintar na tela: [{ t, v }]. Aceita o que ainda está pela metade; juntos, os pedaços são o texto igual. */
  function colorir(fonte, colunas) {
    const nomes = new Set([...rotular(colunas).values()].map(chaveNome)), existe = (nome) => nomes.has(chaveNome(nome));
    const pedacos = [];
    for (const { 0: v, index } of fonte.matchAll(/["“”](?:[^"“”]|"")*["“”]?|\{[^}]*\}?|\d+(?:[.,]\d+)?|[\p{L}_][\p{L}\p{M}\d_.]*|[()]|<=|>=|<>|!=|[-+*/^&=<>%;,]|\s+|[^]/gu)) {
      let t = '';
      if (/^["“”]/.test(v)) t = 'texto';
      else if (v[0] === '{') {
        const nome = v.slice(1, v.endsWith('}') ? -1 : undefined), ponta = PONTA.exec(nome.trim());
        t = existe(nome) || (ponta && existe(ponta[1])) ? 'ref' : v.endsWith('}') ? 'sem' : 'ref';
      } else if (/^\d/.test(v)) t = 'num';
      else if (/^[\p{L}_]/u.test(v)) {
        const k = chave(v);
        t = /^\s*\(/.test(fonte.slice(index + v.length)) ? (POR_NOME.has(k) ? 'fn' : 'sem') : ['VERDADEIRO', 'FALSO', 'TRUE', 'FALSE'].includes(k) ? 'num' : '';
      } else if (/^[()]/.test(v)) t = 'par';
      else if (/^[-+*/^&=<>%;,!]/.test(v)) t = 'op';
      pedacos.push({ t, v });
    }
    return pedacos;
  }
  const referencias = (fonte) => { const ids = []; trocar(fonte, (id) => { ids.push(id); return id; }); return ids; };

  const api = {
    ErroFormula, MAX, analisar, calcular, texto, ehData, ehPeriodo, vazio, dataBR, paraTela, paraArquivo, referencias, rotular, colorir,
    funcoes: CATEGORIAS.map(([nome, lista]) => [nome, lista.map((f) => ({ nome: f, modelo: LISTA[f][3], dica: LISTA[f][4], outros: LISTA[f].slice(5) }))]),
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.orbitaFormulas = api;
})(typeof window === 'undefined' ? globalThis : window);
