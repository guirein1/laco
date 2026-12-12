-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Telefone confirmado por SMS (opcional). Nunca serve para entrar.
-- Guardamos só o hash do número: dá para impedir que um número confirme várias contas
-- sem guardar o número em si.
ALTER TABLE users
  ADD COLUMN phone_hash        text UNIQUE,
  ADD COLUMN phone_verified_at timestamptz;

CREATE TABLE phone_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  phone_hash  text NOT NULL,
  code_hash   text NOT NULL,
  expires_at  timestamptz NOT NULL,
  attempts    int NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX phone_codes_user ON phone_codes (user_id, created_at DESC);
