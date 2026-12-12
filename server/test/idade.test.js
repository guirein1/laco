// SPDX-License-Identifier: AGPL-3.0-or-later
// Verificação de idade ligada (como numa instância pública)
process.env.AGE_VERIFICATION = 'manual';
process.env.AGE_CHECK_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.ADMIN_EMAILS = 'mod@exemplo.com,mod2@exemplo.com';

const { test, before, after } = await import('node:test');
const assert = (await import('node:assert/strict')).default;
const { readdir, readFile } = await import('node:fs/promises');
const path = await import('node:path');
const sharp = (await import('sharp')).default;
const { setup, person, login, client } = await import('./helpers.js');

let ctx;
before(async () => { ctx = await setup(); });
after(async () => { await ctx.close(); });

const dir = () => path.join(process.env.UPLOADS_DIR, 'verificacao');

async function send(app, cookie, tipo) {
  const img = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#335577' } }).jpeg().toBuffer();
  const boundary = '----laco' + Math.random().toString(16).slice(2);
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="foto"; filename="d.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`),
    img, Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return app.inject({ method: 'POST', url: `/api/verificacao-idade/${tipo}`, payload: body,
    headers: { cookie, 'content-type': `multipart/form-data; boundary=${boundary}` } });
}

async function submit(app, p) {
  const st = (await p.get('/api/verificacao-idade')).json();
  assert.equal(st.status, 'enviando');
  assert.match(st.desafio, /Segure um papel escrito \d{4}/);
  assert.equal((await send(app, p.cookie, 'documento')).json().status, 'enviando');
  assert.equal((await send(app, p.cookie, 'selfie')).json().status, 'pendente');
}

test('sem verificação não usa o app nem aparece para ninguém', async () => {
  const { app } = ctx;
  const ana = await person(app, 'ana@exemplo.com');
  assert.equal(ana.me.idade_verificada, false);
  const r = await ana.get('/api/hoje');
  assert.equal(r.statusCode, 403);
  assert.match(r.json().erro, /Confirme sua idade/);
});

test('documento + selfie: cifrados em disco, moderação aprova, imagens apagadas, data do documento vale', async () => {
  const { app } = ctx;
  const bia = await person(app, 'bia@exemplo.com', { genero: 'mulher', interesse: ['homem'] });
  const caio = await person(app, 'caio@exemplo.com', { genero: 'homem', interesse: ['mulher'] });
  await submit(app, bia);
  await submit(app, caio);

  const files = await readdir(dir());
  assert.equal(files.length, 4);
  // cifrado: nada de cabeçalho JPEG em disco
  for (const f of files) assert.notEqual((await readFile(path.join(dir(), f))).subarray(0, 2).toString('hex'), 'ffd8');

  const mod = client(app, (await login(app, 'mod@exemplo.com')).cookie);
  const fila = (await mod.get('/api/moderacao/verificacoes')).json();
  assert.equal(fila.length, 2);
  const img = await mod.get(`/api/moderacao/verificacoes/${fila[0].id}/documento`);
  assert.equal(img.headers['content-type'], 'image/jpeg');
  assert.equal(img.rawPayload.subarray(0, 2).toString('hex'), 'ffd8');

  // quem não é moderação não vê
  assert.equal((await bia.get('/api/moderacao/verificacoes')).statusCode, 403);
  assert.equal((await bia.get(`/api/moderacao/verificacoes/${fila[0].id}/selfie`)).statusCode, 403);

  for (const v of fila) {
    const r = await mod.post(`/api/moderacao/verificacoes/${v.id}`, { acao: 'aprovar', nascimento: '1994-03-02' });
    assert.equal(r.json().status, 'aprovada');
  }
  assert.deepEqual(await readdir(dir()), []);
  const me = (await bia.get('/api/eu')).json();
  assert.equal(me.idade_verificada, true);
  assert.equal(me.nascimento.slice(0, 10), '1994-03-02');
  assert.equal((await bia.get('/api/hoje')).statusCode, 200);
  // ana (mulher, sem verificação) não aparece para caio; bia aparece
  assert.deepEqual((await caio.get('/api/hoje')).json().sugestoes.map((s) => s.nome), ['bia']);
});

test('recusa mostra o motivo e gera desafio novo', async () => {
  const { app } = ctx;
  const dani = await person(app, 'dani@exemplo.com');
  await submit(app, dani);
  const mod = client(app, (await login(app, 'mod@exemplo.com')).cookie);
  const [v] = (await mod.get('/api/moderacao/verificacoes')).json();
  assert.equal((await mod.post(`/api/moderacao/verificacoes/${v.id}`, { acao: 'recusar' })).statusCode, 400, 'recusa exige motivo');
  await mod.post(`/api/moderacao/verificacoes/${v.id}`, { acao: 'recusar', motivo: 'O documento está ilegível.' });
  const st = (await dani.get('/api/verificacao-idade')).json();
  assert.equal(st.status, 'enviando');
  assert.equal(st.motivo_recusa_anterior, 'O documento está ilegível.');
  assert.equal(st.documento_enviado, false);
  assert.deepEqual(await readdir(dir()), []);
});

test('documento de menor suspende a conta; ninguém aprova a si mesmo', async () => {
  const { app } = ctx;
  const edu = await person(app, 'edu@exemplo.com');
  await submit(app, edu);
  const mod = client(app, (await login(app, 'mod@exemplo.com')).cookie);
  const [v] = (await mod.get('/api/moderacao/verificacoes')).json();
  const r = (await mod.post(`/api/moderacao/verificacoes/${v.id}`, { acao: 'aprovar', nascimento: '2011-06-01' })).json();
  assert.equal(r.status, 'menor_de_idade');
  const me = (await edu.get('/api/eu')).json();
  assert.equal(me.status, 'suspended');
  assert.equal(me.idade_verificada, false);

  const mod2 = await person(app, 'mod2@exemplo.com');
  await submit(app, mod2);
  const mine = (await mod2.get('/api/moderacao/verificacoes')).json().find((x) => x.nome === 'mod2');
  assert.equal((await mod2.post(`/api/moderacao/verificacoes/${mine.id}`, { acao: 'aprovar', nascimento: '1990-01-01' })).statusCode, 403);
});

test('apagar a conta apaga as imagens pendentes', async () => {
  const { app } = ctx;
  const fe = await person(app, 'fe@exemplo.com');
  await fe.get('/api/verificacao-idade');
  await send(app, fe.cookie, 'documento');
  const before = (await readdir(dir())).length;
  await fe.del('/api/eu', { confirmar: 'APAGAR' });
  assert.ok((await readdir(dir())).length < before);
});
