export const NUTRIENTS = ['calories_kcal', 'protein_g', 'fat_total_g', 'carbohydrate_g',
  'sat_fat_g', 'sodium_mg', 'fiber_g', 'calcium_mg', 'vitamin_d_mcg', 'vitamin_c_mg', 'potassium_mg'];

export function nutrientValue(value) {
  if (value == null || (typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

export function summarizeNutrition(items, profiles) {
  const totals = Object.fromEntries(NUTRIENTS.map(key => [key, null]));
  const contributors = Object.fromEntries(NUTRIENTS.map(key => [key, []]));
  const top = {};
  const included = new Set();
  const missing = [];
  let partial = false;
  for (const item of items) {
    const profile = profiles[item.recipe_id];
    let count = 0;
    for (const key of NUTRIENTS) {
      const value = nutrientValue(profile?.[key]);
      if (value == null || (value === 0 && profile.coverage_verified === false)) continue;
      count++;
      totals[key] = (totals[key] ?? 0) + value;
      contributors[key].push(item.recipe_name);
      if (!top[key] || top[key].value < value) top[key] = { value, recipe: item.recipe_name };
    }
    if (count) included.add(item.recipe_name);
    else missing.push(item.recipe_name);
    if (count !== NUTRIENTS.length || profile?.coverage_verified === false) partial = true;
  }
  return {
    totals, partial, items_count: items.length, unlinked_count: missing.length,
    recipes_without_nutrition: missing, recipes_included: [...included],
    contributors, top_contributors: Object.fromEntries(Object.entries(top).map(([key, row]) => [key, row.recipe])),
  };
}

export function nutritionRows(summary, check) {
  return check(summary.totals).map(row => {
    const ratio = row.nutrient === 'sat_fat_pct';
    const actual = ratio
      ? (summary.totals.calories_kcal > 0 && summary.totals.sat_fat_g != null && !summary.partial ? row.actual : null)
      : summary.totals[row.nutrient];
    const included_recipes = ratio ? [] : [...new Set(summary.contributors[row.nutrient] ?? [])];
    if (actual == null) return { ...row, included_recipes, actual: null, pct: null, status: 'unavailable' };
    return summary.partial ? { ...row, included_recipes, actual, pct: null, status: 'partial' }
      : { ...row, included_recipes, actual };
  });
}

export function monthlyNutrition(days) {
  const active = days.filter(day => !day.is_holiday && day.items_count > 0);
  const totals = Object.fromEntries(NUTRIENTS.map(key => {
    const known = active.map(day => day.totals[key]).filter(value => value != null);
    return [key, known.length ? Math.round(known.reduce((a, b) => a + b, 0) / known.length * 100) / 100 : null];
  }));
  return {
    totals,
    partial: active.some(day => day.partial),
    contributors: Object.fromEntries(NUTRIENTS.map(key => [
      key, [...new Set(active.flatMap(day => day.contributors[key] ?? []))].sort(),
    ])),
    days_with_nutrition: active.filter(day => day.recipes_included.length).length,
    scheduled_days: active.length,
    recipes_included: [...new Set(active.flatMap(day => day.recipes_included))].sort(),
  };
}
