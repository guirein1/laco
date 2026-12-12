// SPDX-License-Identifier: AGPL-3.0-or-later
// Dupla checagem cega da moderação comunitária (docs/POTE_MODERACAO.md).
// Ninguém escolhe caso: o servidor sorteia. Cada denúncia vai para dois moderadores que não veem o voto
// um do outro; se concordam, a decisão vale; se discordam (ou alguém escala), um de nível 3 desempata.
// Casos de gabarito, já decididos, entram sem aviso e medem a precisão. Concordar com o par não conta como acerto.
import { config } from './config.js';
import { logDecision, priorityFor } from './moderation.js';
import { photoUrl } from './profiles.js';
import { modLevel } from './routes/moderators.js';
import { applyDecision } from './routes/admin.js';
import { REPORT_REASONS } from './routes/safety.js';
import { fail, today } from './util.js';

// Nível mínimo por motivo: aprendiz só vê spam e perfil falso; menor de idade só confiança máxima.
export const MIN_LEVEL = { outro: 1, perfil_falso: 1, golpe: 2, assedio: 2, nudez_foto: 2, conteudo_sexual: 2, violencia: 2, menor_de_idade: 3 };
export const VOTES = ['arquivar', 'remover_foto', 'suspender', 'escalar', 'impedido'];
const DECISIONS = ['arquivar', 'remover_foto', 'suspender'];
const STATUS_TO_ANSWER = { arquivada: 'arquivar', conteudo_removido: 'remover_foto', suspensao: 'suspender' };

const reasonsFor = (level) => Object.keys(MIN_LEVEL).filter((r) => MIN_LEVEL[r] <= level);
// Casos que pesam mais para quem vê: têm limite diário próprio.
export const HEAVY = ['nudez_foto', 'conteudo_sexual', 'violencia'];

// Uso dos últimos 7 dias e se a fila deve parar agora. O tempo de um caso vai de receber a votar (até o prazo).
// Nenhum limite pode ser furado: casos além dele não são entregues, então não existe como ganhar mais trabalhando mais.
export async function usage(db, userId, now = new Date()) {
  const L = config.community.limits;
  const { rows } = await db.query(
    `SELECT a.assigned_at, a.voted_at, coalesce(r.reason, g.reason) AS reason FROM mod_assignments a
     LEFT JOIN reports r ON r.id = a.report_id LEFT JOIN mod_gold g ON g.id = a.gold_id
     WHERE a.moderator_id = $1 AND a.voted_at IS NOT NULL AND a.vote <> 'impedido' AND a.voted_at > $2
     ORDER BY a.assigned_at DESC`, [userId, new Date(now - 7 * 86400e3)]);
  const min = (x) => Math.min(x.voted_at - x.assigned_at, config.community.assignmentMinutes * 60e3) / 60e3;
  const day = today(now);
  const todayRows = rows.filter((x) => today(x.voted_at) === day);
  const u = {
    hoje_min: Math.round(todayRows.reduce((t, x) => t + min(x), 0)),
    hoje_casos: todayRows.length,
    pesados_hoje: todayRows.filter((x) => HEAVY.includes(x.reason)).length,
    semana_min: Math.round(rows.reduce((t, x) => t + min(x), 0)),
    dias_semana: new Set(rows.map((x) => today(x.voted_at))).size,
    sessao_min: 0,
    limites: L,
  };
  // Sessão: casos seguidos sem uma pausa do tamanho mínimo entre eles
  let last = now;
  for (const x of rows) {
    if (last - x.voted_at >= L.breakMinutes * 60e3) break;
    u.sessao_min += min(x);
    last = x.assigned_at;
  }
  u.sessao_min = Math.round(u.sessao_min);
  const workedToday = todayRows.length > 0;
  let stop = null;
  if (u.hoje_min >= L.dayMinutes || u.hoje_casos >= L.dayCases) stop = { motivo: 'Você chegou ao limite de hoje. Obrigado! Volte amanhã.' };
  else if (u.semana_min >= L.weekMinutes) stop = { motivo: 'Você chegou ao limite de horas da semana. Descanse um pouco.' };
  else if (!workedToday && u.dias_semana >= L.weekDays) stop = { motivo: `Você já moderou ${L.weekDays} dias nesta semana. Descanse hoje.` };
  else if (u.sessao_min >= L.sessionMinutes) {
    stop = { motivo: `Hora da pausa: ${L.breakMinutes} minutos longe da tela.`, ate: new Date(rows[0].voted_at.getTime() + L.breakMinutes * 60e3) };
  }
  return { ...u, parar: stop };
}

