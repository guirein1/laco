// SPDX-License-Identifier: AGPL-3.0-or-later
// Plano de encontro: combinar local e horário dentro do match, contar para alguém
// de confiança (link sem conta, para mandar pelo WhatsApp), check-in durante e
// depois do encontro com alerta ao contato, e "nos encontramos?" no fim.
import { config } from '../config.js';
import { sendMail } from '../mail.js';
import { fail, newToken, sha256, uuid } from '../util.js';
import { REPORT_REASONS } from './safety.js';

// Publicados em GET /api/instancia/encontro, para quem usa saber exatamente o que acontece.
export const SAFETY = {
  pergunta_tudo_bem_apos_inicio_min: 60,
  tolerancia_para_responder_min: 30,
  duracao_padrao_h: 3,
  duracao_max_h: 12,
  link_vale_apos_volta_h: 24,
  apagar_apos_volta_dias: 7,
  apagar_com_alerta_apos_dias: 30,
  apagar_plano_apos_dias: 30,
  apagar_feedback_apos_dias: 180,
  furos_para_moderacao: 3,
  janela_furos_dias: 90,
};

const MIN = 60 * 1000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALERT_TEXT = {
  pediu_ajuda: 'pediu ajuda pelo app',
  sem_resposta_durante: 'não respondeu se estava tudo bem durante o encontro',
  sem_resposta_depois: 'não confirmou que chegou bem depois do encontro',
};

const when = (d) => new Intl.DateTimeFormat('pt-BR', {
  timeZone: config.timezone, weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
}).format(new Date(d));
const shareLink = (token) => `${config.publicUrl}/plano.html#${token}`;
const appLink = (matchId) => `${config.publicUrl}/#/${matchId ? `encontro/${matchId}` : 'conversas'}`;

function parseWhen(v, what) {
  const d = new Date(v ?? '');
  if (!v || Number.isNaN(d.getTime())) fail(400, `${what} inválido.`);
  return d;
}

// Membro do match, mesmo que a conversa já tenha sido encerrada (o check-in não pode parar por isso)
async function loadMatch(db, id, userId) {
  const { rows: [m] } = await db.query(
    `SELECT m.*, u.display_name AS other_name FROM matches m
     JOIN users u ON u.id = CASE WHEN m.user_a = $2 THEN m.user_b ELSE m.user_a END
     WHERE m.id = $1 AND (m.user_a = $2 OR m.user_b = $2)`, [uuid(id, 'Conversa'), userId]);
  if (!m) fail(404, 'Conversa não encontrada.');
  m.other = m.user_a === userId ? m.user_b : m.user_a;
  return m;
}

const loadPlan = async (db, matchId) => (await db.query('SELECT * FROM date_plans WHERE match_id = $1', [matchId])).rows[0];

function pendingQuestion(s) {
  if (s.checkout_at) return null;
  if (s.asked_checkout_at) return 'chegou_bem';
  if (s.asked_checkin_at && !s.checkin_at) return 'tudo_bem';
  return null;
}

const safetyView = (s) => ({
  id: s.id,
  contato: s.contact_name,
  contato_email: s.contact_email,
  com: s.other_name,
  local: s.place,
  inicio: s.starts_at,
  volta_ate: s.ends_at,
  tudo_bem_em: s.checkin_at,
  chegou_em: s.checkout_at,
  alerta_em: s.alert_at,
  alerta: s.alert_reason && ALERT_TEXT[s.alert_reason],
  pergunta: pendingQuestion(s),
  conversa: s.match_id,
});

