/* O movimento de arrastar no quadro: o que se arrasta voa inclinado junto do ponteiro e os vizinhos deslizam para abrir espaço.
   Só o visual fica aqui. Quem decide onde dá para soltar e o que muda são as telas (10-quadro.js e modulos-quadro.js), com os eventos
   nativos de arrastar. Quem pediu menos movimento no sistema vê as mesmas marcas, sem deslizar nem inclinar. */
window.orbitaArraste = (() => {
  'use strict';
  const calmo = window.matchMedia('(prefers-reduced-motion: reduce)');
  const CURVA = 'cubic-bezier(.2,.7,.3,1)';
  // a imagem que o navegador faria do elemento sai desbotada e reta; no lugar dela vai um ponto transparente
  const nada = new Image();
  nada.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  let voo = null, quadro = 0;

  function acompanhar(e) {
    if (!voo || (!e.clientX && !e.clientY)) return;
    voo.x = e.clientX;
    voo.y = e.clientY;
    quadro ||= requestAnimationFrame(() => { quadro = 0; if (voo) voo.el.style.translate = `${voo.x - voo.dx}px ${voo.y - voo.dy}px`; });
  }
  /** Começa o voo de `copia` (um elemento pronto, sem ids) a partir de `area`, o retângulo do original. */
  function voar(e, copia, raiz, area) {
    if (!nada.complete || !e.dataTransfer?.setDragImage) return;
    pousar();
    e.dataTransfer.setDragImage(nada, 0, 0);
    const el = document.createElement('div'), dx = Math.max(0, Math.min(e.clientX - area.left, area.width)), dy = e.clientY - area.top;
    el.className = 'qd-voo';
    el.setAttribute('aria-hidden', 'true');
    Object.assign(el.style, { width: `${area.width}px`, height: `${area.height}px`, transformOrigin: `${dx}px ${dy}px`, translate: `${area.left}px ${area.top}px` });
    el.append(copia);
    raiz.append(el);
    voo = { el, dx, dy, x: e.clientX, y: e.clientY };
    requestAnimationFrame(() => el.classList.add('is-no-ar'));
    document.addEventListener('dragover', acompanhar, true);
  }
  /** Termina o voo: a cópia vai até `area` (onde o original ficou) e some. */
  function pousar(area) {
    if (!voo) return;
    const { el } = voo;
    voo = null;
    document.removeEventListener('dragover', acompanhar, true);
    if (!area?.width || calmo.matches) { el.remove(); return; }
    el.classList.remove('is-no-ar');
    el.animate([{ translate: el.style.translate }, { translate: `${area.left}px ${area.top}px`, opacity: 0.6 }], { duration: 170, easing: CURVA }).finished
      .catch(() => {}).then(() => el.remove());
  }
  /** Faz `mudar()` e leva cada elemento de `itens` do lugar antigo ao novo deslizando. */
  function deslizar(itens, mudar) {
    if (calmo.matches) { mudar(); return; }
    const antes = [...itens].map((el) => [el, el.getBoundingClientRect()]);
    mudar();
    for (const [el] of antes) for (const a of el.getAnimations()) if (a.id === 'deslizar') a.cancel();
    const mudaram = antes.filter(([el]) => el.isConnected).map(([el, r]) => { const n = el.getBoundingClientRect(); return [el, r.left - n.left, r.top - n.top, r.height && n.height]; });
    for (const [el, dx, dy, visivel] of mudaram) {
      if (!visivel || (Math.abs(dx) < 1 && Math.abs(dy) < 1) || Math.abs(dy) > window.innerHeight) continue;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 170, easing: CURVA, id: 'deslizar' });
    }
  }
  /** O que acabou de abrir entra descendo um pouco. */
  function surgir(itens) {
    if (calmo.matches) return;
    for (const el of [...itens].slice(0, 60)) el.animate([{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }], { duration: 170, easing: CURVA });
  }
  /** Etiqueta com o nome, para o que é grande demais para voar inteiro (coluna, grupo, visualização). */
  function etiqueta(texto) {
    const el = document.createElement('div');
    el.className = 'qd-voo__etiqueta';
    el.textContent = texto;
    return el;
  }
  return { voar, pousar, deslizar, surgir, etiqueta, calmo: () => calmo.matches };
})();
