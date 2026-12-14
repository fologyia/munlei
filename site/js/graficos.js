(() => {
  'use strict';

  const formulario = document.querySelector('[data-adicionar-grafico]');
  if (formulario) {
    const metrica = formulario.elements.metrica;
    const formatos = Array.from(formulario.querySelectorAll('[name="formato"]'));
    function mostrarFormatos() {
      const permitidos = metrica.selectedOptions[0].dataset.formatos.split(' ');
      for (const formato of formatos) {
        formato.disabled = !permitidos.includes(formato.value);
        formato.closest('label').hidden = formato.disabled;
      }
      if (!formatos.some((formato) => formato.checked && !formato.disabled)) {
        formatos.find((formato) => formato.value === permitidos[0]).checked = true;
      }
    }
    metrica.addEventListener('change', mostrarFormatos);
    mostrarFormatos();
  }

  for (const menu of document.querySelectorAll('.orb-graficos__menu')) {
    menu.addEventListener('keydown', (evento) => {
      if (menu.open && evento.key === 'Escape') {
        evento.preventDefault();
        menu.open = false;
        menu.querySelector('summary').focus();
      }
    });
    document.addEventListener('click', (evento) => {
      if (menu.open && !menu.contains(evento.target)) menu.open = false;
    });
  }

  const inteiro = new Intl.NumberFormat('pt-BR');
  const compacto = new Intl.NumberFormat('pt-BR', { notation: 'compact' });
  function abreviar(contexto, texto, largura) {
    if (contexto.measureText(texto).width <= largura) return texto;
    const letras = Array.from(texto);
    while (letras.length && contexto.measureText(letras.join('') + '…').width > largura) letras.pop();
    return letras.join('') + '…';
  }

  function desenhar(canvas, dados, largura, altura, tipo) {
    const escalaTela = window.devicePixelRatio || 1;
    canvas.style.width = `${largura}px`;
    canvas.width = Math.round(largura * escalaTela);
    canvas.height = Math.round(altura * escalaTela);
    const grafico = canvas.getContext('2d');
    grafico.setTransform(escalaTela, 0, 0, escalaTela, 0, 0);
    grafico.font = '700 11px Manrope, sans-serif';
    const maximo = dados.reduce((maior, { valor }) => Math.max(maior, valor), 0);
    const base = 10 ** Math.floor(Math.log10(Math.max(1, maximo / 4)));
    const intervalo = [1, 2, 5, 10].map((passo) => passo * base).find((passo) => passo >= maximo / 4);
    const teto = Math.ceil(maximo / intervalo) * intervalo;
    const margem = Math.ceil(grafico.measureText(compacto.format(teto)).width) + 10;
    const topo = 12;
    const piso = altura - 30;
    const fim = largura - 8;
    const faixa = (fim - margem) / dados.length;
    const x = (i) => margem + (i + .5) * faixa;
    const y = (valor) => piso - (valor / teto) * (piso - topo);

    grafico.textAlign = 'right';
    grafico.textBaseline = 'middle';
    for (let valor = 0; valor <= teto; valor += intervalo) {
      grafico.beginPath();
      grafico.strokeStyle = valor === 0 ? '#bfcce5' : '#e7edf8';
      grafico.moveTo(margem, y(valor));
      grafico.lineTo(fim, y(valor));
      grafico.stroke();
      grafico.fillStyle = '#516482';
      grafico.fillText(compacto.format(valor), margem - 6, y(valor));
    }

    const posicoes = dados.map(({ valor }, i) => [x(i), y(valor)]);
    if (tipo === 'linha') {
      const cor = dados[0].cor;
      if (posicoes.length > 1) {
        const trajetoria = new Path2D();
        trajetoria.moveTo(...posicoes[0]);
        for (const ponto of posicoes.slice(1)) trajetoria.lineTo(...ponto);
        const area = new Path2D(trajetoria);
        area.lineTo(x(posicoes.length - 1), piso);
        area.lineTo(x(0), piso);
        area.closePath();
        const gradiente = grafico.createLinearGradient(0, topo, 0, piso);
        gradiente.addColorStop(0, cor + '42');
        gradiente.addColorStop(1, cor + '06');
        grafico.fillStyle = gradiente;
        grafico.fill(area);
        grafico.strokeStyle = cor;
        grafico.lineWidth = 2.5;
        grafico.lineJoin = 'round';
        grafico.stroke(trajetoria);
      }
      if (faixa >= 13) {
        for (const [centro, nivel] of posicoes) {
          grafico.beginPath();
          grafico.arc(centro, nivel, 3.2, 0, 2 * Math.PI);
          grafico.fillStyle = cor;
          grafico.fill();
        }
      }
    } else {
      const larguraBarra = Math.min(44, faixa * .62);
      for (const [i, { valor, cor }] of dados.entries()) {
        if (!valor) continue;
        const tamanho = piso - y(valor);
        grafico.beginPath();
        grafico.roundRect(x(i) - larguraBarra / 2, y(valor), larguraBarra, tamanho, [Math.min(5, tamanho / 2), Math.min(5, tamanho / 2), 0, 0]);
        grafico.fillStyle = cor;
        grafico.fill();
      }
    }

    const salto = Math.max(1, Math.ceil((tipo === 'linha' ? 75 : 65) / faixa));
    grafico.fillStyle = '#516482';
    grafico.textAlign = 'center';
    for (let i = 0; i < dados.length; i += salto) {
      const rotulo = abreviar(grafico, dados[i].rotulo, faixa * salto - 8);
      const metade = grafico.measureText(rotulo).width / 2;
      const centro = Math.min(largura - metade - 2, Math.max(metade + 2, x(i)));
      grafico.fillText(rotulo, centro, altura - 12);
    }
    return { margem, fim, faixa };
  }

  const renderizar = [];
  for (const cartao of document.querySelectorAll('.orb-grafico[data-grafico]')) {
    const canvas = cartao.querySelector('canvas');
    if (!canvas) continue;
    const tipo = cartao.dataset.grafico;
    const area = canvas.parentElement;
    const tooltip = area.querySelector('.orb-grafico__tooltip');
    const dados = Array.from(cartao.querySelectorAll('[data-valor]'), (linha) => ({
      valor: Number(linha.dataset.valor), cor: linha.dataset.cor, rotulo: linha.querySelector('th').textContent,
    }));
    let posicao;
    function atualizar() {
      const largura = tipo === 'colunas' ? Math.max(area.clientWidth, Math.min(4096, dados.length * 24 + 42)) : area.clientWidth;
      if (largura) posicao = desenhar(canvas, dados, largura, canvas.clientHeight, tipo);
    }
    if ('ResizeObserver' in window) new ResizeObserver(atualizar).observe(area);
    else window.addEventListener('resize', atualizar);
    renderizar.push(atualizar);
    area.addEventListener('pointermove', (evento) => {
      if (!posicao) return;
      const x = evento.clientX - canvas.getBoundingClientRect().left;
      const indice = Math.floor((x - posicao.margem) / posicao.faixa);
      if (x >= posicao.fim || !dados[indice]) {
        tooltip.hidden = true;
        return;
      }
      const { rotulo, valor } = dados[indice];
      tooltip.textContent = `${rotulo} · ${inteiro.format(valor)}`;
      tooltip.hidden = false;
      const limite = area.clientWidth + area.scrollLeft - tooltip.offsetWidth - 3;
      tooltip.style.left = `${Math.max(area.scrollLeft + 3, Math.min(x + 9, limite))}px`;
    });
    area.addEventListener('pointerleave', () => { tooltip.hidden = true; });
    area.addEventListener('scroll', () => { tooltip.hidden = true; }, { passive: true });
    atualizar();
  }
  document.fonts?.ready.then(() => renderizar.forEach((atualizar) => atualizar()));
})();
