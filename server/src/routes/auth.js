// SPDX-License-Identifier: AGPL-3.0-or-later
// Login sem senha: código de 6 dígitos enviado por e-mail.
import { config } from '../config.js';
import { sendMail } from '../mail.js';
import { fail, newCode, newToken, sha256, SESSION_COOKIE } from '../util.js';

const CODE_TTL_MIN = 10;
const SESSION_DAYS = 60;
// limite por e-mail (evita bombardear a caixa de alguém e adivinhar códigos)
const emailKey = (req) => 'email:' + String(req.body?.email || '').trim().toLowerCase();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default async function authRoutes(app) {
  const db = app.db;

  app.post('/entrar/codigo', {
    config: { rateLimit: { max: 5, timeWindow: '15 minutes', hook: 'preHandler', keyGenerator: emailKey } },
  }, async (req) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email) || email.length > 200) fail(400, 'E-mail inválido.');
    const code = newCode();
    await db.query('UPDATE login_codes SET used = true WHERE email = $1 AND NOT used', [email]);
    await db.query(
      `INSERT INTO login_codes (email, code_hash, expires_at) VALUES ($1, $2, now() + $3 * interval '1 minute')`,
      [email, sha256(code), CODE_TTL_MIN],
    );
    await sendMail({
      to: email,
      subject: `Seu código do Laço: ${code}`,
      text: `Seu código para entrar no Laço é ${code}.\n\nEle vale por ${CODE_TTL_MIN} minutos. Se não foi você que pediu, ignore este e-mail.`,
    });
    if (config.devMode) req.log.warn({ email, code }, 'Código de login (modo dev)');
    return { ok: true };
  });

  app.post('/entrar/verificar', {
    config: { rateLimit: { max: 20, timeWindow: '15 minutes', hook: 'preHandler', keyGenerator: emailKey } },
  }, async (req, reply) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const code = String(req.body?.codigo || '').trim();
    const { rows } = await db.query(
      `SELECT * FROM login_codes WHERE email = $1 AND NOT used AND expires_at > now()
       ORDER BY created_at DESC LIMIT 1`, [email]);
    const row = rows[0];
    if (!row) fail(400, 'Código expirado. Peça um novo.');
    if (row.attempts >= 5) fail(400, 'Muitas tentativas. Peça um novo código.');
    if (row.code_hash !== sha256(code)) {
      await db.query('UPDATE login_codes SET attempts = attempts + 1 WHERE id = $1', [row.id]);
      fail(400, 'Código incorreto.');
    }
    await db.query('UPDATE login_codes SET used = true WHERE id = $1', [row.id]);

    const isAdmin = config.adminEmails.includes(email);
    const { rows: [user] } = await db.query(
      `INSERT INTO users (email, is_admin) VALUES ($1, $2)
       ON CONFLICT (email) DO UPDATE SET last_seen_at = now(), is_admin = users.is_admin OR EXCLUDED.is_admin
       RETURNING id, onboarded`, [email, isAdmin]);

    const token = newToken();
    await db.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + $3 * interval '1 day')`,
      [sha256(token), user.id, SESSION_DAYS]);
    reply.setCookie(SESSION_COOKIE, token, {
      path: '/', httpOnly: true, sameSite: 'lax', secure: config.secureCookies, maxAge: SESSION_DAYS * 86400,
    });
    return { ok: true, perfil_completo: user.onboarded };
  });

  app.post('/sair', async (req, reply) => {
    const token = req.cookies?.[SESSION_COOKIE];
    if (token) await db.query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });
}
