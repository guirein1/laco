// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setup, person } from './helpers.js';
import { config } from '../src/config.js';
import { openReport } from '../src/moderation.js';

const DEFAULTS = structuredClone(config.community.limits);
let ctx, m, den;
const next = async () => (await m.get('/api/moderacao/caso')).json();
const ago = (min) => new Date(Date.now() - min * 60e3);
async function report(reason) {
  const alvo = await person(ctx.app, `alvo${Math.random().toString(16).slice(2, 8)}@exemplo.com`, { genero: 'homem', interesse: ['mulher'] });
  return openReport(ctx.pool, { reporter: den.id, reported: alvo.id, reason, details: 'Teste.' });
}
// Caso já votado, de assigned a voted (minutos atrás), sobre um gabarito do motivo dado
async function worked(assigned, voted, reason = 'golpe') {
  const { rows: [g] } = await ctx.pool.query(`INSERT INTO mod_gold (reason, answer, active) VALUES ($1, 'arquivar', false) RETURNING id`, [reason]);
  await ctx.pool.query(
    `INSERT INTO mod_assignments (moderator_id, gold_id, role, assigned_at, due_at, vote, voted_at)
     VALUES ($1, $2, 'gabarito', $3, $3, 'arquivar', $4)`, [m.id, g.id, ago(assigned), ago(voted)]);
}

before(async () => {
  ctx = await setup();
  config.community.goldRate = 0;
  den = await person(ctx.app, 'den@exemplo.com', { cidade: 'Natal' });
  m = await person(ctx.app, 'm@exemplo.com', { cidade: 'Recife' });
  await ctx.pool.query('UPDATE users SET mod_level = 2, mod_since = now(), mod_trained_at = now() WHERE id = $1', [m.id]);
});
after(async () => { await ctx.close(); });
beforeEach(async () => {
  Object.assign(config.community.limits, DEFAULTS);
  await ctx.pool.query('DELETE FROM mod_assignments');
  await ctx.pool.query(`UPDATE reports SET status = 'arquivada' WHERE status = 'aberta'`);
});

test('limite de casos por dia para a fila', async () => {
  config.community.limits.dayCases = 3;
  await report('golpe');
  for (let i = 0; i < 3; i++) await worked(25, 20);
  const r = await next();
  assert.equal(r.caso, null);
  assert.match(r.mensagem, /limite de hoje/);
  const uso = (await m.get('/api/moderacao/eu')).json().uso;
  assert.equal(uso.hoje_casos, 3);
});

test('45 minutos seguidos exigem pausa de 15; o tempo de um caso tem teto', async () => {
  await report('golpe');
  await worked(61, 31);
  await worked(31, 1);
  const r = await next();
  assert.equal(r.caso, null);
  assert.match(r.mensagem, /pausa/);
  assert.ok(new Date(r.pausa_ate) - Date.now() > 13 * 60e3);
  // um caso de 2 horas conta só os 30 minutos do prazo
  await ctx.pool.query('DELETE FROM mod_assignments');
  await worked(150, 20);
  assert.equal((await m.get('/api/moderacao/eu')).json().uso.hoje_min, 30);
  assert.ok((await next()).caso);
});

test('limite de casos pesados por dia só tira nudez e violência da fila', async () => {
  config.community.limits.heavyCases = 1;
  await worked(25, 20, 'nudez_foto');
  await report('violencia');
  assert.equal((await next()).caso, null);
  await report('golpe');
  assert.equal((await next()).caso.motivo, 'Golpe ou pedido de dinheiro');
});

test('quem moderou 5 dias na semana descansa hoje', async () => {
  await report('golpe');
  for (let d = 1; d <= 5; d++) await worked(d * 1440 + 5, d * 1440);
  const r = await next();
  assert.equal(r.caso, null);
  assert.match(r.mensagem, /5 dias/);
});

test('pausar devolve o caso aberto; voltar libera a fila', async () => {
  await report('golpe');
  const { caso } = await next();
  assert.ok(caso);
  await m.post('/api/moderacao/pausa', { pausado: true });
  assert.match((await next()).mensagem, /pausada/);
  assert.equal((await ctx.pool.query('SELECT count(*)::int AS n FROM mod_assignments').then((x) => x.rows[0].n)), 0);
  assert.equal((await m.get('/api/moderacao/eu')).json().pausado, true);
  await m.post('/api/moderacao/pausa', { pausado: false });
  assert.ok((await next()).caso);
});

test('caso urgente sugere uma pausa depois do voto', async () => {
  await report('violencia');
  const { caso } = await next();
  const r = (await m.post(`/api/moderacao/caso/${caso.id}`, { voto: 'suspender', motivo: 'Ameaça explícita.' })).json();
  assert.equal(r.pausa_sugerida, true);
});

test('a instância não consegue configurar jornada longa', async () => {
  process.env.MOD_LIMITE_DIA_MIN = '600';
  const { config: c } = await import(`../src/config.js?x=${Date.now()}`);
  assert.equal(c.community.limits.dayMinutes, 240);
  delete process.env.MOD_LIMITE_DIA_MIN;
});
