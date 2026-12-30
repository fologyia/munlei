(() => {
  /** Mesma forma que o servidor devolve: um ajuste vazio não vai na gravação, para a resposta não parecer mudança de outra pessoa. */
  function layoutCompartilhado(layout) {
    const copia = structuredClone(layout);
    for (const c of copia.colunas) for (const k of ['oculta', 'chave', 'formula', 'descricao']) if (!c[k]) delete c[k];
    for (const a of copia.abas) {
      if (a.tipo === 'kanban') {
        if (a.vazios !== false) delete a.vazios;
        delete a.grupo_desc;
      } else if (a.agrupar) Object.assign(a, { vazios: !!a.vazios, grupo_desc: !!a.grupo_desc });
      else for (const k of ['agrupar', 'vazios', 'grupo_desc']) delete a[k];
      if (a.ordenar) a.desc = !!a.desc;
      else for (const k of ['ordenar', 'desc']) delete a[k];
      if (!a.ordens?.length) delete a.ordens;
      if (!Object.keys(a.filtros || {}).length) delete a.filtros;
      if (!a.conteudo) delete a.conteudo;
    }
    // as abas da janela da tarefa vão sempre, mesmo sem nenhuma: não enviar quer dizer "não mexi"
    const tipos = new Map(copia.colunas.map((c) => [c.id, c.tipo]));
    copia.visoes ||= [];
    for (const f of copia.visoes.flatMap((v) => v.ferramentas)) {
      if (f.colunas) f.colunas = f.colunas.filter((id) => tipos.has(id));
      if (!['texto', 'longo'].includes(tipos.get(f.coluna))) delete f.coluna;
    }
    return copia;
  }
  /** As tarefas escolhidas nas tabelas de cada tarefa, sem as que saíram do quadro (é o que o servidor também tira). */
  function escolhidas(dados) {
    const ferramentas = new Set((dados.layout?.visoes || []).flatMap((v) => v.ferramentas.map((f) => f.id))), existem = new Set(dados.tarefas.map((t) => t.id));
    return ({ id, elementos }) => Object.fromEntries(Object.entries(elementos || {}).filter(([f]) => ferramentas.has(f))
      .map(([f, lista]) => [f, lista.filter((x) => x !== id && existem.has(x))]).filter(([, lista]) => lista.length));
  }

  function documentoCompartilhado(dados) {
    const elementosDe = escolhidas(dados);
    return {
      titulo: dados.titulo,
      inicio_planejado: dados.inicio_planejado,
      molde: dados.molde,
      layout: dados.layout && layoutCompartilhado(dados.layout),
      grupos: dados.grupos.map(({ id, nome, cor }) => ({ id, nome, cor })),
      tarefas: dados.tarefas.map(
        ({
          id,
          grupo,
          pai,
          nome,
          pessoa,
          pessoas,
          status,
          inicio,
          fim,
          prazo,
          cargo,
          dias,
          ordem_planejada,
          avanco,
          peso,
          hh,
          marco,
          conclusao,
          ref_externa,
          recorrencia,
          proxima,
          campos,
          referencias,
          conversa,
          inscritos,
          elementos,
        }) => ({
          id,
          grupo,
          pai,
          nome,
          pessoa: responsaveis({ pessoa, pessoas })[0] || '',
          pessoas: responsaveis({ pessoa, pessoas }),
          status,
          inicio,
          fim,
          prazo,
          cargo,
          dias,
          ordem_planejada,
          // null explícito remove o valor no servidor (ausente manteria o anterior)
          avanco: avanco ?? null,
          peso: peso ?? null,
          hh: hh ?? null,
          marco: marco || null,
          conclusao: conclusao || null,
          ref_externa,
          recorrencia: recorrencia || null,
          proxima, // quem escreve é o servidor
          // célula vazia não é guardada; enviar {} (e não omitir) é o que apaga o último valor da tarefa
          campos: Object.fromEntries(Object.entries(campos || {}).filter(([, v]) => v !== '')),
          referencias: referencias?.length ? structuredClone(referencias) : undefined,
          conversa: conversa?.length ? structuredClone(conversa) : undefined,
          inscritos: [...(inscritos || [])], // vazio, e não ausente: ausente manteria o valor anterior
          elementos: elementosDe({ id, elementos }),
        }),
      ),
    };
  }

  /** Todos os responsáveis da tarefa; o primeiro também fica em "pessoa". */
  function responsaveis(t) {
    if (Array.isArray(t.pessoas) && t.pessoas.length) return [...t.pessoas];
    return t.pessoa ? [t.pessoa] : [];
  }

  const CAMPOS_TAREFA = ['nome', 'status', 'inicio', 'fim', 'prazo', 'avanco', 'peso', 'hh', 'cargo', 'dias', 'marco', 'conclusao', 'recorrencia'];
  const ESTRUTURA = ['titulo', 'inicio_planejado', 'molde', 'layout', 'grupos'];
  const SO_NA_CRIACAO = ['pai', 'ordem_planejada'];

  /** Traduz base → local em operações pequenas, que o servidor aplica sobre a versão
      atual do quadro. Devolve null quando a mudança só cabe no documento inteiro
      (título, grupos, colunas, planejamento ou histórico reescrito). */
  function operacoesDe(base, local) {
    if (ESTRUTURA.some((chave) => !igual(base[chave], local[chave]))) return null;
    const antes = new Map(base.tarefas.map((t) => [t.id, t]));
    const depois = new Map(local.tarefas.map((t) => [t.id, t]));
    const ops = [];
    for (const id of antes.keys()) if (!depois.has(id)) ops.push({ tipo: 'excluir', tarefa: id });
    local.tarefas.forEach((t, i) => {
      if (!antes.has(t.id)) ops.push({ tipo: 'criar', tarefa: t, depois: i ? local.tarefas[i - 1].id : null });
    });
    // posição: só conta a vizinha anterior entre as tarefas que existem dos dois lados
    const comunsBase = base.tarefas.filter((t) => depois.has(t.id)).map((t) => t.id);
    const comunsLocal = local.tarefas.filter((t) => antes.has(t.id)).map((t) => t.id);
    const anteriorBase = new Map(comunsBase.map((id, i) => [id, i ? comunsBase[i - 1] : null]));
    const anteriorLocal = new Map(comunsLocal.map((id, i) => [id, i ? comunsLocal[i - 1] : null]));
    local.tarefas.forEach((t, i) => {
      const a = antes.get(t.id);
      if (!a) return;
      if (a.grupo !== t.grupo || anteriorBase.get(t.id) !== anteriorLocal.get(t.id)) {
        ops.push({ tipo: 'mover', tarefa: t.id, grupo: t.grupo, grupo_antes: a.grupo, depois: i ? local.tarefas[i - 1].id : null });
      }
    });
    for (const t of local.tarefas) {
      const a = antes.get(t.id);
      if (!a) continue;
      if (SO_NA_CRIACAO.some((chave) => !igual(a[chave], t[chave]))) return null;
      const personalizada = !!(a.campos?.status || t.campos?.status);
      if (personalizada) {
        const antes = a.campos?.status || a.status, valor = t.campos?.status || t.status;
        if (antes !== valor) ops.push({ tipo: 'campo', tarefa: t.id, campo: 'etiqueta', antes, valor });
      }
      for (const campo of CAMPOS_TAREFA) {
        if (personalizada && campo === 'status') continue;
        if (!igual(a[campo] ?? '', t[campo] ?? '')) ops.push({ tipo: 'campo', tarefa: t.id, campo, antes: a[campo] ?? '', valor: t[campo] ?? '' });
      }
      if (!igual(responsaveis(a), responsaveis(t))) {
        ops.push({ tipo: 'campo', tarefa: t.id, campo: 'pessoas', antes: responsaveis(a), valor: responsaveis(t) });
      }
      const ca = a.campos || {}, ct = t.campos || {};
      for (const chave of new Set([...Object.keys(ca), ...Object.keys(ct)])) {
        if (personalizada && chave === 'status') continue;
        if ((ca[chave] ?? '') !== (ct[chave] ?? '')) {
          ops.push({ tipo: 'campo', tarefa: t.id, campo: `campos.${chave}`, antes: ca[chave] ?? '', valor: ct[chave] ?? '' });
        }
      }
      if (!igual(a.referencias || [], t.referencias || [])) {
        ops.push({ tipo: 'campo', tarefa: t.id, campo: 'referencias', antes: a.referencias || [], valor: t.referencias || [] });
      }
      for (const campo of ['inscritos', 'elementos']) {
        if (!igual(a[campo], t[campo])) ops.push({ tipo: 'campo', tarefa: t.id, campo, antes: a[campo], valor: t[campo] });
      }
      const conversaA = a.conversa || [], conversaT = t.conversa || [];
      if (!igual(conversaA, conversaT)) {
        if (!igual(conversaT.slice(0, conversaA.length), conversaA)) return null;
        for (const nota of conversaT.slice(conversaA.length)) ops.push({ tipo: 'nota', tarefa: t.id, nota });
      }
    }
    return ops.length ? ops : null;
  }

  function igual(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) || Array.isArray(b)) {
      return (
        Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => igual(v, b[i]))
      );
    }
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => igual(a[k], b[k]));
  }

  const CONFLITO = Symbol('conflito');
  const registro = (v) => v && typeof v === 'object' && !Array.isArray(v);

  function mesclarColecao(base, local, remoto, campo) {
    const mapas = [base, local, remoto].map((lista) => new Map(lista.map((item) => [item.id, item])));
    const itens = new Map();
    for (const id of new Set(mapas.flatMap((mapa) => [...mapa.keys()]))) {
      const versoes = mapas.map((mapa) => mapa.get(id));
      // a mesma aba ou coluna criada nos dois lados ao mesmo tempo é uma só: vale a que já está gravada
      const repetida = ['abas', 'colunas'].includes(campo) && !versoes[0] && versoes[1] && versoes[2];
      const item = repetida ? versoes[2] : mesclar(...versoes);
      if (item !== undefined) itens.set(id, item);
    }

    const comuns = new Set([...mapas[0].keys()].filter((id) => itens.has(id)));
    const ordens = mapas.map((mapa) => [...mapa.keys()].filter((id) => comuns.has(id)));
    const mudouLocal = !igual(ordens[0], ordens[1]);
    const mudouRemoto = !igual(ordens[0], ordens[2]);
    if (mudouLocal && mudouRemoto && !igual(ordens[1], ordens[2])) throw CONFLITO;

    const listas = mudouLocal ? [local, remoto] : [remoto, local];
    const ordem = listas[0].map((item) => item.id).filter((id) => itens.has(id));
    const incluidos = new Set(ordem);
    let anterior = null;
    for (const { id } of listas[1]) {
      if (!itens.has(id)) continue;
      if (!incluidos.has(id)) {
        ordem.splice(anterior === null ? 0 : ordem.indexOf(anterior) + 1, 0, id);
        incluidos.add(id);
      }
      anterior = id;
    }
    return ordem.map((id) => itens.get(id));
  }

  function mesclar(base, local, remoto, campo) {
    if (igual(local, base)) return remoto;
    if (igual(remoto, base) || igual(local, remoto)) return local;
    if (['grupos', 'tarefas', 'visoes', 'ferramentas', 'abas', 'colunas'].includes(campo) && [base, local, remoto].every(Array.isArray)) {
      return mesclarColecao(base, local, remoto, campo);
    }
    if (campo === 'inscritos' && [base, local, remoto].every(Array.isArray)) { // cada um põe e tira só a si: soma os dois lados
      return [...remoto.filter((p) => local.includes(p) || !base.includes(p)), ...local.filter((p) => !remoto.includes(p) && !base.includes(p))];
    }
    if (campo === 'conversa' && [local, remoto].every(Array.isArray)) {
      const anteriores = base || [];
      if (
        igual(local.slice(0, anteriores.length), anteriores) &&
        igual(remoto.slice(0, anteriores.length), anteriores)
      ) {
        const novas = local
          .slice(anteriores.length)
          .filter((nota) => !remoto.some((item) => igual(item, nota)));
        return [...remoto, ...novas];
      }
    }
    if (registro(local) && registro(remoto) && (registro(base) || campo === 'campos')) {
      const anterior = base || {};
      return Object.fromEntries(
        [...new Set([...Object.keys(local), ...Object.keys(remoto)])].map((chave) => [
          chave,
          mesclar(anterior[chave], local[chave], remoto[chave], chave),
        ]),
      );
    }
    throw CONFLITO;
  }

  function combinar(base, local, remoto) {
    try {
      const documento = mesclar(base, local, remoto);
      const grupos = new Set(documento.grupos.map((g) => g.id));
      const tarefas = new Map(documento.tarefas.map((t) => [t.id, t]));
      for (const t of tarefas.values()) {
        if (!grupos.has(t.grupo)) return null;
        // a hierarquia combinada precisa continuar válida (pai existente, mesmo grupo, sem ciclo)
        let nivel = 1;
        for (let x = t; x.pai; x = tarefas.get(x.pai)) {
          if (tarefas.get(x.pai)?.grupo !== t.grupo || ++nivel > 6) return null;
        }
        if (Boolean(t.inicio) !== Boolean(t.fim) || t.inicio > t.fim) return null;
      }
      return documento;
    } catch (erro) {
      if (erro !== CONFLITO) throw erro;
      return null;
    }
  }

  window.combinarQuadros = combinar;
  window.criarArmazenamentoQuadro = (raiz) => {
    const painel = document.getElementById('qd-compartilhado');
    const indicador = painel.querySelector('[role="status"]');
    const recarregar = painel.querySelector('[data-recarregar]');
    const repetir = painel.querySelector('[data-repetir]');
    const baixar = painel.querySelector('[data-rascunho]');
    const csrf = painel.querySelector('[name="csrfmiddlewaretoken"]').value;
    const chave = `orbita-preferencias-${painel.dataset.pessoa}-${painel.dataset.quadro}`;
    const chaveRascunho = `${chave}-pendente`;
    let confirmado = JSON.parse(document.getElementById('qd-estado').textContent);
    let base = documentoCompartilhado(confirmado.documento);
    let etiqueta = painel.dataset.etag;
    let pendente = null;
    let envio = null;
    let conflito = null;
    let rascunho = null;
    let gravando = false;
    let consultando = false;
    let atualizarPendente = false;
    let falha = '';
    let aplicarQuadro;
    let podeAtualizar;
    let navegador;
    let canal;
    let timerEnvio = 0;
    let timerConsulta = 0;
    let tentativas = 0;
    let conflitos = 0;

    function estado(mensagem, erro = false) {
      if (indicador.textContent !== mensagem) indicador.textContent = mensagem;
      painel.dataset.estado = erro ? 'erro' : 'normal';
    }

    function avisarSaida(evento) {
      evento.preventDefault();
      evento.returnValue = true;
    }

    function guardarRascunho() {
      try {
        if (pendente) sessionStorage.setItem(chaveRascunho, JSON.stringify({ base, documento: pendente }));
        else if (falha !== 'conflito') sessionStorage.removeItem(chaveRascunho);
      } catch {
        // Mantém o rascunho em memória e o aviso antes de sair se a sessão não puder gravá-lo.
      }
    }

    function definirPendente(documento) {
      pendente = documento;
      if (pendente) window.addEventListener('beforeunload', avisarSaida);
      else window.removeEventListener('beforeunload', avisarSaida);
    }

    function bloquear(tipo, mensagem) {
      falha = tipo;
      estado(mensagem, true);
      if (raiz.contains(document.activeElement)) document.activeElement.blur();
      raiz.querySelectorAll('dialog[open]').forEach((dialogo) => dialogo.close());
      rascunho = pendente || rascunho;
      baixar.hidden = !rascunho;
      recarregar.hidden = false;
      repetir.hidden = true;
      raiz.inert = true;
      if (tipo === 'acesso' || tipo === 'permissao') {
        if (tipo === 'acesso') raiz.hidden = true;
        recarregar.textContent = 'Reabrir quadro';
        navegador?.close();
      }
      guardarRascunho();
    }

    function desbloquear() {
      falha = '';
      raiz.inert = false;
      recarregar.hidden = true;
      repetir.hidden = true;
    }

    async function requisitar(conteudo, forcar = false) {
      const porOperacoes = conteudo?.operacoes && painel.dataset.operacoes;
      const opcoes = conteudo
        ? {
            method: porOperacoes ? 'POST' : 'PUT',
            headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf },
            body: JSON.stringify(
              porOperacoes ? { operacao: conteudo.operacao, operacoes: conteudo.operacoes } : conteudo,
            ),
          }
        : {
            cache: 'no-store',
            headers: etiqueta && !forcar ? { 'If-None-Match': etiqueta } : {},
          };
      const resposta = await fetch(conteudo?.operacoes && painel.dataset.operacoes ? painel.dataset.operacoes : painel.dataset.api, {
        ...opcoes,
        signal: AbortSignal.timeout(12000),
      });
      const revisaoArquivos = resposta.headers.get('X-Orbita-Arquivos-Revisao');
      if (revisaoArquivos !== null) {
        raiz.dispatchEvent(new CustomEvent('qd-arquivos-revisao', { detail: Number(revisaoArquivos) }));
      }
      const dados = resposta.headers.get('Content-Type')?.includes('application/json')
        ? await resposta.json()
        : null;
      return { codigo: resposta.status, dados, etag: resposta.headers.get('ETag') };
    }

    function verificarAcesso(codigo) {
      if ([401, 403, 404].includes(codigo)) {
        bloquear('acesso', 'O acesso a este quadro mudou. Reabra a página para verificar sua sessão.');
        return false;
      }
      return true;
    }

    function confirmar(dados, etag) {
      confirmado = dados;
      base = documentoCompartilhado(dados.documento);
      etiqueta = etag;
    }

    function agendarEnvio(espera = 120) {
      clearTimeout(timerEnvio);
      timerEnvio = setTimeout(() => {
        timerEnvio = 0;
        void enviar();
      }, espera);
    }

    function marcarAtualizacao(espera = 60) {
      atualizarPendente = true;
      if (timerConsulta) return;
      timerConsulta = setTimeout(() => {
        timerConsulta = 0;
        void consultar();
      }, espera);
    }

    function conciliar() {
      if (!podeAtualizar()) {
        if (document.visibilityState === 'visible') agendarEnvio(240);
        return false;
      }
      const { dados, etag } = conflito;
      const novo = combinar(base, pendente, documentoCompartilhado(dados.documento));
      if (!novo) {
        bloquear(
          'conflito',
          'Outra pessoa alterou os mesmos dados. Baixe seu rascunho ou carregue a versão atual.',
        );
        return false;
      }
      confirmar(dados, etag);
      conflito = envio = null;
      definirPendente(igual(novo, base) ? null : novo);
      exibir({ ...confirmado, documento: novo });
      return true;
    }

    async function enviar() {
      if (!pendente || gravando || falha) return;
      if (conflito && !conciliar()) return;
      if (!envio && (!pendente || igual(pendente, base))) {
        definirPendente(null);
        guardarRascunho();
        repetir.hidden = true;
        conflitos = tentativas = 0;
        estado('Alterações salvas');
        if (atualizarPendente) marcarAtualizacao();
        return;
      }
      guardarRascunho();
      envio ||= {
        documento: pendente,
        revisao: confirmado.revisao,
        operacao: crypto.randomUUID(),
        operacoes: operacoesDe(base, pendente),
      };
      gravando = true;
      estado('Salvando alterações…');
      let espera = 0;
      try {
        const resposta = await requisitar(envio);
        const { codigo, dados, etag } = resposta;
        if (codigo === 403 && dados?.codigo === 'planejamento_restrito') {
          bloquear('permissao', dados.erro);
          return;
        }
        if (!verificarAcesso(codigo)) return;
        if (codigo === 409 && dados?.documento) {
          if (++conflitos > 5) {
            bloquear(
              'conflito',
              'O quadro recebeu várias alterações durante a gravação. Seu rascunho está disponível.',
            );
            return;
          }
          conflito = resposta;
          return;
        }
        if (codigo === 400 && ['limite_kanban', 'coluna_restrita'].includes(dados?.codigo) && pendente === envio.documento) {
          envio = null;
          definirPendente(null);
          guardarRascunho();
          exibir(confirmado);
          raiz.dispatchEvent(new CustomEvent('qd-limite', { detail: dados.erro }));
          marcarAtualizacao();
          return;
        }
        if (codigo === 400) {
          bloquear('invalido', dados?.erro || 'O servidor recusou estas alterações.');
          return;
        }
        if (codigo !== 200 || !dados?.documento) throw new Error('Gravação sem confirmação');

        const mudouEquipe = !igual(dados.pessoas, pessoasExibidas);
        const enviado = envio.documento;
        const servidor = documentoCompartilhado(dados.documento);
        confirmar(dados, mudouEquipe ? null : etag);
        // por operações o servidor pode devolver também o que outras pessoas mudaram
        if (pendente === enviado) {
          definirPendente(null);
          if (!igual(servidor, enviado)) mostrarQuandoPossivel(confirmado);
        } else if (!igual(servidor, enviado)) {
          const novo = combinar(enviado, pendente, servidor);
          if (novo) {
            definirPendente(igual(novo, base) ? null : novo);
            mostrarQuandoPossivel({ ...confirmado, documento: novo });
          } else {
            conflito = { codigo: 409, dados, etag };
          }
        }
        envio = null;
        conflitos = tentativas = 0;
        repetir.hidden = true;
        baixar.hidden = !rascunho;
        guardarRascunho();
        if (mudouEquipe) marcarAtualizacao();
        canal?.postMessage(confirmado.revisao);
        raiz.dispatchEvent(new CustomEvent('qd-salvo'));
        estado(pendente ? 'Salvando alterações…' : 'Alterações salvas');
      } catch {
        tentativas += 1;
        espera = Math.min(10000, 500 * 2 ** Math.min(tentativas, 5));
        estado('Sem confirmação do servidor. As alterações serão reenviadas.', true);
        repetir.hidden = false;
        baixar.hidden = false;
        guardarRascunho();
      } finally {
        gravando = false;
        if (pendente && !falha && (navigator.onLine || !espera)) agendarEnvio(espera);
        else if (atualizarPendente && !falha && !pendente) marcarAtualizacao();
      }
    }

    // Arquivar e restaurar são operações atômicas sobre a revisão vista pelo usuário.
    async function alterarArquivo(tipo, tarefa) {
      if (pendente && !gravando && !falha) await enviar();
      if (gravando || pendente || falha || reexibir) throw new Error('Aguarde a sincronização do quadro e tente novamente.');
      gravando = true;
      raiz.inert = true;
      estado('Atualizando arquivo…');
      try {
        const { codigo, dados, etag } = await requisitar({
          operacao: crypto.randomUUID(), operacoes: [{ tipo, tarefa, revisao: confirmado.revisao }],
        });
        if (codigo === 409) throw new Error('O quadro mudou. Confira o cartão e tente novamente.');
        if (codigo !== 200 || !dados?.documento) throw new Error(dados?.erro || 'Não foi possível atualizar o arquivo.');
        confirmar(dados, etag);
        exibir(dados);
        canal?.postMessage(dados.revisao);
        raiz.dispatchEvent(new CustomEvent('qd-salvo'));
        estado('Alterações salvas');
      } catch (erro) {
        estado('Conferindo o quadro…', true);
        throw erro;
      } finally {
        gravando = false;
        raiz.inert = !!falha;
        marcarAtualizacao();
      }
    }

    /** Pedido próprio (conversa, por exemplo), aplicado sobre a versão atual do servidor. A tela continua livre:
        o que for mudado enquanto isso é combinado com a resposta. */
    async function operar(operacao) {
      if (pendente && !gravando && !falha) await enviar();
      for (let i = 0; gravando && i < 50; i++) await new Promise((r) => setTimeout(r, 100));
      if (gravando || pendente || falha) throw new Error('Há alterações sendo salvas. Tente novamente em instantes.');
      gravando = true;
      estado('Salvando alterações…');
      try {
        const resposta = await requisitar({ operacao: crypto.randomUUID(), operacoes: [operacao] }).catch(() => {
          throw new Error('Sem resposta do servidor. Confira a conexão e tente novamente.');
        });
        const { codigo, dados, etag } = resposta;
        if (codigo !== 200 || !dados?.documento) {
          if (codigo === 401) verificarAcesso(codigo);
          throw new Error(dados?.erro || 'Não foi possível salvar. Tente novamente.');
        }
        const antes = base;
        confirmar(dados, etag);
        reexibir = null;
        const novo = pendente && combinar(antes, pendente, base);
        if (pendente && !novo) conflito = resposta;
        else {
          definirPendente(novo && !igual(novo, base) ? novo : null);
          exibir(pendente ? { ...confirmado, documento: pendente } : confirmado);
        }
        canal?.postMessage(confirmado.revisao);
        raiz.dispatchEvent(new CustomEvent('qd-salvo'));
        estado(pendente ? 'Salvando alterações…' : 'Alterações salvas');
      } catch (erro) {
        estado('A última ação não foi salva', true);
        throw erro;
      } finally {
        gravando = false;
        if (pendente && !falha) agendarEnvio();
        else marcarAtualizacao();
      }
    }

    async function consultar(forcar = false) {
      if (consultando || gravando || (!forcar && (falha || pendente || !atualizarPendente))) return;
      if (!forcar && !podeAtualizar()) {
        if (document.visibilityState === 'visible') marcarAtualizacao(240);
        return;
      }
      consultando = true;
      atualizarPendente = false;
      try {
        const { codigo, dados, etag } = await requisitar(null, forcar);
        if (!verificarAcesso(codigo)) return;
        if (!forcar && (falha || pendente || (dados && dados.revisao < confirmado.revisao))) {
          atualizarPendente = true;
          return;
        }
        if (codigo === 304 && !forcar) {
          if (!tentativas && painel.dataset.estado === 'erro') estado('Quadro compartilhado');
          return;
        }
        if (codigo !== 200 || !dados?.documento) throw new Error('Quadro indisponível');
        if (!forcar && !podeAtualizar()) {
          atualizarPendente = true;
          return;
        }
        const mudou = dados.revisao !== confirmado.revisao || !igual(dados.pessoas, pessoasExibidas);
        confirmar(dados, etag);
        if (forcar || mudou) {
          envio = conflito = null;
          conflitos = tentativas = 0;
          definirPendente(null);
          desbloquear();
          guardarRascunho();
          exibir(dados);
          raiz.dispatchEvent(new CustomEvent('qd-atualizado'));
          estado('Quadro atualizado');
        } else if (painel.dataset.estado === 'erro') estado('Quadro compartilhado');
      } catch {
        if (forcar || (!falha && !pendente)) {
          estado(
            forcar
              ? 'Não foi possível carregar a versão atual.'
              : 'Sem conexão. A sincronização será retomada.',
            true,
          );
        }
      } finally {
        consultando = false;
        if (atualizarPendente && !pendente && !falha) marcarAtualizacao(120);
      }
    }

    let reexibir = null;
    function mostrarQuandoPossivel(dados) {
      const primeira = !reexibir;
      reexibir = dados;
      if (!primeira) return;
      const tentar = () => {
        if (!reexibir) return;
        if (podeAtualizar()) {
          const proximo = reexibir;
          reexibir = null;
          exibir(proximo);
        } else setTimeout(tentar, 400);
      };
      tentar();
    }

    // ---- presença: quem mais está com o quadro aberto, e em que célula
    let timerPresenca = 0;
    let focoEnviado = null;
    async function avisarPresenca() {
      clearTimeout(timerPresenca);
      timerPresenca = setTimeout(avisarPresenca, 15000);
      if (!painel.dataset.presenca || document.visibilityState !== 'visible' || falha || painel.saindo) return;
      const ativo = document.activeElement;
      const foco = (raiz.contains(ativo) && ativo.closest('.qd-tabela, .qd-kanban') && ativo.getAttribute('data-k')) || '';
      focoEnviado = foco;
      try {
        const resposta = await fetch(painel.dataset.presenca, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf },
          body: JSON.stringify({ foco }),
          signal: AbortSignal.timeout(8000),
        });
        if (resposta.ok) {
          const { pessoas } = await resposta.json();
          raiz.dispatchEvent(new CustomEvent('qd-presenca', { detail: pessoas }));
        }
      } catch {
        /* Presença é só informativa. */
      }
    }
    raiz.addEventListener('qd-recarregar', () => marcarAtualizacao(0));
    let timerFoco = 0;
    raiz.addEventListener('focusin', () => {
      clearTimeout(timerFoco);
      timerFoco = setTimeout(() => {
        const k = document.activeElement?.getAttribute?.('data-k') || '';
        if (k !== focoEnviado) void avisarPresenca();
      }, 700);
    });

    let pessoasExibidas = confirmado.pessoas;
    function exibir(dados) {
      pessoasExibidas = dados.pessoas;
      if (vista) {
        const remoto = documentoCompartilhado(dados.documento), novo = combinar(vista.base, vista.documento, remoto);
        vista = novo && { base: remoto, documento: novo };
        if (novo) dados = { ...dados, documento: novo };
      }
      aplicarQuadro(dados);
    }

    function dadosDaInterface(estado, preferencias = {}) {
      const recolhidos = new Set(preferencias.recolhidos || []);
      return {
        ...estado.documento,
        pessoas: estado.pessoas,
        visao: preferencias.visao,
        grupos: estado.documento.grupos.map((grupo) => ({ ...grupo, recolhido: recolhidos.has(grupo.id) })),
      };
    }

    function inicial() {
      let preferencias = {};
      let recuperado;
      try {
        const salvas = JSON.parse(localStorage.getItem(chave));
        if (Array.isArray(salvas?.recolhidos)) preferencias = salvas;
      } catch {
        /* Preferências em memória. */
      }
      try {
        const salvo = JSON.parse(sessionStorage.getItem(chaveRascunho));
        if (salvo?.base && salvo.documento) {
          recuperado = combinar(salvo.base, salvo.documento, base);
          if (!recuperado) {
            rascunho = salvo.documento;
            pendente = salvo.documento;
            base = salvo.base;
            falha = 'conflito';
          } else if (!igual(recuperado, base)) definirPendente(recuperado);
        }
      } catch {
        /* Um rascunho indisponível não impede a abertura do quadro. */
      }
      return dadosDaInterface(
        recuperado ? { ...confirmado, documento: recuperado } : confirmado,
        preferencias,
      );
    }

    // ---- só leitura: filtros, ordem e colunas ocultas valem nesta tela e nunca são enviados
    const podeEditar = painel.dataset.edita !== 'nao';
    let vista = null;
    const ids = (lista) => (lista || []).map((x) => x.id);
    function guardarVista(documento) {
      const { layout, ...resto } = documento, { layout: original, ...restoBase } = base;
      if (!igual(resto, restoBase) || (original && (!igual(ids(layout?.colunas), ids(original.colunas)) || !igual(ids(layout?.abas), ids(original.abas))))) return false;
      vista = { base, documento };
      return true;
    }

    /** false: a mudança não vale para quem só vê, e a tela volta ao que está gravado. */
    function salvar(dados) {
      if (!podeEditar) {
        guardarPreferencias(dados);
        if (guardarVista(documentoCompartilhado(dados))) return true;
        queueMicrotask(() => { exibir(confirmado); window.orbita?.avisar('Você pode ver este quadro, mas não alterar.'); });
        return false;
      }
      guardarPreferencias(dados);
      definirPendente(documentoCompartilhado(dados));
      if (!falha) {
        if (!tentativas) estado('Salvando alterações…');
        agendarEnvio(tentativas && !navigator.onLine ? 900 : 120);
      } else guardarRascunho();
      return true;
    }

    function guardarPreferencias(dados) {
      try {
        const recolhidos = dados.grupos.filter((grupo) => grupo.recolhido).map((grupo) => grupo.id);
        localStorage.setItem(chave, JSON.stringify({ visao: dados.visao, recolhidos }));
      } catch {
        /* Preferências em memória. */
      }
    }

    function iniciar({ atualizar, disponivel }) {
      aplicarQuadro = atualizar;
      podeAtualizar = () => document.visibilityState === 'visible' && disponivel();

      if (typeof BroadcastChannel === 'function') {
        canal = new BroadcastChannel(chave + '-sincronia');
        canal.onmessage = ({ data }) => {
          if (data > confirmado.revisao) marcarAtualizacao();
        };
      }
      // a IA mudou este quadro: mostra já, sem esperar a próxima consulta
      document.addEventListener('orbita:quadro-mudou', ({ detail }) => { if (detail.includes(painel.dataset.quadro)) marcarAtualizacao(0); });
      if (painel.dataset.eventos && typeof EventSource === 'function') {
        navegador = new EventSource(painel.dataset.eventos);
        navegador.addEventListener('quadro', ({ data }) => {
          const revisao = JSON.parse(data);
          if (revisao === null || revisao > confirmado.revisao) marcarAtualizacao();
        });
        navegador.addEventListener('acesso', () => verificarAcesso(404));
      }

      const retomar = () => {
        if (document.visibilityState !== 'visible' || falha) return;
        if (pendente) agendarEnvio(0);
        else marcarAtualizacao(0);
      };
      const sonda = () => {
        if (!falha && document.visibilityState === 'visible') marcarAtualizacao();
        const conectado = navegador && navegador.readyState === EventSource.OPEN;
        const intervalo = conectado ? 20000 : 2300;
        setTimeout(sonda, intervalo + Math.floor(Math.random() * 500));
      };
      setTimeout(sonda, 2200);
      setTimeout(avisarPresenca, 600);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') void avisarPresenca();
      });
      window.addEventListener('online', retomar);
      window.addEventListener('focus', retomar);
      document.addEventListener('visibilitychange', retomar);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') guardarRascunho();
      });
      window.addEventListener('pagehide', guardarRascunho);

      repetir.addEventListener('click', () => agendarEnvio(0));
      recarregar.addEventListener('click', () => {
        if (falha === 'acesso' || falha === 'permissao') window.location.reload();
        else void consultar(true);
      });
      baixar.addEventListener('click', () => {
        const documento = rascunho || pendente;
        if (!documento) return;
        const arquivo = new Blob([JSON.stringify(documento, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(arquivo);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'orbita-alteracoes.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });

      if (falha === 'conflito') {
        bloquear(
          'conflito',
          'Há um rascunho desta aba com alterações nos mesmos dados. Baixe-o antes de carregar a versão atual.',
        );
      } else if (pendente) agendarEnvio(0);
      else guardarRascunho();
    }

    // A gestão pode trocar a página ou tirar o quadro da lista de ativos.
    painel.aguardarSalvo = async () => {
      if (pendente && !gravando && !falha) agendarEnvio(0);
      const limite = Date.now() + 5000;
      while (!falha && (pendente || gravando) && Date.now() < limite) {
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
      if (falha || pendente || gravando) throw new Error('Há alterações pendentes. Confira a sincronização do quadro e tente novamente.');
    };
    return { inicial, iniciar, salvar, dadosDaInterface, alterarArquivo, operar, atualizar: () => consultar(true), arquivadas: () => confirmado.arquivadas || [], podePlanejar: painel.dataset.planejador === 'sim', podeEditar };
  };
})();
