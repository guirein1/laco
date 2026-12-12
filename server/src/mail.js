// SPDX-License-Identifier: AGPL-3.0-or-later
import nodemailer from 'nodemailer';
import { config } from './config.js';

let transport;
// Em testes, as mensagens ficam guardadas aqui em vez de serem enviadas.
export const outbox = [];

export async function sendMail({ to, subject, text }) {
  if (process.env.LACO_MAIL === 'memoria') {
    outbox.push({ to, subject, text });
    return;
  }
  transport ??= nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
  });
  await transport.sendMail({ from: config.smtp.from, to, subject, text });
}
