-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Gênero e orientação mais inclusivos, e descrição de foto para leitor de tela.
-- O gênero de users.gender continua sendo só o filtro das sugestões; aqui fica como a pessoa se descreve.
ALTER TABLE users
  ADD COLUMN gender_identity  text CHECK (char_length(gender_identity) <= 40),
  ADD COLUMN pronouns         text CHECK (char_length(pronouns) <= 30),
  ADD COLUMN orientation      text[] NOT NULL DEFAULT '{}',
  -- orientação é dado sensível: por padrão ninguém vê
  ADD COLUMN show_orientation boolean NOT NULL DEFAULT false;

ALTER TABLE photos ADD COLUMN description text CHECK (char_length(description) <= 200);
