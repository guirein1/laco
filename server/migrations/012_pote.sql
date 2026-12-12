-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Contas públicas da instância: receitas e custos lançados pelo gestor, por mês.
-- O pote de moderação é calculado a partir delas (src/pot.js). Nada aqui movimenta dinheiro.
CREATE TABLE pot_entries (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  month        date NOT NULL CHECK (extract(day FROM month) = 1),
  kind         text NOT NULL CHECK (kind IN ('receita','custo')),
  category     text NOT NULL,
  description  text NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  created_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX pot_entries_month ON pot_entries (month);