// Mesma cara para caso real, desempate e gabarito: quem modera não sabe qual é qual (só o treino é avisado).
async function view(db, a) {
  const { rows: [c] } = a.gold_id
    ? await db.query('SELECT reason, details, evidence, NULL AS photo_file FROM mod_gold WHERE id = $1', [a.gold_id])
    : await db.query(
      'SELECT r.reason, r.details, r.evidence, p.filename AS photo_file FROM reports r LEFT JOIN photos p ON p.id = r.photo_id WHERE r.id = $1',
      [a.report_id]);
  return {
    id: a.id,
    treino: a.role === 'treino',
    motivo: REPORT_REASONS[c.reason],
    prioridade: priorityFor(c.reason),
    detalhes: c.details,
    evidencias: c.evidence,
    foto: c.photo_file ? { url: photoUrl(c.photo_file) } : null,
    prazo: a.due_at,
  };
}

async function assign(db, moderator, role, { report = null, gold = null }) {
  const { rows: [a] } = await db.query(
    `INSERT INTO mod_assignments (moderator_id, report_id, gold_id, role, due_at)
     VALUES ($1,$2,$3,$4, now() + make_interval(mins => $5)) RETURNING *`,
    [moderator, report, gold, role, config.community.assignmentMinutes]);
  return a;
}

async function pickGold(db, me, role, reasons) {
  const { rows: [g] } = await db.query(
    `SELECT id FROM mod_gold g WHERE active AND g.reason = ANY($3) AND NOT EXISTS (
       SELECT 1 FROM mod_assignments a WHERE a.gold_id = g.id AND a.moderator_id = $1
         AND (a.role = $2 OR a.assigned_at > now() - interval '90 days'))
     ORDER BY random() LIMIT 1`, [me, role, reasons]);
  return g?.id;
}

// Filtro de conflito de interesse: a pessoa denunciada não pode ser da cidade de quem modera,
// nem ter curtido, dado match, denunciado ou sido denunciada por quem modera.
const NO_CONFLICT = `
  r.reported_id IS NOT NULL AND r.reported_id <> $1 AND r.reporter_id IS DISTINCT FROM $1
  AND NOT EXISTS (SELECT 1 FROM users t, users m WHERE t.id = r.reported_id AND m.id = $1
                  AND t.city IS NOT NULL AND lower(trim(t.city)) = lower(trim(m.city)))
  AND NOT EXISTS (SELECT 1 FROM likes l WHERE (l.from_id = $1 AND l.to_id = r.reported_id) OR (l.from_id = r.reported_id AND l.to_id = $1))
  AND NOT EXISTS (SELECT 1 FROM matches x WHERE (x.user_a = $1 AND x.user_b = r.reported_id) OR (x.user_b = $1 AND x.user_a = r.reported_id))
  AND NOT EXISTS (SELECT 1 FROM reports x WHERE (x.reporter_id = $1 AND x.reported_id = r.reported_id) OR (x.reporter_id = r.reported_id AND x.reported_id = $1))
  AND NOT EXISTS (SELECT 1 FROM mod_assignments a WHERE a.report_id = r.id AND a.moderator_id = $1)`;

