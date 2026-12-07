// Ingredient Inventory — pure rules (no database, no Express).
//
// Everything that decides "is this input allowed?" and "what is the new
// quantity?" lives here so it can be unit-tested without a database, and so
// routes/inventory.js stays thin. Quantities are handled as whole
// "thousandths" (12.5 lb -> 12500) so there is never any floating-point drift.
//
// Nutrition rules live next door in inventoryNutrition.js; this file only
// hands the optional `nutrition` object to it.

import { validateNutritionInput } from './inventoryNutrition.js';

// ---------------------------------------------------------------------------
// Allowed values (single source of truth for the API)
// ---------------------------------------------------------------------------

// code -> label shown to staff. Adding a unit later is a one-line change here
// (and in apps/web/src/components/inventory/inventoryConstants.js); the
// database does not restrict units, so no migration is needed.
export const UNITS = Object.freeze({
  lb: 'lbs',
  oz: 'oz',
  cup: 'cups',
  gal: 'gallons',
  each: 'each',
});
export const UNIT_CODES = Object.freeze(Object.keys(UNITS));

// Friendly spellings accepted on input and normalised to a code above.
// These are spellings of the SAME unit, not conversions between units.
const UNIT_ALIASES = Object.freeze({ lbs: 'lb', cups: 'cup', gallon: 'gal', gallons: 'gal' });

export const ALLERGENS = Object.freeze({
  milk: 'Milk',
  eggs: 'Eggs',
  fish: 'Fish',
  shellfish: 'Shellfish',
  tree_nuts: 'Tree nuts',
  peanuts: 'Peanuts',
  wheat: 'Wheat',
  soy: 'Soy',
  sesame: 'Sesame',
});
export const ALLERGEN_CODES = Object.freeze(Object.keys(ALLERGENS));

// UNKNOWN       = nobody has entered allergen information (the default)
// NONE_VERIFIED = someone confirmed the ingredient has no listed allergens
// LISTED        = one or more allergens are recorded
export const ALLERGEN_STATUSES = Object.freeze(['UNKNOWN', 'NONE_VERIFIED', 'LISTED']);

export const TRANSACTION_TYPES = Object.freeze(['PURCHASE', 'USAGE', 'ADJUSTMENT']);

export const MAX_NAME_LENGTH = 100;
export const MAX_NOTE_LENGTH = 500;

// NUMERIC(12,3) in the database: up to 999,999,999.999
const MAX_THOUSANDTHS = 999_999_999_999;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isValidUuid = (value) => typeof value === 'string' && UUID_RE.test(value);

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (error, status = 400) => ({ ok: false, status, error });

// ---------------------------------------------------------------------------
// Quantities
// ---------------------------------------------------------------------------

/**
 * Parse a quantity (number or numeric string) into whole thousandths.
 * Rejects negatives, NaN/Infinity, exponent notation, more than 3 decimals,
 * and anything too large for the database column.
 * Zero is accepted here; callers decide whether zero is allowed.
 * Returns { ok: true, thousandths } or { ok: false, error } (error is a
 * fragment such as "must not be negative" for the caller to prefix).
 */
export function parseQuantity(input) {
  let s = input;
  if (typeof s === 'number') {
    if (!Number.isFinite(s)) return { ok: false, error: 'must be a finite number' };
    s = String(s);
  }
  if (typeof s !== 'string') return { ok: false, error: 'must be a number' };
  s = s.trim();
  if (s === '') return { ok: false, error: 'is required' };
  if (s.startsWith('-')) return { ok: false, error: 'must not be negative' };
  if (!/^\d+(\.\d{1,3})?$/.test(s)) {
    return { ok: false, error: 'must be a number with at most 3 decimal places' };
  }
  const [whole, frac = ''] = s.split('.');
  const thousandths = Number(whole) * 1000 + Number(frac.padEnd(3, '0'));
  if (thousandths > MAX_THOUSANDTHS) return { ok: false, error: 'is too large' };
  return { ok: true, thousandths };
}

/** 12500 -> "12.500" (exact string for the NUMERIC column). Negative allowed. */
export function toDbDecimal(thousandths) {
  const negative = thousandths < 0;
  const abs = Math.abs(thousandths);
  const frac = abs % 1000;
  const whole = (abs - frac) / 1000;
  return `${negative ? '-' : ''}${whole}.${String(frac).padStart(3, '0')}`;
}

/** 12500 -> "12.5", 3000 -> "3" (trailing zeros trimmed, for messages). */
export function toDisplayDecimal(thousandths) {
  return toDbDecimal(thousandths).replace(/\.?0+$/, '');
}

const isWhole = (thousandths) => thousandths % 1000 === 0;

// ---------------------------------------------------------------------------
// Ingredient input
// ---------------------------------------------------------------------------

function parseName(value) {
  if (typeof value !== 'string') return fail('name is required');
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name) return fail('name is required');
  if (name.length > MAX_NAME_LENGTH) return fail(`name must be ${MAX_NAME_LENGTH} characters or fewer`);
  return { ok: true, value: name };
}

