(() => {
  const editor = document.querySelector('[data-editor-passos]');
  if (!editor) return;

  const lista = editor.querySelector('[data-passos]');
  const modelo = editor.querySelector('[data-novo-passo]');
  const adicionar = editor.querySelector('[data-adicionar-passo]');
  const total = editor.elements['passos-TOTAL_FORMS'];
  const campo = (linha, nome) => linha.querySelector(`input[name$="-${nome}"]`);
  const ativas = () => Array.from(lista.children).filter((linha) => !linha.hidden);

  function atualizar() {
    const linhas = ativas();
    linhas.forEach((linha, indice) => {
      linha.querySelector('[data-posicao]').textContent = String(indice + 1);
      campo(linha, 'ORDER').value = String(indice + 1);
      linha.querySelector('[data-mover="-1"]').disabled = indice === 0;
      linha.querySelector('[data-mover="1"]').disabled = indice === linhas.length - 1;
      linha.querySelector('[data-remover-passo]').disabled = linhas.length === 1;
    });
    adicionar.disabled = linhas.length >= 100 || Number(total.value) >= 120;
  }

  for (const linha of lista.children) {
    linha.hidden = ['true', 'on', '1'].includes(campo(linha, 'DELETE').value.toLowerCase());
  }
  ativas().sort((a, b) => (Number(campo(a, 'ORDER').value) || Infinity) - (Number(campo(b, 'ORDER').value) || Infinity))
    .forEach((linha) => lista.append(linha));
  atualizar();
  editor.dataset.pronto = 'true';

  adicionar.addEventListener('click', () => {
    const indice = Number(total.value);
    lista.insertAdjacentHTML('beforeend', modelo.innerHTML.replaceAll('__prefix__', String(indice)));
    total.value = String(indice + 1);
    atualizar();
    lista.lastElementChild.querySelector('input[name$="-fase"]').focus();
  });

  lista.addEventListener('click', (evento) => {
    const botao = evento.target.closest('[data-mover], [data-remover-passo]');
    if (!botao || botao.disabled) return;
    const linha = botao.closest('[data-passo]');
    const linhas = ativas();
    const indice = linhas.indexOf(linha);
    if (botao.hasAttribute('data-remover-passo')) {
      campo(linha, 'DELETE').value = 'on';
      linha.hidden = true;
      atualizar();
      const vizinha = linhas[indice + 1] || linhas[indice - 1];
      vizinha?.querySelector('input[name$="-fase"]').focus();
      return;
    }
    const deslocamento = Number(botao.dataset.mover);
    const vizinha = linhas[indice + deslocamento];
    if (deslocamento < 0) vizinha.before(linha);
    else vizinha.after(linha);
    atualizar();
    if (botao.disabled) linha.querySelector(`[data-mover="${-deslocamento}"]`).focus();
    else botao.focus();
  });
})();
