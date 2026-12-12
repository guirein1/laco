// SPDX-License-Identifier: AGPL-3.0-or-later
// Pausar, exportar tudo, apagar tudo e recorrer de suspensão.
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import { fail, SESSION_COOKIE } from '../util.js';

export default async function accountRoutes(app) {
  const db = app.db;

  app.post('/eu/pausar', { preHandler: app.requireUser }, async (req) => {
    if (req.user.status === 'suspended') fail(403, 'Sua conta está suspensa.');
    const paused = Boolean(req.body?.pausado);
    await db.query('UPDATE users SET status = $2 WHERE id = $1', [req.user.id, paused ? 'paused' : 'active']);
    return { ok: true, pausado: paused };
  });

  // Todos os seus dados num arquivo só (LGPD, art. 18)
  app.get('/eu/exportar', { preHandler: app.requireUser }, async (req, reply) => {
    const id = req.user.id;
    const q = async (sql) => (await db.query(sql, [id])).rows;
    const { ...user } = req.user;
    const data = {
      gerado_em: new Date().toISOString(),
      conta: user,
      fotos: await q('SELECT id, position, filename, created_at FROM photos WHERE user_id = $1'),
      respostas: await q('SELECT a.question_id, q.text, a.option, a.important FROM answers a JOIN questions q ON q.id = a.question_id WHERE user_id = $1'),
      curtidas_enviadas: await q('SELECT to_id, target_kind, target_ref, comment, created_at FROM likes WHERE from_id = $1'),
      curtidas_recebidas: await q('SELECT from_id, target_kind, created_at FROM likes WHERE to_id = $1'),
      agora_nao: await q('SELECT to_id, created_at FROM passes WHERE from_id = $1'),
      sugestoes_recebidas: await q('SELECT target_id, day, reasons FROM suggestions WHERE user_id = $1 ORDER BY day DESC'),
      conversas: await q('SELECT id, user_a, user_b, created_at, closed_at FROM matches WHERE user_a = $1 OR user_b = $1'),
      mensagens_enviadas: await q('SELECT match_id, body, created_at FROM messages WHERE sender_id = $1'),
      bloqueios: await q('SELECT blocked_id, created_at FROM blocks WHERE blocker_id = $1'),
      planos_de_encontro: await q('SELECT p.match_id, p.place, p.starts_at, p.status, p.proposed_by = $1 AS proposto_por_mim FROM date_plans p JOIN matches m ON m.id = p.match_id WHERE m.user_a = $1 OR m.user_b = $1'),
      contatos_de_confianca: await q('SELECT match_id, other_name, place, starts_at, ends_at, contact_name, contact_email, checkin_at, checkout_at, alert_at, alert_reason, created_at FROM date_safety WHERE user_id = $1'),
      encontros_avaliados: await q('SELECT match_id, met, felt_safe, created_at FROM date_feedback WHERE user_id = $1'),
      denuncias_feitas: await q('SELECT reported_id, reason, details, created_at, status, resolution FROM reports WHERE reporter_id = $1'),
    };
    reply.header('Content-Disposition', 'attachment; filename="meus-dados-laco.json"');
    return data;
  });

  app.delete('/eu', { preHandler: app.requireUser }, async (req, reply) => {
    if (req.body?.confirmar !== 'APAGAR') fail(400, 'Para apagar, confirme digitando APAGAR.');
    const { rows: photos } = await db.query('SELECT filename FROM photos WHERE user_id = $1', [req.user.id]);
    await db.query('DELETE FROM users WHERE id = $1', [req.user.id]);
    for (const p of photos) await unlink(path.join(config.uploadsDir, p.filename)).catch(() => {});
    app.hub.closeUser(req.user.id);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.post('/eu/recurso', { preHandler: app.requireUser }, async (req) => {
    if (req.user.status !== 'suspended') fail(400, 'Sua conta não está suspensa.');
    const text = String(req.body?.texto || '').trim();
    if (text.length < 10) fail(400, 'Explique em pelo menos uma frase.');
    await db.query('UPDATE users SET appeal_text = $2, appeal_at = now() WHERE id = $1', [req.user.id, text.slice(0, 2000)]);
    return { ok: true, prazo: 'O recurso é analisado por outra pessoa em até 7 dias.' };
  });
}
