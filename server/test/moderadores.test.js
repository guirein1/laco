// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, login, client, person } from './helpers.js';

let ctx, gestor;
before(async () => {
  ctx = await setup();
  await ctx.pool.query(`INSERT INTO users (email, is_admin) VALUES ('gestor@exemplo.com', true)`);
  gestor = client(ctx.app, (await login(ctx.app, 'gestor@exemplo.com')).cookie);
});
after(async () => { await ctx.close(); });

// Pessoa com conta antiga o bastante para se candidatar
async function veteran(email) {
  const p = await person(ctx.app, email);
  await ctx.pool.query(`UPDATE users SET created_at = now() - interval '100 days' WHERE id = $1`, [p.id]);
  return p;
}
const apply = (p) => p.post('/api/moderacao/candidatura', {
  motivacao: 'Quero ajudar a manter o app seguro para todo mundo.', disponibilidade: '2 horas por semana', aceito_codigo: true,
});
const pendingOf = async (c, id) => (await c.get('/api/moderacao/candidaturas')).json().find((a) => a.nome === id);

test('conta nova não pode se candidatar; conta antiga pode, uma vez', async () => {
  const nova = await person(ctx.app, 'nova@exemplo.com');
  const eu = (await nova.get('/api/moderacao/eu')).json();
  assert.equal(eu.nivel, 0);
  assert.equal(eu.pode_se_candidatar, false);
  assert.match(eu.motivo, /90 dias/);
  assert.equal((await apply(nova)).statusCode, 403);

  const ana = await veteran('ana@exemplo.com');
  assert.equal((await ana.get('/api/moderacao/eu')).json().pode_se_candidatar, true);
  const sem = await ana.post('/api/moderacao/candidatura', { motivacao: 'Quero ajudar a manter o app seguro.', disponibilidade: '1h', aceito_codigo: false });
  assert.equal(sem.statusCode, 400);
  assert.equal((await apply(ana)).statusCode, 200);
  assert.equal((await apply(ana)).statusCode, 409);
  assert.match((await ana.get('/api/moderacao/eu')).json().motivo, /em análise/);
  // quem não modera não vê candidaturas
  assert.equal((await ana.get('/api/moderacao/candidaturas')).statusCode, 403);
});

test('gestor aprova direto; aprendiz não vê candidaturas nem a fila antiga', async () => {
  const ana = (await gestor.get('/api/moderacao/candidaturas')).json().find((a) => a.nome === 'ana');
  assert.match(ana.motivacao, /seguro/);
  assert.equal(ana.email, undefined);
  const r = await gestor.post(`/api/moderacao/candidaturas/${ana.id}`, { acao: 'aprovar', caminho: 'entrevista' });
  assert.equal(r.json().status, 'aprovada');
  const { rows: [u] } = await ctx.pool.query(`SELECT id, mod_level FROM users WHERE email = 'ana@exemplo.com'`);
  assert.equal(u.mod_level, 1);
  const anaC = client(ctx.app, (await login(ctx.app, 'ana@exemplo.com')).cookie);
  assert.equal((await anaC.get('/api/moderacao/eu')).json().nivel_nome, 'Aprendiz');
  assert.equal((await anaC.get('/api/moderacao/candidaturas')).statusCode, 403);
  assert.equal((await anaC.get('/api/moderacao/denuncias')).statusCode, 403);
  const reg = (await gestor.get(`/api/moderacao/registro?pessoa=${u.id}`)).json();
  assert.equal(reg[0].acao, 'moderador_aprovado');
  assert.equal(reg[0].dados.caminho, 'entrevista');
});

