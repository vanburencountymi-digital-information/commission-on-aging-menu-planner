// Strict recipe nutrition: calculation, publishing policy and state. All pure /
// injected-fake tests — NO database, NO network, NO migration is involved.
//
// What these tests do NOT cover (needs a real dev database, see the handoff):
//   the SQL in services/recipeNutrition.js, migration 015 itself, role checks on
//   the new endpoints.
//
// Run: node --test apps/api/tests/nutritionCalc.test.js   (Node 20)

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  normalizeUnit, conversionMultiplier, calculateStrict, scaleNutrition,
  fingerprintLines, currentVersions, detectStale, ownsProfile, planPublish,
  describeState, withInventoryLinks, isUuid,
} from '../services/nutritionCalc.js';
import { NUTRIENT_KEYS } from '../services/inventoryNutrition.js';

// ---- helpers --------------------------------------------------------------

const allValues = (v = 1) => Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, v]));
const nutrition = ({ amount = 100, unit = 'g', weight_g = null, values = allValues(), version = 1 } = {}) => ({
  source: 'MANUAL', manually_edited: false, basis: { amount, unit, weight_g }, values,
  missing: NUTRIENT_KEYS.filter((k) => values[k] === null), version, updated_at: null, usda: null,
});
const inv = (id, over = {}) => ({ id, name: `Ingredient ${id}`, is_active: true, nutrition: nutrition(over) });
const line = (id, over = {}) => ({
  id, name: `Line ${id}`, quantity: 100, unit: 'g',
  inventory_ingredient_id: `inv-${id}`, inventory: inv(`inv-${id}`), ...over,
});
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

// ---- units & conversion ----------------------------------------------------

describe('units and conversion', () => {
  test('spelling variants map to the same unit; unknown units are rejected', () => {
    assert.deepEqual(normalizeUnit('Pounds'), { code: 'lb', kind: 'mass' });
    assert.deepEqual(normalizeUnit(' tablespoon '), { code: 'tbsp', kind: 'volume' });
    assert.deepEqual(normalizeUnit('each'), { code: 'each', kind: 'count' });
    assert.equal(normalizeUnit('pinch'), null);
    assert.equal(normalizeUnit(''), null);
    assert.equal(normalizeUnit(null), null);
  });

  test('mass to mass and volume to volume are exact', () => {
    close(conversionMultiplier(1, 'lb', { amount: 100, unit: 'g' }).multiplier, 453.59237 / 100);
    close(conversionMultiplier(16, 'oz', { amount: 1, unit: 'lb' }).multiplier, 1);
    close(conversionMultiplier(3, 'tsp', { amount: 1, unit: 'tbsp' }).multiplier, 4.92892159375 * 3 / 14.78676478125);
    close(conversionMultiplier(4, 'cup', { amount: 1, unit: 'qt' }).multiplier, 1);
    close(conversionMultiplier(2, 'each', { amount: 1, unit: 'each' }).multiplier, 2);
  });

  test('weight to volume uses ONLY an explicit stated weight, never a density guess', () => {
    const noWeight = conversionMultiplier(1, 'lb', { amount: 1, unit: 'cup', weight_g: null });
    assert.equal(noWeight.ok, false);
    assert.equal(noWeight.code, 'UNSUPPORTED_CONVERSION');
    assert.match(noWeight.message, /no stated weight/);

    const withWeight = conversionMultiplier(244, 'g', { amount: 1, unit: 'cup', weight_g: 244 });
    assert.equal(withWeight.ok, true);
    assert.equal(withWeight.method, 'WEIGHT_BRIDGE');
    close(withWeight.multiplier, 1);
  });

  test('volume or count recipe units cannot use a mass/count basis', () => {
    assert.equal(conversionMultiplier(1, 'cup', { amount: 100, unit: 'g' }).code, 'UNSUPPORTED_CONVERSION');
    assert.equal(conversionMultiplier(1, 'cup', { amount: 1, unit: 'each', weight_g: 50 }).code, 'UNSUPPORTED_CONVERSION');
    assert.equal(conversionMultiplier(1, 'each', { amount: 100, unit: 'g' }).code, 'UNSUPPORTED_CONVERSION');
    assert.equal(conversionMultiplier(1, 'each', { amount: 1, unit: 'serving' }).code, 'UNSUPPORTED_CONVERSION');
  });

  test('an unknown recipe unit is reported, not skipped silently', () => {
    const r = conversionMultiplier(1, 'handful', { amount: 100, unit: 'g' });
    assert.equal(r.code, 'UNKNOWN_UNIT');
  });
});

