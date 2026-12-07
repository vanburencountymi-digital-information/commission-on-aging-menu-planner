-- Migration 014: Nutrition information on inventory ingredients.
--
-- Builds on 013 (which is NOT modified). Everything here is additive and
-- nullable, so every existing ingredient row is untouched and simply reads as
-- "no nutrition entered yet" (nutrition_source IS NULL).
--
-- Rules this schema enforces:
--   * A nutrient that is NULL means UNKNOWN. It is never treated as zero. A real
--     zero is stored as 0.
--   * Nutrition values are always stored together with their measurement basis
--     (for example "per 100 g" or "per 1 cup").
--   * The same USDA food (usda_fdc_id) can exist only once.
--   * Every import and edit is recorded in inventory_nutrition_history.
--
-- No backfill is needed. Run after 013_inventory.sql.

ALTER TABLE inventory_ingredients
  -- Where the nutrition numbers came from. NULL = no nutrition entered.
  ADD COLUMN IF NOT EXISTS nutrition_source          TEXT CHECK (nutrition_source IN ('USDA', 'MANUAL')),
  -- TRUE once a person changed values that were imported from USDA. A future
  -- "check USDA for changes" feature must never overwrite these automatically.
  ADD COLUMN IF NOT EXISTS nutrition_manually_edited BOOLEAN NOT NULL DEFAULT FALSE,

  -- USDA FoodData Central details (only for USDA-sourced ingredients).
  ADD COLUMN IF NOT EXISTS usda_fdc_id               INTEGER,
  ADD COLUMN IF NOT EXISTS usda_description          TEXT,
  ADD COLUMN IF NOT EXISTS usda_data_type            TEXT,
  ADD COLUMN IF NOT EXISTS usda_imported_at          TIMESTAMPTZ,

  -- The quantity the nutrient values below are "per", e.g. 100 + 'g', 1 + 'cup'.
  -- The allowed unit list is validated by the API (services/inventoryNutrition.js)
  -- so adding a unit later does not need a migration.
  ADD COLUMN IF NOT EXISTS nutrition_basis_amount    NUMERIC(12,3) CHECK (nutrition_basis_amount > 0),
  ADD COLUMN IF NOT EXISTS nutrition_basis_unit      TEXT,
  -- Optional: how many grams the whole basis weighs (e.g. 1 cup = 125 g). Only
  -- for volume / count bases, and only when someone entered or sourced a
  -- reliable figure. Never guessed.
  ADD COLUMN IF NOT EXISTS nutrition_basis_weight_g  NUMERIC(12,3) CHECK (nutrition_basis_weight_g > 0),

  -- The nutrients (same set as nutrition_profiles). NULL = unknown.
  ADD COLUMN IF NOT EXISTS calories_kcal             NUMERIC(12,4) CHECK (calories_kcal >= 0),
  ADD COLUMN IF NOT EXISTS protein_g                 NUMERIC(12,4) CHECK (protein_g >= 0),
  ADD COLUMN IF NOT EXISTS carbohydrate_g            NUMERIC(12,4) CHECK (carbohydrate_g >= 0),
  ADD COLUMN IF NOT EXISTS fat_total_g               NUMERIC(12,4) CHECK (fat_total_g >= 0),
  ADD COLUMN IF NOT EXISTS sat_fat_g                 NUMERIC(12,4) CHECK (sat_fat_g >= 0),
  ADD COLUMN IF NOT EXISTS fiber_g                   NUMERIC(12,4) CHECK (fiber_g >= 0),
  ADD COLUMN IF NOT EXISTS sodium_mg                 NUMERIC(12,4) CHECK (sodium_mg >= 0),
  ADD COLUMN IF NOT EXISTS calcium_mg                NUMERIC(12,4) CHECK (calcium_mg >= 0),
  ADD COLUMN IF NOT EXISTS vitamin_d_mcg             NUMERIC(12,4) CHECK (vitamin_d_mcg >= 0),
  ADD COLUMN IF NOT EXISTS vitamin_c_mg              NUMERIC(12,4) CHECK (vitamin_c_mg >= 0),
  ADD COLUMN IF NOT EXISTS potassium_mg              NUMERIC(12,4) CHECK (potassium_mg >= 0),

  -- 0 = no nutrition yet. Goes up by one on every import or change, so a recipe
  -- can tell when an ingredient's nutrition changed after it was calculated.
  ADD COLUMN IF NOT EXISTS nutrition_version         INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS nutrition_updated_at      TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS nutrition_updated_by      UUID REFERENCES users(id);

-- Nutrition and its basis go together: either both are present or neither is.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_nutrition_basis_consistent') THEN
    ALTER TABLE inventory_ingredients
      ADD CONSTRAINT inventory_nutrition_basis_consistent CHECK (
        (nutrition_source IS NULL
          AND nutrition_basis_amount IS NULL AND nutrition_basis_unit IS NULL
          AND nutrition_basis_weight_g IS NULL)
        OR
        (nutrition_source IS NOT NULL
          AND nutrition_basis_amount IS NOT NULL AND nutrition_basis_unit IS NOT NULL)
      );
  END IF;

  -- A USDA id only makes sense on USDA-sourced rows, and USDA rows must have one.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_nutrition_usda_consistent') THEN
    ALTER TABLE inventory_ingredients
      ADD CONSTRAINT inventory_nutrition_usda_consistent CHECK (
        (usda_fdc_id IS NULL OR nutrition_source = 'USDA')
        AND (nutrition_source IS DISTINCT FROM 'USDA' OR usda_fdc_id IS NOT NULL)
      );
  END IF;
END $$;

-- Each USDA food can be imported once. Archived rows count too, so an archived
-- USDA ingredient is restored rather than imported a second time.
CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_ingredients_usda_fdc
  ON inventory_ingredients (usda_fdc_id) WHERE usda_fdc_id IS NOT NULL;

-- Append-only record of every nutrition import or edit (who, when, what values).
CREATE TABLE IF NOT EXISTS inventory_nutrition_history (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- RESTRICT: history is never lost by accident.
  ingredient_id UUID NOT NULL REFERENCES inventory_ingredients(id) ON DELETE RESTRICT,
  version       INTEGER NOT NULL CHECK (version >= 1),
  change_type   TEXT NOT NULL CHECK (change_type IN ('CREATED', 'IMPORTED', 'EDITED')),
  -- Full copy of the source, basis and values as they were after this change.
  snapshot      JSONB NOT NULL,
  changed_by    UUID REFERENCES users(id),
  changed_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_inventory_nutrition_history_version UNIQUE (ingredient_id, version)
);
