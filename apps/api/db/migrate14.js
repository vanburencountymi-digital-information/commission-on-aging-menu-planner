// Migration 014 — nutrition information on inventory ingredients.
// Mirrors db/migrations/014_inventory_nutrition.sql. Idempotent (IF NOT EXISTS /
// existence checks), so it is safe to re-run. Run it manually, and only against
// a database you have been approved to change, AFTER migration 013:
//   node apps/api/db/migrate14.js

import 'dotenv/config';
import sql from './client.js';

console.log('Running migration 014 — inventory nutrition...');

await sql`
  ALTER TABLE inventory_ingredients
    ADD COLUMN IF NOT EXISTS nutrition_source          TEXT CHECK (nutrition_source IN ('USDA', 'MANUAL')),
    ADD COLUMN IF NOT EXISTS nutrition_manually_edited BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS usda_fdc_id               INTEGER,
    ADD COLUMN IF NOT EXISTS usda_description          TEXT,
    ADD COLUMN IF NOT EXISTS usda_data_type            TEXT,
    ADD COLUMN IF NOT EXISTS usda_imported_at          TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS nutrition_basis_amount    NUMERIC(12,3) CHECK (nutrition_basis_amount > 0),
    ADD COLUMN IF NOT EXISTS nutrition_basis_unit      TEXT,
    ADD COLUMN IF NOT EXISTS nutrition_basis_weight_g  NUMERIC(12,3) CHECK (nutrition_basis_weight_g > 0),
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
    ADD COLUMN IF NOT EXISTS nutrition_version         INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS nutrition_updated_at      TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS nutrition_updated_by      UUID REFERENCES users(id)
`;

// Constraints have no IF NOT EXISTS, so check first. Plain-text (unsafe) so the
// DO block is sent as-is; there are no user-supplied values here.
await sql.unsafe(`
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
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_nutrition_usda_consistent') THEN
      ALTER TABLE inventory_ingredients
        ADD CONSTRAINT inventory_nutrition_usda_consistent CHECK (
          (usda_fdc_id IS NULL OR nutrition_source = 'USDA')
          AND (nutrition_source IS DISTINCT FROM 'USDA' OR usda_fdc_id IS NOT NULL)
        );
    END IF;
  END $$;
`);

await sql`
  CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_ingredients_usda_fdc
    ON inventory_ingredients (usda_fdc_id) WHERE usda_fdc_id IS NOT NULL
`;

await sql`
  CREATE TABLE IF NOT EXISTS inventory_nutrition_history (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ingredient_id UUID NOT NULL REFERENCES inventory_ingredients(id) ON DELETE RESTRICT,
    version       INTEGER NOT NULL CHECK (version >= 1),
    change_type   TEXT NOT NULL CHECK (change_type IN ('CREATED', 'IMPORTED', 'EDITED')),
    snapshot      JSONB NOT NULL,
    changed_by    UUID REFERENCES users(id),
    changed_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_inventory_nutrition_history_version UNIQUE (ingredient_id, version)
  )
`;

console.log('Migration 014 complete.');
await sql.end();
