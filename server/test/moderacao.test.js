// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, login, client, person, uploadPhoto, randomPhoto, nudity } from './helpers.js';
import { outbox } from '../src/mail.js';
import { pairKey } from '../src/util.js';

let ctx, mod;
before(async () => {
  ctx = await setup();
  await ctx.pool.query(`INSERT INTO users (email, is_admin) VALUES ('mod@exemplo.com', true)`);
  mod = client(ctx.app, (await login(ctx.app, 'mod@exemplo.com')).cookie);
});
after(async () => { await ctx.close(); });

const queue = async () => (await mod.get('/api/moderacao/denuncias')).json();
async function matchOf(a, b) {
  const [x, y] = pairKey(a.id, b.id);
  const { rows: [m] } = await ctx.pool.query('INSERT INTO matches (user_a, user_b) VALUES ($1,$2) RETURNING id', [x, y]);
  return m.id;
}

test('foto com nudez fica escondida, entra na fila e pode ser removida; decisão vai para o registro', async () => {
  const { app } = ctx;
  const nina = await person(app, 'nina@exemplo.com');
  const olho = await person(app, 'olho@exemplo.com', { genero: 'homem', interesse: ['mulher'] });

  nudity.next = 0.97;
  const up = (await uploadPhoto(app, nina.cookie)).json();
  nudity.next = 0;
  assert.equal(up.em_analise, true);
  assert.match(up.aviso, /escondida/);

  const fotos = (await nina.get('/api/eu')).json().fotos;
  assert.equal(fotos.length, 2);
  assert.equal(fotos.find((f) => f.id === up.id).em_analise, true);
  // a dona e a moderação veem; outras pessoas não
  assert.equal((await nina.get(up.url)).statusCode, 200);
  assert.equal((await mod.get(up.url)).statusCode, 200);
  assert.equal((await olho.get(up.url)).statusCode, 404);

  const [caso] = await queue();
  assert.equal(caso.origem, 'automatica');
  assert.equal(caso.motivo, 'Nudez nas fotos do perfil');
  assert.equal(caso.quem_denunciou, 'Detecção automática');
  assert.equal(caso.prioridade, 2);
  assert.equal(caso.foto.em_analise, true);
  assert.ok(new Date(caso.prazo) - Date.now() <= 12 * 3600e3);

  await mod.post(`/api/moderacao/denuncias/${caso.id}`, { acao: 'remover_foto', motivo: 'Nudez em foto de perfil.' });
  assert.equal((await nina.get('/api/eu')).json().fotos.length, 1);
  assert.equal((await nina.get(up.url)).statusCode, 404);
  // quem teve a foto removida recebe aviso no app (com o motivo) e por e-mail
  const [aviso] = (await nina.get('/api/eu')).json().avisos;
  assert.equal(aviso.tipo, 'foto_removida');
  assert.match(aviso.texto, /Nudez em foto de perfil\./);
  assert.ok(outbox.some((m) => m.to === 'nina@exemplo.com' && /foto sua foi removida/.test(m.subject)));
  await nina.post(`/api/eu/avisos/${aviso.id}/visto`);
  assert.deepEqual((await nina.get('/api/eu')).json().avisos, []);
  // segunda decisão no mesmo caso é recusada
  const again = await mod.post(`/api/moderacao/denuncias/${caso.id}`, { acao: 'arquivar', motivo: 'Mudei de ideia.' });
  assert.equal(again.statusCode, 409);

  const reg = (await mod.get(`/api/moderacao/registro?pessoa=${nina.id}`)).json();
  assert.deepEqual(reg.map((l) => l.acao), ['denuncia_remover_foto', 'sinalizacao_automatica']);
  assert.equal(reg[1].quem, 'Sistema');
  assert.equal(reg[0].motivo, 'Nudez em foto de perfil.');
});

