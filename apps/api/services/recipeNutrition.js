// Database side of the strict recipe nutrition calculation: load a recipe's
// lines + linked Inventory nutrition, run the pure calculation
// (nutritionCalc.js), and decide what is written where.
//
// Where results go:
//   recipe_nutrition_calcs  always (full detail, partial sums, what is missing)
//   nutrition_profiles      ONLY for a complete result — that is the table
//                           Calendar / DRI / the AI planner read. Incomplete
//                           recipes therefore stay out of their totals and appear
//                           in their existing "recipes without nutrition" lists.
//
// Safety rule: a nutrition_profiles row is deleted or overwritten without
// confirmation only if the strict calculation wrote it (see ownsProfile). A legacy
// row is never deleted; replacing one needs an explicit confirmation.
//
// NOTE: SQL here has not been run against a real database (see handoff).

import sql from '../db/client.js';
import { NUTRIENT_KEYS, shapeIngredientRow } from './inventoryNutrition.js';
import {
  calculateStrict, fingerprintLines, currentVersions, planPublish, describeState, ownsProfile, isUuid,
} from './nutritionCalc.js';

export class RecipeNutritionError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const MIGRATION_015_MESSAGE =
  'Linking recipes to Inventory needs database migration 015, which has not been applied to this database yet.';

// postgres "undefined_column" / "undefined_table": migration 015 is not applied.
export const isMissingMigration = (err) => err?.code === '42703' || err?.code === '42P01';

const num = (v) => (v === null || v === undefined ? null : Number(v));

function profileValues(profile) {
  if (!profile) return null;
  return {
    values: Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, num(profile[k])])),
    last_calculated_at: profile.last_calculated_at ?? null,
  };
}

async function loadLines(db, recipeId) {
  const rows = await db`
    SELECT id, ingredient_name, quantity_per_100_svgs, unit, inventory_ingredient_id
    FROM recipe_ingredients
    WHERE recipe_id = ${recipeId}
    ORDER BY ingredient_name, id
  `;
  const ids = [...new Set(rows.map((r) => r.inventory_ingredient_id).filter(Boolean))];
  const inv = ids.length ? await db`SELECT * FROM inventory_ingredients WHERE id = ANY(${ids})` : [];
  const byId = Object.fromEntries(inv.map((r) => [r.id, shapeIngredientRow(r)]));
  return rows.map((r) => ({
    id: r.id,
    name: r.ingredient_name,
    quantity: r.quantity_per_100_svgs,
    unit: r.unit,
    inventory_ingredient_id: r.inventory_ingredient_id ?? null,
    inventory: r.inventory_ingredient_id ? byId[r.inventory_ingredient_id] ?? null : null,
  }));
}

// Shape a saved calc row for the API (drops internals the screen does not need).
function shapeCalc(calc) {
  if (!calc) return null;
  return {
    status: calc.status,
    calculated_at: calc.calculated_at,
    per_serving: calc.per_serving,
    nutrient_status: calc.nutrient_status,
    lines: calc.line_details,
    published: Boolean(calc.published_by_strict),
  };
}

/** Read-only: the recipe's nutrition state for the Recipe tab. */
export async function getRecipeNutritionState(recipeId, db = sql) {
  if (!isUuid(recipeId)) throw new RecipeNutritionError(400, 'Invalid recipe id');
  const [recipe] = await db`SELECT id FROM recipes WHERE id = ${recipeId}`;
  if (!recipe) throw new RecipeNutritionError(404, 'Recipe not found');

  const lines = await loadLines(db, recipeId);
  const [calc] = await db`SELECT * FROM recipe_nutrition_calcs WHERE recipe_id = ${recipeId}`;
  const [profile] = await db`SELECT * FROM nutrition_profiles WHERE recipe_id = ${recipeId}`;

  const state = describeState({
    calc,
    profile,
    fingerprint: fingerprintLines(lines),
    versions: currentVersions(lines),
    linkedCount: lines.filter((l) => l.inventory_ingredient_id).length,
    lineCount: lines.length,
  });
  return { recipe_id: recipeId, state, saved: shapeCalc(calc), profile: profileValues(profile) };
}

/**
 * Run the strict calculation and apply the publishing policy.
 * Returns { action, result, state... }. With action NEEDS_CONFIRMATION nothing
 * was written: the caller shows old vs new and calls again with confirmReplaceLegacy.
 */
