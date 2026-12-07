// Nutrition behaviour of the in-memory demo API (which reuses the real rules
// modules), plus the web form helpers and a web/API drift check.
//
// What this does NOT cover: SQL, roles and the live USDA service. Those need a
// database / network and are listed as unverified in the handoff.
//
// Run: node --test apps/api/tests/inventoryNutritionFlow.test.js   (Node 20)

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createDemoInventoryApi } from '../../web/src/dev/inventoryDemoApi.js';
import {
  NUTRIENTS as API_NUTRIENTS,
  BASIS_UNITS as API_BASIS_UNITS,
} from '../services/inventoryNutrition.js';
import {
  NUTRIENTS as WEB_NUTRIENTS,
  BASIS_UNITS as WEB_BASIS_UNITS,
  formatNutrient,
  nutritionSourceLabel,
} from '../../web/src/components/inventory/inventoryConstants.js';
import {
  emptyNutritionForm,
  nutritionFormFrom,
  validateNutritionForm,
  countEntered,
} from '../../web/src/components/inventory/nutritionForm.js';

const fresh = () => createDemoInventoryApi({ seed: false });
const rejects = (promise, status, pattern) =>
  assert.rejects(promise, (e) => {
    assert.equal(e.response?.status, status, `expected ${status}, got ${e.response?.status}: ${e.message}`);
    if (pattern) assert.match(e.message, pattern);
    return true;
  });

const FLOUR = { basis_amount: 100, basis_unit: 'g', values: { calories_kcal: 364, protein_g: '10.3', sodium_mg: 0 } };

