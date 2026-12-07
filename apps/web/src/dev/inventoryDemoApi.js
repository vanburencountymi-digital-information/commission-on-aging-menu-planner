// DEV-ONLY demo data source for the Inventory page.
//
// A small in-memory stand-in for `inventoryApi` (src/lib/api.js) so the page can
// be tried without a database or login. It is NOT persistent: everything lives in
// this object and disappears on refresh. It returns the same shapes as the real
// API and reuses the API's own rules module, so validation and stock maths behave
// the same way.
//
// IMPORTANT: this file imports from apps/api, so production code must never
// import it. Only the dev preview (inventory-preview.html) and tests use it, and
// neither is part of `npm run build` (the Docker image copies only apps/web).

import {
  toDbDecimal,
  validateIngredientInput,
  validateTransactionInput,
  applyTransaction,
} from '../../../api/services/inventoryRules.js';
import {
  NUTRIENT_KEYS,
  sameNutrition,
  nutritionSnapshot,
  nutritionFromUsda,
  parseFdcId,
} from '../../../api/services/inventoryNutrition.js';

// A small, clearly fake USDA catalog for the preview. The ids are demo ids, the
// descriptions say "(demo sample)" and the numbers are illustrative only — they
// are NOT real USDA data. Some nutrients are left out on purpose, to show that a
// nutrient USDA does not report stays "not entered" rather than becoming 0.
const DEMO_USDA = [
  { fdcId: 900001, description: 'Wheat flour, white, all-purpose (demo sample)', dataType: 'SR Legacy',
    n: { calories_kcal: 364, protein_g: 10.3, carbohydrate_g: 76.3, fat_total_g: 1, fiber_g: 2.7, sodium_mg: 2, calcium_mg: 15 } },
  { fdcId: 900002, description: 'Milk, whole (demo sample)', dataType: 'SR Legacy',
    n: { calories_kcal: 61, protein_g: 3.2, carbohydrate_g: 4.8, fat_total_g: 3.3, sat_fat_g: 1.9, sodium_mg: 43, calcium_mg: 113, vitamin_d_mcg: 1.3, potassium_mg: 132 } },
  { fdcId: 900003, description: 'Rice, white, long-grain, raw (demo sample)', dataType: 'Foundation',
    n: { calories_kcal: 365, protein_g: 7.1, carbohydrate_g: 80, fat_total_g: 0.7, fiber_g: 1.3, sodium_mg: 5 } },
  { fdcId: 900004, description: 'Butter, salted (demo sample)', dataType: 'SR Legacy',
    n: { calories_kcal: 717, protein_g: 0.9, carbohydrate_g: 0.1, fat_total_g: 81, sat_fat_g: 51, sodium_mg: 643 } },
  { fdcId: 900005, description: 'Flour, whole wheat, brand sample (demo sample)', dataType: 'Branded', brandOwner: 'Demo Mills',
    n: { calories_kcal: 333, protein_g: 13, carbohydrate_g: 72, fat_total_g: 2.5, fiber_g: 10 } },
];

function httpError(status, error) {
  // Same shape the app reads from a failed axios request: err.response.data.error
  const err = new Error(error);
  err.response = { status, data: { error } };
  return err;
}

const isoDay = (d) => d.toISOString().slice(0, 10);
const daysAgo = (n) => isoDay(new Date(Date.now() - n * 86_400_000));
const normName = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();