// Próximo caso de quem modera (ou o que já está aberto). null = nada para fazer agora.
export async function nextCase(app, user) {
  const db = app.db;
  const me = user.id;
  const level = modLevel(user);
  await db.query('DELETE FROM mod_assignments WHERE moderator_id = $1 AND voted_at IS NULL AND due_at < now()', [me]);
  const { rows: [open] } = await db.query('SELECT * FROM mod_assignments WHERE moderator_id = $1 AND voted_at IS NULL', [me]);
  if (open) return view(db, open);
  if (user.mod_paused_at) return { parar: { motivo: 'Sua moderação está pausada. Volte quando quiser.' } };
  const use = await usage(db, me);
  if (use.parar) return { parar: use.parar };
  const reasons = reasonsFor(level).filter((r) => use.pesados_hoje < config.community.limits.heavyCases || !HEAVY.includes(r));

  // Treino: só gabarito até acertar o mínimo. Sem gabarito cadastrado, não há como treinar.
  if (!user.mod_trained_at && !user.is_admin) {
    const g = await pickGold(db, me, 'treino', Object.keys(MIN_LEVEL));
    if (g) return view(db, await assign(db, me, 'treino', { gold: g }));
    const { rows: [n] } = await db.query('SELECT count(*)::int AS n FROM mod_gold WHERE active');
    if (n.n > 0) return null;
    await db.query('UPDATE users SET mod_trained_at = now() WHERE id = $1', [me]);
  }

  if (Math.random() < config.community.goldRate) {
    const g = await pickGold(db, me, 'gabarito', reasons);
    if (g) return view(db, await assign(db, me, 'gabarito', { gold: g }));
  }

  if (level >= 3) {
    const { rows: [r] } = await db.query(
      `SELECT r.id FROM reports r
       WHERE r.status = 'aberta' AND r.community_state = 'desempate' AND r.reason = ANY($2) AND ${NO_CONFLICT}
         AND NOT EXISTS (SELECT 1 FROM mod_assignments a WHERE a.report_id = r.id AND a.role = 'desempate' AND a.vote IS DISTINCT FROM 'impedido')
       ORDER BY r.priority, r.due_at LIMIT 1`, [me, reasons]);
    if (r) return view(db, await assign(db, me, 'desempate', { report: r.id }));
  }

  // Par: no máximo dois votos válidos; aprendiz só faz par com nível 2+;
  // o mesmo par não se repete mais de 3 vezes por semana. Sorteio entre os 5 mais urgentes.
  const { rows } = await db.query(
    `SELECT r.id FROM reports r
     WHERE r.status = 'aberta' AND r.community_state = 'par' AND r.reason = ANY($2) AND ${NO_CONFLICT}
       AND (SELECT count(*) FROM mod_assignments a WHERE a.report_id = r.id AND a.role = 'par' AND a.vote IS DISTINCT FROM 'impedido') < 2
       AND NOT EXISTS (
         SELECT 1 FROM mod_assignments a JOIN users o ON o.id = a.moderator_id
         WHERE a.report_id = r.id AND a.role = 'par' AND a.vote IS DISTINCT FROM 'impedido'
           AND (($3 < 2 AND o.mod_level < 2 AND NOT o.is_admin)
             OR (SELECT count(*) FROM mod_assignments x JOIN mod_assignments y ON y.report_id = x.report_id
                 WHERE x.moderator_id = $1 AND y.moderator_id = o.id AND x.role = 'par' AND y.role = 'par'
                   AND x.vote IS DISTINCT FROM 'impedido' AND y.vote IS DISTINCT FROM 'impedido'
                   AND x.assigned_at > now() - interval '7 days') >= 3))
     ORDER BY r.priority, r.due_at LIMIT 5`, [me, reasons, level]);
  if (!rows.length) return null;
  const r = rows[Math.floor(Math.random() * rows.length)];
  return view(db, await assign(db, me, 'par', { report: r.id }));
}

// Precisão: acertos em gabarito e decisões mantidas em recurso. Volume: votos válidos fora do treino.
export async function modStats(db, userId, since = null) {
  const { rows: [s] } = await db.query(
    `SELECT count(*) FILTER (WHERE vote <> 'impedido')::int AS volume,
            count(correct)::int AS julgados,
            count(*) FILTER (WHERE correct)::int AS acertos
     FROM mod_assignments
     WHERE moderator_id = $1 AND voted_at IS NOT NULL AND role <> 'treino' AND ($2::timestamptz IS NULL OR voted_at >= $2)`,
    [userId, since]);
  return { ...s, precisao: s.julgados ? s.acertos / s.julgados : null };
}

async function maybePromote(db, user) {
  if (user.is_admin || user.mod_level !== 1) return;
  const s = await modStats(db, user.id);
  const c = config.community;
  if (s.volume >= c.promotionCases && s.julgados >= 20 && s.precisao >= c.promotionPrecision) {
    await db.query('UPDATE users SET mod_level = 2 WHERE id = $1 AND mod_level = 1', [user.id]);
    await logDecision(db, { action: 'moderador_nivel', target: user.id, reason: 'Promoção automática por volume e precisão.', data: { de: 1, para: 2, ...s } });
  }
}

