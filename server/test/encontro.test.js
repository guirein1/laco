// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, person } from './helpers.js';
import { outbox } from '../src/mail.js';
import { runSafetyChecks } from '../src/routes/encontro.js';

let ctx;
before(async () => { ctx = await setup(); });
after(async () => { await ctx.close(); });

const MIN = 60 * 1000;
let n = 0;
// Duas pessoas que já deram match, numa cidade só delas
async function pair() {
  const { app } = ctx;
  const city = `Cidade${++n}`;
  const ana = await person(app, `ana${n}@enc.com`, { cidade: city });
  const beto = await person(app, `beto${n}@enc.com`, { cidade: city, genero: 'homem', interesse: ['mulher'] });
  await ana.get('/api/hoje');
  await beto.get('/api/hoje');
  await beto.post('/api/curtir', { para: ana.id });
  const r = (await ana.post('/api/curtir', { para: beto.id })).json();
  assert.ok(r.match);
  return { ana, beto, conv: r.match };
}
const mailTo = (to) => outbox.filter((m) => m.to === to);
const tokenFrom = (link) => link.split('#')[1];

test('plano: propor, só a outra pessoa confirma, mudar volta para proposto', async () => {
  const { ana, beto, conv } = await pair();
  const inicio = new Date(Date.now() + 2 * 24 * 60 * MIN).toISOString();
  assert.equal((await ana.put(`/api/conversas/${conv}/plano`, { local: 'x', inicio })).statusCode, 400);
  assert.equal((await ana.put(`/api/conversas/${conv}/plano`, { local: 'Café Central', inicio: '2020-01-01T10:00:00Z' })).statusCode, 400);
  const p = (await ana.put(`/api/conversas/${conv}/plano`, { local: 'Café Central', inicio })).json();
  assert.equal(p.plano.status, 'proposto');
  assert.equal(p.plano.proposto_por_mim, true);
  assert.equal((await ana.post(`/api/conversas/${conv}/plano/confirmar`)).statusCode, 409);
  const vb = (await beto.get(`/api/conversas/${conv}/plano`)).json();
  assert.equal(vb.plano.posso_confirmar, true);
  assert.equal((await beto.post(`/api/conversas/${conv}/plano/confirmar`)).json().plano.status, 'confirmado');
  const mudou = (await beto.put(`/api/conversas/${conv}/plano`, { local: 'Parque', inicio })).json();
  assert.equal(mudou.plano.status, 'proposto');
  assert.equal(mudou.plano.posso_confirmar, false);
  // quem não está no match não vê
  const outra = await person(ctx.app, 'curiosa@enc.com', { cidade: 'Longe' });
  assert.equal((await outra.get(`/api/conversas/${conv}/plano`)).statusCode, 404);
});

