#!/usr/bin/env bash
# Atualiza o Órbita no servidor, com cópia de segurança antes e volta à versão anterior se algo falhar.
#
#   bash scripts/atualizar.sh              atualiza agora para a main do GitHub
#   bash scripts/atualizar.sh --conferir   só mostra a versão instalada e o que mudaria
#   bash scripts/atualizar.sh --agendar    passa a buscar a main a cada 5 minutos (--desagendar desliga)
#
# Rode em qualquer pasta do servidor: ele acha a do Órbita pelos contêineres, ou use ORB_PASTA=/caminho. Nada é
# apagado: o que não estiver no GitHub faz o script parar antes de mexer em qualquer coisa.
set -Eeuo pipefail

REPOSITORIO="${ORB_REPOSITORIO:-https://github.com/fologyia/munlei.git}"
RAMO="${ORB_RAMO:-main}"
COPIAS_GUARDADAS=10

dizer() { printf '\n\033[1m%s\033[0m\n' "$*"; }
nota() { printf '  %s\n' "$*"; }
parar() { printf '\n\033[1;31mParei: %s\033[0m\n' "$*" >&2; exit 1; }

eh_orbita() { [[ -n $1 && -f $1/compose.yaml && -f $1/manage.py && -d $1/orbita ]]; }

