// Unit tests for the inventory rules. No database or network needed.
// Run from the repo root:  node --test "apps/api/tests/*.test.js"
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  UNITS, UNIT_CODES, ALLERGENS, ALLERGEN_CODES,
  parseQuantity, toDbDecimal, toDisplayDecimal, isValidUuid,
  normalizeUnit, validateAllergens, validateIngredientInput,
  validateTransactionInput, applyTransaction,
} from '../services/inventoryRules.js';

const TODAY = '2026-11-16';
const rejected = (result, fragment) => {
  assert.equal(result.ok, false, `expected rejection containing "${fragment}"`);
  assert.match(result.error, new RegExp(fragment, 'i'));
};

describe('quantities', () => {
  test('parses whole and decimal numbers exactly', () => {
    assert.deepEqual(parseQuantity('12.5'), { ok: true, thousandths: 12500 });
    assert.deepEqual(parseQuantity(3), { ok: true, thousandths: 3000 });
    assert.deepEqual(parseQuantity('0.001'), { ok: true, thousandths: 1 });
    assert.deepEqual(parseQuantity('0'), { ok: true, thousandths: 0 });
  });

  test('rejects negative quantities', () => {
    rejected(parseQuantity('-1'), 'negative');
    rejected(parseQuantity(-0.5), 'negative');
  });

  test('rejects NaN, Infinity, text, exponents, blanks and non-strings', () => {
    for (const bad of [NaN, Infinity, 'abc', '1e3', '', '   ', null, undefined, {}, [], true, '1,5', '.5', '5.']) {
      assert.equal(parseQuantity(bad).ok, false, `should reject ${JSON.stringify(bad)}`);
    }
  });

  test('rejects more than 3 decimal places (including float noise like 0.1 + 0.2)', () => {
    rejected(parseQuantity('1.2345'), 'decimal');
    assert.equal(parseQuantity(0.1 + 0.2).ok, false);
  });

  test('rejects quantities too large for the database column', () => {
    assert.equal(parseQuantity('999999999.999').ok, true);
    rejected(parseQuantity('1000000000'), 'too large');
  });

  test('formats back to exact decimals', () => {
    assert.equal(toDbDecimal(12500), '12.500');
    assert.equal(toDbDecimal(0), '0.000');
    assert.equal(toDbDecimal(1), '0.001');
    assert.equal(toDbDecimal(-2500), '-2.500');
    assert.equal(toDisplayDecimal(12500), '12.5');
    assert.equal(toDisplayDecimal(3000), '3');
    assert.equal(toDisplayDecimal(0), '0');
    assert.equal(toDisplayDecimal(100000), '100');
  });
});

describe('measurement units', () => {
  test('supports lbs, oz, cups, gallons and each', () => {
    assert.deepEqual([...UNIT_CODES].sort(), ['cup', 'each', 'gal', 'lb', 'oz']);
    assert.deepEqual(
      [UNITS.lb, UNITS.oz, UNITS.cup, UNITS.gal, UNITS.each],
      ['lbs', 'oz', 'cups', 'gallons', 'each'],
    );
  });

  test('accepts friendly spellings of the same unit', () => {
    for (const [input, code] of [['lbs', 'lb'], ['LB', 'lb'], ['Cups', 'cup'], ['gallons', 'gal'], [' oz ', 'oz'], ['each', 'each']]) {
      assert.deepEqual(normalizeUnit(input), { ok: true, value: code }, input);
    }
  });

  test('rejects units that are not supported (no conversions are offered)', () => {
    for (const bad of ['kg', 'liter', 'ml', 'tbsp', 'dozen', '', null, undefined, 5]) {
      assert.equal(normalizeUnit(bad).ok, false, `should reject ${JSON.stringify(bad)}`);
    }
  });
});

