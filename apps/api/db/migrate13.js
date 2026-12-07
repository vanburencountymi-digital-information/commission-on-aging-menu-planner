// Migration 013 — Ingredient Inventory tables.
// Mirrors db/migrations/013_inventory.sql. Idempotent (IF NOT EXISTS), so it is
// safe to re-run. Run manually, and only against a database you have been
// approved to change:  node apps/api/db/migrate13.js

import 'dotenv/config';
import sql from './client.js';

console.log('Running migration 013 — ingredient inventory...');

await sql`
  CREATE TABLE IF NOT EXISTS inventory_ingredients (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name             TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
    unit             TEXT NOT NULL,
    quantity_on_hand NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
    allergen_status  TEXT NOT NULL DEFAULT 'UNKNOWN'
                     CHECK (allergen_status IN ('UNKNOWN', 'NONE_VERIFIED', 'LISTED')),
    allergens        TEXT[] NOT NULL DEFAULT '{}',
    is_active        BOOLEAN NOT NULL DEFAULT TRUE,
    archived_at      TIMESTAMPTZ,
    created_by       UUID REFERENCES users(id),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT inventory_allergens_consistent CHECK (
      (allergen_status = 'LISTED' AND cardinality(allergens) > 0)
      OR (allergen_status <> 'LISTED' AND cardinality(allergens) = 0)
    )
  )
`;

await sql`
  CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_ingredients_active_name
    ON inventory_ingredients (lower(btrim(name))) WHERE is_active
`;

await sql`
  CREATE TABLE IF NOT EXISTS inventory_transactions (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ingredient_id    UUID NOT NULL REFERENCES inventory_ingredients(id) ON DELETE RESTRICT,
    transaction_type TEXT NOT NULL CHECK (transaction_type IN ('PURCHASE', 'USAGE', 'ADJUSTMENT')),
    quantity_change  NUMERIC(12,3) NOT NULL CHECK (quantity_change <> 0),
    quantity_before  NUMERIC(12,3) NOT NULL CHECK (quantity_before >= 0),
    quantity_after   NUMERIC(12,3) NOT NULL CHECK (quantity_after >= 0),
    note             TEXT,
    occurred_on      DATE NOT NULL DEFAULT CURRENT_DATE,
    created_by       UUID REFERENCES users(id),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT inventory_tx_math CHECK (quantity_after = quantity_before + quantity_change),
    CONSTRAINT inventory_tx_sign CHECK (
      (transaction_type = 'PURCHASE' AND quantity_change > 0)
      OR (transaction_type = 'USAGE' AND quantity_change < 0)
      OR transaction_type = 'ADJUSTMENT'
    )
  )
`;

await sql`CREATE INDEX IF NOT EXISTS idx_inventory_tx_ingredient ON inventory_transactions (ingredient_id, occurred_on DESC, created_at DESC)`;
await sql`CREATE INDEX IF NOT EXISTS idx_inventory_tx_recent     ON inventory_transactions (occurred_on DESC, created_at DESC)`;

console.log('Migration 013 complete.');
await sql.end();