// ---- VERIFIED: complete recipes -------------------------------------------

describe('complete recipes (verified)', () => {
  test('sums known values and divides by 100 servings', () => {
    // 2 lines x 1000 g; each 100 g has 50 kcal -> 500 kcal per line -> 1000 kcal total
    // for 100 servings -> 10 kcal per serving
    const lines = [line('a', { quantity: 1000, inventory: inv('inv-a', { values: allValues(50) }) }),
                   line('b', { quantity: 1000, inventory: inv('inv-b', { values: allValues(50) }) })];
    const r = calculateStrict(lines);
    assert.equal(r.status, 'COMPLETE');
    assert.equal(r.is_complete, true);
    assert.equal(r.per_serving.calories_kcal, 10);
    assert.ok(NUTRIENT_KEYS.every((k) => r.nutrient_status[k].complete && r.nutrient_status[k].missing_lines.length === 0));
    assert.deepEqual(r.problems, []);
  });

  test('a confirmed 0 counts as known and keeps the recipe complete', () => {
    const values = { ...allValues(10), sodium_mg: 0, fiber_g: 0 };
    const r = calculateStrict([line('a', { inventory: inv('inv-a', { values }) })]);
    assert.equal(r.status, 'COMPLETE');
    assert.equal(r.per_serving.sodium_mg, 0);
    assert.equal(r.nutrient_status.sodium_mg.complete, true);
  });

  test('mixed units convert correctly (lb of a g-based item, cups with a stated weight)', () => {
    const lines = [
      line('flour', { quantity: 10, unit: 'lb', inventory: inv('inv-flour', { amount: 100, unit: 'g', values: allValues(1) }) }),
      line('milk', { quantity: 2, unit: 'cup', inventory: inv('inv-milk', { amount: 1, unit: 'cup', weight_g: 244, values: allValues(10) }) }),
    ];
    const r = calculateStrict(lines);
    assert.equal(r.status, 'COMPLETE');
    // flour: 4535.9237 g / 100 g * 1 = 45.359237 ; milk: 2 cups * 10 = 20 ; total 65.359237 / 100
    assert.equal(r.per_serving.protein_g, 0.65);
  });

  test('quantities given as database strings are accepted', () => {
    const r = calculateStrict([line('a', { quantity: '25.000', inventory: inv('inv-a', { values: allValues(100) }) })]);
    assert.equal(r.status, 'COMPLETE');
    assert.equal(r.per_serving.calories_kcal, 0.25);
  });
});

// ---- INCOMPLETE ------------------------------------------------------------

