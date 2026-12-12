// SPDX-License-Identifier: AGPL-3.0-or-later
import { buildApp } from './app.js';
import { config } from './config.js';
import { createPool } from './db.js';
import { migrate } from './migrate.js';
import { warmUpNudity } from './moderation.js';

const pool = createPool();
for (let i = 0; ; i++) {
  try { await pool.query('SELECT 1'); break; } catch (err) {
    if (i >= 30) throw err;
    console.log('Aguardando o banco de dados…');
    await new Promise((r) => setTimeout(r, 1000));
  }
}
await migrate(pool);
const app = await buildApp({ pool });
await app.listen({ port: config.port, host: config.host });
warmUpNudity(app.log);
if (config.devMode) app.log.warn('LACO_DEV=1: códigos de login aparecem no log. Não use assim em produção.');
