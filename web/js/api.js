// SPDX-License-Identifier: GPL-3.0-or-later
export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function request(method, url, body) {
  const opts = { method, headers: {}, credentials: 'same-origin' };
  if (body instanceof FormData) opts.body = body;
  else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['content-type'] = 'application/json'; }
  const res = await fetch('/api' + url, opts);
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, data?.erro || 'Algo deu errado. Tente de novo.');
  return data;
}

export const api = {
  get: (u) => request('GET', u),
  post: (u, b = {}) => request('POST', u, b),
  put: (u, b = {}) => request('PUT', u, b),
  del: (u, b = {}) => request('DELETE', u, b),
  upload: (u, file) => { const f = new FormData(); f.append('foto', file); return request('POST', u, f); },
};

// Tempo real: reconecta sozinho, com espera crescente
export function live(onEvent) {
  let ws, wait = 1000, stopped = false;
  const open = () => {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ao-vivo`);
    ws.onmessage = (e) => { try { onEvent(JSON.parse(e.data)); } catch {} };
    ws.onopen = () => { wait = 1000; };
    ws.onclose = (e) => { if (!stopped && e.code !== 4401) setTimeout(open, wait = Math.min(wait * 2, 30000)); };
  };
  open();
  return () => { stopped = true; ws?.close(); };
}
