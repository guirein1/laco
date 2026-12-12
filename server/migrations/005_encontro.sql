-- Laço: plano de encontro, contato de confiança, check-in e "nos encontramos?"
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- O plano combinado dentro do match: um por conversa.
CREATE TABLE date_plans (
  match_id     uuid PRIMARY KEY REFERENCES matches(id) ON DELETE CASCADE,
  proposed_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  place        text NOT NULL,
  starts_at    timestamptz NOT NULL,
  status       text NOT NULL DEFAULT 'proposto' CHECK (status IN ('proposto','confirmado','cancelado')),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- Compartilhamento com um contato de confiança, de cada pessoa do match.
-- Guarda uma cópia do plano (local, horário, nome da outra pessoa) de propósito:
-- se a outra pessoa apagar a conta ou bloquear durante o encontro, o alerta continua valendo.
CREATE TABLE date_safety (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id           uuid REFERENCES matches(id) ON DELETE SET NULL,
  other_id           uuid REFERENCES users(id) ON DELETE SET NULL,
  other_name         text NOT NULL,
  place              text NOT NULL,
  starts_at          timestamptz NOT NULL,
  -- até quando a pessoa espera estar de volta em casa
  ends_at            timestamptz NOT NULL,
  contact_name       text NOT NULL,
  contact_email      citext,
  -- só o hash do link fica no banco
  token_hash         text NOT NULL UNIQUE,
  asked_checkin_at   timestamptz,
  checkin_at         timestamptz,
  asked_checkout_at  timestamptz,
  checkout_at        timestamptz,
  alert_at           timestamptz,
  alert_reason       text CHECK (alert_reason IN ('pediu_ajuda','sem_resposta_durante','sem_resposta_depois')),
  stopped_at         timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE UNIQUE INDEX date_safety_one_per_match ON date_safety (match_id, user_id) WHERE stopped_at IS NULL;
CREATE INDEX date_safety_pending ON date_safety (ends_at) WHERE stopped_at IS NULL AND checkout_at IS NULL AND alert_at IS NULL;

-- "Nos encontramos?" depois do horário combinado
CREATE TABLE date_feedback (
  match_id    uuid NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  other_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  met         text NOT NULL CHECK (met IN ('sim','nao_apareceu','desmarcamos')),
  felt_safe   boolean,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, user_id)
);
CREATE INDEX date_feedback_other ON date_feedback (other_id, met, created_at);
