// End-to-end behaviour of the inventory flow, using the in-memory demo data
// source (apps/web/src/dev/inventoryDemoApi.js). It runs the SAME validation and
// stock rules as the real API, so it proves the flow works without a database.
// It does NOT test SQL, locking or permissions — see coa-tests/test_05_inventory.py
// for those, which need a running API and database.
//
// Run from the repo root:  node --test "apps/api/tests/*.test.js"
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createDemoInventoryApi } from '../../web/src/dev/inventoryDemoApi.js';

const fresh = () => createDemoInventoryApi({ seed: false });
const rejectsWith = async (promise, status, fragment) => {
  await assert.rejects(promise, (err) => {
    assert.equal(err.response.status, status, `status for: ${err.response.data.error}`);
    assert.match(err.response.data.error, new RegExp(fragment, 'i'));
    return true;
  });
};

describe('adding ingredients', () => {
  test('adds an ingredient with name, unit and starting quantity', async () => {
    const api = fresh();
    const flour = await api.createIngredient({ name: 'Flour', unit: 'lbs', initial_quantity: '25' });
    assert.equal(flour.name, 'Flour');
    assert.equal(flour.unit, 'lb');
    assert.equal(flour.quantity_on_hand, '25.000');
    assert.deepEqual(await api.listIngredients(), [flour]);
  });

  test('a starting quantity is recorded as a first history entry, so history adds up', async () => {
    const api = fresh();
    const flour = await api.createIngredient({ name: 'Flour', unit: 'lb', initial_quantity: '25' });
    const [first, ...rest] = await api.listTransactions({ ingredient_id: flour.id });
    assert.equal(rest.length, 0);
    assert.equal(first.transaction_type, 'ADJUSTMENT');
    assert.equal(first.note, 'Initial quantity');
    assert.equal(first.quantity_before, '0.000');
    assert.equal(first.quantity_after, '25.000');
  });

  test('the initial-quantity entry uses the date it was given, so it sorts before later entries', async () => {
    const api = fresh();
    const { id } = await api.createIngredient({ name: 'Flour', unit: 'lb', initial_quantity: '10', occurred_on: '2026-11-16' });
    await api.recordTransaction(id, { transaction_type: 'PURCHASE', quantity: '5', occurred_on: '2026-11-16' });
    const rows = await api.listTransactions({ ingredient_id: id });
    assert.deepEqual(rows.map((r) => r.note ?? r.transaction_type), ['PURCHASE', 'Initial quantity']); // newest first
    assert.equal(rows[1].occurred_on, '2026-11-16');
  });

  test('without a starting quantity, stock starts at 0 with no history', async () => {
    const api = fresh();
    const salt = await api.createIngredient({ name: 'Salt', unit: 'oz' });
    assert.equal(salt.quantity_on_hand, '0.000');
    assert.equal((await api.listTransactions({})).length, 0);
  });

  test('supports every approved unit', async () => {
    const api = fresh();
    for (const unit of ['lb', 'oz', 'cup', 'gal', 'each']) {
      const row = await api.createIngredient({ name: `Thing in ${unit}`, unit });
      assert.equal(row.unit, unit);
    }
  });

  test('rejects missing name, bad unit, negative or non-numeric starting quantity', async () => {
    const api = fresh();
    await rejectsWith(api.createIngredient({ unit: 'lb' }), 400, 'name is required');
    await rejectsWith(api.createIngredient({ name: 'X', unit: 'kg' }), 400, 'unit must be one of');
    await rejectsWith(api.createIngredient({ name: 'X', unit: 'lb', initial_quantity: '-5' }), 400, 'negative');
    await rejectsWith(api.createIngredient({ name: 'X', unit: 'lb', initial_quantity: 'a lot' }), 400, 'initial_quantity');
    assert.equal((await api.listIngredients()).length, 0);
  });

  test('blocks duplicate active names (case-insensitive)', async () => {
    const api = fresh();
    await api.createIngredient({ name: 'Flour', unit: 'lb' });
    await rejectsWith(api.createIngredient({ name: '  flour ', unit: 'lb' }), 409, 'already exists');
  });
});

