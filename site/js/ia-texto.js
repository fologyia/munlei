/* A resposta da IA em HTML: negrito, itálico, código, títulos, listas e tabelas simples. Tudo é escapado antes.
   Só endereços do próprio Órbita viram link: um texto lido num quadro não pode levar a pessoa para fora por aqui. */
((raiz) => {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function trecho(texto) {
    const prontos = [], guardar = (html) => `\uE000${prontos.push(html) - 1}\uE001`;
    const s = texto.replace(/[\uE000\uE001]/g, '')
      .replace(/`([^`\n]+)`/g, (_, codigo) => guardar(`<code>${esc(codigo)}</code>`))
      .replace(/\[([^\]\n]+)\]\((\/app\/[^\s)]*)\)/g, (_, nome, url) => guardar(`<a href="${esc(url)}">${esc(nome)}</a>`))
      .replace(/\[([^\]\n]+)\]\(([^\s)]+)\)/g, '$1 ($2)');
    return esc(s)
      .replace(/\*\*(?=\S)([^\n]*?\S)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^\p{L}\p{N}*])\*(?=[^\s*])([^*\n]*[^\s*])\*(?![\p{L}\p{N}*])/gu, '$1<em>$2</em>')
      .replace(/(^|[^\p{L}\p{N}_])_(?=[^\s_])([^_\n]*[^\s_])_(?![\p{L}\p{N}_])/gu, '$1<em>$2</em>')
      .replace(/\uE000(\d+)\uE001/g, (_, i) => prontos[i]);
  }

  const celulas = (linha) => linha.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  const DIVISA = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

  function formatar(texto) {
    const linhas = String(texto ?? '').replace(/\r/g, '').split('\n'), saida = [];
    let paragrafo = [], lista = null;
    const fechar = () => {
      if (paragrafo.length) saida.push(`<p>${paragrafo.join('<br>')}</p>`);
      if (lista) saida.push(`<${lista.tipo}>${lista.itens.map((i) => `<li>${i}</li>`).join('')}</${lista.tipo}>`);
      paragrafo = [];
      lista = null;
    };
    for (let i = 0; i < linhas.length; i++) {
      const linha = linhas[i];
      const item = /^\s*(?:([-*•])|\d{1,3}[.)])\s+(.+)$/.exec(linha), titulo = /^\s*#{1,6}\s+(.+)$/.exec(linha);
      if (linha.includes('|') && DIVISA.test(linhas[i + 1] || '') && linhas[i + 1].includes('|')) {
        fechar();
        const cab = celulas(linha), corpo = [];
        for (i += 2; i < linhas.length && linhas[i].includes('|'); i++) corpo.push(celulas(linhas[i]));
        i--;
        saida.push(`<div class="ia-tabela"><table><thead><tr>${cab.map((c) => `<th>${trecho(c)}</th>`).join('')}</tr></thead><tbody>${corpo.map((l) => `<tr>${cab.map((_, k) => `<td>${trecho(l[k] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      } else if (titulo) {
        fechar();
        saida.push(`<h4>${trecho(titulo[1])}</h4>`);
      } else if (item) {
        const tipo = item[1] ? 'ul' : 'ol';
        if (paragrafo.length || (lista && lista.tipo !== tipo)) fechar();
        (lista ||= { tipo, itens: [] }).itens.push(trecho(item[2]));
      } else if (!linha.trim()) fechar();
      else {
        if (lista) fechar();
        paragrafo.push(trecho(linha.trim()));
      }
    }
    fechar();
    return saida.join('');
  }

  const api = { formatar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.orbitaTextoIA = api;
})(typeof window === 'undefined' ? globalThis : window);
