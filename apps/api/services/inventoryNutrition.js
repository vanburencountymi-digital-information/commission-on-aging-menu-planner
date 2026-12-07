// Ingredient nutrition — pure rules (no database, no Express).
//
// Mirrors inventoryRules.js: everything that decides "is this nutrition input
// allowed?" and "what does the API return?" lives here so it can be unit-tested
// without a database.
//
// The one rule that matters most:
//   A missing nutrient is UNKNOWN (null). It is never silently turned into 0.
//   A real zero (the person typed 0, or USDA reported 0) stays 0.

// ---------------------------------------------------------------------------
// Allowed values (single source of truth for the API)
// ---------------------------------------------------------------------------

// Same nutrients, keys and units as nutrition_profiles and services/usda.js, so
// ingredient values and recipe values line up.
export const NUTRIENTS = Object.freeze([
  { key: 'calories_kcal',  label: 'Calories',      unit: 'kcal' },
  { key: 'protein_g',      label: 'Protein',       unit: 'g' },
  { key: 'carbohydrate_g', label: 'Carbohydrate',  unit: 'g' },
  { key: 'fat_total_g',    label: 'Total fat',     unit: 'g' },
  { key: 'sat_fat_g',      label: 'Saturated fat', unit: 'g' },
  { key: 'fiber_g',        label: 'Fiber',         unit: 'g' },
  { key: 'sodium_mg',      label: 'Sodium',        unit: 'mg' },
  { key: 'calcium_mg',     label: 'Calcium',       unit: 'mg' },
  { key: 'vitamin_d_mcg',  label: 'Vitamin D',     unit: 'mcg' },
  { key: 'vitamin_c_mg',   label: 'Vitamin C',     unit: 'mg' },
  { key: 'potassium_mg',   label: 'Potassium',     unit: 'mg' },
]);
export const NUTRIENT_KEYS = Object.freeze(NUTRIENTS.map((n) => n.key));

// What a nutrition basis can be measured in. `kind` is what later conversion
// code uses: mass and volume convert only within their own kind; moving between
// kinds needs an explicit weight (basis_weight_g) and is never guessed.
export const BASIS_UNITS = Object.freeze({
  g:       { label: 'g',       kind: 'mass' },
  oz:      { label: 'oz',      kind: 'mass' },
  lb:      { label: 'lb',      kind: 'mass' },
  ml:      { label: 'mL',      kind: 'volume' },
  l:       { label: 'L',       kind: 'volume' },
  tsp:     { label: 'tsp',     kind: 'volume' },
  tbsp:    { label: 'tbsp',    kind: 'volume' },
  cup:     { label: 'cup',     kind: 'volume' },
  each:    { label: 'each',    kind: 'count' },
  serving: { label: 'serving', kind: 'count' },
});
export const BASIS_UNIT_CODES = Object.freeze(Object.keys(BASIS_UNITS));

// Alternative spellings of the SAME unit (not conversions).
const BASIS_UNIT_ALIASES = Object.freeze({
  gram: 'g', grams: 'g',
  ounce: 'oz', ounces: 'oz',
  pound: 'lb', pounds: 'lb', lbs: 'lb',
  milliliter: 'ml', milliliters: 'ml', millilitre: 'ml', millilitres: 'ml',
  liter: 'l', liters: 'l', litre: 'l', litres: 'l',
  teaspoon: 'tsp', teaspoons: 'tsp',
  tablespoon: 'tbsp', tablespoons: 'tbsp',
  cups: 'cup',
  servings: 'serving',
});

export const NUTRITION_SOURCES = Object.freeze(['USDA', 'MANUAL']);

// Largest values the NUMERIC columns hold: NUMERIC(12,3) and NUMERIC(12,4).
const MAX_BASIS = 999_999_999;
const MAX_NUTRIENT = 99_999_999;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (error, status = 400) => ({ ok: false, status, error });
const isBlank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

/**
 * Parse a non-negative decimal (number or numeric string) with at most
 * `maxDecimals` decimal places. Rejects negatives, NaN/Infinity, exponent
 * notation and anything above `max`. Returns { ok, value: Number } or
 * { ok: false, error } where error is a fragment such as "must not be negative".
 */