describe('allergens', () => {
  test('missing allergen info defaults to UNKNOWN, never to allergen-free', () => {
    assert.deepEqual(validateAllergens({}).value, { allergen_status: 'UNKNOWN', allergens: [] });
    assert.deepEqual(validateAllergens({ allergens: undefined }).value.allergen_status, 'UNKNOWN');
    assert.deepEqual(validateAllergens({ allergen_status: null, allergens: null }).value.allergen_status, 'UNKNOWN');
    const created = validateIngredientInput({ name: 'Flour', unit: 'lb' });
    assert.equal(created.value.allergen_status, 'UNKNOWN');
    assert.notEqual(created.value.allergen_status, 'NONE_VERIFIED');
  });

  test('an ingredient can have several allergens', () => {
    const r = validateAllergens({ allergen_status: 'LISTED', allergens: ['wheat', 'milk', 'soy'] });
    assert.equal(r.ok, true);
    assert.deepEqual(r.value.allergens, ['milk', 'wheat', 'soy']); // stable list order
  });

  test('removes duplicates and normalises case', () => {
    const r = validateAllergens({ allergen_status: 'LISTED', allergens: ['Milk', 'milk', ' EGGS '] });
    assert.deepEqual(r.value.allergens, ['milk', 'eggs']);
  });

  test('NONE_VERIFIED is explicit and carries no allergens', () => {
    assert.equal(validateAllergens({ allergen_status: 'NONE_VERIFIED', allergens: [] }).ok, true);
    rejected(validateAllergens({ allergen_status: 'NONE_VERIFIED', allergens: ['milk'] }), 'empty unless');
  });

  test('LISTED needs at least one allergen', () => {
    rejected(validateAllergens({ allergen_status: 'LISTED', allergens: [] }), 'at least one');
    rejected(validateAllergens({ allergen_status: 'LISTED' }), 'at least one');
  });

  test('UNKNOWN cannot carry allergens', () => {
    rejected(validateAllergens({ allergen_status: 'UNKNOWN', allergens: ['milk'] }), 'empty unless');
  });

  test('rejects unknown allergens, meat is not on the list, and bad shapes', () => {
    rejected(validateAllergens({ allergen_status: 'LISTED', allergens: ['pork'] }), 'unknown allergen');
    rejected(validateAllergens({ allergen_status: 'LISTED', allergens: ['lactose'] }), 'unknown allergen');
    rejected(validateAllergens({ allergen_status: 'LISTED', allergens: 'milk' }), 'array');
    rejected(validateAllergens({ allergen_status: 'LISTED', allergens: [1] }), 'unknown allergen');
    rejected(validateAllergens({ allergen_status: 'SAFE' }), 'allergen_status');
  });

  test('the allergen list is exactly the nine approved allergens', () => {
    assert.deepEqual(
      [...ALLERGEN_CODES].sort(),
      ['eggs', 'fish', 'milk', 'peanuts', 'sesame', 'shellfish', 'soy', 'tree_nuts', 'wheat'],
    );
    assert.equal(ALLERGEN_CODES.length, 9);
    assert.equal(ALLERGENS.tree_nuts, 'Tree nuts');
  });
});

describe('ingredient input — create', () => {
  test('accepts a minimal ingredient', () => {
    const r = validateIngredientInput({ name: '  All-purpose   flour ', unit: 'lbs' });
    assert.equal(r.ok, true);
    assert.equal(r.value.name, 'All-purpose flour');
    assert.equal(r.value.unit, 'lb');
    assert.equal(r.value.initial_quantity_th, 0);
  });

  test('requires a name', () => {
    for (const body of [{ unit: 'lb' }, { name: '', unit: 'lb' }, { name: '   ', unit: 'lb' }, { name: 5, unit: 'lb' }]) {
      rejected(validateIngredientInput(body), 'name is required');
    }
    rejected(validateIngredientInput({ name: 'x'.repeat(101), unit: 'lb' }), '100 characters');
  });

  test('requires a valid unit', () => {
    rejected(validateIngredientInput({ name: 'Flour' }), 'unit is required');
    rejected(validateIngredientInput({ name: 'Flour', unit: 'kg' }), 'unit must be one of');
  });

  test('validates the starting quantity', () => {
    assert.equal(validateIngredientInput({ name: 'F', unit: 'lb', initial_quantity: '12.5' }).value.initial_quantity_th, 12500);
    assert.equal(validateIngredientInput({ name: 'F', unit: 'lb', initial_quantity: '' }).value.initial_quantity_th, 0);
    rejected(validateIngredientInput({ name: 'F', unit: 'lb', initial_quantity: '-3' }), 'negative');
    rejected(validateIngredientInput({ name: 'F', unit: 'lb', initial_quantity: 'lots' }), 'initial_quantity');
    rejected(validateIngredientInput({ name: 'Eggs', unit: 'each', initial_quantity: '2.5' }), 'whole number');
  });

  test('rejects non-object bodies', () => {
    for (const body of [null, undefined, 'x', 5, []]) {
      assert.equal(validateIngredientInput(body).ok, false);
    }
  });

  test('the starting-quantity entry can carry the date the user entered it', () => {
    const base = { name: 'Flour', unit: 'lb', initial_quantity: '5' };
    assert.equal(validateIngredientInput({ ...base, occurred_on: '2026-11-16' }, { today: TODAY }).value.occurred_on, '2026-11-16');
    assert.equal(validateIngredientInput(base, { today: TODAY }).value.occurred_on, null); // server fills in today
    rejected(validateIngredientInput({ ...base, occurred_on: '2026-02-30' }, { today: TODAY }), 'valid date');
    rejected(validateIngredientInput({ ...base, occurred_on: '2026-12-25' }, { today: TODAY }), 'future');
  });
});