achar_pasta() {
  local p; local -a achadas=()
  if [[ -n ${ORB_PASTA:-} ]]; then
    eh_orbita "$ORB_PASTA" || parar "$ORB_PASTA não tem o Órbita (compose.yaml, manage.py e a pasta orbita)."
    cd "$ORB_PASTA"; PASTA=$PWD; return
  fi
  for p in "$PWD" "$(dirname "${BASH_SOURCE[0]:-$0}")/.."; do
    if eh_orbita "$p"; then cd "$p"; PASTA=$PWD; return; fi
  done
  # em outra pasta: o Docker guarda de onde cada contêiner foi criado, mesmo parado
  while read -r p; do if eh_orbita "$p"; then achadas+=("$p"); fi; done < <(
    docker ps -aq --filter label=com.docker.compose.project | xargs -r docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' | sort -u)
  if (( ${#achadas[@]} == 1 )); then cd "${achadas[0]}"; PASTA=$PWD; return; fi
  if (( ${#achadas[@]} > 1 )); then
    printf '    %s\n' "${achadas[@]}"
    parar "há mais de um Órbita neste servidor. Escolha a pasta e rode de novo com ORB_PASTA=/caminho na frente do comando."
  fi
  parar "não achei o Órbita neste servidor. Entre na pasta que tem compose.yaml, manage.py e .env e rode de novo."
}

# Uma pasta copiada sem o git ganha um, apontando para a versão do GitHub igual a ela. Sem versão igual, nada muda.
adotar_pasta() {
  local prova=".git-orbita" versao igual="" lista total menor=0 perto="" diferencas=""
  dizer "Esta pasta não usa o git. Procurando no GitHub a versão igual a ela…"
  rm -rf "$prova"
  git init -q --bare "$prova"
  export GIT_DIR="$PASTA/$prova" GIT_WORK_TREE="$PASTA"
  git config core.bare false
  git config core.autocrlf input
  git config core.filemode false
  git fetch -q "$REPOSITORIO" "$RAMO"
  for versao in $(git rev-list -n 80 FETCH_HEAD); do
    git read-tree "$versao"
    git update-index -q --refresh > /dev/null || true
    # arquivos que faltam aqui não contam; arquivos a mais no código, sim
    lista=$(git diff-files --name-only --diff-filter=M | sed 's/^/alterado  /'; git ls-files --others --exclude-standard -- orbita site | sed 's/^/só aqui   /')
    if [[ -z $lista ]]; then igual=$versao; break; fi
    total=$(wc -l <<< "$lista")
    if (( menor == 0 || total < menor )); then menor=$total; perto=$(git log -1 --format='%h de %ad' --date=format:%d/%m/%Y "$versao"); diferencas=$lista; fi
  done
  if [[ -z $igual ]]; then
    unset GIT_DIR GIT_WORK_TREE; rm -rf "$prova"
    printf '%s\n' "$diferencas" > diferencas-orbita.txt
    nota "A versão mais parecida é $perto. Diferenças ($menor), também em $PASTA/diferencas-orbita.txt:"
    head -20 diferencas-orbita.txt | sed 's/^/    /'
    parar "o código daqui não é igual a nenhuma versão do GitHub. Atualizar apagaria essas mudanças. Mande esta lista."
  fi
  git update-ref "refs/heads/$RAMO" "$igual"
  git symbolic-ref HEAD "refs/heads/$RAMO"
  unset GIT_DIR GIT_WORK_TREE
  mv "$prova" .git
  git remote add origin "$REPOSITORIO"
  git ls-files --deleted -z | xargs -0 -r git checkout -q --
  nota "É a versão $(git rev-parse --short HEAD)."
}

conferir_mudancas() {
  local locais
  locais=$(git status --porcelain --untracked-files=no)
  if [[ -n $locais ]]; then
    printf '%s\n' "$locais" | sed 's/^/  /'
    parar "há arquivos alterados neste servidor que não estão no GitHub. Mande esta lista antes de atualizar."
  fi
  if ! git merge-base --is-ancestor HEAD FETCH_HEAD; then
    git log --oneline FETCH_HEAD..HEAD | sed 's/^/  /' | head -20
    parar "este servidor tem versões que não estão na $RAMO do GitHub. Mande esta lista antes de atualizar."
  fi
}

ligados() { docker compose --profile '*' ps --services --status running 2>/dev/null || true; }

# Só sobem os serviços opcionais que já estavam ligados.
perfis_em_uso() {
  local servicos; servicos=$(ligados); PERFIS=()
  if grep -qx email <<< "$servicos"; then PERFIS+=(--profile email); fi
  if grep -qx ollama <<< "$servicos"; then PERFIS+=(--profile ia-local); fi
}

copiar() {
  local raiz="${ORB_COPIAS:-$PASTA/../orbita-copias}"
  mkdir -p "$raiz"; chmod 700 "$raiz"
  COPIA="$(cd "$raiz" && pwd)/$(date +%Y%m%d-%H%M%S)"
  mkdir "$COPIA"
  docker compose up -d --no-build --wait db > /dev/null 2>&1 || docker compose up -d --wait db
  docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$COPIA/banco.dump"
  docker compose exec -T db pg_restore --list < "$COPIA/banco.dump" > /dev/null || parar "a cópia do banco não abriu. Nada foi atualizado."
  if ligados | grep -qx web; then
    docker compose exec -T web tar -C /app -cf - arquivos > "$COPIA/arquivos.tar"
  else
    docker compose run --rm --no-deps -T web tar -C /app -cf - arquivos > "$COPIA/arquivos.tar"
  fi
  tar -tf "$COPIA/arquivos.tar" > /dev/null || parar "a cópia dos arquivos não abriu. Nada foi atualizado."
  cp -p .env "$COPIA/env"; git rev-parse HEAD > "$COPIA/versao"
  nota "$COPIA ($(du -sh "$COPIA" | cut -f1))"
  # guarda as últimas; só entram na conta as pastas que este script criou
  find "$(dirname "$COPIA")" -mindepth 1 -maxdepth 1 -type d -name '20[0-9][0-9][0-9][0-9][0-9][0-9]-[0-9]*' | sort | head -n -"$COPIAS_GUARDADAS" | while read -r antiga; do
    if [[ -f $antiga/banco.dump && -f $antiga/versao ]]; then rm -rf "$antiga"; fi
  done
}

responde() {
  docker compose exec -T web python -c '
import os, urllib.request
pedido = urllib.request.Request("http://127.0.0.1:8000/entrar/", headers={"Host": os.environ["ORB_DOMAIN"], "X-Forwarded-Proto": "https"})
raise SystemExit(urllib.request.urlopen(pedido, timeout=5).status != 200)' > /dev/null 2>&1
}

esperar() {
  local i
  for i in $(seq 1 30); do if responde; then return 0; fi; sleep 2; done
  return 1
}

voltar() {
  trap - ERR
  dizer "Algo falhou. Voltando para a versão ${ANTES:0:7}…"
  git rev-parse HEAD > .git/orbita-falhou
  git reset -q --hard "$ANTES"
  # a imagem antiga volta mesmo sem ter subido a nova: um "docker compose up" manual não pode ligar a que falhou
  docker compose "${PERFIS[@]}" build -q || nota "Não consegui reconstruir a versão anterior."
  if [[ ${SUBIU:-} ]]; then
    docker compose "${PERFIS[@]}" up -d
    esperar && nota "O Órbita voltou a responder na versão anterior." || nota "Ele ainda não respondeu: veja docker compose logs web"
  else
    nota "O Órbita continuou no ar na versão anterior."
  fi
  nota "Cópia de segurança: $COPIA"
  parar "a atualização não foi aplicada. Mande as linhas acima."
}

atualizar() {
  dizer "1/5 Cópia de segurança"
  perfis_em_uso
  copiar
  trap voltar ERR
  dizer "2/5 Baixando a versão nova"
  git merge -q --ff-only "$NOVA"
  nota "${ANTES:0:7} → ${NOVA:0:7}"
  dizer "3/5 Construindo (o Órbita continua no ar)"
  docker compose "${PERFIS[@]}" build
  dizer "4/5 Atualizando o banco e subindo"
  docker compose run --rm -T web python manage.py migrate --noinput
  SUBIU=1
  docker compose "${PERFIS[@]}" up -d
  dizer "5/5 Conferindo se responde"
  esperar
  trap - ERR
  rm -f .git/orbita-falhou
  docker compose "${PERFIS[@]}" ps --format 'table {{.Service}}\t{{.Status}}'
  dizer "Pronto: Órbita na versão $(git log -1 --format='%h, %s')"
  nota "Peça à equipe para recarregar a página."
}

agendar() {
  local linha marca="# atualizacao-orbita" atual
  command -v crontab > /dev/null || parar "este servidor não tem o cron. Instale o pacote cron e rode de novo."
  atual=$(crontab -l 2>/dev/null | grep -vF "$marca" || true)
  if [[ $1 == ligar ]]; then
    mkdir -p "$PASTA/../orbita-copias"
    linha="*/5 * * * * cd '$PASTA' && bash scripts/atualizar.sh --automatico >> '$(cd "$PASTA/../orbita-copias" && pwd)/atualizacoes.log' 2>&1 $marca"
    printf '%s\n%s\n' "$atual" "$linha" | sed '/^$/d' | crontab -
    dizer "Atualização automática ligada: o que entrar na $RAMO do GitHub chega aqui em até 5 minutos."
    nota "Desligue com: bash scripts/atualizar.sh --desagendar"
  else
    printf '%s\n' "$atual" | sed '/^$/d' | crontab -
    dizer "Atualização automática desligada."
  fi
}

principal() {
  local modo="${1:-}"
  exec < /dev/null
  case "$modo" in ''|--conferir|--agendar|--desagendar|--automatico) ;; *) parar "opção desconhecida: $modo" ;; esac
  local programa
  for programa in git docker flock; do command -v "$programa" > /dev/null || parar "falta o programa $programa neste servidor."; done
  achar_pasta
  if [[ $modo == --desagendar ]]; then agendar desligar; return; fi
  [[ -f .env ]] || parar "falta o arquivo .env em $PASTA."
  docker compose ps > /dev/null || parar "o Docker não respondeu. Tente com sudo."
  exec 9> "${TMPDIR:-/tmp}/orbita-atualizar.lock"
  if ! flock -n 9; then [[ $modo == --automatico ]] && return; parar "outra atualização está em andamento."; fi
  # rodar com sudo numa pasta de outro usuário, e nunca parar para pedir senha
  export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0="$PASTA" GIT_TERMINAL_PROMPT=0
  [[ -d .git ]] || adotar_pasta
  if git remote get-url origin 2>/dev/null | grep -q 'fologyia/munlei'; then REPOSITORIO=origin; fi
  git fetch -q "$REPOSITORIO" "$RAMO" || parar "não consegui baixar a $RAMO do GitHub."
  ANTES=$(git rev-parse HEAD); NOVA=$(git rev-parse FETCH_HEAD)
  if [[ $modo == --automatico ]]; then
    # nada novo, ou a mesma versão que já falhou: não repete a cada 5 minutos
    if [[ $ANTES == "$NOVA" || $(cat .git/orbita-falhou 2>/dev/null) == "$NOVA" ]]; then return; fi
    date '+%n===== %d/%m/%Y %H:%M'
  fi
  dizer "Órbita em $PASTA"
  nota "Instalada: $(git log -1 --format='%h de %ad, %s' --date=format:%d/%m/%Y)"
  nota "No GitHub: $(git log -1 --format='%h de %ad, %s' --date=format:%d/%m/%Y FETCH_HEAD)"
  conferir_mudancas
  if [[ $modo == --conferir ]]; then
    nota "$(git rev-list --count HEAD..FETCH_HEAD) versões a aplicar. Nada foi mudado."
    return
  fi
  if [[ $ANTES == "$NOVA" ]] && responde; then dizer "Já está na versão mais nova e respondendo."; else atualizar; fi
  if [[ $modo == --agendar ]]; then agendar ligar; fi
}

# numa função, para o bash já ter lido tudo quando o git trocar este arquivo
principal "$@"
exit
