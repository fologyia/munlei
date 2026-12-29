# Plano do Órbita: requisito × estado atual × o que falta

Referência: `Orbita_Especificacao_Produto_e_Implementacao.pdf`, rev. 01.
Atualizado em 28/12/2026. "Feito" quer dizer utilizável na tela, gravado, validado
no servidor, com permissão e coberto por teste.

## Roteiro (seção 14 do plano)

| Etapa | Requisito | Estado | O que falta |
|---|---|---|---|
| 0 Diagnóstico | Matriz de requisitos e riscos | Feito | Este documento |
| 1 Núcleo | Projetos opcionais | Feito | |
| 1 | Carteira e Minhas atividades | Parcial | Carteiras com nome próprio (um projeto em várias), filtro por área e empresa |
| 1 | Hierarquia (EAP) em vários níveis | Feito | |
| 1 | Campos configuráveis | Parcial | Campo obrigatório e intervalo de valores aceitos |
| 1 | Status configurável com categorias internas | Parcial | Nomes, cores e etiquetas são editáveis; faltam transições configuráveis |
| 1 | Modelos | Feito | Salvar um quadro como modelo já existe no menu do quadro |
| 2 Planejamento | Dias úteis e feriados | Feito | Jornada em horas e calendário por projeto ou tarefa |
| 2 | Linha de base versionada | Feito | |
| 2 | Avanço ponderado e data de status | Feito | |
| 2 | Importação CSV/XLSX e exportação para Excel | Feito | `.xls` antigo não é lido |
| 2 | Marcos (duração zero) | Feito | |
| 2 | Medição por critérios configuráveis | Parcial | Os marcos de 0 a 100% são fixos; faltam checklist, quantidade e motivo no retrocesso |
| 3 Avançado | II, TT, IT, defasagens, CPM, curva S | Feito | Os vínculos são editados no quadro (coluna Depende de e Gantt) |
| 3 | Restrições de data e projeção do realizado | Falta | Datas reais, duração restante e "não antes de" explícito |
| 4 Recursos | HH, apontamentos e capacidade | Parcial | Aprovação do apontamento, divisão desigual entre responsáveis, capacidade de contratada |
| 4 | Lista de documentos, revisões e aprovações | Fora do escopo | A empresa já usa um programa interno para isso (decisão de 22/12/2026) |
| 4 | Pendências, interfaces e engenharia externa | Parcial | Pendências por projeto e etapa, com responsável da equipe ou de fora, prazo, aviso e projeto travado (29/12/2026). Faltam as interfaces entre disciplinas como registro próprio |
| 4 | Permissões específicas | Feito | Dono, administrador, planejador, membro, leitor e convidado; quadro privado com lista de acesso |
| 5 Gestão | Painéis, avisos e automações | Parcial | Relatório exportável com data de referência; pesos de carteira |
| 5 | Desempenho | Parcial | Só as linhas e os cartões à vista são montados por inteiro. Quadro com 1.000 tarefas: 0,4 s para abrir e 0,15 s para redesenhar, contra 4,1 s e 1,1 s antes (medido em 28/12/2026, sem produção); faltam 100 projetos e o Gantt com 1.000 tarefas (0,55 s) |

## Além do plano: a gestão que era feita em planilha

| Requisito | Estado | O que falta |
|---|---|---|
| Carteira de OS, da demanda (NTI) à ordem de serviço | Feito | Conferir com a planilha real da equipe |
| Farol de prazo e pontualidade por projetista | Feito | |
| Reprogramações com motivo | Feito | |
| % da OS vindo do cronograma de outro quadro | Feito | Um quadro que recebe não fornece: não há cadeia |
| Importar a planilha de OS sem duplicar | Feito | |
| Medição e contratos | Falta | Definir se os valores podem ficar no Órbita |

## Facilidade de uso

| Requisito | Estado | O que falta |
|---|---|---|
| Preencher pelo teclado, colar da planilha e editar várias tarefas | Feito | |
| Desfazer edições, exclusões e vínculos | Feito | A pilha vale enquanto a página está aberta |
| Filtros com contagem, ordem, ocultar e agrupar sem recarregar | Feito | |
| Mudar datas arrastando no Calendário e no Gantt, e vincular puxando a barra | Feito | Vale no quadro e no Calendário da equipe |
| Uso no celular | Feito | Arrastar com o dedo só foi simulado, não testado num aparelho |
| Busca em todos os quadros da pessoa, pelo nome e pelas colunas | Feito | Não procura em atualizações nem em arquivos |
| Sino de avisos em todas as páginas, que abre a tarefa | Feito | |
| Meu To Do: lista pessoal por dia, com prioridades e repetição, e resumo na primeira visita do dia | Feito | Lembrete minutos antes; a notificação real do sistema ainda não foi vista num aparelho |

## Comparação com o monday (28/12/2026)