export function normalizeUnit(value) {
  if (typeof value !== 'string') return fail(`unit must be one of: ${UNIT_CODES.join(', ')}`);
  const lowered = value.trim().toLowerCase();
  const code = UNIT_ALIASES[lowered] ?? lowered;
  if (!UNIT_CODES.includes(code)) return fail(`unit must be one of: ${UNIT_CODES.join(', ')}`);
  return { ok: true, value: code };
}

/**
 * Validate allergen status + list together. Missing information is never
 * treated as "allergen-free": the default is UNKNOWN, and an empty list only
 * means "none" when the status is explicitly NONE_VERIFIED.
 */
export function validateAllergens({ allergen_status, allergens } = {}) {
  const status = allergen_status === undefined || allergen_status === null ? 'UNKNOWN' : allergen_status;
  if (!ALLERGEN_STATUSES.includes(status)) {
    return fail(`allergen_status must be one of: ${ALLERGEN_STATUSES.join(', ')}`);
  }

  const raw = allergens === undefined || allergens === null ? [] : allergens;
  if (!Array.isArray(raw)) return fail('allergens must be an array');

  const requested = new Set();
  for (const item of raw) {
    const code = typeof item === 'string' ? item.trim().toLowerCase() : '';
    if (!ALLERGEN_CODES.includes(code)) {
      return fail(`unknown allergen: ${typeof item === 'string' ? item : String(item)}`);
    }
    requested.add(code);
  }
  // Keep a stable, predictable order.
  const list = ALLERGEN_CODES.filter((code) => requested.has(code));

  if (status === 'LISTED' && list.length === 0) {
    return fail('allergens must include at least one allergen when allergen_status is LISTED');
  }
  if (status !== 'LISTED' && list.length > 0) {
    return fail('allergens must be empty unless allergen_status is LISTED');
  }
  return { ok: true, value: { allergen_status: status, allergens: list } };
}

/**
 * mode 'create': name + unit required; optional initial_quantity (default 0) and
 *   occurred_on (date of the initial-quantity history entry; `today` as for transactions).
 * mode 'update': any of name, unit, allergen_status + allergens, nutrition.
 *   Quantity can never be edited here — it only changes through recorded transactions.
 * Both modes accept an optional `nutrition` object (see inventoryNutrition.js).
 * Returns { ok: true, value } or { ok: false, status, error }.
 */
export function validateIngredientInput(body, { mode = 'create', today } = {}) {
  if (!isPlainObject(body)) return fail('Request body must be a JSON object');

  if (mode === 'update') {
    for (const key of ['quantity_on_hand', 'quantity', 'initial_quantity', 'new_quantity']) {
      if (key in body) {
        return fail("Quantity can't be edited directly. Record a purchase, usage, or adjustment instead.");
      }
    }
  }

  const value = {};

  if (mode === 'create' || body.name !== undefined) {
    const name = parseName(body.name);
    if (!name.ok) return name;
    value.name = name.value;
  }

  if (mode === 'create' || body.unit !== undefined) {
    if (mode === 'create' && body.unit === undefined) return fail('unit is required');
    const unit = normalizeUnit(body.unit);
    if (!unit.ok) return unit;
    value.unit = unit.value;
  }

  const touchesAllergens = body.allergen_status !== undefined || body.allergens !== undefined;
  if (mode === 'update' && body.allergens !== undefined && body.allergen_status === undefined) {
    return fail('allergen_status is required when changing allergens');
  }
  if (mode === 'create' || touchesAllergens) {
    const allergens = validateAllergens(body);
    if (!allergens.ok) return allergens;
    value.allergen_status = allergens.value.allergen_status;
    value.allergens = allergens.value.allergens;
  }

  if (mode === 'create') {
    let initial = 0;
    if (body.initial_quantity !== undefined && body.initial_quantity !== null && body.initial_quantity !== '') {
      const q = parseQuantity(body.initial_quantity);
      if (!q.ok) return fail(`initial_quantity ${q.error}`);
      initial = q.thousandths;
    }
    if (value.unit === 'each' && !isWhole(initial)) {
      return fail('initial_quantity must be a whole number for ingredients counted in "each"');
    }
    value.initial_quantity_th = initial;

    // Date of the "Initial quantity" history entry (the form sends the user's local date).
    const date = parseOccurredOn(body.occurred_on, today);
    if (!date.ok) return date;
    value.occurred_on = date.value;
  }

  // Optional nutrition (basis + values). It can be set on create and edited later,
  // but it can't be removed: an unknown nutrient is sent as blank, not by deleting.
  if (body.nutrition !== undefined) {
    if (body.nutrition === null) {
      return fail("Nutrition can't be removed. Leave a value blank if it is unknown.");
    }
    const nutrition = validateNutritionInput(body.nutrition);
    if (!nutrition.ok) return nutrition;
    value.nutrition = nutrition.value;
  }

  if (mode === 'update' && Object.keys(value).length === 0) {
    return fail('Nothing to update: send name, unit, allergen or nutrition information');
  }

  return { ok: true, value };
}

