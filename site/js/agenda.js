(() => {
  const filtros = document.querySelector('[data-filtros-agenda]');
  if (filtros && !filtros.hasAttribute('data-erros')) {
    const compacto = window.matchMedia('(max-width: 720px)');
    const ajustarFiltros = () => { filtros.open = !compacto.matches; };
    ajustarFiltros();
    compacto.addEventListener('change', ajustarFiltros);
  }

  const grafico = document.querySelector('[data-gantt]');
  if (!grafico) return;
  const canvas = grafico.querySelector('.orb-gantt__setas');
  if (canvas) mostrarDependencias(grafico, canvas);
  const hoje = grafico?.querySelector('[data-gantt-hoje]');
  const botao = document.querySelector('[data-ver-hoje]');
  if (!hoje || !botao) return;

  const atualizar = () => { botao.hidden = grafico.scrollWidth <= grafico.clientWidth; };
  atualizar();
  new ResizeObserver(atualizar).observe(grafico);
  botao.addEventListener('click', () => {
    const area = grafico.getBoundingClientRect();
    const celula = hoje.getBoundingClientRect();
    const fixa = grafico.querySelector('thead .orb-gantt__tarefa').offsetWidth;
    const centro = area.left + fixa + (grafico.clientWidth - fixa) / 2;
    const destino = grafico.scrollLeft + celula.left + celula.width / 2 - centro;
    const reduzir = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    grafico.scrollTo({ left: destino, behavior: reduzir ? 'instant' : 'smooth' });
    grafico.focus({ preventScroll: true });
  });

  function mostrarDependencias(area, superficie) {
    const linhas = Array.from(area.querySelectorAll('[data-gantt-tarefa]'));
    const barrasFinais = new Map(linhas.map((linha) => [linha.dataset.ganttTarefa, linha.querySelector('[data-gantt-fim]')]));
    const vinculos = linhas.flatMap((linha) => {
      const destino = linha.querySelector('[data-gantt-inicio]');
      if (!destino) return [];
      return Array.from(linha.querySelectorAll('[data-gantt-origem]')).flatMap((item) => {
        const origem = barrasFinais.get(item.dataset.ganttOrigem);
        return origem ? [{ origem, destino, conflito: item.hasAttribute('data-conflito') }] : [];
      });
    });
    const tinta = superficie.getContext('2d');
    if (!vinculos.length || !tinta) return;
    const cabecalho = area.querySelector('thead');
    const colunaFixa = cabecalho.querySelector('.orb-gantt__tarefa');
    superficie.hidden = false;

    let quadroAnimacao = 0;
    function desenhar() {
      quadroAnimacao = 0;
      const largura = area.clientWidth;
      const altura = area.clientHeight;
      const densidade = window.devicePixelRatio || 1;
      const medida = area.getBoundingClientRect();
      const x0 = medida.left + area.clientLeft;
      const y0 = medida.top + area.clientTop;
      const fixa = colunaFixa.offsetWidth;
      const topo = cabecalho.offsetHeight;
      superficie.style.width = `${largura}px`;
      superficie.style.height = `${altura}px`;
      superficie.style.transform = `translate(${area.scrollLeft}px, ${area.scrollTop}px)`;
      superficie.width = Math.round(largura * densidade);
      superficie.height = Math.round(altura * densidade);
      tinta.setTransform(densidade, 0, 0, densidade, 0, 0);
      tinta.beginPath();
      tinta.rect(fixa, topo, largura - fixa, altura - topo);
      tinta.clip();
      tinta.lineWidth = 1.8;
      tinta.lineJoin = 'round';

      for (const vinculo of vinculos) {
        const a = vinculo.origem.getBoundingClientRect();
        const b = vinculo.destino.getBoundingClientRect();
        const x = a.right - x0;
        const y = a.top + a.height / 2 - y0;
        const fimX = b.left - x0;
        const fimY = b.top + b.height / 2 - y0;
        if (Math.max(y, fimY) < topo || Math.min(y, fimY) > altura) continue;
        tinta.strokeStyle = vinculo.conflito ? '#a64263' : '#6261af';
        tinta.fillStyle = tinta.strokeStyle;
        tinta.setLineDash(vinculo.conflito ? [4, 3] : []);
        tinta.beginPath();
        tinta.moveTo(x, y);
        if (fimX > x + 15) {
          const meio = (x + fimX) / 2;
          tinta.lineTo(meio, y);
          tinta.lineTo(meio, fimY);
        } else {
          const corredor = fimY + (fimY > y ? -18 : 18);
          tinta.lineTo(x + 8, y);
          tinta.lineTo(x + 8, corredor);
          tinta.lineTo(fimX - 8, corredor);
          tinta.lineTo(fimX - 8, fimY);
        }
        tinta.lineTo(fimX, fimY);
        tinta.stroke();
        tinta.beginPath();
        tinta.moveTo(fimX + 1, fimY);
        tinta.lineTo(fimX - 5, fimY - 4);
        tinta.lineTo(fimX - 5, fimY + 4);
        tinta.closePath();
        tinta.fill();
      }
    }

    function atualizarSetas() {
      if (!quadroAnimacao) quadroAnimacao = requestAnimationFrame(desenhar);
    }
    area.addEventListener('scroll', atualizarSetas, { passive: true });
    const observador = new ResizeObserver(atualizarSetas);
    observador.observe(area);
    observador.observe(area.querySelector('table'));
    atualizarSetas();
  }
})();