describe('editing ingredients', () => {
  test('edits the name and allergens', async () => {
    const api = fresh();
    const { id } = await api.createIngredient({ name: 'Flour', unit: 'lb' });
    const edited = await api.updateIngredient(id, {
      name: 'Whole wheat flour', allergen_status: 'LISTED', allergens: ['wheat'],
    });
    assert.equal(edited.name, 'Whole wheat flour');
    assert.deepEqual(edited.allergens, ['wheat']);
  });

  test('quantity cannot be changed through an edit', async () => {
    const api = fresh();
    const { id } = await api.createIngredient({ name: 'Flour', unit: 'lb', initial_quantity: '10' });
    await rejectsWith(api.updateIngredient(id, { quantity_on_hand: '999' }), 400, "can't be edited directly");
    assert.equal((await api.listIngredients())[0].quantity_on_hand, '10.000');
  });

  test('the unit can be changed before any stock is recorded, then locks', async () => {
    const api = fresh();
    const { id } = await api.createIngredient({ name: 'Milk', unit: 'cup' });
    assert.equal((await api.updateIngredient(id, { unit: 'gal' })).unit, 'gal');
    await api.recordTransaction(id, { transaction_type: 'PURCHASE', quantity: '2' });
    await rejectsWith(api.updateIngredient(id, { unit: 'cup' }), 409, "can't be changed once stock");
    // Re-sending the same unit is fine.
    assert.equal((await api.updateIngredient(id, { unit: 'gal' })).unit, 'gal');
  });

  test('cannot rename onto another active ingredient', async () => {
    const api = fresh();
    await api.createIngredient({ name: 'Flour', unit: 'lb' });
    const { id } = await api.createIngredient({ name: 'Sugar', unit: 'lb' });
    await rejectsWith(api.updateIngredient(id, { name: 'FLOUR' }), 409, 'already exists');
  });

  test('unknown or removed ingredients give a 404', async () => {
    const api = fresh();
    await rejectsWith(api.updateIngredient('nope', { name: 'X' }), 404, 'not found');
  });
});

describe('removing ingredients', () => {
  test('removed ingredients leave the list but their history is kept', async () => {
    const api = fresh();
    const { id } = await api.createIngredient({ name: 'Peaches', unit: 'each', initial_quantity: '12' });
    await api.recordTransaction(id, { transaction_type: 'USAGE', quantity: '2', note: 'Fruit cups' });

    await api.removeIngredient(id);
    assert.deepEqual(await api.listIngredients(), []);

    const history = await api.listTransactions({});
    assert.equal(history.length, 2);
    assert.ok(history.every((t) => t.ingredient_archived === true && t.ingredient_name === 'Peaches'));
  });

  test('a removed ingredient cannot be changed, and its name can be reused', async () => {
    const api = fresh();
    const { id } = await api.createIngredient({ name: 'Peaches', unit: 'each' });
    await api.removeIngredient(id);
    await rejectsWith(api.recordTransaction(id, { transaction_type: 'PURCHASE', quantity: '1' }), 404, 'not found');
    await rejectsWith(api.removeIngredient(id), 404, 'not found');
    const again = await api.createIngredient({ name: 'Peaches', unit: 'each' });
    assert.notEqual(again.id, id);
  });
});

describe('purchases and usage', () => {
  test('a purchase increases the quantity and is recorded with date, amount and type', async () => {
    const api = fresh();
    const { id } = await api.createIngredient({ name: 'Flour', unit: 'lb', initial_quantity: '10' });
    const { transaction, ingredient } = await api.recordTransaction(id, {
      transaction_type: 'PURCHASE', quantity: '5.5', occurred_on: '2026-11-10', note: 'Delivery',
    });
    assert.equal(ingredient.quantity_on_hand, '15.500');
    assert.equal(transaction.transaction_type, 'PURCHASE');
    assert.equal(transaction.quantity_change, '5.500');
    assert.equal(transaction.quantity_before, '10.000');
    assert.equal(transaction.quantity_after, '15.500');
    assert.equal(transaction.occurred_on, '2026-11-10');
    assert.equal(transaction.note, 'Delivery');
  });

  test('usage decreases the quantity and is recorded as a negative change', async () => {
    const api = fresh();
    const { id } = await api.createIngredient({ name: 'Flour', unit: 'lb', initial_quantity: '10' });
    const { transaction, ingredient } = await api.recordTransaction(id, { transaction_type: 'USAGE', quantity: '4' });
    assert.equal(ingredient.quantity_on_hand, '6.000');
    assert.equal(transaction.quantity_change, '-4.000');
  });

  test('usage cannot reduce stock below zero, and nothing is recorded when refused', async () => {
    const api = fresh();
    const { id } = await api.createIngredient({ name: 'Flour', unit: 'lb', initial_quantity: '3' });
    await rejectsWith(api.recordTransaction(id, { transaction_type: 'USAGE', quantity: '5' }), 409, 'only 3 lbs on hand');
    assert.equal((await api.listIngredients())[0].quantity_on_hand, '3.000');
    assert.equal((await api.listTransactions({ ingredient_id: id })).length, 1); // only the initial quantity
  });

  test('using everything leaves the ingredient listed with 0 on hand (not removed)', async () => {
    const api = fresh();
    const { id } = await api.createIngredient({ name: 'Rice', unit: 'lb', initial_quantity: '8' });
    await api.recordTransaction(id, { transaction_type: 'USAGE', quantity: '8' });
    const list = await api.listIngredients();
    assert.equal(list.length, 1);
    assert.equal(list[0].name, 'Rice');
    assert.equal(list[0].quantity_on_hand, '0.000');
    // ...and it can be restocked afterwards.
    await api.recordTransaction(id, { transaction_type: 'PURCHASE', quantity: '20' });
    assert.equal((await api.listIngredients())[0].quantity_on_hand, '20.000');
  });

  test('rejects zero, negative, non-numeric and too-precise quantities', async () => {
    const api = fresh();
    const { id } = await api.createIngredient({ name: 'Flour', unit: 'lb', initial_quantity: '10' });
    for (const type of ['PURCHASE', 'USAGE']) {
      for (const [quantity, fragment] of [['0', 'greater than zero'], ['-1', 'negative'], ['abc', 'quantity'], ['1.2345', 'decimal'], ['', 'quantity']]) {
        await rejectsWith(api.recordTransaction(id, { transaction_type: type, quantity }), 400, fragment);
      }
    }
    assert.equal((await api.listIngredients())[0].quantity_on_hand, '10.000');
  });

  test('"each" ingredients only take whole numbers', async () => {
    const api = fresh();
    const { id } = await api.createIngredient({ name: 'Eggs', unit: 'each', initial_quantity: '12' });
    await rejectsWith(api.recordTransaction(id, { transaction_type: 'USAGE', quantity: '1.5' }), 400, 'whole number');
  });

  test('future dates are rejected', async () => {
    const api = fresh();
    const { id } = await api.createIngredient({ name: 'Flour', unit: 'lb' });
    await rejectsWith(api.recordTransaction(id, { transaction_type: 'PURCHASE', quantity: '1', occurred_on: '2999-01-01' }), 400, 'future');
  });
});