// ---------------------------------------------------------------------------
// Transactions (purchase / usage / adjustment)
// ---------------------------------------------------------------------------

function isRealDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const d = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

function addDays(text, days) {
  const d = new Date(`${text}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Optional 'YYYY-MM-DD' date. Blank/missing -> null (the database then uses its
 * own "today"). Dates more than one day ahead of `today` are rejected (one day of
 * slack covers time zones).
 */
function parseOccurredOn(raw, today) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  if (typeof raw !== 'string' || !isRealDate(raw)) {
    return fail('occurred_on must be a valid date in YYYY-MM-DD format');
  }
  if (today && isRealDate(today) && raw > addDays(today, 1)) {
    return fail('occurred_on cannot be in the future');
  }
  return { ok: true, value: raw };
}

/**
 * Validate the body of "record a transaction".
 *   PURCHASE / USAGE : { transaction_type, quantity > 0, occurred_on?, note? }
 *   ADJUSTMENT       : { transaction_type, new_quantity >= 0, note (required), occurred_on? }
 * `today` is 'YYYY-MM-DD' (injected so this stays pure/testable); dates more
 * than one day ahead of it are rejected (one day of slack covers time zones).
 */
export function validateTransactionInput(body, { today } = {}) {
  if (!isPlainObject(body)) return fail('Request body must be a JSON object');

  const type = typeof body.transaction_type === 'string' ? body.transaction_type.trim().toUpperCase() : '';
  if (!TRANSACTION_TYPES.includes(type)) {
    return fail(`transaction_type must be one of: ${TRANSACTION_TYPES.join(', ')}`);
  }

  const value = { transaction_type: type };

  if (type === 'ADJUSTMENT') {
    if (body.quantity !== undefined) {
      return fail('For an adjustment, send new_quantity (the counted amount on hand), not quantity');
    }
    if (body.new_quantity === undefined) return fail('new_quantity is required for an adjustment');
    const q = parseQuantity(body.new_quantity);
    if (!q.ok) return fail(`new_quantity ${q.error}`);
    value.new_quantity_th = q.thousandths;
  } else {
    if (body.new_quantity !== undefined) {
      return fail('new_quantity is only for adjustments; send quantity for purchases and usage');
    }
    if (body.quantity === undefined) return fail('quantity is required');
    const q = parseQuantity(body.quantity);
    if (!q.ok) return fail(`quantity ${q.error}`);
    if (q.thousandths === 0) return fail('quantity must be greater than zero');
    value.quantity_th = q.thousandths;
  }

  let note = null;
  if (body.note !== undefined && body.note !== null) {
    if (typeof body.note !== 'string') return fail('note must be text');
    note = body.note.trim() || null;
  }
  if (note && note.length > MAX_NOTE_LENGTH) return fail(`note must be ${MAX_NOTE_LENGTH} characters or fewer`);
  if (type === 'ADJUSTMENT' && !note) return fail('A note explaining the adjustment is required');
  value.note = note;

  const date = parseOccurredOn(body.occurred_on, today);
  if (!date.ok) return date;
  value.occurred_on = date.value;

  return { ok: true, value };
}

/**
 * Work out the result of a transaction against the current stock.
 * Never converts between units: quantities are always in the ingredient's own
 * unit. Usage can never take stock below zero.
 * Returns { ok: true, changeTh, afterTh } or { ok: false, status, error }.
 */
export function applyTransaction({ unit, currentTh, type, quantityTh, newQuantityTh }) {
  const label = UNITS[unit] ?? unit;
  const show = (th) => `${toDisplayDecimal(th)} ${label}`;

  if (unit === 'each') {
    const entered = type === 'ADJUSTMENT' ? newQuantityTh : quantityTh;
    if (!isWhole(entered)) return fail('Quantity must be a whole number for ingredients counted in "each"');
  }

  if (type === 'PURCHASE') {
    const afterTh = currentTh + quantityTh;
    if (afterTh > MAX_THOUSANDTHS) return fail('That purchase would exceed the maximum quantity');
    return { ok: true, changeTh: quantityTh, afterTh };
  }

  if (type === 'USAGE') {
    if (quantityTh > currentTh) {
      return fail(`Cannot use ${show(quantityTh)}; only ${show(currentTh)} on hand`, 409);
    }
    return { ok: true, changeTh: -quantityTh, afterTh: currentTh - quantityTh };
  }

  if (type === 'ADJUSTMENT') {
    if (newQuantityTh === currentTh) return fail('New quantity matches the current quantity; nothing to adjust');
    return { ok: true, changeTh: newQuantityTh - currentTh, afterTh: newQuantityTh };
  }

  return fail(`transaction_type must be one of: ${TRANSACTION_TYPES.join(', ')}`);
}
