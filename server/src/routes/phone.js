// SPDX-License-Identifier: AGPL-3.0-or-later
// Confirmar o telefone por SMS (opcional). Só vira um selo "telefone confirmado" no perfil
// e impede que o mesmo número confirme várias contas. Nunca serve para entrar.
import { createHmac } from 'node:crypto';
import { config } from '../config.js';
import { normalizePhoneBR, sendSms, smsEnabled } from '../sms.js';
import { fail, newCode, sha256 } from '../util.js';

const CODE_TTL_MIN = 10;
// HMAC com chave secreta: sem a chave, o hash não revela o número (telefones são poucos
// o bastante para um hash simples ser revertido por força bruta).
const phoneHash = (phone) => createHmac('sha256', config.sms.hashKey).update(phone).digest('hex');
const userKey = (req) => 'tel:' + (req.user?.id || req.ip);

export default async function phoneRoutes(app) {
  const db = app.db;
  if (smsEnabled() && !config.sms.hashKey) {
    throw new Error('SMS ligado sem PHONE_HASH_KEY. Gere com: openssl rand -base64 32');
  }

  app.get('/eu/telefone', { preHandler: app.requireUser }, async (req) => ({
    disponivel: smsEnabled(),
    confirmado_em: req.user.phone_verified_at,
  }));

  app.post('/eu/telefone/codigo', {
    preHandler: app.requireUser,
    config: { rateLimit: { max: 3, timeWindow: '1 hour', hook: 'preHandler', keyGenerator: userKey } },
  }, async (req) => {
    if (!smsEnabled()) fail(404, 'Confirmação por SMS desligada nesta instância.');
    const phone = normalizePhoneBR(req.body?.telefone);
    if (!phone) fail(400, 'Informe um celular com DDD, por exemplo (11) 91234-5678.');
    const hash = phoneHash(phone);
    const { rows: [other] } = await db.query('SELECT 1 FROM users WHERE phone_hash = $1 AND id <> $2', [hash, req.user.id]);
    if (other) fail(409, 'Este número já confirmou outra conta.');
    const code = newCode();
    await db.query('DELETE FROM phone_codes WHERE user_id = $1', [req.user.id]);
    await db.query(
      `INSERT INTO phone_codes (user_id, phone_hash, code_hash, expires_at) VALUES ($1, $2, $3, now() + $4 * interval '1 minute')`,
      [req.user.id, hash, sha256(code), CODE_TTL_MIN]);
    try {
      await sendSms({ to: phone, text: `Laço: seu código para confirmar o telefone é ${code}. Não passe para ninguém.` }, req.log);
    } catch (err) {
      req.log.error(err, 'Falha no envio de SMS');
      fail(502, 'Não consegui enviar o SMS agora. Tente mais tarde.');
    }
    return { ok: true };
  });

  app.post('/eu/telefone/verificar', { preHandler: app.requireUser }, async (req) => {
    const { rows: [row] } = await db.query(
      'SELECT * FROM phone_codes WHERE user_id = $1 AND expires_at > now() ORDER BY created_at DESC LIMIT 1', [req.user.id]);
    if (!row) fail(400, 'Código expirado. Peça um novo.');
    if (row.attempts >= 5) fail(400, 'Muitas tentativas. Peça um novo código.');
    if (row.code_hash !== sha256(String(req.body?.codigo || '').trim())) {
      await db.query('UPDATE phone_codes SET attempts = attempts + 1 WHERE id = $1', [row.id]);
      fail(400, 'Código incorreto.');
    }
    await db.query('DELETE FROM phone_codes WHERE user_id = $1', [req.user.id]);
    try {
      await db.query('UPDATE users SET phone_hash = $2, phone_verified_at = now() WHERE id = $1', [req.user.id, row.phone_hash]);
    } catch (err) {
      if (err.code === '23505') fail(409, 'Este número já confirmou outra conta.');
      throw err;
    }
    return { ok: true };
  });

  app.delete('/eu/telefone', { preHandler: app.requireUser }, async (req) => {
    await db.query('UPDATE users SET phone_hash = NULL, phone_verified_at = NULL WHERE id = $1', [req.user.id]);
    return { ok: true };
  });
}
