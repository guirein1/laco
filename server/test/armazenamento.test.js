// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

// S3 de mentira: guarda em memória e exige assinatura
const objects = new Map();
const seen = [];
const fake = createServer((req, res) => {
  seen.push({ method: req.method, url: req.url, auth: req.headers.authorization });
  if (!req.headers.authorization?.startsWith('AWS4-HMAC-SHA256 Credential=chave/')) { res.writeHead(403); return res.end(); }
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    if (req.method === 'PUT') { objects.set(req.url, Buffer.concat(chunks)); res.writeHead(200); return res.end(); }
    if (req.method === 'DELETE') { objects.delete(req.url); res.writeHead(204); return res.end(); }
    const obj = objects.get(req.url);
    if (!obj) { res.writeHead(404); return res.end(); }
    res.writeHead(200); res.end(obj);
  });
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
process.env.PHOTOS_STORAGE = 's3';
process.env.S3_ENDPOINT = `http://127.0.0.1:${fake.address().port}`;
process.env.S3_BUCKET = 'fotos';
process.env.S3_ACCESS_KEY = 'chave';
process.env.S3_SECRET_KEY = 'segredo';
const { setup, person } = await import('./helpers.js');
const { signV4 } = await import('../src/storage.js');

let ctx;
before(async () => { ctx = await setup(); });
after(async () => { await ctx.close(); fake.close(); });

test('assinatura V4 bate com o exemplo oficial da AWS (GET Object)', () => {
  const h = signV4({
    method: 'GET', url: 'https://examplebucket.s3.amazonaws.com/test.txt', headers: { Range: 'bytes=0-9' },
    payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    accessKey: 'AKIAIOSFODNN7EXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1', amzDate: '20130524T000000Z',
  });
  assert.match(h.authorization, /SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
});

test('com PHOTOS_STORAGE=s3 a foto vai para o bucket, continua passando pelo app e some ao apagar', async () => {
  const { app } = ctx;
  const ana = await person(app, 'ana@exemplo.com');
  const foto = ana.me.fotos[0];
  const key = `/fotos/${foto.url.split('/').pop()}`;
  assert.ok(objects.has(key), 'foto gravada no bucket');

  const res = await ana.get(foto.url);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'image/webp');
  assert.deepEqual(res.rawPayload, objects.get(key));
  assert.equal((await app.inject({ url: foto.url })).statusCode, 401, 'sem login não vê');

  await ana.del(`/api/eu/fotos/${foto.id}`);
  assert.ok(!objects.has(key), 'apagada do bucket');
  assert.ok(seen.every((r) => r.auth), 'toda chamada assinada');
});
