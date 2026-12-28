/* Texto com formato das conversas: do que a pessoa escreve (com marcas) para HTML, e a barra que põe as marcas.
   O texto guardado continua simples: negrito é **assim**, item de lista começa com "- ". */
((raiz) => {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const PRONTO = /\uE000(\d+)\uE001/g;

  function formatar(texto) {
    // o que não pode ser relido como marca (código, link e menção) sai do texto e volta no fim
    const prontos = [], guardar = (html) => `\uE000${prontos.push(html) - 1}\uE001`;
    let s = String(texto ?? '').replace(/[\uE000\uE001]/g, '')
      .replace(/`([^`\n]+)`/g, (_, codigo) => guardar(`<code>${esc(codigo)}</code>`))
      .replace(/@\[([^\]\n]+)\]\{([a-z0-9_-]+)\}/gi, (_, nome) => guardar(`<mark class="qi-mention">@${esc(nome)}</mark>`))
      .replace(/https?:\/\/[^\s<>\uE000]+/g, (bruto) => {
        const sobra = /(?:\*\*|__|~~|[.,;:!?_)])+$/.exec(bruto)?.[0] || '', fecha = sobra.startsWith(')') && bruto.includes('(') ? ')' : '';
        const url = bruto.slice(0, bruto.length - sobra.length) + fecha;
        return guardar(`<a target="_blank" rel="noopener" href="${esc(url)}">${esc(url)}</a>`) + sobra.slice(fecha.length);
      });
    s = esc(s)
      .replace(/\*\*(?=\S)([^\n]*?\S)\*\*/g, '<strong>$1</strong>')
      .replace(/__(?=\S)([^\n]*?\S)__/g, '<u>$1</u>')
      .replace(/~~(?=\S)([^\n]*?\S)~~/g, '<s>$1</s>')
      // só entre palavras: nome_de_arquivo continua como foi escrito
      .replace(/(^|[^\p{L}\p{N}_])_(?=[^\s_])([^_\n]*[^\s_])_(?![\p{L}\p{N}_])/gmu, '$1<em>$2</em>')
      .replace(/^## (.+)$/gm, '<strong class="qi-subtitulo">$1</strong>')
      .replace(/^&gt; ?(.+)$/gm, '<span class="qi-citacao">$1</span>')
      .replace(/^- \[([ xX])\] (.+)$/gm, (_, marca, nome) => `<span class="qi-bullet">${marca === ' ' ? '☐' : '☑'} ${nome}</span>`)
      .replace(/^[-*] (.+)$/gm, '<span class="qi-bullet">• $1</span>')
      .replace(/^(\d{1,3})\. (.+)$/gm, '<span class="qi-bullet">$1. $2</span>');
    return s.replace(PRONTO, (_, i) => prontos[i]);
  }

  /** Põe a marca dos dois lados da seleção, ou a tira se já estiver lá. Devolve { texto, inicio, fim }. */
  function envolver(texto, inicio, fim, marca) {
    const n = marca.length, dentro = texto.slice(inicio, fim);
    if (inicio >= n && texto.slice(inicio - n, inicio) === marca && texto.slice(fim, fim + n) === marca)
      return { texto: texto.slice(0, inicio - n) + dentro + texto.slice(fim + n), inicio: inicio - n, fim: fim - n };
    return { texto: texto.slice(0, inicio) + marca + dentro + marca + texto.slice(fim), inicio: inicio + n, fim: fim + n };
  }
  /** Põe o prefixo em cada linha da seleção, ou o tira se todas já o têm. "1. " numera. */
  function prefixar(texto, inicio, fim, prefixo) {
    const a = texto.lastIndexOf('\n', inicio - 1) + 1, achado = texto.indexOf('\n', Math.max(a, fim > inicio && texto[fim - 1] === '\n' ? fim - 1 : fim));
    const b = achado < 0 ? texto.length : achado, numera = prefixo === '1. ';
    const linhas = texto.slice(a, b).split('\n'), tem = (l) => (numera ? /^\d{1,3}\. /.test(l) : l.startsWith(prefixo) && (prefixo !== '- ' || !/^- \[[ xX]\] /.test(l)));
    const limpar = (l) => l.replace(/^(?:- \[[ xX]\] |- |\d{1,3}\. |## |> )/, '');
    const novas = linhas.every(tem) ? linhas.map(limpar) : linhas.map((l, i) => (numera ? `${i + 1}. ` : prefixo) + limpar(l));
    const meio = novas.join('\n'), so = linhas.length === 1;
    return { texto: texto.slice(0, a) + meio + texto.slice(b), inicio: so ? a + meio.length : a, fim: a + meio.length };
  }

  const BOTOES = [['data-marca="**"', 'Negrito (Ctrl+B)', '<b>B</b>'], ['data-marca="_"', 'Itálico (Ctrl+I)', '<i>I</i>'], ['data-marca="__"', 'Sublinhado (Ctrl+U)', '<u>U</u>'],
    ['data-marca="~~"', 'Tachado', '<s>S</s>'], ['data-prefixo="- "', 'Lista com marcadores', '•'], ['data-prefixo="1. "', 'Lista numerada', '1.'],
    ['data-prefixo="- [ ] "', 'Lista de verificação', '☑'], ['data-prefixo="## "', 'Subtítulo', 'H'], ['data-prefixo="&gt; "', 'Citação', '❝'], ['data-marca="`"', 'Código', '&lt;/&gt;'], ['data-link', 'Inserir link', '↗']];
  const barra = () => `<div class="qi-format" role="group" aria-label="Formato">${BOTOES.map(([dado, nome, sinal]) => `<button type="button" ${dado} title="${nome}" aria-label="${nome}">${sinal}</button>`).join('')}</div>`;
  const editorLink = () => '<div data-link-editor hidden><label>Link<input type="url" placeholder="https://"></label><button type="button" data-inserir-link>Inserir</button></div>';

  /** Aplica no campo e avisa quem guarda o rascunho. false quando passaria do limite. */
  function aplicar(campo, { marca, prefixo }) {
    const r = (marca ? envolver : prefixar)(campo.value, campo.selectionStart, campo.selectionEnd, marca || prefixo);
    if (campo.maxLength > 0 && r.texto.length > campo.maxLength) return false;
    campo.value = r.texto;
    campo.focus();
    campo.setSelectionRange(r.inicio, r.fim);
    campo.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  const atalho = (e) => ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey ? { b: '**', i: '_', u: '__' }[e.key.toLowerCase()] : undefined);

  const api = { formatar, envolver, prefixar, barra, editorLink, aplicar, atalho };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.orbitaTexto = api;
})(typeof window === 'undefined' ? globalThis : window);
