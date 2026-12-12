// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.LACO_SMS = 'memoria';
process.env.PHONE_HASH_KEY = 'chave-de-teste';
const { setup, person } = await import('./helpers.js');
const { smsOutbox, normalizePhoneBR } = await import('../src/sms.js');

let ctx;
before(async () => { ctx = await setup(); });
after(async () => { await ctx.close(); });

const lastCode = () => smsOutbox.at(-1).text.match(/(\d{6})/)[1];

test('normaliza celular brasileiro', () => {
  assert.equal(normalizePhoneBR('(11) 91234-5678'), '+5511912345678');
  assert.equal(normalizePhoneBR('+55 11 91234 5678'), '+5511912345678');
  assert.equal(normalizePhoneBR('1132345678'), null, 'fixo não recebe SMS');
  assert.equal(normalizePhoneBR('123'), null);
});

test('confirma telefone por SMS, guarda só o hash e um número vale para uma conta', async () => {
  const { app, pool } = ctx;
  const ana = await person(app, 'ana@exemplo.com');
  assert.equal((await ana.get('/api/eu/telefone')).json().disponivel, true);

  assert.equal((await ana.post('/api/eu/telefone/codigo', { telefone: '(11) 91234-5678' })).statusCode, 200);
  assert.equal(smsOutbox.at(-1).to, '+5511912345678');
  assert.equal((await ana.post('/api/eu/telefone/verificar', { codigo: '000000' === lastCode() ? '111111' : '000000' })).statusCode, 400);
  assert.equal((await ana.post('/api/eu/telefone/verificar', { codigo: lastCode() })).statusCode, 200);
  assert.ok((await ana.get('/api/eu/telefone')).json().confirmado_em);

  const { rows: [u] } = await pool.query('SELECT phone_hash FROM users WHERE id = $1', [ana.id]);
  assert.match(u.phone_hash, /^[0-9a-f]{64}$/);
  assert.doesNotMatch(JSON.stringify(u), /91234/);

  const bia = await person(app, 'bia@exemplo.com', { genero: 'homem', interesse: ['mulher'] });
  assert.equal((await bia.post('/api/eu/telefone/codigo', { telefone: '11912345678' })).statusCode, 409);
  const card = (await bia.get('/api/hoje')).json().sugestoes.find((p) => p.id === ana.id);
  assert.equal(card.telefone_confirmado, true);

  // não é login: não existe rota de entrar por telefone
  assert.equal((await app.inject({ method: 'POST', url: '/api/entrar/telefone', payload: { telefone: '11912345678' } })).statusCode, 404);
});
