// SPDX-License-Identifier: AGPL-3.0-or-later
// Pix "copia e cola" estático (BR Code, padrão EMV do Banco Central), gerado aqui mesmo:
// sem provedor de pagamento, sem valor fixo e sem registro de quem pagou. Como o app não
// sabe quem apoiou, não tem como dar vantagem a ninguém.

const field = (id, value) => `${id}${String(value.length).padStart(2, '0')}${value}`;
// Nome e cidade no BR Code: sem acento e com tamanho limitado.
const plain = (s, max) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w .-]/g, '').trim().slice(0, max);

// CRC-16/CCITT-FALSE (polinômio 0x1021, início 0xFFFF), exigido no campo 63
export function crc16(str) {
  let crc = 0xffff;
  for (const byte of Buffer.from(str, 'utf8')) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function pixCopiaECola({ key, name, city }) {
  const payload = field('00', '01')
    + field('26', field('00', 'br.gov.bcb.pix') + field('01', key))
    + field('52', '0000') + field('53', '986') + field('58', 'BR')
    + field('59', plain(name, 25) || 'LACO') + field('60', plain(city, 15) || 'BRASIL')
    + field('62', field('05', '***'))
    + '6304';
  return payload + crc16(payload);
}