export function parseDecimal(input, { maxDecimals, max }) {
  let s = input;
  if (typeof s === 'number') {
    if (!Number.isFinite(s)) return { ok: false, error: 'must be a finite number' };
    s = String(s);
  }
  if (typeof s !== 'string') return { ok: false, error: 'must be a number' };
  s = s.trim();
  if (s.startsWith('-')) return { ok: false, error: 'must not be negative' };
  const pattern = new RegExp(`^\\d+(\\.\\d{1,${maxDecimals}})?$`);
  if (!pattern.test(s)) {
    return { ok: false, error: `must be a number with at most ${maxDecimals} decimal places` };
  }
  const value = Number(s);
  if (value > max) return { ok: false, error: 'is too large' };
  return { ok: true, value };
}

export function normalizeBasisUnit(value) {
  if (typeof value !== 'string') return fail(`basis_unit must be one of: ${BASIS_UNIT_CODES.join(', ')}`);
  const lowered = value.trim().toLowerCase();
  const code = BASIS_UNIT_ALIASES[lowered] ?? lowered;
  if (!BASIS_UNIT_CODES.includes(code)) {
    return fail(`basis_unit must be one of: ${BASIS_UNIT_CODES.join(', ')}`);
  }
  return { ok: true, value: code };
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

/**
 * Validate the `nutrition` object of a create / update request:
 *   {
 *     basis_amount: 100,            // required, > 0
 *     basis_unit:   'g',            // required, one of BASIS_UNIT_CODES
 *     basis_weight_g: 240,          // optional, > 0, only for volume / count bases
 *     values: { calories_kcal: 120, protein_g: '5', fat_total_g: '' }
 *   }
 * Every nutrient is optional. Blank / null / missing means UNKNOWN and is stored
 * as null; 0 is a real zero. Unknown nutrient names are rejected.
 * Returns { ok: true, value: { basis_amount, basis_unit, basis_weight_g, values } }
 * where `values` has every nutrient key (a number, or null for unknown).
 */
export function validateNutritionInput(raw) {
  if (!isPlainObject(raw)) return fail('nutrition must be an object');

  if (isBlank(raw.basis_amount)) return fail('nutrition.basis_amount is required');
  const amount = parseDecimal(raw.basis_amount, { maxDecimals: 3, max: MAX_BASIS });
  if (!amount.ok) return fail(`nutrition.basis_amount ${amount.error}`);
  if (amount.value === 0) return fail('nutrition.basis_amount must be greater than zero');

  const unit = normalizeBasisUnit(raw.basis_unit);
  if (!unit.ok) return fail(`nutrition.${unit.error}`);

  let weight = null;
  if (!isBlank(raw.basis_weight_g)) {
    if (BASIS_UNITS[unit.value].kind === 'mass') {
      return fail('nutrition.basis_weight_g is only for volume or count bases; a weight basis already is a weight');
    }
    const w = parseDecimal(raw.basis_weight_g, { maxDecimals: 3, max: MAX_BASIS });
    if (!w.ok) return fail(`nutrition.basis_weight_g ${w.error}`);
    if (w.value === 0) return fail('nutrition.basis_weight_g must be greater than zero');
    weight = w.value;
  }

  const rawValues = raw.values === undefined || raw.values === null ? {} : raw.values;
  if (!isPlainObject(rawValues)) return fail('nutrition.values must be an object');
  for (const key of Object.keys(rawValues)) {
    if (!NUTRIENT_KEYS.includes(key)) return fail(`nutrition.values has an unknown nutrient: ${key}`);
  }

  const values = {};
  for (const key of NUTRIENT_KEYS) {
    const v = rawValues[key];
    if (isBlank(v)) {
      values[key] = null; // unknown — NOT zero
      continue;
    }
    const n = parseDecimal(v, { maxDecimals: 4, max: MAX_NUTRIENT });
    if (!n.ok) return fail(`nutrition.values.${key} ${n.error}`);
    values[key] = n.value;
  }

  return {
    ok: true,
    value: { basis_amount: amount.value, basis_unit: unit.value, basis_weight_g: weight, values },
  };
}

/** True when the validated input is identical to the nutrition already stored. */
export function sameNutrition(current, input) {
  if (!current) return false;
  if (Number(current.basis.amount) !== input.basis_amount) return false;
  if (current.basis.unit !== input.basis_unit) return false;
  if ((current.basis.weight_g ?? null) !== (input.basis_weight_g ?? null)) return false;
  return NUTRIENT_KEYS.every((k) => (current.values[k] ?? null) === (input.values[k] ?? null));
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

const NUTRITION_COLUMNS = new Set([
  'nutrition_source', 'nutrition_manually_edited',
  'usda_fdc_id', 'usda_description', 'usda_data_type', 'usda_imported_at',
  'nutrition_basis_amount', 'nutrition_basis_unit', 'nutrition_basis_weight_g',
  ...NUTRIENT_KEYS,
  'nutrition_version', 'nutrition_updated_at', 'nutrition_updated_by',
]);

const num = (v) => (v === null || v === undefined ? null : Number(v));

/**
 * Build the `nutrition` object the API returns from the flat database columns,
 * or null when no nutrition has been entered. Values that are unknown stay null
 * (never 0), and `missing` lists them so screens can say "not entered".
 */
export function nutritionFromRow(row) {
  if (!row.nutrition_source) return null;
  const values = {};
  for (const key of NUTRIENT_KEYS) values[key] = num(row[key]);
  return {
    source: row.nutrition_source,
    manually_edited: Boolean(row.nutrition_manually_edited),
    basis: {
      amount: Number(row.nutrition_basis_amount),
      unit: row.nutrition_basis_unit,
      weight_g: num(row.nutrition_basis_weight_g),
    },
    values,
    missing: NUTRIENT_KEYS.filter((k) => values[k] === null),
    version: Number(row.nutrition_version ?? 0),
    updated_at: row.nutrition_updated_at ?? null,
    usda: row.usda_fdc_id
      ? {
          fdc_id: Number(row.usda_fdc_id),
          description: row.usda_description ?? null,
          data_type: row.usda_data_type ?? null,
          imported_at: row.usda_imported_at ?? null,
        }
      : null,
  };
}

/**
 * Turn a flat ingredient row (stock columns + nutrition columns) into the API
 * shape: the original inventory fields unchanged, the raw nutrition columns
 * removed, and one `nutrition` object (or null) added.
 */
export function shapeIngredientRow(row) {
  if (!row) return row;
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    if (!NUTRITION_COLUMNS.has(key)) out[key] = value;
  }
  out.nutrition = nutritionFromRow(row);
  return out;
}

/** What a history row stores: the source, basis and values after a change. */
export function nutritionSnapshot(nutrition) {
  return {
    source: nutrition.source,
    manually_edited: nutrition.manually_edited,
    basis: nutrition.basis,
    values: nutrition.values,
    usda: nutrition.usda
      ? { fdc_id: nutrition.usda.fdc_id, description: nutrition.usda.description, data_type: nutrition.usda.data_type }
      : null,
  };
}

// ---------------------------------------------------------------------------
// USDA import
// ---------------------------------------------------------------------------

/**
 * Parse the USDA FoodData Central id sent by the client: a positive whole
 * number (digits only, as a number or a string).
 */
export function parseFdcId(value) {
  const s = typeof value === 'number' ? String(value) : value;
  if (typeof s !== 'string' || !/^\d{1,9}$/.test(s.trim())) {
    return fail('fdc_id must be a positive whole number');
  }
  const n = Number(s.trim());
  if (n < 1) return fail('fdc_id must be a positive whole number');
  return { ok: true, value: n };
}

/**
 * Turn what USDA reported for one food into a nutrition input. USDA values are
 * per 100 g. A nutrient USDA did not report stays null (unknown) — it is NOT
 * filled in with 0.
 */
export function nutritionFromUsda(usdaValues) {
  const values = {};
  for (const key of NUTRIENT_KEYS) {
    const v = usdaValues?.[key];
    // Round to the 4 decimals the column stores so what we keep is exactly what we show.
    values[key] = typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_NUTRIENT
      ? Math.round(v * 10_000) / 10_000
      : null;
  }
  return { basis_amount: 100, basis_unit: 'g', basis_weight_g: null, values };
}
