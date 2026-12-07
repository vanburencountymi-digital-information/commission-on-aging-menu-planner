// Ingredient nutrition — rules tests. No database, no network.
// Run from the repo root (list the files; the glob form fails on Node 20):
//   node --test apps/api/tests/inventoryRules.test.js apps/api/tests/inventoryFlow.test.js apps/api/tests/inventoryNutrition.test.js apps/api/tests/inventoryNutritionFlow.test.js

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  NUTRIENTS,
  NUTRIENT_KEYS,
  BASIS_UNITS,
  BASIS_UNIT_CODES,
  parseDecimal,
  normalizeBasisUnit,
  validateNutritionInput,
  sameNutrition,
  nutritionFromRow,
  shapeIngredientRow,
  nutritionSnapshot,
  nutritionFromUsda,
  parseFdcId,
} from '../services/inventoryNutrition.js';
import { validateIngredientInput } from '../services/inventoryRules.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(path.resolve(here, rel), 'utf8');

const baseInput = (over = {}) => ({
  basis_amount: '100',
  basis_unit: 'g',
  values: { calories_kcal: '120', protein_g: '5', carbohydrate_g: '20', fat_total_g: '2' },
  ...over,
});

describe('parseDecimal', () => {
  test('accepts whole and decimal numbers, as numbers or strings', () => {
    assert.deepEqual(parseDecimal('12.5', { maxDecimals: 4, max: 1000 }), { ok: true, value: 12.5 });
    assert.deepEqual(parseDecimal(7, { maxDecimals: 4, max: 1000 }), { ok: true, value: 7 });
    assert.deepEqual(parseDecimal('0', { maxDecimals: 4, max: 1000 }), { ok: true, value: 0 });
    assert.deepEqual(parseDecimal(' 0.0001 ', { maxDecimals: 4, max: 1000 }), { ok: true, value: 0.0001 });
  });
  test('rejects negatives, too many decimals, exponents, text, NaN and too-large values', () => {
    for (const bad of ['-1', '1.23456', '1e3', 'abc', '', '1,5', '.5']) {
      assert.equal(parseDecimal(bad, { maxDecimals: 4, max: 1000 }).ok, false, `should reject "${bad}"`);
    }
    assert.equal(parseDecimal(NaN, { maxDecimals: 4, max: 1000 }).ok, false);
    assert.equal(parseDecimal(Infinity, { maxDecimals: 4, max: 1000 }).ok, false);
    assert.equal(parseDecimal('1001', { maxDecimals: 4, max: 1000 }).ok, false);
    assert.equal(parseDecimal({}, { maxDecimals: 4, max: 1000 }).ok, false);
  });
});

describe('basis units', () => {
  test('covers the bases the spec names: 100 g, 100 mL, serving, cup, tbsp, tsp', () => {
    for (const code of ['g', 'ml', 'serving', 'cup', 'tbsp', 'tsp']) {
      assert.ok(BASIS_UNIT_CODES.includes(code), `${code} should be a basis unit`);
    }
  });
  test('every unit has a label and a kind (mass / volume / count)', () => {
    for (const [code, unit] of Object.entries(BASIS_UNITS)) {
      assert.ok(unit.label, code);
      assert.ok(['mass', 'volume', 'count'].includes(unit.kind), code);
    }
  });
  test('spellings of the same unit are accepted; other units are not invented', () => {
    assert.equal(normalizeBasisUnit('Grams').value, 'g');
    assert.equal(normalizeBasisUnit('tablespoons').value, 'tbsp');
    assert.equal(normalizeBasisUnit('LBS').value, 'lb');
    assert.equal(normalizeBasisUnit('cups').value, 'cup');
    assert.equal(normalizeBasisUnit('bushel').ok, false);
    assert.equal(normalizeBasisUnit(5).ok, false);
    assert.equal(normalizeBasisUnit('').ok, false);
  });
});