test('falso positivo: arquivar libera a foto; só foto em análise não completa o perfil', async () => {
  const { app } = ctx;
  const { cookie } = await login(app, 'pri@exemplo.com');
  const pri = client(app, cookie);
  await pri.post('/api/eu/consentimento', { termos: true, dados_sensiveis: true });
  await pri.put('/api/eu/perfil', { nome: 'Pri', nascimento: '1990-01-01', genero: 'mulher', interesse: ['homem'], intencao: 'serio', cidade: 'Natal' });
  nudity.next = 0.9;
  await uploadPhoto(app, cookie);
  nudity.next = 0;
  assert.equal((await pri.get('/api/eu')).json().perfil_completo, false);

  const caso = (await queue()).find((c) => c.denunciado.nome === 'Pri');
  await mod.post(`/api/moderacao/denuncias/${caso.id}`, { acao: 'arquivar', motivo: 'Falso positivo: foto de praia.' });
  const me = (await pri.get('/api/eu')).json();
  assert.equal(me.perfil_completo, true);
  assert.equal(me.fotos[0].em_analise, false);
});

test('mesma foto em outra conta abre caso de perfil falso', async () => {
  const { app } = ctx;
  const buf = await randomPhoto();
  const rui = await person(app, 'rui@exemplo.com');
  await uploadPhoto(app, rui.cookie, buf);
  const copia = await person(app, 'copia@exemplo.com');
  await uploadPhoto(app, copia.cookie, buf);
  const caso = (await queue()).find((c) => c.denunciado.id === copia.id);
  assert.equal(caso.motivo, 'Perfil falso');
  assert.match(caso.detalhes, new RegExp(rui.id));
  assert.ok(!(await queue()).some((c) => c.denunciado.id === rui.id), 'quem subiu primeiro não vira caso');
});

test('pedir Pix para 3 pessoas em 24 h abre caso automático de golpe (um só)', async () => {
  const { app } = ctx;
  const golpista = await person(app, 'golpe@exemplo.com', { genero: 'homem', interesse: ['mulher'] });
  const vitimas = [];
  for (const n of ['v1', 'v2', 'v3', 'v4']) vitimas.push(await person(app, `${n}@exemplo.com`));
  for (const [i, v] of vitimas.entries()) {
    const conv = await matchOf(golpista, v);
    await golpista.post(`/api/conversas/${conv}/mensagens`, { texto: 'Oi linda, tudo bem?' });
    await golpista.post(`/api/conversas/${conv}/mensagens`, { texto: `Me empresta 300 reais no pix? (${i})` });
    const casos = (await queue()).filter((c) => c.denunciado.id === golpista.id);
    assert.equal(casos.length, i >= 2 ? 1 : 0, `depois da vítima ${i + 1}`);
  }
  const caso = (await queue()).find((c) => c.denunciado.id === golpista.id);
  assert.equal(caso.motivo, 'Golpe ou pedido de dinheiro');
  assert.equal(caso.evidencias.length, 3);
  assert.ok(caso.evidencias.every((e) => /pix/.test(e.texto)));
});

test('denúncia anexa só o trecho escolhido, com alertas; urgente vai para o topo da fila', async () => {
  const { app } = ctx;
  const tati = await person(app, 'tati@exemplo.com');
  const ugo = await person(app, 'ugo@exemplo.com', { genero: 'homem', interesse: ['mulher'] });
  const conv = await matchOf(tati, ugo);
  await ugo.post(`/api/conversas/${conv}/mensagens`, { texto: 'Bom dia' });
  const ameaca = (await ugo.post(`/api/conversas/${conv}/mensagens`, { texto: 'Sei onde você mora. Me manda um pix.' })).json();
  await tati.post(`/api/conversas/${conv}/mensagens`, { texto: 'Para com isso' });

  const r = (await tati.post('/api/denunciar', { usuario: ugo.id, motivo: 'violencia', mensagens: [ameaca.id] })).json();
  assert.equal(r.mensagens_anexadas, 1);
  assert.match(r.prazo, /2 horas/);

  const [primeiro] = await queue();
  assert.equal(primeiro.denunciado.id, ugo.id);
  assert.equal(primeiro.prioridade, 1);
  assert.equal(primeiro.prioridade_nome, 'Urgente');
  assert.deepEqual(primeiro.evidencias.map((e) => [e.de, e.texto, e.alertas]), [['denunciado', ameaca.texto, ['dinheiro']]]);

  // prazo vencido aparece como atrasada
  await ctx.pool.query(`UPDATE reports SET due_at = now() - interval '1 minute' WHERE id = $1`, [primeiro.id]);
  assert.equal((await queue())[0].atrasada, true);
});
