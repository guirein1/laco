// SPDX-License-Identifier: AGPL-3.0-or-later
// Moderação: fila de denúncias e recursos. Toda decisão tem motivo registrado.
import { sendMail } from '../mail.js';
import { deletePhoto } from '../storage.js';
import { logDecision } from '../moderation.js';
import { photoUrl, refreshOnboarded } from '../profiles.js';
import { fail, uuid } from '../util.js';
import { closeMatch } from './chat.js';
import { REPORT_REASONS } from './safety.js';

const STATUSES = ['aberta', 'arquivada', 'suspensao', 'conteudo_removido'];
// ação -> status final da denúncia
export const ACTIONS = { arquivar: 'arquivada', remover_foto: 'conteudo_removido', suspender: 'suspensao' };
const PRIORITY_NAMES = { 1: 'Urgente', 2: 'Alta', 3: 'Normal' };

export default async function adminRoutes(app) {
  const db = app.db;
  const guard = [app.requireUser, app.requireAdmin];

  // Fila: urgentes primeiro, depois o prazo que vence antes.
  app.get('/moderacao/denuncias', { preHandler: guard }, async (req) => {
    const status = STATUSES.includes(req.query.status) ? req.query.status : 'aberta';
    const { rows } = await db.query(
      `SELECT r.*, ru.display_name AS reporter_name, du.display_name AS reported_name, du.status AS reported_status,
         p.filename AS photo_file, p.review AS photo_review, p.nsfw_score,
         (SELECT count(*)::int FROM reports x WHERE x.reported_id = r.reported_id) AS total_contra
       FROM reports r
       LEFT JOIN users ru ON ru.id = r.reporter_id
       LEFT JOIN users du ON du.id = r.reported_id
       LEFT JOIN photos p ON p.id = r.photo_id
       WHERE r.status = $1
       ORDER BY ${status === 'aberta' ? 'r.priority, r.due_at' : 'r.resolved_at DESC'}
       LIMIT 200`, [status]);
    const now = Date.now();
    return rows.map((r) => ({
      id: r.id,
      motivo: REPORT_REASONS[r.reason],
      origem: r.source,
      prioridade: r.priority,
      prioridade_nome: PRIORITY_NAMES[r.priority],
      prazo: r.due_at,
      atrasada: r.status === 'aberta' && r.due_at.getTime() < now,
      detalhes: r.details,
      evidencias: r.evidence,
      foto: r.photo_file ? { url: photoUrl(r.photo_file), em_analise: r.photo_review === 'em_analise', nudez: r.nsfw_score } : null,
      criada_em: r.created_at,
      quem_denunciou: r.source === 'automatica' ? 'Detecção automática' : r.reporter_name,
      denunciado: { id: r.reported_id, nome: r.reported_name, status: r.reported_status, denuncias_contra: r.total_contra },
      status: r.status,
      decisao: r.resolution,
      decidida_em: r.resolved_at,
    }));
  });

  app.post('/moderacao/denuncias/:id', { preHandler: guard }, async (req) => {
    const id = uuid(req.params.id, 'Denúncia');
    const action = req.body?.acao;
    const reason = String(req.body?.motivo || '').trim();
    if (!ACTIONS[action]) fail(400, 'Ação inválida.');
    if (reason.length < 5) fail(400, 'Informe o motivo da decisão. Ele é mostrado para a pessoa.');
    const { rows: [r] } = await db.query('SELECT * FROM reports WHERE id = $1', [id]);
    if (!r) fail(404, 'Denúncia não encontrada.');
    if (action === 'remover_foto' && !r.photo_id) fail(400, 'Esta denúncia não tem foto.');
    if (!(await applyDecision(app, r, action, reason, req.user.id))) fail(409, 'Esta denúncia já foi decidida.');
    return { ok: true };
  });

  // Registro de decisões (automáticas e humanas). ?pessoa= filtra por conta.
  app.get('/moderacao/registro', { preHandler: guard }, async (req) => {
    const target = req.query.pessoa ? uuid(req.query.pessoa, 'Conta') : null;
    const { rows } = await db.query(
      `SELECT l.*, a.display_name AS actor_name, a.email AS actor_email, t.display_name AS target_name
       FROM moderation_log l
       LEFT JOIN users a ON a.id = l.actor_id
       LEFT JOIN users t ON t.id = l.target_id
       WHERE $1::uuid IS NULL OR l.target_id = $1
       ORDER BY l.id DESC LIMIT 200`, [target]);
    return rows.map((l) => ({
      em: l.created_at,
      quem: l.actor_id ? (l.actor_name || l.actor_email) : (l.data?.dupla ? 'Dupla checagem' : 'Sistema'),
      acao: l.action,
      pessoa: l.target_id ? { id: l.target_id, nome: l.target_name } : null,
      denuncia: l.report_id,
      motivo: l.reason,
      dados: l.data,
    }));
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
      // quem votou pela suspensão revertida errou: conta contra a precisão
      await db.query(
        `UPDATE mod_assignments a SET correct = false FROM reports r
         WHERE a.report_id = r.id AND r.reported_id = $1 AND r.status = 'suspensao' AND a.vote = 'suspender'`, [id]);
    } else {
      await db.query(`UPDATE users SET suspended_reason = suspended_reason || ' | Recurso negado: ' || $2, appeal_text = NULL, appeal_at = NULL WHERE id = $1`, [id, reason]);
    }
    await logDecision(db, { actor: req.user.id, action: `recurso_${action}`, target: id, reason });
    return { ok: true };
  });
}

