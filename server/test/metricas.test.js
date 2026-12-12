// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, person } from './helpers.js';
import { clearNumbersCache } from '../src/metrics.js';

let ctx;
before(async () => { ctx = await setup(); clearNumbersCache(); });
after(async () => { await ctx.close(); });

test('números públicos são agregados e escondem contagens pequenas', async () => {
  const { app } = ctx;
  for (let i = 0; i < 3; i++) await person(app, `p${i}@exemplo.com`);
  let n = (await app.inject({ url: '/api/instancia/numeros' })).json();
  assert.equal(n.pessoas_ativas_7_dias, null, 'menos de 5 não aparece');
  assert.equal(n.ultimos_30_dias.encontros_que_aconteceram_pct, null);
  assert.ok(n.o_que_nao_medimos.length > 0);

  for (let i = 3; i < 6; i++) await person(app, `p${i}@exemplo.com`);
  clearNumbersCache();
  n = (await app.inject({ url: '/api/instancia/numeros' })).json();
  assert.equal(n.pessoas_ativas_7_dias, 6);
  // nada por pessoa: nenhum id ou e-mail na resposta
  assert.doesNotMatch(JSON.stringify(n), /@exemplo|[0-9a-f]{8}-[0-9a-f]{4}-/);
});