describe('incomplete recipes', () => {
  test('an unlinked line makes every nutrient incomplete', () => {
    const r = calculateStrict([line('a'), line('b', { inventory_ingredient_id: null, inventory: null })]);
    assert.equal(r.status, 'INCOMPLETE');
    assert.equal(r.lines.find((l) => l.id === 'b').state, 'UNLINKED');
    assert.ok(NUTRIENT_KEYS.every((k) => r.nutrient_status[k].missing_lines.includes('b')));
  });

  test('an ingredient with no nutrition is flagged and never treated as zero', () => {
    const r = calculateStrict([line('a', { inventory: { id: 'inv-a', name: 'Plain', is_active: true, nutrition: null } })]);
    assert.equal(r.status, 'INCOMPLETE');
    assert.equal(r.lines[0].state, 'NO_NUTRITION');
    assert.ok(NUTRIENT_KEYS.every((k) => r.per_serving[k] === null), 'nothing known -> null, not 0');
  });

  test('a missing nutrient value stays missing: partial sum is kept, only that nutrient is incomplete', () => {
    const values = { ...allValues(100), fiber_g: null };
    const r = calculateStrict([line('a', { quantity: 100, inventory: inv('inv-a', { values }) }),
                               line('b', { quantity: 100, inventory: inv('inv-b', { values: allValues(100) }) })]);
    assert.equal(r.status, 'INCOMPLETE');
    assert.equal(r.nutrient_status.fiber_g.complete, false);
    assert.deepEqual(r.nutrient_status.fiber_g.missing_lines, ['a']);
    assert.equal(r.nutrient_status.protein_g.complete, true);
    assert.equal(r.per_serving.fiber_g, 1);       // only line b counted -> partial, NOT averaged or zero-filled
    assert.equal(r.per_serving.protein_g, 2);
    assert.equal(r.lines.find((l) => l.id === 'a').state, 'PARTIAL_VALUES');
    assert.deepEqual(r.lines.find((l) => l.id === 'a').missing_nutrients, ['fiber_g']);
  });

  test('if no line knows a nutrient, its total is null (unknown), not 0', () => {
    const values = { ...allValues(5), vitamin_d_mcg: null };
    const r = calculateStrict([line('a', { inventory: inv('inv-a', { values }) })]);
    assert.equal(r.per_serving.vitamin_d_mcg, null);
    assert.notEqual(r.per_serving.calories_kcal, null);
  });

  test('an unsupported conversion excludes the line and marks everything incomplete', () => {
    const r = calculateStrict([line('a', { quantity: 1, unit: 'cup', inventory: inv('inv-a', { amount: 100, unit: 'g' }) })]);
    assert.equal(r.status, 'INCOMPLETE');
    assert.equal(r.lines[0].state, 'UNSUPPORTED_CONVERSION');
    assert.ok(r.per_serving.calories_kcal === null);
  });

  test('invalid quantities are reported: zero, negative, blank, text, NaN', () => {
    for (const q of [0, -3, '', 'abc', NaN, null, undefined, Infinity]) {
      const r = calculateStrict([line('a', { quantity: q })]);
      assert.equal(r.status, 'INCOMPLETE', `quantity ${String(q)} should not be accepted`);
      assert.equal(r.lines[0].state, 'INVALID_QUANTITY', `quantity ${String(q)}`);
    }
  });

  test('"[needs review]" placeholder lines are never verified', () => {
    const r = calculateStrict([line('a', { name: 'Salt [needs review]' })]);
    assert.equal(r.status, 'INCOMPLETE');
    assert.equal(r.lines[0].state, 'NEEDS_REVIEW');
  });

  test('a link that points at nothing is reported', () => {
    const r = calculateStrict([line('a', { inventory: null })]);
    assert.equal(r.lines[0].state, 'MISSING_INGREDIENT');
    assert.equal(r.status, 'INCOMPLETE');
  });

  test('an empty recipe or non-array input is incomplete, never complete', () => {
    for (const input of [[], null, undefined]) {
      const r = calculateStrict(input);
      assert.equal(r.status, 'INCOMPLETE');
      assert.equal(r.per_serving.calories_kcal, null);
      assert.equal(r.problems[0].code, 'NO_INGREDIENTS');
    }
  });

  test('one bad line is enough: a complete line cannot hide it', () => {
    const r = calculateStrict([line('good'), line('bad', { quantity: 0 })]);
    assert.equal(r.status, 'INCOMPLETE');
    assert.equal(r.is_complete, false);
  });
});

// ---- scaling -----------------------------------------------------------------

describe('scaling', () => {
  test('scales per-serving values and keeps unknown as unknown', () => {
    const out = scaleNutrition({ calories_kcal: 12.34, fiber_g: null, sodium_mg: 0 }, 50);
    assert.equal(out.calories_kcal, 617);
    assert.equal(out.fiber_g, null);
    assert.equal(out.sodium_mg, 0);
  });
  test('rejects invalid serving counts', () => {
    for (const n of [0, -1, 'x', NaN, null, Infinity]) assert.throws(() => scaleNutrition({ a: 1 }, n), /servings/);
  });
});

