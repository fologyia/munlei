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
  const estado = { dados: null, erro: '', carregando: false, status: '', base: '', versao: '' };
  if (!url) return { disponivel: false, estado, carregar() {}, definir() {}, salvarLinhaBase: async () => ({}), mudarFeriado: async () => ({}), horas: async () => ({}) };
  const csrf = () => painel.querySelector('[name=csrfmiddlewaretoken]')?.value || '';
  let pedido = 0, timer = 0;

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