async function view(db, m, me, now = new Date()) {
  const p = await loadPlan(db, m.id);
  const { rows: safety } = await db.query(
    'SELECT * FROM date_safety WHERE match_id = $1 AND stopped_at IS NULL', [m.id]);
  const { rows: fb } = await db.query('SELECT user_id, met, felt_safe FROM date_feedback WHERE match_id = $1', [m.id]);
  const mine = safety.find((s) => s.user_id === me);
  const myFb = fb.find((f) => f.user_id === me);
  return {
    com: m.other_name,
    conversa_encerrada: Boolean(m.closed_at),
    plano: p ? {
      local: p.place,
      inicio: p.starts_at,
      status: p.status,
      proposto_por_mim: p.proposed_by === me,
      posso_confirmar: p.status === 'proposto' && p.proposed_by !== me,
    } : null,
    seguranca: mine ? safetyView(mine) : null,
    // A outra pessoa sabe que existe um contato de confiança (sem saber quem): isso também protege.
    outra_pessoa_compartilhou: safety.some((s) => s.user_id === m.other),
    feedback: {
      pode_responder: Boolean(p && new Date(p.starts_at) <= now),
      minha_resposta: myFb ? { encontro: myFb.met, seguro: myFb.felt_safe } : null,
      se_encontraram: fb.length === 2 && fb.every((f) => f.met === 'sim'),
    },
  };
}

async function notifyUser(app, s, subject, text, event) {
  app.hub.send(s.user_id, { tipo: 'seguranca', conversa: s.match_id, seguranca: s.id, ...event });
  if (s.email) await sendMail({ to: s.email, subject, text }).catch((err) => app.log.error(err));
}

async function alertContact(app, s) {
  if (!s.contact_email) return;
  await sendMail({
    to: s.contact_email,
    subject: `Alerta: ${s.user_name} ${ALERT_TEXT[s.alert_reason]}`,
    text: [
      `Oi, ${s.contact_name}.`,
      '',
      `${s.user_name} pediu para você ser o contato de confiança de um encontro e ${ALERT_TEXT[s.alert_reason]}.`,
      '',
      `Com quem: ${s.other_name}`,
      `Onde: ${s.place}`,
      `Quando: ${when(s.starts_at)}`,
      `Previsão de volta: ${when(s.ends_at)}`,
      '',
      `Tente falar com ${s.user_name} agora. Se não conseguir e achar que há perigo, ligue 190 (Polícia Militar).`,
      'Em caso de violência contra a mulher, o 180 também atende, 24 horas.',
      '',
      'Para acompanhar, abra o link que você recebeu quando o encontro foi combinado.',
    ].join('\n'),
  }).catch((err) => app.log.error(err));
}

async function raiseAlert(app, s, reason) {
  const { rows: [a] } = await app.db.query(
    `UPDATE date_safety SET alert_at = now(), alert_reason = $2 WHERE id = $1 RETURNING *`, [s.id, reason]);
  const row = { ...s, ...a };
  await alertContact(app, row);
  await notifyUser(app, row, `Avisamos ${s.contact_name}`,
    `Avisamos ${s.contact_name} porque você ${ALERT_TEXT[reason]}. Se está tudo bem, responda no app: ${appLink(s.match_id)}`,
    { aviso: 'alerta' });
}

const withUser = `SELECT s.*, u.email, u.display_name AS user_name FROM date_safety s JOIN users u ON u.id = s.user_id`;

/**
 * Roda a cada minuto: pergunta "tudo bem?" e "chegou bem?", avisa o contato quando
 * não há resposta e apaga o que passou do prazo. Recebe "now" para os testes.
 */