export function createDemoInventoryApi({ seed = true } = {}) {
  let counter = 0;
  const nextId = (prefix) => `${prefix}-${++counter}`;
  const ingredients = new Map(); // id -> record (active or archived)
  const transactions = [];       // every transaction, in the order recorded

  const hasHistory = (id) => transactions.some((t) => t.ingredient_id === id);
  const activeNameTaken = (name, exceptId) =>
    [...ingredients.values()].some((r) => r.is_active && r.id !== exceptId && normName(r.name) === normName(name));

  const toRow = (r) => ({
    id: r.id,
    name: r.name,
    unit: r.unit,
    quantity_on_hand: toDbDecimal(r.qtyTh),
    allergen_status: r.allergen_status,
    allergens: [...r.allergens],
    created_at: r.created_at,
    updated_at: r.updated_at,
    has_history: hasHistory(r.id),
    nutrition: r.nutrition ? structuredClone(r.nutrition) : null,
  });

  const findActive = (id) => {
    const r = ingredients.get(id);
    if (!r || !r.is_active) throw httpError(404, 'Ingredient not found');
    return r;
  };

  // Same behaviour as writeNutrition in routes/inventory.js: bump the version,
  // keep the USDA details, and append one history row that is never changed.
  function writeNutrition(r, n, { source, manuallyEdited, usda = null, changeType }) {
    const now = new Date().toISOString();
    const values = { ...n.values };
    const version = (r.nutrition?.version ?? 0) + 1;
    r.nutrition = {
      source,
      manually_edited: manuallyEdited,
      basis: { amount: n.basis_amount, unit: n.basis_unit, weight_g: n.basis_weight_g },
      values,
      missing: NUTRIENT_KEYS.filter((k) => values[k] === null),
      version,
      updated_at: now,
      usda: usda
        ? { fdc_id: usda.fdcId, description: usda.description, data_type: usda.dataType, imported_at: now }
        : (r.nutrition?.usda ?? null),
    };
    r.nutritionHistory.push({
      id: nextId('nh'),
      version,
      change_type: changeType,
      snapshot: structuredClone(nutritionSnapshot(r.nutrition)),
      changed_at: now,
      changed_by_name: 'Demo user',
    });
    r.updated_at = now;
  }

  function appendTransaction(r, { type, changeTh, afterTh, note, occurredOn }) {
    const row = {
      id: nextId('tx'),
      ingredient_id: r.id,
      transaction_type: type,
      quantity_change: toDbDecimal(changeTh),
      quantity_before: toDbDecimal(r.qtyTh),
      quantity_after: toDbDecimal(afterTh),
      note: note ?? null,
      occurred_on: occurredOn ?? isoDay(new Date()),
      created_at: new Date().toISOString(),
      created_by_name: 'Demo user',
      _seq: counter,
    };
    transactions.push(row);
    r.qtyTh = afterTh;
    r.updated_at = row.created_at;
    return row;
  }

  // ----- core operations (synchronous; the public API below wraps them) -----

  function createIngredient(body, { occurredOn } = {}) {
    const parsed = validateIngredientInput(body, { mode: 'create', today: isoDay(new Date()) });
    if (!parsed.ok) throw httpError(parsed.status, parsed.error);
    const v = parsed.value;
    if (activeNameTaken(v.name)) throw httpError(409, 'An active ingredient with that name already exists');

    const now = new Date().toISOString();
    const rec = {
      id: nextId('ing'),
      name: v.name,
      unit: v.unit,
      qtyTh: 0,
      allergen_status: v.allergen_status,
      allergens: v.allergens,
      is_active: true,
      nutrition: null,
      nutritionHistory: [],
      created_at: now,
      updated_at: now,
    };
    ingredients.set(rec.id, rec);
    if (v.nutrition) writeNutrition(rec, v.nutrition, { source: 'MANUAL', manuallyEdited: false, changeType: 'CREATED' });
    if (v.initial_quantity_th > 0) {
      appendTransaction(rec, {
        type: 'ADJUSTMENT',
        changeTh: v.initial_quantity_th,
        afterTh: v.initial_quantity_th,
        note: 'Initial quantity',
        occurredOn: occurredOn ?? v.occurred_on,
      });
    }
    return toRow(rec);
  }

  function updateIngredient(id, body) {
    const rec = findActive(id);
    const parsed = validateIngredientInput(body, { mode: 'update' });
    if (!parsed.ok) throw httpError(parsed.status, parsed.error);
    const v = parsed.value;

    if (v.name !== undefined && activeNameTaken(v.name, id)) {
      throw httpError(409, 'An active ingredient with that name already exists');
    }
    if (v.unit !== undefined && v.unit !== rec.unit && hasHistory(id)) {
      throw httpError(
        409,
        "The unit can't be changed once stock has been recorded. Remove this ingredient and add a new one with the correct unit."
      );
    }
    if (v.name !== undefined) rec.name = v.name;
    if (v.unit !== undefined) rec.unit = v.unit;
    if (v.allergen_status !== undefined) {
      rec.allergen_status = v.allergen_status;
      rec.allergens = v.allergens;
    }
    rec.updated_at = new Date().toISOString();
    if (v.nutrition && !sameNutrition(rec.nutrition, v.nutrition)) {
      writeNutrition(rec, v.nutrition, {
        source: rec.nutrition?.source ?? 'MANUAL',
        // Changing numbers that came from USDA makes them "edited".
        manuallyEdited: rec.nutrition?.source === 'USDA',
        changeType: rec.nutrition ? 'EDITED' : 'CREATED',
      });
    }
    return toRow(rec);
  }

  function restoreIngredient(id) {
    const rec = ingredients.get(id);
    if (!rec || rec.is_active) throw httpError(404, 'Archived ingredient not found');
    if (activeNameTaken(rec.name, id)) {
      throw httpError(409, "Can't restore: an active ingredient with that name already exists. Rename or remove that one first.");
    }
    rec.is_active = true;
    rec.updated_at = new Date().toISOString();
    return toRow(rec);
  }

  const usdaOwner = (fdcId) => [...ingredients.values()].find((r) => r.nutrition?.usda?.fdc_id === fdcId);

  function usdaSearch(q, { includeBranded = false } = {}) {
    const term = String(q ?? '').trim().toLowerCase();
    if (!term) throw httpError(400, 'q is required');
    return DEMO_USDA
      .filter((f) => (includeBranded || f.dataType !== 'Branded') && f.description.toLowerCase().includes(term))
      .map(({ n, ...f }) => {
        const hit = usdaOwner(f.fdcId);
        return {
          fdcId: f.fdcId,
          description: f.description,
          dataType: f.dataType,
          brandOwner: f.brandOwner ?? null,
          already_imported: hit ? { id: hit.id, name: hit.name, archived: !hit.is_active } : null,
        };
      });
  }

  function usdaImport(body) {
    const fdc = parseFdcId(body?.fdc_id);
    if (!fdc.ok) throw httpError(fdc.status, fdc.error);
    const dup = usdaOwner(fdc.value);
    if (dup) {
      const err = httpError(
        409,
        dup.is_active
          ? `"${dup.name}" is already in the inventory`
          : `"${dup.name}" was imported before and is archived. Restore it instead.`
      );
      err.response.data.existing_id = dup.id;
      err.response.data.archived = !dup.is_active;
      throw err;
    }
    const food = DEMO_USDA.find((f) => f.fdcId === fdc.value);
    if (!food) throw httpError(404, 'That food was not found in USDA FoodData Central');

    // Like the real route: any client-sent nutrition is ignored; the name defaults to the USDA description.
    const { fdc_id: _f, nutrition: _n, ...rest } = body;
    const name = typeof rest.name === 'string' && rest.name.trim() ? rest.name : food.description;
    const parsed = validateIngredientInput({ ...rest, name }, { mode: 'create', today: isoDay(new Date()) });
    if (!parsed.ok) throw httpError(parsed.status, parsed.error);
    if (activeNameTaken(parsed.value.name)) throw httpError(409, 'An active ingredient with that name already exists');

    const row = createIngredient({ ...rest, name });
    const rec = ingredients.get(row.id);
    writeNutrition(rec, nutritionFromUsda(food.n), {
      source: 'USDA',
      manuallyEdited: false,
      usda: { fdcId: food.fdcId, description: food.description, dataType: food.dataType },
      changeType: 'IMPORTED',
    });
    return toRow(rec);
  }

  function nutritionHistory(id) {
    const rec = ingredients.get(id);
    if (!rec) throw httpError(404, 'Ingredient not found');
    return [...rec.nutritionHistory].sort((a, b) => b.version - a.version).map((h) => structuredClone(h));
  }

  function removeIngredient(id) {
    const rec = findActive(id);
    rec.is_active = false; // archived: history is kept
    rec.updated_at = new Date().toISOString();
  }

  function recordTransaction(id, body) {
    const rec = findActive(id);
    const parsed = validateTransactionInput(body, { today: isoDay(new Date()) });
    if (!parsed.ok) throw httpError(parsed.status, parsed.error);
    const v = parsed.value;

    const outcome = applyTransaction({
      unit: rec.unit,
      currentTh: rec.qtyTh,
      type: v.transaction_type,
      quantityTh: v.quantity_th,
      newQuantityTh: v.new_quantity_th,
    });
    if (!outcome.ok) throw httpError(outcome.status, outcome.error);

    const row = appendTransaction(rec, {
      type: v.transaction_type,
      changeTh: outcome.changeTh,
      afterTh: outcome.afterTh,
      note: v.note,
      occurredOn: v.occurred_on,
    });
    const { _seq, ...transaction } = row;
    return { transaction, ingredient: toRow(rec) };
  }

  function listTransactions({ ingredient_id: ingredientId, limit } = {}) {
    const max = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 500);
    return transactions
      .filter((t) => !ingredientId || t.ingredient_id === ingredientId)
      .sort((a, b) => (a.occurred_on === b.occurred_on ? b._seq - a._seq : a.occurred_on < b.occurred_on ? 1 : -1))
      .slice(0, max)
      .map(({ _seq, ...t }) => {
        const r = ingredients.get(t.ingredient_id);
        return { ...t, ingredient_name: r.name, ingredient_unit: r.unit, ingredient_archived: !r.is_active };
      });
  }

  // ----- sample data (built through the same operations, so it always adds up) -----

  if (seed) {
    // History entries are listed oldest first, all more recent than the starting stock.
    const sample = (body, history = []) => {
      const row = createIngredient(body, { occurredOn: daysAgo(14) });
      for (const h of history) {
        const payload = h.type === 'ADJUSTMENT'
          ? { transaction_type: 'ADJUSTMENT', new_quantity: h.qty, note: h.note, occurred_on: daysAgo(h.daysAgo) }
          : { transaction_type: h.type, quantity: h.qty, note: h.note, occurred_on: daysAgo(h.daysAgo) };
        recordTransaction(row.id, payload);
      }
    };

    sample({ name: 'All-purpose flour', unit: 'lb', initial_quantity: '50', allergen_status: 'LISTED', allergens: ['wheat'],
      // Entered by hand: some values unknown on purpose (blank, not zero).
      nutrition: { basis_amount: 100, basis_unit: 'g', values: { calories_kcal: 364, protein_g: 10.3, carbohydrate_g: 76.3, fat_total_g: 1, sodium_mg: 2 } } }, [
      { type: 'USAGE', qty: '12', daysAgo: 10, note: 'Weekly baking' },
      { type: 'PURCHASE', qty: '25', daysAgo: 6, note: 'Weekly delivery' },
      { type: 'USAGE', qty: '8', daysAgo: 2, note: 'Muffins' },
    ]);
    sample({ name: 'Whole milk', unit: 'gal', initial_quantity: '10', allergen_status: 'LISTED', allergens: ['milk'],
      // Volume basis with a stated weight, so weight <-> volume conversion is possible later.
      nutrition: { basis_amount: 1, basis_unit: 'cup', basis_weight_g: 244, values: { calories_kcal: 149, protein_g: 7.7, carbohydrate_g: 11.7, fat_total_g: 8, sat_fat_g: 4.6, sodium_mg: 105, calcium_mg: 276, vitamin_d_mcg: 3.2, potassium_mg: 322, fiber_g: 0, vitamin_c_mg: 0 } } }, [
      { type: 'USAGE', qty: '4', daysAgo: 5, note: 'Breakfast service' },
      { type: 'PURCHASE', qty: '6', daysAgo: 3, note: 'Delivery' },
      { type: 'USAGE', qty: '3', daysAgo: 1 },
    ]);
    sample({ name: 'Large eggs', unit: 'each', initial_quantity: '180', allergen_status: 'LISTED', allergens: ['eggs'],
      nutrition: { basis_amount: 1, basis_unit: 'each', basis_weight_g: 50, values: { calories_kcal: 72, protein_g: 6.3, fat_total_g: 4.8 } } }, [
      { type: 'USAGE', qty: '60', daysAgo: 4, note: 'Egg salad' },
    ]);
    sample({ name: 'Creamy peanut butter', unit: 'lb', initial_quantity: '8', allergen_status: 'LISTED', allergens: ['peanuts'] });
    sample({ name: 'Frozen fish fillets', unit: 'lb', initial_quantity: '30', allergen_status: 'LISTED', allergens: ['fish'] }, [
      { type: 'USAGE', qty: '10', daysAgo: 3, note: 'Friday fish' },
    ]);
    sample({ name: 'Shredded cheddar', unit: 'lb', initial_quantity: '6', allergen_status: 'LISTED', allergens: ['milk'] });
    // Used up completely: stays in the list as "Out of stock" instead of disappearing.
    sample({ name: 'Long-grain rice', unit: 'lb', initial_quantity: '20', allergen_status: 'NONE_VERIFIED' }, [
      { type: 'USAGE', qty: '12', daysAgo: 7, note: 'Rice pilaf' },
      { type: 'USAGE', qty: '8', daysAgo: 1, note: 'Used the rest' },
    ]);
    sample({ name: 'Table salt', unit: 'oz', initial_quantity: '64', allergen_status: 'NONE_VERIFIED' }, [
      { type: 'ADJUSTMENT', qty: '60', daysAgo: 2, note: 'Monthly count' },
    ]);
    // Allergen information not entered yet: shown as "not specified", never as allergen-free.
    sample({ name: 'Canned peaches', unit: 'each', initial_quantity: '48' }, [
      { type: 'USAGE', qty: '6', daysAgo: 3, note: 'Fruit cups' },
    ]);
    sample({ name: 'Chicken breast', unit: 'lb', initial_quantity: '40' }, [
      { type: 'USAGE', qty: '15', daysAgo: 2, note: 'Chicken salad' },
    ]);
    sample({ name: 'Vegetable oil', unit: 'gal', initial_quantity: '5' });

    // One ingredient imported from the demo USDA catalog (allergens stay "not specified"),
    // edited once so the "USDA (edited)" label and the history have something to show.
    const butter = usdaImport({ fdc_id: 900004, name: 'Salted butter', unit: 'lb', initial_quantity: '10', occurred_on: daysAgo(14) });
    updateIngredient(butter.id, {
      nutrition: { basis_amount: 100, basis_unit: 'g', values: { calories_kcal: 717, protein_g: 0.9, carbohydrate_g: 0.1, fat_total_g: 81, sat_fat_g: 51, sodium_mg: 700 } },
    });
    // An archived ingredient, to try "Restore".
    const old = createIngredient({ name: 'Old brand shortening', unit: 'lb' });
    removeIngredient(old.id);
  }

  // ----- same method names and result shapes as inventoryApi in src/lib/api.js -----
  return {
    listIngredients: async ({ archived = false } = {}) =>
      [...ingredients.values()]
        .filter((r) => (archived ? !r.is_active : r.is_active))
        .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
        .map(toRow),
    createIngredient: async (data) => createIngredient(data),
    updateIngredient: async (id, data) => updateIngredient(id, data),
    removeIngredient: async (id) => { removeIngredient(id); },
    recordTransaction: async (id, data) => recordTransaction(id, data),
    listTransactions: async (params) => listTransactions(params),
    restoreIngredient: async (id) => restoreIngredient(id),
    listNutritionHistory: async (id) => nutritionHistory(id),
    usdaSearch: async (q, opts) => usdaSearch(q, opts),
    usdaImport: async (data) => usdaImport(data),
  };
}
