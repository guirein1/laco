// SPDX-License-Identifier: AGPL-3.0-or-later
// Onde ficam as fotos de perfil. PHOTOS_STORAGE=disco (padrão) usa UPLOADS_DIR;
// PHOTOS_STORAGE=s3 usa um bucket compatível com S3 (MinIO, Garage, R2, B2...), para rodar
// mais de um servidor. O bucket fica privado: as fotos continuam passando pelo app,
// que confere login e bloqueio antes de entregar.
// Sem SDK: as três chamadas (PUT, GET, DELETE) são assinadas aqui com AWS Signature V4.
import { createHash, createHmac } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';

const hex = (data) => createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();

// Assina uma requisição S3 (cabeçalho Authorization). Exportada para o teste com o exemplo oficial da AWS.
export function signV4({ method, url, headers, payloadHash, accessKey, secretKey, region, amzDate }) {
  const u = new URL(url);
  const date = amzDate.slice(0, 8);
  const all = { ...headers, host: u.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
  const names = Object.keys(all).map((k) => k.toLowerCase()).sort();
  const lower = Object.fromEntries(Object.entries(all).map(([k, v]) => [k.toLowerCase(), String(v).trim()]));
  const canonical = [method, u.pathname, u.searchParams.toString(),
    names.map((k) => `${k}:${lower[k]}\n`).join(''), names.join(';'), payloadHash].join('\n');
  const scope = `${date}/${region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, hex(canonical)].join('\n');
  let key = hmac(`AWS4${secretKey}`, date);
  for (const part of [region, 's3', 'aws4_request']) key = hmac(key, part);
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  return {
    ...all,
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
  };
}

async function s3(method, filename, body) {
  const { endpoint, bucket, region, accessKey, secretKey } = config.photos.s3;
  // Endereço no estilo caminho (endpoint/bucket/arquivo): é o que MinIO e afins esperam.
  const url = `${endpoint.replace(/\/$/, '')}/${bucket}/${encodeURIComponent(filename)}`;
  const amzDate = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const headers = signV4({
    method, url, headers: body ? { 'content-type': 'image/webp' } : {},
    payloadHash: hex(body || ''), accessKey, secretKey, region, amzDate,
  });
  delete headers.host; // o fetch põe o host sozinho
  const res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(15_000) });
  if (method === 'GET' && res.status === 404) return null;
  if (!res.ok && !(method === 'DELETE' && res.status === 404)) throw new Error(`S3 ${method} ${res.status}`);
  return method === 'GET' ? Buffer.from(await res.arrayBuffer()) : null;
}

const onDisk = (filename) => path.join(config.uploadsDir, filename);
const useS3 = () => config.photos.storage === 's3';

export const savePhoto = (filename, buf) => (useS3() ? s3('PUT', filename, buf) : writeFile(onDisk(filename), buf));
// Devolve o conteúdo ou null se não existir.
export const readPhoto = (filename) => (useS3() ? s3('GET', filename) : readFile(onDisk(filename)).catch(() => null));
export const deletePhoto = (filename) => (useS3() ? s3('DELETE', filename) : unlink(onDisk(filename))).catch(() => {});
