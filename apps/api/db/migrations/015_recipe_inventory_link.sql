-- Migration 015 — link recipe ingredients to Inventory + strict nutrition results.
-- Run AFTER 013 and 014:  node apps/api/db/migrate15.js   (or apply this file).
-- Purely additive and safe to re-run. It does not change, copy or delete any
-- existing recipe, ingredient row or nutrition_profiles row. nutrition_profiles
-- itself is NOT altered.

-- 1. Optional link from a recipe line to an Inventory ingredient.
--    NULL = not linked (every existing row stays NULL). RESTRICT: an Inventory
--    ingredient that recipes use can never be hard-deleted (it is archived instead).
ALTER TABLE recipe_ingredients
  ADD COLUMN IF NOT EXISTS inventory_ingredient_id UUID
    REFERENCES inventory_ingredients(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_recipe_ingredients_inventory
  ON recipe_ingredients (inventory_ingredient_id)
  WHERE inventory_ingredient_id IS NOT NULL;

-- 2. Latest strict calculation per recipe. The full result (including partial sums
--    and what is missing) lives here. Only a COMPLETE result is ever copied into
--    nutrition_profiles, which Calendar and DRI read.
--    published_by_strict / published_profile_calculated_at record that the row in
--    nutrition_profiles was written by the strict calculation (and when), so a
--    legacy profile is never deleted or overwritten by mistake.
CREATE TABLE IF NOT EXISTS recipe_nutrition_calcs (
  recipe_id                       UUID PRIMARY KEY REFERENCES recipes(id) ON DELETE CASCADE,
  status                          TEXT NOT NULL CHECK (status IN ('COMPLETE', 'INCOMPLETE')),
  per_serving                     JSONB NOT NULL,
  nutrient_status                 JSONB NOT NULL,
  line_details                    JSONB NOT NULL,
  ingredient_versions             JSONB NOT NULL,
  lines_fingerprint               TEXT  NOT NULL,
  published_by_strict             BOOLEAN NOT NULL DEFAULT FALSE,
  published_profile_calculated_at TIMESTAMPTZ,
  calculated_at                   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  calculated_by                   UUID REFERENCES users(id),
  CONSTRAINT recipe_nutrition_calcs_publish_consistent CHECK (
    published_by_strict = (published_profile_calculated_at IS NOT NULL)
  ),
  CONSTRAINT recipe_nutrition_calcs_publish_only_complete CHECK (
    published_by_strict = FALSE OR status = 'COMPLETE'
  )
);
