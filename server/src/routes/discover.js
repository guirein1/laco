// SPDX-License-Identifier: AGPL-3.0-or-later
// Sugestões do dia, curtidas e "agora não".
import { config } from '../config.js';
import { LIMITS, buildDailyBatch, intentsCompatible } from '../matching.js';
import { loadCards } from '../profiles.js';
import { ageFrom, distanceKm, fail, normCity, pairKey, today, uuid } from '../util.js';
import { activeMatchCount } from './chat.js';

async function loadAnswers(db, ids) {
  const { rows } = await db.query('SELECT user_id, question_id, option, important FROM answers WHERE user_id = ANY($1)', [ids]);
  const map = new Map(ids.map((id) => [id, new Map()]));
  for (const r of rows) map.get(r.user_id).set(r.question_id, { option: r.option, important: r.important });
  return map;
}

export async function findCandidates(db, me, day) {
  const myAge = ageFrom(me.birthdate);
  const { rows } = await db.query(
    `SELECT u.id, u.birthdate, u.gender, u.intent, u.city, u.lat, u.lon, u.max_distance_km, u.discreet,
       EXISTS (SELECT 1 FROM likes l WHERE l.from_id = u.id AND l.to_id = $1) AS liked_me,
       (SELECT count(*)::int FROM likes l WHERE l.to_id = u.id AND l.created_at > now() - interval '30 days') AS likes_30d,
       (SELECT count(*)::int FROM suggestions s WHERE s.target_id = u.id AND s.day = $2::date) AS exposure_today,
       (SELECT count(*)::int FROM suggestions s WHERE s.target_id = u.id AND s.day > $2::date - 7) AS exposure_7d
     FROM users u
     WHERE u.id <> $1 AND u.status = 'active' AND u.onboarded AND u.sensitive_consent_at IS NOT NULL
       AND (u.age_verified_at IS NOT NULL OR NOT $9)
       AND u.last_seen_at > now() - make_interval(days => $3)
       AND u.gender = ANY($4::text[]) AND $5 = ANY(u.interested_in)
       AND date_part('year', age(u.birthdate)) BETWEEN $6 AND $7
       AND $8 BETWEEN u.age_min AND u.age_max
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = $1 AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = $1))
       AND NOT EXISTS (SELECT 1 FROM likes l WHERE l.from_id = $1 AND l.to_id = u.id)
       AND NOT EXISTS (SELECT 1 FROM passes p WHERE (p.from_id = $1 AND p.to_id = u.id) OR (p.from_id = u.id AND p.to_id = $1))
       AND NOT EXISTS (SELECT 1 FROM matches m WHERE (m.user_a = $1 AND m.user_b = u.id) OR (m.user_b = $1 AND m.user_a = u.id))`,
    [me.id, day, LIMITS.dias_inativo, me.interested_in, me.gender, me.age_min, me.age_max, myAge,
     config.ageVerification === 'manual']);

  return rows.filter((c) => {
    // modo discreto: só aparece para quem a pessoa já curtiu
    if (c.discreet && !c.liked_me) return false;
    if (!intentsCompatible(me.intent, c.intent)) return false;
    const d = distanceKm(me, c);
    c.distance_km = d;
    if (d == null) return normCity(me.city) === normCity(c.city);
    return d <= Math.min(me.max_distance_km, c.max_distance_km);
  });
}

