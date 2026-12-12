// SPDX-License-Identifier: AGPL-3.0-or-later
// Alerta de golpe: detecta pedidos de dinheiro, Pix, investimento, links e
// tentativa de levar a conversa para outro app. Nunca bloqueia a mensagem;
// só mostra um aviso para quem recebe.

const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const RULES = [
  {
    kind: 'dinheiro',
    re: /\b(pix|chave pix|transfer(e|ir|encia)|deposit(a|o|ar)|emprest(a|ar|imo|ado)|me (manda|envia|passa) (um )?(dinheiro|grana|valor)|(dinheiro|grana) emprestad|boleto|cartao de credito|vaquinha|ajuda financeira|r\$ ?\d|\d+ ?reais)\b/,
  },
  {
    kind: 'investimento',
    re: /\b(invest(e|ir|imento)|cripto|bitcoin|btc|usdt|forex|trader?|renda extra|lucro garantido|retorno garantido|plataforma de (investimento|trade)|day ?trade)\b/,
  },
  { kind: 'link', re: /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|io|xyz|top|bet|site|online|app|me)\b|bit\.ly|wa\.me|t\.me)/ },
  { kind: 'outro_app', re: /\b(whats(app)?|zap|telegram|signal|insta(gram)?|meu numero|me chama no|me adiciona)\b/ },
];

export const WARNING_TEXT = {
  dinheiro: 'Esta mensagem fala de dinheiro ou Pix. Nunca envie dinheiro para quem você ainda não conhece pessoalmente.',
  investimento: 'Esta mensagem fala de investimento. Golpes de romance costumam oferecer "lucro garantido".',
  link: 'Esta mensagem tem um link. Cuidado com sites que pedem login, dados ou pagamento.',
  outro_app: 'A pessoa sugeriu ir para outro app. Aqui você pode denunciar e bloquear; lá fora, não. Vá só quando se sentir segura(o).',
};

export function detectWarnings(text) {
  const t = norm(text || '');
  return RULES.filter((r) => r.re.test(t)).map((r) => r.kind);
}
