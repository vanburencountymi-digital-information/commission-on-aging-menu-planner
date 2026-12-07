// Strict recipe nutrition calculation for recipe lines that are linked to
// Inventory ingredients. Pure functions only (no database, no network), so every
// rule here is covered by unit tests.
//
// The rules, in plain words:
//  * A MISSING value is never treated as 0. A typed 0 on an ingredient is a real,
//    known zero and counts as known.
//  * No guessed conversions. Weight<->weight and volume<->volume convert exactly.
//    Weight<->volume (or count) only works when the ingredient states how much the
//    nutrition amount weighs. Anything else is reported as "unsupported".
//  * A recipe is COMPLETE only when every line is linked, every conversion is
//    exact and all 11 nutrients are known for every line. Otherwise INCOMPLETE.
//  * Only COMPLETE results are published to nutrition_profiles (which Calendar and
//    DRI read). Incomplete results are kept in recipe_nutrition_calcs only.
//
// Recipe quantities are stored "per 100 servings", so per-serving = total / 100.

import { createHash } from 'node:crypto';
import { NUTRIENT_KEYS } from './inventoryNutrition.js';

export const SERVINGS_BASIS = 100;

// ---------------------------------------------------------------------------
// Units
// ---------------------------------------------------------------------------

// grams per unit (exact international definitions)
const MASS_G = { g: 1, oz: 28.349523125, lb: 453.59237 };
// millilitres per unit (US customary, exact)
const VOLUME_ML = {
  ml: 1,
  l: 1000,
  tsp: 4.92892159375,
  tbsp: 14.78676478125,
  cup: 236.5882365,
  qt: 946.352946,
  gal: 3785.411784,
};

// Spelling variants only — these are the same unit, not a guess.
const ALIASES = {
  g: 'g', gram: 'g', grams: 'g',
  oz: 'oz', ounce: 'oz', ounces: 'oz',
  lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
  ml: 'ml', milliliter: 'ml', milliliters: 'ml',
  l: 'l', liter: 'l', liters: 'l', litre: 'l', litres: 'l',
  tsp: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp',
  tbsp: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp',
  cup: 'cup', cups: 'cup',
  qt: 'qt', quart: 'qt', quarts: 'qt',
  gal: 'gal', gallon: 'gal', gallons: 'gal',
  each: 'each',
};

/** { code, kind } for a unit name, or null when the unit is not recognised. */
export function normalizeUnit(unit) {
  const code = ALIASES[String(unit ?? '').trim().toLowerCase()];
  if (!code) return null;
  if (code in MASS_G) return { code, kind: 'mass' };
  if (code in VOLUME_ML) return { code, kind: 'volume' };
  return { code, kind: 'count' };
}

const basisKind = (code) => (code in MASS_G ? 'mass' : code in VOLUME_ML ? 'volume' : 'count');

/**
 * How many "nutrition amounts" a recipe quantity represents.
 * Returns { ok: true, multiplier, method } or { ok: false, code, message }.
 *   multiplier = recipe quantity / the amount the ingredient's values are for
 * method: MASS | VOLUME | COUNT | WEIGHT_BRIDGE (uses the ingredient's stated weight)
 */
