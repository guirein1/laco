// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, login, client, person } from './helpers.js';
import { config } from '../src/config.js';
import { splitPot, currentMonth } from '../src/pot.js';

test('divisão: retorno decrescente, precisão ao quadrado e teto (exemplo do desenho)', () => {
  const { moderadores: [ana, bruno, carla], sobra_centavos } = splitPot(10000, [
    { id: 'ana', volume: 400, julgados: 100, acertos: 95 },
    { id: 'bruno', volume: 900, julgados: 100, acertos: 85 },
    { id: 'carla', volume: 100, julgados: 100, acertos: 98 },
  ], 0.25);
  assert.equal(Math.round(ana.pontos * 10) / 10, 18.1);
  assert.equal(Math.round(bruno.pontos * 10) / 10, 21.7);
  // sem teto, Bruno levaria 44% trabalhando mais que o dobro de Ana; com teto, os dois param em 25%
  assert.deepEqual([ana.parte_centavos, bruno.parte_centavos, carla.parte_centavos], [2500, 2500, 1946]);
  assert.equal(sobra_centavos, 10000 - 6946);
});

test('precisão abaixo de 80% não participa; pouco gabarito usa precisão provisória', () => {
  const { moderadores: [ruim, novo] } = splitPot(1000, [
    { id: 'ruim', volume: 100, julgados: 10, acertos: 7 },
    { id: 'novo', volume: 10, julgados: 2, acertos: 0 },
  ], 1);
  assert.equal(ruim.parte_centavos, 0);
  assert.equal(novo.provisoria, true);
  assert.equal(novo.parte_centavos, 1000);
});

let ctx, gestor, m1, m2;
before(async () => {
  ctx = await setup();
  await ctx.pool.query(`INSERT INTO users (email, is_admin) VALUES ('gestor@exemplo.com', true)`);
  gestor = client(ctx.app, (await login(ctx.app, 'gestor@exemplo.com')).cookie);
  m1 = await person(ctx.app, 'm1@exemplo.com');
  m2 = await person(ctx.app, 'm2@exemplo.com');
  await ctx.pool.query('UPDATE users SET mod_level = 2, mod_since = now(), mod_trained_at = now() WHERE id IN ($1, $2)', [m1.id, m2.id]);
  // m1: 16 casos, m2: 4 casos, este mês
  const { rows: [g] } = await ctx.pool.query(`INSERT INTO mod_gold (reason, answer, active) VALUES ('golpe', 'arquivar', false) RETURNING id`);
  for (const [who, n] of [[m1.id, 16], [m2.id, 4]]) {
    for (let i = 0; i < n; i++) {
      await ctx.pool.query(
        `INSERT INTO mod_assignments (moderator_id, gold_id, role, due_at, vote, voted_at) VALUES ($1, $2, 'par', now(), 'arquivar', now())`, [who, g.id]);
    }
  }
});
after(async () => { config.pot.mode = 'desligado'; await ctx.close(); });

test('gestor lança as contas do mês; outras pessoas não', async () => {
  const mes = currentMonth();
  assert.equal((await m1.post('/api/moderacao/contas', { mes, tipo: 'receita', categoria: 'apoio', descricao: 'Pix', valor: '200' })).statusCode, 403);
  assert.equal((await gestor.post('/api/moderacao/contas', { mes, tipo: 'custo', categoria: 'apoio', descricao: 'Errado', valor: 10 })).statusCode, 400);
  assert.equal((await gestor.post('/api/moderacao/contas', { mes, tipo: 'custo', categoria: 'servidor', descricao: 'VPS', valor: '-5' })).statusCode, 400);
  await gestor.post('/api/moderacao/contas', { mes, tipo: 'receita', categoria: 'apoio', descricao: 'Pix do mês', valor: '200,00' });
  await gestor.post('/api/moderacao/contas', { mes, tipo: 'custo', categoria: 'servidor', descricao: 'Energia do servidor', valor: 50 });
  const errado = (await gestor.post('/api/moderacao/contas', { mes, tipo: 'custo', categoria: 'outros', descricao: 'Lançado duas vezes', valor: 1 })).json();
  assert.equal((await gestor.del(`/api/moderacao/contas/${errado.id}`)).statusCode, 200);
  const contas = (await gestor.get(`/api/moderacao/contas?mes=${mes}`)).json();
  assert.equal(contas.lancamentos.length, 2);
});

test('painel público: desligado mostra só as contas; simulação mostra o pote em faixas, sem nomes', async () => {
  const pub = async () => (await ctx.app.inject({ method: 'GET', url: '/api/instancia/pote' })).json();
  let p = await pub();
  assert.deepEqual([p.receita_centavos, p.custos_centavos, p.reserva_centavos, p.pote_centavos], [20000, 5000, 1500, null]);

  config.pot.mode = 'simulacao';
  p = await pub();
  // líquido 150, reserva 10% = 15, pote = 70% de 135 = 94,50
  assert.equal(p.pote_centavos, 9450);
  assert.equal(p.moderadores_com_parte, 2);
  assert.match(p.aviso, /ninguém é pago/);
  assert.equal(JSON.stringify(p).includes(m1.id), false);
  assert.deepEqual(p.faixas.map((f) => f.pessoas), [0, 2, 0, 0]);

  // √16 = 4 pontos, √4 = 2 pontos (precisão provisória 90%): 2/3 e 1/3, com teto de 25% (2362)
  const e1 = (await m1.get('/api/moderacao/eu')).json().pote;
  const e2 = (await m2.get('/api/moderacao/eu')).json().pote;
  assert.equal(e1.parte_prevista_centavos, 2362);
  assert.equal(e2.parte_prevista_centavos, 2362);
  assert.equal(e1.precisao_provisoria, true);
  // a sobra do teto volta para a reserva
  assert.equal((await pub()).reserva_centavos, 1500 + 9450 - 2 * 2362);
});