// Aplica a decisão sobre uma denúncia (gestor direto ou dupla checagem). false = já estava decidida.
// actor nulo = decisão da dupla checagem (os votos ficam em data).
export async function applyDecision(app, r, action, reason, actor, data = {}) {
  const db = app.db;
  const id = r.id;
  // Só a primeira decisão vale: duas pessoas da moderação não decidem o mesmo caso.
  const upd = await db.query(
    `UPDATE reports SET status = $2, resolution = $3, resolved_by = $4, resolved_at = now() WHERE id = $1 AND status = 'aberta'`,
    [id, ACTIONS[action], reason, actor]);
  if (!upd.rowCount) return false;

  if (r.photo_id) {
    if (action === 'arquivar') await db.query(`UPDATE photos SET review = 'ok' WHERE id = $1`, [r.photo_id]);
    else {
      const { rows: [p] } = await db.query('DELETE FROM photos WHERE id = $1 RETURNING filename', [r.photo_id]);
      if (p) await deletePhoto(p.filename);
    }
    if (r.reported_id) await refreshOnboarded(db, r.reported_id);
    if (action === 'remover_foto' && r.reported_id) await notifyPhotoRemoved(app, r.reported_id, reason);
  }
  if (action === 'suspender' && r.reported_id) {
    await db.query(`UPDATE users SET status = 'suspended', suspended_reason = $2, appeal_text = NULL, appeal_at = NULL WHERE id = $1`,
      [r.reported_id, reason]);
    const { rows } = await db.query('SELECT * FROM matches WHERE closed_at IS NULL AND (user_a = $1 OR user_b = $1)', [r.reported_id]);
    for (const m of rows) await closeMatch(app, m, r.reported_id, null);
    app.hub.closeUser(r.reported_id);
  }
  await logDecision(db, {
    actor, action: `denuncia_${action}`, target: r.reported_id, report: id, reason,
    data: { motivo_denuncia: r.reason, origem: r.source, prioridade: r.priority, no_prazo: r.due_at.getTime() >= Date.now(), ...data },
  });
  return true;
}

// Quem teve a foto removida fica sabendo e vê o motivo: aviso no app, em tempo real e por e-mail.
async function notifyPhotoRemoved(app, userId, reason) {
  const { rows: [u] } = await app.db.query('SELECT email, onboarded FROM users WHERE id = $1', [userId]);
  if (!u) return;
  const body = `A moderação removeu uma das suas fotos. Motivo: ${reason}`
    + (u.onboarded ? '' : ' Seu perfil fica fora das sugestões até você enviar outra foto.');
  const { rows: [n] } = await app.db.query(
    `INSERT INTO notices (user_id, kind, body) VALUES ($1, 'foto_removida', $2) RETURNING id, kind, body, created_at`, [userId, body]);
  app.hub.send(userId, { tipo: 'aviso', aviso: { id: n.id, tipo: n.kind, texto: n.body, em: n.created_at } });
  await sendMail({ to: u.email, subject: 'Laço: uma foto sua foi removida', text: `${body}\n\nAbra o app para ver o seu perfil.` })
    .catch((err) => app.log.error(err, 'Falha ao avisar por e-mail'));
}
