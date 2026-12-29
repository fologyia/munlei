/* A página de resposta funciona sem este arquivo; ele evita o envio duplo, avisa dos arquivos grandes antes de enviar e
   esconde as perguntas que não valem para o que já foi respondido (o servidor aplica a mesma regra em orbita/formularios.py). */
(() => {
  'use strict';
  const form = document.querySelector('.fr-form');
  document.querySelector('.fr-erro')?.focus();
  if (!form) return;
  const botao = form.querySelector('[type=submit]'), limite = Number(form.dataset.limiteMb), maximo = Number(form.dataset.maxArquivos);
  const tamanho = (n) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`);
  const campo = form.querySelector('input[type=file]'), lista = form.querySelector('.fr-arquivos');
  campo?.addEventListener('change', () => {
    const arquivos = [...campo.files], total = arquivos.reduce((a, f) => a + f.size, 0);
    const erro = arquivos.length > maximo ? `Escolha até ${maximo} arquivos.` : total > limite * 1048576 ? `Os arquivos somam ${tamanho(total)}. O limite é ${limite} MB.` : '';
    campo.setCustomValidity(erro);
    lista.replaceChildren(...[...arquivos.map((f) => [`${f.name} · ${tamanho(f.size)}`]), ...(erro ? [[erro, 'is-erro']] : [])].map(([texto, classe = '']) => Object.assign(document.createElement('li'), { textContent: texto, className: classe })));
  });
  const condicionais = [...form.querySelectorAll('[data-quando]')];
  function respostas(nome) {
    const campos = [...form.elements].filter((x) => x.name === nome), marcados = campos.filter((x) => x.checked);
    if (campos.length === 1 && campos[0].type === 'checkbox' && campos[0].closest('.fr-pergunta--check')) return [campos[0].checked ? 'sim' : 'nao'];
    return ['radio', 'checkbox'].includes(campos[0]?.type) ? marcados.map((x) => x.value) : campos.map((x) => x.value);
  }
  /** Na ordem da página: quem depende de uma pergunta oculta também se oculta. O que já foi escrito volta se a resposta mudar. */
  function mostrarAsQueValem() {
    const ocultas = new Set();
    for (const p of condicionais) {
      const valores = p.dataset.valores.split('\n'), some = ocultas.has(p.dataset.quando) || !respostas(p.dataset.quando).some((v) => valores.includes(v));
      p.hidden = some;
      for (const c of p.querySelectorAll('input, textarea, select')) {
        if (some) ocultas.add(c.name);
        c.disabled = some;
        if ('exige' in p.dataset) c.required = !some;
      }
    }
  }
  if (condicionais.length) {
    form.querySelectorAll('.fr-condicao').forEach((x) => { x.hidden = true; }); // a frase é para quando a página não esconde sozinha
    form.addEventListener('change', mostrarAsQueValem);
    window.addEventListener('pageshow', mostrarAsQueValem);
    mostrarAsQueValem();
  }
  form.addEventListener('submit', () => { botao.disabled = true; botao.textContent = 'Enviando…'; });
  // voltar pelo navegador mostra a página como estava: o botão precisa funcionar de novo
  window.addEventListener('pageshow', () => { botao.disabled = false; botao.textContent = 'Enviar'; });
})();