export async function calculateAndPublish(recipeId, { userId = null, confirmReplaceLegacy = false } = {}) {
  if (!isUuid(recipeId)) throw new RecipeNutritionError(400, 'Invalid recipe id');

  const outcome = await sql.begin(async (tx) => {
    const [recipe] = await tx`SELECT id FROM recipes WHERE id = ${recipeId} FOR UPDATE`;
    if (!recipe) throw new RecipeNutritionError(404, 'Recipe not found');

    const lines = await loadLines(tx, recipeId);
    const [calc] = await tx`SELECT * FROM recipe_nutrition_calcs WHERE recipe_id = ${recipeId} FOR UPDATE`;
    // With no links there is nothing to calculate, unless a strict result already
    // exists: then the (now incomplete) recalculation must be allowed so it can
    // withdraw the strict values it published earlier.
    if (!calc && !lines.some((l) => l.inventory_ingredient_id)) {
      throw new RecipeNutritionError(409, 'Link at least one ingredient to Inventory before using the strict calculation.');
    }

    const result = calculateStrict(lines);
    const [profile] = await tx`SELECT * FROM nutrition_profiles WHERE recipe_id = ${recipeId} FOR UPDATE`;
    const plan = planPublish({ result, calc, profile, confirmReplaceLegacy });

    if (plan.action === 'NEEDS_CONFIRMATION') {
      return { action: plan.action, result, legacy_profile: profileValues(profile) };
    }

    const now = new Date();
    const p = result.per_serving;

    if (plan.publish) {
      // Same columns the legacy calculation writes; values are all known here.
      await tx`
        INSERT INTO nutrition_profiles
          (recipe_id, calories_kcal, protein_g, carbohydrate_g, fat_total_g, sat_fat_g,
           sodium_mg, fiber_g, calcium_mg, vitamin_d_mcg, vitamin_c_mg, potassium_mg,
           last_calculated_at)
        VALUES
          (${recipeId}, ${p.calories_kcal}, ${p.protein_g}, ${p.carbohydrate_g}, ${p.fat_total_g},
           ${p.sat_fat_g}, ${p.sodium_mg}, ${p.fiber_g}, ${p.calcium_mg}, ${p.vitamin_d_mcg},
           ${p.vitamin_c_mg}, ${p.potassium_mg}, ${now})
        ON CONFLICT (recipe_id) DO UPDATE SET
          calories_kcal = EXCLUDED.calories_kcal, protein_g = EXCLUDED.protein_g,
          carbohydrate_g = EXCLUDED.carbohydrate_g, fat_total_g = EXCLUDED.fat_total_g,
          sat_fat_g = EXCLUDED.sat_fat_g, sodium_mg = EXCLUDED.sodium_mg,
          fiber_g = EXCLUDED.fiber_g, calcium_mg = EXCLUDED.calcium_mg,
          vitamin_d_mcg = EXCLUDED.vitamin_d_mcg, vitamin_c_mg = EXCLUDED.vitamin_c_mg,
          potassium_mg = EXCLUDED.potassium_mg,
          last_calculated_at = EXCLUDED.last_calculated_at, updated_at = NOW()
      `;
    } else if (plan.action === 'DELETE_STRICT_PROFILE') {
      // Double guard: only the exact row the strict calculation wrote.
      await tx`
        DELETE FROM nutrition_profiles
        WHERE recipe_id = ${recipeId} AND last_calculated_at = ${calc.published_profile_calculated_at}
      `;
    }
    // LEAVE_LEGACY_PROFILE / NONE: nutrition_profiles is not touched.

    await tx`
      INSERT INTO recipe_nutrition_calcs
        (recipe_id, status, per_serving, nutrient_status, line_details, ingredient_versions,
         lines_fingerprint, published_by_strict, published_profile_calculated_at,
         calculated_at, calculated_by)
      VALUES
        (${recipeId}, ${result.status}, ${result.per_serving}::jsonb, ${result.nutrient_status}::jsonb,
         ${result.lines}::jsonb, ${result.ingredient_versions}::jsonb, ${fingerprintLines(lines)},
         ${plan.publish}, ${plan.publish ? now : null}, ${now}, ${userId})
      ON CONFLICT (recipe_id) DO UPDATE SET
        status = EXCLUDED.status, per_serving = EXCLUDED.per_serving,
        nutrient_status = EXCLUDED.nutrient_status, line_details = EXCLUDED.line_details,
        ingredient_versions = EXCLUDED.ingredient_versions,
        lines_fingerprint = EXCLUDED.lines_fingerprint,
        published_by_strict = EXCLUDED.published_by_strict,
        published_profile_calculated_at = EXCLUDED.published_profile_calculated_at,
        calculated_at = EXCLUDED.calculated_at, calculated_by = EXCLUDED.calculated_by
    `;

    return { action: plan.action, replaced_legacy: Boolean(plan.replacedLegacy), result };
  });

  if (outcome.action === 'NEEDS_CONFIRMATION') return outcome;
  const detail = await getRecipeNutritionState(recipeId);
  return { ...outcome, ...detail };
}

// Validate the inventory links in a PUT /:id/ingredients body.
// Returns null when fine, or { status, error }. Only called when at least one
// line carries a link, so saving unlinked recipes never touches the new column.
export async function validateInventoryLinks(recipeId, list, db = sql) {
  const ids = [];
  for (const line of list) {
    const id = line?.inventory_ingredient_id;
    if (id === undefined || id === null || id === '') continue;
    if (!isUuid(id)) return { status: 400, error: 'inventory_ingredient_id must be a valid id' };
    ids.push(id);
  }
  if (ids.length === 0) return null;

  const unique = [...new Set(ids)];
  const found = await db`SELECT id, name, is_active FROM inventory_ingredients WHERE id = ANY(${unique})`;
  const byId = Object.fromEntries(found.map((r) => [r.id, r]));
  const missing = unique.filter((id) => !byId[id]);
  if (missing.length) return { status: 400, error: 'A linked Inventory ingredient does not exist' };

  // Archived ingredients can stay linked where they already were, but cannot be newly linked.
  const archived = unique.filter((id) => !byId[id].is_active);
  if (archived.length) {
    const existing = await db`
      SELECT inventory_ingredient_id FROM recipe_ingredients
      WHERE recipe_id = ${recipeId} AND inventory_ingredient_id = ANY(${archived})
    `;
    const kept = new Set(existing.map((r) => r.inventory_ingredient_id));
    const bad = archived.filter((id) => !kept.has(id));
    if (bad.length) {
      return { status: 400, error: `"${byId[bad[0]].name}" is archived in Inventory. Restore it before linking it to a recipe.` };
    }
  }
  return null;
}

export { ownsProfile };
