// SPDX-License-Identifier: AGPL-3.0-or-later
// Moderação: fila de denúncias e recursos. Toda decisão tem motivo registrado.
import { fail, uuid } from '../util.js';
import { closeMatch } from './chat.js';
import { REPORT_REASONS } from './safety.js';

export default async function adminRoutes(app) {
  const db = app.db;
  const guard = [app.requireUser, app.requireAdmin];

  app.get('/moderacao/denuncias', { preHandler: guard }, async (req) => {
    const status = ['aberta', 'arquivada', 'suspensao'].includes(req.query.status) ? req.query.status : 'aberta';
    const { rows } = await db.query(
      `SELECT r.*, ru.display_name AS reporter_name, du.display_name AS reported_name, du.status AS reported_status,
         (SELECT count(*)::int FROM reports x WHERE x.reported_id = r.reported_id) AS total_contra
       FROM reports r
       LEFT JOIN users ru ON ru.id = r.reporter_id
       LEFT JOIN users du ON du.id = r.reported_id
       WHERE r.status = $1 ORDER BY
         (r.reason IN ('violencia','menor_de_idade','golpe')) DESC, r.created_at ASC
       LIMIT 200`, [status]);
    return rows.map((r) => ({
      id: r.id,
      motivo: REPORT_REASONS[r.reason],
      prioridade: ['violencia', 'menor_de_idade', 'golpe'].includes(r.reason),
      detalhes: r.details,
      evidencias: r.evidence,
      criada_em: r.created_at,
      quem_denunciou: r.reporter_name,
      denunciado: { id: r.reported_id, nome: r.reported_name, status: r.reported_status, denuncias_contra: r.total_contra },
      status: r.status,
      decisao: r.resolution,
    }));
  });

  app.post('/moderacao/denuncias/:id', { preHandler: guard }, async (req) => {
    const id = uuid(req.params.id, 'Denúncia');
    const action = req.body?.acao;
    const reason = String(req.body?.motivo || '').trim();
    if (!['arquivar', 'suspender'].includes(action)) fail(400, 'Ação inválida.');
    if (reason.length < 5) fail(400, 'Informe o motivo da decisão. Ele é mostrado para a pessoa.');
    const { rows: [r] } = await db.query('SELECT * FROM reports WHERE id = $1', [id]);
    if (!r) fail(404, 'Denúncia não encontrada.');
    await db.query(
      `UPDATE reports SET status = $2, resolution = $3, resolved_by = $4, resolved_at = now() WHERE id = $1`,
      [id, action === 'suspender' ? 'suspensao' : 'arquivada', reason, req.user.id]);
    if (action === 'suspender' && r.reported_id) {
      await db.query(`UPDATE users SET status = 'suspended', suspended_reason = $2, appeal_text = NULL, appeal_at = NULL WHERE id = $1`,
        [r.reported_id, reason]);
      const { rows } = await db.query('SELECT * FROM matches WHERE closed_at IS NULL AND (user_a = $1 OR user_b = $1)', [r.reported_id]);
      for (const m of rows) await closeMatch(app, m, r.reported_id, null);
      app.hub.closeUser(r.reported_id);
    }
    return { ok: true };
  });

  app.get('/moderacao/recursos', { preHandler: guard }, async () => {
    const { rows } = await db.query(
      `SELECT id, display_name, email, suspended_reason, appeal_text, appeal_at FROM users
       WHERE status = 'suspended' AND appeal_at IS NOT NULL ORDER BY appeal_at`);
    return rows.map((u) => ({ id: u.id, nome: u.display_name, email: u.email, motivo: u.suspended_reason, recurso: u.appeal_text, em: u.appeal_at }));
  });

  app.post('/moderacao/recursos/:id', { preHandler: guard }, async (req) => {
    const id = uuid(req.params.id, 'Conta');
    const action = req.body?.acao;
    const reason = String(req.body?.motivo || '').trim();
    if (!['aceitar', 'negar'].includes(action)) fail(400, 'Ação inválida.');
    if (reason.length < 5) fail(400, 'Informe o motivo da decisão.');
    const { rows: [u] } = await db.query(`SELECT id FROM users WHERE id = $1 AND status = 'suspended'`, [id]);
    if (!u) fail(404, 'Conta não encontrada.');
    if (action === 'aceitar') {
      await db.query(`UPDATE users SET status = 'active', suspended_reason = NULL, appeal_text = NULL, appeal_at = NULL WHERE id = $1`, [id]);
    } else {
      await db.query(`UPDATE users SET suspended_reason = suspended_reason || ' | Recurso negado: ' || $2, appeal_text = NULL, appeal_at = NULL WHERE id = $1`, [id, reason]);
    }
    return { ok: true };
  });
}
