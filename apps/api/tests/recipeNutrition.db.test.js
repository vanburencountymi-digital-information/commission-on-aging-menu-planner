// Strict recipe nutrition against a REAL PostgreSQL database.
//
// SKIPPED unless COA_THROWAWAY_DB_URL is set. That URL must point at a brand-new,
// throwaway database (host 127.0.0.1/localhost and a database name containing
// "throwaway") that already has migrations through 015 applied. Anything else is
// refused. The test creates its own rows (names start with "DBT ") and removes
// them at the end. Never point it at a shared, development or production database.
//
//   COA_THROWAWAY_DB_URL=postgres://postgres@127.0.0.1:54329/coa_throwaway \
//     npx node@20 --test apps/api/tests/recipeNutrition.db.test.js

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

const URL_ = process.env.COA_THROWAWAY_DB_URL;
const SAFE = URL_ && /^postgres:\/\/[^@/]*@?(127\.0\.0\.1|localhost)(:\d+)?\/[^/?]*throwaway[^/?]*$/.test(URL_);
if (URL_ && !SAFE) throw new Error('Refusing to run: COA_THROWAWAY_DB_URL must be a local database whose name contains "throwaway".');

const skip = SAFE ? false : 'set COA_THROWAWAY_DB_URL to a throwaway database to run';

