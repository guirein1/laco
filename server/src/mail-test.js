// SPDX-License-Identifier: AGPL-3.0-or-later
// Testa a configuração de e-mail (SMTP_* no .env) mandando uma mensagem de verdade.
// Uso: docker compose exec app node src/mail-test.js voce@exemplo.com
import { config } from './config.js';
import { sendMail } from './mail.js';

const to = process.argv[2];
if (!to) {
  console.error('Uso: node src/mail-test.js destinatario@exemplo.com');
  process.exit(1);
}
console.log(`Enviando por ${config.smtp.host}:${config.smtp.port} como ${config.smtp.from} ...`);
try {
  await sendMail({ to, subject: 'Laço: teste de e-mail', text: 'Se você recebeu isto, o e-mail da instância está funcionando.' });
  console.log('Enviado. Confira a caixa de entrada (e o spam).');
} catch (err) {
  console.error('Falhou:', err.message);
  process.exit(1);
}
