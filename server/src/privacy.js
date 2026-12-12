// SPDX-License-Identifier: AGPL-3.0-or-later
// LGPD: versão dos termos, consentimento, exclusão de conta e prazos de retenção.
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';
import { deleteCheckFiles } from './routes/age.js';

// Mude ao alterar web/termos.html ou web/privacidade.html: todo mundo aceita de novo.
export const TERMS_VERSION = '2026-12-12';

// Prazos publicados na política de privacidade (GET /api/instancia).
// Dados sem prazo aqui ficam enquanto a conta existir.
export const RETENTION = {
  codigos_de_login_dias: 1,
  sugestoes_dias: 30,
  agora_nao_dias: 180,
  provas_de_denuncia_dias_apos_decisao: 180,
  conta_inativa_dias: config.inactiveAccountDays,
};

export const consentPending = (u) => u.terms_version !== TERMS_VERSION || !u.sensitive_consent_at;

export async function logConsent(db, userId, kind, granted) {
  await db.query('INSERT INTO consent_events (user_id, kind, version, granted) VALUES ($1, $2, $3, $4)',
    [userId, kind, TERMS_VERSION, granted]);
}

// Apaga a conta e tudo o que depende dela (o banco apaga em cascata), mais os arquivos das fotos.
export async function deleteUser(db, user) {
  const { rows: photos } = await db.query('SELECT filename FROM photos WHERE user_id = $1', [user.id]);
  const { rows: checks } = await db.query('SELECT doc_file, selfie_file FROM age_checks WHERE user_id = $1', [user.id]);
  await db.query('DELETE FROM users WHERE id = $1', [user.id]);
  await db.query('DELETE FROM login_codes WHERE email = $1', [user.email]);
  for (const p of photos) await unlink(path.join(config.uploadsDir, p.filename)).catch(() => {});
  await deleteCheckFiles(checks);
}

// Roda a cada poucas horas (index.js). Devolve quantas linhas cada regra apagou.
export async function purgeExpired(db) {
  const r = RETENTION;
  const n = async (sql, params = []) => (await db.query(sql, params)).rowCount;
  const out = {
    codigos: await n(`DELETE FROM login_codes WHERE created_at < now() - make_interval(days => $1)`, [r.codigos_de_login_dias]),
    sessoes: await n('DELETE FROM sessions WHERE expires_at < now()'),
    codigos_sms: await n('DELETE FROM phone_codes WHERE expires_at < now()'),
    sugestoes: await n(`DELETE FROM suggestions WHERE day < (now() - make_interval(days => $1))::date`, [r.sugestoes_dias]),
    agora_nao: await n(`DELETE FROM passes WHERE created_at < now() - make_interval(days => $1)`, [r.agora_nao_dias]),
    // A denúncia e a decisão ficam (histórico da moderação); detalhes e mensagens anexadas saem.
    provas: await n(
      `UPDATE reports SET evidence = '[]', details = NULL
       WHERE status <> 'aberta' AND resolved_at < now() - make_interval(days => $1)
         AND (evidence <> '[]' OR details IS NOT NULL)`, [r.provas_de_denuncia_dias_apos_decisao]),
    contas_inativas: 0,
  };
  if (r.conta_inativa_dias > 0) {
    const { rows } = await db.query(
      `SELECT id, email FROM users WHERE last_seen_at < now() - make_interval(days => $1)`, [r.conta_inativa_dias]);
    for (const u of rows) await deleteUser(db, u);
    out.contas_inativas = rows.length;
  }
  return out;
}