describe('strict recipe nutrition on a real database', { skip }, async () => {
  let sql, calculateAndPublish, getState, calculateNutrition, userId;
  const made = { recipes: [], inv: [] };

  const ALL = { calories_kcal: 100, protein_g: 10, carbohydrate_g: 20, fat_total_g: 5, sat_fat_g: 1, sodium_mg: 200, fiber_g: 3, calcium_mg: 50, vitamin_d_mcg: 2, vitamin_c_mg: 9, potassium_mg: 300 };

  async function inv(name, values = ALL) {
    const cols = Object.keys(ALL);
    const [r] = await sql`
      INSERT INTO inventory_ingredients (name, unit, nutrition_source, nutrition_basis_amount, nutrition_basis_unit, nutrition_version)
      VALUES (${'DBT ' + name + ' ' + Math.random()}, 'lb', 'MANUAL', 100, 'g', 1) RETURNING id`;
    for (const c of cols) if (values[c] !== undefined && values[c] !== null) await sql`UPDATE inventory_ingredients SET ${sql(c)} = ${values[c]} WHERE id = ${r.id}`;
    made.inv.push(r.id);
    return r.id;
  }
  async function recipe(name, lines) {
    const [r] = await sql`INSERT INTO recipes (name, category, base_servings) VALUES (${'DBT ' + name}, 'SIDE', 100) RETURNING id`;
    made.recipes.push(r.id);
    for (const l of lines) {
      await sql`INSERT INTO recipe_ingredients (recipe_id, ingredient_name, quantity_per_100_svgs, unit, inventory_ingredient_id)
                VALUES (${r.id}, ${l.name}, ${l.qty ?? 100}, ${l.unit ?? 'g'}, ${l.inv ?? null})`;
    }
    return r.id;
  }
  const profile = async (id) => (await sql`SELECT * FROM nutrition_profiles WHERE recipe_id = ${id}`)[0];
  const calcRow = async (id) => (await sql`SELECT * FROM recipe_nutrition_calcs WHERE recipe_id = ${id}`)[0];
  const legacyRow = async (id, cal = 777) => {
    await sql`INSERT INTO nutrition_profiles (recipe_id, calories_kcal, protein_g, last_calculated_at) VALUES (${id}, ${cal}, 5, '2026-05-28 12:00:00+00')
              ON CONFLICT (recipe_id) DO UPDATE SET calories_kcal = EXCLUDED.calories_kcal, protein_g = 5, last_calculated_at = EXCLUDED.last_calculated_at`;
  };

  before(async () => {
    process.env.DATABASE_URL = URL_;
    sql = (await import('../db/client.js')).default;
    ({ calculateAndPublish, getRecipeNutritionState: getState } = await import('../services/recipeNutrition.js'));
    ({ calculateNutrition } = await import('../services/compliance.js'));
    [{ id: userId }] = await sql`INSERT INTO users (email, name, hashed_password, role) VALUES ('dbt-user@example.invalid', 'DBT user', 'x', 'NUTRITION_MANAGER') ON CONFLICT (email) DO UPDATE SET name = 'DBT user' RETURNING id`;
  });

  after(async () => {
    if (!sql) return;
    for (const id of made.recipes) {
      await sql`DELETE FROM nutrition_profiles WHERE recipe_id = ${id}`;
      await sql`DELETE FROM recipes WHERE id = ${id}`; // cascades lines + calcs
    }
    for (const id of made.inv) await sql`DELETE FROM inventory_ingredients WHERE id = ${id}`;
    await sql`DELETE FROM users WHERE email = 'dbt-user@example.invalid'`;
    await sql.end({ timeout: 2 });
  });

  test('complete result with no profile is published; ownership is recorded', async () => {
    const r = await recipe('complete', [{ name: 'a', inv: await inv('a') }]);
    const out = await calculateAndPublish(r, { userId });
    assert.equal(out.action, 'INSERT_PROFILE');
    const p = await profile(r), c = await calcRow(r);
    assert.equal(Number(p.calories_kcal), 1); // 100 g x 100 kcal/100 g = 100 kcal / 100 servings
    assert.equal(c.published_by_strict, true);
    assert.equal(c.status, 'COMPLETE');
    assert.equal(new Date(c.published_profile_calculated_at).getTime(), new Date(p.last_calculated_at).getTime());
    const st = await getState(r);
    assert.equal(st.state.kind, 'VERIFIED');
    assert.equal(st.state.profile_source, 'STRICT');
  });

  test('legacy profile + incomplete strict: legacy row untouched, labelled estimate, calc saved', async () => {
    const r = await recipe('legacy-incomplete', [{ name: 'a', inv: await inv('inc1', { ...ALL, sodium_mg: null }) }]);
    await legacyRow(r);
    const before = await profile(r);
    const out = await calculateAndPublish(r, { userId });
    assert.equal(out.action, 'LEAVE_LEGACY_PROFILE');
    assert.deepEqual(await profile(r), before, 'legacy row byte-for-byte unchanged');
    const c = await calcRow(r);
    assert.equal(c.status, 'INCOMPLETE');
    assert.equal(c.published_by_strict, false);
    assert.equal(c.per_serving.sodium_mg, null, 'missing sodium stays null, not 0');
    assert.equal(c.nutrient_status.sodium_mg.complete, false);
    const st = await getState(r);
    assert.equal(st.state.kind, 'INCOMPLETE');
    assert.equal(st.state.legacy_profile_in_use, true);
    assert.equal(st.state.profile_source, 'LEGACY');
  });

  test('no legacy profile + incomplete strict: no profile row is created (recipe stays out of totals), nothing becomes 0', async () => {
    const r = await recipe('none-incomplete', [{ name: 'a', inv: await inv('inc2', { ...ALL, sodium_mg: null }) }]);
    const out = await calculateAndPublish(r, { userId });
    assert.equal(out.action, 'NONE');
    assert.equal(await profile(r), undefined);
    const c = await calcRow(r);
    assert.equal(c.per_serving.calories_kcal, 1, 'known nutrient partial sum is kept');
    assert.equal(c.per_serving.sodium_mg, null);
    const st = await getState(r);
    assert.equal(st.state.kind, 'INCOMPLETE');
    assert.equal(st.state.legacy_profile_in_use, false);
    assert.equal(st.state.profile_source, null);
  });

  test('complete strict never replaces a legacy row without confirmation; with confirmation it does and then owns it', async () => {
    const r = await recipe('legacy-complete', [{ name: 'a', inv: await inv('c1') }]);
    await legacyRow(r);
    const before = await profile(r);
    const out = await calculateAndPublish(r, { userId });
    assert.equal(out.action, 'NEEDS_CONFIRMATION');
    assert.deepEqual(await profile(r), before, 'legacy row untouched');
    assert.equal(await calcRow(r), undefined, 'nothing saved without confirmation');
    const out2 = await calculateAndPublish(r, { userId, confirmReplaceLegacy: true });
    assert.equal(out2.action, 'UPDATE_PROFILE');
    assert.equal(Number((await profile(r)).calories_kcal), 1);
    assert.equal((await getState(r)).state.kind, 'VERIFIED');
  });

  test('strict-owned row: a later INCOMPLETE strict result withdraws it (deleted only because it is ours)', async () => {
    const id = await inv('c2');
    const r = await recipe('owned-then-incomplete', [{ name: 'a', inv: id }]);
    await calculateAndPublish(r, { userId });
    assert.ok(await profile(r));
    await sql`UPDATE inventory_ingredients SET sodium_mg = NULL, nutrition_version = nutrition_version + 1 WHERE id = ${id}`;
    const out = await calculateAndPublish(r, { userId });
    assert.equal(out.action, 'DELETE_STRICT_PROFILE');
    assert.equal(await profile(r), undefined);
    const c = await calcRow(r);
    assert.equal(c.status, 'INCOMPLETE');
    assert.equal(c.published_by_strict, false);
    assert.equal(c.published_profile_calculated_at, null);
  });

  test('strict-published row cannot be overwritten by a legacy recalculation (links present)', async () => {
    const r = await recipe('owned-legacy-blocked', [{ name: 'a', inv: await inv('c3') }]);
    await calculateAndPublish(r, { userId });
    const before = await profile(r);
    await assert.rejects(calculateNutrition(r), /legacy recalculation is disabled/);
    assert.deepEqual(await profile(r), before);
  });

  test('strict-published row cannot be overwritten by a legacy recalculation even after all links are removed', async () => {
    const r = await recipe('owned-legacy-blocked-nolinks', [{ name: 'a', inv: await inv('c4') }]);
    await calculateAndPublish(r, { userId });
    const before = await profile(r);
    await sql`UPDATE recipe_ingredients SET inventory_ingredient_id = NULL WHERE recipe_id = ${r}`;
    await assert.rejects(calculateNutrition(r), /verified .* legacy recalculation is disabled/);
    assert.deepEqual(await profile(r), before, 'verified row survives');
  });

  test('strict endpoint still works with zero links when a strict result exists, and withdraws the row', async () => {
    const r = await recipe('owned-unlinked', [{ name: 'a', inv: await inv('c5') }]);
    await calculateAndPublish(r, { userId });
    await sql`UPDATE recipe_ingredients SET inventory_ingredient_id = NULL WHERE recipe_id = ${r}`;
    const out = await calculateAndPublish(r, { userId });
    assert.equal(out.action, 'DELETE_STRICT_PROFILE');
    assert.equal(await profile(r), undefined);
    assert.equal((await getState(r)).state.kind, 'INCOMPLETE');
  });

  test('zero links and no strict result: 409, nothing written', async () => {
    const r = await recipe('never-linked', [{ name: 'a' }]);
    await assert.rejects(calculateAndPublish(r, { userId }), (e) => e.status === 409);
    assert.equal(await calcRow(r), undefined);
    assert.equal(await profile(r), undefined);
  });

  test('legacy row that replaced a strict row (not owned any more) is never deleted by strict', async () => {
    const id = await inv('c6');
    const r = await recipe('legacy-after-strict', [{ name: 'a', inv: id }]);
    await calculateAndPublish(r, { userId });
    // simulate an out-of-band legacy writer (the one-off import scripts bypass the guard)
    await sql`UPDATE nutrition_profiles SET calories_kcal = 999, last_calculated_at = NOW() + interval '1 minute' WHERE recipe_id = ${r}`;
    assert.equal((await getState(r)).state.kind, 'ESTIMATED', 'ownership lost -> shown as estimate, not verified');
    await sql`UPDATE inventory_ingredients SET sodium_mg = NULL, nutrition_version = nutrition_version + 1 WHERE id = ${id}`;
    const out = await calculateAndPublish(r, { userId });
    assert.equal(out.action, 'LEAVE_LEGACY_PROFILE');
    assert.equal(Number((await profile(r)).calories_kcal), 999, 'row kept');
    await sql`UPDATE inventory_ingredients SET sodium_mg = 200, nutrition_version = nutrition_version + 1 WHERE id = ${id}`;
    const out2 = await calculateAndPublish(r, { userId });
    assert.equal(out2.action, 'NEEDS_CONFIRMATION', 'complete again but row is not ours -> needs confirmation');
    assert.equal(Number((await profile(r)).calories_kcal), 999);
  });

  test('unlinked legacy recipe: legacy calculation still runs exactly as before', async () => {
    const r = await recipe('plain-legacy', [{ name: 'flour' }]);
    const out = await calculateNutrition(r);
    assert.ok(out.recipe_id === r);
    assert.ok(await profile(r));
    assert.equal(await calcRow(r), undefined, 'strict tables not involved');
  });

  test('database refuses inconsistent ownership data (CHECK constraints)', async () => {
    const r = await recipe('checks', [{ name: 'a', inv: await inv('c7') }]);
    const bad = (published, ts, status) => sql`
      INSERT INTO recipe_nutrition_calcs (recipe_id, status, per_serving, nutrient_status, line_details, ingredient_versions, lines_fingerprint, published_by_strict, published_profile_calculated_at)
      VALUES (${r}, ${status}, '{}'::jsonb, '{}'::jsonb, '[]'::jsonb, '{}'::jsonb, 'x', ${published}, ${ts})`;
    await assert.rejects(bad(true, null, 'COMPLETE'), (e) => e.code === '23514');
    await assert.rejects(bad(false, new Date(), 'COMPLETE'), (e) => e.code === '23514');
    await assert.rejects(bad(true, new Date(), 'INCOMPLETE'), (e) => e.code === '23514');
    await assert.rejects(bad(false, null, 'BOGUS'), (e) => e.code === '23514');
  });

  test('a linked Inventory ingredient cannot be hard-deleted (ON DELETE RESTRICT)', async () => {
    const id = await inv('c8');
    await recipe('restrict', [{ name: 'a', inv: id }]);
    await assert.rejects(sql`DELETE FROM inventory_ingredients WHERE id = ${id}`, (e) => e.code === '23503');
  });

  test('concurrent strict calculations of one recipe serialize: one row, ownership intact', async () => {
    const r = await recipe('concurrent', [{ name: 'a', inv: await inv('c9') }]);
    const outs = await Promise.all(Array.from({ length: 6 }, () => calculateAndPublish(r, { userId })));
    assert.equal(outs.length, 6);
    const rows = await sql`SELECT * FROM nutrition_profiles WHERE recipe_id = ${r}`;
    assert.equal(rows.length, 1);
    assert.equal((await getState(r)).state.kind, 'VERIFIED');
  });
});
