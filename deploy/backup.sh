#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Backup criptografado (restic) do Postgres e das fotos para fora da máquina.
# Roda em loop dentro do serviço "backup" de deploy/compose.ops.yml. Veja deploy/OPERACAO.md.
set -u
: "${RESTIC_REPOSITORY:?defina RESTIC_REPOSITORY no .env}"
: "${RESTIC_PASSWORD:?defina RESTIC_PASSWORD no .env}"
INTERVALO="${BACKUP_INTERVAL_SECONDS:-86400}"

avisa() { [ -z "${BACKUP_PING_URL:-}" ] || curl -fsS -m 10 --retry 3 "${BACKUP_PING_URL}$1" >/dev/null || true; }

restic cat config >/dev/null 2>&1 || restic init || exit 1

while :; do
  avisa /start
  # --stdin-from-command faz o backup falhar se o pg_dump falhar (não guarda dump vazio).
  if restic backup --tag db --stdin-filename laco.dump --stdin-from-command -- \
       pg_dump -h db -U laco -d laco -Fc \
     && restic backup --tag fotos /uploads \
     && restic forget --prune --keep-daily 7 --keep-weekly 4 --keep-monthly 6; then
    echo "$(date -Iseconds) backup ok"
    avisa ""
  else
    echo "$(date -Iseconds) backup FALHOU"
    avisa /fail
  fi
  sleep "$INTERVALO"
done
