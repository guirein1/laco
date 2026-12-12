// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Algoritmo de sugestões do Laço.
//
// Este arquivo é a regra inteira: não existe outro lugar que mexe na ordem
// das sugestões. Os pesos ficam em WEIGHTS e são publicados pela própria
// instância em GET /api/instancia/algoritmo.
//
// O que o algoritmo NUNCA usa: pagamento ou apoio, tempo de tela, raça,
// renda, dados sensíveis, semelhança de rosto.

import { distanceBand } from './util.js';

export const ALGORITHM_VERSION = '0.1.0';

export const WEIGHTS = {
  compatibilidade: 0.35, // respostas em comum
  intencao: 0.15,        // mesma intenção (sério, casual, amizade, descobrindo)
  distancia: 0.15,       // quanto mais perto, melhor, dentro do raio dos dois
  interesse_mutuo: 0.2,  // a pessoa já curtiu algo seu
  justica: 0.15,         // bônus para quem apareceu pouco nos últimos 7 dias
};

export const LIMITS = {
  sugestoes_por_dia: 8,
  // teto de vezes que um perfil aparece por dia, somando todo mundo
  teto_exposicao_dia: 30,
  // peso máximo que "ser curtido em geral" pode ter no total (para não virar ranking de beleza)
  peso_max_popularidade: 0.04,
  // perfis sem acesso há mais dias que isto saem da fila
  dias_inativo: 14,
  conversas_ativas_max: 5,
};

const INTENT_LABEL = {
  serio: 'algo sério',
  casual: 'algo casual',
  amizade: 'amizade',
  descobrindo: 'ainda estão descobrindo',
};

// Combinações de intenção aceitas pelos dois lados
export function intentsCompatible(a, b) {
  if (a === b) return true;
  const pair = new Set([a, b]);
  return pair.has('descobrindo') && (pair.has('serio') || pair.has('casual'));
}

// Respostas em comum: concordância ponderada (peso 2 se alguém marcou como importante)
export function compatibility(myAnswers, theirAnswers, questions) {
  let total = 0, agree = 0;
  const agreements = [];
  for (const [qid, mine] of myAnswers) {
    const theirs = theirAnswers.get(qid);
    if (!theirs) continue;
    const w = mine.important || theirs.important ? 2 : 1;
    total += w;
    if (mine.option === theirs.option) {
      agree += w;
      const q = questions.get(qid);
      if (q) agreements.push({ w, text: `Vocês dois responderam "${q.options[mine.option]}" para "${q.text}"` });
    }
  }
  agreements.sort((x, y) => y.w - x.w);
  return { value: total === 0 ? 0.5 : agree / total, common: total, agreements };
}

/**
 * Pontua um candidato para "me". Retorna a pontuação total e os fatores,
 * já com o texto que aparece em "Por que você está vendo isso?".
 */
export function scoreCandidate(me, cand, ctx) {
  const factors = [];

  const comp = compatibility(me.answers, cand.answers, ctx.questions);
  factors.push({
    key: 'compatibilidade',
    value: comp.value,
    text: comp.agreements[0]?.text
      ?? (comp.common === 0 ? 'Vocês ainda não responderam perguntas em comum' : 'Vocês têm respostas parecidas'),
  });

  const sameIntent = me.intent === cand.intent;
  factors.push({
    key: 'intencao',
    value: sameIntent ? 1 : 0.6,
    text: sameIntent ? `Vocês dois buscam ${INTENT_LABEL[me.intent]}` : 'As intenções de vocês combinam',
  });

  const maxKm = Math.min(me.max_distance_km, cand.max_distance_km);
  const dist = cand.distance_km;
  factors.push({
    key: 'distancia',
    value: dist == null ? 0.5 : Math.max(0, 1 - dist / Math.max(maxKm, 1)),
    text: dist == null ? `Vocês estão na mesma cidade` : `Vocês estão ${distanceBand(dist)}`,
  });

  const popularity = Math.min(1, Math.log1p(cand.likes_30d || 0) / Math.log1p(30));
  const popShare = LIMITS.peso_max_popularidade / WEIGHTS.interesse_mutuo; // fração máxima do fator
  factors.push({
    key: 'interesse_mutuo',
    value: cand.liked_me ? 1 : 0.3 + popShare * popularity,
    text: cand.liked_me ? 'Essa pessoa curtiu algo no seu perfil' : 'Pode haver interesse dos dois lados',
  });

  const fairCap = LIMITS.teto_exposicao_dia * 7 * 0.5;
  factors.push({
    key: 'justica',
    value: 1 - Math.min(1, (cand.exposure_7d || 0) / fairCap),
    text: 'Esse perfil apareceu pouco esta semana, então ganha uma chance a mais',
  });

  let score = 0;
  for (const f of factors) {
    f.contribution = WEIGHTS[f.key] * f.value;
    score += f.contribution;
  }
  // os três fatores que mais pesaram viram a explicação
  const reasons = [...factors]
    .filter((f) => !(f.key === 'justica' && f.value < 0.8))
    .sort((a, b) => b.contribution - a.contribution)
    .slice(0, 3)
    .map((f) => ({ fator: f.key, texto: f.text, peso: Number(f.contribution.toFixed(3)) }));
  if (comp.agreements[1] && reasons.length < 3) reasons.push({ fator: 'compatibilidade', texto: comp.agreements[1].text, peso: 0 });

  return { score, reasons };
}

/**
 * Monta o lote do dia: aplica o teto de exposição e escolhe as N melhores.
 * Quem já curtiu você não é barrado pelo teto, para o interesse mútuo nunca se perder.
 */
export function buildDailyBatch(me, candidates, ctx) {
  return candidates
    .filter((c) => c.liked_me || (c.exposure_today || 0) < LIMITS.teto_exposicao_dia)
    .map((c) => ({ id: c.id, ...scoreCandidate(me, c, ctx) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, LIMITS.sugestoes_por_dia);
}

export function publicAlgorithm() {
  return {
    versao: ALGORITHM_VERSION,
    pesos: WEIGHTS,
    limites: LIMITS,
    etapas: [
      'Filtros mútuos: só aparece quem cabe nos critérios dos dois lados (gênero, idade, intenção e distância).',
      'Compatibilidade: respostas iguais às perguntas contam ponto; perguntas marcadas como importantes contam em dobro.',
      'Interesse mútuo: quem já curtiu algo seu ganha prioridade. O quanto alguém é curtido em geral tem peso máximo pequeno, para não virar ranking de beleza.',
      'Justiça de exposição: cada perfil tem um teto de aparições por dia e quem apareceu pouco na semana ganha um bônus.',
      'Lote do dia: as melhores sugestões são escolhidas uma vez por dia, cada uma com o porquê.',
    ],
    nunca_usa: [
      'Pagamento ou apoio financeiro',
      'Tempo de tela ou frequência de uso (só tira da fila quem sumiu há mais de 14 dias)',
      'Raça, renda ou dados sensíveis',
      'Semelhança de rosto com fotos que você curtiu',
    ],
  };
}
