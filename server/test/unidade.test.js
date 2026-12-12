// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectWarnings } from '../src/scam.js';
import { intentsCompatible, buildDailyBatch, LIMITS } from '../src/matching.js';
import { distanceBand, roundCoord } from '../src/util.js';

test('alerta de golpe', () => {
  assert.deepEqual(detectWarnings('Oi, tudo bem? Adorei seu perfil'), []);
  assert.ok(detectWarnings('me passa sua chave pix').includes('dinheiro'));
  assert.ok(detectWarnings('Preciso de um empréstimo urgente').includes('dinheiro'));
  assert.ok(detectWarnings('Tenho uma plataforma de investimento com lucro garantido').includes('investimento'));
  assert.ok(detectWarnings('olha isso bit.ly/abc').includes('link'));
  assert.ok(detectWarnings('me chama no zap').includes('outro_app'));
  assert.ok(detectWarnings('me faz uma transferência de R$ 300').includes('dinheiro'));
});

test('intenções compatíveis', () => {
  assert.ok(intentsCompatible('serio', 'serio'));
  assert.ok(intentsCompatible('serio', 'descobrindo'));
  assert.ok(!intentsCompatible('serio', 'casual'));
  assert.ok(!intentsCompatible('amizade', 'descobrindo'));
});

test('distância só em faixas e coordenada arredondada', () => {
  assert.equal(distanceBand(3.2), 'a menos de 5 km');
  assert.equal(roundCoord(-25.428954), -25.43);
});

test('teto de exposição e prioridade para quem curtiu', () => {
  const me = { intent: 'serio', max_distance_km: 50, answers: new Map() };
  const mk = (id, extra) => ({ id, intent: 'serio', max_distance_km: 50, answers: new Map(), distance_km: 2, ...extra });
  const batch = buildDailyBatch(me, [
    mk('popular', { exposure_today: LIMITS.teto_exposicao_dia, likes_30d: 500 }),
    mk('curtiu', { exposure_today: LIMITS.teto_exposicao_dia + 5, liked_me: true }),
    mk('invisivel', { exposure_7d: 0 }),
    mk('normal', { exposure_7d: 100 }),
  ], { questions: new Map() });
  const ids = batch.map((b) => b.id);
  assert.ok(!ids.includes('popular'));
  assert.equal(ids[0], 'curtiu');
  assert.ok(ids.indexOf('invisivel') < ids.indexOf('normal'));
});

test('popularidade tem peso máximo limitado', () => {
  const me = { intent: 'serio', max_distance_km: 50, answers: new Map() };
  const base = { intent: 'serio', max_distance_km: 50, answers: new Map(), distance_km: 2, exposure_7d: 0 };
  const [a] = buildDailyBatch(me, [{ ...base, id: 'a', likes_30d: 0 }], { questions: new Map() });
  const [b] = buildDailyBatch(me, [{ ...base, id: 'b', likes_30d: 10000 }], { questions: new Map() });
  assert.ok(b.score - a.score <= LIMITS.peso_max_popularidade + 1e-9);
});

test('dHash: mesma foto recomprimida fica perto; fotos diferentes ficam longe', async () => {
  const { default: sharp } = await import('sharp');
  const { dhash } = await import('../src/moderation.js');
  const { randomPhoto } = await import('./helpers.js');
  const a = await randomPhoto();
  const b = await randomPhoto();
  const aSmall = await sharp(a).resize(200).webp({ quality: 40 }).toBuffer();
  const dist = (x, y) => [...(BigInt.asUintN(64, BigInt(x)) ^ BigInt.asUintN(64, BigInt(y))).toString(2)].filter((c) => c === '1').length;
  assert.ok(dist(await dhash(a), await dhash(aSmall)) <= 6);
  assert.ok(dist(await dhash(a), await dhash(b)) > 6);
});
