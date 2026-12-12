// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setup, login, client, person, uploadPhoto, nudity } from './helpers.js';
import { config } from '../src/config.js';
import { openReport } from '../src/moderation.js';

let ctx, gestor, a, b, ap1, ap2, tres, denunciante;
// Moderadores em Recife: as pessoas denunciadas são de Curitiba (sem conflito de cidade).
async function mod(email, level, trained = true) {
  const p = await person(ctx.app, email, { cidade: 'Recife' });
  await ctx.pool.query(
    `UPDATE users SET mod_level = $2, mod_since = now(), mod_trained_at = CASE WHEN $3 THEN now() END, mod_nda_at = now() WHERE id = $1`,
    [p.id, level, trained]);
  return p;
}
const next = async (m) => (await m.get('/api/moderacao/caso')).json().caso;
const vote = (m, caso, voto, motivo = 'Decisão de teste.') => m.post(`/api/moderacao/caso/${caso.id}`, { voto, motivo });
async function report(reason = 'golpe', who) {
  const alvo = who ?? await person(ctx.app, `alvo${Math.random().toString(16).slice(2, 8)}@exemplo.com`, { genero: 'homem', interesse: ['mulher'] });
  const id = await openReport(ctx.pool, { reporter: denunciante.id, reported: alvo.id, reason, details: 'Pediu Pix para "investimento".' });
  return { alvo, id };
}
const status = async (id) => (await ctx.pool.query('SELECT status, community_state FROM reports WHERE id = $1', [id])).rows[0];

before(async () => {
  ctx = await setup();
  config.community.goldRate = 0;
  await ctx.pool.query(`INSERT INTO users (email, is_admin) VALUES ('gestor@exemplo.com', true)`);
  gestor = client(ctx.app, (await login(ctx.app, 'gestor@exemplo.com')).cookie);
  denunciante = await person(ctx.app, 'den@exemplo.com', { cidade: 'Natal' });
  a = await mod('a@exemplo.com', 2);
  b = await mod('b@exemplo.com', 2);
  ap1 = await mod('ap1@exemplo.com', 1);
  ap2 = await mod('ap2@exemplo.com', 1);
  tres = await mod('tres@exemplo.com', 3);
});
after(async () => { await ctx.close(); });
// cada teste começa com a fila vazia e sem casos abertos com ninguém
beforeEach(async () => {
  await ctx.pool.query(`UPDATE reports SET status = 'arquivada' WHERE status = 'aberta'`);
  await ctx.pool.query('DELETE FROM mod_assignments WHERE voted_at IS NULL');
  config.community.goldRate = 0;
});

test('dois votos iguais decidem; o par não vê o voto do outro', async () => {
  const { alvo, id } = await report();
  const ca = await next(a);
  const cb = await next(b);
  assert.equal(ca.motivo, 'Golpe ou pedido de dinheiro');
  assert.notEqual(ca.id, cb.id);
  assert.equal(JSON.stringify(cb).includes('suspender'), false);
  assert.equal(ca.denunciado, undefined);
  // terceiro moderador não recebe: o par já está completo
  assert.equal(await next(tres), null);
  assert.equal((await vote(a, ca, 'suspender', 'Pedido de dinheiro com promessa de lucro.')).statusCode, 200);
  assert.equal((await status(id)).status, 'aberta');
  assert.equal(JSON.stringify(await (await b.get('/api/moderacao/caso')).json()).includes('suspender'), false);
  await vote(b, cb, 'suspender');
  assert.equal((await status(id)).status, 'suspensao');
  const { rows: [u] } = await ctx.pool.query('SELECT status, suspended_reason FROM users WHERE id = $1', [alvo.id]);
  assert.deepEqual([u.status, u.suspended_reason], ['suspended', 'Pedido de dinheiro com promessa de lucro.']);
  const [reg] = (await gestor.get(`/api/moderacao/registro?pessoa=${alvo.id}`)).json();
  assert.equal(reg.acao, 'denuncia_suspender');
  assert.equal(reg.quem, 'Dupla checagem');
  assert.equal(reg.dados.moderadores.length, 2);
});

test('discordância vai para desempate de nível 3; desempate decide', async () => {
  const { id } = await report();
  await vote(a, await next(a), 'arquivar');
  await vote(b, await next(b), 'suspender');
  assert.deepEqual(await status(id), { status: 'aberta', community_state: 'desempate' });
  assert.equal(await next(a), null);
  const ct = await next(tres);
  assert.ok(ct);
  await vote(tres, ct, 'arquivar', 'Conversa sobre trabalho, sem pedido de dinheiro.');
  assert.equal((await status(id)).status, 'arquivada');
});

test('escalar manda direto para desempate; voto sem motivo é recusado', async () => {
  const { id } = await report();
  const ca = await next(a);
  assert.equal((await vote(a, ca, 'suspender', '')).statusCode, 400);
  await vote(a, ca, 'escalar', '');
  assert.equal((await status(id)).community_state, 'desempate');
});

