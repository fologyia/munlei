# munlei

O Órbita é um aplicativo de gestão de tarefas para equipes, com tabela, Kanban,
convites e quadros compartilhados. O repositório também inclui a demonstração
local criada como estudo de layout com o [REA](https://github.com/morluto/rea).

## Analisar a página com o REA

Requisitos: Node.js 22.19+ (ou 24.11+), Python 3 e Chrome/Chromium.

```bash
scripts/analisar-site.sh                      # padrão: https://monday.com/lang/pt
scripts/analisar-site.sh https://exemplo.com  # outra URL
```

O script abre o Chromium headless com a porta de depuração em `127.0.0.1`,
roda `rea list-browser-targets`, `inspect-web-page`, `analyze-web-bundle` e
`capture-web-screenshot`, e grava tudo em `analise/`:

| Arquivo           | Conteúdo                                                  |
| ----------------- | --------------------------------------------------------- |
| `pagina.json`     | DOM, árvore de acessibilidade, scripts, recursos e rede   |
| `bundle.json`     | Chunks JS, rotas/endpoints candidatos e bibliotecas usadas |
| `screenshot.png`  | Viewport visível (1440×900)                               |

Variáveis opcionais: `CHROME=/caminho/do/chrome`, `CDP_PORT=9222`.

## Demonstração pública (`site/`)

A apresentação do Órbita dá acesso a duas áreas da demonstração.

- **Quadro de gerenciamento** (`#quadro`): mini-app funcional com tabela em
  grupos (responsável, cronograma, status, prazo), visão Kanban, edição inline,
  arrastar e soltar, filtros e dados salvos no navegador.
- **Seção de controle** (`#controle`): título grande e grade 3×2 no desktop,
  acordeão no celular.

```bash
python3 scripts/montar.py                              # gera site/index.html
python3 -m http.server 8000 --directory site           # abre em http://127.0.0.1:8000
```

Cada seção é um par `site/partials/NN-nome.html` + `site/css/sections/NN-nome.css`
(+ `site/js/sections/NN-nome.js`); a base visual fica em `site/css/base.css`.

Os textos, a marca e as ilustrações da demonstração são próprios do Órbita.
As capturas brutas da análise ficam em `analise/`, ignorada pelo Git.

## Aplicativo para equipes

A página inicial abre a demonstração. O link **Entrar** leva à área autenticada
em `/app/`. Os membros acompanham os quadros da equipe e atualizam o andamento.
O dono gerencia os perfis em **Pessoas e quadros** e pode escolher **Planejador** para
quem cadastra, reatribui e exclui tarefas. Essas permissões também estão
disponíveis para o dono e os administradores. O link de convite vence após
sete dias e pode ser utilizado uma vez.

Cada **área de trabalho** representa uma equipe, com seus próprios acessos,
quadros, projetos e relatórios. Para consultar a carteira de uma pessoa
entre disciplinas, mantenha os projetos na mesma área e indique a disciplina
predominante de cada projeto.

No menu **⋯** ao lado de **Área de trabalho**, o dono pode editar nome, cor
e descrição, arquivar ou excluir. Arquivar suspende o acesso e preserva os
convites até o vencimento. Excluir também cancela os convites pendentes.
Em **Todas as áreas**, o dono pode restaurar a área em **Arquivadas** ou
**Lixeira**. As permissões dos membros e o estado de cada quadro são mantidos.

Na tabela, abra **+ Coluna** para pesquisar, adicionar ou voltar a mostrar
colunas. Em **Engenharia**, há modelos para disciplina predominante, fase,
risco, aprovação técnica, ata de reunião e desenho técnico. Use **Tags** para
filtrar por várias etiquetas e **Semana** para selecionar uma semana inteira
a partir de qualquer dia dela.

- O ID identifica a tarefa dentro do quadro. A numeração automática acompanha
  a ordem original, mesmo quando a visualização está ordenada por outra coluna.
- **Progresso por etapas** conta os status concluídos e as confirmações marcadas
  na linha. Ignora status cancelados e mantém o avanço físico independente.
- **Criação** e **Última atualização** exibem data, hora e autor quando há
  registro no histórico.
- **Espelho** exibe, em modo de leitura, o percentual de linhas principais
  concluídas no primeiro quadro conectado à linha. Só considera outro quadro
  ativo da mesma área e exclui subitens e cancelamentos. Com a página visível,
  consulta o quadro conectado a cada 30 segundos.

Use **⋯** no cabeçalho de uma coluna para filtrar, ordenar, agrupar, duplicar ou
mudar o tipo. Em **Configurações → Personalizar coluna** ficam o nome, a descrição,
a largura e a cor de destaque. Em **Editar opções e cores**, escolha a cor ao lado de cada
nome. Listas, tags, status e prioridades aceitam novas opções. As opções
personalizadas têm identificadores estáveis para que renomear ou trocar uma
cor preserve tarefas e filtros. Ao remover uma opção em uso, escolha outra
para receber as tarefas.

Em **Editar opções e cores**, arraste as alças dos status e prioridades ou
use as setas do teclado. Escolha o **Padrão para novas tarefas** e clique em
**Salvar**. A prioridade e os status secundários podem começar em branco.
A ordem do status principal também vale para o Kanban. Arrastar a alça do
cabeçalho no Kanban atualiza essa mesma ordem. Criar um cartão diretamente
em uma coluna usa o status dela. Mudar o padrão preserva as tarefas existentes.

Na coluna principal de status, marque **Conclui** em todas as etapas que
encerram a tarefa. O quadro recalcula as linhas existentes, inclusive datas
de conclusão e avanço. Mantenha ao menos um status de conclusão. Não iniciado
e Cancelado são reservados. Nas demais colunas de status, **Conclui** conta
para **Progresso por etapas**. Prioridades indicam urgência e não encerram tarefas.

- **Descrição da coluna:** explica o que ela significa. Aparece para todos no **ⓘ** ao
  lado do nome, com até 1.000 caracteres.
- **Largura:** arraste a borda direita do cabeçalho, ou dê dois cliques nela para ajustar
  ao conteúdo. **Ajustar todas as colunas** está no menu da primeira. A largura vale para
  todos; quem só lê o quadro não a muda.
- **Mover coluna** permite escolher a posição de destino em todo o quadro.
- **Duplicar coluna** oferece uma cópia com ou sem valores. Para campos únicos
  do planejamento e indicadores calculados, cria um retrato em texto.
- **Alterar tipo de coluna** verifica os valores em todas as tarefas. Quando há
  incompatibilidades, preserva a coluna original e cria uma cópia só com os
  valores convertidos. **Excluir coluna** pede confirmação e permite desfazer.
- A primeira coluna identifica as tarefas. Seu título e largura podem mudar
  por visualização. Cargo e duração são definidos pelo planejamento.

No menu **⋯** do quadro, a equipe pode renomear e configurar a tabela.
Altura das linhas, cabeçalho, coluna fixa e destaque de atrasos são preferências
do usuário neste navegador. A prévia lateral permite pesquisar tarefas sem sair da página.

O dono, administradores e planejadores podem mover quadros entre projetos da mesma
equipe, duplicar, salvar modelos, arquivar e excluir. **Arquivados e lixeira**
permite restaurar inclusive o último quadro da equipe. A exclusão é reversível e
preserva tarefas, arquivos e histórico. As cópias começam sem projeto, histórico,
anexos, conversas ou linhas de base. Os modelos guardam a estrutura sem tarefas.

Em **Alterar tipo**, o modo automático reconhece a coluna NTI. **Carteira de projetos**
conta cada linha principal como um projeto, mesmo sem NTI. **Quadro de tarefas**
deixa as linhas fora da carteira por pessoa. Trocar de tipo preserva o conteúdo.

Quadros compartilhados atualizam a cada cinco segundos enquanto a página está
visível e o quadro está disponível para receber mudanças. Edições de tarefas
(células, criação, exclusão, movimentação, novas atualizações e ações em lote)
são enviadas como operações para `api/v1/quadros/<id>/operacoes/`: o servidor
aplica cada uma sobre a versão atual, então duas pessoas editando células
diferentes não entram em conflito. Só há conflito quando a mesma célula mudou
dos dois lados; nesse caso a página tenta mesclar e, se não der, a pessoa pode
baixar suas alterações em JSON e carregar a versão atual do quadro. Mudanças de
estrutura (título, grupos e colunas) continuam gravando o documento inteiro.

Uma tarefa pode ter até dez responsáveis (`pessoas`); o primeiro também fica em
`pessoa`, que os relatórios, a agenda e a capacidade continuam usando. A página
avisa a cada 15 segundos quem está com o quadro aberto (`presenca/`) e mostra a
célula em que cada pessoa está.
As consultas usam a revisão e a lista de pessoas para verificar se o quadro
mudou. Quando ambos continuam iguais, o servidor confirma a versão sem
buscar ou reenviar o documento. As alterações confirmadas gravam o documento,
o histórico e os avisos na mesma transação.
O serviço `orbita.quadros.salvar_documento` concentra a validação da revisão e
a gravação compartilhada pelos fluxos de edição.

Para transferir dados da demonstração com um perfil de planejamento, faça uma edição nela e abra
**Importar quadro deste navegador** na página da equipe. Use o mesmo
navegador e o mesmo endereço do site, incluindo a porta se houver.
A importação cria um quadro com os grupos, tarefas, ordem, datas e status
salvos. Os responsáveis fictícios ficam livres para serem reatribuídos.

### Arquivos dos quadros

Na coluna **Arquivos** do quadro ou no cartão do Kanban, abra o painel
da tarefa para anexar, visualizar ou baixar arquivos. O clipe indica
quantos anexos há na tarefa. O link **Arquivos** do quadro abre a
biblioteca, onde também é possível enviar arquivos gerais e buscar ou
filtrar por tipo e tarefa.

São aceitas imagens JPG, PNG, GIF e WebP, PDFs e documentos do Word,
Excel e PowerPoint de até 25 MB. Fotos e PDFs abrem no navegador.
Qualquer membro da equipe pode enviar e baixar arquivos. Quem enviou o
arquivo e os perfis de planejamento podem removê-lo. Envios e remoções
ficam no histórico do quadro.

O banco guarda os metadados e os arquivos ficam no diretório privado
`arquivos/`. Em desenvolvimento, `ORB_ARQUIVOS_DIR` permite indicar
outro diretório. O Compose usa o volume persistente `arquivos`. Inclua
esse volume no mesmo backup do PostgreSQL e restaure os dois juntos.

### Projetos com moldes e calendário

Em **Planejamento**, agrupe as tarefas por quadro ou pessoa. Use **Criar tarefa**
ou edite diretamente as células de responsáveis, cargo, dias úteis, horas,
cronograma, prazo e status. Selecione várias linhas para editar em lote.
O responsável vê a tarefa no quadro e em **Minhas atividades**. O cadastro
e as mudanças de responsabilidade ficam no histórico.

Em **Moldes de projeto**, escolha um ponto de partida como **Estrutura
metálica**. Na criação do projeto, o planejador pode acrescentar, remover
e reordenar tarefas, escolher o cargo e o responsável de cada etapa e informar
a duração em dias úteis. O dono e os administradores também podem salvar
moldes próprios da equipe ou personalizar os exemplos iniciais.

O quadro criado agrupa as tarefas pelas etapas do molde. As datas são
calculadas em sequência a partir da data escolhida, em dias úteis de segunda a
sexta-feira, pulando os feriados da equipe.
Use **Planejar etapas** no quadro para ajustar as estimativas e
recalcular as tarefas abertas, preservando as datas das tarefas concluídas.
Cada quadro guarda sua própria cópia das etapas.

O **peso** de cada tarefa do molde é opcional: diz quanto ela vale no avanço do
projeto. Sem peso em todas, conta a duração.

#### Etapas dentro de um projeto

Numa carteira, o avanço de cada linha pode ser informado à mão ou vir das etapas
dela. Há três caminhos: a célula do avanço (**Medir por etapas**), o menu da linha
(**Adicionar etapas de um molde…**) ou, em **Moldes de projeto**, o botão
**Adicionar a um projeto**, que procura o projeto e abre o quadro dele com o molde
pronto. Para um projeto que ainda não existe, veja **Projeto novo**, abaixo. Escolha quem faz cada cargo e, se quiser, a data em que as etapas começam; marque as que já foram feitas ou que não se
aplicam. As etapas entram como subitens e o avanço da linha passa a ser a soma das
concluídas. Etapa em andamento sem % informado conta como 0%.

Um projeto pode receber vários moldes. Com **Juntar em um subitem**, cada um entra
dentro de um subitem com o nome dele (Projeto mecânico, Projeto elétrico). A opção já
vem marcada para quem chega pela tela de moldes ou quando o projeto já tem subitens. O
peso só conta no projeto se todas as etapas dele tiverem peso.

- **Marcos de medição** traz sete marcos com peso, de 10% a 100%.
- **Projeto de engenharia** traz o levantamento e as fases conceitual e detalhada,
  com emissões e aprovações.

Com data de início, as etapas ficam em sequência, em dias úteis, ligadas uma à
outra, e as datas da linha passam a vir delas. Sem data, só o avanço é acompanhado.
Clicar no avanço de uma linha com etapas abre a lista delas, para marcar cada uma como
a fazer, fazendo ou pronta. Ao retirar as etapas, volta a valer o avanço informado antes.
O prazo original não muda quando as etapas entram; só a previsão passa a vir delas.

#### Projeto novo

**Novo projeto com etapas**, na seta de **Criar tarefa**, cria a linha da carteira já
pronta: número (a coluna que identifica a linha), nome, coordenador, responsável, prazo
original, início, moldes e quem faz cada cargo. Também se chega por **Novo projeto**, na
página Carteira, e pelos moldes, em **Adicionar a um projeto**.

- Um molde deixa as etapas direto na linha; com dois ou mais, cada um fica em um
  subitem com o nome dele e todos começam no mesmo dia. Sem molde, nasce só a linha.
- Um número que já existe no quadro é recusado, com o nome do projeto que o usa.
- A coluna Projetista é preenchida com quem foi escolhido como projetista, se ela
  aceitar esse nome.
- Tudo entra em uma gravação, e **Desfazer** retira tudo. Só o planejamento cria.

#### Previsto, real e desvio

As colunas **% previsto** e **Desvio** dizem quanto cada linha deveria ter hoje e a
diferença para o % real. Já vêm na Carteira de OS e podem ser acrescentadas a qualquer
quadro em **+ Coluna**.

- O **previsto** cresce por igual, em dias úteis, do início até o prazo original. Se
  houver linha de base, valem as datas dela. Empurrar a previsão atual não diminui o
  previsto. Numa linha com etapas, ele é a soma das etapas, com o peso de cada uma.
- O **desvio** é o real menos o previsto: vermelho a partir de 10 pontos abaixo, amarelo
  a partir de 5, verde dentro do previsto e azul a partir de 5 pontos à frente.
- Sem início e prazo não há previsto: a célula mostra **Definir datas**.

Clicar em qualquer uma das três colunas abre a janela **Andamento**, com as datas e o %
da tarefa. Cada clique já grava e pode ser desfeito, o status acompanha o %, e as setas
passam para a próxima tarefa em aberto. Em **Tarefas atribuídas a mim**, uma faixa
mostra quantas tarefas da pessoa estão abaixo do previsto ou sem data ou %, e o botão
**Preencher o que falta** começa pela primeira delas. Quem executa preenche as próprias
datas e o %, desde que a coluna não esteja restrita em **Quem edita esta coluna**.

Aplique `python manage.py migrate` (`0034`), que acrescenta as duas colunas às carteiras
que já existem.

O **Calendário** da equipe reúne as tarefas de todos os quadros, em calendário
(mês ou semana) ou **Gantt**. Clique num dia para criar uma tarefa, arraste para
mudar a data, estique para mudar a duração e clique na tarefa para editar nome,
status, responsáveis, datas, prazo e avanço. Cada mudança é gravada na hora, com
as permissões do quadro, e pode ser desfeita. Solte uma tarefa em **Sem data** para
tirar a data dela.

Os filtros de pessoa, quadro, status e texto ficam no endereço, para compartilhar.
O calendário mostra o cronograma, só o término, o prazo ou a conclusão, e abre em
**Término** quando a maioria das tarefas dura mais de 14 dias. O Gantt agrupa por
quadro ou pessoa; puxe o ponto no fim de uma barra para vincular tarefas do mesmo
quadro. O que outras pessoas mudam aparece em até 30 segundos. A página carrega
todas as tarefas da equipe de uma vez.

Em **Atividade**, cada linha é uma gravação, com o antes e o depois de cada
campo. Quem muda quatro ou mais itens de uma vez gera uma linha resumida, que se
abre no lugar. Pesquise pelo nome do item, quadro ou autor (com ou sem acentos) e
filtre por quadro, pessoa, o que mudou, tipo de registro e período, sem recarregar
a página. O filtro de pessoa inclui as mudanças feitas por ela e aquelas em tarefas
sob sua responsabilidade. O que a equipe muda entra no alto em até 30 segundos.
O botão **Registro** e o menu do quadro abrem a mesma lista só daquele quadro.
O dono e os administradores têm também a aba **Histórico completo**, com pessoas,
convites, configurações e e-mails.

Em instalações existentes, aplique as migrações com `python manage.py migrate`
antes de iniciar a nova versão. A migração preserva os perfis atuais.

### Preencher o quadro

Preencher é como numa planilha, e a lista completa está em **Atalhos do
teclado**, no menu `⋯` do quadro:

- Digitar sobre a célula já começa a edição; **Tab** vai para a próxima célula a
  preencher, **Enter** abre, **Delete** limpa e **F2** renomeia a tarefa.
- **Ctrl+C** e **Ctrl+V** copiam células ou um bloco vindo do Excel. O que não
  couber numa célula (data inválida, pessoa fora da equipe) fica de fora, e o
  aviso diz o motivo. Uma lista colada em **+ Adicionar tarefa** cria uma tarefa
  por linha.
- Com várias tarefas marcadas, mudar uma célula muda todas elas.
- **Ctrl+Z** ou **Desfazer** no aviso revertem edições, exclusões de tarefas,
  grupos e visualizações, e vínculos. O servidor guarda as tarefas excluídas por
  um dia: ao desfazer, voltam também os vínculos e os autores das atualizações.
- **Filtro** mostra os valores que existem no quadro, com a contagem de cada um.
  Filtro, ordem, colunas ocultas e agrupamento mudam na hora, e a combinação
  pode ser salva como uma visualização nova. O rodapé de cada grupo resume datas,
  status, números e pessoas.

No celular, a tabela, o Kanban, o Gantt e o painel da tarefa se ajustam à
largura da tela.

Em quadros com mais de 80 tarefas, só as linhas e os cartões perto da tela são
montados por inteiro; os outros guardam o nome e se completam ao rolar. Por isso, o
Ctrl+F do navegador acha só o nome das tarefas distantes. Para procurar nas outras
colunas, use a pesquisa do quadro. A impressão sai completa.

### Colunas, fórmulas e cores por condição

**+ Coluna** traz também valor (moeda ou outra unidade), cronômetro, avaliação, telefone, e-mail,
hora, local, votação, país, fuso, cor e botão.

- **Números:** em **Configurar**, escolha a unidade, as casas decimais e o que o rodapé do grupo
  mostra (soma, média, mediana, mínimo, máximo, contagem ou nada).
- **Botão:** muda o status, a data, o grupo, o responsável ou outra coluna da tarefa com um clique.
- **Votação:** cada pessoa só muda o próprio voto. O servidor repõe os votos dos outros.
- **Fórmula:** aceita condições, datas, números e textos, com `{Nome da coluna}` entre chaves e `;`
  entre os argumentos: `SE({Status} = "Feito"; "ok"; DIAS(HOJE(); {Prazo}))`. A janela tem pesquisa de
  colunas e funções, pinta a fórmula e mostra o resultado enquanto se escreve. Os nomes em inglês do monday também
  valem (`IF`, `SWITCH`, `FORMAT_DATE`), assim como `{Cronograma#End}`. `NOW` e `SECOND` não existem aqui. `DIASÚTEIS` e `SOMADIASÚTEIS` seguem os feriados da equipe.
  Renomear uma coluna não quebra a fórmula. Na aba **Assistente de IA**, descreva o resultado e confira a sugestão antes de
  usar; vão para a OpenAI o pedido, a fórmula atual e os nomes, tipos e opções das colunas, sem as tarefas (`orbita/formula_ia.py`). As fórmulas antigas, de duas colunas, continuam valendo.
- **Cores por condição** (balde de tinta na barra ou menu da coluna): pinta a linha, a célula ou o
  cartão quando a tarefa atende à regra. A primeira regra que combina vale. Todos veem as cores.
- **Avançado:** o filtro pode valer **só para mim**, em todas as visualizações (fica neste navegador), ou
  para **todos** em uma visualização. Quem limpa um filtro salvo limpa só para si, até recarregar.

- **Quem edita esta coluna** (menu da coluna, só para quem planeja): restringe a edição a quem planeja e às pessoas
  marcadas. Os outros continuam vendo os valores, e as automações continuam podendo preenchê-la. O servidor confere cada
  gravação em `orbita/permissao_colunas.py`. Colunas calculadas ou que já têm regra própria não entram.

A fórmula é calculada na página. A pesquisa do quadro acha o que aparece nas células, inclusive o resultado das
fórmulas, e os painéis somam esse resultado. A busca do topo e a importação não o usam.

Ao arrastar uma linha, um cartão, uma coluna ou um grupo, o que se move acompanha o ponteiro e o lugar de destino aparece
antes de soltar. Quem pediu menos movimento no sistema vê só as marcas (`site/js/arraste.js`).

**Tarefas atribuídas a mim** é uma visualização com o filtro avançado
“Responsável é Eu”: é a mesma para todos, e cada pessoa vê nela as próprias tarefas.
Os quadros já vêm com ela, e o botão **+** das visualizações cria outra. **Eu** também
pode ser usado em qualquer regra de coluna de pessoa.

Com um filtro ligado, a tarefa, o subitem ou o grupo recém-criado continua à mostra
mesmo sem atender ao filtro, até o filtro ou a visualização mudar. Abrir uma tarefa
pela seta mostra todos os subitens dela.

### Ligar quadros da mesma área

- **Conectar tarefas** liga cada tarefa a uma ou mais tarefas de outro quadro, e **Espelhar coluna** mostra uma
  coluna delas. O valor vem sempre do outro quadro e é só para leitura.
- **Painel com vários quadros:** em **Reunir outros quadros**, escolha até 20. Contagens, status, números, atrasos e
  a **Situação por quadro** somam todos, e o Gantt e a galeria também mostram os escolhidos. Status e
  colunas se encontram pelo nome, e colunas com unidades diferentes não são somadas. No Gantt, as
  tarefas dos outros quadros são só para leitura: clique para abrir. Com mais de 400 tarefas, os grupos
  começam fechados. Vínculos, linha de base e caminho crítico valem só para o quadro aberto.
- **Mover ou copiar para outro quadro** (menu da tarefa ou seleção múltipla, só para quem planeja): os subitens
  vão junto, até 500 por vez. Mover leva também conversa, arquivos, horas e reprogramações; copiar leva só
  os dados. A prévia mostra as colunas sem par, que podem ser criadas no destino. **Desfazer** (no aviso ou
  com Ctrl+Z, sem recarregar a página) devolve as tarefas; ele é recusado se elas já mudaram no destino, e as colunas
  criadas lá ficam. Uma tarefa com o avanço ligado a outro quadro só pode ser copiada.

Tudo respeita a área de trabalho: um quadro de outra área nunca aparece nem é lido.

### Conversas

Em cada atualização dá para **responder**, **reagir**, **fixar**, **editar** e **excluir**. Só quem
escreveu edita; quem planeja também pode excluir. A nota excluída some do texto, mas o registro de que
existiu permanece. Mencionar alguém numa resposta ou numa edição avisa essa pessoa uma vez.

A barra de formato vale para atualizações, respostas e edições: negrito, itálico, sublinhado, tachado, listas, lista de
verificação, subtítulo, citação, código e link, com Ctrl+B, Ctrl+I e Ctrl+U. O texto é guardado com marcas simples
(`**negrito**`), convertidas na tela por `site/js/texto-nota.js`.

### Automações

Em **Automações**, no topo do quadro, quem planeja cria regras “quando isto acontecer, então faça isto”.

- **Criar:** comece por um modelo pronto ou do zero. Cada parte da frase abre uma lista com busca.
- **Gerir:** pesquise, filtre por ligadas, desligadas ou com problema, e ligue ou desligue cada uma. O menu **⋯** edita,
  duplica, exclui e mostra o histórico dela; a aba **Histórico de execuções** mostra o do quadro inteiro.

O que cabe numa regra:

- **Quando:** uma coluna mudar (para qualquer valor, para um valor ou de um valor para outro), uma tarefa for criada, alguém receber a tarefa, todos os subitens terminarem, uma data
  chegar (até 60 dias antes ou depois) ou for um dia e horário (todo dia, dia útil, semana ou mês).
- **Se:** até cinco condições sobre as colunas da tarefa.
- **Então:** até cinco ações: mudar uma coluna, mover de grupo, mudar os responsáveis, definir uma data em dias corridos ou
  úteis, criar um subitem ou uma tarefa e avisar pessoas no sino. Em outro quadro da mesma área: criar uma tarefa, mover a
  tarefa para lá ou mudar uma coluna das tarefas ligadas.

Como funciona:

- As mudanças entram na mesma gravação de quem editou e aparecem no Registro do quadro com o nome da automação. Quem não
  planeja também dispara as regras.
- Uma automação pode disparar outra, mas cada uma roda uma vez por tarefa em cada gravação, e tarefas criadas por automação
  não disparam nada na mesma gravação. Assim não há ciclo.
- Se uma ação não couber (limite do Kanban, níveis de subitens), nada daquela regra é aplicado e a falha fica no histórico
  dela. A edição da pessoa é gravada do mesmo jeito.
- Uma regra que usa coluna, grupo ou pessoa que não existe mais para de rodar, e a lista mostra o que ajustar.
- Importar planilha, trazer tarefa de outro quadro e desfazer uma exclusão não disparam automações. Desfazer uma edição não
  desfaz o que a automação fez.
- **Executar agora**, em cada automação da lista, ou **Criar e executar agora**, ao criar, aplica a regra na hora às tarefas em
  que o gatilho já vale (as que estão naquele status, com a data já chegada, já atribuídas…) e que atendem às condições. Antes
  de rodar, a tela mostra em quantas tarefas ela vai agir. Funciona também com a automação desligada.
- As de data e de horário rodam no serviço `avisos` (`notificar_prazos --intervalo`), a cada cinco minutos.

Entre quadros:

- **Criar em outro quadro** pode levar datas, responsáveis e as colunas de mesmo nome. Se este quadro tiver uma coluna
  **Conectar tarefas** apontando para o outro, a nova já nasce ligada, e a regra não repete a que ainda está aberta.
- **Mudar as tarefas ligadas** segue a coluna Conectar tarefas de qualquer um dos dois quadros. A mudança dispara as regras
  do outro quadro; a corrente nunca volta a um quadro por onde já passou.
- A regra só age enquanto a pessoa que a salvou puder editar o outro quadro.

Exemplo de corrente: o projeto começa na Carteira e cria a tarefa no quadro de quem executa; quando ela é concluída, a
etapa ligada na Carteira é concluída; quando todas as etapas terminam, o projeto é concluído.

As regras são conferidas e aplicadas por funções sem banco em `orbita/regras.py`; `orbita/automacoes.py` guarda, agenda e
responde à tela.

### Formulários

A visualização **Formulário** transforma respostas em tarefas do quadro. Quem planeja monta as perguntas, publica e manda o
link; cada resposta entra no grupo escolhido.

- **Perguntas:** cada uma grava numa coluna do quadro. Dá para usar as colunas que já existem ou escrever uma pergunta nova,
  que cria a coluna: texto, lista, várias opções, número, data, caixa de confirmação, e-mail, telefone e nota. Também há
  arquivos (até 5, com 25 MB no total). Colunas de pessoas não podem ser usadas.
- **Perguntas condicionais:** em **Aparece**, escolha uma pergunta anterior e as respostas que mostram esta. Servem as
  perguntas que se respondem escolhendo: lista, várias opções, caixa de confirmação e nota. O que fica oculto não é exigido
  nem gravado; o servidor confere isso de novo. Se a opção ou a pergunta de que ela depende sair do quadro, ela aparece sempre.
- **Quem responde:** qualquer pessoa com o link, sem entrar no Órbita, ou só quem vê o quadro.
- **Dentro de outro site:** marque **Permitir que apareça dentro de outros sites** e cole na sua página o código que a aba
  mostra. Só vale para formulários abertos a qualquer pessoa. Quem responde por ali é sempre tratado como anônimo, mesmo que
  tenha entrado no Órbita. As outras páginas do Órbita continuam sem poder ser abertas dentro de outros sites.
- **O que aparece:** só o título, a apresentação, as perguntas e as opções delas. O nome do quadro, as tarefas e as pessoas
  não aparecem.
- **Parar:** “Parar de receber” fecha o formulário e “Trocar o link” invalida o endereço antigo. Ele também para se o quadro
  for arquivado ou a visualização for excluída.
- **Avisos e automações:** quem planeja pode receber um aviso a cada resposta. As automações de “tarefa criada” valem para as
  respostas, por exemplo para dar um responsável.

Contra abuso, quem responde sem entrar pode enviar até 30 respostas por hora por endereço de internet. Cada formulário recebe
até 500 respostas e 500 MB de anexos por dia. Os números estão no início de `orbita/formularios.py`. O endereço de internet
não é guardado, só um código derivado dele, que expira.

### Tarefas que se repetem

No menu da tarefa, **Repetir tarefa…** define o intervalo (dias, dias úteis, semanas, meses ou anos) e, se
quiser, a data final. **Ao concluir** a tarefa, a próxima nasce com as datas adiante, os mesmos subitens e o
status inicial. Reabrir a tarefa retira a próxima, se ninguém mexeu nela. No **Meu To Do**, use o campo
**Repetir** do item.

Em **Criar a próxima**, a tarefa do quadro com data pode repetir **no dia do prazo**, mesmo sem concluir a atual. Cancelar
a tarefa encerra a série. Esse modo roda no serviço `avisos`, e não existe no Meu To Do.
Só quem planeja define a repetição de uma tarefa do quadro.

### Busca e avisos na barra do topo

A barra aparece em todas as páginas:

- **Busca (Ctrl+K):** procura quadros e tarefas de todas as equipes da pessoa, pelo
  nome e pelas colunas de texto, número, lista, link e documento (um código de NTI,
  por exemplo), sem diferenciar acentos. As tarefas do quadro aberto vêm primeiro. As
  setas e **Enter** escolhem, e a tarefa abre no próprio quadro. Pessoas, datas,
  status e prioridade ficam para o **Filtro** do quadro.
- **Sino:** mostra os avisos de todas as equipes. Clicar num aviso abre a tarefa (uma
  menção abre a conversa) e o marca como lido; o ponto azul alterna entre lido e não
  lido. **Marcar todas como lidas** pode ser desfeito. Ninguém recebe aviso do que
  acabou de fazer. Avisos anteriores à migração `0020` abrem só o quadro.

O endereço da página acompanha a tarefa aberta: copie-o para mandar o link dela.
Limite: a busca lê todos os quadros da pessoa a cada consulta; isso não foi medido
com centenas de quadros.

### Calendário e Gantt do quadro

No Gantt, **Ajustar** enquadra o período na tela. Use **Dias**, **Semanas**
ou **Meses** para examinar um trecho. A seta ao lado de **Tarefa** recolhe
a lista e as setas de cada grupo deixam só o resumo com início, fim e duração.
Em **Exibição**, escolha agrupamento, cores e etiquetas ou ative **Só abertas**.
Quadros de OS começam por responsável, com cores de status. Nos demais,
a divisão e as cores seguem os grupos do quadro. O navegador lembra o
agrupamento, as cores, as etiquetas, os vínculos visíveis e a exibição de dias
não úteis por usuário e visualização nos quadros compartilhados.

Use **Avançado** na barra do quadro para combinar condições com **E** ou **OU**.
Os atalhos de responsável e prazo acrescentam regras. Confira a contagem
antes de aplicar. As regras acompanham a troca de abas até limpar ou recarregar,
sem alterar as preferências dos colegas.

No **Painel**, o panorama por grupo mostra o período, os atrasos pelo prazo
original e a fração de tarefas concluídas entre as filtradas, sem canceladas.

As duas visualizações mudam datas com o mouse, com o dedo (segure e arraste) ou
com o teclado, e cada mudança tem **Desfazer**:

- **Mover:** arraste a tarefa. Ela mantém a quantidade de dias úteis e pula fim
  de semana e feriado; o texto ao lado do ponteiro mostra as datas novas.
- **Esticar:** puxe uma das pontas para mudar só o começo ou só o fim.
- **Sem data:** no Calendário, arraste da lista **Sem data** para um dia, ou de
  volta para ela para tirar a data. No Gantt, clique ou desenhe o período na linha
  da tarefa.
- **Criar:** no Calendário, clique num dia vazio (só quem planeja).
- **Vincular:** no Gantt, puxe o ponto no fim da barra até a tarefa que vem
  depois. Se as datas não respeitarem o vínculo, a janela oferece **Ajustar datas**.
- **Teclado:** **Alt** com as setas move a tarefa em foco; com **Shift**, muda só o
  fim. **Esc** desiste do arraste.

No Calendário, **Datas** escolhe a coluna que posiciona as tarefas (o cronograma
inteiro, só o término, o prazo ou uma coluna de data própria) e **Cor** alterna
entre status e grupo; a escolha fica guardada na visualização. Num quadro de
tarefas longas, ele já começa pelo término. Tarefas cujas datas vêm dos subitens
não são arrastadas: mudam pelos subitens.

### Planejamento dentro do quadro (avanço, linha de base, CPM, curva S)

Tudo acontece no próprio quadro, sem telas à parte:

- **Colunas** (botão `+` da tabela): **Avanço físico** (barra de progresso;
  clique para escolher o % com controle deslizante ou marcos 0/10/30/…/100, ou
  "Sem % (N/D)"), **Peso** (só planejamento edita), **Depende de** (vínculos) e
  **Caminho crítico** (folga em dias úteis; vermelho = crítica). Qualquer membro
  atualiza o avanço.
- **Abas** (`+` ao lado das abas): **Gantt** com barras de status preenchidas
  pelo avanço, barra hachurada da linha de base, setas dos vínculos, linha de
  hoje (é onde ele abre), contorno vermelho no caminho crítico, filtro "Só
  caminho crítico" e escala em dias, semanas ou meses; clique numa barra abre a
  tarefa. **Curva S** com previsto
  (tracejado) e real (contínuo), leitura ao passar o mouse ou focar os pontos.
  **Avanço e saúde** com saúde e motivo, cartões de real/previsto/desvio físico/
  desvio de prazo/término calculado, caminho crítico, impedimentos, avanço por
  grupo e o botão **Salvar linha de base** (nova versão exige motivo).
- Data de status, base de peso e versão da linha de base mudam na hora pelos
  chips no topo das abas. Os números vêm do servidor
  (`GET api/v1/quadros/<id>/planejamento/`) e se atualizam sozinhos após cada
  edição. `?visao=saude|curva|gantt` abre a aba direto (os endereços antigos
  `/avanco/`, `/curva-s/` e `/caminho-critico/` redirecionam para elas).

Regras: o avanço real é Σ(peso × avanço) ÷ Σ peso sobre as tarefas sem
subitens; a base de peso é o peso informado, depois a duração em dias úteis, ou
a média simples escolhida explicitamente, e nunca se misturam. Concluída vale
100%, não iniciada 0%; em andamento sem % deixa o resultado **N/D**
(desconhecido nunca vira 0). A linha de base é uma cópia imutável e versionada;
mudanças de escopo aparecem à parte. O previsto é linear em dias úteis na data
de status; o desvio físico compara o mesmo escopo e o desvio de prazo usa dias
corridos. Cada gravação que muda status, avanço ou peso registra a medição do
dia (`MedicaoAvanco`) usada no real da curva S. Aplique `python manage.py migrate`.

### Vínculos entre tarefas

Na coluna **Depende de**, no painel da tarefa ou no elo ao lado do nome no Gantt,
o planejamento escolhe de quais tarefas do mesmo quadro ela depende: digite para
buscar, e Enter inclui a primeira. Cada mudança é gravada na hora, fica no
histórico e tem **Desfazer**. Os demais membros consultam.

Cada vínculo tem um tipo e uma defasagem em dias úteis (positiva ou negativa):
**TI** (término → início, o padrão), **II** (início → início), **TT** (término →
término) e **IT** (início → término). A sucessora nunca começa/termina antes do
limite imposto; com várias predecessoras vale a mais restritiva.

Se a tarefa que falta ainda não existe, digite o nome e use **+ Adicionar “nome”
como nova tarefa**: ela nasce no mesmo grupo e já vinculada.

O que acontece quando a data de uma tarefa muda é escolhido por quadro, em
**Datas de quem depende** (menu da coluna Depende de) ou no pé da janela de
vínculos. Só quem planeja escolhe:

| Modo | O que faz |
|---|---|
| **Nenhuma ação** (padrão) | As datas não mudam sozinhas. O conflito fica em vermelho, a janela mostra quais tarefas mudam e para quando, e **Ajustar datas** aplica |
| **Flexível** | Quem depende é empurrado para a frente, só o preciso para respeitar o vínculo |
| **Restrito** | O intervalo é mantido: quem depende anda os mesmos dias úteis, para a frente ou para trás |

As datas que andam sozinhas entram na mesma gravação e aparecem no Registro do
quadro com o nome do modo. Só as tarefas que dependem da que mudou são tocadas;
conflitos antigos em outras partes ficam como estavam. Importar planilha não
move ninguém. **Desfazer** traz de volta a tarefa editada; no Restrito as outras
voltam junto, pelo mesmo intervalo, e no Flexível elas ficam onde estão. Num
quadro com a coluna Reprogramações, cada data que andou sozinha entra como
reprogramação sem motivo informado.

Em todos os casos a duração em dias úteis é mantida e tarefas concluídas não
andam. Uma tarefa com subitens também não anda, porque as datas dela vêm deles: o
conflito fica em vermelho até alguém ajustar os subitens. Um vínculo que fecharia
um ciclo é recusado, também entre uma tarefa e o pacote em que ela está, e a
falta de cronograma é avisada pelo nome da tarefa.

Limites: a semana é sempre de segunda a sexta; não há restrições de data fixa;
a defasagem é sempre em dias úteis.

### Exportar para Excel

**Exportar para Excel** fica no **⋯** do quadro, no menu da visualização, no menu do grupo (só aquele grupo) e na barra
das tarefas selecionadas (só elas). Quem só visualiza também exporta. A planilha é montada no navegador
(`site/js/exportar-planilha.js` e `site/js/excel.js`), porque é lá que as fórmulas e os filtros são calculados.

- **O que sai:** as colunas visíveis, na ordem da tela, com os filtros, a pesquisa e a ordenação da visualização. Números,
  datas e porcentagens vão como valores do Excel, e os status com a cor. Os subitens ficam agrupados abaixo da
  tarefa. O grupo é uma coluna, para o filtro do Excel funcionar na lista inteira.
- **Opcional:** as atualizações das tarefas, em outra aba, e as colunas ocultas.
- **Editar e trazer de volta:** a última coluna é o **ID da tarefa**. Com ela, importar a planilha editada atualiza as
  mesmas tarefas. Sem mudanças, nada é gravado.
- **Cópia por e-mail:** a opção só aparece quando o servidor envia e-mails (`ORB_SMTP_*`). A planilha vai anexada, só
  para o e-mail de quem exporta, até 10 vezes por hora (`orbita/exportacao.py`).

Um texto que começa com `=` continua texto: nada do que foi digitado no quadro vira fórmula no Excel.

### Importar planilha

Na seta de **Criar tarefa** e no **⋯** do quadro, quem planeja usa **Importar arquivo**, em três passos. Nada é gravado
antes do último botão.

1. **Enviar** um `.xlsx` ou `.csv`, escolhendo ou arrastando o arquivo.
2. **Mapear colunas.** O Órbita reconhece as que consegue, e cada uma pode ser trocada, deixada de fora ou virar uma
   coluna nova do tipo escolhido. Também se escolhe a aba da planilha e o grupo que recebe as tarefas.
3. **Tratar correspondências.** As tarefas que já existem são atualizadas, puladas ou importadas de novo, reconhecidas
   pela coluna escolhida (ID da tarefa, ID externo, EAP, nome ou uma coluna de texto, número, e-mail ou telefone). A
   prévia mostra o resultado de cada linha.

Aceita nome, ID da tarefa, ID externo, código EAP, grupo, responsáveis, status, início, término, prazo, duração,
avanço, horas, peso, predecessoras (`10TI+2d; 12II`) e datas da linha de base. Datas e decimais seguem o padrão
brasileiro.

- **Reimportar não duplica.** Prefira reconhecer pelo ID: o EAP muda quando o
  cronograma é renumerado, e um nome repetido não identifica a linha. Célula vazia não apaga o valor atual, e tarefa que
  saiu da planilha não é excluída do quadro.
- **Linha com erro fica de fora** (data inválida, chave repetida, sem nome) e as
  demais entram. Predecessora, pessoa ou nível não encontrados viram aviso;
  nenhum vínculo é inventado. Um ciclo impede a importação inteira.
- **Linha de base:** com as colunas de início e término da base, cria uma nova
  versão só com as tarefas da planilha que têm essas datas.
- **Colunas do próprio quadro** (texto, número, lista, prioridade e data) também
  são reconhecidas pelo nome. No menu de uma coluna de texto, **Usar como código
  na importação** faz dela a chave que reconhece a linha.
- **Pessoas que não estão na equipe** podem ser cadastradas na importação, sem
  acesso ao sistema, marcando a opção na prévia.

Limites: 5 MB, 2.000 linhas, uma aba por vez; `.xls` antigo e `.mpp` não são
lidos. Duração zero vira marco. No Excel, formate a
coluna de EAP como texto: como número, `1.10` vira `1.1`.

### Carteira de OS

Em **Adicionar quadro**, o tipo **Carteira de OS** cria um quadro comum já com as
colunas de quem contrata projetos: NTI, MM, projetista, prazo original (PO),
emissão e previsão (CRO), fase, engenharia solicitada, solicitante e outras. As
menos usadas começam ocultas, e todas podem ser renomeadas, ocultadas ou
excluídas. NTI e MM são números diferentes e ficam em colunas separadas; a
importação reconhece a linha pelo NTI. Valores e contratos ficam de fora.

- **Farol** (coluna): calculado no servidor pela data de hoje, e não pelo status
  escolhido. Uma OS "em andamento" com a data vencida aparece vencida. Sem data, ou
  sem a data de conclusão, ele diz isso em vez de supor.
- **Farol** (visualização): cartões por situação que filtram a lista, e a
  pontualidade por projetista, responsável ou outra coluna. "No prazo" compara a
  conclusão com o prazo original.
- **Pendências** (coluna): o que falta para o projeto andar, com quem está e até
  quando. Veja abaixo.
- **Reprogramações**: enquanto o quadro tem essa coluna, cada mudança da previsão
  de uma OS aberta fica registrada com os dias de diferença. O motivo (cliente,
  mudança de escopo, projetista, verba, equipe interna ou outro) é informado na
  hora ou depois; até lá, aparece como pendente. Definir a primeira data não é
  reprogramação.
- **% real pelo cronograma**: na célula do avanço, **Trazer do cronograma de outro
  quadro** liga a OS a uma linha de outro quadro da equipe, e o percentual passa a
  acompanhar aquela linha. Um quadro que recebe avanço não pode fornecer.

Aplique `python manage.py migrate` (`0018` e `0019`).

#### Pendências

Cada pendência diz o tipo (falta de informação, resposta do cliente, material, outra
disciplina, acesso ou liberação, outro), o que falta, com quem está, o prazo e se
**trava o projeto**. Quem resolve pode ser alguém do quadro ou de fora (cliente,
fornecedor). Registra-se na coluna **Pendências** ou no menu da linha, no projeto ou em
uma etapa dele; as das etapas aparecem também no projeto.

- **Travado**: enquanto há uma pendência que trava, o projeto aparece assim na coluna,
  no farol, no Kanban, na Carteira (filtro **Travados**) e em Minhas atividades
  (**Bloqueadas**). O status Parado continua valendo como travado. A pendência de uma
  etapa já encerrada não trava o projeto.
- **Quem pode**: quem edita o quadro registra, resolve e reabre. Corrigir ou excluir é
  de quem registrou, do responsável por ela ou do planejamento. Quem só lê vê a lista.
- **Avisos** no sino: ao responsável, quando a pendência chega, perto do prazo e
  quando vence; aos responsáveis do projeto e ao planejamento, quando ela trava; a quem
  registrou, quando é resolvida. Seguem os avisos ligados na área.
- **Minhas atividades** lista em **Pendências com você** o que outros esperam de você.

As resolvidas ficam guardadas com a resposta. O Registro do quadro mostra cada mudança.

Aplique `python manage.py migrate` (`0037` e `0038`; a segunda acrescenta a coluna às
carteiras que já existem).

### Status

Além de Não iniciado, Em andamento, Parado e Feito, há **Em verificação**,
**Em aprovação**, **Em correção** e **Cancelado**. Os nomes podem ser
trocados por quadro em **Editar etiquetas**.

### Kanban

Use **Agrupar por** para escolher status, prioridade ou responsável. Se faltar
a coluna de prioridade, o menu permite adicioná-la ao quadro. Cada aba guarda
seu próprio agrupamento, os campos dos cartões, os filtros rápidos e a
ordenação. Essas escolhas são compartilhadas com quem acessa o quadro.

- Para reordenar na mesma coluna, arraste o cartão ou a alça ao lado dos
  três pontos. Com a alça em foco, use ↑, ↓, Home ou End. A ordem fica salva
  por aba e agrupamento e não altera a tabela. Com filtros, os cartões ocultos
  mantêm suas posições. Mover um cartão na coluna substitui a classificação
  automática. Use **Desfazer** para voltar à ordem anterior ou **Ordenar →
  Restaurar ordem da tabela neste agrupamento** para remover a ordem manual.
- Em **Personalizar cartões**, pesquise e marque os campos desejados. O nome
  da tarefa permanece visível. Também é possível ocultar colunas vazias.
- Use o **+** da coluna para criar uma tarefa com o valor correspondente.
  Arraste o cartão, use o botão de mover ou pressione Alt e uma seta lateral
  nesse botão. A lista de destinos inclui também as colunas vazias ocultas.
- Cada tarefa aparece uma vez, na coluna do responsável principal. Movê-la
  para outra pessoa troca o principal e mantém os demais responsáveis.
  Movê-la para **Sem responsável** remove todas as atribuições.

No menu **⋯** da coluna, escolha **Definir limite de cartões**. A ocupação
inclui subitens e cartões fora do filtro. O contador fica amarelo quando a
coluna está cheia e vermelho se o limite for reduzido abaixo do total atual.
Nesse caso, é possível editar e retirar cartões. Novas entradas ficam
bloqueadas até haver vaga. Os limites são salvos por aba e agrupamento.
Cada aba aplica os limites do seu agrupamento atual ao quadro inteiro.

No menu **⋯** do cartão, use **Mover para**, **Duplicar**, **Arquivar** ou
**Excluir**. Duplicar copia os subitens com novos identificadores e deixa o
histórico de conversas no original. Arquivar retira o cartão e seus subitens
das visões ativas. Em **Arquivados**, procure o nome e clique em **Restaurar**.
Excluir oferece **Desfazer** e não envia o cartão ao arquivo. As ações de
planejamento exigem o perfil correspondente na equipe.

As regras seguem categorias internas (`orbita/status.py`): aberto, ativo,
bloqueado e encerrado. Verificação, aprovação e correção contam como trabalho em
andamento e não mudam o avanço sozinhas. **Cancelado** sai do escopo: não conta
em avanço, previsto, horas planejadas, capacidade, atrasos, caminho crítico nem
nas datas do pacote, e aparece em **Mudança de escopo** quando estava na linha de
base. A linha de base salva e a curva S prevista não mudam. No quadro, cancelar
uma tarefa com subitens cancela também os subitens abertos, com desfazer.

### Marcos e datas do pacote

No menu da linha, o planejamento usa **Converter em marco**: a tarefa passa a ter
uma data só, sem dias úteis nem horas, e aparece como losango no quadro e no
Gantt. O marco acontece no fim do dia dele, então a sucessora TI começa no dia
útil seguinte. Ele só conta no avanço quando tem **Peso** e o peso é a base; no
previsto, passa de 0% a 100% na data. **Planejar etapas** não move marcos, só os
vínculos movem.

Uma tarefa com subitens vai do primeiro início ao último término deles, e a
célula de cronograma deixa de ser editável. Sem nenhum subitem com datas, valem
as datas da própria tarefa. O prazo continua manual, mas acompanha o término
quando os dois eram iguais. Quadros antigos são ajustados na próxima gravação;
linhas de base salvas não mudam.

### Opções do grupo

Nos três pontos junto ao nome do grupo, selecione as linhas principais
visíveis, expanda ou recolha os subitens delas e escolha se a contagem inclui
subitens. A preferência de contagem vale para a aba inteira. Nos grupos do
quadro também é possível criar um grupo abaixo, mudar cor e posição, duplicar
só a estrutura ou incluir as tarefas e os subitens. A cópia não leva conversas,
anexos locais, recorrências nem vínculos do cronograma.

**Arquivar grupo** guarda o grupo inteiro com suas tarefas, mesmo sob filtros.
Para recuperar, use **Grupos arquivados** no menu de outro grupo. Se o quadro
ficar sem grupos, aparece um novo grupo vazio. Para remover um grupo vazio,
use **Excluir grupo**. Os grupos temporários criados por **Agrupar por** têm
apenas os comandos de visualização e seleção.

### EAP em vários níveis

Use a seta ao lado do nome para abrir ou recolher os subitens. A seta no
cabeçalho da subtabela e **Esc** no campo de criação também recolhem. Uma
busca mostra os resultados dentro da hierarquia e respeita o recolhimento
manual até a próxima mudança de filtro.

Por padrão a subtabela mostra responsável, status e prazo, quando disponíveis.
Em **Subitem → ⋯** escolha quais colunas mostrar ou copie as colunas visíveis
do item principal. O **+** permite criar uma coluna ou exibir outra do quadro.
O menu de cada coluna permite movê-la ou ocultá-la apenas nos subitens.
A seleção e a ordem valem para todos os subitens daquela aba. Os valores são
próprios de cada linha.

Arraste os cabeçalhos para mudar a ordem. Arraste a borda direita para mudar a
largura ou dê dois cliques nela para ajustar ao conteúdo. A borda inferior do
nome ajusta a altura dos subitens. As medidas, filtros, agrupamento e ordenação
da subtabela ficam salvos por aba, separados da tabela principal. Mover um
subitem entre irmãos desativa a ordenação e o agrupamento da subtabela.
Renomear ou configurar um campo compartilhado vale
para o quadro inteiro.

Uma tarefa pode ter subitens dentro de subitens, até 6 níveis. No menu da linha
(alça à esquerda) o planejamento usa **Adicionar subitem**, **Colocar dentro
de…** (a tarefa logo acima) e **Subir um nível**; tudo o que está abaixo vai
junto e dá para desfazer. O servidor recusa ciclos, pais de outro grupo e níveis
demais. A coluna **Código EAP** numera as tarefas (1, 1.1, 1.1.1) pela ordem do
quadro: é só leitura, muda ao reordenar e nunca identifica a tarefa.

Uma tarefa com subitens é um pacote: avanço e horas são calculados pelas folhas
dela, na mesma base de peso do quadro, e os valores próprios deixam de contar.
Ela também não entra na carga da Capacidade, para não somar o trabalho duas
vezes.

### Feriados

No Gantt do quadro, o botão **Feriados** lista os feriados da equipe; o
planejamento adiciona e remove ali mesmo. São os mesmos registros de **toda a
equipe** da tela Capacidade (folgas de uma pessoa não entram). Um feriado não
conta como dia útil no caminho crítico, nos vínculos, na curva S, no previsto da
linha de base, nos moldes, em **Planejar etapas** e na carga da Capacidade.
Cadastrar um feriado recalcula os indicadores, inclusive o previsto de linhas de
base já salvas, mas não altera as datas das tarefas nem as medições gravadas:
vínculos que passaram a conflitar aparecem sinalizados para replanejar.

### Horas (HH) e apontamentos

Duas colunas do quadro (botão `+` da tabela):

- **Horas planejadas**: só o planejamento edita. Em tarefas com subitens, é a
  soma deles.
- **Horas apontadas**: clique para lançar data, horas e o que foi feito. Cada
  membro lança e remove as próprias horas; o planejamento também lança e remove
  as de outras pessoas. O total por pessoa e dia na equipe não passa de 24 h e
  não se apontam datas futuras. Para corrigir, remova e lance de novo; tudo fica
  no histórico de alterações.

A aba **Avanço e saúde** mostra horas planejadas, apontadas, **ganhas**
(planejadas × avanço físico) e o trabalho restante (planejadas − ganhas), além
do total por pessoa. Horas gastas nunca mudam o avanço. Com uma tarefa em
andamento sem %, as horas ganhas ficam N/D. As horas de tarefas excluídas
continuam no total e aparecem à parte.

As horas planejadas podem ser a base de peso do avanço, escolhida no chip
**Base de peso**; linhas de base salvas antes de informar as horas ficam sem
previsto nessa base. Na **Capacidade**, elas substituem a estimativa de 8 h por
dia e são divididas por igual entre os responsáveis; a página também mostra as
horas apontadas na semana. Não há aprovação de apontamentos nem divisão
desigual entre responsáveis. Aplique `python manage.py migrate`.

### Caminho crítico (CPM)

O cálculo (coluna **Caminho crítico** e Gantt do quadro) usa passagem direta e
reversa em dias úteis, com datas mais cedo e mais tarde, **folga total** e os
caminhos críticos (mais de um quando houver ramos independentes), respeitando
TI/II/TT/IT e defasagens. O início atual de cada tarefa vale como "não começar
antes de"; o prazo não é restrição, e tarefas concluídas não contam como
críticas. Só tarefas sem subitens e com cronograma entram na rede; o resto, e
os vínculos ignorados, aparecem em avisos na aba Avanço e saúde. Ciclos geram
erro, nunca são resolvidos em silêncio, e datas atuais que violam vínculos são
sinalizadas. Limites: semana de segunda a sexta, sem restrições de data fixa, sem calendário por tarefa e sem nivelamento de recursos.

### Projetos opcionais

Um **projeto** agrupa quadros da equipe com código opcional (único na equipe
quando informado), título, descrição, responsável, prioridade (baixa a crítica)
e estado (ativo, pausado, concluído, arquivado). Planejadores, administradores e
o dono criam e editam em **Carteira → Novo projeto**; qualquer membro consulta.
O projeto abre numa **janela** sobre a Carteira (clique no nome), onde se
edita, vincula e desvincula quadros sem sair da tela. Quadros continuam
funcionando sem projeto, e cada quadro pertence a no máximo um projeto (sempre
da mesma equipe). O painel mostra os indicadores consolidados, com a mesma regra de pesos
do quadro, sem misturar bases e sem média simples entre escopos diferentes. A
Carteira lista projetos e quadros, com filtro de prioridade e estado; arquivar
esconde o projeto e seus quadros da carteira sem apagar nada, e excluir um
projeto (pelo admin) deixa os quadros sem projeto. Criação, edição e vínculos
entram no histórico de alterações. Aplique `python manage.py migrate`.

Limites: não há carteiras personalizadas (um projeto em várias carteiras), nem
calendário, baseline ou EAP no nível do projeto (continuam por quadro), nem filtro
por área ou empresa.

### Meu To Do e o aviso diário

**Meu To Do** (menu lateral) é a lista pessoal de cada um. Ela reúne, em grupos por
dia (atrasadas, hoje, amanhã, esta semana, próxima semana, mais tarde, sem data):

- **Itens seus:** tarefas, reuniões, projetos e outros, com prioridade, status, dia,
  horário e notas. Só você vê: eles não entram no histórico, na busca, no assistente
  nem nas telas da equipe. Ficam no banco do servidor, como os demais dados.
- **Tarefas dos quadros** que estão com você e projetos sob sua responsabilidade. O
  status e a prioridade mudam ali mesmo e são gravados no quadro; a data muda no
  quadro. **Acompanhar quadros** traz também as tarefas das outras pessoas.

Em **+ Adicionar**, escreva e tecle Enter. "Reunião de projeto 14h" já vira uma
reunião às 14:00. As células mudam com um clique, a linha pode ser arrastada para
outro dia e tudo tem **Desfazer**. A aba **Calendário** mostra o mesmo por mês ou
semana. Sem conexão, os itens pessoais ficam guardados na página aberta e são
gravados quando ela volta.

Ao abrir um item seu, o campo **Registro** mostra a data e a hora em que ele foi criado e
cada modificação: quando, o que mudou, o valor de antes e o de depois. Só você vê. As
modificações são registradas a partir da versão que trouxe o Registro; a criação aparece
também nos itens mais antigos. Um dia depois de excluir um item, o registro dele pode sair.

Na **primeira visita de cada dia**, em qualquer página, uma janela mostra o que há de
atrasado, para hoje, para amanhã e até domingo (de sexta em diante, também a próxima
semana), do mais ao menos prioritário. Em **Aviso diário**, dá para desligar a janela
e ligar a **notificação do navegador**, que leva o mesmo resumo. Ela depende da
permissão da pessoa e de HTTPS (ou `localhost`), e vale para cada navegador.

Limites: o aviso só sai com o Órbita aberto; não há lembrete minutos antes de uma
reunião. Um item que se repete cria o próximo quando é concluído.
Aplique `python manage.py migrate` (`0021_afazeres`, `0025_afazer_repete` e `0039_mudancaafazer`, que só acrescentam).

### Todos os projetos

Em **Visões da equipe**, o painel reúne os quadros selecionados e permite
filtrar por pessoa, disciplina e texto. Cada linha principal de OS conta
como projeto mesmo sem NTI. As demais linhas principais contam como tarefas.
Os totais incluem cancelados, que ficam fora da conclusão, do período e da
carga. A conclusão indica a fração de itens concluídos por quadro.

Cada item aberto conta uma vez para seu responsável principal em cada semana
do cronograma. Sem cronograma, vale a semana do prazo original. Os demais
aparecem em **Sem data**. O total aberto abrange todas as semanas e conta
cada item uma vez. Clique em uma célula ou indicador para conferir os itens.
**Exportar CSV** baixa a lista em exibição.

### Menu lateral

No computador, o botão **☰**, à esquerda do logotipo, recolhe o menu e deixa a página
com a largura toda. Ele fica como a pessoa deixou, em todas as páginas daquele
navegador. No celular, o mesmo botão abre o menu por cima da página.

### Carteira e Minhas atividades

**Minhas atividades** (menu lateral) reúne as tarefas abertas atribuídas a você
em todos os quadros e equipes, em grupos por prazo (atrasadas, hoje, esta
semana, próxima semana, mais tarde, sem data), no visual do quadro. Os chips
(abertas, esta semana, atrasadas, bloqueadas, próximas entregas) e a busca
filtram sem recarregar, as colunas ordenam ao clicar no título e o **status
muda na própria linha** (grava no quadro). Não há cadastro separado: é uma
projeção dos mesmos registros dos quadros. No celular, cada tarefa é um cartão.

A **Carteira** da equipe abre em **Por pessoa**. Cada linha principal de um
quadro de OS como *Carteira de OS* conta como um projeto, mesmo sem NTI.
Subtarefas ficam de fora. Quando há vários responsáveis, o projeto conta uma
vez, na carteira do primeiro. Projetos cadastrados em **Novo projeto** também
entram na contagem, exceto os arquivados. Use **Abertos** para ver apenas os
projetos que ainda precisam de acompanhamento.

**Por coordenador** mostra os mesmos projetos reunidos pela coluna **Coordenador** do quadro de OS (lista, texto ou
pessoa), com quantos estão abertos e atrasados. Os quadros novos de *Carteira de OS* já trazem a coluna; nos outros, crie
uma com esse nome. Sem valor, o projeto aparece em **Sem coordenador**, assim como os de **Novo projeto**.

O botão **Relatório** dessa aba reúne, por coordenador, as NTIs que precisam de atenção (atrasadas ou travadas, com o
motivo), as demais abertas e as concluídas no período escolhido (`orbita/relatorio_coordenador.py`). Atrasada é a NTI
aberta com a previsão vencida, a mesma conta da Carteira; canceladas não entram. **Imprimir ou salvar PDF** usa a janela
de impressão do navegador, com uma folha por coordenador, e **Baixar Excel** traz as abas Resumo, Abertas e Concluídas.

Abra uma pessoa para consultar seus projetos. Cada projeto tem uma
**disciplina predominante** independente da especialidade do responsável.
Quem planeja pode classificar uma OS na linha ou marcar várias da mesma
carteira e do mesmo quadro para classificá-las juntas. Na primeira alteração,
o sistema acrescenta a coluna ao quadro de OS se ela ainda não existir.
Projetos cadastrados têm o campo no formulário. Até a classificação, o
projeto aparece em **A definir**. Aplique `python manage.py migrate` para
instalar a migração `0022_disciplina_projeto`.

Em **Projetos e quadros**, consulte saúde, prioridade, estado, avanço real
e previsto, desvio, término, próxima entrega e impedimentos. Os indicadores
usam a linha de base mais recente de cada quadro. Não há média global entre
quadros, pois os escopos diferem.

Ainda **não implementados** da especificação: carteiras personalizadas, alguns
tipos de campo (moeda, percentual, período, múltipla seleção), restrições de data
fixa, calendários por tarefa, previsão do real futuro, aprovação de apontamentos e
integrações. A lista de documentos e revisões ficou fora do escopo. O
estado de cada requisito está em `docs/matriz-plano.md`.

### Auditoria e métricas

Na página da equipe, use **Histórico de alterações** e **Métricas da equipe**.
O dono pode dar ou retirar acesso a essas páginas em **Membros**. Cada
administrador vê apenas as equipes em que tem esse papel. Convites e gestão
de membros ficam com o dono.

Na aba **Gráficos**, use **Adicionar gráfico** para escolher a métrica e a
visualização. O menu de cada cartão muda o formato, a ordem ou remove o
gráfico do painel. O layout é salvo por conta e equipe. Os filtros de quadro
e período se aplicam aos gráficos da mesma forma que à visão geral.

O histórico registra as alterações confirmadas em quadros, grupos e tarefas,
além da criação de equipes, importações, convites e mudanças de membros e
papéis. Cada registro guarda o autor, o horário e os valores alterados.
Os filtros permitem consultar quadro, autor, tipo de registro, ação e datas.
Senhas e links de convite ficam fora dos registros.

O painel mostra entregas por semana, tarefas em andamento e atrasadas,
pontualidade e tempo de ciclo mediano. Filtre por quadro e período para
analisar as entregas e consulte a distribuição por responsável. A página
explica o cálculo de cada indicador.

Em uma instalação existente, rode as migrações antes de reiniciar o
aplicativo. O histórico começa a ser preenchido após a atualização. Os
quadros antigos aparecem nos indicadores de carga atual assim que o painel
fica disponível.

### Capacidade e notificações

Em **Capacidade**, planejadores e administradores consultam a carga por
pessoa e disciplina em dias ou semanas. Escolha **Tarefas** ou **Horas** e
abra uma bolha para ver e redistribuir o trabalho. Ajuste a disciplina e a
jornada de cada pessoa na tela da equipe. A jornada começa em 40 horas por
semana. Em **Feriados e folgas**, cadastre ausências individuais ou feriados
da equipe para reduzir a disponibilidade.
O painel usa as horas planejadas da tarefa ou, sem elas, 8 horas por dia
estimado, distribuídas pelos dias úteis do
cronograma e destaca sobrecarga, conflitos de disponibilidade e tarefas
sem cronograma.

O sino da barra do topo reúne os avisos individuais. Em **Automações**, o dono e
os administradores ativam ou desativam avisos de atribuição, tarefa parada
e prazo, além de configurar quantos dias antes do prazo notificar. Atribuições
e mudanças de status geram avisos na gravação. O serviço `avisos` do Compose
confere prazos a cada cinco minutos. Em desenvolvimento local, rode
`python manage.py notificar_prazos` para uma conferência ou
`python manage.py notificar_prazos --intervalo 300` para mantê-la ativa.
O serviço confirma a revisão de cada quadro antes de gravar os lembretes
em lotes. Avisos já entregues são identificados pela tarefa, pelo prazo e
pelo destinatário.

### A IA que faz pelo Órbita

A barra **Pergunte, crie, analise**, no canto de baixo de todas as páginas, abre uma conversa com a
IA. Escreva o que precisa, como "crie o projeto da passarela com memorial, 3D e desenhos" ou
"o que está atrasado aqui e com quem?". Dentro de uma tarefa, o botão ✦ abre a conversa já sobre ela.

| A IA faz | A IA não faz |
|---|---|
| Ler quadros, tarefas, prazos, automações e as suas atividades | Convidar ou remover pessoas e mudar acessos |
| Criar e mudar tarefas, subitens, etapas de um molde e atualizações | Mexer em senhas e contas |
| Criar quadros, grupos, colunas, visualizações e automações | Excluir áreas de trabalho |
| Mover, ligar, arquivar e excluir tarefas | |

- **Vale o acesso de quem pede.** Cada ação passa pelas mesmas regras das telas. Quem só pode ver um
  quadro não consegue mudá-lo pela IA.
- **O que é difícil de voltar atrás espera confirmação**, como excluir. O que ela já fez aparece na
  conversa com **Abrir** e, quando dá, **Desfazer**. No registro do quadro fica marcado **Pela IA**.
- **Parar** interrompe o pedido: o que já aparece na conversa foi feito, o resto não.
- **Limites:** 60 pedidos por hora e 600 passos por dia por pessoa. As conversas ficam guardadas por
  7 dias, só para quem as escreveu.

Ela usa a OpenAI, paga por uso. O que a IA lê para responder (nomes de tarefas, pessoas, prazos e
textos) é enviado para lá. No servidor, defina:

| Variável | Para que serve |
|---|---|
| `OPENAI_API_KEY` | A chave da conta na OpenAI. Sem ela, a barra abre e avisa que a IA não foi ligada |
| `ORB_OPENAI_MODEL` | O modelo. O padrão é `gpt-6.2-sol` |
| `ORB_OPENAI_ESFORCO` | Quanto ela pensa antes de agir. O padrão é `low`; deixe vazio se o modelo não aceitar |

O código está em [agente.py](orbita/agente.py) (a conversa) e [agente_acoes.py](orbita/agente_acoes.py)
(o que ela pode fazer).

### Janelas

Toda janela abre no meio da tela e fecha com **Esc** ou com **um clique fora dela**. Com um menu
aberto, o primeiro clique fecha só o menu. Se houver algo ainda não salvo (uma automação, um
formulário ou uma planilha para importar), o Órbita pergunta antes. O link de um convite, que só
aparece uma vez, fecha só pelo botão.

### Janela da tarefa

- **No meio ou ao lado:** o botão ao lado do **×** troca entre a janela no meio da tela e o painel à direita, com o
  quadro à vista. Cada pessoa fica com a última escolha. As setas **↑** e **↓** passam para a tarefa de cima ou de
  baixo, na ordem em que o quadro as mostra.
- **Visualizações:** o **+** depois das abas cria uma aba para todas as tarefas do quadro, a partir de um modelo:
  cartão, descrição, tabela, gráfico, Gantt, galeria de arquivos, painel ou e-mails e atividades. O **⋯** da aba fixa (é a
  que abre ao clicar no nome da tarefa), renomeia, duplica, copia o link e exclui. Mover e ocultar valem só para quem fez.
- **Adicionar ferramenta:** cada aba aceita até 20 cartões: informações, galeria, campo de texto, tarefas conectadas,
  subitens, tabela, gráfico, Gantt, e-mails e atividade. Dá para renomear, reordenar, usar meia largura e escolher as
  tarefas mostradas. As tarefas marcadas numa **Tabela** são próprias de cada tarefa.
- **Quem acompanha:** em **⋯ → Gerenciar inscritos**, ou no ícone de pessoa. Os inscritos recebem no sino cada
  atualização nova. Ser responsável não inscreve ninguém sozinho.
- **Quem pode:** criar abas e ferramentas segue a mesma regra das colunas, e quem só vê o quadro não altera nada.

O menu **⋯** da tarefa também copia o link, exporta as atualizações, move, repete, duplica, arquiva e exclui. O código
está em [visoes-item.js](site/js/visoes-item.js) e, no servidor, em [visoes_item.py](orbita/visoes_item.py).

### Assistente local e online

Abra **Assistente** para tirar dúvidas sobre o Órbita ou consultar um quadro.
Em **Orientações da equipe**, o dono e os administradores podem cadastrar
procedimentos e termos para o assistente consultar. O contexto do quadro
inclui contagens por status e até 30 tarefas. As orientações ficam no
Órbita e são consultadas a cada pergunta.

- **Local (Ollama)**. Inicie o Ollama com `OLLAMA_NO_CLOUD=1` no servidor e
  baixe o modelo com `ollama pull qwen2.5:1.5b`. O Compose já desativa as
  funções de nuvem do Ollama. Em desenvolvimento, o endereço padrão é
  `http://127.0.0.1:11434`. No Compose, use
  `docker compose --profile ia-local up -d` e
  `docker compose exec ollama ollama pull qwen2.5:1.5b`. Um serviço Ollama
  já existente pode ser selecionado por `ORB_OLLAMA_URL`. Use
  `ORB_OLLAMA_MODEL` para configurar outro modelo disponível nesse servidor.
- **Online (OpenAI)**. Defina `OPENAI_API_KEY` no ambiente do servidor ou
  no `.env` do Compose. O modelo é selecionado por `ORB_OPENAI_MODEL`.
  Cada consulta online envia a pergunta à OpenAI. A opção **Permitir o envio**
  inclui as orientações e os dados do quadro selecionado.

### Desenvolvimento local

Use Python 3.14. O exemplo abaixo usa PowerShell e SQLite.

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe scripts\montar.py
.venv\Scripts\python.exe manage.py migrate
.venv\Scripts\python.exe manage.py criar_primeira_conta
.venv\Scripts\python.exe -m uvicorn orbita.asgi:application --host 127.0.0.1 --port 8000 --reload
```

Abra `http://127.0.0.1:8000`. No Linux, use `.venv/bin/python` no lugar do
executável do Windows. Rode `manage.py test` para testar os fluxos do
aplicativo. Para incluir o teste de gravações simultâneas, execute os testes
com PostgreSQL e as variáveis `POSTGRES_HOST`, `POSTGRES_PORT`,
`POSTGRES_DB`, `POSTGRES_USER` e `POSTGRES_PASSWORD`. O usuário de teste
precisa poder criar o banco de testes. As fórmulas e as colunas têm testes próprios, que pedem o
Node 22: `node --test testes_js/*.test.js`.

### Produção em Linux

Instale Docker com o plugin Compose. Aponte o DNS do domínio para o servidor e
libere as portas TCP 80 e 443 para o Caddy emitir e renovar o certificado.
Copie `.env.example` para `.env` e preencha `ORB_DOMAIN` com o nome do
domínio, `POSTGRES_PASSWORD` com uma senha forte e `DJANGO_SECRET_KEY` com
um valor aleatório. Gere a chave com
`python3 -c 'import secrets; print(secrets.token_urlsafe(64))'`.

```bash
docker compose build
docker compose run --rm web python manage.py migrate
docker compose run --rm web python manage.py criar_primeira_conta
docker compose up -d
```

Entre pelo domínio configurado e crie a primeira equipe. O dono compartilha o
link de convite pelo canal que preferir. Se alguém perder a senha e o e-mail de saída
estiver configurado (veja abaixo), a pessoa usa "Esqueci minha senha"; senão, o operador
executa `docker compose exec web python manage.py changepassword EMAIL`.
Use `docker compose ps` e `docker compose logs web proxy` para acompanhar a
inicialização.

Para atualizar o servidor, rode na pasta do Órbita:

```bash
bash scripts/atualizar.sh
```

De outra pasta também funciona: o script acha a do Órbita pelos contêineres do Docker. Se houver mais de uma
instalação, ele lista as pastas e para; escolha com `ORB_PASTA=/caminho` na frente do comando.

O script copia o banco, os arquivos e o `.env` para `../orbita-copias`, baixa a `main`, constrói,
migra, sobe e confere se a página responde. Se algo falhar, volta à versão anterior. Ele para antes de
mexer em qualquer coisa quando o servidor tem código que não está no GitHub. `--conferir` só mostra
o que mudaria. `--agendar` passa a buscar a `main` a cada cinco minutos, e `--desagendar` desliga: com ele
ligado, tudo o que entra na `main` vai para produção.

Para fazer à mão, copie o banco e depois repita o build, a migração e a inicialização. Os volumes do
PostgreSQL e do Caddy são persistentes.

```bash
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > orbita.dump
```

Guarde a cópia em local protegido. Para validar ou recuperar um backup, crie
uma instalação separada com um banco vazio, suba apenas o serviço `db` e execute
a restauração antes das migrações e da inicialização do aplicativo.

```bash
docker compose up -d db --wait
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --single-transaction --exit-on-error' < orbita.dump
docker compose run --rm web python manage.py migrate
docker compose up -d
```


### Sincronização dos quadros

O servidor ASGI envia avisos quando uma edição ou um anexo é confirmado.
O navegador carrega a nova revisão sem recarregar a página. Em produção,
o PostgreSQL distribui os avisos aos processos web, inclusive quando a
publicação vem do serviço de e-mail. O ambiente SQLite local usa um processo
web. A configuração WSGI continua disponível com consultas periódicas.

O quadro informa quando a gravação está pendente. A sessão do navegador
guarda alterações ainda sem confirmação para reenviá-las depois de uma
queda de conexão ou recarga da aba. Edições independentes são conciliadas.
Quando duas pessoas mudam o mesmo dado para valores diferentes, a interface
oferece baixar o rascunho antes de carregar a revisão compartilhada.

### E-mail de saída

Com um servidor SMTP, o Órbita envia os convites, o link de "Esqueci minha senha" e os avisos do sino que
ninguém leu. Preencha no `.env` os dados fornecidos pelo provedor de e-mail:

| Variável | Conteúdo |
|---|---|
| `ORB_SMTP_HOST` | Servidor de envio |
| `ORB_SMTP_SEGURANCA` | `starttls` (padrão, porta 587) ou `ssl` (porta 465) |
| `ORB_SMTP_PORTA` | Só se for diferente da porta padrão |
| `ORB_SMTP_USUARIO`, `ORB_SMTP_SENHA` | Conta que envia. Muitos provedores pedem uma senha de aplicativo |
| `ORB_SMTP_REMETENTE` | Endereço que aparece no "De". Vazio usa o usuário |

Recrie os serviços com `docker compose up -d` e confira com um teste, que mostra o erro do servidor se houver:

```bash
docker compose run --rm web python manage.py testar_email voce@empresa.com
```

Sem `ORB_SMTP_HOST`, nada disso aparece nas telas e o convite continua sendo um link para copiar. O link de nova senha
vale por uma hora e uma vez. Os avisos saem juntos, num e-mail por pessoa, dois minutos depois do último; cada um
escolhe em **Avisos por e-mail**, no menu da conta, entre nenhum, os importantes (padrão: menções, tarefas
recebidas, automações e respostas de formulário) ou todos.
O código está em `orbita/correio.py`, `senhas.py` e `limites.py`.

### Quem vê cada quadro

Além de dono, administrador, planejador e membro, há dois papéis: o **leitor** vê tudo o que a equipe vê e não muda nada,
e o **convidado** vê só os quadros compartilhados com ele, sem as páginas da equipe. Em **Compartilhar**, no topo do quadro,
quem planeja pode torná-lo privado e dizer quem vê e quem edita. O dono da área sempre vê todos os quadros; os
administradores, só os privados em que estão na lista. As regras ficam em `orbita/acesso.py`: `filtro` diz quais quadros
uma pessoa vê, e o middleware `Porteiro` confere cada rota. Rota nova com `quadro_id` já nasce protegida.

### Publicar atualizações por e-mail

Use uma caixa dedicada com IMAP sobre TLS e autenticação habilitada pelo
provedor. Em `.env`, preencha `ORB_EMAIL_ATUALIZACOES` com o endereço que a
equipe usará para enviar atualizações, `ORB_EMAIL_IMAP_HOST` com o servidor e
`ORB_EMAIL_IMAP_SENHA` com a credencial de IMAP fornecida pelo provedor.
`ORB_EMAIL_IMAP_USUARIO` usa o endereço da caixa por padrão. A porta padrão é
`993` e a pasta padrão é `INBOX`. Preserve a autenticação de remetentes
aplicada pelo provedor à caixa.

```bash
docker compose build web email
docker compose run --rm web python manage.py migrate
docker compose run --rm email python manage.py receber_email_tarefa --verificar
docker compose --profile email up -d
docker compose logs -f email
```

No ambiente local, defina as mesmas variáveis no processo e use
`python manage.py receber_email_tarefa --verificar` para conferir o acesso.
Execute `python manage.py receber_email_tarefa --intervalo 60` para acompanhar
a caixa. Defina `ORB_EMAIL_ATUALIZACOES` também no processo web.

Em uma tarefa, clique em **Publicar por e-mail** para abrir o rascunho. Envie
da conta cadastrada no Órbita e mantenha o código no assunto. O código vale
por 24 horas e permite uma publicação. Envie o corpo em texto simples.
A consulta preserva as mensagens e seus estados na caixa. O trabalhador
registra seu progresso no banco e confirma a gravação antes de avançar.

Para um transporte que entrega mensagens RFC 822 diretamente, encaminhe cada
mensagem autenticada à entrada padrão de
`python manage.py publicar_email_tarefa`. Com a caixa desativada, o painel
abre um rascunho para compartilhar o link da tarefa.
