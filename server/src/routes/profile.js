// SPDX-License-Identifier: AGPL-3.0-or-later
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { config } from '../config.js';
import { deletePhoto, readPhoto, savePhoto } from '../storage.js';
import { dhash, findPhotoCopies, openReport } from '../moderation.js';
import { photoUrl, refreshOnboarded } from '../profiles.js';
import { consentPending, TERMS_VERSION } from '../privacy.js';
import { ageFrom, fail, roundCoord, uuid } from '../util.js';

const GENDERS = ['mulher', 'homem', 'nao_binario'];
// Opcional e escondida por padrão. 'outra' cobre o que a lista não alcança.
export const ORIENTATIONS = ['hetero', 'gay', 'lesbica', 'bi', 'pan', 'assexual', 'demissexual', 'queer', 'questionando', 'outra'];
const optText = (v, max) => { const s = String(v ?? '').trim().slice(0, max); return s || null; };
const INTENTS = ['serio', 'casual', 'amizade', 'descobrindo'];
const MAX_PHOTOS = 6;
const FLAGGED_NOTICE = 'Esta foto pode ter nudez e ficou escondida até a moderação olhar (até 12 horas). Fotos de perfil não podem ter nudez.';

export default async function profileRoutes(app) {
  const db = app.db;

  app.get('/perguntas', async () => (await db.query('SELECT id, text AS texto, options AS opcoes FROM questions ORDER BY id')).rows);

  app.get('/eu', { preHandler: app.requireUser }, async (req) => {
    const u = req.user;
    const photos = (await db.query('SELECT id, filename, review, description FROM photos WHERE user_id = $1 ORDER BY position', [u.id])).rows;
    const answers = (await db.query('SELECT question_id, option, important FROM answers WHERE user_id = $1', [u.id])).rows;
    const notices = (await db.query('SELECT id, kind, body, created_at FROM notices WHERE user_id = $1 AND seen_at IS NULL ORDER BY created_at', [u.id])).rows;
    return {
      id: u.id,
      email: u.email,
      admin: u.is_admin,
      status: u.status,
      motivo_suspensao: u.suspended_reason,
      recurso_enviado: Boolean(u.appeal_at),
      perfil_completo: u.onboarded,
      idade_verificada: Boolean(u.age_verified_at) || config.ageVerification === 'desligada',
      consentimento_pendente: consentPending(u),
      consentimento: {
        versao_termos_atual: TERMS_VERSION,
        termos_aceitos_em: u.terms_accepted_at,
        termos_versao_aceita: u.terms_version,
        dados_sensiveis_em: u.sensitive_consent_at,
      },
      nome: u.display_name,
      nascimento: u.birthdate,
      genero: u.gender,
      identidade_genero: u.gender_identity,
      pronomes: u.pronouns,
      orientacao: u.orientation,
      mostrar_orientacao: u.show_orientation,
      interesse: u.interested_in,
      intencao: u.intent,
      bio: u.bio,
      cidade: u.city,
      tem_localizacao: u.lat != null,
      idade_min: u.age_min,
      idade_max: u.age_max,
      distancia_max_km: u.max_distance_km,
      discreto: u.discreet,
      fotos: photos.map((p) => ({ id: p.id, url: photoUrl(p.filename), em_analise: p.review === 'em_analise', descricao: p.description })),
      respostas: answers.map((a) => ({ pergunta_id: a.question_id, opcao: a.option, importante: a.important })),
      avisos: notices.map((n) => ({ id: n.id, tipo: n.kind, texto: n.body, em: n.created_at })),
    };
  });

  app.post('/eu/avisos/:id/visto', { preHandler: app.requireUser }, async (req) => {
    await db.query('UPDATE notices SET seen_at = now() WHERE id = $1 AND user_id = $2 AND seen_at IS NULL',
      [uuid(req.params.id, 'Aviso'), req.user.id]);
    return { ok: true };
  });

  app.put('/eu/perfil', { preHandler: app.requireUser }, async (req) => {
    const b = req.body || {};
    const u = req.user;
    if (consentPending(u)) fail(403, 'Aceite os termos e autorize o uso de gênero e interesse antes de montar o perfil.');
    const name = String(b.nome ?? u.display_name ?? '').trim();
    if (!name || name.length > 40) fail(400, 'Nome deve ter entre 1 e 40 caracteres.');

    let birthdate = u.birthdate;
    if (b.nascimento !== undefined) {
      if (u.birthdate && u.birthdate !== b.nascimento) fail(400, 'A data de nascimento não pode ser alterada depois do cadastro.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(b.nascimento || '')) fail(400, 'Data de nascimento inválida.');
      birthdate = b.nascimento;
    }
    if (!birthdate) fail(400, 'Informe a data de nascimento.');
    // A data declarada é só o primeiro filtro: a verificação com documento (routes/age.js)
    // libera o uso e substitui esta data pela do documento.
    const age = ageFrom(birthdate);
    if (age < 18) fail(403, 'O Laço é só para maiores de 18 anos.');
    if (age > 110) fail(400, 'Data de nascimento inválida.');

    const gender = b.genero ?? u.gender;
    if (!GENDERS.includes(gender)) fail(400, 'Gênero inválido.');
    const interested = b.interesse ?? u.interested_in;
    if (!Array.isArray(interested) || interested.length === 0 || !interested.every((g) => GENDERS.includes(g))) {
      fail(400, 'Escolha por quem você tem interesse.');
    }
    const identity = b.identidade_genero !== undefined ? optText(b.identidade_genero, 40) : u.gender_identity;
    const pronouns = b.pronomes !== undefined ? optText(b.pronomes, 30) : u.pronouns;
    const orientation = b.orientacao ?? u.orientation;
    if (!Array.isArray(orientation) || !orientation.every((o) => ORIENTATIONS.includes(o))) fail(400, 'Orientação inválida.');
    const showOrientation = orientation.length > 0 && Boolean(b.mostrar_orientacao ?? u.show_orientation);
    const intent = b.intencao ?? u.intent;
    if (!INTENTS.includes(intent)) fail(400, 'Intenção inválida.');
    const bio = String(b.bio ?? u.bio ?? '').trim().slice(0, 500);
    const city = String(b.cidade ?? u.city ?? '').trim().slice(0, 80);
    if (!city) fail(400, 'Informe sua cidade.');
    const ageMin = Math.max(18, Number(b.idade_min ?? u.age_min));
    const ageMax = Math.min(99, Number(b.idade_max ?? u.age_max));
    if (!(ageMin <= ageMax)) fail(400, 'Faixa de idade inválida.');
    const maxKm = Math.min(500, Math.max(1, Number(b.distancia_max_km ?? u.max_distance_km)));
    const discreet = Boolean(b.discreto ?? u.discreet);

    let lat = u.lat, lon = u.lon;
    if (b.localizacao === null) { lat = null; lon = null; }
    else if (b.localizacao) { lat = roundCoord(b.localizacao.lat); lon = roundCoord(b.localizacao.lon); }

    await db.query(
      `UPDATE users SET display_name=$2, birthdate=$3, gender=$4, interested_in=$5, intent=$6, bio=$7, city=$8,
        age_min=$9, age_max=$10, max_distance_km=$11, discreet=$12, lat=$13, lon=$14,
        gender_identity=$15, pronouns=$16, orientation=$17, show_orientation=$18 WHERE id=$1`,
      [u.id, name, birthdate, gender, interested, intent, bio, city, ageMin, ageMax, maxKm, discreet, lat, lon,
        identity, pronouns, [...new Set(orientation)], showOrientation]);
    await refreshOnboarded(db, u.id);
    return { ok: true };
  });

  app.put('/eu/respostas', { preHandler: app.requireUser }, async (req) => {
    const list = Array.isArray(req.body?.respostas) ? req.body.respostas : fail(400, 'Lista de respostas inválida.');
    const questions = new Map((await db.query('SELECT id, options FROM questions')).rows.map((q) => [q.id, q]));
    await db.query('DELETE FROM answers WHERE user_id = $1', [req.user.id]);
    for (const a of list) {
      const q = questions.get(Number(a.pergunta_id));
      if (!q || !Number.isInteger(a.opcao) || a.opcao < 0 || a.opcao >= q.options.length) continue;
      await db.query('INSERT INTO answers (user_id, question_id, option, important) VALUES ($1,$2,$3,$4)',
        [req.user.id, q.id, a.opcao, Boolean(a.importante)]);
    }
    return { ok: true };
  });

  app.post('/eu/fotos', { preHandler: app.requireUser }, async (req) => {
    const { rows: [{ n }] } = await db.query('SELECT count(*)::int AS n FROM photos WHERE user_id = $1', [req.user.id]);
    if (n >= MAX_PHOTOS) fail(400, `Máximo de ${MAX_PHOTOS} fotos.`);
    const file = await req.file();
    if (!file) fail(400, 'Envie uma imagem.');
    const input = await file.toBuffer();
    const filename = `${randomUUID()}.webp`;
    let out;
    try {
      // Comprime (app leve para celular de entrada) e remove metadados,
      // inclusive a localização GPS que muitas fotos de celular carregam.
      out = await sharp(input, { limitInputPixels: 50_000_000 })
        .rotate()
        .resize({ width: 1080, height: 1350, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 78 })
        .toBuffer();
    } catch {
      fail(400, 'Não consegui ler essa imagem. Tente JPG, PNG ou WebP.');
    }
    await savePhoto(filename, out);
    const [score, hash] = await Promise.all([app.nudityScore(out, req.log), dhash(out)]);
    const flagged = score !== null && score >= config.moderation.nudityThreshold;
    const { rows: [p] } = await db.query(
      `INSERT INTO photos (user_id, position, filename, review, nsfw_score, dhash) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [req.user.id, n, filename, flagged ? 'em_analise' : 'ok', score, hash]);
    if (flagged) {
      await openReport(db, {
        reported: req.user.id, reason: 'nudez_foto', photo: p.id,
        details: `Detecção automática: possível nudez na foto de perfil (${Math.round(score * 100)}%). A foto está escondida até a decisão.`,
      });
    }
    const copies = await findPhotoCopies(db, req.user.id, hash);
    if (copies.length) {
      await openReport(db, {
        reported: req.user.id, reason: 'perfil_falso', photo: p.id,
        details: `Detecção automática: a mesma foto aparece em ${copies.length} outra(s) conta(s): ${copies.join(', ')}.`,
      });
    }
    await refreshOnboarded(db, req.user.id);
    if (flagged) return { id: p.id, url: photoUrl(filename), em_analise: true, aviso: FLAGGED_NOTICE };
    return { id: p.id, url: photoUrl(filename) };
  });

  // Descrição da foto para quem usa leitor de tela (vira o texto alternativo).
  app.put('/eu/fotos/:id', { preHandler: app.requireUser }, async (req) => {
    const upd = await db.query('UPDATE photos SET description = $3 WHERE id = $1 AND user_id = $2',
      [uuid(req.params.id, 'Foto'), req.user.id, optText(req.body?.descricao, 200)]);
    if (!upd.rowCount) fail(404, 'Foto não encontrada.');
    return { ok: true };
  });

  app.delete('/eu/fotos/:id', { preHandler: app.requireUser }, async (req) => {
    const { rows: [p] } = await db.query('DELETE FROM photos WHERE id = $1 AND user_id = $2 RETURNING filename',
      [req.params.id, req.user.id]);
    if (!p) fail(404, 'Foto não encontrada.');
    await deletePhoto(p.filename);
    await db.query(
      `UPDATE photos SET position = sub.rn - 1 FROM (
         SELECT id, row_number() OVER (ORDER BY position) AS rn FROM photos WHERE user_id = $1) sub
       WHERE photos.id = sub.id`, [req.user.id]);
    await refreshOnboarded(db, req.user.id);
    return { ok: true };
  });

  // Fotos só para quem está logado e não foi bloqueado pelo dono da foto.
  // Foto em análise: só o dono e a moderação veem.
  app.get('/fotos/:file', { preHandler: app.requireUser }, async (req, reply) => {
    const file = req.params.file;
    if (!/^[0-9a-f-]{36}\.webp$/.test(file)) fail(404, 'Não encontrado.');
    const { rows: [p] } = await db.query(
      `SELECT p.user_id FROM photos p WHERE p.filename = $1
         AND ($3 OR p.user_id = $2
           -- quem modera vê a foto do caso que está aberto com ela agora
           OR EXISTS (SELECT 1 FROM mod_assignments a JOIN reports r ON r.id = a.report_id
                      WHERE a.moderator_id = $2 AND a.voted_at IS NULL AND r.photo_id = p.id)
           OR (p.review = 'ok'
           AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = p.user_id AND b.blocked_id = $2)))`,
      [file, req.user.id, req.user.is_admin]);
    if (!p) fail(404, 'Não encontrado.');
    const buf = await readPhoto(file);
    if (!buf) fail(404, 'Não encontrado.');
    reply.header('Cache-Control', 'private, max-age=86400').type('image/webp');
    return reply.send(buf);
  });
}
