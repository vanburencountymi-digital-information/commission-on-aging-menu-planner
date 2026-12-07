import { NUTRIENTS, basisUnitKind } from './inventoryConstants.js';

// Pure helpers for the nutrition part of the ingredient form (no React here, so
// they are easy to test). The API re-validates everything; these checks only
// give friendly messages early.
//
// The rule that matters: a BLANK box means "unknown" and is sent as blank (the
// API stores it as unknown). Only a typed 0 is a real zero.

export function emptyNutritionForm() {
  return {
    enabled: false,
    basisAmount: '100',
    basisUnit: 'g',
    weight: '',
    values: Object.fromEntries(NUTRIENTS.map((n) => [n.key, ''])),
  };
}

const text = (v) => (v === null || v === undefined ? '' : String(v));

/** Fill the form from an ingredient returned by the API (nutrition may be null). */
export function nutritionFormFrom(ingredient) {
  const n = ingredient?.nutrition;
  if (!n) return emptyNutritionForm();
  return {
    enabled: true,
    basisAmount: text(n.basis.amount),
    basisUnit: n.basis.unit,
    weight: text(n.basis.weight_g),
    values: Object.fromEntries(NUTRIENTS.map((x) => [x.key, text(n.values[x.key])])),
  };
}

const isBlank = (s) => String(s ?? '').trim() === '';
const decimal = (s, places) => new RegExp(`^\\d+(\\.\\d{1,${places}})?$`).test(String(s).trim());

/**
 * Check the form. Returns { ok, errors, payload }.
 *  - section switched off  -> ok, payload undefined (nutrition is not sent)
 *  - errors is { basisAmount?, weight?, <nutrientKey>? } with plain-language text
 */
export function validateNutritionForm(form) {
  if (!form.enabled) return { ok: true, errors: {}, payload: undefined };
  const errors = {};

  if (isBlank(form.basisAmount)) errors.basisAmount = 'Enter the amount these values are for';
  else if (!decimal(form.basisAmount, 3)) errors.basisAmount = 'Use a number with at most 3 decimal places';
  else if (Number(form.basisAmount) === 0) errors.basisAmount = 'Must be greater than zero';

  const kind = basisUnitKind(form.basisUnit);
  const usesWeight = kind !== 'mass' && !isBlank(form.weight);
  if (usesWeight) {
    if (!decimal(form.weight, 3)) errors.weight = 'Use a number with at most 3 decimal places';
    else if (Number(form.weight) === 0) errors.weight = 'Must be greater than zero';
  }

  for (const n of NUTRIENTS) {
    const v = form.values[n.key];
    if (isBlank(v)) continue; // unknown is allowed
    if (String(v).trim().startsWith('-')) errors[n.key] = 'Cannot be negative';
    else if (!decimal(v, 4)) errors[n.key] = 'Use a number with at most 4 decimal places';
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors, payload: undefined };

  const payload = {
    basis_amount: form.basisAmount.trim(),
    basis_unit: form.basisUnit,
    values: Object.fromEntries(NUTRIENTS.map((n) => [n.key, isBlank(form.values[n.key]) ? '' : form.values[n.key].trim()])),
  };
  if (usesWeight) payload.basis_weight_g = form.weight.trim();
  return { ok: true, errors: {}, payload };
}

/** How many nutrients have a value typed in (0 counts; blank does not). */
export const countEntered = (form) => NUTRIENTS.filter((n) => !isBlank(form.values[n.key])).length;
