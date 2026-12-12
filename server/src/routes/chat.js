// SPDX-License-Identifier: AGPL-3.0-or-later
// Conversas. No MVP as mensagens ficam no servidor (protegidas por TLS);
// a criptografia ponta a ponta (MLS ou protocolo Signal) vem numa fase seguinte.
import { LIMITS } from '../matching.js';
import { loadCards } from '../profiles.js';
import { checkScamPattern } from '../moderation.js';
import { detectWarnings, WARNING_TEXT } from '../scam.js';
import { fail, sha256, uuid, SESSION_COOKIE } from '../util.js';

export const GENTLE_GOODBYES = [
  'Foi bom conversar com você, mas acho que não combinamos. Boa sorte!',
  'Obrigado(a) pela conversa! Vou encerrar por aqui, desejo o melhor pra você.',
  'Estou dando um tempo e encerrando algumas conversas. Tudo de bom!',
];

export async function activeMatchCount(db, userId) {
  const { rows: [{ n }] } = await db.query(
    'SELECT count(*)::int AS n FROM matches WHERE (user_a = $1 OR user_b = $1) AND closed_at IS NULL', [userId]);
  return n;
}

async function loadMatch(db, matchId, userId) {
  const { rows: [m] } = await db.query(
    'SELECT * FROM matches WHERE id = $1 AND (user_a = $2 OR user_b = $2)', [uuid(matchId, 'Conversa'), userId]);
  if (!m) fail(404, 'Conversa não encontrada.');
  m.other = m.user_a === userId ? m.user_b : m.user_a;
  return m;
}

export async function closeMatch(app, match, byUserId, message) {
  await app.db.query('DELETE FROM messages WHERE match_id = $1', [match.id]);
  await app.db.query('UPDATE matches SET closed_at = now(), closed_by = $2, close_message = $3 WHERE id = $1',
    [match.id, byUserId, message]);
  for (const uid of [match.user_a, match.user_b]) app.hub.send(uid, { tipo: 'encerrada', conversa: match.id });
}

const toClient = (msg, viewerId) => ({
  id: msg.id,
  minha: msg.sender_id === viewerId,
  texto: msg.body,
  em: msg.created_at,
  // o aviso de golpe aparece só para quem recebe
  alertas: msg.sender_id === viewerId ? [] : msg.warnings.map((k) => ({ tipo: k, texto: WARNING_TEXT[k] })),
});

export default async function chatRoutes(app) {
  const db = app.db;

  app.get('/conversas', { preHandler: app.requireActive }, async (req) => {
    const me = req.user.id;
    const { rows } = await db.query(
      `SELECT m.*, CASE WHEN m.user_a = $1 THEN m.user_b ELSE m.user_a END AS other,
         (SELECT row_to_json(x) FROM (SELECT body, sender_id, created_at FROM messages WHERE match_id = m.id
           ORDER BY created_at DESC LIMIT 1) x) AS last
       FROM matches m
       WHERE (m.user_a = $1 OR m.user_b = $1)
         AND (m.closed_at IS NULL OR (m.closed_by <> $1 AND m.closed_at > now() - interval '7 days'))
       ORDER BY coalesce((SELECT max(created_at) FROM messages WHERE match_id = m.id), m.created_at) DESC`, [me]);
    const cards = await loadCards(db, req.user, rows.map((r) => r.other));
    return {
      ativas: rows.filter((r) => !r.closed_at).length,
      limite: LIMITS.conversas_ativas_max,
      despedidas_prontas: GENTLE_GOODBYES,
      conversas: rows.map((r) => ({
        id: r.id,
        pessoa: cards.get(r.other) ?? { id: r.other, nome: 'Conta removida', fotos: [] },
        encerrada: Boolean(r.closed_at),
        mensagem_de_despedida: r.close_message,
        ultima: r.last ? { texto: r.last.body, minha: r.last.sender_id === me, em: r.last.created_at } : null,
      })),
    };
  });

  app.get('/conversas/:id/mensagens', { preHandler: app.requireActive }, async (req) => {
    const m = await loadMatch(db, req.params.id, req.user.id);
    const { rows } = await db.query('SELECT * FROM messages WHERE match_id = $1 ORDER BY created_at', [m.id]);
    const cards = await loadCards(db, req.user, [m.other]);
    return {
      id: m.id,
      pessoa: cards.get(m.other),
      encerrada: Boolean(m.closed_at),
      mensagem_de_despedida: m.close_message,
      mensagens: rows.map((r) => toClient(r, req.user.id)),
    };
  });

  app.post('/conversas/:id/mensagens', {
    preHandler: app.requireActive,
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  }, async (req) => {
    const m = await loadMatch(db, req.params.id, req.user.id);
    if (m.closed_at) fail(409, 'Esta conversa foi encerrada.');
    const text = String(req.body?.texto || '').trim();
    if (!text) fail(400, 'Mensagem vazia.');
    if (text.length > 2000) fail(400, 'Mensagem longa demais (máximo 2000 caracteres).');
    const warnings = detectWarnings(text);
    const { rows: [msg] } = await db.query(
      'INSERT INTO messages (match_id, sender_id, body, warnings) VALUES ($1,$2,$3,$4) RETURNING *',
      [m.id, req.user.id, text, warnings]);
    app.hub.send(m.other, { tipo: 'mensagem', conversa: m.id, mensagem: toClient(msg, m.other) });
    if (warnings.includes('dinheiro') || warnings.includes('investimento')) await checkScamPattern(db, req.user.id);
    return toClient(msg, req.user.id);
  });

  // Encerrar libera espaço no limite de conversas e apaga a conversa dos dois lados.
  app.post('/conversas/:id/encerrar', { preHandler: app.requireActive }, async (req) => {
    const m = await loadMatch(db, req.params.id, req.user.id);
    if (m.closed_at) return { ok: true };
    const msg = req.body?.mensagem ? String(req.body.mensagem).trim().slice(0, 300) : null;
    await closeMatch(app, m, req.user.id, msg);
    return { ok: true };
  });

  // Tempo real: o navegador abre um WebSocket e recebe mensagens, curtidas e matches
  app.get('/ao-vivo', { websocket: true }, async (socket, req) => {
    const token = req.cookies?.[SESSION_COOKIE];
    const { rows: [s] } = token
      ? await db.query('SELECT user_id FROM sessions WHERE token_hash = $1 AND expires_at > now()', [sha256(token)])
      : { rows: [] };
    if (!s) { socket.close(4401, 'login'); return; }
    app.hub.add(s.user_id, socket);
  });
}
