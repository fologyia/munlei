# Auditoria do Órbita real (etapa 0 da especificação)

Este documento serve para **auditar o app real, que roda na VPS**. O repositório `munlei` é só uma cópia de
estudo; a matriz dele está em `docs/orbita-lacunas.md`.

O código do app foi escrito em parte com o Claude e em parte com o ChatGPT. Por isso a auditoria olha duas
coisas: **o que existe** frente ao PDF e **se as partes são consistentes entre si**.

## Como usar

1. Na VPS, abra o Claude Code **na pasta raiz do projeto** (onde ficam `package.json`, `requirements.txt`,
   `docker-compose.yml` ou equivalente).
2. Copie o prompt da seção "Prompt" abaixo e cole. Anexe o PDF da especificação, se o Claude Code aceitar
   anexo; senão, copie a tabela das seções 01 a 15 num arquivo `ESPECIFICACAO.md` e cite-o no prompt.
3. Use o modo **somente leitura / planejamento** (sem aprovar edições). O prompt já proíbe alterar arquivos.
4. O relatório sai em `AUDITORIA_ORBITA.md` fora do repositório de código (por exemplo `~/auditoria/`).
   Leia-o antes de compartilhar: ele **não deve conter** senhas, chaves ou dados de clientes.

## Como me trazer o resultado (sem expor segredos)

Opção 1, só o relatório (mais simples): cole aqui o conteúdo de `AUDITORIA_ORBITA.md`.

Opção 2, o código inteiro (permite eu implementar a etapa 1): publique num **repositório privado** do GitHub.
Antes do primeiro `git add`, confirme que o `.gitignore` cobre segredos e dados:

```bash
cat >> .gitignore <<'EOF'
.env
.env.*
*.pem
*.key
id_rsa*
*.sqlite
*.sqlite3
*.db
*.dump
*.sql.gz
node_modules/
__pycache__/
venv/
.venv/
uploads/
storage/
EOF
```

```bash
git init
git add -n .          # simulação: confira a lista antes de adicionar de verdade
```

```bash
git add . && git commit -m "Órbita: estado atual da VPS"
git remote add origin git@github.com:<seu-usuario>/orbita.git
git push -u origin main
```

Se o projeto já tem um repositório Git, **não rode `git init`**. Se algum segredo já foi commitado antes,
**gire essa chave**; apagar o arquivo não limpa o histórico.

Depois me avise o nome do repositório; eu o anexo à sessão e sigo daqui.

## Prompt

Cole tudo abaixo na VPS.

````text
Você é um auditor de software sênior. Faça a ETAPA 0 (diagnóstico) da especificação "Órbita — Especificação
de Produto e Implementação, Rev. 01". NÃO altere nenhum arquivo do projeto, NÃO rode migrations, NÃO faça
deploy, NÃO reinicie serviços e NÃO leia nem copie valores de .env, chaves, tokens ou dumps. Escreva só o
relatório, em ~/auditoria/AUDITORIA_ORBITA.md (crie a pasta).

Contexto: o Órbita é uma plataforma de gestão de trabalho (quadro tipo Monday) que deve evoluir para um núcleo
genérico com módulos de planejamento e engenharia. O código foi escrito em parte pelo Claude e em parte pelo
ChatGPT, então verifique também a consistência entre os módulos.

Regras de evidência:
- Cada afirmação cita `arquivo:linha`. Sem evidência, escreva "NÃO VERIFICADO". Não deduza.
- Só marque "Feito" se você viu o código e, quando possível, os testes que o exercitam.
- Se rodar testes ou lint existentes, registre o comando e o resultado real (passou/falhou, quantos).
  Se não puder rodar, diga por quê.

PARTE 1. Inventário técnico
1. Stack: linguagens, frameworks, versões, gerenciador de pacotes, servidor web, processo (systemd, pm2,
   docker), como o deploy é feito. Mostre a estrutura de pastas em 2 níveis.
2. Banco: tipo e versão, ORM, lista de tabelas/coleções com colunas e chaves, índices, FKs, existência de
   migrations versionadas e como são aplicadas. Existe backup? Já foi testada a restauração?