describe('adjustments', () => {
  test('set the counted quantity and record the difference with a reason', async () => {
    const api = fresh();
    const { id } = await api.createIngredient({ name: 'Salt', unit: 'oz', initial_quantity: '64' });
    const { transaction, ingredient } = await api.recordTransaction(id, {
      transaction_type: 'ADJUSTMENT', new_quantity: '60', note: 'Monthly count',
    });
    assert.equal(ingredient.quantity_on_hand, '60.000');
    assert.equal(transaction.quantity_change, '-4.000');
    assert.equal(transaction.transaction_type, 'ADJUSTMENT');
  });

  test('can raise stock, can set it to 0, and need a reason', async () => {
    const api = fresh();
    const { id } = await api.createIngredient({ name: 'Salt', unit: 'oz', initial_quantity: '10' });
    assert.equal((await api.recordTransaction(id, { transaction_type: 'ADJUSTMENT', new_quantity: '12', note: 'Found more' })).ingredient.quantity_on_hand, '12.000');
    assert.equal((await api.recordTransaction(id, { transaction_type: 'ADJUSTMENT', new_quantity: '0', note: 'Spoiled' })).ingredient.quantity_on_hand, '0.000');
    await rejectsWith(api.recordTransaction(id, { transaction_type: 'ADJUSTMENT', new_quantity: '5' }), 400, 'note');
    await rejectsWith(api.recordTransaction(id, { transaction_type: 'ADJUSTMENT', new_quantity: '-5', note: 'x' }), 400, 'negative');
    await rejectsWith(api.recordTransaction(id, { transaction_type: 'ADJUSTMENT', new_quantity: '0', note: 'same' }), 400, 'nothing to adjust');
  });
});

