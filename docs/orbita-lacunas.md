# Órbita: matriz de lacunas (especificação Rev. 01 × este repositório)

Base: PDF "Órbita — Especificação de Produto e Implementação" (Rev. 01, dez/2026), seções 01 a 16.

> **Escopo desta matriz: somente o repositório `munlei`.** Ele é uma cópia de estudo de uma landing page,
> com um mini-quadro em JS puro e dados no `localStorage`. **Não é o Órbita real**, que roda numa VPS com
> backend e banco e não foi inspecionado. Para o app real, use `docs/auditoria-orbita-real.md`.

Legenda: **Feito** = funciona e persiste. **Parcial** = existe, mas incompleto frente ao PDF.
**Não existe** = nenhum código correspondente. Referências são `arquivo:linha`.

Arquivo principal: `site/js/sections/10-quadro.js` (abreviado `quadro.js`).

## Resumo

| Bloco | Situação |
|---|---|
| Quadro simples (grupos, itens, status, responsável, prazo, Kanban) | **Feito** |
| Núcleo genérico (workspace, equipes, subitens, campos, permissões) | **Quase todo ausente** |
| Planejamento (Gantt, dependências, baseline, avanço, curva S) | **Não existe** |
| Recursos e HH | **Não existe** |
| Pacote de engenharia (fases, LD, revisões, pendências) | **Não existe** |
| Camada de servidor (API, banco, auth, RBAC, auditoria) | **Não existe** |
| Testes, lint, migrações, feature flags | **Não existe** |

## Matriz por seção do PDF

### 01 Visão e princípios

| Requisito | Estado | Evidência / observação |
|---|---|---|
| Fonte única de verdade (uma tarefa, várias visões) | **Parcial** | Tabela e Kanban leem o mesmo array `dados.tarefas` (`quadro.js:168`). Só há 2 visões. |
| Complexidade progressiva | **Não existe** | Não há recurso avançado para ligar ou desligar. |
| Configuração em vez de hardcode | **Não existe** | Status e colunas são constantes: `STATUS` (`quadro.js:18`), `COLUNAS` (`quadro.js:262`). |
| Rastreabilidade (autor, horário, valor anterior/novo) | **Não existe** | Há só uma pilha de desfazer em memória (`quadro.js:538`), sem autor nem histórico. |
| Escalabilidade organizacional (equipes, convidados, carteiras) | **Não existe** | Uma equipe fixa de 5 pessoas (`exemplo()`, `quadro.js:93`). |

### 02 Organização e navegação

| Requisito | Estado | Evidência / observação |
|---|---|---|
| Workspace, Equipe, Carteira, Projeto | **Não existe** | |
| Quadro | **Parcial** | Existe um único quadro, com título editável (`quadro.js:1054`). |
| Grupo | **Feito** | Criar, renomear, recolher, excluir com destino das tarefas (`quadro.js:921`, `:1208`, `:1222`). |
| Item e subitem (relação pai-filho) | **Não existe** | Lista plana por grupo. Não há `parent_id`. |
| Visões: tabela, Kanban, Gantt, calendário, lista, carga, painéis | **Parcial** | Só tabela e Kanban (`quadro.js:446`). |
| Menu lateral sugerido | **Não existe** | A barra lateral é decorativa e fica `aria-hidden` (`partials/10-quadro.html:11`). |
| Cadastro: quadro genérico, projeto vazio, a partir de modelo | **Não existe** | |
| Mover entre grupos não altera pai nem status | **Feito por ausência** | Mover só troca o grupo (`quadro.js:1176`), pois não há pai. A regra precisa ser testada quando a hierarquia existir. |

### 03 Modelo de dados e contratos

| Requisito | Estado | Evidência / observação |
|---|---|---|
| Entidades Workspace/Team/Portfolio/Project/Board/View | **Não existe** | Estado único `{titulo, pessoas, grupos, tarefas}`. |
| Item com ID estável | **Feito** | `uid()` (`quadro.js:61`) e unicidade de ID em `sanear()` (`quadro.js:121`). |
| Item com `board_id`, `project_id`, `parent_id`, tipo, versão | **Não existe** | Campos atuais: `id, grupo, nome, pessoa, status, inicio, fim, prazo`. |
| Assignment, TimeEntry (HH) | **Não existe** | Só um responsável por tarefa. |
| CustomField / FieldValue | **Não existe** | |
| Dependency, Calendar | **Não existe** | |
| Baseline, ProgressEntry, AuditEvent | **Não existe** | |
| Document, Revision, Issue | **Não existe** | |
| Impedir ciclo de `parent_id` e de dependência | **Não existe** | Sem hierarquia nem dependência. |
| Migrações versionadas | **Não existe** | Chave `orbita-quadro-v1` sem campo de versão de esquema (`quadro.js:15`). |

