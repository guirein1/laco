// SPDX-License-Identifier: AGPL-3.0-or-later
// Monta o cartão de perfil que outra pessoa vê. Nunca inclui e-mail,
// data de nascimento exata nem localização: só idade e faixa de distância.
import { ageFrom, distanceBand, distanceKm } from './util.js';

export const photoUrl = (filename) => `/api/fotos/${filename}`;

export async function loadCards(db, viewer, ids) {
  if (ids.length === 0) return new Map();
  const { rows: users } = await db.query(
    `SELECT id, display_name, birthdate, gender, gender_identity, pronouns, orientation, show_orientation, phone_verified_at, intent, bio, city, lat, lon
     FROM users WHERE id = ANY($1)`, [ids]);
  const { rows: photos } = await db.query(
    `SELECT id, user_id, filename, description FROM photos WHERE user_id = ANY($1) AND review = 'ok' ORDER BY position`, [ids]);
  const { rows: answers } = await db.query(
    `SELECT a.user_id, a.question_id, a.option, q.text, q.options FROM answers a
     JOIN questions q ON q.id = a.question_id WHERE a.user_id = ANY($1) ORDER BY a.question_id`, [ids]);
  const cards = new Map();
  for (const u of users) {
    cards.set(u.id, {
      id: u.id,
      nome: u.display_name,
      idade: u.birthdate ? ageFrom(u.birthdate) : null,
      genero: u.gender,
      identidade_genero: u.gender_identity,
      pronomes: u.pronouns,
      orientacao: u.show_orientation ? u.orientation : [],
      telefone_confirmado: Boolean(u.phone_verified_at),
      intencao: u.intent,
      bio: u.bio,
      cidade: u.city,
      distancia: distanceBand(distanceKm(viewer, u)),
      fotos: [],
      respostas: [],
    });
  }
  for (const p of photos) cards.get(p.user_id)?.fotos.push({ id: p.id, url: photoUrl(p.filename), descricao: p.description });
  for (const a of answers) {
    cards.get(a.user_id)?.respostas.push({ pergunta_id: a.question_id, pergunta: a.text, resposta: a.options[a.option] });
  }
  return cards;
}

export async function refreshOnboarded(db, userId) {
  await db.query(
    `UPDATE users u SET onboarded = (
       u.display_name IS NOT NULL AND u.birthdate IS NOT NULL AND u.gender IS NOT NULL
       AND cardinality(u.interested_in) > 0 AND u.intent IS NOT NULL AND u.city IS NOT NULL
       AND EXISTS (SELECT 1 FROM photos p WHERE p.user_id = u.id AND p.review = 'ok'))
     WHERE u.id = $1`, [userId]);
}
