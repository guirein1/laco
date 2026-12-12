-- Laço: consentimento (LGPD arts. 8 e 11) e base para retenção de dados
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Estado atual, para checar rápido em cada requisição
ALTER TABLE users
  ADD COLUMN terms_version        text,
  ADD COLUMN terms_accepted_at    timestamptz,
  -- consentimento específico e destacado para dados sensíveis (art. 11, I):
  -- gênero, por quem você tem interesse e intenção revelam vida sexual
  ADD COLUMN sensitive_consent_at timestamptz;

-- Histórico de cada aceite e retirada: prova do consentimento (art. 8º, § 2º).
-- Some junto com a conta.
CREATE TABLE consent_events (
  id          bigserial PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('termos','dados_sensiveis')),
  version     text NOT NULL,
  granted     boolean NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX consent_events_user ON consent_events (user_id, created_at);

CREATE INDEX login_codes_created ON login_codes (created_at);
CREATE INDEX sessions_expires ON sessions (expires_at);
CREATE INDEX users_last_seen ON users (last_seen_at);