describe('transaction history', () => {
  test('lists transactions newest first with dates, quantities and types', async () => {
    const api = fresh();
    const { id } = await api.createIngredient({ name: 'Flour', unit: 'lb' });
    await api.recordTransaction(id, { transaction_type: 'PURCHASE', quantity: '20', occurred_on: '2026-11-01' });
    await api.recordTransaction(id, { transaction_type: 'USAGE', quantity: '5', occurred_on: '2026-11-05' });
    await api.recordTransaction(id, { transaction_type: 'ADJUSTMENT', new_quantity: '14', note: 'Count', occurred_on: '2026-11-05' });

    const rows = await api.listTransactions({});
    assert.deepEqual(rows.map((r) => r.transaction_type), ['ADJUSTMENT', 'USAGE', 'PURCHASE']);
    assert.deepEqual(rows.map((r) => r.occurred_on), ['2026-11-05', '2026-11-05', '2026-11-01']);
    assert.deepEqual(rows.map((r) => r.quantity_change), ['-1.000', '-5.000', '20.000']);
  });

  test('the history always adds up to the quantity on hand', async () => {
    const api = fresh();
    const { id } = await api.createIngredient({ name: 'Flour', unit: 'lb', initial_quantity: '10.25' });
    await api.recordTransaction(id, { transaction_type: 'PURCHASE', quantity: '7.5' });
    await api.recordTransaction(id, { transaction_type: 'USAGE', quantity: '3.125' });
    await api.recordTransaction(id, { transaction_type: 'ADJUSTMENT', new_quantity: '9', note: 'Count' });
    await api.recordTransaction(id, { transaction_type: 'USAGE', quantity: '9' });

    const rows = await api.listTransactions({ ingredient_id: id });
    const totalMilli = rows.reduce((sum, r) => sum + Math.round(Number(r.quantity_change) * 1000), 0);
    const [ingredient] = await api.listIngredients();
    assert.equal(totalMilli, Math.round(Number(ingredient.quantity_on_hand) * 1000));
    // each row's before/after chain is consistent
    for (const r of rows) {
      assert.equal(Math.round((Number(r.quantity_before) + Number(r.quantity_change)) * 1000), Math.round(Number(r.quantity_after) * 1000));
    }
  });

  test('can be filtered by ingredient', async () => {
    const api = fresh();
    const a = await api.createIngredient({ name: 'A', unit: 'lb', initial_quantity: '1' });
    await api.createIngredient({ name: 'B', unit: 'lb', initial_quantity: '1' });
    const rows = await api.listTransactions({ ingredient_id: a.id });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].ingredient_name, 'A');
  });
});

describe('allergen tracking', () => {
  test('ingredients without allergen info are UNKNOWN, never allergen-free', async () => {
    const api = fresh();
    const row = await api.createIngredient({ name: 'Mystery sauce', unit: 'gal' });
    assert.equal(row.allergen_status, 'UNKNOWN');
    assert.deepEqual(row.allergens, []);
  });

  test('supports several allergens on one ingredient', async () => {
    const api = fresh();
    const row = await api.createIngredient({
      name: 'Granola bar', unit: 'each', allergen_status: 'LISTED', allergens: ['peanuts', 'tree_nuts', 'soy', 'wheat'],
    });
    assert.deepEqual(row.allergens, ['tree_nuts', 'peanuts', 'wheat', 'soy']);
    assert.equal(row.allergen_status, 'LISTED');
  });

  test('"no known allergens" must be chosen explicitly, and can be changed later', async () => {
    const api = fresh();
    const row = await api.createIngredient({ name: 'Rice', unit: 'lb', allergen_status: 'NONE_VERIFIED' });
    assert.equal(row.allergen_status, 'NONE_VERIFIED');
    const edited = await api.updateIngredient(row.id, { allergen_status: 'LISTED', allergens: ['sesame'] });
    assert.deepEqual(edited.allergens, ['sesame']);
    const reset = await api.updateIngredient(row.id, { allergen_status: 'UNKNOWN', allergens: [] });
    assert.equal(reset.allergen_status, 'UNKNOWN');
  });

  test('rejects contradictory or invalid allergen data', async () => {
    const api = fresh();
    await rejectsWith(api.createIngredient({ name: 'A', unit: 'lb', allergen_status: 'LISTED', allergens: [] }), 400, 'at least one');
    await rejectsWith(api.createIngredient({ name: 'B', unit: 'lb', allergen_status: 'NONE_VERIFIED', allergens: ['milk'] }), 400, 'empty unless');
    await rejectsWith(api.createIngredient({ name: 'C', unit: 'lb', allergen_status: 'LISTED', allergens: ['pork'] }), 400, 'unknown allergen');
  });
});

describe('sample data', () => {
  test('the seeded demo data is internally consistent and includes an out-of-stock and an unknown-allergen item', async () => {
    const api = createDemoInventoryApi();
    const list = await api.listIngredients();
    assert.ok(list.length >= 8);
    assert.ok(list.some((i) => Number(i.quantity_on_hand) === 0), 'has an out-of-stock ingredient');
    assert.ok(list.some((i) => i.allergen_status === 'UNKNOWN'), 'has an ingredient with unknown allergens');
    assert.ok(list.some((i) => i.allergen_status === 'NONE_VERIFIED'));
    assert.ok(list.some((i) => i.allergens.length > 1 || i.allergen_status === 'LISTED'));

    for (const ing of list) {
      const rows = await api.listTransactions({ ingredient_id: ing.id });
      const sum = rows.reduce((s, r) => s + Math.round(Number(r.quantity_change) * 1000), 0);
      assert.equal(sum, Math.round(Number(ing.quantity_on_hand) * 1000), `${ing.name}: history should add up`);
    }
  });
});
