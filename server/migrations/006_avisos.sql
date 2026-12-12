-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Avisos para a pessoa (ex.: a moderação removeu uma foto). Somem com a conta.
CREATE TABLE notices (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  seen_at    timestamptz
);
CREATE INDEX notices_unseen ON notices (user_id) WHERE seen_at IS NULL;
