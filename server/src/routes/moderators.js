// SPDX-License-Identifier: AGPL-3.0-or-later
// Moderadores da comunidade: candidatura, aprovação (gestor, indicação ou entrevista) e níveis de confiança.
// Desenho completo: docs/POTE_MODERACAO.md.
import { config } from '../config.js';
import { castVote, createGold, modStats, nextCase, usage } from '../community.js';
import { logDecision } from '../moderation.js';
import { COST_CATEGORIES, INCOME_CATEGORIES, computePot, currentMonth, monthOf } from '../pot.js';
import { fail, uuid } from '../util.js';

export const LEVELS = { 0: 'Sem acesso', 1: 'Aprendiz', 2: 'Moderador', 3: 'Confiança máxima' };
// O gestor da instância conta como nível 3.
export const modLevel = (u) => (u?.is_admin ? 3 : u?.mod_level ?? 0);

export const NDA_VERSION = '2026-12';
export const NDA_TEXT = 'Comprometo-me a não copiar, guardar, fotografar nem divulgar documentos, selfies, denúncias ou qualquer dado '
  + 'pessoal que eu veja na moderação, a usar esse acesso só para decidir os casos que me forem entregues, e a avisar o gestor '
  + 'se eu reconhecer alguém. Sei que cada acesso fica registrado e que quebrar este termo me remove da moderação.';

export const CONDUCT = [
  'Decido sozinho(a) e não combino votos com ninguém.',
  'Me declaro impedido(a) quando conheço a pessoa do caso.',
  'Não guardo nem compartilho nada do que vejo na moderação.',
  'Respeito os limites de tempo e as pausas.',
];

// Por que esta pessoa ainda não pode se candidatar (null = pode)
async function ineligibility(db, u) {
  if (u.mod_banned_at) return 'Você foi removido(a) da moderação e não pode se candidatar de novo.';
  if (modLevel(u) > 0) return 'Você já faz parte da moderação.';
  if (u.status !== 'active' || !u.onboarded) return 'Sua conta precisa estar ativa e com perfil completo.';
  if (config.ageVerification === 'manual' && !u.age_verified_at) return 'Confirme sua idade antes.';
  const days = (Date.now() - new Date(u.created_at).getTime()) / 86400e3;
  if (days < config.moderation.candidateMinDays) {
    return `Sua conta precisa ter pelo menos ${config.moderation.candidateMinDays} dias. Faltam ${Math.ceil(config.moderation.candidateMinDays - days)}.`;
  }
  const { rowCount } = await db.query(
    `SELECT 1 FROM reports WHERE reported_id = $1 AND status IN ('suspensao','conteudo_removido') LIMIT 1`, [u.id]);
  if (rowCount) return 'Contas com denúncia procedente não podem moderar.';
  return null;
}

async function approve(db, applicationId, path, actor, note) {
  const { rows: [a] } = await db.query(
    `UPDATE mod_applications SET status = 'aprovada', path = $2, decided_at = now(), decision_note = $3
     WHERE id = $1 AND status = 'pendente' RETURNING user_id`, [applicationId, path, note]);
  if (!a) fail(409, 'Esta candidatura já foi decidida.');
  await db.query('UPDATE users SET mod_level = 1, mod_since = now() WHERE id = $1 AND mod_level = 0', [a.user_id]);
  await logDecision(db, { actor, action: 'moderador_aprovado', target: a.user_id, reason: note, data: { caminho: path } });
}

// Minha parte prevista no mês corrente (simulação)
async function myPot(db, userId) {
  const p = await computePot(db, currentMonth());
  const m = p.moderadores.find((x) => x.id === userId);
  return {
    mes: p.mes, pote_centavos: p.pote_centavos,
    pontos: m ? Math.round(m.pontos * 100) / 100 : 0, precisao: m?.precisao ?? null, precisao_provisoria: m?.provisoria ?? true,
    parte_prevista_centavos: m?.parte_centavos ?? 0,
  };
}

