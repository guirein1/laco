// SPDX-License-Identifier: AGPL-3.0-or-later
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';

process.env.LACO_MAIL = 'memoria';
process.env.NUDEZ_DETECCAO = '0';
// Os testes antigos não passam pela verificação de idade; idade.test.js liga de novo.
process.env.AGE_VERIFICATION ??= 'desligada';
process.env.TEST_DATABASE_URL ??= 'postgres://laco:laco@localhost:5432/laco_teste';
process.env.UPLOADS_DIR = await mkdtemp(path.join(tmpdir(), 'laco-fotos-'));

const { buildApp } = await import('../src/app.js');
const { createPool } = await import('../src/db.js');
const { migrate } = await import('../src/migrate.js');
const { outbox } = await import('../src/mail.js');

// Detecção de nudez falsa nos testes: devolve o valor de nudity.next (o modelo real fica fora da CI)
export const nudity = { next: 0 };

export async function setup() {
  const pool = createPool(process.env.TEST_DATABASE_URL);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(pool);
  const app = await buildApp({ pool, logger: false, nudity: async () => nudity.next });
  await app.ready();
  return { app, pool, close: async () => { await app.close(); await pool.end(); } };
}

export async function login(app, email) {
  await app.inject({ method: 'POST', url: '/api/entrar/codigo', payload: { email } });
  const mail = [...outbox].reverse().find((m) => m.to === email.toLowerCase());
  const code = mail.subject.match(/(\d{6})/)[1];
  const res = await app.inject({ method: 'POST', url: '/api/entrar/verificar', payload: { email, codigo: code } });
  const cookie = res.cookies.find((c) => c.name === 'laco_sessao');
  return { cookie: `laco_sessao=${cookie.value}`, body: res.json() };
}

export function client(app, cookie) {
  const call = (method) => (url, payload) =>
    app.inject({ method, url, payload, headers: { cookie } });
  return { get: call('GET'), post: call('POST'), put: call('PUT'), del: call('DELETE'), cookie };
}

// Manchas aleatórias: cada foto é diferente (senão o detector de foto repetida dispara)
export const randomPhoto = () =>
  sharp(Buffer.from(Array.from({ length: 8 * 10 * 3 }, () => Math.floor(Math.random() * 256))), { raw: { width: 8, height: 10, channels: 3 } })
    .resize(400, 500).jpeg().toBuffer();

export async function uploadPhoto(app, cookie, buf) {
  const boundary = '----laco' + Math.random().toString(16).slice(2);
  buf ??= await randomPhoto();
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="foto"; filename="f.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`),
    buf,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return app.inject({
    method: 'POST', url: '/api/eu/fotos', payload: body,
    headers: { cookie, 'content-type': `multipart/form-data; boundary=${boundary}` },
  });
}

// Cria uma pessoa com perfil completo
export async function person(app, email, profile = {}, answers = []) {
  const { cookie } = await login(app, email);
  const c = client(app, cookie);
  await c.post('/api/eu/consentimento', { termos: true, dados_sensiveis: true });
  const res = await c.put('/api/eu/perfil', {
    nome: email.split('@')[0], nascimento: '1995-05-10', genero: 'mulher', interesse: ['homem'],
    intencao: 'serio', cidade: 'Curitiba', bio: 'Oi!', ...profile,
  });
  if (res.statusCode !== 200) throw new Error(res.body);
  await uploadPhoto(app, cookie);
  if (answers.length) await c.put('/api/eu/respostas', { respostas: answers });
  const me = (await c.get('/api/eu')).json();
  return { ...c, id: me.id, me };
}
