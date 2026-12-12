// SPDX-License-Identifier: AGPL-3.0-or-later
// Configuração da instância. Tudo vem de variáveis de ambiente (veja .env.example).

import { fileURLToPath } from 'node:url';

const env = process.env;
const int = (v, d) => (v === undefined || v === '' ? d : Number.parseInt(v, 10));

export const config = {
  port: int(env.PORT, 3000),
  host: env.HOST || '0.0.0.0',
  databaseUrl: env.DATABASE_URL || 'postgres://laco:laco@localhost:5432/laco',
  publicUrl: env.PUBLIC_URL || 'http://localhost:3000',
  // fileURLToPath (e não .pathname) para funcionar em pasta com espaço ou acento
  uploadsDir: env.UPLOADS_DIR || fileURLToPath(new URL('../../data/uploads/', import.meta.url)),
  webDir: env.WEB_DIR || fileURLToPath(new URL('../../web/', import.meta.url)),
  // Fotos de perfil: 'disco' (UPLOADS_DIR) ou 's3' (bucket compatível, veja src/storage.js)
  photos: {
    storage: env.PHOTOS_STORAGE || 'disco',
    s3: {
      endpoint: env.S3_ENDPOINT || '',
      bucket: env.S3_BUCKET || '',
      region: env.S3_REGION || 'us-east-1',
      accessKey: env.S3_ACCESS_KEY || '',
      secretKey: env.S3_SECRET_KEY || '',
    },
  },
  // Em modo dev o código de login também aparece no log do servidor.
  devMode: env.LACO_DEV === '1',
  secureCookies: env.SECURE_COOKIES === '1',
  // SMS só para confirmar telefone (veja src/sms.js)
  sms: {
    provider: env.SMS_PROVIDER || 'desligado',
    webhookUrl: env.SMS_WEBHOOK_URL || '',
    webhookToken: env.SMS_WEBHOOK_TOKEN || '',
    // chave do HMAC que guarda o número (obrigatória com SMS ligado)
    hashKey: env.PHONE_HASH_KEY || '',
  },
  smtp: {
    host: env.SMTP_HOST || 'localhost',
    port: int(env.SMTP_PORT, 1025),
    secure: env.SMTP_SECURE === '1',
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.SMTP_FROM || 'Laço <nao-responda@laco.local>',
  },
  // Verificação de idade antes de usar o app (ECA Digital). 'manual' = documento + selfie revisados
  // pela moderação. 'desligada' só para desenvolvimento ou instância fechada de teste.
  ageVerification: env.AGE_VERIFICATION === 'desligada' ? 'desligada' : 'manual',
  // Chave (32 bytes em base64) que cifra as imagens de documento e selfie em disco.
  ageCheckKey: env.AGE_CHECK_KEY || '',
  adminEmails: (env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  instance: {
    name: env.INSTANCE_NAME || 'Laço (instância local)',
    admin: env.INSTANCE_ADMIN || 'Não informado',
    dataLocation: env.INSTANCE_DATA_LOCATION || 'Servidor próprio da instância',
    rulesUrl: env.INSTANCE_RULES_URL || '',
    // LGPD: quem decide sobre os dados (controlador) e o canal com o titular (encarregado, art. 41)
    controller: env.INSTANCE_CONTROLLER || 'Não informado',
    dpoName: env.INSTANCE_DPO_NAME || 'Não informado',
    dpoEmail: env.INSTANCE_DPO_EMAIL || '',
    // AGPL: quem usa o serviço pela rede tem direito ao código-fonte da versão que roda aqui
    sourceUrl: env.SOURCE_URL || '',
    // Apoio voluntário via Pix (opcional). Vazio = a tela de apoio não aparece.
    pixKey: env.INSTANCE_PIX_KEY || '',
    pixName: env.INSTANCE_PIX_NAME || '',
    pixCity: env.INSTANCE_PIX_CITY || '',
  },
  // Conta sem login por tantos dias é apagada (0 = nunca)
  inactiveAccountDays: int(env.INACTIVE_ACCOUNT_DAYS, 730),
  timezone: env.TZ_INSTANCE || 'America/Sao_Paulo',
  moderation: {
    // Detecção de nudez nas fotos, rodando na própria máquina (0 desliga)
    nudity: env.NUDEZ_DETECCAO !== '0',
    // Acima deste valor (0 a 1) a foto fica escondida até a moderação olhar
    nudityThreshold: Number(env.NUDEZ_LIMIAR || 0.8),
    nudityModel: env.NUDEZ_MODELO || 'onnx-community/nsfw_image_detection-ONNX',
    modelsDir: env.MODELS_DIR || new URL('../../data/modelos/', import.meta.url).pathname,
    // Conta precisa ter esta idade (dias) para se candidatar a moderar
    candidateMinDays: int(env.MOD_CONTA_MIN_DIAS, 90),
  },
  // Moderação comunitária com dupla checagem cega (docs/POTE_MODERACAO.md)
  community: {
    // fração dos casos que são gabarito (já decididos), sem aviso
    goldRate: Number(env.MOD_GABARITO_TAXA || 0.08),
    trainingCases: int(env.MOD_TREINO_CASOS, 30),
    trainingPrecision: 0.9,
    promotionCases: int(env.MOD_PROMOCAO_CASOS, 500),
    promotionPrecision: 0.92,
    // tempo para votar depois de receber o caso
    assignmentMinutes: 30,
    // Limites de quem modera. Os tetos (Math.min) impedem que a instância configure jornada longa.
    limits: {
      sessionMinutes: Math.min(int(env.MOD_LIMITE_SESSAO_MIN, 45), 60),
      breakMinutes: Math.max(int(env.MOD_PAUSA_MIN, 15), 10),
      dayMinutes: Math.min(int(env.MOD_LIMITE_DIA_MIN, 120), 240),
      dayCases: Math.min(int(env.MOD_LIMITE_DIA_CASOS, 120), 240),
      weekMinutes: Math.min(int(env.MOD_LIMITE_SEMANA_MIN, 480), 960),
      weekDays: Math.min(int(env.MOD_LIMITE_SEMANA_DIAS, 5), 6),
      // nudez, conteúdo sexual e violência por dia
      heavyCases: Math.min(int(env.MOD_LIMITE_PESADOS_DIA, 30), 60),
    },
  },
  // Pote de moderação. 'desligado' (padrão) ou 'simulacao': calcula e publica, sem pagar ninguém.
  // Pagamento real fica de fora até haver parecer jurídico e contábil (docs/POTE_MODERACAO.md).
  pot: {
    mode: env.POTE_MODO === 'simulacao' ? 'simulacao' : 'desligado',
    share: Math.min(Math.max(Number(env.POTE_FATIA || 0.7), 0), 1),
    cap: Math.min(Math.max(Number(env.POTE_TETO || 0.25), 0.05), 1),
    reserve: Math.min(Math.max(Number(env.POTE_RESERVA || 0.1), 0), 0.5),
  },
};