export function conversionMultiplier(quantity, recipeUnit, basis) {
  const ru = normalizeUnit(recipeUnit);
  if (!ru) {
    return { ok: false, code: 'UNKNOWN_UNIT', message: `The unit "${recipeUnit}" is not recognised, so the quantity can't be converted.` };
  }
  const bUnit = basis.unit;
  const bKind = basisKind(bUnit);
  const bLabel = `${basis.amount} ${bUnit}`;

  if (ru.kind === 'mass') {
    if (bKind === 'mass') {
      return { ok: true, method: 'MASS', multiplier: (quantity * MASS_G[ru.code]) / (basis.amount * MASS_G[bUnit]) };
    }
    if (basis.weight_g !== null && basis.weight_g !== undefined) {
      return { ok: true, method: 'WEIGHT_BRIDGE', multiplier: (quantity * MASS_G[ru.code]) / basis.weight_g };
    }
    return {
      ok: false, code: 'UNSUPPORTED_CONVERSION',
      message: `Nutrition is entered per ${bLabel} with no stated weight, so a weight in ${ru.code} can't be converted. Add the weight of that amount in Inventory.`,
    };
  }

  if (ru.kind === 'volume') {
    if (bKind === 'volume') {
      return { ok: true, method: 'VOLUME', multiplier: (quantity * VOLUME_ML[ru.code]) / (basis.amount * VOLUME_ML[bUnit]) };
    }
    return {
      ok: false, code: 'UNSUPPORTED_CONVERSION',
      message: `Nutrition is entered per ${bLabel}, which can't be converted to a volume (${ru.code}) without a density. Enter nutrition per a volume (for example 1 cup) in Inventory.`,
    };
  }

  // count ("each")
  if (bUnit === 'each') {
    return { ok: true, method: 'COUNT', multiplier: quantity / basis.amount };
  }
  return {
    ok: false, code: 'UNSUPPORTED_CONVERSION',
    message: `Nutrition is entered per ${bLabel}, which can't be converted to a count ("each"). Enter nutrition per "each" in Inventory.`,
  };
}

// ---------------------------------------------------------------------------
// Strict calculation
// ---------------------------------------------------------------------------

const round2 = (n) => Math.round(n * 100) / 100;
const known = (v) => v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) >= 0;

// Placeholder lines created by the CBORD import. Their quantity (1) is not real data.
const NEEDS_REVIEW = /\[needs review\]/i;

/**
 * lines: [{ id, name, quantity, unit, inventory_ingredient_id, inventory }]
 *   inventory = the linked Inventory ingredient as returned by the Inventory API
 *   ({ id, name, is_active, nutrition }) or null when the link points at nothing.
 *
 * Returns:
 *   status          'COMPLETE' | 'INCOMPLETE'
 *   is_complete
 *   per_serving     { nutrient: number | null }  partial sums of the KNOWN data (null = nothing known)
 *   nutrient_status { nutrient: { complete, missing_lines: [lineId] } }
 *   lines           per-line outcome, see below
 *   ingredient_versions { inventoryId: nutritionVersion }
 */
