-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Moderação: detecção automática, fila com prioridade e prazo, registro de decisões.

-- Fotos sinalizadas pela detecção de nudez ficam escondidas até alguém da moderação olhar.
ALTER TABLE photos
  ADD COLUMN review     text NOT NULL DEFAULT 'ok' CHECK (review IN ('ok','em_analise')),
  ADD COLUMN nsfw_score real,
  -- hash perceptual (dHash, 64 bits): acha a mesma foto em outra conta (perfil falso)
  ADD COLUMN dhash      bigint;
CREATE INDEX photos_dhash ON photos (dhash) WHERE dhash IS NOT NULL;

ALTER TABLE reports
  -- pessoa = denúncia de alguém; automatica = sinal do próprio sistema
  ADD COLUMN source     text NOT NULL DEFAULT 'pessoa' CHECK (source IN ('pessoa','automatica')),
  -- 1 = urgente, 2 = alta, 3 = normal
  ADD COLUMN priority   int NOT NULL DEFAULT 3 CHECK (priority BETWEEN 1 AND 3),
  ADD COLUMN due_at     timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  ADD COLUMN photo_id   uuid REFERENCES photos(id) ON DELETE SET NULL;

ALTER TABLE reports DROP CONSTRAINT reports_reason_check;
ALTER TABLE reports ADD CONSTRAINT reports_reason_check
  CHECK (reason IN ('golpe','assedio','perfil_falso','menor_de_idade','violencia','conteudo_sexual','nudez_foto','outro'));

ALTER TABLE reports DROP CONSTRAINT reports_status_check;
ALTER TABLE reports ADD CONSTRAINT reports_status_check
  CHECK (status IN ('aberta','arquivada','suspensao','conteudo_removido'));

DROP INDEX reports_status;
CREATE INDEX reports_fila ON reports (status, priority, due_at);

-- Registro de decisões: só cresce, nunca é editado. actor_id nulo = decisão automática.
CREATE TABLE moderation_log (
  id          bigserial PRIMARY KEY,
  created_at  timestamptz NOT NULL DEFAULT now(),
  actor_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  action      text NOT NULL,
  target_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  report_id   uuid REFERENCES reports(id) ON DELETE SET NULL,
  reason      text,
  data        jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX moderation_log_target ON moderation_log (target_id, created_at);
