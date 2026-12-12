// SPDX-License-Identifier: AGPL-3.0-or-later
import pg from 'pg';
import { config } from './config.js';

// datas (date) voltam como texto 'AAAA-MM-DD', sem conversão de fuso
pg.types.setTypeParser(1082, (v) => v);

export function createPool(url = config.databaseUrl) {
  return new pg.Pool({ connectionString: url, max: 10 });
}

export async function tx(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
