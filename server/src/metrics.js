// SPDX-License-Identifier: AGPL-3.0-or-later
// Métricas que respeitam quem usa: só contagens agregadas, calculadas na hora a partir
// do que o app já guarda para funcionar. Nenhum evento novo é registrado, nada sai do
// servidor e nenhum número é por pessoa. Medimos se o app ajuda (conversas, encontros,
// segurança), não tempo de tela.

// Contagem pequena demais poderia apontar alguém: abaixo disso vira null ("menos de 5").
export const MIN_COUNT = 5;
const CACHE_MS = 3600e3;
let cache = null;

const safe = (n) => (n >= MIN_COUNT ? n : null);
const pct = (part, total) => (total >= MIN_COUNT ? Math.round((100 * part) / total) : null);

export async function instanceNumbers(db, now = Date.now()) {
  if (cache && now - cache.at < CACHE_MS) return cache.data;
  const one = async (sql) => (await db.query(sql)).rows[0];
  const pessoas = await one(`SELECT count(*) FILTER (WHERE last_seen_at > now() - interval '7 days')::int AS ativas_7d
    FROM users WHERE status = 'active' AND onboarded`);
  const conversas = await one(`SELECT
      count(*) FILTER (WHERE created_at > now() - interval '30 days')::int AS iniciadas,
      count(*) FILTER (WHERE closed_at > now() - interval '30 days')::int AS encerradas
    FROM matches`);
  const encontros = await one(`SELECT count(*)::int AS respostas,
      count(*) FILTER (WHERE met = 'sim')::int AS aconteceram,
      count(*) FILTER (WHERE felt_safe IS NOT NULL)::int AS responderam_seguranca,
      count(*) FILTER (WHERE felt_safe)::int AS seguros
    FROM date_feedback WHERE created_at > now() - interval '30 days'`);
  const mod = await one(`SELECT
      count(*) FILTER (WHERE status = 'aberta')::int AS abertas,
      count(*) FILTER (WHERE resolved_at > now() - interval '30 days')::int AS decididas,
      count(*) FILTER (WHERE resolved_at > now() - interval '30 days' AND resolved_at <= due_at)::int AS no_prazo,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM resolved_at - created_at) / 3600)
        FILTER (WHERE resolved_at > now() - interval '30 days') AS mediana_horas
    FROM reports`);
  const data = {
    atualizado_em: new Date(now).toISOString(),
    minimo_para_mostrar: MIN_COUNT,
    pessoas_ativas_7_dias: safe(pessoas.ativas_7d),
    ultimos_30_dias: {
      conversas_iniciadas: safe(conversas.iniciadas),
      conversas_encerradas: safe(conversas.encerradas),
      encontros_que_aconteceram_pct: pct(encontros.aconteceram, encontros.respostas),
      se_sentiram_seguros_pct: pct(encontros.seguros, encontros.responderam_seguranca),
      denuncias_decididas: safe(mod.decididas),
      denuncias_no_prazo_pct: pct(mod.no_prazo, mod.decididas),
      horas_ate_decisao_mediana: mod.decididas >= MIN_COUNT ? Math.round(mod.mediana_horas * 10) / 10 : null,
    },
    denuncias_na_fila: mod.abertas,
    o_que_nao_medimos: [
      'Tempo de tela, cliques, rolagem ou quanto tempo você passa em cada perfil',
      'Ferramentas de análise ou anúncios de terceiros (nenhum script de fora roda no app)',
      'Qualquer número por pessoa: tudo aqui é contagem do servidor inteiro',
    ],
  };
  cache = { at: now, data };
  return data;
}

export function clearNumbersCache() { cache = null; }
