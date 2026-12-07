// Early, friendly unit checks for the recipe editor. These MIRROR the server's rules
// (apps/api/services/nutritionCalc.js conversionMultiplier); the server stays the
// authority, and a test compares the two so they cannot drift apart.

export const RECIPE_UNITS = ['g', 'oz', 'lb', 'cup', 'tbsp', 'tsp', 'each', 'quart', 'gallon', 'ml', 'liter'];

const KIND = {
  g: 'mass', gram: 'mass', grams: 'mass', oz: 'mass', ounce: 'mass', ounces: 'mass', lb: 'mass', lbs: 'mass', pound: 'mass', pounds: 'mass',
  ml: 'volume', l: 'volume', liter: 'volume', liters: 'volume', tsp: 'volume', tbsp: 'volume', cup: 'volume', cups: 'volume',
  qt: 'volume', quart: 'volume', quarts: 'volume', gal: 'volume', gallon: 'volume', gallons: 'volume',
  each: 'count',
};
const BASIS_KIND = { g: 'mass', oz: 'mass', lb: 'mass', ml: 'volume', l: 'volume', tsp: 'volume', tbsp: 'volume', cup: 'volume', each: 'count', serving: 'count' };

export const unitKind = (unit) => KIND[String(unit ?? '').trim().toLowerCase()] ?? null;

/** The recipe unit to start a line with, from the Inventory stock unit (gal -> gallon). */
export const defaultRecipeUnit = (stockUnit) => (stockUnit === 'gal' ? 'gallon' : RECIPE_UNITS.includes(stockUnit) ? stockUnit : 'oz');

/**
 * Check a recipe line's unit against the linked Inventory ingredient.
 * Returns { level: 'ok' | 'warn' | 'info', message }.
 *   ok    the quantity converts exactly
 *   warn  the quantity can NOT be converted (the recipe would be incomplete)
 *   info  nothing to check yet (no nutrition in Inventory)
 */
export function checkLineUnit(unit, inventoryItem) {
  const nutrition = inventoryItem?.nutrition;
  if (!nutrition) return { level: 'info', message: 'No nutrition in Inventory for this ingredient yet, so the recipe will show as incomplete until it is added.' };
  const rk = unitKind(unit);
  if (!rk) return { level: 'warn', message: `“${unit}” isn’t a unit nutrition can be calculated from.` };
  const { amount, unit: bUnit, weight_g: weight } = nutrition.basis;
  const bk = BASIS_KIND[bUnit] ?? 'count';
  const label = `${amount} ${bUnit}`;
  if (rk === 'mass') {
    if (bk === 'mass' || (weight !== null && weight !== undefined)) return { level: 'ok', message: '' };
    return { level: 'warn', message: `Nutrition in Inventory is per ${label} with no weight, so a weight in ${unit} can’t be converted. Add the weight in Inventory, or use ${bk === 'volume' ? 'a volume unit' : 'each'}.` };
  }
  if (rk === 'volume') {
    if (bk === 'volume') return { level: 'ok', message: '' };
    return { level: 'warn', message: `Nutrition in Inventory is per ${label}, which can’t be converted to ${unit}. Use ${bk === 'mass' ? 'a weight unit (g, oz, lb)' : 'each'} here, or enter nutrition per a volume in Inventory.` };
  }
  if (bUnit === 'each') return { level: 'ok', message: '' };
  return { level: 'warn', message: `Nutrition in Inventory is per ${label}, which can’t be converted to “each”. Use ${bk === 'mass' ? 'a weight unit (g, oz, lb)' : 'a volume unit'} here.` };
}

export const nutritionChip = (n) => {
  if (!n) return { text: 'No nutrition', cls: 'bg-gray-100 text-gray-600' };
  if (n.missing.length > 0) return { text: `${11 - n.missing.length}/11 values`, cls: 'bg-amber-50 text-amber-800' };
  return { text: 'Nutrition complete', cls: 'bg-green-50 text-green-800' };
};