export async function generateBatch(db, me, day) {
  const candidates = await findCandidates(db, me, day);
  if (candidates.length === 0) return [];
  const answers = await loadAnswers(db, [me.id, ...candidates.map((c) => c.id)]);
  const questions = new Map((await db.query('SELECT id, text, options FROM questions')).rows.map((q) => [q.id, q]));
  for (const c of candidates) c.answers = answers.get(c.id);
  const batch = buildDailyBatch({ ...me, answers: answers.get(me.id) }, candidates, { questions });
  for (const s of batch) {
    await db.query(
      `INSERT INTO suggestions (user_id, target_id, day, score, reasons) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
      [me.id, s.id, day, s.score, JSON.stringify(s.reasons)]);
  }
  return batch;
}

export default async function discoverRoutes(app) {
  const db = app.db;

  app.get('/hoje', { preHandler: app.requireActive }, async (req) => {
    const me = req.user;
    if (me.status === 'paused') return { pausado: true, sugestoes: [] };
    const day = today();
    const existing = await db.query('SELECT 1 FROM suggestions WHERE user_id = $1 AND day = $2 LIMIT 1', [me.id, day]);
    if (existing.rowCount === 0) await generateBatch(db, me, day);

    const { rows } = await db.query(
      `SELECT s.target_id, s.reasons FROM suggestions s
       JOIN users u ON u.id = s.target_id AND u.status = 'active' AND u.sensitive_consent_at IS NOT NULL
       WHERE s.user_id = $1 AND s.day = $2
         AND NOT EXISTS (SELECT 1 FROM likes l WHERE l.from_id = $1 AND l.to_id = s.target_id)
         AND NOT EXISTS (SELECT 1 FROM passes p WHERE p.from_id = $1 AND p.to_id = s.target_id)
         AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = $1 AND b.blocked_id = s.target_id) OR (b.blocker_id = s.target_id AND b.blocked_id = $1))
       ORDER BY s.score DESC`, [me.id, day]);
    const cards = await loadCards(db, me, rows.map((r) => r.target_id));
    const { rows: [{ total }] } = await db.query(
      'SELECT count(*)::int AS total FROM suggestions WHERE user_id = $1 AND day = $2', [me.id, day]);
    return {
      dia: day,
      total_do_dia: total,
      conversas_ativas: await activeMatchCount(db, me.id),
      limite_conversas: LIMITS.conversas_ativas_max,
      sugestoes: rows.map((r) => ({ ...cards.get(r.target_id), por_que: r.reasons })).filter((c) => c.id),
    };
  });

  // Quem curtiu você: aparece para todo mundo, de graça
  app.get('/curtidas', { preHandler: app.requireActive }, async (req) => {
    const me = req.user;
    const { rows } = await db.query(
      `SELECT l.from_id, l.target_kind, l.target_ref, l.comment, l.created_at FROM likes l
       JOIN users u ON u.id = l.from_id AND u.status = 'active' AND u.sensitive_consent_at IS NOT NULL
       WHERE l.to_id = $1
         AND NOT EXISTS (SELECT 1 FROM likes x WHERE x.from_id = $1 AND x.to_id = l.from_id)
         AND NOT EXISTS (SELECT 1 FROM passes p WHERE p.from_id = $1 AND p.to_id = l.from_id)
         AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = $1 AND b.blocked_id = l.from_id) OR (b.blocker_id = l.from_id AND b.blocked_id = $1))
       ORDER BY l.created_at DESC`, [me.id]);
    const cards = await loadCards(db, me, rows.map((r) => r.from_id));
    return rows.map((r) => ({
      ...cards.get(r.from_id),
      curtiu: { tipo: r.target_kind, ref: r.target_ref, comentario: r.comment, em: r.created_at },
    }));
  });

  app.post('/curtir', { preHandler: app.requireActive }, async (req) => {
    const me = req.user;
    const b = req.body || {};
    const to = uuid(b.para, 'Perfil');
    const kind = ['perfil', 'foto', 'resposta'].includes(b.tipo) ? b.tipo : 'perfil';
    const comment = b.comentario ? String(b.comentario).trim().slice(0, 300) : null;
    if (to === me.id) fail(400, 'Não dá para curtir a si mesmo.');

    // Só dá para curtir quem apareceu nas suas sugestões ou quem já te curtiu.
    // Isso impede varrer a base de perfis.
    const { rows: [allowed] } = await db.query(
      `SELECT
         EXISTS (SELECT 1 FROM suggestions WHERE user_id = $1 AND target_id = $2) AS suggested,
         EXISTS (SELECT 1 FROM likes WHERE from_id = $2 AND to_id = $1) AS liked_me,
         EXISTS (SELECT 1 FROM blocks WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)) AS blocked,
         EXISTS (SELECT 1 FROM users WHERE id = $2 AND status = 'active') AS active`, [me.id, to]);
    if (!allowed.active || allowed.blocked || !(allowed.suggested || allowed.liked_me)) fail(404, 'Perfil não disponível.');

    const active = await activeMatchCount(db, me.id);
    if (active >= LIMITS.conversas_ativas_max) {
      fail(409, `Você já tem ${LIMITS.conversas_ativas_max} conversas ativas. Encerre uma para abrir espaço.`);
    }

    await db.query(
      `INSERT INTO likes (from_id, to_id, target_kind, target_ref, comment) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
      [me.id, to, kind, b.ref ? String(b.ref).slice(0, 100) : null, comment]);
    await db.query('DELETE FROM passes WHERE from_id = $1 AND to_id = $2', [me.id, to]);

    if (!allowed.liked_me) {
      app.hub.send(to, { tipo: 'curtida' });
      return { match: null };
    }
    const [a, bb] = pairKey(me.id, to);
    const { rows: [m] } = await db.query(
      `INSERT INTO matches (user_a, user_b) VALUES ($1, $2)
       ON CONFLICT (user_a, user_b) DO UPDATE SET closed_at = NULL, closed_by = NULL, close_message = NULL, created_at = now()
       RETURNING id`, [a, bb]);
    // o primeiro comentário da curtida vira a primeira mensagem da conversa
    const { rows: likesWithComment } = await db.query(
      `SELECT from_id, comment FROM likes WHERE ((from_id = $1 AND to_id = $2) OR (from_id = $2 AND to_id = $1))
       AND comment IS NOT NULL ORDER BY created_at`, [me.id, to]);
    for (const l of likesWithComment) {
      await db.query('INSERT INTO messages (match_id, sender_id, body) VALUES ($1,$2,$3)', [m.id, l.from_id, l.comment]);
    }
    for (const uid of [me.id, to]) app.hub.send(uid, { tipo: 'match', conversa: m.id });
    return { match: m.id };
  });

  app.post('/agora-nao', { preHandler: app.requireActive }, async (req) => {
    const to = uuid(req.body?.para, 'Perfil');
    await db.query('INSERT INTO passes (from_id, to_id) SELECT $1, $2 WHERE EXISTS (SELECT 1 FROM users WHERE id = $2) ON CONFLICT DO NOTHING',
      [req.user.id, to]);
    return { ok: true };
  });
}
