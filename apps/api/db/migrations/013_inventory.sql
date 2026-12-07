-- Migration 013: Ingredient Inventory — ingredients on hand + a history of every stock change.
--
-- Deliberately separate from recipe_ingredients (recipe text) and frozen_stock
-- (finished meals). Nothing here references either table.
--
-- Quantity on hand is only ever changed by inserting an inventory_transactions
-- row in the same database transaction, so quantity_on_hand always equals the
-- sum of that ingredient's history.

CREATE TABLE IF NOT EXISTS inventory_ingredients (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name             TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  -- Allowed units are validated by the API (apps/api/services/inventoryRules.js)
  -- so adding a unit later does not need a migration.
  unit             TEXT NOT NULL,
  quantity_on_hand NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
  -- UNKNOWN = nobody has entered allergen info (never treated as allergen-free)
  -- NONE_VERIFIED = confirmed none, LISTED = allergens recorded in `allergens`
  allergen_status  TEXT NOT NULL DEFAULT 'UNKNOWN'
                   CHECK (allergen_status IN ('UNKNOWN', 'NONE_VERIFIED', 'LISTED')),
  allergens        TEXT[] NOT NULL DEFAULT '{}',
  -- "Remove" archives (is_active = false) so history is kept.
  is_active        BOOLEAN NOT NULL DEFAULT TRUE,
  archived_at      TIMESTAMPTZ,
  created_by       UUID REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT inventory_allergens_consistent CHECK (
    (allergen_status = 'LISTED' AND cardinality(allergens) > 0)
    OR (allergen_status <> 'LISTED' AND cardinality(allergens) = 0)
  )
);

-- One active ingredient per name (case-insensitive); archived names can be reused.
CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_ingredients_active_name
  ON inventory_ingredients (lower(btrim(name))) WHERE is_active;

CREATE TABLE IF NOT EXISTS inventory_transactions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- RESTRICT: an ingredient with history can never be hard-deleted by accident.
  ingredient_id    UUID NOT NULL REFERENCES inventory_ingredients(id) ON DELETE RESTRICT,
  transaction_type TEXT NOT NULL CHECK (transaction_type IN ('PURCHASE', 'USAGE', 'ADJUSTMENT')),
  -- Signed: purchases are +, usage is -, adjustments are either.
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
);

CREATE INDEX IF NOT EXISTS idx_inventory_tx_ingredient ON inventory_transactions (ingredient_id, occurred_on DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inventory_tx_recent     ON inventory_transactions (occurred_on DESC, created_at DESC);