describe('ingredient input — update', () => {
  test('quantity cannot be edited directly', () => {
    for (const key of ['quantity_on_hand', 'quantity', 'initial_quantity', 'new_quantity']) {
      rejected(validateIngredientInput({ name: 'Flour', [key]: 5 }, { mode: 'update' }), "can't be edited directly");
    }
  });

  test('accepts partial changes and rejects empty updates', () => {
    assert.deepEqual(validateIngredientInput({ name: 'Flour 2' }, { mode: 'update' }).value, { name: 'Flour 2' });
    rejected(validateIngredientInput({}, { mode: 'update' }), 'nothing to update');
    rejected(validateIngredientInput({ name: '   ' }, { mode: 'update' }), 'name is required');
    rejected(validateIngredientInput({ unit: 'kg' }, { mode: 'update' }), 'unit must be one of');
  });

  test('allergen changes must state the status explicitly', () => {
    rejected(validateIngredientInput({ allergens: ['milk'] }, { mode: 'update' }), 'allergen_status is required');
    const r = validateIngredientInput({ allergen_status: 'LISTED', allergens: ['milk', 'eggs'] }, { mode: 'update' });
    assert.deepEqual(r.value, { allergen_status: 'LISTED', allergens: ['milk', 'eggs'] });
  });
});

describe('transaction input', () => {
  test('purchase and usage need a positive quantity', () => {
    for (const type of ['PURCHASE', 'USAGE']) {
      const ok = validateTransactionInput({ transaction_type: type, quantity: '5' }, { today: TODAY });
      assert.equal(ok.ok, true);
      assert.equal(ok.value.quantity_th, 5000);
      rejected(validateTransactionInput({ transaction_type: type, quantity: '0' }), 'greater than zero');
      rejected(validateTransactionInput({ transaction_type: type, quantity: '-2' }), 'negative');
      rejected(validateTransactionInput({ transaction_type: type, quantity: 'abc' }), 'quantity');
      rejected(validateTransactionInput({ transaction_type: type }), 'quantity is required');
    }
  });

  test('type is case-insensitive but must be one of the three types', () => {
    assert.equal(validateTransactionInput({ transaction_type: 'purchase', quantity: 1 }).ok, true);
    rejected(validateTransactionInput({ transaction_type: 'REFUND', quantity: 1 }), 'transaction_type');
    rejected(validateTransactionInput({ quantity: 1 }), 'transaction_type');
  });

  test('adjustments need the counted quantity and a reason', () => {
    const ok = validateTransactionInput({ transaction_type: 'ADJUSTMENT', new_quantity: '0', note: 'Count' });
    assert.equal(ok.ok, true);
    assert.equal(ok.value.new_quantity_th, 0);
    rejected(validateTransactionInput({ transaction_type: 'ADJUSTMENT', new_quantity: '4' }), 'note');
    rejected(validateTransactionInput({ transaction_type: 'ADJUSTMENT', new_quantity: '4', note: '   ' }), 'note');
    rejected(validateTransactionInput({ transaction_type: 'ADJUSTMENT', new_quantity: '-1', note: 'x' }), 'negative');
    rejected(validateTransactionInput({ transaction_type: 'ADJUSTMENT', note: 'x' }), 'new_quantity is required');
    rejected(validateTransactionInput({ transaction_type: 'ADJUSTMENT', quantity: '4', note: 'x' }), 'new_quantity');
    rejected(validateTransactionInput({ transaction_type: 'USAGE', new_quantity: '4' }), 'only for adjustments');
  });

  test('dates must be real YYYY-MM-DD dates and not in the future', () => {
    const base = { transaction_type: 'PURCHASE', quantity: 1 };
    assert.equal(validateTransactionInput({ ...base, occurred_on: '2026-11-01' }, { today: TODAY }).value.occurred_on, '2026-11-01');
    assert.equal(validateTransactionInput({ ...base, occurred_on: '2026-11-17' }, { today: TODAY }).ok, true); // 1 day slack
    rejected(validateTransactionInput({ ...base, occurred_on: '2026-11-18' }, { today: TODAY }), 'future');
    rejected(validateTransactionInput({ ...base, occurred_on: '2026-02-30' }, { today: TODAY }), 'valid date');
    rejected(validateTransactionInput({ ...base, occurred_on: '11/01/2026' }, { today: TODAY }), 'valid date');
    assert.equal(validateTransactionInput(base, { today: TODAY }).value.occurred_on, null); // server fills in today
  });

  test('limits note length', () => {
    rejected(validateTransactionInput({ transaction_type: 'PURCHASE', quantity: 1, note: 'x'.repeat(501) }), '500');
  });
});

