-- Laço: esquema inicial do MVP
-- SPDX-License-Identifier: AGPL-3.0-or-later

CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email           citext NOT NULL UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_seen_at    timestamptz NOT NULL DEFAULT now(),
  is_admin        boolean NOT NULL DEFAULT false,
  -- active | paused | suspended
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','suspended')),
  suspended_reason text,
  appeal_text     text,
  appeal_at       timestamptz,
  onboarded       boolean NOT NULL DEFAULT false,
  display_name    text,
  birthdate       date,
  gender          text CHECK (gender IN ('mulher','homem','nao_binario')),
  interested_in   text[] NOT NULL DEFAULT '{}',
  intent          text CHECK (intent IN ('serio','casual','amizade','descobrindo')),
  bio             text,
  city            text,
  -- localização aproximada (arredondada a ~1 km), nunca a exata
  lat             double precision,
  lon             double precision,
  age_min         int NOT NULL DEFAULT 18 CHECK (age_min >= 18),
  age_max         int NOT NULL DEFAULT 99,
  max_distance_km int NOT NULL DEFAULT 50,
  discreet        boolean NOT NULL DEFAULT false
);

CREATE TABLE login_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       citext NOT NULL,
  code_hash   text NOT NULL,
  expires_at  timestamptz NOT NULL,
  attempts    int NOT NULL DEFAULT 0,
  used        boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_codes_email ON login_codes (email, created_at DESC);

CREATE TABLE sessions (
  token_hash  text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);

CREATE TABLE photos (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  position    int NOT NULL,
  filename    text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX photos_user ON photos (user_id, position);

CREATE TABLE questions (
  id       int PRIMARY KEY,
  text     text NOT NULL,
  options  jsonb NOT NULL
);

CREATE TABLE answers (
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id  int NOT NULL REFERENCES questions(id),
  option       int NOT NULL,
  important    boolean NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, question_id)
);

-- Sugestões do dia: um lote por pessoa por dia, com o motivo de cada uma
CREATE TABLE suggestions (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day        date NOT NULL,
  score      double precision NOT NULL,
  reasons    jsonb NOT NULL,
  PRIMARY KEY (user_id, day, target_id)
);
CREATE INDEX suggestions_target_day ON suggestions (target_id, day);

CREATE TABLE likes (
  from_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- o que foi curtido: perfil inteiro, uma foto ou uma resposta
  target_kind text NOT NULL DEFAULT 'perfil' CHECK (target_kind IN ('perfil','foto','resposta')),
  target_ref  text,
  comment     text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (from_id, to_id)
);
CREATE INDEX likes_to ON likes (to_id);

CREATE TABLE passes (
  from_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (from_id, to_id)
);

CREATE TABLE matches (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_a         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at     timestamptz NOT NULL DEFAULT now(),
  closed_at      timestamptz,
  closed_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  close_message  text,
  CHECK (user_a < user_b),
  UNIQUE (user_a, user_b)
);

CREATE TABLE messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id    uuid NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  sender_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body        text NOT NULL,
  warnings    text[] NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_match ON messages (match_id, created_at);

CREATE TABLE blocks (
  blocker_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id)
);

CREATE TABLE reports (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  reported_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  reason        text NOT NULL CHECK (reason IN ('golpe','assedio','perfil_falso','menor_de_idade','violencia','conteudo_sexual','outro')),
  details       text,
  -- cópia das mensagens anexadas, para a prova não sumir se a conversa for apagada
  evidence      jsonb NOT NULL DEFAULT '[]',
  created_at    timestamptz NOT NULL DEFAULT now(),
  status        text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','arquivada','suspensao')),
  resolution    text,
  resolved_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  resolved_at   timestamptz
);
CREATE INDEX reports_status ON reports (status, created_at);
