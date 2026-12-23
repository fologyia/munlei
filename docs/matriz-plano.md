# Plano do Órbita: requisito × estado atual × o que falta

Referência: `Orbita_Especificacao_Produto_e_Implementacao.pdf`, rev. 01.
Atualizado em 23/12/2026. "Feito" quer dizer utilizável na tela, gravado, validado
no servidor, com permissão e coberto por teste.

## Roteiro (seção 14 do plano)

| Etapa | Requisito | Estado | O que falta |
|---|---|---|---|
| 0 Diagnóstico | Matriz de requisitos e riscos | Feito | Este documento |
| 1 Núcleo | Projetos opcionais | Feito | |
| 1 | Carteira e Minhas atividades | Parcial | Carteiras com nome próprio (um projeto em várias), filtro por área e empresa |
| 1 | Hierarquia (EAP) em vários níveis | Feito | |
| 1 | Campos configuráveis | Parcial | Moeda, percentual, período, múltipla seleção, campo obrigatório, intervalo |
| 1 | Status configurável com categorias internas | Parcial | Há oito status com nome editável por quadro; faltam cores e transições configuráveis |
| 1 | Modelos | Parcial | Salvar um quadro como modelo; hoje há o molde (etapa, cargo e duração) e o tipo Carteira de OS |
| 2 Planejamento | Dias úteis e feriados | Feito | Jornada em horas e calendário por projeto ou tarefa |
| 2 | Linha de base versionada | Feito | |
| 2 | Avanço ponderado e data de status | Feito | |
| 2 | Importação CSV/XLSX | Feito | |
| 2 | Marcos (duração zero) | Feito | |
| 2 | Medição por critérios configuráveis | Parcial | Os marcos de 0 a 100% são fixos; faltam checklist, quantidade e motivo no retrocesso |
| 3 Avançado | II, TT, IT, defasagens, CPM, curva S | Feito | Os vínculos são editados no quadro (coluna Depende de e Gantt) |
| 3 | Restrições de data e projeção do realizado | Falta | Datas reais, duração restante e "não antes de" explícito |
| 4 Recursos | HH, apontamentos e capacidade | Parcial | Aprovação do apontamento, divisão desigual entre responsáveis, capacidade de contratada |
| 4 | Lista de documentos, revisões e aprovações | Fora do escopo | A empresa já usa um programa interno para isso (decisão de 22/12/2026) |
| 4 | Pendências, interfaces e engenharia externa | Falta | Módulo novo, vinculado a tarefas |
| 4 | Permissões específicas | Parcial | Há dono, administrador, planejador e membro; faltam leitor e convidado externo |
| 5 Gestão | Painéis, avisos e automações | Parcial | Relatório exportável com data de referência; pesos de carteira |
| 5 | Desempenho | Falta | Medir com 1.000 tarefas e 100 projetos |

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
| Meu To Do: lista pessoal por dia, com prioridades, e resumo na primeira visita do dia | Feito | Reunião que se repete e lembrete minutos antes; a notificação real do sistema ainda não foi vista num aparelho |

## Testes de aceite (seção 15)

| ID | Estado | Observação |
|---|---|---|
| T01 Quadro genérico simples | Atende | Nada de engenharia é obrigatório |
| T02 Mesmo item em todas as visões | Atende | Escolher etapas do modelo antes de criar: conferir na próxima revisão de modelos |
| T03 EAP e rollup de 47,0% | Atende | `test_eap.py` usa o exemplo do plano em três níveis |
| T04 Desvio de +12 dias | Atende | `test_importacao.py` usa as datas do caso B |
| T05 Calendário | Atende | `test_marcos.py` cobre o marco entre duas tarefas |
| T06 Dependências | Atende | `test_vinculos_quadro.py`: tipos, defasagem, ciclos pelos níveis e ajuste das datas |
| T07 N/D sem base ou HH | Atende | |
| T08 48 HH em 40 HH | Atende | `test_horas.py` |
| T09 Documento reprovado | Fora do escopo | Tratado no programa interno da empresa |
| T10 Importação com erros e repetição | Atende | `test_importacao.py` |
| T11 Acesso e edição obsoleta | Parcial | Isolamento e conflito atendem; falta o perfil leitor/convidado |
| T12 Curva S histórica | Atende | |

## Ordem proposta

1. ~~Marcos de duração zero e datas do pacote~~ (feito em 22/12/2026).
2. ~~Status por categoria (verificação, aprovação, correção, cancelado)~~ (feito em 22/12/2026).
3. ~~Lista de documentos, revisões e aprovações (T09)~~ (fora do escopo: já existe programa interno).
4. ~~Carteira de OS com farol, reprogramações e importação~~ (feito em 22/12/2026).
5. ~~Preenchimento rápido e vínculos dentro do quadro~~ (feito em 22/12/2026).
6. Pendências, interfaces e perfil de convidado externo (T11).
7. Tipos de campo que faltam, modelos a partir de um quadro e carteiras com nome.
8. Exportação de indicadores e medição de desempenho (inclui a busca do topo).

## Riscos

- **Quadro em um único documento JSON, com limite de 2 MB.** Serve para o uso atual;
  1.000 tarefas com muito histórico podem chegar ao limite. Medir antes de mudar.
- **Novos valores de status** atingem métricas, avisos, Kanban e importação. As regras
  usam as categorias de `orbita/status.py`. Voltar a uma versão anterior a elas exige
  antes trocar os status novos, que ela não reconhece.
- **Migrações:** a versão atual exige a `0018_reprogramacoes_e_vinculos`, a
  `0019_quadro_excluidas`, a `0020_aviso_da_tarefa` e a `0021_afazeres`. As quatro só
  acrescentam; os quadros existentes continuam válidos sem conversão.
- **Tarefas excluídas** ficam um dia no banco para o Desfazer, até mil por quadro. Quem
  precisa apagar um dado de imediato deve considerar esse prazo.
