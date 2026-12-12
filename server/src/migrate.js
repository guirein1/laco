// SPDX-License-Identifier: AGPL-3.0-or-later
// Aplica as migrações em ordem e semeia as perguntas. Roda sozinho no início do servidor.
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { QUESTIONS } from './questions.js';

const dir = fileURLToPath(new URL('../migrations/', import.meta.url));

export async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const done = new Set((await pool.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = await readFile(dir + f, 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw new Error(`Falha na migração ${f}: ${err.message}`);
    } finally {
      client.release();
    }
  }
  for (const q of QUESTIONS) {
    await pool.query(
      `INSERT INTO questions (id, text, options) VALUES ($1, $2, $3)
       ON CONFLICT (id) DO UPDATE SET text = EXCLUDED.text, options = EXCLUDED.options`,
      [q.id, q.text, JSON.stringify(q.options)],
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { createPool } = await import('./db.js');
  const pool = createPool();
  await migrate(pool);
  console.log('Migrações aplicadas.');
  await pool.end();
}