export async function runSafetyChecks(app, now = new Date()) {
  const db = app.db;
  const t = SAFETY;
  const active = 's.stopped_at IS NULL AND s.alert_at IS NULL AND s.checkout_at IS NULL';

  const { rows: late } = await db.query(
    `${withUser} WHERE ${active}
       AND ((s.checkin_at IS NULL AND s.starts_at + make_interval(mins => $2) <= $1)
         OR s.ends_at + make_interval(mins => $3) <= $1)`,
    [now, t.pergunta_tudo_bem_apos_inicio_min + t.tolerancia_para_responder_min, t.tolerancia_para_responder_min]);
  for (const s of late) {
    await raiseAlert(app, s, s.ends_at.getTime() + t.tolerancia_para_responder_min * MIN <= now.getTime()
      ? 'sem_resposta_depois' : 'sem_resposta_durante');
  }

  const ask = async (col, cond, params, subject, text, pergunta) => {
    const { rows } = await db.query(
      `UPDATE date_safety s SET ${col} = $1 FROM users u WHERE u.id = s.user_id AND ${active} AND ${cond}
       RETURNING s.*, u.email, u.display_name AS user_name`, [now, ...params]);
    for (const s of rows) await notifyUser(app, s, subject, text(s), { pergunta });
  };
  await ask('asked_checkin_at',
    's.asked_checkin_at IS NULL AND s.checkin_at IS NULL AND s.ends_at > $1 AND s.starts_at + make_interval(mins => $2) <= $1',
    [t.pergunta_tudo_bem_apos_inicio_min], 'Tudo bem no seu encontro?',
    (s) => `Responda em até ${t.tolerancia_para_responder_min} minutos, senão avisamos ${s.contact_name}: ${appLink(s.match_id)}`,
    'tudo_bem');
  await ask('asked_checkout_at', 's.asked_checkout_at IS NULL AND s.ends_at <= $1', [],
    'Chegou bem?',
    (s) => `Confirme em até ${t.tolerancia_para_responder_min} minutos, senão avisamos ${s.contact_name}: ${appLink(s.match_id)}`,
    'chegou_bem');

  // Prazos de retenção (LGPD: só o tempo necessário para a segurança do encontro)
  await db.query(
    `DELETE FROM date_safety WHERE (alert_at IS NULL AND ends_at < $1::timestamptz - make_interval(days => $2))
       OR ends_at < $1::timestamptz - make_interval(days => $3)`,
    [now, t.apagar_apos_volta_dias, t.apagar_com_alerta_apos_dias]);
  await db.query(`DELETE FROM date_plans WHERE starts_at < $1::timestamptz - make_interval(days => $2)`, [now, t.apagar_plano_apos_dias]);
  await db.query(`DELETE FROM date_feedback WHERE created_at < $1::timestamptz - make_interval(days => $2)`, [now, t.apagar_feedback_apos_dias]);
}

async function stopSafety(db, where, params) {
  // Sem alerta, some na hora. Com alerta, fica guardado pelo prazo (pode virar prova).
  await db.query(`DELETE FROM date_safety WHERE ${where} AND alert_at IS NULL`, params);
  await db.query(`UPDATE date_safety SET stopped_at = now() WHERE ${where} AND stopped_at IS NULL`, params);
}

