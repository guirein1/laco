// SPDX-License-Identifier: AGPL-3.0-or-later
// Bloqueio e denúncia: gratuitos, em poucos toques, sempre disponíveis.
import { fail, uuid } from '../util.js';
import { openReport, PRIORITY_HOURS, priorityFor } from '../moderation.js';
import { closeMatch } from './chat.js';

export const REPORT_REASONS = {
  golpe: 'Golpe ou pedido de dinheiro',
  assedio: 'Assédio ou mensagens ofensivas',
  perfil_falso: 'Perfil falso',
  menor_de_idade: 'Parece menor de idade',
  violencia: 'Ameaça ou violência',
  conteudo_sexual: 'Conteúdo sexual sem consentimento',
  nudez_foto: 'Nudez nas fotos do perfil',
  outro: 'Outro motivo',
};

async function block(app, me, other) {
  await app.db.query('INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [me, other]);
  const { rows } = await app.db.query(
    `SELECT * FROM matches WHERE closed_at IS NULL AND ((user_a = $1 AND user_b = $2) OR (user_a = $2 AND user_b = $1))`, [me, other]);
  for (const m of rows) await closeMatch(app, m, me, null);
}

export default async function safetyRoutes(app) {
  const db = app.db;

  app.get('/denuncia/motivos', async () => REPORT_REASONS);

  app.post('/bloquear', { preHandler: app.requireUser }, async (req) => {
    const other = uuid(req.body?.usuario, 'Perfil');
    if (other === req.user.id) fail(400, 'Perfil inválido.');
    await block(app, req.user.id, other);
    return { ok: true };
  });

  app.post('/denunciar', {
    preHandler: app.requireUser,
    config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
  }, async (req) => {
    const b = req.body || {};
    const other = uuid(b.usuario, 'Perfil');
    if (other === req.user.id) fail(400, 'Perfil inválido.');
    if (!REPORT_REASONS[b.motivo]) fail(400, 'Escolha um motivo.');
    const exists = await db.query('SELECT 1 FROM users WHERE id = $1', [other]);
    if (!exists.rowCount) fail(404, 'Perfil não encontrado.');

    // Anexa as mensagens da conversa entre os dois (as escolhidas, ou as últimas 30)
    let evidence = [];
    const { rows: [m] } = await db.query(
      `SELECT id FROM matches WHERE (user_a = $1 AND user_b = $2) OR (user_a = $2 AND user_b = $1)`, [req.user.id, other]);
    if (m && b.anexar_mensagens !== false) {
      const ids = Array.isArray(b.mensagens) ? b.mensagens.filter((x) => typeof x === 'string').slice(0, 100) : null;
      const { rows } = ids && ids.length
        ? await db.query('SELECT sender_id, body, warnings, created_at FROM messages WHERE match_id = $1 AND id::text = ANY($2) ORDER BY created_at', [m.id, ids])
        : await db.query('SELECT sender_id, body, warnings, created_at FROM (SELECT * FROM messages WHERE match_id = $1 ORDER BY created_at DESC LIMIT 30) x ORDER BY created_at', [m.id]);
      evidence = rows.map((r) => ({ de: r.sender_id === other ? 'denunciado' : 'quem_denunciou', texto: r.body, em: r.created_at, alertas: r.warnings }));
    }
    const id = await openReport(db, {
      reporter: req.user.id, reported: other, reason: b.motivo,
      details: b.detalhes ? String(b.detalhes).slice(0, 2000) : null, evidence,
    });
    if (b.bloquear !== false) await block(app, req.user.id, other);
    const hours = PRIORITY_HOURS[priorityFor(b.motivo)];
    return { ok: true, denuncia: id, mensagens_anexadas: evidence.length, prazo: `A moderação responde em até ${hours} horas.` };
  });
}
