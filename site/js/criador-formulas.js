/* A janela que cria a fórmula de uma coluna: à esquerda as funções e as colunas, com pesquisa, e a IA; à direita a fórmula em cores e o
   resultado nas tarefas. O cálculo está em formulas.js e a sugestão da IA vem de orbita/formula_ia.py. */
window.criarCriadorFormulas = function (ctx, api) {
  'use strict';
  const { F, tipos, coluna, colunasDaFormula, resultado, textoResultado, comoNova, concluir, etiquetas } = api;
  const { raiz, dados, esc, ico, normalizar, fecharPop } = ctx;
  const url = document.getElementById('qd-compartilhado')?.dataset.formula;
  const BRILHO = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M11 3.5c.7 4.9 2.6 6.8 7.5 7.5-4.9.7-6.8 2.6-7.5 7.5-.7-4.9-2.6-6.8-7.5-7.5 4.9-.7 6.8-2.6 7.5-7.5Z"/><path d="M18.5 15c.3 2.1 1.1 2.9 3 3.2-1.9.3-2.7 1.1-3 3.2-.3-2.1-1.1-2.9-3-3.2 1.9-.3 2.7-1.1 3-3.2Z"/></svg>';
  const pintada = (fonte, colunas) => F.colorir(fonte, colunas).map(({ t, v }) => (t ? `<span class="qx-${t}">${esc(v)}</span>` : esc(v))).join('');

  function abrir(b, c) {
    fecharPop(false);
    const colunas = colunasDaFormula(c), nomes = F.rotular(colunas), amostra = dados().tarefas.filter((t) => t.status !== 'cancelado').slice(0, 200);
    const chaveFoco = b.dataset.k, inicial = F.paraTela(comoNova(c.formula), colunas);
    const janela = document.createElement('dialog');
    janela.className = 'qm-registro qx-criador';
    janela.setAttribute('aria-labelledby', 'qx-titulo');
    const icone = (tipo) => { const [, letra, cor] = tipos[tipo] || ['', 'T', '#5b6b8c']; return `<i style="background:${cor}">${letra}</i>`; };
    const procuravel = (...partes) => esc(normalizar(partes.join(' ')));
    const inserir = (trecho, conteudo, busca, dica = '') => `<button type="button" data-inserir="${esc(trecho)}" data-busca="${busca}"${dica ? ` data-dica="${esc(dica)}"` : ''}>${conteudo}</button>`;
    janela.innerHTML = `<header><h2 id="qx-titulo">Criador de fórmulas</h2><button type="button" data-fechar aria-label="Fechar">×</button></header>
      <div class="qx-criador__lados">
        <section class="qx-recursos">
          <div class="qx-abas" role="tablist" aria-label="Ajuda para escrever">
            <button type="button" role="tab" id="qx-aba-recursos" aria-controls="qx-recursos" aria-selected="true"><b aria-hidden="true">ƒx</b> Recursos</button>
            <button type="button" role="tab" id="qx-aba-ia" aria-controls="qx-ia" aria-selected="false" tabindex="-1">${BRILHO} Assistente de IA</button></div>
          <div id="qx-recursos" role="tabpanel" aria-labelledby="qx-aba-recursos">
            <input type="search" placeholder="Pesquisar colunas e funções" aria-label="Pesquisar colunas e funções" autocomplete="off">
            <div class="qx-lista">
              <h3>Colunas</h3>${colunas.map(({ id, nome, tipo }) => {
    const rotulo = nomes.get(id), partes = tipo === 'crono' ? [['Início', 'INÍCIO'], ['Término', 'TÉRMINO']] : [];
    return inserir(`{${rotulo}}`, `${icone(id === 'nome' ? 'texto' : id === 'grupo' ? 'lista' : tipo)}<span>${esc(rotulo)}</span>`, procuravel(nome, tipos[tipo]?.[0] || ''))
      + partes.map(([n, fn]) => inserir(`${fn}({${rotulo}})`, `<span>${n} de ${esc(rotulo)}</span>`, procuravel(nome, n), `${fn}({${rotulo}}): só o ${n.toLowerCase()} do período.`).replace('<button', '<button data-parte')).join('');
  }).join('')}
              ${F.funcoes.map(([grupo, lista]) => `<h3>${esc(grupo)}</h3>${lista.map((f) => inserir(`${f.nome}()`, `<i class="qx-fx">ƒ</i><span>${esc(f.nome)}<small>${esc(f.dica)}</small></span>`, procuravel(f.nome, f.dica, ...f.outros), `${f.modelo}: ${f.dica}`)).join('')}`).join('')}
              <p class="qx-nada" hidden>Nada encontrado. Tente outra palavra.</p></div></div>
          <div id="qx-ia" role="tabpanel" aria-labelledby="qx-aba-ia" hidden>
            <div class="qx-conversa" role="log" aria-live="polite">${url ? `<div class="qx-ola">${BRILHO}<strong>Vamos criar uma fórmula juntos</strong><p>Diga o que deve aparecer na coluna. Eu escrevo, e você confere antes de usar.</p>
              ${['Mostre se a tarefa foi concluída em dia ou com atraso', 'Quantos dias faltam para o prazo', 'Avise quando estiver sem responsável'].map((x) => `<button type="button" data-exemplo>${x}</button>`).join('')}</div>`
    : '<p class="qx-ola">O assistente funciona nos quadros da equipe. Nesta demonstração, use a aba Recursos.</p>'}</div>
            ${url ? `<form data-pedir><textarea rows="2" maxlength="1000" aria-label="Pedido para a IA" placeholder="Diga à IA qual fórmula criar…"></textarea><button aria-label="Pedir à IA" title="Pedir (Enter)">${ico('subir')}</button></form>
            <small>Vão para a OpenAI o seu pedido e os nomes das colunas. As tarefas não são enviadas.</small>` : ''}</div>
        </section>
        <form class="qx-escrita">
          <h3>${esc(c.nome)}</h3>
          <div class="qx-editor"><pre aria-hidden="true"></pre><textarea name="formula" maxlength="${F.MAX}" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="Fórmula" aria-describedby="qx-ajuda qx-previa" placeholder='=SE({Horas} > 40; "Alto"; "Normal")'>${esc(inicial)}</textarea></div>
          <p id="qx-ajuda" class="qx-ajuda">Colunas entre chaves, textos entre aspas e itens separados por ponto e vírgula.</p>
          <h3>Resultado</h3><div id="qx-previa" class="qx-previa" role="status"></div>
          <footer><button type="button" class="qd-btn qd-btn--sutil" data-fechar>Cancelar</button><button class="qd-btn qd-btn--primario">Definir fórmula</button></footer></form></div>`;
    raiz.append(janela);
    const $ = (s) => janela.querySelector(s), form = $('.qx-escrita'), campo = form.elements.formula, cores = $('.qx-editor pre'), previa = $('#qx-previa'), definir = $('.qx-escrita .qd-btn--primario'), ajuda = $('#qx-ajuda');
    let salvou = false;
    janela.temRascunho = () => !salvou && campo.value.trim() !== inicial.trim();
    janela.addEventListener('close', () => {
      janela.remove();
      if (!salvou) raiz.querySelector(`[data-k="${CSS.escape(chaveFoco || '')}"]`)?.focus({ preventScroll: true });
    });

    // ------------------------------------------------------------ a fórmula
    const ler = (texto) => (!texto.trim() || texto.trim() === '=' ? '' : F.paraArquivo(texto, colunas));
    const conferir = (texto) => { try { return { fonte: ler(texto) }; } catch (e) { if (!(e instanceof F.ErroFormula)) throw e; return { erro: e.message }; } };
    function resultados(fonte) {
      const linhas = amostra.map((t) => [t, resultado({ ...c, formula: fonte }, t)]);
      // valores diferentes primeiro: é o que mostra se a fórmula faz o que se quer
      const vistos = new Set(), novos = [], resto = [];
      for (const [t, r] of linhas) {
        const v = r.erro || textoResultado(c, r);
        (v && !vistos.has(v) ? novos : resto).push([t, r, v]);
        vistos.add(v);
      }
      const mostrar = [...novos, ...resto].slice(0, 5);
      return mostrar.length ? `<ul>${mostrar.map(([t, r, v]) => `<li><span>${esc(t.nome)}</span><b class="${r.erro ? 'is-erro' : v ? '' : 'is-vazio'}">${esc(v || 'em branco')}</b></li>`).join('')}</ul>` : '<p>Fórmula válida. O quadro ainda não tem tarefas.</p>';
    }
    function pintar() {
      cores.innerHTML = pintada(campo.value, colunas) + '\n';
      cores.scrollTop = campo.scrollTop;
      const { fonte, erro } = conferir(campo.value);
      definir.disabled = Boolean(erro);
      previa.classList.toggle('is-erro', Boolean(erro));
      if (erro || !fonte) previa.innerHTML = `<p>${esc(erro || 'O resultado aparece aqui enquanto você escreve.')}</p>`;
      else previa.innerHTML = resultados(fonte);
    }
    function por(trecho) {
      if (!campo.value.trim()) campo.value = '=';
      const a = Math.max(campo.selectionStart, campo.value.startsWith('=') ? 1 : 0), f = Math.max(a, campo.selectionEnd);
      campo.setRangeText(trecho, a, f, 'end');
      if (trecho.endsWith('()')) campo.selectionStart = campo.selectionEnd = a + trecho.length - 1;
      campo.focus();
      pintar();
    }
    campo.addEventListener('input', pintar);
    campo.addEventListener('scroll', () => { cores.scrollTop = campo.scrollTop; });
    campo.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !definir.disabled) { e.preventDefault(); form.requestSubmit(); } });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const { fonte, erro } = conferir(campo.value), atual = coluna(c.id);
      if (erro) return pintar();
      if (!atual) return ctx.avisar('Esta coluna foi removida do quadro.');
      if (fonte) atual.formula = fonte; else delete atual.formula;
      salvou = true;
      janela.close();
      concluir(chaveFoco);
    });

    // ------------------------------------------------------------ recursos e pesquisa
    const mostrarDica = (e) => { const d = e.target.closest('[data-dica]')?.dataset.dica; if (d) ajuda.textContent = d; };
    const lista = $('.qx-lista');
    if (lista) for (const tipo of ['pointerover', 'focusin']) lista.addEventListener(tipo, mostrarDica);
    $('#qx-recursos input').addEventListener('input', (e) => {
      const palavras = normalizar(e.target.value).split(/\s+/).filter(Boolean);
      let titulo = null, algum = false;
      for (const el of lista.children) {
        if (el.matches('h3')) { titulo = el; el.hidden = true; }
        else if (el.matches('button')) {
          el.hidden = !palavras.every((p) => el.dataset.busca.includes(p));
          if (!el.hidden) { algum = true; titulo.hidden = false; }
        }
      }
      lista.querySelector('.qx-nada').hidden = algum;
    });
    $('#qx-recursos input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); lista.querySelector('button:not([hidden])')?.click(); } });
    function irPara(aba) {
      for (const x of janela.querySelectorAll('[role=tab]')) {
        const atual = x === aba;
        x.setAttribute('aria-selected', String(atual));
        x.tabIndex = atual ? 0 : -1;
        document.getElementById(x.getAttribute('aria-controls')).hidden = !atual;
      }
      if (aba.id === 'qx-aba-ia') $('[data-pedir] textarea')?.focus();
    }
    $('.qx-abas').addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      const outra = e.target.nextElementSibling || e.target.previousElementSibling;
      irPara(outra);
      outra.focus();
    });

    // ------------------------------------------------------------ assistente de IA
    const conversa = $('.qx-conversa'), pedirForm = $('[data-pedir]');
    let ocupada = false;
    const falar = (html, classe) => { const el = document.createElement('div'); el.className = classe; el.innerHTML = html; conversa.append(el); conversa.scrollTop = conversa.scrollHeight; return el; };
    /** Para a IA: o nome entre chaves, o tipo e, quando há, as opções. */
    const descrever = ({ id, tipo }) => {
      const real = coluna(id), opcoes = !real ? [] : ['status', 'prioridade'].includes(tipo) ? etiquetas(real).map(([, n]) => n) : tipo === 'lista' ? real.opcoes || [] : [];
      return `{${nomes.get(id)}}: ${id === 'nome' ? 'nome da tarefa' : id === 'grupo' ? 'nome do grupo' : tipos[tipo]?.[0] || tipo}${opcoes.length ? `, com as opções ${opcoes.map((o) => `"${o}"`).join(', ')}` : ''}`.slice(0, 390);
    };
    async function pedir(pedido) {
      if (ocupada || !pedido) return;
      ocupada = true;
      conversa.querySelector('.qx-ola')?.remove();
      falar(esc(pedido), 'qx-eu');
      const espera = falar('<span class="qx-pensando"><i></i><i></i><i></i></span> Escrevendo a fórmula…', 'qx-ela');
      pedirForm.querySelector('button').disabled = true;
      const base = { pedido, colunas: colunas.map(descrever), atual: conferir(campo.value).fonte ? campo.value.trim() : '' };
      try {
        const chamar = (mais) => window.orbita.pedir(url, { ...base, ...mais }, { sinal: AbortSignal.timeout(65000) });
        let r = await chamar(), falha = r.formula && conferir(r.formula).erro;
        if (falha) { r = await chamar({ recusada: r.formula, erro: falha }); falha = r.formula && conferir(r.formula).erro; }
        const { fonte } = falha ? {} : conferir(r.formula);
        espera.innerHTML = `<p>${esc(r.explicacao)}</p>${!r.formula ? '' : falha ? `<p class="qx-erro">Não consegui uma fórmula que funcione aqui: ${esc(falha)} Tente explicar de outro jeito.</p>`
          : `<code>${pintada(r.formula, colunas)}</code>${resultados(fonte)}<button type="button" class="qd-btn qd-btn--contorno" data-usar="${esc(r.formula)}">Usar esta fórmula</button>`}`;
      } catch (e) {
        espera.className = 'qx-ela qx-erro';
        espera.textContent = e.message;
        const texto = pedirForm.querySelector('textarea');
        if (!texto.value) texto.value = pedido; // o pedido não se perde com a falha
      }
      ocupada = false;
      if (!janela.isConnected) return;
      pedirForm.querySelector('button').disabled = false;
      conversa.scrollTop = Math.max(0, espera.offsetTop - conversa.offsetTop - 12);
    }
    pedirForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const texto = pedirForm.querySelector('textarea'), pedido = texto.value.trim();
      if (ocupada || !pedido) return;
      texto.value = '';
      pedir(pedido);
    });
    pedirForm?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.matches('textarea')) { e.preventDefault(); pedirForm.requestSubmit(); } });

    janela.addEventListener('click', (e) => {
      const x = e.target.closest('button');
      if (!x) return;
      if ('fechar' in x.dataset) janela.close();
      else if (x.matches('[role=tab]')) irPara(x);
      else if (x.dataset.inserir) { if (x.dataset.dica) ajuda.textContent = x.dataset.dica; por(x.dataset.inserir); }
      else if ('exemplo' in x.dataset) pedir(x.textContent);
      else if (x.dataset.usar) {
        campo.value = x.dataset.usar;
        campo.focus();
        pintar();
        ctx.anunciar('Fórmula colocada no editor. Confira e escolha Definir fórmula.');
      }
    });
    janela.showModal();
    pintar();
    campo.focus();
    campo.setSelectionRange(campo.value.length, campo.value.length);
  }
  return { abrir };
};
