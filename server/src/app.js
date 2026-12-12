// SPDX-License-Identifier: AGPL-3.0-or-later
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import { mkdir } from 'node:fs/promises';
import { config } from './config.js';
import { sha256, HttpError, SESSION_COOKIE } from './util.js';
import { Hub } from './realtime.js';
import { consentPending } from './privacy.js';
import authRoutes from './routes/auth.js';
import profileRoutes from './routes/profile.js';
import discoverRoutes from './routes/discover.js';
import chatRoutes from './routes/chat.js';
import safetyRoutes from './routes/safety.js';
import accountRoutes from './routes/account.js';
import adminRoutes from './routes/admin.js';
import instanceRoutes from './routes/instance.js';
import encontroRoutes from './routes/encontro.js';
import ageRoutes from './routes/age.js';
import phoneRoutes from './routes/phone.js';
import moderatorRoutes from './routes/moderators.js';
import { nudityScore } from './moderation.js';

export async function buildApp({ pool, logger = true, nudity = nudityScore } = {}) {
  const app = Fastify({ logger, trustProxy: true, bodyLimit: 1024 * 1024 });
  app.decorate('db', pool);
  app.decorate('hub', new Hub());
  app.decorate('nudityScore', nudity);

  await mkdir(config.uploadsDir, { recursive: true });
  const s3 = config.photos.s3;
  if (config.photos.storage === 's3' && !(s3.endpoint && s3.bucket && s3.accessKey && s3.secretKey)) {
    throw new Error('PHOTOS_STORAGE=s3 precisa de S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY e S3_SECRET_KEY.');
  }

  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await app.register(multipart, { limits: { fileSize: 8 * 1024 * 1024, files: 1 } });
  await app.register(websocket);

  app.setErrorHandler((err, req, reply) => {
    const status = err.statusCode || 500;
    if (status >= 500) req.log.error(err);
    reply.code(status).send({ erro: status >= 500 ? 'Erro interno. Tente de novo.' : err.message });
  });

  // Carrega a pessoa logada (se houver) a partir do cookie de sessão
  app.decorateRequest('user', null);
  app.addHook('preHandler', async (req) => {
    const token = req.cookies?.[SESSION_COOKIE];
    if (!token) return;
    const { rows } = await pool.query(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [sha256(token)],
    );
    if (!rows[0]) return;
    req.user = rows[0];
    if (Date.now() - new Date(req.user.last_seen_at).getTime() > 10 * 60 * 1000) {
      await pool.query('UPDATE users SET last_seen_at = now() WHERE id = $1', [req.user.id]);
    }
  });

  // Ganchos de autorização usados pelas rotas
  app.decorate('requireUser', async (req) => {
    if (!req.user) throw new HttpError(401, 'Faça login para continuar.');
  });
  app.decorate('requireActive', async (req) => {
    if (!req.user) throw new HttpError(401, 'Faça login para continuar.');
    if (req.user.status === 'suspended') throw new HttpError(403, 'Sua conta está suspensa.');
    if (consentPending(req.user)) throw new HttpError(403, 'Aceite os termos e a política de privacidade para continuar.');
    if (!req.user.onboarded) throw new HttpError(403, 'Complete seu perfil primeiro.');
    if (config.ageVerification === 'manual' && !req.user.age_verified_at) throw new HttpError(403, 'Confirme sua idade para continuar.');
  });
  app.decorate('requireAdmin', async (req) => {
    if (!req.user?.is_admin) throw new HttpError(403, 'Acesso só para moderação.');
  });

  await app.register(instanceRoutes, { prefix: '/api' });
  await app.register(authRoutes, { prefix: '/api' });
  await app.register(profileRoutes, { prefix: '/api' });
  await app.register(discoverRoutes, { prefix: '/api' });
  await app.register(chatRoutes, { prefix: '/api' });
  await app.register(safetyRoutes, { prefix: '/api' });
  await app.register(accountRoutes, { prefix: '/api' });
  await app.register(adminRoutes, { prefix: '/api' });
  await app.register(encontroRoutes, { prefix: '/api' });
  await app.register(ageRoutes, { prefix: '/api' });
  await app.register(phoneRoutes, { prefix: '/api' });
  await app.register(moderatorRoutes, { prefix: '/api' });

  // Usado pelo healthcheck do Docker e pelo monitor: só responde ok se o banco também responde.
  app.get('/saude', async (req, reply) => {
    try {
      await pool.query('SELECT 1');
      return { ok: true };
    } catch (err) {
      req.log.error(err, 'saude: banco indisponível');
      return reply.code(503).send({ ok: false, erro: 'Banco indisponível.' });
    }
  });

  // App web (PWA) servido pelo próprio servidor
  await app.register(fastifyStatic, { root: config.webDir, prefix: '/', index: 'index.html' });
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/')) return reply.code(404).send({ erro: 'Não encontrado.' });
    return reply.sendFile('index.html');
  });

  return app;
}
