// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, person } from './helpers.js';

let ctx;
before(async () => { ctx = await setup(); });
after(async () => { await ctx.close(); });

test('identidade, pronomes e orientação: orientação só aparece se a pessoa escolher', async () => {
  const { app } = ctx;
  const lia = await person(app, 'lia@exemplo.com', {
    genero: 'mulher', interesse: ['homem', 'mulher'], identidade_genero: '  mulher trans ', pronomes: 'ela/dela', orientacao: ['bi'],
  });
  const leo = await person(app, 'leo@exemplo.com', { genero: 'homem', interesse: ['mulher'] });
  assert.equal(lia.me.identidade_genero, 'mulher trans');
  assert.deepEqual(lia.me.orientacao, ['bi']);
  assert.equal(lia.me.mostrar_orientacao, false);

  const cardDaLia = async () => (await leo.get('/api/hoje')).json().sugestoes.find((p) => p.id === lia.id);
  let card = await cardDaLia();
  assert.equal(card.pronomes, 'ela/dela');
  assert.equal(card.identidade_genero, 'mulher trans');
  assert.deepEqual(card.orientacao, [], 'escondida por padrão');

  await lia.put('/api/eu/perfil', { mostrar_orientacao: true });
  card = await cardDaLia();
  assert.deepEqual(card.orientacao, ['bi']);

  assert.equal((await lia.put('/api/eu/perfil', { orientacao: ['inventada'] })).statusCode, 400);

  // retirar o consentimento de dados sensíveis apaga a orientação
  await lia.post('/api/eu/consentimento', { dados_sensiveis: false });
  const me = (await lia.get('/api/eu')).json();
  assert.deepEqual(me.orientacao, []);
  assert.equal(me.mostrar_orientacao, false);
});

test('descrição da foto vira texto alternativo no cartão', async () => {
  const { app } = ctx;
  const ana = await person(app, 'ana@exemplo.com');
  const foto = ana.me.fotos[0];
  assert.equal((await ana.put(`/api/eu/fotos/${foto.id}`, { descricao: 'Eu sorrindo na praia, de chapéu' })).statusCode, 200);
  assert.equal((await ana.get('/api/eu')).json().fotos[0].descricao, 'Eu sorrindo na praia, de chapéu');
  const outra = await person(app, 'bia@exemplo.com');
  assert.equal((await outra.put(`/api/eu/fotos/${foto.id}`, { descricao: 'x' })).statusCode, 404, 'só a dona descreve a foto');
});