// ---- staleness ---------------------------------------------------------------

describe('staleness', () => {
  const lines = [line('a'), line('b')];
  const calc = { lines_fingerprint: fingerprintLines(lines), ingredient_versions: currentVersions(lines) };

  test('unchanged recipe and unchanged Inventory nutrition is not stale', () => {
    assert.deepEqual(detectStale(calc, fingerprintLines(lines), currentVersions(lines)), { stale: false, reasons: [] });
  });
  test('no saved calculation is not "stale"', () => {
    assert.equal(detectStale(null, 'x', {}).stale, false);
  });
  test('editing a quantity, unit or link changes the fingerprint', () => {
    const edited = [line('a', { quantity: 101 }), line('b')];
    assert.notEqual(fingerprintLines(edited), calc.lines_fingerprint);
    assert.notEqual(fingerprintLines([line('a', { unit: 'oz' }), line('b')]), calc.lines_fingerprint);
    assert.notEqual(fingerprintLines([line('a', { inventory_ingredient_id: 'other' }), line('b')]), calc.lines_fingerprint);
  });
  test('line order and line ids do not matter (lines are recreated on every save)', () => {
    const shuffled = [line('b', { id: 'new-b' }), line('a', { id: 'new-a' })];
    assert.equal(fingerprintLines(shuffled), calc.lines_fingerprint);
  });
  test('Inventory nutrition version change is detected', () => {
    const changed = [line('a', { inventory: inv('inv-a', { version: 2 }) }), line('b')];
    const s = detectStale(calc, fingerprintLines(changed), currentVersions(changed));
    assert.equal(s.stale, true);
    assert.equal(s.reasons[0].type, 'INVENTORY_NUTRITION_CHANGED');
  });
  test('recipe edit is detected', () => {
    const s = detectStale(calc, fingerprintLines([line('a')]), currentVersions([line('a')]));
    assert.equal(s.stale, true);
    assert.ok(s.reasons.some((r) => r.type === 'RECIPE_CHANGED'));
  });
});

// ---- publishing policy ---------------------------------------------------------

describe('publishing policy (which nutrition_profiles row may change)', () => {
  const T = new Date('2026-12-04T15:00:00.000Z');
  const complete = { is_complete: true };
  const incomplete = { is_complete: false };
  const strictCalc = { published_by_strict: true, published_profile_calculated_at: T, status: 'COMPLETE' };
  const strictProfile = { last_calculated_at: new Date(T) };
  const legacyProfile = { last_calculated_at: new Date('2026-05-28T12:00:00.000Z') };

  test('ownsProfile: only a strict row with the exact timestamp is owned', () => {
    assert.equal(ownsProfile(strictCalc, strictProfile), true);
    assert.equal(ownsProfile(strictCalc, legacyProfile), false, 'overwritten by a legacy recalculation');
    assert.equal(ownsProfile({ ...strictCalc, published_by_strict: false }, strictProfile), false);
    assert.equal(ownsProfile(null, strictProfile), false);
    assert.equal(ownsProfile(strictCalc, null), false);
    assert.equal(ownsProfile(strictCalc, { last_calculated_at: null }), false);
  });

  test('complete + no profile -> publish', () => {
    assert.equal(planPublish({ result: complete, calc: null, profile: null }).action, 'INSERT_PROFILE');
  });
  test('complete + our own profile -> update', () => {
    assert.equal(planPublish({ result: complete, calc: strictCalc, profile: strictProfile }).action, 'UPDATE_PROFILE');
  });
  test('complete + legacy profile -> needs confirmation, writes nothing', () => {
    const p = planPublish({ result: complete, calc: null, profile: legacyProfile });
    assert.equal(p.action, 'NEEDS_CONFIRMATION');
    assert.equal(p.publish, false);
    assert.equal(p.saveCalc, false);
  });
  test('complete + legacy profile + explicit confirmation -> replace', () => {
    const p = planPublish({ result: complete, calc: null, profile: legacyProfile, confirmReplaceLegacy: true });
    assert.equal(p.action, 'UPDATE_PROFILE');
    assert.equal(p.replacedLegacy, true);
  });
  test('incomplete + legacy profile -> legacy row is LEFT untouched', () => {
    const p = planPublish({ result: incomplete, calc: null, profile: legacyProfile });
    assert.equal(p.action, 'LEAVE_LEGACY_PROFILE');
    assert.equal(p.publish, false);
  });
  test('incomplete + legacy profile (even if a strict calc row exists) -> still never deleted', () => {
    // strict row was later overwritten by a legacy recalculation: timestamps differ
    const p = planPublish({ result: incomplete, calc: strictCalc, profile: legacyProfile });
    assert.equal(p.action, 'LEAVE_LEGACY_PROFILE');
  });
  test('incomplete + our own profile -> remove it so Calendar stops using stale "verified" numbers', () => {
    assert.equal(planPublish({ result: incomplete, calc: strictCalc, profile: strictProfile }).action, 'DELETE_STRICT_PROFILE');
  });
  test('incomplete + no profile -> nothing to publish', () => {
    const p = planPublish({ result: incomplete, calc: null, profile: null });
    assert.equal(p.action, 'NONE');
    assert.equal(p.publish, false);
  });
  test('an incomplete result is never published, whatever the other inputs', () => {
    for (const calc of [null, strictCalc]) {
      for (const profile of [null, strictProfile, legacyProfile]) {
        for (const confirmReplaceLegacy of [false, true]) {
          assert.equal(planPublish({ result: incomplete, calc, profile, confirmReplaceLegacy }).publish, false);
        }
      }
    }
  });
});

