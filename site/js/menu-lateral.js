// No computador, o menu lateral fica como a pessoa deixou. Carregado no <head>, sem defer, para a página já nascer assim.
(() => {
  const CHAVE = 'orbita-menu-recolhido', raiz = document.documentElement, larga = matchMedia('(min-width: 861px)');
  try { raiz.classList.toggle('orb-sem-menu', localStorage.getItem(CHAVE) === '1'); } catch { /* sem armazenamento, começa aberto */ }

  document.addEventListener('DOMContentLoaded', () => {
    const botao = document.querySelector('.orb-menu-mobile'), menu = document.querySelector('#orb-menu-lateral');
    if (!botao || !menu) return;
    const aberto = () => (larga.matches ? !raiz.classList.contains('orb-sem-menu') : menu.classList.contains('orb-lateral--aberta'));
    function rotular() {
      botao.setAttribute('aria-expanded', String(aberto()));
      botao.title = larga.matches ? (aberto() ? 'Recolher menu' : 'Mostrar menu') : 'Menu';
    }
    botao.addEventListener('click', () => {
      if (larga.matches) {
        const recolhido = raiz.classList.toggle('orb-sem-menu');
        try { localStorage.setItem(CHAVE, recolhido ? '1' : '0'); } catch { /* vale só nesta página */ }
        dispatchEvent(new Event('resize')); // o Gantt e o cabeçalho do quadro refazem as medidas
      } else menu.classList.toggle('orb-lateral--aberta');
      rotular();
    });
    larga.addEventListener('change', rotular);
    rotular();
  });
})();
