/* Toda janela (<dialog> modal) fecha com um clique fora dela, no quadro e nas outras páginas.
   É preciso apertar e soltar lá fora: arrastar uma seleção de texto para fora não fecha nada, e com um menu aberto o primeiro clique fecha só o menu.
   O caminho é o do Esc (evento `cancel`): a janela que está gravando pode recusar. Quem edita algo ainda não salvo põe `janela.temRascunho = () => bool`,
   e a janela que só fecha pelo botão tem `data-fixa`. */
(() => {
  'use strict';
  const MENUS = '.qd-pop, .orb-pop, :is(select:open, input:open)';
  const foraDela = (janela, { clientX: x, clientY: y }) => {
    const r = janela.getBoundingClientRect();
    return x < r.left || x > r.right || y < r.top || y > r.bottom;
  };
  const noFundo = (e) => e.target instanceof HTMLDialogElement && e.target.matches(':modal') && foraDela(e.target, e);

  /** `tudo`: fecha a janela inteira; sem ele, vale o que o Esc faria nela (voltar da edição para a lista, por exemplo). */
  async function sair(janela, tudo) {
    if (janela.temRascunho?.() && !(await window.orbita.confirmar({ titulo: 'Sair sem salvar?', texto: 'O que você mudou aqui ainda não foi salvo.', acao: 'Sair sem salvar', cancelar: 'Continuar editando', perigo: true }))) return;
    if (janela.open && janela.dispatchEvent(new CustomEvent('cancel', { cancelable: true, detail: { tudo } }))) janela.close();
  }
  let alvo = null;
  // em window, antes de os menus se fecharem com o mesmo clique
  window.addEventListener('pointerdown', (e) => { alvo = e.button === 0 && noFundo(e) && !document.querySelector(MENUS) ? e.target : null; }, true);
  window.addEventListener('click', (e) => {
    const janela = alvo;
    alvo = null;
    if (!janela || e.target !== janela || !noFundo(e) || 'fixa' in janela.dataset) return;
    e.stopPropagation();
    void sair(janela, true);
  }, true);
  document.addEventListener('cancel', (e) => {
    if (!e.isTrusted || !(e.target instanceof HTMLDialogElement) || !e.target.temRascunho?.()) return;
    e.preventDefault();
    e.stopPropagation();
    void sair(e.target, false);
  }, true);
})();
