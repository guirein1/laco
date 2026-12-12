// SPDX-License-Identifier: AGPL-3.0-or-later
// Moderação automática e fila. Tudo roda na própria instância, sem API paga:
// - nudez em fotos: modelo aberto (ViT, Apache-2.0) via Transformers.js/ONNX, na CPU;
// - foto repetida em outra conta: hash perceptual (dHash), sinal de perfil falso;
// - golpe em mensagens: a mesma conversa de dinheiro com 3+ pessoas em 24 h.
// A máquina nunca pune sozinha: ela esconde a foto ou abre um caso, e uma pessoa decide.
import sharp from 'sharp';
import { config } from './config.js';

// Prazo de resposta por prioridade (horas). A promessa pública é "até 24 horas".
export const PRIORITY_HOURS = { 1: 2, 2: 12, 3: 24 };
const PRIORITY_BY_REASON = { violencia: 1, menor_de_idade: 1, golpe: 2, conteudo_sexual: 2, nudez_foto: 2 };
export const priorityFor = (reason) => PRIORITY_BY_REASON[reason] ?? 3;

export async function logDecision(db, { actor = null, action, target = null, report = null, reason = null, data = {} }) {
  await db.query(
    'INSERT INTO moderation_log (actor_id, action, target_id, report_id, reason, data) VALUES ($1,$2,$3,$4,$5,$6)',
    [actor, action, target, report, reason, JSON.stringify(data)]);
}

export async function openReport(db, { reporter = null, reported, reason, details = null, evidence = [], photo = null, priority }) {
  const p = priority ?? priorityFor(reason);
  const { rows: [r] } = await db.query(
    `INSERT INTO reports (reporter_id, reported_id, reason, details, evidence, source, priority, due_at, photo_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7, now() + make_interval(hours => $8), $9) RETURNING id`,
    [reporter, reported, reason, details, JSON.stringify(evidence), reporter ? 'pessoa' : 'automatica', p, PRIORITY_HOURS[p], photo]);
  if (!reporter) await logDecision(db, { action: 'sinalizacao_automatica', target: reported, report: r.id, reason: details });
  return r.id;
}

// ---- Nudez em fotos ----------------------------------------------------------

let classifier;
async function loadClassifier() {
  const { pipeline, env } = await import('@huggingface/transformers');
  env.cacheDir = config.moderation.modelsDir;
  return pipeline('image-classification', config.moderation.nudityModel, { dtype: 'q8' });
}

// Probabilidade (0 a 1) de a foto ter nudez. null = detecção desligada ou falhou:
// nesse caso a foto entra normalmente (uma falha do modelo não pode travar cadastros).
export async function nudityScore(buf, log) {
  if (!config.moderation.nudity) return null;
  try {
    classifier ??= loadClassifier();
    const { RawImage } = await import('@huggingface/transformers');
    const { data, info } = await sharp(buf).resize(224, 224, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const out = await (await classifier)(new RawImage(new Uint8ClampedArray(data), info.width, info.height, 3), { top_k: null });
    return out.find((o) => o.label === 'nsfw')?.score ?? 0;
  } catch (err) {
    classifier = undefined;
    log?.error({ err }, 'detecção de nudez indisponível');
    return null;
  }
}

// Baixa e carrega o modelo na subida do servidor, para a primeira foto não esperar.
export function warmUpNudity(log) {
  if (!config.moderation.nudity) return;
  nudityScore(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>'), log)
    .then((s) => s !== null && log.info('detecção de nudez pronta'));
}

// ---- Foto repetida -------------------------------------------------------------

// dHash de 64 bits como bigint com sinal (o tipo bigint do Postgres)
export async function dhash(buf) {
  const px = await sharp(buf).grayscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer();
  let h = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) h = (h << 1n) | (px[y * 9 + x] > px[y * 9 + x + 1] ? 1n : 0n);
  return BigInt.asIntN(64, h).toString();
}

// Fotos de outras contas a até 6 bits de distância (mesma foto, mesmo recortada ou recomprimida)
export async function findPhotoCopies(db, userId, hash) {
  const { rows } = await db.query(
    `SELECT DISTINCT user_id FROM photos
     WHERE user_id <> $1 AND dhash IS NOT NULL AND bit_count((dhash # $2::bigint)::bit(64)) <= 6`, [userId, hash]);
  return rows.map((r) => r.user_id);
}

// ---- Golpe em mensagens ----------------------------------------------------------

// Quem manda conversa de dinheiro/investimento para 3+ pessoas em 24 h vira caso na fila.
// Um caso aberto por vez por pessoa, para não lotar a fila.
export async function checkScamPattern(db, senderId) {
  const { rows } = await db.query(
    `SELECT DISTINCT ON (match_id) match_id, body, created_at FROM messages
     WHERE sender_id = $1 AND created_at > now() - interval '24 hours'
       AND warnings && ARRAY['dinheiro','investimento']
     ORDER BY match_id, created_at DESC`, [senderId]);
  if (rows.length < 3) return null;
  const open = await db.query(
    `SELECT 1 FROM reports WHERE reported_id = $1 AND source = 'automatica' AND reason = 'golpe' AND status = 'aberta'`, [senderId]);
  if (open.rowCount) return null;
  return openReport(db, {
    reported: senderId,
    reason: 'golpe',
    details: `Detecção automática: falou de dinheiro ou investimento com ${rows.length} pessoas diferentes em 24 horas.`,
    evidence: rows.map((r) => ({ de: 'denunciado', texto: r.body, em: r.created_at })),
  });
}
