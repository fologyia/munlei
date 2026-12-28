(() => {
  const editor = document.querySelector('[data-editor-passos]');
  if (!editor) return;

  const lista = editor.querySelector('[data-passos]');
  const modelo = editor.querySelector('[data-novo-passo]');
  const adicionar = editor.querySelector('[data-adicionar-passo]');
  const aviso = editor.querySelector('[data-aviso-passos]');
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

  /** Acrescenta uma linha na mesma etapa da anterior e a devolve; nada acontece no limite de linhas. */
  function novaLinha() {
    if (adicionar.disabled) return null;
    const indice = Number(total.value);
    const anterior = ativas().at(-1);
    lista.insertAdjacentHTML('beforeend', modelo.innerHTML.replaceAll('__prefix__', String(indice)));
    total.value = String(indice + 1);
    const linha = lista.lastElementChild;
    campo(linha, 'fase').value = anterior ? campo(anterior, 'fase').value : '';
    atualizar();
    return linha;
  }

  adicionar.addEventListener('click', () => {
    const linha = novaLinha();
    if (linha) campo(linha, campo(linha, 'fase').value ? 'nome' : 'fase').focus();
  });

  // Enter desce para a mesma coluna da linha de baixo, como na tabela do quadro, em vez de salvar
  lista.addEventListener('keydown', (evento) => {
    if (evento.key !== 'Enter' || evento.isComposing || !evento.target.matches('input, select')) return;
    evento.preventDefault();
    const linhas = ativas();
    const proxima = linhas[linhas.indexOf(evento.target.closest('[data-passo]')) + 1] || novaLinha();
    const coluna = evento.target.name.split('-').pop();
    proxima?.querySelector(`[name$="-${coluna}"]`).focus();
  });

  // uma lista colada (de uma planilha, por exemplo) preenche uma linha por item, a partir da atual
  lista.addEventListener('paste', (evento) => {
    const destino = evento.target.closest('input[name$="-nome"]');
    const nomes = evento.clipboardData.getData('text').split(/\r?\n/).map((texto) => texto.trim()).filter(Boolean);
    if (!destino || nomes.length < 2) return;
    evento.preventDefault();
    const preencher = (linha, nome) => {
      const alvo = campo(linha, 'nome');
      alvo.value = nome.slice(0, alvo.maxLength > 0 ? alvo.maxLength : undefined);
    };
    let linha = destino.closest('[data-passo]');
    preencher(linha, nomes[0]);
    let usados = 1;
    for (; usados < nomes.length; usados += 1) {
      const linhas = ativas();
      let proxima = linhas[linhas.indexOf(linha) + 1];
      // aproveita a linha de baixo se estiver sem nome; senão abre uma no meio, sem apagar nada
      if (!proxima || campo(proxima, 'nome').value) {
        proxima = novaLinha();
        if (!proxima) break;
        campo(proxima, 'fase').value = campo(linha, 'fase').value;
        linha.after(proxima);
      }
      preencher(proxima, nomes[usados]);
      linha = proxima;
    }
    atualizar();
    campo(linha, 'nome').focus();
    aviso.textContent = usados < nomes.length
      ? `Limite de 100 tarefas: ${usados} entraram e ${nomes.length - usados} ficaram de fora.`
      : `${nomes.length} tarefas coladas.`;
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
      if (vizinha) campo(vizinha, 'nome').focus();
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