describe('manual nutrition', () => {
  test('an ingredient without nutrition has nutrition: null', async () => {
    const api = fresh();
    const row = await api.createIngredient({ name: 'Plain', unit: 'lb' });
    assert.equal(row.nutrition, null);
  });

  test('unknown stays null and a typed 0 stays 0', async () => {
    const api = fresh();
    const row = await api.createIngredient({ name: 'Flour', unit: 'lb', nutrition: FLOUR });
    assert.equal(row.nutrition.source, 'MANUAL');
    assert.equal(row.nutrition.values.sodium_mg, 0);
    assert.equal(row.nutrition.values.fat_total_g, null);
    assert.ok(row.nutrition.missing.includes('fat_total_g'));
    assert.ok(!row.nutrition.missing.includes('sodium_mg'));
    assert.equal(row.nutrition.version, 1);
  });

  test('editing writes a new version and history; saving identical values does not', async () => {
    const api = fresh();
    const row = await api.createIngredient({ name: 'Flour', unit: 'lb', nutrition: FLOUR });
    const same = await api.updateIngredient(row.id, { nutrition: FLOUR });
    assert.equal(same.nutrition.version, 1);

    const edited = await api.updateIngredient(row.id, { nutrition: { ...FLOUR, values: { ...FLOUR.values, calories_kcal: 370 } } });
    assert.equal(edited.nutrition.version, 2);
    assert.equal(edited.nutrition.source, 'MANUAL');
    assert.equal(edited.nutrition.manually_edited, false);

    const history = await api.listNutritionHistory(row.id);
    assert.deepEqual(history.map((h) => [h.version, h.change_type]), [[2, 'EDITED'], [1, 'CREATED']]);
  });

  test('adding nutrition later is recorded as CREATED', async () => {
    const api = fresh();
    const row = await api.createIngredient({ name: 'Later', unit: 'lb' });
    const updated = await api.updateIngredient(row.id, { nutrition: FLOUR });
    assert.equal(updated.nutrition.version, 1);
    assert.equal((await api.listNutritionHistory(row.id))[0].change_type, 'CREATED');
  });

  test('nutrition cannot be removed, and bad values are rejected', async () => {
    const api = fresh();
    const row = await api.createIngredient({ name: 'Flour', unit: 'lb', nutrition: FLOUR });
    await rejects(api.updateIngredient(row.id, { nutrition: null }), 400, /can't be removed/i);
    await rejects(api.updateIngredient(row.id, { nutrition: { ...FLOUR, values: { calories_kcal: '-1' } } }), 400);
    await rejects(api.updateIngredient(row.id, { nutrition: { ...FLOUR, basis_unit: 'gallon' } }), 400);
    await rejects(api.updateIngredient(row.id, { nutrition: { basis_amount: 100, basis_unit: 'g', basis_weight_g: 5, values: {} } }), 400);
  });

  test('changing only nutrition does not touch quantity or the unit lock', async () => {
    const api = fresh();
    const row = await api.createIngredient({ name: 'Flour', unit: 'lb', initial_quantity: '5' });
    const updated = await api.updateIngredient(row.id, { nutrition: FLOUR });
    assert.equal(updated.quantity_on_hand, row.quantity_on_hand);
    assert.equal(updated.has_history, true);
    await rejects(api.updateIngredient(row.id, { unit: 'oz' }), 409, /unit can't be changed/i);
  });
});

describe('USDA import (demo catalog)', () => {
  test('search hides branded products unless asked, and flags already-imported foods', async () => {
    const api = fresh();
    assert.equal((await api.usdaSearch('flour')).length, 1);
    assert.equal((await api.usdaSearch('flour', { includeBranded: true })).length, 2);
    const imported = await api.usdaImport({ fdc_id: 900001, unit: 'lb' });
    const [hit] = await api.usdaSearch('wheat flour, white');
    assert.deepEqual(hit.already_imported, { id: imported.id, name: imported.name, archived: false });
  });

  test('import copies USDA values; unreported nutrients stay unknown, not 0', async () => {
    const api = fresh();
    const row = await api.usdaImport({ fdc_id: 900001, name: 'AP flour', unit: 'lb' });
    assert.equal(row.name, 'AP flour');
    assert.equal(row.nutrition.source, 'USDA');
    assert.equal(row.nutrition.manually_edited, false);
    assert.deepEqual(row.nutrition.basis, { amount: 100, unit: 'g', weight_g: null });
    assert.equal(row.nutrition.values.calories_kcal, 364);
    assert.equal(row.nutrition.values.vitamin_d_mcg, null);
    assert.equal(row.nutrition.usda.fdc_id, 900001);
    assert.equal(row.allergen_status, 'UNKNOWN'); // USDA says nothing about allergens
    assert.equal((await api.listNutritionHistory(row.id))[0].change_type, 'IMPORTED');
  });

  test('client-sent nutrition is ignored on import', async () => {
    const api = fresh();
    const row = await api.usdaImport({ fdc_id: 900001, unit: 'lb', nutrition: { basis_amount: 1, basis_unit: 'g', values: { calories_kcal: 1 } } });
    assert.equal(row.nutrition.values.calories_kcal, 364);
  });

  test('the same USDA food cannot be imported twice (active or archived)', async () => {
    const api = fresh();
    const row = await api.usdaImport({ fdc_id: 900003, unit: 'lb' });
    await rejects(api.usdaImport({ fdc_id: 900003, name: 'Rice again', unit: 'lb' }), 409, /already in the inventory/);

    await api.removeIngredient(row.id);
    await assert.rejects(api.usdaImport({ fdc_id: 900003, name: 'Rice again', unit: 'lb' }), (e) => {
      assert.equal(e.response.status, 409);
      assert.equal(e.response.data.archived, true);
      assert.equal(e.response.data.existing_id, row.id);
      return true;
    });
  });

  test('editing USDA values marks them edited and keeps the original in history', async () => {
    const api = fresh();
    const row = await api.usdaImport({ fdc_id: 900004, unit: 'lb' });
    const edited = await api.updateIngredient(row.id, {
      nutrition: { basis_amount: 100, basis_unit: 'g', values: { ...row.nutrition.values, sodium_mg: 700 } },
    });
    assert.equal(edited.nutrition.source, 'USDA');
    assert.equal(edited.nutrition.manually_edited, true);
    assert.equal(edited.nutrition.usda.fdc_id, 900004);
    assert.equal(nutritionSourceLabel(edited.nutrition), 'USDA (edited)');

    const history = await api.listNutritionHistory(row.id);
    assert.deepEqual(history.map((h) => h.change_type), ['EDITED', 'IMPORTED']);
    assert.equal(history[1].snapshot.values.sodium_mg, 643); // original USDA value is preserved
  });

  test('invalid and unknown ids are rejected', async () => {
    const api = fresh();
    await rejects(api.usdaImport({ fdc_id: 'abc', unit: 'lb' }), 400);
    await rejects(api.usdaImport({ fdc_id: 123, unit: 'lb' }), 404);
    await rejects(api.usdaSearch('   '), 400);
  });
});

describe('archive and restore', () => {
  test('archived items appear only in the archived list and can be restored', async () => {
    const api = fresh();
    const row = await api.createIngredient({ name: 'Shortening', unit: 'lb', nutrition: FLOUR });
    await api.removeIngredient(row.id);
    assert.equal((await api.listIngredients()).length, 0);
    const archived = await api.listIngredients({ archived: true });
    assert.equal(archived.length, 1);

    const back = await api.restoreIngredient(row.id);
    assert.equal(back.nutrition.version, 1); // nutrition and its history survive
    assert.equal((await api.listIngredients()).length, 1);
    assert.equal((await api.listIngredients({ archived: true })).length, 0);
  });

  test('restore is refused when an active ingredient has the same name, or the item is not archived', async () => {
    const api = fresh();
    const a = await api.createIngredient({ name: 'Shortening', unit: 'lb' });
    await rejects(api.restoreIngredient(a.id), 404);
    await api.removeIngredient(a.id);
    await api.createIngredient({ name: 'Shortening', unit: 'lb' });
    await rejects(api.restoreIngredient(a.id), 409, /already exists/);
  });
});

describe('seeded demo data', () => {
  test('includes manual, USDA, USDA-edited and missing-nutrition ingredients, plus an archived one', async () => {
    const api = createDemoInventoryApi();
    const list = await api.listIngredients();
    const labels = new Set(list.map((i) => nutritionSourceLabel(i.nutrition)));
    for (const expected of ['Manual', 'USDA (edited)', 'No nutrition']) assert.ok(labels.has(expected), `missing ${expected}`);
    assert.ok(list.some((i) => i.nutrition?.missing.length > 0), 'a partially-filled item');
    assert.equal((await api.listIngredients({ archived: true })).length, 1);
  });
});

describe('web form helpers', () => {
  test('a switched-off section sends nothing', () => {
    assert.deepEqual(validateNutritionForm(emptyNutritionForm()), { ok: true, errors: {}, payload: undefined });
  });

  test('blank stays blank in the payload and 0 stays 0', () => {
    const form = { ...emptyNutritionForm(), enabled: true };
    form.values.calories_kcal = '120';
    form.values.sodium_mg = '0';
    const { ok, payload } = validateNutritionForm(form);
    assert.ok(ok);
    assert.equal(payload.values.sodium_mg, '0');
    assert.equal(payload.values.fat_total_g, '');
    assert.equal(countEntered(form), 2);
  });

  test('friendly errors for bad input; weight is ignored for weight units', () => {
    const form = { ...emptyNutritionForm(), enabled: true, basisAmount: '0', weight: '12' };
    form.values.protein_g = '-3';
    form.values.fiber_g = '1.23456';
    const { ok, errors, payload } = validateNutritionForm(form);
    assert.equal(ok, false);
    assert.match(errors.basisAmount, /greater than zero/);
    assert.match(errors.protein_g, /negative/);
    assert.match(errors.fiber_g, /4 decimal/);
    assert.equal(errors.weight, undefined); // g is a weight unit, so the weight box does not apply
    assert.equal(payload, undefined);
  });

  test('weight is sent only for volume or count bases', () => {
    const cup = { ...emptyNutritionForm(), enabled: true, basisAmount: '1', basisUnit: 'cup', weight: '244' };
    assert.equal(validateNutritionForm(cup).payload.basis_weight_g, '244');
    const grams = { ...cup, basisUnit: 'g' };
    assert.equal('basis_weight_g' in validateNutritionForm(grams).payload, false);
  });

  test('round-trips an ingredient through the form, keeping unknowns blank', async () => {
    const api = fresh();
    const row = await api.createIngredient({ name: 'Flour', unit: 'lb', nutrition: FLOUR });
    const form = nutritionFormFrom(row);
    assert.equal(form.enabled, true);
    assert.equal(form.values.sodium_mg, '0');
    assert.equal(form.values.fat_total_g, '');
    const { payload } = validateNutritionForm(form);
    const again = await api.updateIngredient(row.id, { nutrition: payload });
    assert.equal(again.nutrition.version, 1); // unchanged -> no new version
  });

  test('formatNutrient never shows an unknown value as 0', () => {
    assert.equal(formatNutrient(null), 'Not entered');
    assert.equal(formatNutrient(0), '0');
    assert.equal(formatNutrient(12.3456), '12.35');
  });
});

describe('web and API lists stay in step', () => {
  test('nutrients', () => {
    assert.deepEqual(WEB_NUTRIENTS, API_NUTRIENTS.map((n) => ({ ...n })));
  });
  test('basis units', () => {
    const fromWeb = Object.fromEntries(WEB_BASIS_UNITS.map((u) => [u.code, { label: u.label, kind: u.kind }]));
    assert.deepEqual(fromWeb, JSON.parse(JSON.stringify(API_BASIS_UNITS)));
  });
});
