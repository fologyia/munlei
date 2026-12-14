(() => {
  'use strict';

  window.criarArquivosTarefa = (raiz) => {
    const dialogo = document.getElementById('qd-arquivos-tarefa');
    if (!dialogo) return null;
    const $ = (seletor, elemento = dialogo) => elemento.querySelector(seletor);
    const envio = $('[data-envio]');
    const campo = envio.elements.conteudo;
    const enviar = $('[data-enviar]');
    const selecionado = $('[data-selecionado]');
    const erro = $('[data-erro]');
    const mensagem = $('[data-mensagem]');
    const lista = $('[data-lista]');
    const paginacao = $('[data-pagination]');
    const passos = [...paginacao.querySelectorAll('[data-passo]')];
    const vazio = $('[data-vazio]');
    const total = $('[data-total]');
    const biblioteca = $('[data-biblioteca]');
    const urlBiblioteca = biblioteca.href;
    const modelo = document.getElementById('qd-anexo-item');
    const csrf = $('#qd-compartilhado [name="csrfmiddlewaretoken"]', document).value;
    const dataLocal = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    const limite = Number(dialogo.dataset.limite);
    let resumo = JSON.parse(document.getElementById('qd-arquivos-estado').textContent);
    let aberta = null;

    function rotulo(id, nome) {
      const quantidade = Object.hasOwn(resumo.por_tarefa, id) ? resumo.por_tarefa[id] : 0;
      const anexos = quantidade === 1 ? '1 arquivo' : `${quantidade} arquivos`;
      return {
        quantidade,
        texto: quantidade ? String(quantidade) : 'Anexar',
        acessivel: quantidade ? `Arquivos de ${nome} (${anexos})` : `Anexar arquivo a ${nome}`,
      };
    }

    async function requisitar(url, { method = 'GET', body, signal } = {}) {
      const headers = { Accept: 'application/json' };
      if (method !== 'GET') headers['X-CSRFToken'] = csrf;
      const resposta = await fetch(url, {
        method, body, headers, cache: 'no-store',
        signal: signal || AbortSignal.timeout(body ? 180000 : 12000),
      });
      const json = resposta.headers.get('Content-Type')?.includes('application/json');
      const dados = json ? await resposta.json() : null;
      if (resposta.ok && !resposta.redirected && (json || resposta.status === 204)) return dados;
      if (resposta.redirected || resposta.status === 403) throw new Error('Entre novamente para acessar os arquivos.');
      if (resposta.status === 413) throw new Error(`O arquivo excede o limite de ${limite} MB.`);
      throw new Error(dados?.erro || 'Não foi possível acessar os arquivos. Tente novamente.');
    }

    async function atualizarResumo(atualizarLista = false) {
      try {
        const dados = await requisitar(dialogo.dataset.resumo);
        if (dados.revisao <= resumo.revisao) return;
        resumo = dados;
        for (const botao of raiz.querySelectorAll('[data-arquivos-tarefa]')) {
          const quantidade = rotulo(botao.dataset.arquivosTarefa, botao.dataset.tarefaNome).quantidade + Number(botao.dataset.referencias || 0);
          botao.toggleAttribute('data-tem-arquivos', Boolean(quantidade));
          botao.setAttribute('aria-label', `Arquivos de ${botao.dataset.tarefaNome}, ${quantidade} anexos`);
          $('[data-arquivos-rotulo]', botao).textContent = quantidade || '+';
        }
        if (atualizarLista && aberta && !aberta.alterando) void carregar(aberta, aberta.pagina);
      } catch {
        // A próxima consulta do quadro verifica novamente a revisão dos anexos.
      }
    }

    function item(arquivo, contexto) {
      const no = modelo.content.cloneNode(true);
      $('[data-tipo]', no).classList.add(`orb-arquivos__tipo--${arquivo.categoria}`);
      const foto = arquivo.categoria === 'imagem';
      $('[data-icone-foto]', no).hidden = !foto;
      $('[data-icone-documento]', no).hidden = foto;
      $('[data-nome]', no).textContent = arquivo.nome;
      $('[data-extensao]', no).textContent = arquivo.extensao;
      $('[data-dados]', no).textContent = [arquivo.tamanho, arquivo.autor, dataLocal.format(new Date(arquivo.enviado_em))].filter(Boolean).join(' · ');
      const visualizar = $('[data-visualizar]', no);
      visualizar.hidden = !arquivo.visualizar;
      if (arquivo.visualizar) {
        visualizar.href = arquivo.visualizar;
        visualizar.setAttribute('aria-label', `Visualizar ${arquivo.nome} em outra aba`);
      }
      const baixar = $('[data-baixar]', no);
      baixar.href = arquivo.baixar;
      baixar.setAttribute('aria-label', `Baixar ${arquivo.nome}`);
      const remover = $('[data-remover]', no);
      remover.hidden = !arquivo.remover;
      if (arquivo.remover) {
        remover.setAttribute('aria-label', `Remover ${arquivo.nome}`);
        remover.addEventListener('click', () => {
          if (contexto.alterando || !window.confirm(`Remover o arquivo “${arquivo.nome}”?`)) return;
          void alterar(contexto, arquivo.remover, null, contexto.pagina, 'Arquivo removido.');
        });
      }
      return no;
    }

    function estaAberta(contexto) {
      return dialogo.open && aberta === contexto;
    }

    function mostrarSelecao() {
      const nome = campo.files[0]?.name || '';
      selecionado.textContent = nome;
      selecionado.hidden = enviar.hidden = !nome;
    }

    async function carregar(contexto, pagina) {
      contexto.consulta?.abort();
      const consulta = new AbortController();
      contexto.consulta = consulta;
      lista.setAttribute('aria-busy', 'true');
      try {
        const dados = await requisitar(`${contexto.url}?pagina=${pagina}`, {
          signal: AbortSignal.any([consulta.signal, AbortSignal.timeout(12000)]),
        });
        if (!estaAberta(contexto) || consulta.signal.aborted) return;
        contexto.pagina = dados.pagina;
        lista.replaceChildren(...dados.arquivos.map((arquivo) => item(arquivo, contexto)));
        vazio.hidden = dados.total !== 0;
        total.textContent = `${dados.total} ${dados.total === 1 ? 'arquivo' : 'arquivos'}`;
        paginacao.hidden = dados.paginas <= 1;
        $('[data-pagina]').textContent = `${dados.pagina} de ${dados.paginas}`;
        passos[0].disabled = dados.pagina === 1;
        passos[1].disabled = dados.pagina === dados.paginas;
      } catch (falha) {
        if (estaAberta(contexto) && !consulta.signal.aborted) erro.textContent = falha.message;
      } finally {
        if (estaAberta(contexto) && contexto.consulta === consulta) lista.removeAttribute('aria-busy');
      }
    }

    async function alterar(contexto, url, body, pagina, sucesso) {
      contexto.alterando = true;
      campo.disabled = enviar.disabled = true;
      erro.textContent = '';
      mensagem.textContent = body ? 'Enviando arquivo…' : 'Removendo arquivo…';
      try {
        await requisitar(url, { method: 'POST', body });
        void atualizarResumo(!estaAberta(contexto));
        if (!estaAberta(contexto)) return;
        if (body) {
          envio.reset();
          contexto.operacao = null;
          mostrarSelecao();
        }
        await carregar(contexto, pagina);
        if (estaAberta(contexto)) mensagem.textContent = sucesso;
      } catch (falha) {
        if (estaAberta(contexto)) {
          mensagem.textContent = '';
          erro.textContent = falha.message;
        }
      } finally {
        contexto.alterando = false;
        if (estaAberta(contexto)) campo.disabled = enviar.disabled = false;
      }
    }

    function abrir(tarefa, arquivo) {
      if (!tarefa || dialogo.open) return;
      const url = dialogo.dataset.tarefaUrl.replace('__tarefa__', encodeURIComponent(tarefa.id));
      aberta = { id: tarefa.id, url, pagina: 1 };
      $('[data-nome-tarefa]').textContent = tarefa.nome;
      const urlFiltrada = new URL(urlBiblioteca);
      urlFiltrada.searchParams.set('tarefa', tarefa.id);
      biblioteca.href = urlFiltrada;
      envio.reset();
      if (arquivo) {
        const selecao = new DataTransfer();
        selecao.items.add(arquivo);
        campo.files = selecao.files;
      }
      mostrarSelecao();
      campo.disabled = enviar.disabled = false;
      lista.replaceChildren();
      erro.textContent = total.textContent = '';
      mensagem.textContent = 'Carregando anexos…';
      vazio.hidden = paginacao.hidden = true;
      dialogo.showModal();
      const contexto = aberta;
      void carregar(contexto, 1).then(() => {
        if (estaAberta(contexto) && !contexto.alterando) mensagem.textContent = '';
      });
    }

    envio.addEventListener('submit', (evento) => {
      evento.preventDefault();
      if (!aberta || aberta.alterando || !campo.files.length) return;
      if (campo.files[0].size > limite * 1024 * 1024) {
        erro.textContent = `O arquivo excede o limite de ${limite} MB.`;
        return;
      }
      aberta.operacao ||= crypto.randomUUID();
      const body = new FormData(envio);
      body.set('operacao', aberta.operacao);
      void alterar(aberta, aberta.url, body, 1, 'Arquivo anexado.');
    });
    campo.addEventListener('change', () => {
      if (aberta) aberta.operacao = null;
      mostrarSelecao();
      erro.textContent = mensagem.textContent = '';
    });
    for (const tipo of ['dragover', 'dragleave', 'drop']) {
      dialogo.addEventListener(tipo, (evento) => {
        if (!evento.dataTransfer.types.includes('Files')) return;
        evento.preventDefault();
        const sobreEnvio = envio.contains(evento.target) && !aberta?.alterando;
        envio.classList.toggle('is-arrastando', sobreEnvio && tipo === 'dragover');
        if (tipo !== 'drop' || !sobreEnvio) return;
        if (evento.dataTransfer.files.length !== 1) {
          erro.textContent = 'Selecione um arquivo por vez.';
          return;
        }
        campo.files = evento.dataTransfer.files;
        campo.dispatchEvent(new Event('change'));
      });
    }
    for (const passo of passos) {
      passo.addEventListener('click', () => {
        if (aberta && !aberta.alterando) {
          erro.textContent = '';
          void carregar(aberta, aberta.pagina + Number(passo.dataset.passo));
        }
      });
    }
    dialogo.addEventListener('close', () => {
      const id = aberta?.id;
      aberta?.consulta?.abort();
      aberta = null;
      if (id) $(`[data-arquivos-tarefa="${CSS.escape(id)}"]`, raiz)?.focus({ preventScroll: true });
    });
    raiz.addEventListener('qd-arquivos-revisao', (evento) => {
      if (evento.detail > resumo.revisao) void atualizarResumo(true);
    });
    async function enviarArquivo(tarefa, arquivo, operacao) {
      if (arquivo.size > limite * 1024 * 1024) throw new Error(`O arquivo excede o limite de ${limite} MB.`);
      const body = new FormData();
      body.set('conteudo', arquivo);
      body.set('operacao', operacao);
      await requisitar(dialogo.dataset.tarefaUrl.replace('__tarefa__', encodeURIComponent(tarefa.id)), {method:'POST', body});
      void atualizarResumo(true);
    }
    return { abrir, rotulo, enviarArquivo };
  };
})();
