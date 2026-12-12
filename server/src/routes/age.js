// SPDX-License-Identifier: AGPL-3.0-or-later
// Verificação de idade (ECA Digital, Lei 15.211/2025, art. 9º, e Guia de Aferição de Idade da ANPD).
// Sem custo por verificação: a pessoa envia a foto de um documento oficial e uma selfie
// cumprindo um desafio aleatório (prova de vida), e alguém da moderação compara as duas.
// As imagens ficam cifradas (AES-256-GCM), fora da pasta das fotos de perfil, e são apagadas
// assim que a decisão é tomada. Do processo só fica: resultado, data e quem decidiu.
import { createCipheriv, createDecipheriv, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { config } from '../config.js';
import { ageFrom, fail, sha256, uuid } from '../util.js';
import { closeMatch } from './chat.js';

export const AGE_CHECK_DIR = path.join(config.uploadsDir, 'verificacao');
const KINDS = { documento: 'doc_file', selfie: 'selfie_file' };
const GESTURES = ['com a mão aberta ao lado do rosto', 'fazendo joinha', 'com dois dedos levantados', 'apontando para o papel', 'com a mão no queixo'];
// Prazo de resposta prometido a quem envia (aparece para a pessoa e ordena a fila)
export const REVIEW_HOURS = 48;
// Tentativa que ninguém terminou de enviar é apagada depois disso (minimização, LGPD)
const ABANDON_DAYS = 7;

function loadKey(log) {
  if (config.ageCheckKey) {
    const key = Buffer.from(config.ageCheckKey, 'base64');
    if (key.length !== 32) throw new Error('AGE_CHECK_KEY precisa ter 32 bytes em base64 (gere com: openssl rand -base64 32).');
    return key;
  }
  if (!config.devMode) throw new Error('Defina AGE_CHECK_KEY no .env (gere com: openssl rand -base64 32).');
  log.warn('AGE_CHECK_KEY ausente: usando chave fixa de desenvolvimento. Nunca use assim em produção.');
  return Buffer.from(sha256('laco-dev-age-check-key'), 'hex');
}

const newChallenge = () =>
  `Segure um papel escrito ${String(randomInt(1000, 10000))} e tire a selfie ${GESTURES[randomInt(GESTURES.length)]}.`;

export async function deleteCheckFiles(rows) {
  for (const r of rows) {
    for (const f of [r.doc_file, r.selfie_file]) if (f) await unlink(path.join(AGE_CHECK_DIR, f)).catch(() => {});
  }
}

export default async function ageRoutes(app) {
  const db = app.db;
  if (config.ageVerification === 'desligada') {
    app.log.warn('Verificação de idade DESLIGADA (AGE_VERIFICATION=desligada). Não abra esta instância ao público assim.');
  }
  const key = config.ageVerification === 'manual' ? loadKey(app.log) : null;
  await mkdir(AGE_CHECK_DIR, { recursive: true });

  const encrypt = (buf) => {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([c.update(buf), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]);
  };
  const decrypt = (buf) => {
    const d = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([d.update(buf.subarray(28)), d.final()]);
  };

  async function openCheck(userId) {
    const { rows: [c] } = await db.query(
      `SELECT * FROM age_checks WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [userId]);
    return c;
  }

  app.get('/verificacao-idade', { preHandler: app.requireUser }, async (req) => {
    const u = req.user;
    const base = { exigida: config.ageVerification === 'manual', verificada: Boolean(u.age_verified_at), prazo_horas: REVIEW_HOURS };
    if (!base.exigida || base.verificada) return base;
    let c = await openCheck(u.id);
    // Primeira vez, ou recusada: começa uma tentativa nova, com desafio novo
    if (!c || c.status === 'recusada') {
      ({ rows: [c] } = await db.query(
        'INSERT INTO age_checks (user_id, challenge) VALUES ($1, $2) RETURNING *', [u.id, newChallenge()]));
    }
    const { rows: [last] } = await db.query(
      `SELECT reason FROM age_checks WHERE user_id = $1 AND status = 'recusada' ORDER BY reviewed_at DESC LIMIT 1`, [u.id]);
    return {
      ...base,
      status: c.status,
      desafio: c.challenge,
      documento_enviado: Boolean(c.doc_file),
      selfie_enviada: Boolean(c.selfie_file),
      enviada_em: c.submitted_at,
      motivo_recusa_anterior: last?.reason || null,
    };
  });

  app.post('/verificacao-idade/:tipo', {
    preHandler: app.requireUser,
    config: { rateLimit: { max: 12, timeWindow: '1 hour', keyGenerator: (req) => 'idade:' + (req.user?.id || req.ip) } },
  }, async (req) => {
    if (!key) fail(400, 'Esta instância não exige verificação de idade.');
    const column = KINDS[req.params.tipo] || fail(404, 'Tipo inválido.');
    if (req.user.age_verified_at) fail(400, 'Sua idade já foi confirmada.');
    const c = await openCheck(req.user.id);
    if (!c || c.status !== 'enviando') fail(409, 'Abra a tela de verificação de novo para começar.');
    const file = await req.file();
    if (!file) fail(400, 'Envie uma imagem.');
    let jpeg;
    try {
      // Tira metadados (inclusive GPS) e limita o tamanho; a imagem só serve para conferência humana
      jpeg = await sharp(await file.toBuffer(), { limitInputPixels: 50_000_000 })
        .rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 85 }).toBuffer();
    } catch {
      fail(400, 'Não consegui ler essa imagem. Tente JPG, PNG ou WebP.');
    }
    const name = `${randomUUID()}.bin`;
    await writeFile(path.join(AGE_CHECK_DIR, name), encrypt(jpeg), { mode: 0o600 });
    const other = column === 'doc_file' ? 'selfie_file' : 'doc_file';
    // Com as duas imagens enviadas, a tentativa entra na fila da moderação
    const { rows: [upd] } = await db.query(
      `UPDATE age_checks SET ${column} = $2,
         status = CASE WHEN ${other} IS NOT NULL THEN 'pendente' ELSE status END,
         submitted_at = CASE WHEN ${other} IS NOT NULL THEN now() ELSE submitted_at END
       WHERE id = $1 AND status = 'enviando' RETURNING status`, [c.id, name]);
    if (!upd) { await unlink(path.join(AGE_CHECK_DIR, name)).catch(() => {}); fail(409, 'Essa tentativa já foi enviada.'); }
    // reenvio da mesma imagem: apaga a anterior
    if (c[column]) await unlink(path.join(AGE_CHECK_DIR, c[column])).catch(() => {});
    return { ok: true, status: upd.status };
  });

  // ---------- moderação ----------
  const guard = [app.requireUser, app.requireAdmin];

  app.get('/moderacao/verificacoes', { preHandler: guard }, async () => {
    const { rows: stale } = await db.query(
      `DELETE FROM age_checks WHERE status = 'enviando' AND created_at < now() - make_interval(days => $1)
       RETURNING doc_file, selfie_file`, [ABANDON_DAYS]);
    await deleteCheckFiles(stale);
    const { rows } = await db.query(
      `SELECT c.id, c.challenge, c.submitted_at, u.display_name, u.birthdate,
         (SELECT count(*)::int FROM age_checks x WHERE x.user_id = c.user_id AND x.status = 'recusada') AS recusas
       FROM age_checks c JOIN users u ON u.id = c.user_id
       WHERE c.status = 'pendente' ORDER BY c.submitted_at LIMIT 100`);
    return rows.map((r) => ({
      id: r.id,
      nome: r.display_name,
      nascimento_declarado: r.birthdate,
      desafio: r.challenge,
      enviada_em: r.submitted_at,
      prazo: new Date(new Date(r.submitted_at).getTime() + REVIEW_HOURS * 3600_000),
      recusas_anteriores: r.recusas,
    }));
  });

  app.get('/moderacao/verificacoes/:id/:tipo', { preHandler: guard }, async (req, reply) => {
    const id = uuid(req.params.id, 'Verificação');
    const column = KINDS[req.params.tipo] || fail(404, 'Tipo inválido.');
    const { rows: [c] } = await db.query(`SELECT ${column} AS file FROM age_checks WHERE id = $1 AND status = 'pendente'`, [id]);
    if (!c?.file) fail(404, 'Imagem não encontrada.');
    const img = decrypt(await readFile(path.join(AGE_CHECK_DIR, c.file)));
    reply.header('Cache-Control', 'no-store').type('image/jpeg');
    return reply.send(img);
  });

  app.post('/moderacao/verificacoes/:id', { preHandler: guard }, async (req) => {
    const id = uuid(req.params.id, 'Verificação');
    const action = req.body?.acao;
    if (!['aprovar', 'recusar'].includes(action)) fail(400, 'Ação inválida.');
    const { rows: [c] } = await db.query(`SELECT * FROM age_checks WHERE id = $1 AND status = 'pendente'`, [id]);
    if (!c) fail(404, 'Verificação não encontrada ou já decidida.');
    if (c.user_id === req.user.id) fail(403, 'Outra pessoa da moderação precisa revisar a sua verificação.');

    let status = 'recusada', reason = String(req.body?.motivo || '').trim(), minor = false, birthdate = null;
    if (action === 'aprovar') {
      // A data que vale é a do documento, digitada por quem revisou
      birthdate = String(req.body?.nascimento || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(birthdate) || Number.isNaN(Date.parse(birthdate))) fail(400, 'Informe a data de nascimento que aparece no documento.');
      const age = ageFrom(birthdate);
      if (age > 110) fail(400, 'Data de nascimento inválida.');
      if (age < 18) { minor = true; reason = 'O documento mostra menos de 18 anos. O Laço é só para maiores de idade.'; }
      else status = 'aprovada';
    } else if (reason.length < 5) fail(400, 'Informe o motivo da recusa. Ele é mostrado para a pessoa.');

    await db.query(
      `UPDATE age_checks SET status = $2, reason = $3, reviewed_by = $4, reviewed_at = now(), doc_file = NULL, selfie_file = NULL
       WHERE id = $1`, [id, status, reason || null, req.user.id]);
    await deleteCheckFiles([c]);
    if (status === 'aprovada') {
      await db.query(
        `UPDATE users SET age_verified_at = now(), age_verified_method = 'documento_selfie_moderacao', birthdate = $2 WHERE id = $1`,
        [c.user_id, birthdate]);
    }
    if (minor) {
      await db.query(`UPDATE users SET status = 'suspended', suspended_reason = $2, appeal_text = NULL, appeal_at = NULL WHERE id = $1`,
        [c.user_id, reason]);
      const { rows } = await db.query('SELECT * FROM matches WHERE closed_at IS NULL AND (user_a = $1 OR user_b = $1)', [c.user_id]);
      for (const m of rows) await closeMatch(app, m, c.user_id, null);
      app.hub.closeUser(c.user_id);
    }
    return { ok: true, status: minor ? 'menor_de_idade' : status };
  });
}
