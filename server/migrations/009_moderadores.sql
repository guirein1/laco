-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Moderadores da comunidade: candidatura, aprovação e níveis de confiança.
-- Nível 1 = aprendiz, 2 = moderador, 3 = confiança máxima (documentos, recursos, desempate).
-- O gestor da instância (is_admin) continua podendo tudo e conta como nível 3.

ALTER TABLE users
  ADD COLUMN mod_level     int NOT NULL DEFAULT 0 CHECK (mod_level BETWEEN 0 AND 3),
  ADD COLUMN mod_since     timestamptz,
  -- termo de confidencialidade, exigido para o nível 3
  ADD COLUMN mod_nda_at    timestamptz,
  -- removido por má conduta: não pode se candidatar de novo
  ADD COLUMN mod_banned_at timestamptz;

CREATE TABLE mod_applications (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  motivation    text NOT NULL,
  availability  text NOT NULL,
  status        text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','aprovada','recusada')),
  -- por qual caminho foi aprovada
  path          text CHECK (path IN ('gestor','indicacao','entrevista')),
  decided_at    timestamptz,
  decision_note text
);
CREATE UNIQUE INDEX mod_applications_uma_pendente ON mod_applications (user_id) WHERE status = 'pendente';

-- Apoio de moderadores a uma candidatura: dois apoios do mesmo caminho aprovam.
CREATE TABLE mod_endorsements (
  application_id uuid NOT NULL REFERENCES mod_applications(id) ON DELETE CASCADE,
  moderator_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  path           text NOT NULL CHECK (path IN ('indicacao','entrevista')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (application_id, moderator_id)
);