describe('validateNutritionInput', () => {
  test('accepts a typical "per 100 g" entry and returns every nutrient key', () => {
    const r = validateNutritionInput(baseInput());
    assert.equal(r.ok, true);
    assert.equal(r.value.basis_amount, 100);
    assert.equal(r.value.basis_unit, 'g');
    assert.equal(r.value.basis_weight_g, null);
    assert.deepEqual(Object.keys(r.value.values), NUTRIENT_KEYS);
    assert.equal(r.value.values.calories_kcal, 120);
    assert.equal(r.value.values.protein_g, 5);
  });

  test('MISSING nutrients are unknown (null), never zero', () => {
    const r = validateNutritionInput(baseInput());
    for (const key of ['sat_fat_g', 'fiber_g', 'sodium_mg', 'calcium_mg', 'vitamin_d_mcg', 'vitamin_c_mg', 'potassium_mg']) {
      assert.equal(r.value.values[key], null, `${key} should be null (unknown), not 0`);
    }
  });

  test('blank, null and undefined all mean unknown; a typed 0 stays a real zero', () => {
    const r = validateNutritionInput(baseInput({
      values: { calories_kcal: '', protein_g: null, fat_total_g: undefined, sodium_mg: '0', fiber_g: 0, calcium_mg: '  ' },
    }));
    assert.equal(r.ok, true);
    assert.equal(r.value.values.calories_kcal, null);
    assert.equal(r.value.values.protein_g, null);
    assert.equal(r.value.values.fat_total_g, null);
    assert.equal(r.value.values.calcium_mg, null);
    assert.equal(r.value.values.sodium_mg, 0);
    assert.equal(r.value.values.fiber_g, 0);
  });

  test('all nutrients may be unknown while the basis is still recorded', () => {
    const r = validateNutritionInput({ basis_amount: 1, basis_unit: 'serving' });
    assert.equal(r.ok, true);
    assert.ok(NUTRIENT_KEYS.every((k) => r.value.values[k] === null));
  });

  test('custom bases: per serving, per cup, per tablespoon, per 28 g, per 100 mL', () => {
    for (const [amount, unit] of [[1, 'serving'], [1, 'cup'], [1, 'tbsp'], [28, 'g'], [100, 'ml'], [0.5, 'cup'], [1, 'tsp']]) {
      const r = validateNutritionInput(baseInput({ basis_amount: amount, basis_unit: unit }));
      assert.equal(r.ok, true, `${amount} ${unit}`);
      assert.equal(r.value.basis_amount, amount);
      assert.equal(r.value.basis_unit, unit);
    }
  });

  test('a basis is required, and must be greater than zero', () => {
    assert.equal(validateNutritionInput({ basis_unit: 'g', values: {} }).ok, false);
    assert.equal(validateNutritionInput({ basis_amount: 100, values: {} }).ok, false);
    assert.equal(validateNutritionInput({ basis_amount: 0, basis_unit: 'g' }).ok, false);
    assert.equal(validateNutritionInput({ basis_amount: '-5', basis_unit: 'g' }).ok, false);
    assert.equal(validateNutritionInput({ basis_amount: '', basis_unit: 'g' }).ok, false);
    assert.equal(validateNutritionInput({ basis_amount: 100, basis_unit: 'bushel' }).ok, false);
  });

  test('rejects negative, non-numeric and over-precise nutrient values', () => {
    for (const bad of ['-1', 'abc', '1.23456', '1e2', '5 g']) {
      const r = validateNutritionInput(baseInput({ values: { protein_g: bad } }));
      assert.equal(r.ok, false, `should reject "${bad}"`);
      assert.match(r.error, /protein_g/);
    }
  });

  test('rejects unknown nutrient names and wrong shapes', () => {
    assert.match(validateNutritionInput(baseInput({ values: { magic_g: '1' } })).error, /unknown nutrient: magic_g/);
    assert.equal(validateNutritionInput(null).ok, false);
    assert.equal(validateNutritionInput('lots').ok, false);
    assert.equal(validateNutritionInput([]).ok, false);
    assert.equal(validateNutritionInput(baseInput({ values: [1, 2] })).ok, false);
  });

  test('basis weight: allowed for volume and count bases, refused for weight bases, never guessed', () => {
    const cup = validateNutritionInput(baseInput({ basis_amount: 1, basis_unit: 'cup', basis_weight_g: '125' }));
    assert.equal(cup.ok, true);
    assert.equal(cup.value.basis_weight_g, 125);

    const mass = validateNutritionInput(baseInput({ basis_unit: 'g', basis_weight_g: '100' }));
    assert.equal(mass.ok, false);
    assert.match(mass.error, /basis_weight_g/);

    assert.equal(validateNutritionInput(baseInput({ basis_amount: 1, basis_unit: 'cup', basis_weight_g: '0' })).ok, false);
    assert.equal(validateNutritionInput(baseInput({ basis_amount: 1, basis_unit: 'cup', basis_weight_g: '-3' })).ok, false);

    // Not supplied -> stays null; the code never fills in a "typical" weight for a cup.
    const none = validateNutritionInput(baseInput({ basis_amount: 1, basis_unit: 'cup' }));
    assert.equal(none.value.basis_weight_g, null);
  });
});

