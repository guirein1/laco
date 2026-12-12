// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { config } from './config.js';

export const sha256 = (s) => createHash('sha256').update(s).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');
export const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.statusCode = status;
  }
}
export const fail = (status, message) => { throw new HttpError(status, message); };

// "Hoje" no fuso da instância (por padrão, America/Sao_Paulo), como 'AAAA-MM-DD'
export function today(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function ageFrom(birthdate, now = new Date()) {
  const [y, m, d] = birthdate.split('-').map(Number);
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age--;
  return age;
}

// Distância em km (haversine)
export function distanceKm(a, b) {
  if (a.lat == null || b.lat == null) return null;
  const r = 6371, toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

// Distância nunca é mostrada exata, só em faixas
export function distanceBand(km) {
  if (km == null) return null;
  if (km < 5) return 'a menos de 5 km';
  if (km < 15) return 'entre 5 e 15 km';
  if (km < 50) return 'entre 15 e 50 km';
  return 'a mais de 50 km';
}

export const normCity = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

// Arredonda para ~1 km: o servidor nunca guarda a localização exata
export const roundCoord = (v) => (v == null || Number.isNaN(Number(v)) ? null : Math.round(Number(v) * 100) / 100);

export function pairKey(x, y) {
  return x < y ? [x, y] : [y, x];
}
export const SESSION_COOKIE = 'laco_sessao';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function uuid(v, what = 'Identificador') {
  const s = String(v ?? '');
  if (!UUID_RE.test(s)) throw new HttpError(400, `${what} inválido.`);
  return s;
}