// ---- state shown on the Recipe tab -----------------------------------------------

describe('state: verified / estimated / incomplete / none', () => {
  const lines = [line('a')];
  const fp = fingerprintLines(lines);
  const versions = currentVersions(lines);
  const T = new Date('2026-12-04T15:00:00.000Z');
  const base = { fingerprint: fp, versions, linkedCount: 1, lineCount: 1 };
  const strictCalc = (over = {}) => ({
    status: 'COMPLETE', published_by_strict: true, published_profile_calculated_at: T,
    lines_fingerprint: fp, ingredient_versions: versions, ...over,
  });

  test('VERIFIED: complete strict calculation whose published row is intact', () => {
    const s = describeState({ ...base, calc: strictCalc(), profile: { last_calculated_at: new Date(T) } });
    assert.equal(s.kind, 'VERIFIED');
    assert.equal(s.profile_source, 'STRICT');
    assert.equal(s.legacy_profile_in_use, false);
    assert.equal(s.stale, false);
  });

  test('ESTIMATED: only a legacy profile (never strictly calculated)', () => {
    const s = describeState({ ...base, linkedCount: 0, calc: null, profile: { last_calculated_at: new Date('2026-05-28') } });
    assert.equal(s.kind, 'ESTIMATED');
    assert.equal(s.profile_source, 'LEGACY');
    assert.equal(s.legacy_profile_in_use, true);
  });

  test('ESTIMATED: a strict row that a legacy recalculation later overwrote is no longer "verified"', () => {
    const s = describeState({ ...base, calc: strictCalc(), profile: { last_calculated_at: new Date('2026-12-05') } });
    assert.equal(s.kind, 'ESTIMATED');
    assert.equal(s.profile_source, 'LEGACY');
  });

  test('INCOMPLETE: strict calculation with missing data; a legacy profile stays in use and is labelled', () => {
    const calc = { status: 'INCOMPLETE', published_by_strict: false, published_profile_calculated_at: null, lines_fingerprint: fp, ingredient_versions: versions };
    const s = describeState({ ...base, calc, profile: { last_calculated_at: new Date('2026-05-28') } });
    assert.equal(s.kind, 'INCOMPLETE');
    assert.equal(s.legacy_profile_in_use, true);
    assert.equal(s.profile_source, 'LEGACY');
  });

  test('INCOMPLETE without any profile: recipe is out of Calendar totals', () => {
    const calc = { status: 'INCOMPLETE', published_by_strict: false, published_profile_calculated_at: null, lines_fingerprint: fp, ingredient_versions: versions };
    const s = describeState({ ...base, calc, profile: null });
    assert.equal(s.kind, 'INCOMPLETE');
    assert.equal(s.profile_source, null);
    assert.equal(s.legacy_profile_in_use, false);
  });

  test('NONE: nothing calculated and no profile', () => {
    assert.equal(describeState({ ...base, linkedCount: 0, calc: null, profile: null }).kind, 'NONE');
  });

  test('a verified recipe whose Inventory nutrition later changed is flagged stale, not silently updated', () => {
    const changed = [line('a', { inventory: inv('inv-a', { version: 9 }) })];
    const s = describeState({
      calc: strictCalc(), profile: { last_calculated_at: new Date(T) },
      fingerprint: fingerprintLines(changed), versions: currentVersions(changed), linkedCount: 1, lineCount: 1,
    });
    assert.equal(s.kind, 'VERIFIED');
    assert.equal(s.stale, true);
  });
});