describe('sameNutrition', () => {
  const stored = () => nutritionFromRow({
    nutrition_source: 'MANUAL', nutrition_manually_edited: false,
    nutrition_basis_amount: '100.000', nutrition_basis_unit: 'g', nutrition_basis_weight_g: null,
    calories_kcal: '120.0000', protein_g: '5.0000', carbohydrate_g: '20.0000', fat_total_g: '2.0000',
    nutrition_version: 1,
  });

  test('identical input is recognised (so re-saving the form does not create a new version)', () => {
    assert.equal(sameNutrition(stored(), validateNutritionInput(baseInput()).value), true);
  });
  test('any changed number, basis, or known/unknown flip is a difference', () => {
    const v = (over) => validateNutritionInput(baseInput(over)).value;
    assert.equal(sameNutrition(stored(), v({ values: { ...baseInput().values, protein_g: '6' } })), false);
    assert.equal(sameNutrition(stored(), v({ basis_amount: '50' })), false);
    assert.equal(sameNutrition(stored(), v({ basis_unit: 'ml' })), false);
    // unknown -> 0 is a real change
    assert.equal(sameNutrition(stored(), v({ values: { ...baseInput().values, fiber_g: '0' } })), false);
    // known -> unknown is a real change
    assert.equal(sameNutrition(stored(), v({ values: { calories_kcal: '120', protein_g: '5', carbohydrate_g: '20' } })), false);
  });
  test('nothing stored yet is never "the same"', () => {
    assert.equal(sameNutrition(null, validateNutritionInput(baseInput()).value), false);
  });
});

describe('shapeIngredientRow / nutritionFromRow', () => {
  const stockOnly = {
    id: 'a', name: 'Table salt', unit: 'oz', quantity_on_hand: '64.000',
    allergen_status: 'NONE_VERIFIED', allergens: [], created_at: 't', updated_at: 't', has_history: true,
    nutrition_source: null, nutrition_manually_edited: false, usda_fdc_id: null,
    nutrition_basis_amount: null, nutrition_basis_unit: null, nutrition_basis_weight_g: null,
    calories_kcal: null, protein_g: null, nutrition_version: 0,
  };

  test('an ingredient with no nutrition returns nutrition: null (not zeros) and no raw nutrition columns', () => {
    const shaped = shapeIngredientRow(stockOnly);
    assert.equal(shaped.nutrition, null);
    assert.equal('calories_kcal' in shaped, false);
    assert.equal('nutrition_source' in shaped, false);
    assert.equal('usda_fdc_id' in shaped, false);
  });

  test('the original inventory fields come through unchanged', () => {
    const shaped = shapeIngredientRow(stockOnly);
    for (const key of ['id', 'name', 'unit', 'quantity_on_hand', 'allergen_status', 'allergens', 'created_at', 'updated_at', 'has_history']) {
      assert.deepEqual(shaped[key], stockOnly[key], key);
    }
  });

  test('database strings become numbers; unknown stays null and is listed in `missing`', () => {
    const row = {
      ...stockOnly,
      nutrition_source: 'USDA', nutrition_manually_edited: true,
      usda_fdc_id: 169761, usda_description: 'Flour, wheat', usda_data_type: 'SR Legacy', usda_imported_at: 'ts',
      nutrition_basis_amount: '100.000', nutrition_basis_unit: 'g', nutrition_basis_weight_g: null,
      calories_kcal: '364.0000', protein_g: '10.3300', fat_total_g: '0.0000',
      nutrition_version: 2, nutrition_updated_at: 'ts2',
    };
    const n = shapeIngredientRow(row).nutrition;
    assert.equal(n.source, 'USDA');
    assert.equal(n.manually_edited, true);
    assert.deepEqual(n.basis, { amount: 100, unit: 'g', weight_g: null });
    assert.equal(n.values.calories_kcal, 364);
    assert.equal(n.values.protein_g, 10.33);
    assert.equal(n.values.fat_total_g, 0, 'a stored 0 is a real zero');
    assert.equal(n.values.fiber_g, null, 'never reported -> unknown');
    assert.ok(n.missing.includes('fiber_g'));
    assert.ok(!n.missing.includes('fat_total_g'), 'zero is known, so not missing');
    assert.equal(n.version, 2);
    assert.deepEqual(n.usda, { fdc_id: 169761, description: 'Flour, wheat', data_type: 'SR Legacy', imported_at: 'ts' });
  });

  test('manual ingredients carry no USDA block', () => {
    const n = shapeIngredientRow({
      ...stockOnly, nutrition_source: 'MANUAL', nutrition_basis_amount: '1', nutrition_basis_unit: 'cup',
      nutrition_basis_weight_g: '125', nutrition_version: 1,
    }).nutrition;
    assert.equal(n.usda, null);
    assert.equal(n.basis.weight_g, 125);
  });

  test('history snapshot keeps source, basis, values and USDA identity', () => {
    const n = shapeIngredientRow({
      ...stockOnly, nutrition_source: 'USDA', usda_fdc_id: 1, usda_description: 'X', usda_data_type: 'Foundation',
      nutrition_basis_amount: '100', nutrition_basis_unit: 'g', calories_kcal: '10', nutrition_version: 1,
    }).nutrition;
    const snap = nutritionSnapshot(n);
    assert.equal(snap.source, 'USDA');
    assert.deepEqual(snap.basis, { amount: 100, unit: 'g', weight_g: null });
    assert.equal(snap.values.calories_kcal, 10);
    assert.deepEqual(snap.usda, { fdc_id: 1, description: 'X', data_type: 'Foundation' });
  });
});

