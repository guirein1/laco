-- Laço: verificação de idade (ECA Digital, Lei 15.211/2025, art. 9º: autodeclaração não basta)
-- SPDX-License-Identifier: AGPL-3.0-or-later

ALTER TABLE users
  ADD COLUMN age_verified_at     timestamptz,
  ADD COLUMN age_verified_method text;

-- Cada tentativa de verificação. As imagens ficam cifradas em disco, separadas das fotos de perfil,
-- e são apagadas assim que a moderação decide: daqui só sobra o resultado, quem decidiu e quando.
CREATE TABLE age_checks (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status        text NOT NULL DEFAULT 'enviando' CHECK (status IN ('enviando','pendente','aprovada','recusada')),
  -- desafio de prova de vida: o que a pessoa precisa mostrar na selfie
  challenge     text NOT NULL,
  doc_file      text,
  selfie_file   text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  submitted_at  timestamptz,
  reviewed_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at   timestamptz,
  reason        text
);
CREATE INDEX age_checks_user ON age_checks (user_id, created_at DESC);
CREATE INDEX age_checks_queue ON age_checks (submitted_at) WHERE status = 'pendente';