export default async function moderatorRoutes(app) {
  const db = app.db;
  const requireGestor = [app.requireUser, app.requireAdmin];
  const requireLevel = (n) => [app.requireUser, async (req) => {
    if (modLevel(req.user) < n) fail(403, 'Acesso só para a moderação.');
  }];

  // Minha situação: posso me candidatar? qual meu nível?
  app.get('/moderacao/eu', { preHandler: app.requireUser }, async (req) => {
    const u = req.user;
    const { rows: [c] } = await db.query(
      'SELECT status, created_at, decision_note FROM mod_applications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [u.id]);
    const pending = c?.status === 'pendente';
    const why = pending ? 'Sua candidatura está em análise.' : await ineligibility(db, u);
    return {
      nivel: modLevel(u),
      nivel_nome: LEVELS[modLevel(u)],
      gestor: u.is_admin,
      desde: u.mod_since,
      termo_assinado_em: u.mod_nda_at,
      termo: NDA_TEXT,
      codigo_de_conduta: CONDUCT,
      treinado: Boolean(u.mod_trained_at) || u.is_admin,
      estatisticas: modLevel(u) > 0 ? await modStats(db, u.id) : null,
      pausado: Boolean(u.mod_paused_at),
      uso: modLevel(u) > 0 ? await usage(db, u.id) : null,
      pote: modLevel(u) > 0 && config.pot.mode === 'simulacao' ? await myPot(db, u.id) : null,
      candidatura: c ? { status: c.status, em: c.created_at, motivo: c.status === 'recusada' ? c.decision_note : null } : null,
      pode_se_candidatar: !why,
      motivo: why,
    };
  });

  app.post('/moderacao/candidatura', { preHandler: app.requireActive }, async (req) => {
    const motivation = String(req.body?.motivacao || '').trim();
    const availability = String(req.body?.disponibilidade || '').trim();
    if (req.body?.aceito_codigo !== true) fail(400, 'Aceite o código de conduta para se candidatar.');
    if (motivation.length < 20 || motivation.length > 2000) fail(400, 'Conte em pelo menos 20 caracteres por que quer moderar.');
    if (availability.length < 3 || availability.length > 300) fail(400, 'Diga sua disponibilidade (por exemplo, "2 horas por semana").');
    const why = await ineligibility(db, req.user);
    if (why) fail(403, why);
    try {
      await db.query('INSERT INTO mod_applications (user_id, motivation, availability) VALUES ($1,$2,$3)',
        [req.user.id, motivation, availability]);
    } catch (err) {
      if (err.code === '23505') fail(409, 'Sua candidatura já está em análise.');
      throw err;
    }
    return { ok: true, mensagem: 'Candidatura enviada. O gestor ou dois moderadores vão analisar.' };
  });

  // Candidaturas pendentes: o gestor decide; moderadores de nível 2+ podem apoiar.
  app.get('/moderacao/candidaturas', { preHandler: requireLevel(2) }, async (req) => {
    const { rows } = await db.query(
      `SELECT a.*, u.display_name, u.city, u.created_at AS conta_desde,
         (SELECT json_agg(json_build_object('caminho', e.path, 'meu', e.moderator_id = $1)) FROM mod_endorsements e WHERE e.application_id = a.id) AS apoios
       FROM mod_applications a JOIN users u ON u.id = a.user_id
       WHERE a.status = 'pendente' ORDER BY a.created_at`, [req.user.id]);
    return rows.map((a) => ({
      id: a.id,
      nome: a.display_name,
      cidade: a.city,
      conta_desde: a.conta_desde,
      em: a.created_at,
      motivacao: a.motivation,
      disponibilidade: a.availability,
      apoios: (a.apoios || []).map((e) => ({ caminho: e.caminho, meu: e.meu })),
    }));
  });

  app.post('/moderacao/candidaturas/:id', { preHandler: requireLevel(2) }, async (req) => {
    const id = uuid(req.params.id, 'Candidatura');
    const { acao, caminho } = req.body || {};
    const note = String(req.body?.motivo || '').trim() || null;
    const { rows: [a] } = await db.query(`SELECT * FROM mod_applications WHERE id = $1 AND status = 'pendente'`, [id]);
    if (!a) fail(404, 'Candidatura não encontrada ou já decidida.');
    if (a.user_id === req.user.id) fail(403, 'Você não decide a própria candidatura.');

    if (acao === 'aprovar' || acao === 'recusar') {
      if (!req.user.is_admin) fail(403, 'Só o gestor da instância aprova ou recusa direto. Moderadores podem apoiar.');
      if (acao === 'recusar') {
        if (!note || note.length < 5) fail(400, 'Informe o motivo. A pessoa vai ler.');
        await db.query(`UPDATE mod_applications SET status = 'recusada', decided_at = now(), decision_note = $2 WHERE id = $1`, [id, note]);
        await logDecision(db, { actor: req.user.id, action: 'moderador_recusado', target: a.user_id, reason: note });
        return { ok: true, status: 'recusada' };
      }
      const path = caminho === 'entrevista' ? 'entrevista' : 'gestor';
      await approve(db, id, path, req.user.id, note);
      return { ok: true, status: 'aprovada' };
    }

    if (acao !== 'apoiar') fail(400, 'Ação inválida.');
    if (!['indicacao', 'entrevista'].includes(caminho)) fail(400, 'Diga se o apoio é por indicação ou por entrevista.');
    if (caminho === 'entrevista' && modLevel(req.user) < 3) fail(403, 'Só moderadores de confiança máxima fazem entrevista.');
    await db.query(
      `INSERT INTO mod_endorsements (application_id, moderator_id, path) VALUES ($1,$2,$3)
       ON CONFLICT (application_id, moderator_id) DO UPDATE SET path = EXCLUDED.path, created_at = now()`, [id, req.user.id, caminho]);
    await logDecision(db, { actor: req.user.id, action: 'moderador_apoiado', target: a.user_id, data: { caminho } });
    const { rows: [n] } = await db.query(
      'SELECT count(*)::int AS n FROM mod_endorsements WHERE application_id = $1 AND path = $2', [id, caminho]);
    if (n.n >= 2) {
      await approve(db, id, caminho, req.user.id, `Aprovada com dois apoios por ${caminho === 'entrevista' ? 'entrevista' : 'indicação'}.`);
      return { ok: true, status: 'aprovada' };
    }
    return { ok: true, status: 'pendente', apoios: n.n, faltam: 2 - n.n };
  });

  // Fila comunitária: o servidor sorteia o próximo caso. Nunca mostra o voto do par.
  app.get('/moderacao/caso', { preHandler: requireLevel(1) }, async (req) => {
    const caso = await nextCase(app, req.user);
    if (caso?.parar) return { caso: null, mensagem: caso.parar.motivo, pausa_ate: caso.parar.ate ?? null };
    return caso ? { caso } : { caso: null, mensagem: 'Nada na fila para você agora. Obrigado!' };
  });

  // Pausar ou voltar: sem justificativa e sem perder o nível. Pausar devolve o caso aberto para a fila.
  app.post('/moderacao/pausa', { preHandler: requireLevel(1) }, async (req) => {
    const paused = req.body?.pausado === true;
    await db.query('UPDATE users SET mod_paused_at = CASE WHEN $2 THEN now() END WHERE id = $1', [req.user.id, paused]);
    if (paused) await db.query('DELETE FROM mod_assignments WHERE moderator_id = $1 AND voted_at IS NULL', [req.user.id]);
    return { ok: true, pausado: paused };
  });

  app.post('/moderacao/caso/:id', { preHandler: requireLevel(1) }, async (req) =>
    castVote(app, req.user, uuid(req.params.id, 'Caso'), req.body?.voto, String(req.body?.motivo || '').trim()));

  // Gabarito: casos já decididos que medem a precisão (nível 3 cuida)
  app.get('/moderacao/gabarito', { preHandler: requireLevel(3) }, async () => {
    const { rows } = await db.query(
      `SELECT g.id, g.created_at, g.reason, g.details, g.answer,
         (SELECT count(*) FILTER (WHERE correct)::int || '/' || count(correct)::int FROM mod_assignments a WHERE a.gold_id = g.id) AS acertos
       FROM mod_gold g WHERE g.active ORDER BY g.created_at DESC`);
    return rows.map((g) => ({ id: g.id, em: g.created_at, motivo: g.reason, detalhes: g.details, resposta: g.answer, acertos: g.acertos }));
  });

  app.post('/moderacao/gabarito', { preHandler: requireLevel(3) }, async (req) => {
    const id = await createGold(db, req.user.id, uuid(req.body?.denuncia, 'Denúncia'));
    await logDecision(db, { actor: req.user.id, action: 'gabarito_criado', data: { gabarito: id } });
    return { ok: true, id };
  });

  app.delete('/moderacao/gabarito/:id', { preHandler: requireLevel(3) }, async (req) => {
    const { rowCount } = await db.query('UPDATE mod_gold SET active = false WHERE id = $1 AND active', [uuid(req.params.id, 'Gabarito')]);
    if (!rowCount) fail(404, 'Gabarito não encontrado.');
    await logDecision(db, { actor: req.user.id, action: 'gabarito_retirado', data: { gabarito: req.params.id } });
    return { ok: true };
  });

  // Contas da instância: o gestor lança receitas e custos do mês; o painel público mostra tudo.
  app.get('/moderacao/contas', { preHandler: requireGestor }, async (req) => {
    const month = monthOf(req.query.mes) || currentMonth();
    const { rows } = await db.query(
      `SELECT id, kind, category, description, amount_cents, created_at FROM pot_entries WHERE month = $1 ORDER BY kind, created_at`, [`${month}-01`]);
    return {
      mes: month,
      categorias: { custo: COST_CATEGORIES, receita: INCOME_CATEGORIES },
      lancamentos: rows.map((e) => ({ id: e.id, tipo: e.kind, categoria: e.category, descricao: e.description, valor_centavos: Number(e.amount_cents), em: e.created_at })),
    };
  });

  app.post('/moderacao/contas', { preHandler: requireGestor }, async (req) => {
    const { mes, tipo, categoria } = req.body || {};
    const month = monthOf(mes);
    const description = String(req.body?.descricao || '').trim();
    const cents = Math.round(Number(String(req.body?.valor ?? '').replace(',', '.')) * 100);
    if (!month) fail(400, 'Mês inválido (use AAAA-MM).');
    if (!['receita', 'custo'].includes(tipo)) fail(400, 'Tipo inválido.');
    if (!(tipo === 'custo' ? COST_CATEGORIES : INCOME_CATEGORIES)[categoria]) fail(400, 'Categoria inválida.');
    if (description.length < 3 || description.length > 200) fail(400, 'Descreva o lançamento.');
    if (!Number.isFinite(cents) || cents <= 0 || cents > 1e10) fail(400, 'Valor inválido.');
    const { rows: [e] } = await db.query(
      `INSERT INTO pot_entries (month, kind, category, description, amount_cents, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [`${month}-01`, tipo, categoria, description, cents, req.user.id]);
    await logDecision(db, { actor: req.user.id, action: 'conta_lancada', data: { mes: month, tipo, categoria, descricao: description, valor_centavos: cents } });
    return { ok: true, id: e.id };
  });

  app.delete('/moderacao/contas/:id', { preHandler: requireGestor }, async (req) => {
    const { rows: [e] } = await db.query('DELETE FROM pot_entries WHERE id = $1 RETURNING *', [uuid(req.params.id, 'Lançamento')]);
    if (!e) fail(404, 'Lançamento não encontrado.');
    await logDecision(db, { actor: req.user.id, action: 'conta_apagada', data: { tipo: e.kind, descricao: e.description, valor_centavos: Number(e.amount_cents) } });
    return { ok: true };
  });

  // Termo de confidencialidade (obrigatório para o nível 3)
  app.post('/moderacao/termo', { preHandler: requireLevel(1) }, async (req) => {
    if (req.body?.aceito !== true) fail(400, 'Leia e aceite o termo.');
    await db.query('UPDATE users SET mod_nda_at = now() WHERE id = $1', [req.user.id]);
    await logDecision(db, { actor: req.user.id, action: 'termo_confidencialidade', target: req.user.id, data: { versao: NDA_VERSION } });
    return { ok: true };
  });

  app.get('/moderacao/moderadores', { preHandler: requireGestor }, async () => {
    const { rows } = await db.query(
      `SELECT id, display_name, email, mod_level, mod_since, mod_nda_at FROM users WHERE mod_level > 0 ORDER BY mod_level DESC, mod_since`);
    return rows.map((u) => ({
      id: u.id, nome: u.display_name, email: u.email, nivel: u.mod_level, nivel_nome: LEVELS[u.mod_level],
      desde: u.mod_since, termo_assinado: Boolean(u.mod_nda_at),
    }));
  });

  // Gestor muda o nível. 0 remove; banir impede nova candidatura.
  app.put('/moderacao/moderadores/:id', { preHandler: requireGestor }, async (req) => {
    const id = uuid(req.params.id, 'Conta');
    const level = Number(req.body?.nivel);
    const reason = String(req.body?.motivo || '').trim();
    if (![0, 1, 2, 3].includes(level)) fail(400, 'Nível inválido.');
    if (reason.length < 5) fail(400, 'Informe o motivo da mudança.');
    if (id === req.user.id) fail(403, 'Você não muda o próprio nível.');
    const { rows: [u] } = await db.query('SELECT mod_level, mod_nda_at FROM users WHERE id = $1', [id]);
    if (!u) fail(404, 'Conta não encontrada.');
    if (level === 3 && !u.mod_nda_at) fail(400, 'A pessoa precisa assinar o termo de confidencialidade antes do nível 3.');
    const ban = level === 0 && req.body?.banir === true;
    await db.query(
      `UPDATE users SET mod_level = $2, mod_since = CASE WHEN $2 = 0 THEN NULL ELSE coalesce(mod_since, now()) END,
         mod_banned_at = CASE WHEN $3 THEN now() ELSE mod_banned_at END WHERE id = $1`, [id, level, ban]);
    await logDecision(db, {
      actor: req.user.id, action: level === 0 ? 'moderador_removido' : 'moderador_nivel', target: id, reason,
      data: { de: u.mod_level, para: level, banido: ban },
    });
    return { ok: true };
  });
}
