// SPDX-License-Identifier: AGPL-3.0-or-later
// Pote de moderação (docs/POTE_MODERACAO.md). Só calcula e publica: nada aqui paga ninguém.
//   P   = fatia × (receita − custos − reserva), nunca negativo; reserva = POTE_RESERVA × (receita − custos)
//   S_i = √volume × precisão²   (retorno decrescente: dobrar o volume rende ~41% a mais de pontos)
//   P_i = min(P × S_i / ΣS, teto × P); o que passa do teto volta para a reserva, não para quem trabalhou mais.
import { config } from './config.js';

export const COST_CATEGORIES = { servidor: 'Servidor', manutencao: 'Manutenção', equipamento: 'Equipamento', impostos: 'Impostos e taxas', outros: 'Outros custos' };
export const INCOME_CATEGORIES = { apoio: 'Apoio voluntário (Pix)', assinaturas: 'Assinaturas', outros: 'Outras receitas' };
// Com menos casos de gabarito que isso no mês, a precisão ainda é provisória e vale este valor.
export const MIN_JUDGED = 5;
export const PROVISIONAL_PRECISION = 0.9;
export const MIN_PRECISION = 0.8;

export const monthOf = (s) => {
  const m = /^(\d{4})-(\d{2})$/.exec(s || '');
  if (!m || +m[2] < 1 || +m[2] > 12) return null;
  return `${m[1]}-${m[2]}`;
};
export const currentMonth = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone, year: 'numeric', month: '2-digit' }).format(new Date());

// Pura, para testar sem banco: moderadores = [{ id, volume, julgados, acertos }]
export function splitPot(pot, moderators, cap = config.pot.cap) {
  const scored = moderators.map((m) => {
    const precision = m.julgados >= MIN_JUDGED ? m.acertos / m.julgados : PROVISIONAL_PRECISION;
    const points = m.volume > 0 && precision >= MIN_PRECISION ? Math.sqrt(m.volume) * precision ** 2 : 0;
    return { ...m, precisao: precision, provisoria: m.julgados < MIN_JUDGED, pontos: points };
  });
  const total = scored.reduce((t, m) => t + m.pontos, 0);
  const capCents = Math.floor(pot * cap);
  for (const m of scored) m.parte_centavos = total ? Math.min(Math.floor((pot * m.pontos) / total), capCents) : 0;
  const paid = scored.reduce((t, m) => t + m.parte_centavos, 0);
  return { moderadores: scored, distribuido_centavos: paid, sobra_centavos: pot - paid };
}

export async function computePot(db, month) {
  const start = `${month}-01`;
  const { rows: entries } = await db.query(
    'SELECT kind, category, sum(amount_cents)::bigint AS total FROM pot_entries WHERE month = $1 GROUP BY kind, category', [start]);
  const sum = (kind) => entries.filter((e) => e.kind === kind).reduce((t, e) => t + Number(e.total), 0);
  const income = sum('receita');
  const costs = sum('custo');
  const net = income - costs;
  const reserve = net > 0 ? Math.round(net * config.pot.reserve) : 0;
  const pot = Math.max(0, Math.floor((net - reserve) * config.pot.share));

  const { rows: mods } = await db.query(
    `SELECT a.moderator_id AS id,
            count(*)::int AS volume, count(a.correct)::int AS julgados, count(*) FILTER (WHERE a.correct)::int AS acertos
     FROM mod_assignments a
     WHERE a.voted_at IS NOT NULL AND a.vote <> 'impedido' AND a.role <> 'treino'
       AND (a.voted_at AT TIME ZONE $2) >= $1::date AND (a.voted_at AT TIME ZONE $2) < ($1::date + interval '1 month')
     GROUP BY a.moderator_id`, [start, config.timezone]);
  const split = splitPot(pot, mods);

  const { rows: [q] } = await db.query(
    `SELECT count(*) FILTER (WHERE l.data->>'dupla' = 'true')::int AS comunidade,
            count(*) FILTER (WHERE l.data->>'desempate' = 'true')::int AS desempates
     FROM moderation_log l
     WHERE l.action LIKE 'denuncia_%' AND (l.created_at AT TIME ZONE $2) >= $1::date
       AND (l.created_at AT TIME ZONE $2) < ($1::date + interval '1 month')`, [start, config.timezone]);

  return {
    mes: month,
    modo: config.pot.mode,
    receita_centavos: income,
    custos_centavos: costs,
    por_categoria: entries.map((e) => ({
      tipo: e.kind,
      categoria: (e.kind === 'custo' ? COST_CATEGORIES : INCOME_CATEGORIES)[e.category] || e.category,
      total_centavos: Number(e.total),
    })),
    // a sobra do teto só existe quando o pote é simulado
    reserva_centavos: reserve + (config.pot.mode === 'simulacao' ? split.sobra_centavos : 0),
    fatia: config.pot.share,
    teto: config.pot.cap,
    pote_centavos: pot,
    ...split,
    casos: { decididos_pela_comunidade: q.comunidade, foram_para_desempate: q.desempates },
  };
}

// Versão pública: sem nomes nem ids, só faixas.
export function publicPot(p) {
  const bands = [[0, 1000, 'até R$ 10'], [1000, 5000, 'R$ 10 a R$ 50'], [5000, 20000, 'R$ 50 a R$ 200'], [20000, Infinity, 'mais de R$ 200']];
  const paid = p.moderadores.filter((m) => m.parte_centavos > 0);
  return {
    mes: p.mes,
    modo: p.modo,
    aviso: 'Moderação voluntária: o pote é calculado e publicado como simulação, e ninguém é pago por enquanto.',
    receita_centavos: p.receita_centavos,
    custos_centavos: p.custos_centavos,
    por_categoria: p.por_categoria,
    reserva_centavos: p.reserva_centavos,
    fatia: p.fatia,
    teto: p.teto,
    pote_centavos: p.modo === 'simulacao' ? p.pote_centavos : null,
    moderadores_com_parte: p.modo === 'simulacao' ? paid.length : null,
    faixas: p.modo === 'simulacao'
      ? bands.map(([lo, hi, nome]) => ({ faixa: nome, pessoas: paid.filter((m) => m.parte_centavos >= lo && m.parte_centavos < hi).length }))
      : null,
    casos: p.casos,
  };
}
