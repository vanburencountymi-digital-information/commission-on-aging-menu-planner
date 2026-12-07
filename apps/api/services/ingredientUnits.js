// Unit → grams conversion. Assumes water density for volume units (cups, tbsp, tsp).
// quantity_per_100_svgs is always normalized to 100 servings regardless of base_servings.
const UNIT_TO_GRAMS = {
  g: 1, gram: 1, grams: 1,
  oz: 28.3495, ounce: 28.3495, ounces: 28.3495,
  lb: 453.592, lbs: 453.592, pound: 453.592, pounds: 453.592,
  cup: 240, cups: 240,
  tbsp: 14.787, tablespoon: 14.787, tablespoons: 14.787,
  tsp: 4.929, teaspoon: 4.929, teaspoons: 4.929,
  qt: 946.35, quart: 946.35, quarts: 946.35,         // qt abbreviation added
  gal: 3785.41, gallon: 3785.41, gallons: 3785.41,   // gal abbreviation added
  ml: 1, milliliter: 1, milliliters: 1,
  liter: 1000, liters: 1000,
};

// Gram weights for common "each" ingredients
const EACH_GRAMS = [
  { pattern: /egg/i,               grams: 50   },
  { pattern: /bay leaf|bay leaves/i, grams: 0.3 },
];

export function toGrams(quantity, unit, ingredientName) {
  const u = unit.toLowerCase().trim();
  if (UNIT_TO_GRAMS[u] !== undefined) return quantity * UNIT_TO_GRAMS[u];
  if (u === 'each') {
    for (const { pattern, grams } of EACH_GRAMS) {
      if (pattern.test(ingredientName)) return quantity * grams;
    }
    return null; // unknown "each" — skip
  }
  return null; // unknown unit — skip
}
