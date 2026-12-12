-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Dupla checagem cega: cada denúncia vai para dois moderadores sorteados; se discordam, um de nível 3 desempata.
-- Casos de gabarito (já decididos) entram na fila sem aviso e medem a precisão.

ALTER TABLE users ADD COLUMN mod_trained_at timestamptz;

-- 'par' = esperando os dois votos; 'desempate' = discordaram ou alguém escalou
ALTER TABLE reports ADD COLUMN community_state text NOT NULL DEFAULT 'par' CHECK (community_state IN ('par','desempate'));

CREATE TABLE mod_gold (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  source_report uuid REFERENCES reports(id) ON DELETE SET NULL,
  -- cópia do caso, sem nomes: o original pode ser apagado
  reason        text NOT NULL,
  details       text,
  evidence      jsonb NOT NULL DEFAULT '[]',
  answer        text NOT NULL CHECK (answer IN ('arquivar','remover_foto','suspender')),
  active        boolean NOT NULL DEFAULT true
);

CREATE TABLE mod_assignments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  moderator_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  report_id    uuid REFERENCES reports(id) ON DELETE CASCADE,
  gold_id      uuid REFERENCES mod_gold(id) ON DELETE CASCADE,
  role         text NOT NULL CHECK (role IN ('par','desempate','gabarito','treino')),
  assigned_at  timestamptz NOT NULL DEFAULT now(),
  due_at       timestamptz NOT NULL,
  vote         text CHECK (vote IN ('arquivar','remover_foto','suspender','escalar','impedido')),
  reason       text,
  voted_at     timestamptz,
  -- acertou? só gabarito e recurso dizem; concordar com o par não conta
  correct      boolean,
  CHECK ((report_id IS NULL) <> (gold_id IS NULL))
);
-- um caso aberto por vez por moderador
CREATE UNIQUE INDEX mod_assignments_aberto ON mod_assignments (moderator_id) WHERE voted_at IS NULL;
CREATE UNIQUE INDEX mod_assignments_denuncia ON mod_assignments (report_id, moderator_id) WHERE report_id IS NOT NULL;
CREATE INDEX mod_assignments_mod ON mod_assignments (moderator_id, voted_at);