test('contato de confiança: link sem conta, check-in, alerta sem resposta e resposta depois', async () => {
  const { app } = ctx;
  const { ana, beto, conv } = await pair();
  const start = new Date(Date.now() + 10 * MIN);
  await ana.put(`/api/conversas/${conv}/plano`, { local: 'Bar do Zé', inicio: start.toISOString() });
  await beto.post(`/api/conversas/${conv}/plano/confirmar`);

  assert.equal((await ana.post(`/api/conversas/${conv}/seguranca`, { contato_nome: '' })).statusCode, 400);
  const r = (await ana.post(`/api/conversas/${conv}/seguranca`, { contato_nome: 'Mãe', contato_email: 'mae@enc.com' })).json();
  assert.match(r.link, /\/plano\.html#.+/);
  assert.equal(r.seguranca.contato, 'Mãe');
  assert.equal(new Date(r.seguranca.volta_ate).getTime(), start.getTime() + 3 * 60 * MIN);
  assert.equal(mailTo('mae@enc.com').length, 1, 'contato recebe aviso inicial');
  assert.ok(mailTo('mae@enc.com')[0].text.includes(r.link));
  // o banco não guarda o link, só o hash
  const { rows: [raw] } = await ctx.pool.query('SELECT token_hash FROM date_safety WHERE id = $1', [r.seguranca.id]);
  assert.notEqual(raw.token_hash, tokenFrom(r.link));

  // a outra pessoa sabe que existe um contato, mas não quem
  const vb = (await beto.get(`/api/conversas/${conv}/plano`)).json();
  assert.equal(vb.outra_pessoa_compartilhou, true);
  assert.equal(vb.seguranca, null);
  assert.ok(!JSON.stringify(vb).includes('mae@enc.com'));

  const pub = async () => app.inject({ method: 'GET', url: `/api/plano-compartilhado/${encodeURIComponent(tokenFrom(r.link))}` });
  let page = (await pub()).json();
  assert.equal(page.situacao, 'combinado');
  assert.equal(page.local, 'Bar do Zé');
  assert.equal(page.com, beto.me.nome);
  assert.ok(!JSON.stringify(page).includes('@'), 'página pública não mostra e-mails');
  assert.equal((await app.inject({ method: 'GET', url: '/api/plano-compartilhado/errado' })).statusCode, 404);

  // 1h depois do início: pergunta "tudo bem?"
  await runSafetyChecks(app, new Date(start.getTime() + 61 * MIN));
  assert.ok(mailTo(ana.me.email).some((m) => m.subject === 'Tudo bem no seu encontro?'));
  assert.equal((await ana.get('/api/seguranca/ativas')).json()[0].pergunta, 'tudo_bem');
  // sem resposta em 30 min: alerta ao contato
  await runSafetyChecks(app, new Date(start.getTime() + 91 * MIN));
  const alerta = mailTo('mae@enc.com').find((m) => m.subject.startsWith('Alerta'));
  assert.ok(alerta, 'contato recebe alerta');
  assert.match(alerta.text, /190/);
  assert.match(alerta.text, /Bar do Zé/);
  page = (await pub()).json();
  assert.equal(page.situacao, 'alerta');
  // não alerta de novo no minuto seguinte
  await runSafetyChecks(app, new Date(start.getTime() + 92 * MIN));
  assert.equal(mailTo('mae@enc.com').filter((m) => m.subject.startsWith('Alerta')).length, 1);

  // respondeu depois: contato fica sabendo, mas o alerta continua visível na página
  const s = (await ana.post(`/api/seguranca/${r.seguranca.id}/checkin`, { estado: 'cheguei' })).json();
  assert.ok(s.chegou_em);
  assert.ok(mailTo('mae@enc.com').some((m) => m.subject.endsWith('respondeu no app')));
  page = (await pub()).json();
  assert.equal(page.situacao, 'chegou_bem');
  assert.ok(page.alerta_em);
});

test('pedir ajuda alerta na hora; cancelar o plano não desliga o alerta da outra pessoa', async () => {
  const { app } = ctx;
  const { ana, beto, conv } = await pair();
  const start = new Date(Date.now() + 5 * MIN);
  await ana.put(`/api/conversas/${conv}/plano`, { local: 'Shopping', inicio: start.toISOString() });
  const r = (await ana.post(`/api/conversas/${conv}/seguranca`, { contato_nome: 'Amiga', contato_email: 'amiga@enc.com' })).json();

  // Beto cancela: o compartilhamento da Ana continua
  await beto.post(`/api/conversas/${conv}/plano/cancelar`);
  const va = (await ana.get(`/api/conversas/${conv}/plano`)).json();
  assert.equal(va.plano.status, 'cancelado');
  assert.ok(va.seguranca, 'compartilhamento da Ana não some');

  await ana.post(`/api/seguranca/${r.seguranca.id}/checkin`, { estado: 'ajuda' });
  assert.ok(mailTo('amiga@enc.com').some((m) => m.subject.includes('pediu ajuda')));
  const page = (await app.inject({ method: 'GET', url: `/api/plano-compartilhado/${encodeURIComponent(tokenFrom(r.link))}` })).json();
  assert.equal(page.situacao, 'alerta');
  assert.equal(page.alerta, 'pediu ajuda pelo app');
});

test('bloqueio ou conta apagada durante o encontro não apagam o check-in', async () => {
  const { app } = ctx;
  const { ana, beto, conv } = await pair();
  const start = new Date(Date.now() + 5 * MIN);
  await ana.put(`/api/conversas/${conv}/plano`, { local: 'Praça', inicio: start.toISOString() });
  const r = (await ana.post(`/api/conversas/${conv}/seguranca`, { contato_nome: 'Irmão', contato_email: 'irmao@enc.com' })).json();

  await beto.post('/api/bloquear', { usuario: ana.id });
  assert.equal((await beto.del('/api/eu', { confirmar: 'APAGAR' })).statusCode, 200);

  const ativas = (await ana.get('/api/seguranca/ativas')).json();
  assert.equal(ativas.length, 1);
  assert.equal(ativas[0].com, beto.me.nome);
  await runSafetyChecks(app, new Date(start.getTime() + 91 * MIN));
  assert.ok(mailTo('irmao@enc.com').some((m) => m.subject.startsWith('Alerta')), 'alerta sai mesmo sem a outra conta');
  const page = (await app.inject({ method: 'GET', url: `/api/plano-compartilhado/${encodeURIComponent(tokenFrom(r.link))}` })).json();
  assert.equal(page.local, 'Praça');
});

test('retenção: compartilhamento some depois do prazo e o link expira', async () => {
  const { app, pool } = ctx;
  const { ana, conv } = await pair();
  const start = new Date(Date.now() + 5 * MIN);
  await ana.put(`/api/conversas/${conv}/plano`, { local: 'Cinema', inicio: start.toISOString() });
  const r = (await ana.post(`/api/conversas/${conv}/seguranca`, { contato_nome: 'Pai' })).json();
  await ana.post(`/api/seguranca/${r.seguranca.id}/checkin`, { estado: 'cheguei' });
  await runSafetyChecks(app, new Date(start.getTime() + 8 * 24 * 60 * MIN));
  const { rowCount } = await pool.query('SELECT 1 FROM date_safety WHERE id = $1', [r.seguranca.id]);
  assert.equal(rowCount, 0);
  // parar o compartilhamento sem alerta apaga na hora
  const r2 = (await ana.post(`/api/conversas/${conv}/seguranca`, { contato_nome: 'Pai' })).json();
  await ana.del(`/api/seguranca/${r2.seguranca.id}`);
  assert.equal((await pool.query('SELECT 1 FROM date_safety WHERE id = $1', [r2.seguranca.id])).rowCount, 0);
  const exp = (await ana.get('/api/eu/exportar')).json();
  assert.ok(Array.isArray(exp.contatos_de_confianca));
  assert.equal(exp.planos_de_encontro[0].place, 'Cinema');
});

test('"nos encontramos?": os dois dizem sim, insegurança vira denúncia, furos repetidos vão para a moderação', async () => {
  const { pool } = ctx;
  const { ana, beto, conv } = await pair();
  const futuro = new Date(Date.now() + 60 * MIN).toISOString();
  await ana.put(`/api/conversas/${conv}/plano`, { local: 'Café', inicio: futuro });
  assert.equal((await ana.post(`/api/conversas/${conv}/feedback`, { encontro: 'sim' })).statusCode, 409);

  await ana.put(`/api/conversas/${conv}/plano`, { local: 'Café', inicio: new Date(Date.now() - 30 * MIN).toISOString() });
  await beto.post(`/api/conversas/${conv}/plano/confirmar`);
  assert.equal((await ana.get(`/api/conversas/${conv}/plano`)).json().feedback.pode_responder, true);
  await ana.post(`/api/conversas/${conv}/feedback`, { encontro: 'sim', seguro: true });
  const fb = (await beto.post(`/api/conversas/${conv}/feedback`, { encontro: 'sim', seguro: false, detalhes: 'Insistiu demais.' })).json();
  assert.equal(fb.feedback.se_encontraram, true);
  assert.ok(fb.denuncia);
  const { rows: [rep] } = await pool.query('SELECT * FROM reports WHERE id = $1', [fb.denuncia]);
  assert.equal(rep.reported_id, ana.id);
  assert.match(rep.details, /Insistiu demais/);

  // furos: duas outras pessoas já disseram que Beto não apareceu; a terceira gera denúncia automática
  for (const k of [1, 2]) {
    const o = await person(ctx.app, `furo${k}@enc.com`, { cidade: 'Furo' });
    const { rows: [m] } = await pool.query(
      'INSERT INTO matches (user_a, user_b) VALUES (LEAST($1::uuid,$2::uuid), GREATEST($1::uuid,$2::uuid)) RETURNING id', [o.id, beto.id]);
    await pool.query(`INSERT INTO date_feedback (match_id, user_id, other_id, met) VALUES ($1,$2,$3,'nao_apareceu')`, [m.id, o.id, beto.id]);
  }
  await ana.post(`/api/conversas/${conv}/feedback`, { encontro: 'nao_apareceu' });
  await ana.post(`/api/conversas/${conv}/feedback`, { encontro: 'nao_apareceu' });
  const { rows } = await pool.query(`SELECT * FROM reports WHERE reported_id = $1 AND reporter_id IS NULL`, [beto.id]);
  assert.equal(rows.length, 1, 'uma denúncia automática, sem repetir');
  assert.match(rows[0].details, /3 pessoas/);
});