export function calculateStrict(lines) {
  const nutrientStatus = Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, { complete: true, missing_lines: [] }]));
  const sums = Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, { total: 0, contributors: 0 }]));
  const outLines = [];
  const versions = {};

  if (!Array.isArray(lines) || lines.length === 0) {
    for (const k of NUTRIENT_KEYS) nutrientStatus[k].complete = false;
    return {
      status: 'INCOMPLETE',
      is_complete: false,
      servings_basis: SERVINGS_BASIS,
      per_serving: Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, null])),
      nutrient_status: nutrientStatus,
      lines: [],
      ingredient_versions: {},
      problems: [{ code: 'NO_INGREDIENTS', message: 'This recipe has no ingredients.' }],
    };
  }

  const blockLine = (line, state, message, extra = {}) => {
    for (const k of NUTRIENT_KEYS) nutrientStatus[k].missing_lines.push(line.id);
    outLines.push({ id: line.id, name: line.name, state, message, inventory_ingredient_id: line.inventory_ingredient_id ?? null, ...extra });
  };

  for (const line of lines) {
    const base = { id: line.id, name: line.name };
    const qty = typeof line.quantity === 'number' ? line.quantity : Number(String(line.quantity ?? '').trim() === '' ? NaN : line.quantity);

    if (!line.inventory_ingredient_id) {
      blockLine(base, 'UNLINKED', 'Not linked to an Inventory ingredient, so its nutrition is unknown.');
      continue;
    }
    if (NEEDS_REVIEW.test(String(line.name ?? ''))) {
      blockLine(line, 'NEEDS_REVIEW', 'Marked "[needs review]" — the quantity is a placeholder, not real data.');
      continue;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      blockLine(line, 'INVALID_QUANTITY', 'The quantity must be a number greater than zero.');
      continue;
    }
    const inv = line.inventory;
    if (!inv) {
      blockLine(line, 'MISSING_INGREDIENT', 'The linked Inventory ingredient could not be found.');
      continue;
    }
    versions[inv.id] = inv.nutrition?.version ?? 0;
    if (!inv.nutrition) {
      blockLine(line, 'NO_NUTRITION', `"${inv.name}" has no nutrition information in Inventory.`);
      continue;
    }

    const conv = conversionMultiplier(qty, line.unit, inv.nutrition.basis);
    if (!conv.ok) {
      blockLine(line, conv.code, conv.message);
      continue;
    }

    const missing = [];
    for (const k of NUTRIENT_KEYS) {
      const v = inv.nutrition.values[k];
      if (known(v)) {
        sums[k].total += Number(v) * conv.multiplier;
        sums[k].contributors += 1;
      } else {
        nutrientStatus[k].missing_lines.push(line.id);
        missing.push(k);
      }
    }
    outLines.push({
      id: line.id,
      name: line.name,
      inventory_ingredient_id: line.inventory_ingredient_id,
      state: missing.length === 0 ? 'OK' : 'PARTIAL_VALUES',
      method: conv.method,
      missing_nutrients: missing,
      message: missing.length === 0 ? null : `"${inv.name}" is missing ${missing.length} nutrient value${missing.length === 1 ? '' : 's'} in Inventory.`,
    });
  }

  const perServing = {};
  for (const k of NUTRIENT_KEYS) {
    nutrientStatus[k].complete = nutrientStatus[k].missing_lines.length === 0;
    perServing[k] = sums[k].contributors > 0 ? round2(sums[k].total / SERVINGS_BASIS) : null;
  }
  const complete = NUTRIENT_KEYS.every((k) => nutrientStatus[k].complete);

  return {
    status: complete ? 'COMPLETE' : 'INCOMPLETE',
    is_complete: complete,
    servings_basis: SERVINGS_BASIS,
    per_serving: perServing,
    nutrient_status: nutrientStatus,
    lines: outLines,
    ingredient_versions: versions,
    problems: outLines.filter((l) => l.state !== 'OK').map((l) => ({ code: l.state, line_id: l.id, message: l.message })),
  };
}

/**
 * Multiply per-serving values for a different number of servings. Unknown (null)
 * stays unknown. Servings must be a positive number.
 */
export function scaleNutrition(perServing, servings) {
  const n = Number(servings);
  if (!Number.isFinite(n) || n <= 0) throw new Error('servings must be a number greater than zero');
  return Object.fromEntries(
    Object.entries(perServing).map(([k, v]) => [k, v === null || v === undefined ? null : round2(Number(v) * n)])
  );
}

// ---------------------------------------------------------------------------
// Staleness ("nutrition changed since last calculated")
// ---------------------------------------------------------------------------

/** Stable fingerprint of a recipe's lines (ids are not used: lines are re-created on every save). */
export function fingerprintLines(lines) {
  const entries = (lines ?? []).map((l) => [
    l.inventory_ingredient_id ?? '',
    String(l.name ?? '').trim(),
    String(Number(l.quantity)),
    String(l.unit ?? '').trim().toLowerCase(),
  ]);
  entries.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return createHash('sha1').update(JSON.stringify(entries)).digest('hex');
}

/** Map of linked ingredient id -> nutrition version, from the current lines. */
export function currentVersions(lines) {
  const out = {};
  for (const l of lines ?? []) {
    if (l.inventory_ingredient_id && l.inventory) out[l.inventory.id] = l.inventory.nutrition?.version ?? 0;
  }
  return out;
}

export function detectStale(calc, fingerprint, versions) {
  if (!calc) return { stale: false, reasons: [] };
  const reasons = [];
  if (calc.lines_fingerprint !== fingerprint) {
    reasons.push({ type: 'RECIPE_CHANGED', message: 'The recipe\'s ingredients or quantities changed since nutrition was last calculated.' });
  }
  const saved = calc.ingredient_versions ?? {};
  const ids = new Set([...Object.keys(saved), ...Object.keys(versions)]);
  for (const id of ids) {
    if (saved[id] !== versions[id]) {
      reasons.push({ type: 'INVENTORY_NUTRITION_CHANGED', ingredient_id: id, message: 'Nutrition for a linked Inventory ingredient changed since this was calculated.' });
    }
  }
  return { stale: reasons.length > 0, reasons };
}

