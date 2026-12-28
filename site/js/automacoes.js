/* Automações: as regras de aviso da equipe, cada uma num cartão com a frase "quando… avisar…". A chave e os números da
   frase mudam no lugar, são gravados na hora (orbita/notificacoes.py) e podem ser desfeitos. */
(() => {
  'use strict';
  const raiz = document.querySelector('[data-automacoes]');
  if (!raiz) return;
  const { esc, plural, avisar, avatar, icone, tempo, dataHora } = window.orbita;
  const { DESENHOS, criarTela, criarFila, manterAtual } = window.orbitaTela;
  const API = raiz.dataset.automacoes, palco = raiz.querySelector('[data-palco]'), tela = criarTela(palco);
  const MAX_DIAS = 30;
  const RECEITAS = [
    { campo: 'avisar_atribuicao', nome: 'Tarefa nova', tipos: ['atribuicao'], cor: '#a25ddc', desenho: DESENHOS.pessoa,
      frase: () => 'Quando alguém <b>recebe uma tarefa</b>, avisar <b>essa pessoa</b>.' },
    { campo: 'avisar_bloqueio', nome: 'Tarefa parada', tipos: ['bloqueio'], cor: 'var(--st-parado)', desenho: '<circle cx="12" cy="12" r="8.5"/><path d="M10 9v6m4-6v6"/>',
      frase: () => 'Quando uma tarefa <b>fica parada</b>, avisar <b>quem planeja a equipe</b>.', quem: () => E.planejam },
    { campo: 'avisar_prazo', nome: 'Prazo', tipos: ['prazo', 'atraso'], cor: '#c27a00', desenho: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4m8-4v4"/>',
      frase: (r) => `Quando faltarem <input type="text" class="td-campo au-dias" inputmode="numeric" data-campo="antecedencia_prazo" data-k="dias" value="${r.antecedencia_prazo}" maxlength="2" autocomplete="off" aria-label="Dias de antecedência, de 0 a ${MAX_DIAS}"> dias para o prazo, e de novo <b>quando ele vencer</b>, avisar <b>o responsável</b>.` },
    { nome: 'Menção', tipos: ['mencao'], cor: '#0073ea', desenho: '<circle cx="12" cy="12" r="3.5"/><path d="M15.5 8.5V13a2.5 2.5 0 0 0 5 0v-1a8.5 8.5 0 1 0-3.4 6.8"/>',
      frase: () => 'Quando alguém escreve <b>@nome</b> na conversa de uma tarefa, avisar <b>quem foi chamado</b>.' },
  ];
  let E = null;

  const fila = criarFila({ recusou: () => { lerTudo().catch(() => {}); } });
  async function lerTudo() {
    const dados = await window.orbita.pedir(API);
    if (!fila.parada()) return;
    E = dados;
    desenhar();
  }
  function uso(tipos) {
    const lista = tipos.map((t) => E.usos[t]).filter(Boolean), total = lista.reduce((n, u) => n + u.total, 0);
    if (!total) return 'Nenhum aviso nos últimos 30 dias';
    const ultimo = lista.map((u) => u.ultimo).sort().at(-1);
    return `${plural(total, 'aviso', 'avisos')} nos últimos 30 dias · <span title="${esc(dataHora(ultimo))}">último ${esc(tempo(ultimo))}</span>`;
  }
  const pilha = (pessoas) => `<div class="au-quem"><span>${pessoas.slice(0, 6).map((p) => avatar(p, 24)).join('')}</span><small>${esc(pessoas.slice(0, 3).map((p) => p.nome).join(', '))}${pessoas.length > 3 ? ` e mais ${pessoas.length - 3}` : ''}</small></div>`;
  function cartao(r) {
    const ligada = !r.campo || E.regras[r.campo];
    return `<li class="au-cartao${ligada ? '' : ' is-desligada'}" style="--cor:${r.cor}" ${r.campo ? `data-regra="${r.campo}"` : ''}>
      <header><i class="au-icone">${icone(r.desenho)}</i><h2>${r.nome}</h2>${r.campo
        ? `<button type="button" class="orb-chave" role="switch" data-k="chave:${r.campo}" aria-checked="${ligada}" aria-label="${r.nome}"><span data-estado>${ligada ? 'Ligada' : 'Desligada'}</span><i></i></button>`
        : '<span class="au-sempre">Sempre ligada</span>'}</header>
      <p>${r.frase(E.regras)}</p>${r.quem?.().length ? pilha(r.quem()) : ''}
      <footer>${uso(r.tipos)}</footer></li>`;
  }
  const doQuadro = (q) => `<li><a href="/app/quadros/${q.id}/?automacoes=1" data-k="quadro:${q.id}"><span>${esc(q.titulo)}</span><small>${q.total ? `${plural(q.ativas, 'ligada', 'ligadas')}${q.total > q.ativas ? ` de ${q.total}` : ''}` : 'Criar a primeira'}</small></a></li>`;
  function desenhar() {
    tela.pintar(`<ul class="au-cartoes">${RECEITAS.map(cartao).join('')}</ul>
      <h2 class="au-titulo">Automações dos quadros</h2><p class="orb-nota">Regras que você cria: “quando isto acontecer, faça aquilo”. Cada quadro tem as suas.</p>
      ${E.quadros.length ? `<ul class="au-quadros">${E.quadros.map(doQuadro).join('')}</ul>` : '<p class="orb-nota">Crie um quadro para começar.</p>'}`);
  }

  /** Muda na tela sem refazer os cartões, para a chave deslizar, e grava. */
  function mudar(campo, valor, volta = true) {
    const antes = E.regras[campo], r = RECEITAS.find((x) => x.campo === campo);
    if (antes === valor) return;
    E.regras[campo] = valor;
    fila.enviar(API, { [campo]: valor }, (dados) => { if (fila.parada()) E.usos = dados.usos; });
    const li = r && palco.querySelector(`[data-regra="${campo}"]`);
    if (li) {
      li.classList.toggle('is-desligada', !valor);
      li.querySelector('[role=switch]').setAttribute('aria-checked', String(valor));
      li.querySelector('[data-estado]').textContent = valor ? 'Ligada' : 'Desligada';
    } else desenhar();
    if (!volta) { avisar('Alteração desfeita.'); return; }
    const texto = r ? `Aviso de ${r.nome.toLowerCase()} ${valor ? 'ligado' : 'desligado'}.` : valor ? `Aviso ${plural(valor, 'dia', 'dias')} antes do prazo.` : 'Aviso no próprio dia do prazo.';
    avisar(texto, { desfazer: () => mudar(campo, antes, false) });
  }
  palco.addEventListener('click', (e) => {
    const campo = e.target.closest('[role=switch]')?.closest('[data-regra]').dataset.regra;
    if (campo) mudar(campo, !E.regras[campo]);
  });
  tela.campos((campo, valor) => {
    if (!/^\d+$/.test(valor) || Number(valor) > MAX_DIAS) { avisar(`Use de 0 a ${MAX_DIAS} dias.`, { erro: true }); return false; }
    mudar('antecedencia_prazo', Number(valor));
    return true;
  });

  E = JSON.parse(document.getElementById('automacoes-dados').textContent);
  desenhar();
  manterAtual(lerTudo, { ocupada: () => !fila.parada() });
})();
