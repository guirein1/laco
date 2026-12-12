// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.INSTANCE_PIX_KEY = 'apoio@exemplo.com';
process.env.INSTANCE_PIX_NAME = 'Coletivo Laço São João';
process.env.INSTANCE_PIX_CITY = 'Florianópolis';
const { setup } = await import('./helpers.js');
const { crc16, pixCopiaECola } = await import('../src/pix.js');

let ctx;
before(async () => { ctx = await setup(); });
after(async () => { await ctx.close(); });

test('CRC-16/CCITT-FALSE do BR Code', () => {
  assert.equal(crc16('123456789'), '29B1');
});

test('Pix copia e cola estático: campos do padrão, sem acento e com CRC certo', () => {
  const code = pixCopiaECola({ key: 'apoio@exemplo.com', name: 'Coletivo Laço São João', city: 'Florianópolis' });
  assert.ok(code.startsWith('000201'));
  assert.ok(code.includes('0014br.gov.bcb.pix0117apoio@exemplo.com'));
  assert.ok(code.includes('5303986') && code.includes('5802BR'));
  assert.ok(code.includes('5922Coletivo Laco Sao Joao'));
  assert.ok(code.includes('6013Florianopolis'));
  assert.ok(!/54\d\d\d/.test(code.split('5303986')[1].slice(0, 5)), 'sem valor fixo');
  assert.equal(code.slice(-4), crc16(code.slice(0, -4)));
});

test('a ficha da instância mostra o apoio e a regra de não dar vantagem', async () => {
  const i = (await ctx.app.inject({ url: '/api/instancia' })).json();
  assert.equal(i.apoio.pix.chave, 'apoio@exemplo.com');
  assert.match(i.apoio.regra, /não muda nada/);
  assert.equal(i.apoio.pix.copia_e_cola.slice(-4), crc16(i.apoio.pix.copia_e_cola.slice(0, -4)));
});
