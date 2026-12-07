import { format } from 'date-fns';

// Shared constants and small helpers for the Inventory page.
//
// The unit and allergen lists mirror apps/api/services/inventoryRules.js (the
// API is the source of truth and re-validates everything). A test in
// apps/api/tests checks that the two lists never drift apart.

export const UNITS = [
  { code: 'lb',   label: 'lbs' },
  { code: 'oz',   label: 'oz' },
  { code: 'cup',  label: 'cups' },
  { code: 'gal',  label: 'gallons' },
  { code: 'each', label: 'each' },
];
export const UNIT_LABELS = Object.fromEntries(UNITS.map((u) => [u.code, u.label]));
export const unitLabel = (code) => UNIT_LABELS[code] ?? code;

export const ALLERGENS = [
  { code: 'milk',      label: 'Milk' },
  { code: 'eggs',      label: 'Eggs' },
  { code: 'fish',      label: 'Fish' },
  { code: 'shellfish', label: 'Shellfish' },
  { code: 'tree_nuts', label: 'Tree nuts' },
  { code: 'peanuts',   label: 'Peanuts' },
  { code: 'wheat',     label: 'Wheat' },
  { code: 'soy',       label: 'Soy' },
  { code: 'sesame',    label: 'Sesame' },
];
export const ALLERGEN_LABELS = Object.fromEntries(ALLERGENS.map((a) => [a.code, a.label]));

export const TRANSACTION_TYPE_META = {
  PURCHASE:   { label: 'Purchase',   badge: 'bg-green-100 text-green-700' },
  USAGE:      { label: 'Usage',      badge: 'bg-amber-100 text-amber-700' },
  ADJUSTMENT: { label: 'Adjustment', badge: 'bg-slate-100 text-slate-600' },
};

/** "12.500" -> "12.5", "100.000" -> "100", 3 -> "3". Never strips zeros from whole numbers. */
export function formatQuantity(value) {
  const s = String(value ?? '');
  if (!s.includes('.')) return s;
  return s.replace(/0+$/, '').replace(/\.$/, '');
}

/** "+25" / "−3" for a signed change (value is a number or numeric string). */
export function formatSignedQuantity(value) {
  const n = Number(value);
  if (n > 0) return `+${formatQuantity(n)}`;
  if (n < 0) return `−${formatQuantity(Math.abs(n))}`;
  return '0';
}

export const isOutOfStock = (ingredient) => Number(ingredient.quantity_on_hand) === 0;

export const todayLocalIso = () => format(new Date(), 'yyyy-MM-dd');

/** Round to 3 decimals so display maths never shows float noise (0.1 + 0.2). */
export const round3 = (n) => Math.round(n * 1000) / 1000;

/**
 * Friendly client-side check of a typed quantity (the API re-checks everything).
 * Returns { ok: true, value: Number } or { ok: false, error: 'message' }.
 */
export function parseQuantityInput(text, { unit, allowZero = false } = {}) {
  const s = String(text ?? '').trim();
  if (s === '') return { ok: false, error: 'Enter a quantity' };
  if (s.startsWith('-')) return { ok: false, error: 'Quantity cannot be negative' };
  if (!/^\d+(\.\d{1,3})?$/.test(s)) return { ok: false, error: 'Use a number with at most 3 decimal places' };
  const value = Number(s);
  if (unit === 'each' && !Number.isInteger(value)) {
    return { ok: false, error: 'Use a whole number for items counted in "each"' };
  }
  if (!allowZero && value === 0) return { ok: false, error: 'Quantity must be greater than zero' };
  if (value > 999999999.999) return { ok: false, error: 'That quantity is too large' };
  return { ok: true, value };
}

/** Pull the API's error message out of an axios-style error. */
export function errorMessage(err, fallback = 'Something went wrong. Please try again.') {
  return err?.response?.data?.error ?? fallback;
}

// ---------------------------------------------------------------------------
// Nutrition (kept in step with apps/api/services/inventoryNutrition.js — a test
// compares the two lists, so a mismatch fails loudly). A blank / null nutrient
// means UNKNOWN, never zero.
// ---------------------------------------------------------------------------

export const NUTRIENTS = [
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
];

// What a nutrition basis can be measured in. `kind` decides whether a separate
// "weight of this basis in grams" box applies (not for g / oz / lb).
export const BASIS_UNITS = [
  { code: 'g',       label: 'g',       kind: 'mass' },
  { code: 'oz',      label: 'oz',      kind: 'mass' },
  { code: 'lb',      label: 'lb',      kind: 'mass' },
  { code: 'ml',      label: 'mL',      kind: 'volume' },
  { code: 'l',       label: 'L',       kind: 'volume' },
  { code: 'tsp',     label: 'tsp',     kind: 'volume' },
  { code: 'tbsp',    label: 'tbsp',    kind: 'volume' },
  { code: 'cup',     label: 'cup',     kind: 'volume' },
  { code: 'each',    label: 'each',    kind: 'count' },
  { code: 'serving', label: 'serving', kind: 'count' },
];

export const basisUnitLabel = (code) => BASIS_UNITS.find((u) => u.code === code)?.label ?? code;
export const basisUnitKind = (code) => BASIS_UNITS.find((u) => u.code === code)?.kind ?? null;

// "100 g", "1 cup", "0.5 cup"
export const formatBasis = (basis) => `${formatQuantity(basis.amount)} ${basisUnitLabel(basis.unit)}`;

// A nutrient that is unknown is shown as "Not entered" — never as 0.
export function formatNutrient(value) {
  if (value === null || value === undefined) return 'Not entered';
  const n = Number(value);
  if (!Number.isFinite(n)) return 'Not entered';
  return String(Math.round(n * 100) / 100);
}

export const NUTRITION_SOURCES = {
  USDA:   { label: 'USDA',   badge: 'bg-blue-50 text-blue-700 border-blue-200' },
  MANUAL: { label: 'Manual', badge: 'bg-purple-50 text-purple-700 border-purple-200' },
};

// "USDA", "USDA (edited)", "Manual" or "No nutrition"
export function nutritionSourceLabel(nutrition) {
  if (!nutrition) return 'No nutrition';
  const base = NUTRITION_SOURCES[nutrition.source]?.label ?? nutrition.source;
  return nutrition.source === 'USDA' && nutrition.manually_edited ? `${base} (edited)` : base;
}
