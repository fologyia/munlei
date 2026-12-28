/* A página de resposta funciona sem este arquivo; ele evita o envio duplo e avisa dos arquivos grandes antes de enviar. */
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
  form.addEventListener('submit', () => { botao.disabled = true; botao.textContent = 'Enviando…'; });
  // voltar pelo navegador mostra a página como estava: o botão precisa funcionar de novo
  window.addEventListener('pageshow', () => { botao.disabled = false; botao.textContent = 'Enviar'; });
})();
