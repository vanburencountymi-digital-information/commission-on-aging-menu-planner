// Migration 015 — recipe ↔ Inventory link and strict nutrition results.
// Mirrors db/migrations/015_recipe_inventory_link.sql. Idempotent, so it is safe
// to re-run. Run it manually, only against a database you have been approved to
// change, AFTER migrations 013 and 014:
//   node apps/api/db/migrate15.js

import 'dotenv/config';
import sql from './client.js';

console.log('Running migration 015 — recipe/inventory link...');

await sql`
  ALTER TABLE recipe_ingredients
    ADD COLUMN IF NOT EXISTS inventory_ingredient_id UUID
      REFERENCES inventory_ingredients(id) ON DELETE RESTRICT
`;

await sql`
  CREATE INDEX IF NOT EXISTS idx_recipe_ingredients_inventory
    ON recipe_ingredients (inventory_ingredient_id)
    WHERE inventory_ingredient_id IS NOT NULL
`;

await sql`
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
  )
`;

console.log('Migration 015 complete.');
await sql.end();
