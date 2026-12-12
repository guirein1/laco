# Operação de uma instância do Laço

Três coisas que toda instância de verdade precisa: backup fora da máquina, alerta quando cai e e-mail que chega. Tudo aqui usa camadas grátis.

Ligue com o arquivo extra `deploy/compose.ops.yml`:

```bash
docker compose -f docker-compose.yml -f deploy/compose.tunnel.yml -f deploy/compose.ops.yml up -d --build
```

## 1. Backup criptografado (restic)


Com `PHOTOS_STORAGE=s3`, as fotos de perfil ficam no bucket e não no volume `uploads` (lá ficam só as verificações de idade, cifradas). Nesse caso o backup do restic não cobre as fotos: ative o versionamento ou a replicação no próprio bucket.
O serviço `backup` faz, uma vez por dia, `pg_dump` do banco e cópia da pasta de fotos para um repositório [restic](https://restic.net). O restic criptografa tudo na sua máquina antes de enviar (AES-256), então o provedor só guarda dados ilegíveis. Ele guarda 7 diários, 4 semanais e 6 mensais, e só manda o que mudou.

Destino sugerido: **Backblaze B2**, com 10 GB grátis.

1. Crie a conta em backblaze.com e um bucket **privado** (ex.: `laco-backup`).
2. Em *Application Keys*, crie uma chave só para esse bucket.
3. No `.env`:
   ```
   RESTIC_REPOSITORY=s3:https://<endpoint-do-bucket>/laco-backup/laco
   AWS_ACCESS_KEY_ID=<keyID>
   AWS_SECRET_ACCESS_KEY=<applicationKey>
   RESTIC_PASSWORD=<senha longa, ex.: openssl rand -base64 32>
   ```
   O endpoint aparece na página do bucket (ex.: `s3.us-west-004.backblazeb2.com`).
4. **Guarde a `RESTIC_PASSWORD` e a `AGE_CHECK_KEY` fora do servidor** (gerenciador de senhas). Sem a primeira, ninguém abre o backup, nem você; sem a segunda, as verificações de idade pendentes que estão no backup não abrem.

Alternativas que funcionam igual: Cloudflare R2 (10 GB grátis, endpoint S3) ou qualquer servidor SFTP (`RESTIC_REPOSITORY=sftp:usuario@host:/caminho`).

Conferir:

```bash
docker compose -f docker-compose.yml -f deploy/compose.ops.yml logs backup
docker compose -f docker-compose.yml -f deploy/compose.ops.yml exec backup restic snapshots
```

### Restaurar

```bash
# banco (apaga e recria o conteúdo atual)
docker compose -f docker-compose.yml -f deploy/compose.ops.yml exec backup sh -c \
  'restic dump latest --tag db laco.dump | pg_restore -h db -U laco -d laco --clean --if-exists'
# fotos (o volume se chama <pasta>_uploads; na pasta ~/laco é laco_uploads)
docker run --rm --env-file .env -v laco_uploads:/uploads alpine \
  sh -c 'apk add -q restic && restic restore latest --tag fotos --target /'
```

Teste a restauração pelo menos uma vez. Backup que nunca foi restaurado não é backup.

## 2. Monitor e alertas (healthchecks.io)

O endereço `/saude` responde `ok` só quando o app **e** o banco respondem. O serviço `monitor` consulta a cada 5 minutos e avisa o [healthchecks.io](https://healthchecks.io) (plano grátis: 20 checagens). Se os avisos param, porque o app caiu, a internet caiu ou a máquina desligou, o healthchecks.io manda alerta por e-mail (ou Telegram, se quiser).

1. Crie a conta e duas checagens:
   - `laco-monitor`: período 5 min, tolerância 10 min.
   - `laco-backup`: período 1 dia, tolerância 2 h.
2. Copie a URL de ping de cada uma para o `.env`:
   ```
   MONITOR_PING_URL=https://hc-ping.com/<uuid-monitor>
   BACKUP_PING_URL=https://hc-ping.com/<uuid-backup>
   ```

O backup avisa no começo, no fim e quando falha, então você também fica sabendo se ele travar ou demorar demais.

## 3. Logs

O app já grava logs em JSON. O `compose.ops.yml` liga rotação (5 arquivos de 10 MB por serviço) para o disco não encher.

```bash
docker compose logs -f app            # ao vivo
docker compose logs --since 1h app | grep '"level":50'   # só erros da última hora
```

## 4. E-mail de verdade (troca do Mailpit)

O app manda e-mail por SMTP comum, então qualquer provedor serve. Sugestão grátis: **Brevo**, 300 e-mails/dia, sem prazo (os e-mails do plano grátis levam a marca "Sent with Brevo").

1. Crie a conta em brevo.com.
2. Verifique um remetente. O ideal é um domínio seu (Brevo mostra os registros DKIM/SPF para colocar no DNS); sem domínio, dá para verificar um e-mail avulso, mas a chance de cair no spam é maior.
3. Em *SMTP & API*, gere uma chave SMTP.
4. No `.env`:
   ```
   SMTP_HOST=smtp-relay.brevo.com
   SMTP_PORT=587
   SMTP_SECURE=0
   SMTP_USER=<login SMTP mostrado pela Brevo>
   SMTP_PASS=<chave SMTP>
   SMTP_FROM=Laço <nao-responda@seudominio.com.br>
   LACO_DEV=0
   ```
5. Recrie o app e teste:
   ```bash
   docker compose up -d app
   docker compose exec app node src/mail-test.js voce@exemplo.com
   ```

Com o SMTP configurado, o Mailpit fica sem uso; pode pará-lo com `docker compose stop mailpit`.
