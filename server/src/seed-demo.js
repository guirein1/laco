// SPDX-License-Identifier: AGPL-3.0-or-later
// Cria perfis de demonstração para testar o app localmente.
// Uso: docker compose exec app node src/seed-demo.js [cidade]
// Os perfis de demonstração usam e-mails @demo.laco e podem ser apagados com:
//   DELETE FROM users WHERE email LIKE '%@demo.laco';
import { TERMS_VERSION } from './privacy.js';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';
import { config } from './config.js';
import { createPool } from './db.js';
import { migrate } from './migrate.js';

const city = process.argv[2] || 'Curitiba';
const NAMES = [
  ['Ana', 'mulher', ['homem']], ['Beatriz', 'mulher', ['homem', 'mulher']], ['Carla', 'mulher', ['mulher']],
  ['Daniela', 'mulher', ['homem']], ['Eduarda', 'mulher', ['homem']], ['Fernanda', 'mulher', ['homem', 'nao_binario']],
  ['Bruno', 'homem', ['mulher']], ['Caio', 'homem', ['mulher']], ['Diego', 'homem', ['homem']],
  ['Felipe', 'homem', ['mulher']], ['Gustavo', 'homem', ['mulher', 'homem']], ['Henrique', 'homem', ['mulher']],
  ['Iara', 'nao_binario', ['mulher', 'homem', 'nao_binario']], ['Joca', 'nao_binario', ['mulher', 'nao_binario']],
];
const INTENTS = ['serio', 'serio', 'descobrindo', 'casual', 'amizade'];
const COLORS = ['#b3364a', '#2f6f8f', '#3f7d4e', '#8a5a2b', '#6b4c9a', '#a0522d', '#2b7a78'];
const BIOS = [
  'Gosto de feira de domingo, café coado e conversa sem pressa.',
  'Trilha no fim de semana, série durante a semana.',
  'Aprendendo a cozinhar. Aceito voluntários para provar.',
  'Música ao vivo, livro bom e gente que ri fácil.',
  'Tenho um cachorro que manda em casa.',
];

const pool = createPool();
await migrate(pool);
let n = 0;
for (const [i, [name, gender, interested]] of NAMES.entries()) {
  const email = `${name.toLowerCase()}.${city.toLowerCase().replace(/\W/g, '')}@demo.laco`;
  const year = 1985 + (i * 3) % 18;
  const { rows: [u] } = await pool.query(
    `INSERT INTO users (email, display_name, birthdate, gender, interested_in, intent, bio, city, onboarded,
       terms_version, terms_accepted_at, sensitive_consent_at, age_verified_at, age_verified_method)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,$9,now(),now(),now(),'demonstracao') ON CONFLICT (email) DO NOTHING RETURNING id`,
    [email, name, `${year}-0${1 + (i % 9)}-15`, gender, interested, INTENTS[i % INTENTS.length], BIOS[i % BIOS.length], city, TERMS_VERSION]);
  if (!u) continue;
  const filename = `${randomUUID()}.webp`;
  const color = COLORS[i % COLORS.length];
  // Foto de demonstração: só formas, sem texto (não depende de fontes instaladas)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="864" height="1080"><rect width="100%" height="100%" fill="${color}"/>
    <circle cx="432" cy="420" r="170" fill="#ffffff" fill-opacity=".85"/>
    <ellipse cx="432" cy="980" rx="320" ry="330" fill="#ffffff" fill-opacity=".85"/></svg>`;
  await sharp(Buffer.from(svg)).webp({ quality: 70 }).toFile(path.join(config.uploadsDir, filename));
  await pool.query('INSERT INTO photos (user_id, position, filename) VALUES ($1, 0, $2)', [u.id, filename]);
  for (let q = 1; q <= 15; q++) {
    if ((q + i) % 3 === 0) continue;
    await pool.query('INSERT INTO answers (user_id, question_id, option, important) VALUES ($1,$2,$3,$4)',
      [u.id, q, (q * (i + 1)) % 3, q % 5 === 0]);
  }
  n++;
}
console.log(`${n} perfis de demonstração criados em ${city}.`);
await pool.end();
