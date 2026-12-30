/* Central usada tanto no fim da tabela quanto em "Adicionar coluna à direita". */
window.centralColunas = function (ctx, botao, tipos, unicas, colunas, visivel, modelos, adicionar) {
  const { esc, ico, abrirPop, fecharPop, normalizar } = ctx;
  const equipe = !!document.getElementById('qd-compartilhado');
  const secoes = [
    ['Essenciais', {
      status: 'Acompanhe a situação de cada tarefa com etiquetas coloridas.',
      prioridade: 'Ordene as entregas por urgência.',
      pessoa: 'Atribua responsáveis da equipe.',
      prazo: 'Registre uma data de entrega ou de revisão.',
      crono: 'Defina o início e o término de uma etapa.',
      tags: 'Combine várias etiquetas e filtre por qualquer uma delas.',
      lista: 'Padronize as opções de escolha da equipe.',
      check: 'Marque aprovações e verificações com um clique.',
      numero: 'Some quantidades, custos ou horas por grupo.',
      texto: 'Registre códigos, nomes e referências curtas.',
      longo: 'Escreva observações técnicas com várias linhas.',
      arquivos: 'Anexe desenhos, planilhas e documentos à tarefa.',
      botao: 'Mude o status, a data ou o responsável com um clique.',
    }],
    ['Contato e opinião', {
      telefone: 'Ligue para o contato direto da tabela.',
      email: 'Escreva para o contato direto da tabela.',
      local: 'Guarde o endereço e abra no mapa.',
      votacao: 'Cada pessoa vota uma vez em cada tarefa.',
      avaliacao: 'Dê uma nota de 1 a 5 estrelas.',
      pais: 'Escolha o país do cliente ou do fornecedor.',
      fuso: 'Veja a hora local de quem está em outro fuso.',
      cor: 'Registre uma cor, como a da pintura ou da etiqueta.',
    }],
    ['Planejamento', {
      depende: 'Defina dependências entre etapas no quadro e no Gantt.',
      semana: 'Escolha a semana de campo ou da parada programada.',
      hora: 'Marque o horário de uma visita ou reunião.',
      cronometro: 'Meça o tempo de trabalho com iniciar e pausar.',
      farol: 'Identifique prazos vencidos e entregas próximas.',
      previsto: 'Veja quanto já deveria estar pronto hoje, pelas datas.',
      avanco: 'Acompanhe a medição do avanço físico.',
      desvio: 'Compare o real com o previsto e ache o que está atrás.',
      progresso: 'Veja a proporção de status concluídos e confirmações marcadas.',
      hh: 'Estime a carga de trabalho em horas.',
      realizado: 'Controle de tempo com as horas trabalhadas por tarefa.',
      peso: 'Defina o peso da tarefa no avanço do projeto.',
      folga: 'Consulte a folga de cada atividade no cronograma.',
      conclusao: 'Confira a data efetiva de entrega.',
      pendencias: 'Registre o que falta para o projeto andar, com quem está e até quando.',
      reprogramacao: 'Compare as mudanças de datas e seus motivos.',
      eap: 'Numere tarefas e subitens conforme a hierarquia do projeto.',
    }],
    ['Dados e histórico', {
      quadro: 'Associe a tarefa a outro quadro da mesma área.',
      itens: 'Ligue a tarefa a tarefas de outro quadro da área.',
      reflexo: 'Mostre aqui uma coluna das tarefas conectadas.',
      espelho: 'Veja o percentual concluído no primeiro quadro conectado.',
      formula: 'Calcule com condições, datas, números e textos das colunas.',
      link: 'Abra links para documentos, desenhos ou pastas.',
      doc: 'Mantenha um documento de texto por tarefa.',
      info: 'Consulte os anexos vinculados à tarefa.',
      identificador: 'Consulte o ID fixo da tarefa dentro do quadro.',
      sequencia: 'Numere as linhas na ordem original do quadro.',
      criacao: 'Consulte o log de criação ou importação da tarefa.',
      atualizacao: 'Consulte a última alteração registrada e seu autor.',
    }],
  ];
  const sugestoes = [
    ['lista', 'Disciplina predominante', 'Classifique o projeto para a carteira por pessoa.',
      ['Mecânica', 'Elétrica', 'Civil', 'Automação', 'Instrumentação', 'Tubulação', 'Outra']],
    ['lista', 'Fase do projeto', 'Organize as entregas por etapa de engenharia.',
      ['Levantamento', 'Conceitual', 'Básico', 'Detalhado', 'Execução', 'Entrega']],
    ['lista', 'Risco', 'Classifique os riscos da entrega.', ['Baixo', 'Médio', 'Alto', 'Crítico']],
    ['longo', 'Ata de reunião', 'Registre decisões, responsáveis e próximos passos.'],
    ['check', 'Aprovação técnica', 'Marque as entregas validadas pela engenharia.'],
    ['link', 'Desenho técnico', 'Acesse o documento no repositório da equipe.'],
    ['numero', 'Valor', 'Registre valores em reais, com a soma no rodapé.', null, { unidade: 'R$', lado: 'antes', casas: 2 }],
  ];
  const grupos = secoes.map(([nome, itens]) => [nome, Object.entries(itens)
    .filter(([tipo]) => equipe || !['criacao', 'atualizacao', 'espelho', 'quadro', 'itens', 'reflexo'].includes(tipo))
    .map(([tipo, dica]) => ({ tipo, nome: tipos[tipo][0], dica, op: tipo }))]);
  grupos.splice(1, 0, ['Engenharia', sugestoes.map(([tipo, nome, dica, opcoes], i) =>
    ({ tipo, nome, dica, opcoes, op: 'sugestao:' + i }))]);
  if (modelos.length) grupos.unshift(['Salvas', modelos.map((m, i) =>
    ({ ...m, op: 'modelo:' + i, dica: 'Modelo salvo neste navegador.' }))]);
  const subitens = !!botao.closest('.qd-subtabela');
  const ocultas = colunas.filter((c) => !visivel(c));
  if (ocultas.length) grupos.push([subitens ? 'Do quadro' : 'Ocultas', ocultas.map((c) =>
    ({ ...c, op: 'mostrar:' + c.id, dica: subitens ? 'Exibir esta coluna nos subitens.' : 'Voltar a exibir nesta tabela.' }))]);
  const cartao = (item) => {
    const { tipo, nome, dica, op } = item;
    const [rotulo, simbolo, cor] = tipos[tipo];
    const existente = unicas.includes(tipo) ? colunas.find((c) => c.id === tipo)
      : op.startsWith('sugestao:') && colunas.find((c) => normalizar(c.nome) === normalizar(nome));
    const acao = existente ? 'mostrar:' + existente.id : op;
    const verbo = existente && visivel(existente) ? 'Localizar' : acao.startsWith('mostrar:') ? 'Mostrar' : 'Adicionar';
    return `<button type="button" class="cc-cartao" data-op="${esc(acao)}" data-tipo="${esc(tipo)}"
      data-busca="${esc(normalizar([nome, rotulo, dica, existente?.nome || ''].join(' ')))}" aria-label="${verbo} ${esc(nome)}">
      <i style="--cc-cor:${cor}" aria-hidden="true">${simbolo}</i>
      <span><strong>${esc(nome)}</strong><small>${esc(dica)}</small></span>
      <b>${verbo}</b></button>`;
  };
  const el = abrirPop(botao, {
    tipo: 'dialog', rotulo: 'Adicionar coluna', classe: 'qm-catalogo', focar: 'input',
    html: `<header><div><h2>${subitens ? 'Adicionar coluna aos subitens' : 'Central de colunas'}</h2><button type="button" class="qd-ibtn" data-op="fechar" aria-label="Fechar">${ico('fechar')}</button></div>
      <input class="qm-pesquisa" type="search" aria-label="Pesquisar coluna" placeholder="Buscar coluna por nome ou função" autocomplete="off">
      <nav aria-label="Categorias de colunas">${['Todas', ...grupos.map(([nome]) => nome)].map((nome, i) =>
        `<button type="button" data-op="grupo:${i}" aria-pressed="${i === 0}">${esc(nome)}</button>`).join('')}</nav></header>
      <div class="cc-lista">${grupos.map(([nome, itens]) =>
        `<section><h3>${nome}</h3><div>${itens.map(cartao).join('')}</div></section>`).join('')}
        <p data-vazio hidden>Nenhuma coluna encontrada. Tente outro termo.</p></div>
      <div class="cc-erro" role="alert"></div>`,
    aoAcao(op) {
      if (op === 'fechar') return fecharPop(true);
      if (op.startsWith('grupo:')) {
        grupo = Number(op.slice(6));
        campo.value = '';
        filtrar();
        return;
      }
      let modelo;
      if (op.startsWith('sugestao:')) {
        const [tipo, nome, , opcoes, formato] = sugestoes[Number(op.slice(9))];
        modelo = { tipo, nome, ...(opcoes ? { opcoes } : {}), ...formato };
      } else if (op.startsWith('modelo:')) modelo = modelos[Number(op.slice(7))];
      const erro = adicionar(op, modelo);
      if (erro) el.querySelector('.cc-erro').textContent = erro;
    },
  });
  let grupo = 0;
  const campo = el.querySelector('input');
  function filtrar() {
    const termos = normalizar(campo.value).split(/\s+/);
    el.querySelectorAll('nav button').forEach((b, i) => b.setAttribute('aria-pressed', String(i === grupo)));
    let total = 0;
    el.querySelectorAll('section').forEach((secao, i) => {
      let visiveis = 0;
      for (const b of secao.querySelectorAll('.cc-cartao')) {
        b.hidden = (grupo !== 0 && grupo !== i + 1) || !termos.every((s) => b.dataset.busca.includes(s));
        if (!b.hidden) visiveis++;
      }
      secao.hidden = !visiveis;
      total += visiveis;
    });
    el.querySelector('[data-vazio]').hidden = total > 0;
    el.querySelector('.cc-lista').scrollTop = 0;
    el.querySelector('.cc-erro').textContent = '';
  }
  campo.oninput = () => { grupo = 0; filtrar(); };
  campo.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      el.querySelector('.cc-cartao:not([hidden])')?.click();
    }
  };
};