3. API: lista de rotas (método, caminho, autenticação exigida, validação de entrada, paginação).
4. Autenticação e autorização: como o usuário entra, sessão ou token, papéis existentes, onde a permissão é
   verificada (middleware, por rota, só no frontend?). Aponte rotas sem checagem.
5. Arquivos/anexos: onde ficam, quem acessa, validação de tipo e tamanho.
6. Frontend: framework, componentes de quadro (tabela, Kanban, grupos), estado, como fala com a API.
7. Testes, lint, CI: o que existe, cobertura aproximada, resultado da execução.

PARTE 2. Matriz requisito × estado
Para cada seção 01 a 15 do PDF, uma tabela com as colunas:
Requisito | Estado (Feito / Parcial / Não existe / NÃO VERIFICADO) | Evidência (arquivo:linha) | Alteração necessária | Risco.
Cubra pelo menos: workspace/equipe/carteira/projeto opcional; subitens e `parent_id` com prevenção de ciclo;
campos customizáveis e tipados; status configuráveis; Gantt; dependências (TI, II, TT, IT); calendário de dias
úteis; baseline; avanço ponderado e curva S; HH, alocação e capacidade; modelos; lista de documentos e
revisões; importação CSV; permissões; auditoria; concorrência (versão/ETag).
Compare com a captura do PDF: o quadro "Projeto mecânico" com colunas Responsável, Cronograma, Status, Prazo,
Arquivos, Cargo e Duração. Diga quais dessas colunas existem e como cada uma é armazenada.

PARTE 3. Questões técnicas da seção 16 do PDF
Responda as 5 perguntas, com evidência:
1. O modelo atual permite projetos opcionais, hierarquia de profundidade variável e referências estáveis entre
   quadros? Quais migrations seriam necessárias?
2. Quais campos precisam ser tipados no núcleo e quais podem ser personalizados? Como evitar ciclos de fórmulas,
   inconsistências e duplicação de registros?
3. Como representar calendário, duração, baseline e data de status? Qual abordagem de cálculo incremental?
4. Qual a estratégia atual de autorização, auditoria, storage, concorrência e exportação? Como isolar dados de
   equipes e contratadas?
5. Como comprovar compatibilidade com os quadros já existentes? Quais testes, fixtures, benchmarks e
   procedimentos de rollback existem ou faltam?

PARTE 4. Consistência (código de origem mista)
Procure e liste, com evidência:
- duas convenções de nomes (camelCase × snake_case, português × inglês) para a mesma entidade;
- tabelas ou modelos quase duplicados (ex.: tarefa/task/item, usuario/user);
- validação feita em um módulo e ausente em outro equivalente;
- tratamento de erro e formato de resposta da API que mudam entre rotas;
- rotas ou telas sem autorização, ou autorização só no frontend;
- código morto, arquivos duplicados e dependências não usadas;
- segredos escritos no código (apenas informe o arquivo e a linha; NÃO copie o valor);
- diferenças de esquema entre os arquivos de migration e o banco real, se for possível comparar sem alterar.
Classifique cada achado como Alto / Médio / Baixo pelo impacto em dados, segurança ou manutenção.

PARTE 5. Plano da etapa 1
Com base nos achados, proponha o plano da ETAPA 1 do roteiro (projetos opcionais, hierarquia, campos
configuráveis, modelos, carteira e "Minhas atividades"): arquivos e módulos afetados, migrations com
compatibilidade para dados antigos, feature flags, contratos de API, testes e plano de rollback. Aponte o que
deve ser corrigido ANTES (itens Alto da Parte 4). Não implemente nada.

PARTE 6. Resumo
Em 10 linhas: o que o Órbita já faz bem, as 5 maiores lacunas frente ao PDF, os 5 maiores riscos, e o que
você não conseguiu verificar.
````

## Observações

- A auditoria **não substitui** testes de carga: as metas do PDF (1.000 itens, 100 projetos) só podem ser
  verificadas medindo no ambiente real.
- Se o relatório marcar muita coisa como "NÃO VERIFICADO", rode de novo apontando as pastas específicas.
- O PDF trata a arquitetura proposta como referência lógica, não como autorização para descartar o que já
  funciona. A auditoria deve preservar essa regra.