describe('USDA import helpers', () => {
  test('USDA values are per 100 g; a nutrient USDA did not report stays unknown (null)', () => {
    const input = nutritionFromUsda({ calories_kcal: 364, protein_g: 10.3333333, fat_total_g: 0 });
    assert.equal(input.basis_amount, 100);
    assert.equal(input.basis_unit, 'g');
    assert.equal(input.basis_weight_g, null);
    assert.equal(input.values.calories_kcal, 364);
    assert.equal(input.values.protein_g, 10.3333, 'rounded to the 4 decimals the column stores');
    assert.equal(input.values.fat_total_g, 0, 'a reported 0 is a real zero');
    assert.equal(input.values.fiber_g, null, 'not reported -> unknown, NOT 0');
    assert.deepEqual(Object.keys(input.values), NUTRIENT_KEYS);
  });
  test('garbage values from upstream become unknown rather than zero', () => {
    const input = nutritionFromUsda({ calories_kcal: -5, protein_g: NaN, fat_total_g: '12', sodium_mg: null, fiber_g: Infinity });
    for (const key of ['calories_kcal', 'protein_g', 'fat_total_g', 'sodium_mg', 'fiber_g']) {
      assert.equal(input.values[key], null, key);
    }
  });
  test('a result that is itself valid for storage', () => {
    // What the import route writes must pass the same validation as typed-in nutrition.
    const input = nutritionFromUsda({ calories_kcal: 52, protein_g: 0.26 });
    assert.equal(validateNutritionInput(input).ok, true);
  });
  test('nothing reported at all gives an all-unknown result, not an all-zero one', () => {
    assert.ok(NUTRIENT_KEYS.every((k) => nutritionFromUsda({}).values[k] === null));
    assert.ok(NUTRIENT_KEYS.every((k) => nutritionFromUsda(undefined).values[k] === null));
  });
  test('parseFdcId accepts positive whole numbers only', () => {
    assert.equal(parseFdcId(169761).value, 169761);
    assert.equal(parseFdcId('169761').value, 169761);
    for (const bad of [0, '0', -1, '-1', 1.5, '1.5', 'abc', '', null, undefined, {}, '1e5', '12345678901']) {
      assert.equal(parseFdcId(bad).ok, false, `should reject ${JSON.stringify(bad)}`);
    }
  });
});