describe('applying a transaction to stock', () => {
  test('a purchase increases stock', () => {
    assert.deepEqual(
      applyTransaction({ unit: 'lb', currentTh: 10000, type: 'PURCHASE', quantityTh: 2500 }),
      { ok: true, changeTh: 2500, afterTh: 12500 },
    );
  });

  test('usage decreases stock', () => {
    assert.deepEqual(
      applyTransaction({ unit: 'lb', currentTh: 10000, type: 'USAGE', quantityTh: 2500 }),
      { ok: true, changeTh: -2500, afterTh: 7500 },
    );
  });

  test('using everything leaves exactly 0 (it is not removed)', () => {
    const r = applyTransaction({ unit: 'lb', currentTh: 3000, type: 'USAGE', quantityTh: 3000 });
    assert.deepEqual(r, { ok: true, changeTh: -3000, afterTh: 0 });
  });

  test('usage can never take stock below zero', () => {
    const r = applyTransaction({ unit: 'lb', currentTh: 3000, type: 'USAGE', quantityTh: 3001 });
    assert.equal(r.ok, false);
    assert.equal(r.status, 409);
    assert.match(r.error, /only 3 lbs on hand/i);
    assert.equal(applyTransaction({ unit: 'oz', currentTh: 0, type: 'USAGE', quantityTh: 1 }).ok, false);
  });

  test('an adjustment sets the counted quantity and records the difference', () => {
    assert.deepEqual(
      applyTransaction({ unit: 'cup', currentTh: 5000, type: 'ADJUSTMENT', newQuantityTh: 3500 }),
      { ok: true, changeTh: -1500, afterTh: 3500 },
    );
    assert.deepEqual(
      applyTransaction({ unit: 'cup', currentTh: 5000, type: 'ADJUSTMENT', newQuantityTh: 0 }),
      { ok: true, changeTh: -5000, afterTh: 0 },
    );
    assert.equal(applyTransaction({ unit: 'cup', currentTh: 5000, type: 'ADJUSTMENT', newQuantityTh: 5000 }).ok, false);
  });

  test('"each" only accepts whole numbers', () => {
    assert.equal(applyTransaction({ unit: 'each', currentTh: 10000, type: 'USAGE', quantityTh: 1500 }).ok, false);
    assert.equal(applyTransaction({ unit: 'each', currentTh: 10000, type: 'PURCHASE', quantityTh: 2000 }).ok, true);
    assert.equal(applyTransaction({ unit: 'each', currentTh: 10000, type: 'ADJUSTMENT', newQuantityTh: 2500 }).ok, false);
  });

  test('decimal quantities never drift', () => {
    let stock = 0;
    for (let i = 0; i < 10; i++) {
      stock = applyTransaction({ unit: 'lb', currentTh: stock, type: 'PURCHASE', quantityTh: 100 }).afterTh; // 0.1 lb x10
    }
    assert.equal(toDbDecimal(stock), '1.000');
  });

  test('there is no unit-conversion code path: the same number in a different unit is just a number', () => {
    const lb = applyTransaction({ unit: 'lb', currentTh: 5000, type: 'USAGE', quantityTh: 2000 });
    const oz = applyTransaction({ unit: 'oz', currentTh: 5000, type: 'USAGE', quantityTh: 2000 });
    assert.equal(lb.afterTh, oz.afterTh);
  });

  test('purchases cannot exceed the column maximum', () => {
    assert.equal(applyTransaction({ unit: 'lb', currentTh: 999_999_999_000, type: 'PURCHASE', quantityTh: 1000 }).ok, false);
  });
});

describe('ids', () => {
  test('recognises UUIDs and rejects anything else (avoids database 500s)', () => {
    assert.equal(isValidUuid('3f2b8d1e-6c4a-4f1b-9a7e-0d5c2b1a9e8f'), true);
    for (const bad of ['pending-review', '123', '', null, undefined, {}, '3f2b8d1e6c4a4f1b9a7e0d5c2b1a9e8f']) {
      assert.equal(isValidUuid(bad), false);
    }
  });
});

describe('frontend/API consistency', () => {
  test('the web app lists the same units and allergens as the API', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const webFile = path.resolve(here, '../../web/src/components/inventory/inventoryConstants.js');
    const src = readFileSync(webFile, 'utf8');
    const section = (name) => src.slice(src.indexOf(`export const ${name} = [`), src.indexOf('];', src.indexOf(`export const ${name} = [`)));
    const pairs = (text) => [...text.matchAll(/code:\s*'([^']+)',\s*label:\s*'([^']+)'/g)].map(([, code, label]) => [code, label]);

    assert.deepEqual(pairs(section('UNITS')), Object.entries(UNITS));
    assert.deepEqual(pairs(section('ALLERGENS')), Object.entries(ALLERGENS));
  });
});
