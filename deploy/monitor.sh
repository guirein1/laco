#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Confere /saude a cada 5 minutos e avisa o healthchecks.io.
# Se a máquina inteira cair, os avisos param e o healthchecks.io alerta por e-mail do mesmo jeito.
set -u
: "${MONITOR_PING_URL:?defina MONITOR_PING_URL no .env}"
while :; do
  if curl -fsS -m 10 http://app:3000/saude >/dev/null; then
    curl -fsS -m 10 --retry 3 "$MONITOR_PING_URL" >/dev/null || true
  else
    echo "$(date -Iseconds) /saude falhou"
    curl -fsS -m 10 --retry 3 "$MONITOR_PING_URL/fail" >/dev/null || true
  fi
  sleep "${MONITOR_INTERVAL_SECONDS:-300}"
done