describe('validateIngredientInput with nutrition', () => {
  const today = '2026-12-03';

  test('create: nutrition is optional, and absent means none (not zeros)', () => {
    const r = validateIngredientInput({ name: 'Flour', unit: 'lb' }, { mode: 'create', today });
    assert.equal(r.ok, true);
    assert.equal('nutrition' in r.value, false);
  });
  test('create: nutrition is validated and passed through', () => {
    const r = validateIngredientInput({ name: 'Flour', unit: 'lb', nutrition: baseInput() }, { mode: 'create', today });
    assert.equal(r.ok, true);
    assert.equal(r.value.nutrition.basis_unit, 'g');
    assert.equal(r.value.nutrition.values.fiber_g, null);
  });
  test('create: invalid nutrition rejects the whole request', () => {
    const r = validateIngredientInput(
      { name: 'Flour', unit: 'lb', nutrition: baseInput({ basis_amount: '0' }) }, { mode: 'create', today });
    assert.equal(r.ok, false);
    assert.equal(r.status, 400);
  });
  test('update: nutrition alone is a valid update', () => {
    const r = validateIngredientInput({ nutrition: baseInput() }, { mode: 'update' });
    assert.equal(r.ok, true);
    assert.deepEqual(Object.keys(r.value), ['nutrition']);
  });
  test('update: nutrition cannot be removed', () => {
    const r = validateIngredientInput({ nutrition: null }, { mode: 'update' });
    assert.equal(r.ok, false);
    assert.match(r.error, /can't be removed/i);
  });
  test('update: an empty body is still rejected', () => {
    assert.equal(validateIngredientInput({}, { mode: 'update' }).ok, false);
  });
  test('the original safeguards are untouched: quantity still cannot be edited, units still restricted', () => {
    const q = validateIngredientInput({ nutrition: baseInput(), quantity_on_hand: 5 }, { mode: 'update' });
    assert.equal(q.ok, false);
    assert.match(q.error, /Quantity can't be edited directly/);
    assert.equal(validateIngredientInput({ name: 'x', unit: 'gram', nutrition: baseInput() }, { mode: 'create', today }).ok, false);
    const a = validateIngredientInput({ name: 'x', unit: 'lb', allergen_status: 'LISTED', nutrition: baseInput() }, { mode: 'create', today });
    assert.equal(a.ok, false, 'LISTED with no allergens is still rejected');
  });
  test('nutrition never changes allergen handling: missing allergens stay UNKNOWN', () => {
    const r = validateIngredientInput({ name: 'Flour', unit: 'lb', nutrition: baseInput() }, { mode: 'create', today });
    assert.equal(r.value.allergen_status, 'UNKNOWN');
    assert.deepEqual(r.value.allergens, []);
  });
});

describe('schema files stay in step with the rules', () => {
  const sqlFile = read('../db/migrations/014_inventory_nutrition.sql');
  const jsFile = read('../db/migrate14.js');

  test('every nutrient is a nullable column with a non-negative check in both the SQL and the runner', () => {
    for (const { key } of NUTRIENTS) {
      for (const [label, text] of [['014 sql', sqlFile], ['migrate14.js', jsFile]]) {
        assert.match(text, new RegExp(`ADD COLUMN IF NOT EXISTS ${key}\\s+NUMERIC\\(12,4\\) CHECK \\(${key} >= 0\\)`), `${label}: ${key}`);
        assert.doesNotMatch(text, new RegExp(`${key}\\s+NUMERIC\\(12,4\\)[^,]*NOT NULL`), `${label}: ${key} must allow NULL (unknown)`);
      }
    }
  });

  test('the nutrient keys match the recipe nutrition_profiles columns, so ingredient and recipe numbers line up', () => {
    const initial = read('../db/migrations/001_initial_schema.sql');
    const block = initial.slice(initial.indexOf('CREATE TABLE nutrition_profiles'), initial.indexOf('CREATE INDEX idx_nutrition_profiles_recipe_id'));
    for (const key of NUTRIENT_KEYS) assert.ok(block.includes(key), `${key} should be in nutrition_profiles`);
  });

  test('the migration is additive and leaves 013 and earlier migrations alone', () => {
    assert.doesNotMatch(sqlFile, /DROP\s+(TABLE|COLUMN)|DELETE\s+FROM|TRUNCATE|UPDATE\s+inventory/i);
    assert.match(sqlFile, /uq_inventory_ingredients_usda_fdc/);
    assert.match(sqlFile, /inventory_nutrition_history/);
    assert.match(sqlFile, /ON DELETE RESTRICT/);
  });

  test('the SQL file and the runner define the same constraints and index', () => {
    for (const name of ['inventory_nutrition_basis_consistent', 'inventory_nutrition_usda_consistent',
      'uq_inventory_ingredients_usda_fdc', 'inventory_nutrition_history', 'uq_inventory_nutrition_history_version']) {
      assert.ok(sqlFile.includes(name), `sql: ${name}`);
      assert.ok(jsFile.includes(name), `runner: ${name}`);
    }
  });
});
