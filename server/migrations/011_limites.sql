-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Pausa da moderação: quem modera pode parar quando quiser, sem perder o nível.
ALTER TABLE users ADD COLUMN mod_paused_at timestamptz;