// ---------------------------------------------------------------------------
// Publishing policy — what happens to nutrition_profiles
// ---------------------------------------------------------------------------

const sameInstant = (a, b) => {
  if (!a || !b) return false;
  const x = new Date(a).getTime();
  const y = new Date(b).getTime();
  return Number.isFinite(x) && x === y;
};

/**
 * True only when the saved profile row is one the strict calculation wrote AND it
 * has not been replaced since. This is the ONLY test that allows deleting or
 * overwriting a profile without confirmation. A legacy row (or a strict row that
 * a legacy recalculation later overwrote) is never "owned".
 */
export function ownsProfile(calc, profile) {
  return Boolean(
    calc && calc.published_by_strict && profile &&
    sameInstant(calc.published_profile_calculated_at, profile.last_calculated_at)
  );
}

/**
 * Decide what to do with nutrition_profiles after a strict calculation.
 * action:
 *   INSERT_PROFILE | UPDATE_PROFILE   publish the (complete) result
 *   NEEDS_CONFIRMATION                complete result would replace a legacy profile; nothing is written
 *   DELETE_STRICT_PROFILE             result is incomplete and the published row is ours -> remove it
 *   LEAVE_LEGACY_PROFILE              result is incomplete; a legacy profile is kept untouched
 *   NONE                              nothing to do
 */
export function planPublish({ result, calc, profile, confirmReplaceLegacy = false }) {
  const owned = ownsProfile(calc, profile);
  if (result.is_complete) {
    if (!profile) return { action: 'INSERT_PROFILE', publish: true, saveCalc: true };
    if (owned) return { action: 'UPDATE_PROFILE', publish: true, saveCalc: true };
    if (confirmReplaceLegacy) return { action: 'UPDATE_PROFILE', publish: true, saveCalc: true, replacedLegacy: true };
    return { action: 'NEEDS_CONFIRMATION', publish: false, saveCalc: false };
  }
  if (owned) return { action: 'DELETE_STRICT_PROFILE', publish: false, saveCalc: true };
  if (profile) return { action: 'LEAVE_LEGACY_PROFILE', publish: false, saveCalc: true };
  return { action: 'NONE', publish: false, saveCalc: true };
}

// ---------------------------------------------------------------------------
// State shown on the Recipe tab
// ---------------------------------------------------------------------------

/**
 * kind:
 *   VERIFIED    strict calculation, complete, and its published values are intact
 *   INCOMPLETE  strict calculation with missing or unsupported data (not published)
 *   ESTIMATED   only a legacy profile exists (older calculation: assumed conversions, unknown values counted as 0)
 *   NONE        no nutrition at all
 */
export function describeState({ calc, profile, fingerprint, versions, linkedCount, lineCount }) {
  const owned = ownsProfile(calc, profile);
  let kind;
  if (calc && calc.status === 'INCOMPLETE') kind = 'INCOMPLETE';
  else if (calc && calc.status === 'COMPLETE' && owned) kind = 'VERIFIED';
  else kind = profile ? 'ESTIMATED' : 'NONE';

  const profileSource = !profile ? null : owned ? 'STRICT' : 'LEGACY';
  const { stale, reasons } = detectStale(calc, fingerprint, versions);
  return {
    kind,
    profile_source: profileSource,
    legacy_profile_in_use: profileSource === 'LEGACY',
    stale,
    stale_reasons: reasons,
    linked_count: linkedCount,
    line_count: lineCount,
  };
}

// Used by PUT /:id/ingredients so recipes with no links save exactly as before
// (no new column is written, which also keeps saving working before migration 015).
export function withInventoryLinks(rows, list) {
  if (!list.some((i) => i && i.inventory_ingredient_id)) return rows;
  return rows.map((r, i) => ({ ...r, inventory_ingredient_id: list[i].inventory_ingredient_id ?? null }));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v) => typeof v === 'string' && UUID.test(v);