export default async function encontroRoutes(app) {
  const db = app.db;

  let timer;
  app.addHook('onReady', async () => {
    timer = setInterval(() => runSafetyChecks(app).catch((err) => app.log.error(err)), MIN);
    timer.unref();
  });
  app.addHook('onClose', async () => clearInterval(timer));

  app.get('/instancia/encontro', async () => SAFETY);

  app.get('/conversas/:id/plano', { preHandler: app.requireUser }, async (req) => {
    const m = await loadMatch(db, req.params.id, req.user.id);
    return view(db, m, req.user.id);
  });

  // Propor ou mudar o plano. Qualquer mudança volta para "proposto" e a outra pessoa confirma de novo.
  app.put('/conversas/:id/plano', { preHandler: app.requireActive }, async (req) => {
    const m = await loadMatch(db, req.params.id, req.user.id);
    if (m.closed_at) fail(409, 'Esta conversa foi encerrada.');
    const place = String(req.body?.local || '').trim();
    if (place.length < 3 || place.length > 200) fail(400, 'Diga o lugar (de 3 a 200 caracteres).');
    const start = parseWhen(req.body?.inicio, 'Horário');
    if (start.getTime() < Date.now() - HOUR) fail(400, 'Esse horário já passou.');
    if (start.getTime() > Date.now() + 60 * DAY) fail(400, 'Combine para os próximos 60 dias.');
    await db.query(
      `INSERT INTO date_plans (match_id, proposed_by, place, starts_at) VALUES ($1,$2,$3,$4)
       ON CONFLICT (match_id) DO UPDATE SET proposed_by = $2, place = $3, starts_at = $4, status = 'proposto', updated_at = now()`,
      [m.id, req.user.id, place, start]);
    // Quem já compartilhou com um contato recebe o plano novo; os check-ins recomeçam.
    await db.query(
      `UPDATE date_safety SET place = $2, starts_at = $3, ends_at = $3::timestamptz + (ends_at - starts_at),
         asked_checkin_at = NULL, checkin_at = NULL, asked_checkout_at = NULL
       WHERE match_id = $1 AND stopped_at IS NULL AND alert_at IS NULL AND checkout_at IS NULL`, [m.id, place, start]);
    app.hub.send(m.other, { tipo: 'plano', conversa: m.id });
    return view(db, m, req.user.id);
  });

  app.post('/conversas/:id/plano/confirmar', { preHandler: app.requireActive }, async (req) => {
    const m = await loadMatch(db, req.params.id, req.user.id);
    if (m.closed_at) fail(409, 'Esta conversa foi encerrada.');
    const p = await loadPlan(db, m.id);
    if (!p || p.status !== 'proposto') fail(409, 'Não há plano esperando confirmação.');
    if (p.proposed_by === req.user.id) fail(409, 'Quem confirma é a outra pessoa.');
    await db.query(`UPDATE date_plans SET status = 'confirmado', updated_at = now() WHERE match_id = $1`, [m.id]);
    app.hub.send(m.other, { tipo: 'plano', conversa: m.id });
    return view(db, m, req.user.id);
  });

  // Cancelar para só o compartilhamento de quem cancelou: a outra pessoa decide o dela
  // (assim ninguém consegue desligar o alerta de outra pessoa cancelando o plano).
  app.post('/conversas/:id/plano/cancelar', { preHandler: app.requireUser }, async (req) => {
    const m = await loadMatch(db, req.params.id, req.user.id);
    await db.query(`UPDATE date_plans SET status = 'cancelado', updated_at = now() WHERE match_id = $1`, [m.id]);
    await stopSafety(db, 'match_id = $1 AND user_id = $2', [m.id, req.user.id]);
    app.hub.send(m.other, { tipo: 'plano', conversa: m.id });
    return view(db, m, req.user.id);
  });

  // Contar para alguém de confiança. Devolve o link uma vez só (o banco guarda só o hash).
  app.post('/conversas/:id/seguranca', {
    preHandler: app.requireActive,
    config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
  }, async (req) => {
    const b = req.body || {};
    const m = await loadMatch(db, req.params.id, req.user.id);
    const p = await loadPlan(db, m.id);
    if (!p || p.status === 'cancelado') fail(409, 'Combinem o lugar e o horário primeiro.');
    const name = String(b.contato_nome || '').trim().slice(0, 60);
    if (!name) fail(400, 'Diga o nome do seu contato.');
    const email = b.contato_email ? String(b.contato_email).trim().toLowerCase() : null;
    if (email && (!EMAIL_RE.test(email) || email.length > 200)) fail(400, 'E-mail do contato inválido.');
    const start = new Date(p.starts_at);
    const ends = b.volta_ate ? parseWhen(b.volta_ate, 'Horário de volta') : new Date(start.getTime() + SAFETY.duracao_padrao_h * HOUR);
    if (ends <= start || ends - start > SAFETY.duracao_max_h * HOUR) {
      fail(400, `A volta precisa ser depois do início, em até ${SAFETY.duracao_max_h} horas.`);
    }
    if (ends.getTime() < Date.now()) fail(400, 'Esse horário de volta já passou.');

    await stopSafety(db, 'match_id = $1 AND user_id = $2', [m.id, req.user.id]);
    const token = newToken();
    const { rows: [s] } = await db.query(
      `INSERT INTO date_safety (user_id, match_id, other_id, other_name, place, starts_at, ends_at, contact_name, contact_email, token_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [req.user.id, m.id, m.other, m.other_name, p.place, p.starts_at, ends, name, email, sha256(token)]);
    const link = shareLink(token);
    if (email) {
      await sendMail({
        to: email,
        subject: `${req.user.display_name} contou para você sobre um encontro`,
        text: [
          `Oi, ${name}. ${req.user.display_name} vai a um encontro marcado pelo Laço e escolheu você como contato de confiança.`,
          '',
          `Com quem: ${m.other_name}`, `Onde: ${p.place}`, `Quando: ${when(p.starts_at)}`, `Previsão de volta: ${when(ends)}`,
          '',
          'Se não houver resposta no app durante ou depois do encontro, mandamos um alerta para este e-mail.',
          `Acompanhe aqui (não precisa de conta): ${link}`,
          '',
          `Estes dados são apagados ${SAFETY.apagar_apos_volta_dias} dias depois do encontro.`,
        ].join('\n'),
      }).catch((err) => app.log.error(err));
    }
    return { link, ...(await view(db, m, req.user.id)) };
  });

  app.get('/seguranca/ativas', { preHandler: app.requireUser }, async (req) => {
    const { rows } = await db.query(
      `SELECT * FROM date_safety WHERE user_id = $1 AND stopped_at IS NULL AND checkout_at IS NULL ORDER BY starts_at`, [req.user.id]);
    return rows.map(safetyView);
  });

  // Responder ao check-in. Funciona mesmo se a conversa foi encerrada ou a outra conta apagada.
  app.post('/seguranca/:sid/checkin', { preHandler: app.requireUser }, async (req) => {
    const estado = req.body?.estado;
    if (!['tudo_bem', 'cheguei', 'ajuda'].includes(estado)) fail(400, 'Resposta inválida.');
    const { rows: [s] } = await db.query(`${withUser} WHERE s.id = $1 AND s.user_id = $2 AND s.stopped_at IS NULL`,
      [uuid(req.params.sid, 'Compartilhamento'), req.user.id]);
    if (!s) fail(404, 'Compartilhamento não encontrado.');
    if (estado === 'ajuda') {
      await raiseAlert(app, s, 'pediu_ajuda');
    } else {
      const { rows: [u] } = await db.query(
        `UPDATE date_safety SET checkin_at = now(), checkout_at = CASE WHEN $2 THEN now() ELSE checkout_at END
         WHERE id = $1 RETURNING *`, [s.id, estado === 'cheguei']);
      // Se o contato já tinha sido alertado, conta para ele que houve resposta.
      if (s.alert_at && s.contact_email) {
        await sendMail({
          to: s.contact_email,
          subject: `${s.user_name} respondeu no app`,
          text: `${s.user_name} respondeu "${estado === 'cheguei' ? 'cheguei bem' : 'está tudo bem'}" às ${when(u.checkin_at)}, depois do alerta. Se ainda tiver dúvida, ligue para essa pessoa.`,
        }).catch((err) => app.log.error(err));
      }
    }
    const { rows: [fresh] } = await db.query('SELECT * FROM date_safety WHERE id = $1', [s.id]);
    return safetyView(fresh);
  });

  app.delete('/seguranca/:sid', { preHandler: app.requireUser }, async (req) => {
    await stopSafety(db, 'id = $1 AND user_id = $2', [uuid(req.params.sid, 'Compartilhamento'), req.user.id]);
    return { ok: true };
  });

  // Página do contato de confiança: sem conta, só com o link. O token vai no #, fora dos logs.
  app.get('/plano-compartilhado/:token', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const { rows: [s] } = await db.query(
      `SELECT s.*, u.display_name AS user_name, p.status AS plan_status FROM date_safety s
       JOIN users u ON u.id = s.user_id LEFT JOIN date_plans p ON p.match_id = s.match_id
       WHERE s.token_hash = $1`, [sha256(String(req.params.token))]);
    if (!s || Date.now() > s.ends_at.getTime() + SAFETY.link_vale_apos_volta_h * HOUR) fail(404, 'Este link não existe ou já expirou.');
    const now = Date.now();
    const situacao = s.stopped_at ? 'encerrado'
      : s.checkout_at ? 'chegou_bem'
        : s.alert_at && !(s.checkin_at > s.alert_at) ? 'alerta'
          : s.plan_status === 'cancelado' ? 'cancelado'
            : s.checkin_at ? 'tudo_bem'
              : now >= s.starts_at.getTime() ? 'em_andamento' : 'combinado';
    return {
      pessoa: s.user_name,
      contato: s.contact_name,
      com: s.other_name,
      local: s.place,
      inicio: s.starts_at,
      volta_ate: s.ends_at,
      situacao,
      tudo_bem_em: s.checkin_at,
      chegou_em: s.checkout_at,
      alerta_em: s.alert_at,
      alerta: s.alert_reason && ALERT_TEXT[s.alert_reason],
      apagado_em: new Date(s.ends_at.getTime() + SAFETY.apagar_apos_volta_dias * DAY),
    };
  });

  // "Nos encontramos?": alimenta o match (os dois disseram sim) e a moderação (furos e insegurança).
  app.post('/conversas/:id/feedback', {
    preHandler: app.requireUser,
    config: { rateLimit: { max: 20, timeWindow: '1 hour' } },
  }, async (req) => {
    const b = req.body || {};
    const m = await loadMatch(db, req.params.id, req.user.id);
    const p = await loadPlan(db, m.id);
    if (!p || new Date(p.starts_at) > new Date()) fail(409, 'Responda depois do horário combinado.');
    if (!['sim', 'nao_apareceu', 'desmarcamos'].includes(b.encontro)) fail(400, 'Resposta inválida.');
    const safe = b.encontro === 'sim' && typeof b.seguro === 'boolean' ? b.seguro : null;
    const { rows: [old] } = await db.query('SELECT felt_safe FROM date_feedback WHERE match_id = $1 AND user_id = $2', [m.id, req.user.id]);
    await db.query(
      `INSERT INTO date_feedback (match_id, user_id, other_id, met, felt_safe) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (match_id, user_id) DO UPDATE SET met = $4, felt_safe = $5, created_at = now()`,
      [m.id, req.user.id, m.other, b.encontro, safe]);

    // Não se sentiu em segurança: vai para a moderação (a outra pessoa não sabe quem foi).
    let denuncia = null;
    if (safe === false && old?.felt_safe !== false) {
      const reason = REPORT_REASONS[b.motivo] ? b.motivo : 'outro';
      const details = ['Depois do encontro: disse que não se sentiu em segurança.', b.detalhes && String(b.detalhes).slice(0, 2000)]
        .filter(Boolean).join('\n');
      ({ rows: [denuncia] } = await db.query(
        'INSERT INTO reports (reporter_id, reported_id, reason, details) VALUES ($1,$2,$3,$4) RETURNING id',
        [req.user.id, m.other, reason, details]));
    }

    // Furos repetidos em encontros confirmados viram denúncia automática (sem nome de quem respondeu).
    if (b.encontro === 'nao_apareceu' && p.status === 'confirmado') {
      const { rows: [{ n }] } = await db.query(
        `SELECT count(DISTINCT user_id)::int AS n FROM date_feedback
         WHERE other_id = $1 AND met = 'nao_apareceu' AND created_at > now() - make_interval(days => $2)`,
        [m.other, SAFETY.janela_furos_dias]);
      if (n >= SAFETY.furos_para_moderacao) {
        await db.query(
          `INSERT INTO reports (reporter_id, reported_id, reason, details)
           SELECT NULL, $1, 'outro', $2 WHERE NOT EXISTS (
             SELECT 1 FROM reports WHERE reported_id = $1 AND reporter_id IS NULL AND status = 'aberta' AND details LIKE 'Automático: furos%')`,
          [m.other, `Automático: furos. ${n} pessoas disseram que esta conta não apareceu em encontros confirmados nos últimos ${SAFETY.janela_furos_dias} dias.`]);
      }
    }
    return { ...(await view(db, m, req.user.id)), denuncia: denuncia?.id ?? null };
  });
}
