#!/bin/bash
# Roda no servidor (Ubuntu 24.04), dentro da pasta laco/. Gera .env e Caddyfile e sobe tudo.
# Uso: bash deploy/setup-server.sh <ip-publico>
set -euo pipefail
IP="$1"
HOST="${IP//./-}.sslip.io"
if ! command -v docker >/dev/null; then
  sudo apt-get update -q
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -yq docker.io docker-compose-v2
  sudo usermod -aG docker "$USER"
fi
if [ ! -f .env ]; then
  MAIL_PASS="$(openssl rand -base64 12 | tr -d '/+=')"
  cat > .env <<ENV
POSTGRES_PASSWORD=$(openssl rand -hex 24)
PUBLIC_URL=https://$HOST
SECURE_COOKIES=1
LACO_DEV=0
LACO_PORT=127.0.0.1:3000
MAILPIT_PORT=127.0.0.1:8025
ADMIN_EMAILS=
INSTANCE_NAME=Laço (instância de teste)
INSTANCE_ADMIN=Equipe Laço
INSTANCE_DATA_LOCATION=AWS us-east-2 (EUA), só para teste
ENV
  echo "$MAIL_PASS" > ~/mailpit-senha.txt
  chmod 600 ~/mailpit-senha.txt .env
fi
HASH="$(sudo docker run --rm caddy:2-alpine caddy hash-password --plaintext "$(cat ~/mailpit-senha.txt)")"
cat > deploy/Caddyfile <<CADDY
$HOST {
	reverse_proxy app:3000
}
mail.$HOST {
	basic_auth {
		laco $HASH
	}
	reverse_proxy mailpit:8025
}
CADDY
sudo docker compose -f docker-compose.yml -f deploy/compose.aws.yml up -d --build
echo "App:     https://$HOST"
echo "Mailpit: https://mail.$HOST  (usuário laco, senha em ~/mailpit-senha.txt)"