async function finishTraining(db, user) {
  const { rows: [t] } = await db.query(
    `SELECT count(*)::int AS feitos, count(*) FILTER (WHERE correct)::int AS acertos FROM mod_assignments
     WHERE moderator_id = $1 AND role = 'treino' AND voted_at IS NOT NULL`, [user.id]);
  const { rows: [g] } = await db.query('SELECT count(*)::int AS n FROM mod_gold WHERE active');
  const needed = Math.min(config.community.trainingCases, g.n);
  const out = { feitos: t.feitos, necessarios: needed };
  if (t.feitos < needed) return out;
  if (t.acertos / t.feitos >= config.community.trainingPrecision) {
    await db.query('UPDATE users SET mod_trained_at = now() WHERE id = $1', [user.id]);
    return { ...out, aprovado: true };
  }
  // Reprovou: o treino recomeça do zero.
  await db.query(`DELETE FROM mod_assignments WHERE moderator_id = $1 AND role = 'treino'`, [user.id]);
  return { ...out, aprovado: false, acertos: t.acertos };
}

export async function castVote(app, user, assignmentId, vote, reason) {
  const db = app.db;
  const { rows: [a] } = await db.query(
    'SELECT * FROM mod_assignments WHERE id = $1 AND moderator_id = $2 AND voted_at IS NULL', [assignmentId, user.id]);
  if (!a) fail(404, 'Caso não encontrado. Peça o próximo.');
  if (a.due_at < new Date()) fail(410, 'O prazo deste caso passou. Peça o próximo.');
  if (!VOTES.includes(vote)) fail(400, 'Voto inválido.');
  if (DECISIONS.includes(vote) && reason.length < 5) fail(400, 'Informe o motivo. Ele é mostrado para a pessoa.');

  const report = a.report_id ? (await db.query('SELECT * FROM reports WHERE id = $1', [a.report_id])).rows[0] : null;
  if (vote === 'remover_foto' && !report?.photo_id) fail(400, 'Este caso não tem foto.');
  if (report && report.status !== 'aberta') {
    await db.query('DELETE FROM mod_assignments WHERE id = $1', [a.id]);
    fail(409, 'Este caso já foi decidido. Peça o próximo.');
  }

  let correct = null;
  if (a.gold_id && vote !== 'impedido') {
    const { rows: [g] } = await db.query('SELECT answer FROM mod_gold WHERE id = $1', [a.gold_id]);
    correct = vote === g.answer;
  }
  await db.query('UPDATE mod_assignments SET vote = $2, reason = $3, voted_at = now(), correct = $4 WHERE id = $1',
    [a.id, vote, reason || null, correct]);

  if (a.role === 'treino') return { ok: true, treino: await finishTraining(db, user) };
  if (report && vote !== 'impedido') await resolve(app, report, { ...a, vote, reason });
  await maybePromote(db, user);
  // Depois de ameaça, violência ou menor de idade, sugere uma pausa (não obriga).
  return { ok: true, pausa_sugerida: report?.priority === 1 && vote !== 'impedido' };
}

async function resolve(app, report, a) {
  const db = app.db;
  if (a.role === 'desempate') {
    if (DECISIONS.includes(a.vote) && !(a.vote === 'remover_foto' && !report.photo_id)) {
      await applyDecision(app, report, a.vote, a.reason, null, { dupla: true, desempate: true, moderador: a.moderator_id });
    }
    return;
  }
  const { rows: votes } = await db.query(
    `SELECT moderator_id, vote, reason FROM mod_assignments
     WHERE report_id = $1 AND role = 'par' AND voted_at IS NOT NULL AND vote <> 'impedido' ORDER BY voted_at`, [report.id]);
  if (votes.some((v) => v.vote === 'escalar') || (votes.length === 2 && votes[0].vote !== votes[1].vote)) {
    await db.query(`UPDATE reports SET community_state = 'desempate' WHERE id = $1`, [report.id]);
    return;
  }
  if (votes.length === 2) {
    await applyDecision(app, report, votes[0].vote, votes[0].reason, null, { dupla: true, moderadores: votes.map((v) => v.moderator_id) });
  }
}

// Caso já decidido vira gabarito (cópia sem nomes). Casos com foto ficam de fora: a foto removida é apagada.
export async function createGold(db, actor, reportId) {
  const { rows: [r] } = await db.query('SELECT * FROM reports WHERE id = $1', [reportId]);
  if (!r) fail(404, 'Denúncia não encontrada.');
  const answer = STATUS_TO_ANSWER[r.status];
  if (!answer) fail(400, 'Só casos já decididos viram gabarito.');
  if (r.photo_id || r.reason === 'nudez_foto' || answer === 'remover_foto') fail(400, 'Casos com foto ainda não viram gabarito.');
  const { rows: [g] } = await db.query(
    `INSERT INTO mod_gold (created_by, source_report, reason, details, evidence, answer) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [actor, r.id, r.reason, r.details, JSON.stringify(r.evidence), answer]);
  return g.id;
}
