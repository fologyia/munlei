# Plano do Órbita: requisito × estado atual × o que falta

Referência: `Orbita_Especificacao_Produto_e_Implementacao.pdf`, rev. 01.
Atualizado em 22/12/2026. "Feito" quer dizer utilizável na tela, gravado, validado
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
| 1 | Modelos | Parcial | Salvar um quadro como modelo; hoje o molde guarda etapa, cargo e duração |
| 2 Planejamento | Dias úteis e feriados | Feito | Jornada em horas e calendário por projeto ou tarefa |
| 2 | Linha de base versionada | Feito | |
| 2 | Avanço ponderado e data de status | Feito | |
| 2 | Importação CSV/XLSX | Feito | |
| 2 | Marcos (duração zero) | Feito | |
| 2 | Medição por critérios configuráveis | Parcial | Os marcos de 0 a 100% são fixos; faltam checklist, quantidade e motivo no retrocesso |
| 3 Avançado | II, TT, IT, defasagens, CPM, curva S | Feito | |
| 3 | Restrições de data e projeção do realizado | Falta | Datas reais, duração restante e "não antes de" explícito |
| 4 Recursos | HH, apontamentos e capacidade | Parcial | Aprovação do apontamento, divisão desigual entre responsáveis, capacidade de contratada |
| 4 | Lista de documentos, revisões e aprovações | Fora do escopo | A empresa já usa um programa interno para isso (decisão de 22/12/2026) |
| 4 | Pendências, interfaces e engenharia externa | Falta | Módulo novo, vinculado a tarefas |
| 4 | Permissões específicas | Parcial | Há dono, administrador, planejador e membro; faltam leitor e convidado externo |
| 5 Gestão | Painéis, avisos e automações | Parcial | Relatório exportável com data de referência; pesos de carteira |
| 5 | Desempenho | Falta | Medir com 1.000 tarefas e 100 projetos |

## Testes de aceite (seção 15)

| ID | Estado | Observação |
|---|---|---|
| T01 Quadro genérico simples | Atende | Nada de engenharia é obrigatório |
| T02 Mesmo item em todas as visões | Atende | Escolher etapas do modelo antes de criar: conferir na próxima revisão de modelos |
| T03 EAP e rollup de 47,0% | Atende | `test_eap.py` usa o exemplo do plano em três níveis |
| T04 Desvio de +12 dias | Atende | `test_importacao.py` usa as datas do caso B |
| T05 Calendário | Atende | `test_marcos.py` cobre o marco entre duas tarefas |
| T06 Dependências | Atende | |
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
4. Pendências, interfaces e perfil de convidado externo (T11).
5. Tipos de campo que faltam, modelos a partir de um quadro e carteiras com nome.
6. Exportação de indicadores e medição de desempenho.

## Riscos

- **Quadro em um único documento JSON, com limite de 2 MB.** Serve para o uso atual;
  1.000 tarefas com muito histórico podem chegar ao limite. Medir antes de mudar.
- **Novos valores de status** atingem métricas, avisos, Kanban e importação. As regras
  usam as categorias de `orbita/status.py`. Voltar a uma versão anterior a elas exige
  antes trocar os status novos, que ela não reconhece.
- **Migrações:** a versão atual exige a `0017_apontamentos`. Ela só acrescenta; os
  quadros existentes continuam válidos sem conversão.
