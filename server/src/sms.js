// SPDX-License-Identifier: AGPL-3.0-or-later
// SMS só para confirmar o telefone, nunca para entrar. O envio é plugável (SMS_PROVIDER):
//   desligado (padrão): a opção nem aparece no app
//   log:      o código vai para o log do servidor (desenvolvimento)
//   webhook:  POST JSON { to, text } para SMS_WEBHOOK_URL, com SMS_WEBHOOK_TOKEN como Bearer.
//             Serve para um gateway próprio (ex.: app de gateway SMS num celular Android)
//             ou para um adaptador fino na frente de qualquer provedor.
// Em testes (LACO_SMS=memoria) as mensagens ficam em smsOutbox.
import { config } from './config.js';

export const smsOutbox = [];

export const smsEnabled = () => process.env.LACO_SMS === 'memoria' || config.sms.provider !== 'desligado';

export async function sendSms({ to, text }, log) {
  if (process.env.LACO_SMS === 'memoria') { smsOutbox.push({ to, text }); return; }
  const { provider, webhookUrl, webhookToken } = config.sms;
  if (provider === 'log') { log?.warn({ to, text }, 'SMS (modo log)'); return; }
  if (provider === 'webhook') {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(webhookToken ? { authorization: `Bearer ${webhookToken}` } : {}) },
      body: JSON.stringify({ to, text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Gateway de SMS respondeu ${res.status}`);
    return;
  }
  throw new Error('SMS desligado nesta instância.');
}

// Celular brasileiro em E.164 (+55 + DDD + 9 dígitos). Devolve null se não for válido.
export function normalizePhoneBR(input) {
  let d = String(input ?? '').replace(/\D/g, '');
  if (d.startsWith('55') && d.length === 13) d = d.slice(2);
  if (d.length !== 11 || d[2] !== '9' || d[0] === '0') return null;
  return `+55${d}`;
}
