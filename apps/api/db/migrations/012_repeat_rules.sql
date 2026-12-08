-- Migration 012: Recipe repeat rules — cooldown (repeat cycle) per recipe category.
-- One row per category. A recipe should not reappear within `cooldown_days` of
-- another use of the same recipe.
--   cooldown_days  live value, edited by NUTRITION_MANAGER / ADMIN via PUT /api/settings/cooldowns
--   default_days   value seeded here; shown next to the live value
--   updated_by / updated_at  who last changed cooldown_days, and when
--
-- PLACEHOLDER VALUES: the numbers below are demo values, not confirmed by the
-- client. Once confirmed, change them here AND in REPEAT_CYCLE_DAYS in
-- services/repeatCycles.js (the fallback used if this table is missing).
--
-- Idempotent: safe to re-run. Re-running refreshes default_days but never
-- overwrites a cooldown_days value someone has edited.

CREATE TABLE IF NOT EXISTS recipe_cooldown_settings (
  category      recipe_category PRIMARY KEY,
  cooldown_days INTEGER NOT NULL CHECK (cooldown_days BETWEEN 0 AND 365),
  default_days  INTEGER NOT NULL CHECK (default_days BETWEEN 0 AND 365),
  updated_by    UUID REFERENCES users(id),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Tables created by an earlier draft of this migration lack default_days.
ALTER TABLE recipe_cooldown_settings
  ADD COLUMN IF NOT EXISTS default_days INTEGER CHECK (default_days BETWEEN 0 AND 365);

INSERT INTO recipe_cooldown_settings (category, cooldown_days, default_days) VALUES
  ('HOT_ENTREE',  21, 21),
  ('COLD_ENTREE', 21, 21),
  ('SIDE',        10, 10),
  ('DESSERT',     10, 10),
  ('FRUIT',        7,  7),
  ('BREAD',        5,  5)
ON CONFLICT (category) DO UPDATE SET default_days = EXCLUDED.default_days;

ALTER TABLE recipe_cooldown_settings ALTER COLUMN default_days SET NOT NULL;