### 04 Campos, estados e configuração

| Requisito | Estado | Evidência / observação |
|---|---|---|
| Campos básicos (título, status, responsável, prazo) | **Parcial** | Há título, status, 1 responsável, prazo. Faltam prioridade, descrição, anexos, tags e comentários. |
| Campos de planejamento (início/fim, duração útil, % avanço, marco) | **Parcial** | Só início e fim (`quadro.js:784`). |
| Campos de controle (baseline, desvio, HH, peso) | **Não existe** | |
| Campos customizáveis (12 tipos) | **Não existe** | A captura do PDF mostra Arquivos, Cargo e Duração, que o munlei não tem. |
| Campos de engenharia (NTI, OS, disciplina, revisão) | **Não existe** | |
| Campos calculados | **Não existe** | |
| Status configuráveis com categorias semânticas | **Não existe** | 4 status fixos, sem categoria. |
| Saúde do cronograma (no prazo, em risco, atrasado) | **Parcial** | Só marca "atrasado" por prazo vencido (`atrasada()`, `quadro.js:178`), sem motivo nem limiar. |
| Validação de intervalos e datas | **Parcial** | Datas validadas (`isoOk`, `quadro.js:68`; `problemaData`, `:762`). Sem % nem HH. |
| Fórmulas em linguagem restrita | **Não existe** | |

### 05 Planejamento e cronograma

| Requisito | Estado | Evidência / observação |
|---|---|---|
| Vínculos TI/II/TT/IT com defasagem | **Não existe** | |
| Calendário (jornada, dias úteis, feriados, fuso) | **Não existe** | A barra de cronograma usa dias corridos (`progresso()`, `quadro.js:193`). |
| Modo automático e manual de agendamento | **Não existe** | Datas sempre manuais. |
| Projeção com data de status | **Não existe** | |
| Impacto (recalcular sucessoras, prévia) | **Não existe** | |
| CPM e caminho crítico | **Não existe** | |
| Baseline imutável e versionada | **Não existe** | |

### 06 Avanço físico e indicadores

| Requisito | Estado | Evidência / observação |
|---|---|---|
| Avanço real ponderado sobre folhas | **Não existe** | A "barra" de progresso da tarefa é só o tempo decorrido entre início e fim (`quadro.js:193`), **não é avanço físico**. |
| Avanço previsto e curva S | **Não existe** | |
| Política de N/D (sem baseline ou peso) | **Não existe** | |
| Desvio físico e de prazo | **Não existe** | |
| Resumo do grupo | **Parcial** | Contagem por status e faixa de datas (`htmlResumo`, `quadro.js:281`). Sem percentual. |

### 07 Carteira e telas de operação

| Requisito | Estado | Evidência / observação |
|---|---|---|
| Carteira | **Não existe** | |
| Tabela principal (edição inline, grupos, busca, ordenação, seleção múltipla, colunas redimensionáveis, arrastar) | **Parcial** | Tem edição inline, grupos expansíveis, busca e arrastar (`quadro.js:980`, `:1478`). Faltam ordenação, seleção múltipla, redimensionar e ocultar colunas. |
| Kanban (mover cartão atualiza o campo) | **Parcial** | Agrupa só por status (`quadro.js:396`, `:1547`). Não escolhe outro campo. |
| Gantt | **Não existe** | |
| Minhas atividades | **Não existe** | Existe filtro por pessoa, mas não uma visão transversal. |
| Detalhe do item (comentários, documentos, histórico) | **Não existe** | |
| Calendário e painéis | **Não existe** | |
| Usabilidade: atalhos, teclado, estados vazios, confirmação, não depender só de cor | **Feito** (neste escopo) | Alt+setas, menus por teclado, estado vazio, desfazer e Ctrl+Z (`quadro.js:1350`, `:533`). |
| Preferências e visões persistidas | **Parcial** | Só a visão atual é salva (`salvar()`, `quadro.js:162`). Filtros não persistem. |
| Atualizações concorrentes sem perda silenciosa | **Não existe** | Só `localStorage`, sem servidor. |

### 08 Recursos, HH e produtividade

| Requisito | Estado |
|---|---|
| Capacidade, alocação, apontamento, carga de trabalho, indicadores, reprogramação | **Não existe** |
| Painéis gerenciais | **Não existe** |

### 09 Pacote de engenharia

| Requisito | Estado |
|---|---|
| Fases sugeridas (01 a 07) | **Não existe** |
| Lista de documentos e revisões | **Não existe** |
| Pendências, interfaces e engenharia externa | **Não existe** |
| Convidados externos com escopo restrito | **Não existe** |