| Requisito | Estado | O que falta |
|---|---|---|
| Painel com vários quadros | Feito | No Gantt, as tarefas dos outros quadros são só para leitura; vínculos, linha de base e caminho crítico valem para o quadro aberto |
| Conectar tarefas e espelhar colunas | Feito | O espelho é só para leitura |
| Descrição, largura automática e menu das colunas | Feito | Desfazer não volta a largura; não há **Recolher** coluna |
| Movimento ao arrastar tarefas, cartões e colunas | Feito | |
| Fórmulas com condições, datas e textos, com pesquisa e IA | Feito | Sem `NOW` e `SECOND`. A IA só foi testada com respostas simuladas. O resultado entra na busca do quadro e nos painéis; a busca do topo não o enxerga |
| Conversas: responder, editar, reagir e fixar | Feito | Formatação por marcas, sem tabelas nem imagens no texto |
| Colunas de contato, valor, tempo, votação e botão | Feito | |
| Tarefas atribuídas a mim | Feito | Visualização com a regra “Eu”; cada pessoa vê as próprias tarefas |
| Avanço por etapas (marcos) do projeto | Feito | Molde aplicado à linha da carteira; peso ou duração de cada etapa |
| Previsto, real e desvio por linha | Feito | Previsto linear em dias úteis até o prazo original ou a linha de base; os marcos de 0 a 100% são fixos |
| Tarefas que se repetem | Feito | Ao concluir ou no dia do prazo; o segundo modo depende do serviço `avisos` |
| Mover ou copiar para outro quadro | Feito | Desfazer é recusado se as tarefas mudaram no destino |
| Cores por condição e filtro avançado salvo | Feito | |
| Automações criadas pela pessoa | Feito | Agem no quadro e em outros da mesma área; as de data e horário dependem do serviço `avisos` |
| Datas que andam com a predecessora (flexível ou restrito) | Feito | Desligado por padrão, escolhido por quadro; Desfazer no flexível não traz de volta as que andaram |
| Convidado, leitor e quadro privado | Feito | Por coluna, só a edição é restrita; sem acesso por tarefa |
| E-mail de saída e recuperação de senha | Feito | Depende de um servidor SMTP no `.env` |
| Formulário com campos, link público e anexos | Feito | Com perguntas condicionais e código para incorporar em outro site; sem páginas nem cores próprias |
| IA que executa pedidos no quadro | Feito | Barra no rodapé, `agente.py`; usa a OpenAI e precisa da chave no servidor. Testada com respostas simuladas |
| Janela da tarefa no meio da tela, fechando com um clique fora | Feito | `janelas.js` e `janelas.css`, em todas as janelas |
| Janela da tarefa ao lado do quadro e setas para a próxima | Feito | Preferência de cada pessoa, guardada no navegador; no celular a janela ocupa a tela |
| Visualizações e ferramentas dentro da tarefa | Feito | `visoes-item.js`; as abas valem para o quadro, a ordem e as ocultas são de cada pessoa. Sem aplicativos de terceiros (App Vibe) |
| Inscritos na tarefa | Feito | Aviso no sino a cada atualização nova; o responsável não é inscrito sozinho |
| Integrações, API pública e webhooks | Falta | |

## Testes de aceite (seção 15)

| ID | Estado | Observação |
|---|---|---|
| T01 Quadro genérico simples | Atende | Nada de engenharia é obrigatório |
| T02 Mesmo item em todas as visões | Atende | Escolher etapas do modelo antes de criar: conferir na próxima revisão de modelos |
| T03 EAP e rollup de 47,0% | Atende | `test_eap.py` usa o exemplo do plano em três níveis |
| T04 Desvio de +12 dias | Atende | `test_importacao.py` usa as datas do caso B |
| T05 Calendário | Atende | `test_marcos.py` cobre o marco entre duas tarefas |
| T06 Dependências | Atende | `test_vinculos_quadro.py`: tipos, defasagem, ciclos pelos níveis, ajuste das datas e modos flexível e restrito |
| T07 N/D sem base ou HH | Atende | |
| T08 48 HH em 40 HH | Atende | `test_horas.py` |
| T09 Documento reprovado | Fora do escopo | Tratado no programa interno da empresa |
| T10 Importação com erros e repetição | Atende | `test_importacao.py` |
| T11 Acesso e edição obsoleta | Atende | `test_acesso.py` percorre todas as rotas |
| T12 Curva S histórica | Atende | |

## Ordem proposta

1. ~~Marcos de duração zero e datas do pacote~~ (feito em 22/12/2026).
2. ~~Status por categoria (verificação, aprovação, correção, cancelado)~~ (feito em 22/12/2026).
3. ~~Lista de documentos, revisões e aprovações (T09)~~ (fora do escopo: já existe programa interno).
4. ~~Carteira de OS com farol, reprogramações e importação~~ (feito em 22/12/2026).
5. ~~Preenchimento rápido e vínculos dentro do quadro~~ (feito em 22/12/2026).
6. ~~Pendências~~ e ~~projeto novo com moldes, já na carteira~~ (feito em 29/12/2026). Falta o registro de interfaces.
7. Tipos de campo que faltam, modelos a partir de um quadro e carteiras com nome.
8. Exportação de indicadores e medição de desempenho (inclui a busca do topo).

## Riscos

- **Quadro em um único documento JSON, com limite de 2 MB.** Serve para o uso atual;
  1.000 tarefas com muito histórico podem chegar ao limite. Medido em 28/12/2026: uma
  carteira com 1.000 tarefas, sem conversas, ocupa cerca de 242 KB.
- **Novos valores de status** atingem métricas, avisos, Kanban e importação. As regras
  usam as categorias de `orbita/status.py`. Voltar a uma versão anterior a elas exige
  antes trocar os status novos, que ela não reconhece.
- **Migrações:** a versão atual exige a `0018_reprogramacoes_e_vinculos`, a
  `0019_quadro_excluidas`, a `0020_aviso_da_tarefa` e a `0021_afazeres`. As quatro só
  acrescentam; os quadros existentes continuam válidos sem conversão.
- **Tarefas excluídas** ficam um dia no banco para o Desfazer, até mil por quadro. Quem
  precisa apagar um dado de imediato deve considerar esse prazo.