test('indicação: dois moderadores de nível 2 aprovam; ninguém apoia a si mesmo', async () => {
  const m1 = await veteran('m1@exemplo.com');
  const m2 = await veteran('m2@exemplo.com');
  await ctx.pool.query(`UPDATE users SET mod_level = 2 WHERE id IN ($1, $2)`, [m1.id, m2.id]);
  const bia = await veteran('bia@exemplo.com');
  await apply(bia);
  const app1 = await pendingOf(m1, 'bia');
  // entrevista só nível 3
  assert.equal((await m1.post(`/api/moderacao/candidaturas/${app1.id}`, { acao: 'apoiar', caminho: 'entrevista' })).statusCode, 403);
  // moderador não aprova direto
  assert.equal((await m1.post(`/api/moderacao/candidaturas/${app1.id}`, { acao: 'aprovar' })).statusCode, 403);
  const r1 = (await m1.post(`/api/moderacao/candidaturas/${app1.id}`, { acao: 'apoiar', caminho: 'indicacao' })).json();
  assert.deepEqual([r1.status, r1.faltam], ['pendente', 1]);
  // apoiar de novo não conta duas vezes
  assert.equal((await m1.post(`/api/moderacao/candidaturas/${app1.id}`, { acao: 'apoiar', caminho: 'indicacao' })).json().faltam, 1);
  assert.deepEqual((await pendingOf(m2, 'bia')).apoios, [{ caminho: 'indicacao', meu: false }]);
  const r2 = (await m2.post(`/api/moderacao/candidaturas/${app1.id}`, { acao: 'apoiar', caminho: 'indicacao' })).json();
  assert.equal(r2.status, 'aprovada');
  assert.equal((await bia.get('/api/moderacao/eu')).json().nivel, 1);

  // a própria candidatura: moderador de nível 2 que se candidata de novo não existe (já modera), então testa com o gestor
  const { rows: [g] } = await ctx.pool.query(`SELECT id FROM users WHERE email = 'gestor@exemplo.com'`);
  const { rows: [a] } = await ctx.pool.query(
    `INSERT INTO mod_applications (user_id, motivation, availability) VALUES ($1,'x','y') RETURNING id`, [g.id]);
  assert.equal((await gestor.post(`/api/moderacao/candidaturas/${a.id}`, { acao: 'aprovar' })).statusCode, 403);
});

test('recusa mostra o motivo; nível 3 exige termo; remoção com banimento impede nova candidatura', async () => {
  const caio = await veteran('caio@exemplo.com');
  await apply(caio);
  const c = (await gestor.get('/api/moderacao/candidaturas')).json().find((a) => a.nome === 'caio');
  assert.equal((await gestor.post(`/api/moderacao/candidaturas/${c.id}`, { acao: 'recusar' })).statusCode, 400);
  await gestor.post(`/api/moderacao/candidaturas/${c.id}`, { acao: 'recusar', motivo: 'Pouca disponibilidade agora.' });
  const eu = (await caio.get('/api/moderacao/eu')).json();
  assert.deepEqual([eu.candidatura.status, eu.candidatura.motivo], ['recusada', 'Pouca disponibilidade agora.']);
  assert.equal(eu.pode_se_candidatar, true);

  const ana = client(ctx.app, (await login(ctx.app, 'ana@exemplo.com')).cookie);
  const { rows: [u] } = await ctx.pool.query(`SELECT id FROM users WHERE email = 'ana@exemplo.com'`);
  const sobe = (nivel, extra = {}) => gestor.put(`/api/moderacao/moderadores/${u.id}`, { nivel, motivo: 'Mudança de nível.', ...extra });
  assert.equal((await sobe(3)).statusCode, 400);
  assert.equal((await ana.post('/api/moderacao/termo', { aceito: true })).statusCode, 200);
  assert.equal((await sobe(3)).statusCode, 200);
  assert.equal((await ana.get('/api/moderacao/eu')).json().nivel, 3);
  assert.ok((await gestor.get('/api/moderacao/moderadores')).json().some((m) => m.id === u.id && m.termo_assinado));

  assert.equal((await sobe(0, { banir: true })).statusCode, 200);
  const depois = (await ana.get('/api/moderacao/eu')).json();
  assert.equal(depois.nivel, 0);
  assert.equal(depois.pode_se_candidatar, false);
  assert.match(depois.motivo, /removido/);
});