test('conflito de interesse: mesma cidade, curtida ou quem denunciou não recebem o caso', async () => {
  const vizinho = await person(ctx.app, 'vizinho@exemplo.com', { cidade: 'Recife', genero: 'homem', interesse: ['mulher'] });
  await report('golpe', vizinho);
  assert.equal(await next(a), null);
  const curtido = await person(ctx.app, 'curtido@exemplo.com', { genero: 'homem', interesse: ['mulher'] });
  await ctx.pool.query('INSERT INTO likes (from_id, to_id) VALUES ($1, $2)', [b.id, curtido.id]);
  await report('golpe', curtido);
  assert.equal(await next(b), null);
  assert.ok(await next(tres));
});

test('aprendiz só vê motivos simples e só faz par com nível 2+', async () => {
  const golpe = await report('golpe');
  assert.equal(await next(ap1), null);
  await ctx.pool.query(`UPDATE reports SET status = 'arquivada' WHERE id = $1`, [golpe.id]);
  const { id } = await report('perfil_falso');
  assert.ok(await next(ap1));
  assert.equal(await next(ap2), null);
  assert.ok(await next(a));
  assert.equal((await ctx.pool.query('SELECT count(*)::int AS n FROM mod_assignments WHERE report_id = $1', [id])).rows[0].n, 2);
});

test('impedido libera o caso para outra pessoa e não conta', async () => {
  await report('golpe');
  const antes = (await a.get('/api/moderacao/eu')).json().estatisticas.volume;
  const ca = await next(a);
  await vote(a, ca, 'impedido', '');
  assert.ok(await next(b));
  assert.ok(await next(tres));
  assert.equal((await a.get('/api/moderacao/eu')).json().estatisticas.volume, antes);
});

test('foto do caso: quem modera vê enquanto o caso está aberto com ela', async () => {
  const nina = await person(ctx.app, 'nina@exemplo.com');
  nudity.next = 0.95;
  const up = (await uploadPhoto(ctx.app, nina.cookie)).json();
  nudity.next = 0;
  assert.equal((await a.get(up.url)).statusCode, 404);
  const ca = await next(a);
  assert.equal(ca.foto.url, up.url);
  assert.equal((await a.get(up.url)).statusCode, 200);
  await vote(a, ca, 'remover_foto', 'Nudez em foto de perfil.');
  assert.equal((await a.get(up.url)).statusCode, 404);
  await vote(b, await next(b), 'remover_foto', 'Nudez.');
  assert.equal((await nina.get('/api/eu')).json().fotos.length, 1);
});

test('gabarito: treino antes de começar, depois casos sem aviso medem a precisão', async () => {
  // um caso decidido pelo gestor vira gabarito
  const { id } = await report('golpe');
  await gestor.post(`/api/moderacao/denuncias/${id}`, { acao: 'suspender', motivo: 'Golpe confirmado.' });
  const g = await tres.post('/api/moderacao/gabarito', { denuncia: id });
  assert.equal(g.statusCode, 200, g.body);
  assert.equal((await a.post('/api/moderacao/gabarito', { denuncia: id })).statusCode, 403);

  // novato sem treino recebe só treino; errar recomeça, acertar libera
  const novo = await mod('novo@exemplo.com', 1, false);
  await report('perfil_falso');
  let c = await next(novo);
  assert.equal(c.treino, true);
  const errou = (await vote(novo, c, 'arquivar')).json();
  assert.equal(errou.treino.aprovado, false);
  c = await next(novo);
  assert.equal(c.treino, true);
  assert.equal((await vote(novo, c, 'suspender')).json().treino.aprovado, true);
  assert.equal((await novo.get('/api/moderacao/eu')).json().treinado, true);
  assert.equal((await next(novo)).treino, false);

  // com taxa 1, o próximo caso é gabarito, com a mesma cara de um caso real
  config.community.goldRate = 1;
  const cg = await next(a);
  assert.deepEqual(Object.keys(cg).sort(), ['detalhes', 'evidencias', 'foto', 'id', 'motivo', 'prazo', 'prioridade', 'treino']);
  await vote(a, cg, 'suspender');
  const s = (await a.get('/api/moderacao/eu')).json().estatisticas;
  assert.deepEqual([s.julgados, s.acertos, s.precisao], [1, 1, 1]);
  const lista = (await tres.get('/api/moderacao/gabarito')).json();
  assert.equal(lista[0].acertos, '2/2');
});

test('recurso aceito conta como erro para quem votou suspender', async () => {
  const { alvo } = await report('golpe');
  await vote(a, await next(a), 'suspender');
  // a e b já fizeram par 3 vezes nesta semana: o sistema não junta os dois de novo
  assert.equal(await next(b), null);
  await vote(tres, await next(tres), 'suspender');
  const alvoC = client(ctx.app, (await login(ctx.app, alvo.me.email)).cookie);
  await alvoC.post('/api/eu/recurso', { texto: 'Era só uma conversa sobre trabalho.' });
  const antes = (await a.get('/api/moderacao/eu')).json().estatisticas;
  await gestor.post(`/api/moderacao/recursos/${alvo.id}`, { acao: 'aceitar', motivo: 'Contexto mostra que não era golpe.' });
  const depois = (await a.get('/api/moderacao/eu')).json().estatisticas;
  assert.equal(depois.julgados, antes.julgados + 1);
  assert.equal(depois.acertos, antes.acertos);
});
