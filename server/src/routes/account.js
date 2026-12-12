// SPDX-License-Identifier: AGPL-3.0-or-later
// Consentimento, pausar, exportar tudo, apagar tudo e recorrer de suspensão.
import { deleteUser, logConsent, TERMS_VERSION } from '../privacy.js';
import { refreshOnboarded } from '../profiles.js';
import { fail, SESSION_COOKIE } from '../util.js';

export default async function accountRoutes(app) {
  const db = app.db;

  // Aceite dos termos e consentimento para dados sensíveis (LGPD arts. 8º, 9º e 11).
  // Os dois são registrados separados; retirar o de dados sensíveis tira você das sugestões.
  app.post('/eu/consentimento', { preHandler: app.requireUser }, async (req) => {
    const b = req.body || {};
    const id = req.user.id;
    if (b.termos === false) fail(400, 'Para deixar de aceitar os termos, apague sua conta.');
    if (b.termos === true) {
      await db.query('UPDATE users SET terms_version = $2, terms_accepted_at = now() WHERE id = $1', [id, TERMS_VERSION]);
      await logConsent(db, id, 'termos', true);
    }
    if (b.dados_sensiveis === true) {
      await db.query('UPDATE users SET sensitive_consent_at = now() WHERE id = $1', [id]);
      await logConsent(db, id, 'dados_sensiveis', true);
    } else if (b.dados_sensiveis === false) {
      // Retirada (art. 8º, § 5º): apaga o que revela vida sexual e sai das sugestões
      await db.query(`UPDATE users SET sensitive_consent_at = NULL, interested_in = '{}', intent = NULL,
        orientation = '{}', show_orientation = false WHERE id = $1`, [id]);
      await logConsent(db, id, 'dados_sensiveis', false);
      await refreshOnboarded(db, id);
    }
    return { ok: true };
  });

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
      avisos: await q('SELECT kind AS tipo, body AS texto, created_at, seen_at FROM notices WHERE user_id = $1'),
      bloqueios: await q('SELECT blocked_id, created_at FROM blocks WHERE blocker_id = $1'),
      planos_de_encontro: await q('SELECT p.match_id, p.place, p.starts_at, p.status, p.proposed_by = $1 AS proposto_por_mim FROM date_plans p JOIN matches m ON m.id = p.match_id WHERE m.user_a = $1 OR m.user_b = $1'),
      contatos_de_confianca: await q('SELECT match_id, other_name, place, starts_at, ends_at, contact_name, contact_email, checkin_at, checkout_at, alert_at, alert_reason, created_at FROM date_safety WHERE user_id = $1'),
      encontros_avaliados: await q('SELECT match_id, met, felt_safe, created_at FROM date_feedback WHERE user_id = $1'),
      verificacoes_de_idade: await q('SELECT status, created_at, submitted_at, reviewed_at, reason FROM age_checks WHERE user_id = $1'),
      consentimentos: await q('SELECT kind AS tipo, version AS versao, granted AS aceito, created_at FROM consent_events WHERE user_id = $1 ORDER BY created_at'),
      sessoes: await q('SELECT created_at, expires_at FROM sessions WHERE user_id = $1'),
      denuncias_feitas: await q('SELECT reported_id, reason, details, created_at, status, resolution FROM reports WHERE reporter_id = $1'),
    };
    reply.header('Content-Disposition', 'attachment; filename="meus-dados-laco.json"');
    return data;
  });

  app.delete('/eu', { preHandler: app.requireUser }, async (req, reply) => {
    if (req.body?.confirmar !== 'APAGAR') fail(400, 'Para apagar, confirme digitando APAGAR.');
    await deleteUser(db, req.user);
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