// ---- legacy recipes keep behaving exactly as before ------------------------------

describe('legacy (unlinked) recipes are unaffected', () => {
  test('PUT /:id/ingredients rows are returned untouched when no line is linked', () => {
    const rows = [{ ingredient_name: 'Flour', unit: 'lb' }, { ingredient_name: 'Salt', unit: 'oz' }];
    const list = [{ ingredient_name: 'Flour' }, { ingredient_name: 'Salt', inventory_ingredient_id: null }];
    const out = withInventoryLinks(rows, list);
    assert.equal(out, rows, 'same array, no new column added');
    assert.ok(out.every((r) => !('inventory_ingredient_id' in r)));
  });

  test('when any line is linked, every row carries the column (null for the others)', () => {
    const rows = [{ ingredient_name: 'Flour' }, { ingredient_name: 'Salt' }];
    const out = withInventoryLinks(rows, [{ inventory_ingredient_id: 'abc' }, {}]);
    assert.deepEqual(out.map((r) => r.inventory_ingredient_id), ['abc', null]);
  });

  test('uuid check', () => {
    assert.equal(isUuid('3f2b8c1e-9d4a-4e6b-8a1c-0b7d5e2f4a91'), true);
    for (const v of ['abc', '', null, undefined, 12, "x'; DROP TABLE recipes;--"]) assert.equal(isUuid(v), false);
  });

  // The guard in services/compliance.js, tested with a fake database (no connection is made).
  describe('legacy recalculation guard', async () => {
    process.env.DATABASE_URL ??= 'postgres://test:test@127.0.0.1:1/never_connected'; // postgres.js connects lazily
    const { assertNoInventoryLinks } = await import('../services/compliance.js');
    const fakeDb = (impl) => (strings, ...vals) => Promise.resolve(impl(strings.join('?'), vals));

    test('an unlinked recipe passes the guard (legacy calculation proceeds as before)', async () => {
      let sqlSeen = '';
      await assert.doesNotReject(assertNoInventoryLinks('r1', fakeDb((q) => { sqlSeen = q; return []; })));
      assert.match(sqlSeen, /inventory_ingredient_id IS NOT NULL/);
    });

    test('a linked recipe is refused, with a clear message', async () => {
      await assert.rejects(
        assertNoInventoryLinks('r1', fakeDb(() => [{ linked: 1 }])),
        /legacy recalculation is disabled/
      );
    });

    test('before migration 015 (column missing) the guard lets the legacy calculation run', async () => {
      const db = () => Promise.reject(Object.assign(new Error('column does not exist'), { code: '42703' }));
      await assert.doesNotReject(assertNoInventoryLinks('r1', db));
    });

    test('a recipe whose saved profile was published by the strict calculation is refused, even with no links', async () => {
      await assert.rejects(
        assertNoInventoryLinks('r1', fakeDb(() => [{ linked: false, strict_owned: true }])),
        /verified .* legacy recalculation is disabled/
      );
    });

    test('unlinked and not strict-published passes (legacy recipes behave as before)', async () => {
      await assert.doesNotReject(assertNoInventoryLinks('r1', fakeDb(() => [{ linked: false, strict_owned: false }])));
    });

    test('the guard query checks ownership with the same rule as ownsProfile (flag + matching timestamp)', async () => {
      let q = '';
      await assertNoInventoryLinks('r1', fakeDb((sqlText) => { q = sqlText; return []; }));
      assert.match(q, /published_by_strict/);
      assert.match(q, /published_profile_calculated_at = p\.last_calculated_at/);
    });

    test('before migration 015 (table missing) the guard lets the legacy calculation run', async () => {
      const db = () => Promise.reject(Object.assign(new Error('relation does not exist'), { code: '42P01' }));
      await assert.doesNotReject(assertNoInventoryLinks('r1', db));
    });

    test('any other database error is not swallowed', async () => {
      const db = () => Promise.reject(Object.assign(new Error('boom'), { code: '08006' }));
      await assert.rejects(assertNoInventoryLinks('r1', db), /boom/);
    });

    test('calculateNutrition calls the guard before it does anything else, and the legacy body is intact', () => {
      const src = readFileSync(fileURLToPath(new URL('../services/compliance.js', import.meta.url)), 'utf8');
      const fn = src.slice(src.indexOf('export async function calculateNutrition'));
      const guardAt = fn.indexOf('await assertNoInventoryLinks(recipeId)');
      assert.ok(guardAt > 0, 'guard is called');
      assert.ok(guardAt < fn.indexOf('SELECT * FROM recipe_ingredients'), 'guard runs before ingredients are read');
      assert.ok(guardAt < fn.indexOf('INSERT INTO nutrition_profiles'), 'guard runs before anything is written');
      for (const piece of ['toGrams(Number(ing.quantity_per_100_svgs), ing.unit, ing.ingredient_name)', '(nutrients[key] ?? 0) / 100', 'ON CONFLICT (recipe_id) DO UPDATE']) {
        assert.ok(fn.includes(piece), `legacy code still present: ${piece}`);
      }
    });
  });
});

