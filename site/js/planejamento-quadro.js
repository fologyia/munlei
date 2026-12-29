/* Planejamento do quadro (avanço, linha de base, caminho crítico e curva S).
   Os cálculos ficam no servidor; aqui só buscamos o resultado e avisamos o quadro.
   Busca de novo depois de cada gravação e, com a página visível, a cada 30 s. */
window.criarPlanoQuadro = function (raiz, aoMudar) {
  'use strict';
  const painel = document.getElementById('qd-compartilhado');
  const url = painel?.dataset.planejamento;
  const urlBase = painel?.dataset.linhaBase;
  const urlFeriados = painel?.dataset.feriados;
  const urlHoras = painel?.dataset.horas;
  const urlReprogramacoes = painel?.dataset.reprogramacoes;
  const urlPendencias = painel?.dataset.pendencias;
  const urlLigado = painel?.dataset.avancoLigado;
  const urlVinculos = painel?.dataset.vinculos;
  const urlDependencias = painel?.dataset.dependencias;
  const urlEtapas = painel?.dataset.etapas;
  const urlProjeto = painel?.dataset.projetoNovo;
  const estado = { dados: null, erro: '', carregando: false, status: '', base: '', versao: '' };
  if (!url) return { disponivel: false, estado, carregar() {}, definir() {}, salvarLinhaBase: async () => ({}), mudarFeriado: async () => ({}), horas: async () => ({}), reprogramacoes: async () => ({}), pendencias: async () => ({}), avancoLigado: async () => ({}), vinculos: async () => ({}), dependencias: async () => ({}), etapas: async () => ({}), projetoNovo: async () => ({}) };
  const csrf = () => painel.querySelector('[name=csrfmiddlewaretoken]')?.value || '';
  let pedido = 0, timer = 0, filaVinculos = Promise.resolve();

  async function carregar() {
    const meu = ++pedido;
    estado.carregando = true;
    const q = new URLSearchParams();
    for (const k of ['status', 'base', 'versao']) if (estado[k]) q.set(k, estado[k]);
    try {
      const r = await fetch(url + (q.toString() ? '?' + q : ''), { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
      if (!r.ok) throw new Error(String(r.status));
      const dados = await r.json();
      if (meu !== pedido) return;
      estado.dados = dados;
      estado.erro = '';
    } catch {
      if (meu !== pedido) return;
      estado.erro = 'Não foi possível atualizar o planejamento. Tentando de novo em instantes.';
    } finally {
      if (meu === pedido) {
        estado.carregando = false;
        aoMudar();
      }
    }
  }
  async function pedir(modelo, tarefa, dados, busca = '') {
    try {
      const r = await fetch(modelo.replace(/_\/$/, encodeURIComponent(tarefa) + '/') + busca, {
        credentials: 'same-origin',
        ...(dados
          ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf(), Accept: 'application/json' }, body: JSON.stringify(dados) }
          : { headers: { Accept: 'application/json' } }),
      });
      const corpo = await r.json().catch(() => ({}));
      return { ok: r.ok, codigo: r.status, corpo, erro: r.ok ? '' : corpo.erro || 'Não foi possível concluir. Tente de novo.' };
    } catch {
      return { ok: false, codigo: 0, corpo: {}, erro: 'Sem conexão. Tente de novo.' };
    }
  }
  const proximaGravacao = () => new Promise((pronto) => {
    raiz.addEventListener('qd-salvo', pronto, { once: true });
    setTimeout(pronto, 8000);
  });
  const adiar = (ms = 350) => { clearTimeout(timer); timer = setTimeout(carregar, ms); };
  raiz.addEventListener('qd-salvo', () => adiar());
  setInterval(() => { if (document.visibilityState === 'visible') carregar(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') adiar(0); });
  carregar();

  return {
    disponivel: true,
    estado,
    carregar,
    /** Muda a data de status, a base de peso ou a versão sem recarregar a página. */
    definir(campo, valor) {
      estado[campo] = valor || '';
      aoMudar();
      adiar(0);
    },
    async salvarLinhaBase(motivo) {
      const r = await fetch(urlBase, {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf(), Accept: 'application/json' },
        body: JSON.stringify({ motivo }),
      });
      const corpo = await r.json().catch(() => ({}));
      if (r.ok) {
        estado.versao = '';
        estado.dados = corpo;
        aoMudar();
      }
      return { ok: r.ok, erro: corpo.erro };
    },
    /** Reprogramações de uma tarefa: sem dados, lista; com { motivo, observacao, id? }, informa o motivo.
        Logo depois de mudar a data, a gravação do quadro pode ainda estar a caminho: aí espera por ela. */
    async reprogramacoes(tarefa, dados) {
      for (let vez = 0; ; vez++) {
        const salvo = dados && !dados.id ? proximaGravacao() : null;
        const r = await pedir(urlReprogramacoes, tarefa, dados);
        if (r.codigo === 409 && salvo && vez < 2) { await salvo; continue; }
        if (r.ok && dados) {
          if (estado.dados) estado.dados.reprogramacoes = r.corpo.reprogramacoes;
          aoMudar();
          adiar(0);
        }
        return { ok: r.ok, erro: r.erro, itens: r.corpo.itens || [] };
      }
    },
    /** Pendências de uma tarefa e das etapas dela: sem dados, lista; com dados, registra, corrige, resolve, reabre ou exclui. */
    async pendencias(tarefa, dados) {
      const r = await pedir(urlPendencias, tarefa, dados);
      if (r.ok && estado.dados) {
        estado.dados.pendencias = r.corpo.pendencias;
        aoMudar();
        if (dados) adiar(0); // uma busca em andamento pode trazer o total antigo
      }
      return { ok: r.ok, erro: r.erro, itens: r.corpo.itens || [] };
    },
    /** Avanço vindo do cronograma: com { origem }, lista os quadros e as linhas dele; com dados, liga ou desliga. */
    async avancoLigado(tarefa, dados, origem = '') {
      const r = await pedir(urlLigado, tarefa, dados, origem ? '?quadro=' + encodeURIComponent(origem) : '');
      if (r.ok && dados) {
        if (estado.dados) estado.dados.ligados = r.corpo.ligados;
        raiz.dispatchEvent(new CustomEvent('qd-recarregar'));
        aoMudar();
        adiar(0);
      }
      return { ok: r.ok, erro: r.erro, quadros: r.corpo.quadros || [], tarefas: r.corpo.tarefas || [] };
    },
    /** Vínculos de uma tarefa: sem dados, lê; { id, tipo, defasagem } cria ou altera um; { id, remover: true } tira;
        { nova: nome } cria uma tarefa e já depende dela.
        O ajuste de datas que eles pedem vem junto, e só o quadro o aplica, depois da confirmação. */
    async vinculos(tarefa, dados) {
      const enviar = () => pedir(urlVinculos, tarefa, dados);
      // uma mudança por vez: desfazer várias em seguida não pode chegar fora de ordem ao servidor
      const r = await (dados ? (filaVinculos = filaVinculos.then(enviar)) : enviar());
      if (r.ok && dados) {
        if (estado.dados) estado.dados.vinculos = r.corpo.vinculos;
        raiz.dispatchEvent(new CustomEvent('qd-recarregar'));
        aoMudar();
        adiar(0);
      }
      return { ok: r.ok, erro: r.erro, itens: r.corpo.vinculos?.[tarefa] || [], ajuste: r.corpo.ajuste || [], pendencias: r.corpo.pendencias || [], nova: r.corpo.nova };
    },
    /** Etapas do projeto: sem dados, lista os moldes; com dados, cria as etapas dentro da tarefa. */
    async etapas(tarefa, dados) {
      const r = await pedir(urlEtapas, tarefa, dados);
      if (r.ok && dados) {
        raiz.dispatchEvent(new CustomEvent('qd-recarregar'));
        aoMudar();
        adiar(0);
      }
      return { ok: r.ok, erro: r.erro, moldes: r.corpo.moldes || [], cargos: r.corpo.cargos || {}, criadas: r.corpo.criadas || [] };
    },
    /** Projeto novo: sem dados, diz os moldes e as colunas que a janela pergunta; com dados, cria a linha e as etapas. */
    async projetoNovo(dados) {
      const r = await pedir(urlProjeto, '', dados);
      if (r.ok && dados) {
        raiz.dispatchEvent(new CustomEvent('qd-recarregar'));
        aoMudar();
        adiar(0);
      }
      return { ok: r.ok, erro: r.erro, ...r.corpo };
    },
    /** O que as datas de quem depende fazem quando a predecessora muda: '', 'flexivel' ou 'restrito'. */
    async dependencias(modo) {
      const r = await pedir(urlDependencias, '', { modo });
      if (r.ok && estado.dados) estado.dados.dependencias = r.corpo.dependencias;
      return { ok: r.ok, erro: r.erro };
    },
    /** Horas de uma tarefa: sem dados, lista; com dados, lança ou remove ({ remover: id }). */
    async horas(tarefa, dados) {
      try {
        const r = await fetch(urlHoras.replace(/_\/$/, encodeURIComponent(tarefa) + '/'), {
          credentials: 'same-origin',
          ...(dados
            ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf(), Accept: 'application/json' }, body: JSON.stringify(dados) }
            : { headers: { Accept: 'application/json' } }),
        });
        const corpo = await r.json().catch(() => ({}));
        if (r.ok && dados) {
          if (estado.dados) estado.dados.hh = corpo.hh;
          aoMudar();
          adiar(0); // uma busca em andamento pode trazer o total antigo
        }
        return { ok: r.ok, erro: corpo.erro, itens: corpo.itens || [] };
      } catch {
        return { ok: false, erro: 'Sem conexão. Tente de novo.', itens: [] };
      }
    },
    /** Cadastra ({ nome, inicio, fim }) ou remove ({ remover: id }) um feriado da equipe. */
    async mudarFeriado(dados) {
      try {
        const r = await fetch(urlFeriados, {
          method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf(), Accept: 'application/json' },
          body: JSON.stringify(dados),
        });
        const corpo = await r.json().catch(() => ({}));
        if (r.ok) {
          pedido++; // descarta uma busca anterior ainda em andamento
          estado.carregando = false;
          estado.dados = corpo;
          aoMudar();
          if (estado.status || estado.base || estado.versao) adiar(0);
        }
        return { ok: r.ok, erro: corpo.erro };
      } catch {
        return { ok: false, erro: 'Sem conexão. Tente de novo.' };
      }
    },
  };
};