### 10 Modelos e medição de entregáveis

| Requisito | Estado | Evidência / observação |
|---|---|---|
| Modelos (mecânico, por pacotes, genérico, demandas, administrativo) | **Não existe** | |
| Medição por critérios objetivos (0/10/30/60/80/90/95/100%) | **Não existe** | |
| Instanciar cópia versionada; salvar projeto como modelo | **Não existe** | |
| Exemplo de reposição | **Parcial** | "Restaurar exemplo" volta ao quadro de demonstração, com desfazer (`quadro.js:1271`). Não é um modelo configurável. |

### 11 e 12 Casos reais de validação

| Requisito | Estado |
|---|---|
| Caso A (escadas marinheiro) e Caso B (termoacústico): cadastro, importação, preservação de NTI e EAP | **Não existe**. Dependem de hierarquia, importação e dependências. |

### 13 Arquitetura, integração e segurança

| Componente | Estado | Evidência / observação |
|---|---|---|
| Frontend (reutilizar design, tabela virtualizada, cache) | **Parcial** | Design próprio em `site/css`. Sem virtualização: a tabela renderiza tudo com `innerHTML` (`quadro.js:456`). |
| API e domínio, validação server-side | **Não existe** | Nenhuma chamada `fetch` em `site/js`. |
| Persistência relacional | **Não existe** | |
| Motor de cálculo (calendário, agendamento, agregação) | **Não existe** | |
| Concorrência otimista (versão/ETag) | **Não existe** | |
| Permissões (RBAC por workspace, equipe, projeto, quadro) | **Não existe** | |
| Arquivos e auditoria | **Não existe** | |
| Importação/exportação CSV e XLSX | **Não existe** | |

### 14 Roteiro de implementação

| Etapa | Situação |
|---|---|
| 0 Diagnóstico | Este documento (munlei) e o prompt para o app real |
| 1 Núcleo e carteira | Não iniciada |
| 2 Planejamento | Não iniciada |
| 3 Planejamento avançado | Não iniciada |
| 4 Recursos e engenharia | Não iniciada |
| 5 Inteligência gerencial | Não iniciada |

### 15 Testes e critérios de aceite

| ID | Cenário | Estado no munlei |
|---|---|---|
| T01 | Quadro genérico sem projeto, HH ou NTI; criar, mover, concluir, filtrar, editar | **Cumpre** na prática, mas sem teste automatizado |
| T02 | Projeto por modelo; mesmo ID e valor em Kanban/Gantt/Minhas atividades | Não cumpre (sem modelo, Gantt nem Minhas atividades) |
| T03 | EAP com 2+ níveis; sem ciclo; rollup de 47,0% | Não cumpre |
| T04 a T07 | Baseline, calendário, dependências, N/D | Não cumprem |
| T08 | Sobrecarga de 8 HH | Não cumpre |
| T09 a T12 | Revisão A, importação inválida, usuário externo, curva S | Não cumprem |
| Metas | Quadro de 1.000 itens e carteira de 100 projetos | **Não medido**. Nenhum benchmark no repo. |

Não há suíte de testes, lint nem CI neste repositório.

### 16 Instrução final para a IA (questões técnicas)

Respondidas **para o munlei**; não valem para o app real.

1. *Projetos opcionais, hierarquia e referências estáveis entre quadros?* Não. Há um quadro, sem hierarquia.
2. *Campos tipados e personalizáveis, ciclos de fórmula?* Não. Colunas fixas; sem fórmulas.
3. *Calendário, duração, baseline e data de status?* Não. Datas ISO sem calendário útil.
4. *Autorização, auditoria, storage, concorrência, exportação?* Nada disso. Só `localStorage` do navegador.
5. *Compatibilidade, testes, fixtures, benchmarks e rollback?* Sem testes. A compatibilidade de dados é tratada
   por `sanear()` (`quadro.js:122`), que descarta o que não reconhece. Não há rollback.

## O que o munlei tem e o PDF não cobre

- Acessibilidade bem trabalhada: foco gerenciado, `aria-live`, armadilha de foco em diálogos, alternativas de
  teclado ao arrastar (`quadro.js:214`, `:675`, `:1350`).
- Desfazer com pilha e Ctrl+Z para exclusões e restauração (`quadro.js:533`).
- Saneamento defensivo do que vem do `localStorage` (`quadro.js:122`).

Esses padrões valem como referência de interação ao evoluir o app real.

## Limites

Esta matriz foi feita por leitura do código, sem rodar o app no navegador e sem testes automatizados.
As seções 11 e 12 (casos reais) e 13 (arquitetura) só poderão ser avaliadas no código do app real.