// ---- schema drift ----------------------------------------------------------------

describe('migration 015 files agree', () => {
  const dir = fileURLToPath(new URL('../db/', import.meta.url));
  const sqlFile = readFileSync(`${dir}migrations/015_recipe_inventory_link.sql`, 'utf8');
  const runner = readFileSync(`${dir}migrate15.js`, 'utf8');
  const norm = (s) => s.replace(/--.*$/gm, '').replace(/\s+/g, ' ').toLowerCase();

  test('both create the same column, index, table and constraints', () => {
    for (const piece of [
      'add column if not exists inventory_ingredient_id uuid references inventory_ingredients(id) on delete restrict',
      'create index if not exists idx_recipe_ingredients_inventory',
      'create table if not exists recipe_nutrition_calcs',
      'recipe_nutrition_calcs_publish_consistent',
      'recipe_nutrition_calcs_publish_only_complete',
      'published_by_strict boolean not null default false',
      'published_profile_calculated_at timestamptz',
    ]) {
      assert.ok(norm(sqlFile).includes(piece), `sql file: ${piece}`);
      assert.ok(norm(runner).includes(piece), `runner: ${piece}`);
    }
  });

  test('015 does not alter or delete from any existing table other than adding the one column', () => {
    // "on delete restrict/cascade" are foreign-key rules, not statements that delete rows.
    const sqlNoComments = norm(sqlFile).replace(/on delete (restrict|cascade)/g, '');
    assert.ok(!/nutrition_profiles\s*(add|alter|drop)/.test(sqlNoComments));
    assert.ok(!/\bdrop\b|\bdelete\b|\btruncate\b|\bupdate\b/.test(sqlNoComments));
    assert.equal((sqlNoComments.match(/alter table/g) ?? []).length, 1);
  });
});
