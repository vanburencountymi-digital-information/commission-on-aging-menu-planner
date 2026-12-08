import sql from '../db/client.js';

// Ingredient usage summary for one menu (one month). Read-only, computed from
// the month's menu items × recipe_ingredients. Does not use inventory.
//
// For every ingredient in a recipe on the menu (holidays excluded) it reports:
//   - recipe_count:  how many different recipes on the menu use it
//   - times_served:  how many times those recipes are served this month
//   - recipes:       which recipes, and how often each is served
//   - single_recipe: true when only ONE recipe on this month's menu uses it
//
// Counts only — no quantities. Quantities depend on headcount estimates and
// are shown in the Order List instead.
//
// Ingredients are matched across recipes by name, ignoring case and extra
// spaces. Names flagged "[needs review]" by the recipe importer are listed
// separately and never flagged, since their names/quantities aren't reliable.
//
// "Purchased but unused" is intentionally NOT here: it needs purchase records
// from Ravi's ingredient inventory. Add it in a separate PR once that's merged.

function normalize(name) {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export async function buildIngredientUsage(menu) {
  const served = await sql`
    SELECT mdi.recipe_id, r.name AS recipe_name, COUNT(*)::int AS times_served
    FROM menu_day_items mdi
    JOIN menu_days md ON md.id = mdi.menu_day_id
    JOIN recipes   r  ON r.id  = mdi.recipe_id
    WHERE md.menu_id = ${menu.id}
      AND md.is_holiday = false
    GROUP BY mdi.recipe_id, r.name
  `;

  const base = { menu_id: menu.id, year: menu.year, month: menu.month };
  if (served.length === 0) {
    return {
      ...base,
      recipes_on_menu: 0,
      summary: { ingredients: 0, single_recipe: 0, needs_review: 0, recipes_without_ingredients: 0 },
      ingredients: [],
      needs_review: [],
      recipes_without_ingredients: [],
    };
  }

  const servedBy = Object.fromEntries(served.map(s => [s.recipe_id, s]));
  const rows = await sql`
    SELECT recipe_id, ingredient_name, unit
    FROM recipe_ingredients
    WHERE recipe_id = ANY(${served.map(s => s.recipe_id)})
  `;

  const byName = new Map();
  const needsReview = [];
  const recipesWithIngredients = new Set();

  for (const row of rows) {
    recipesWithIngredients.add(row.recipe_id);
    const recipe = servedBy[row.recipe_id];

    if (/\[needs review/i.test(row.ingredient_name)) {
      needsReview.push({ ingredient_name: row.ingredient_name, recipe_name: recipe.recipe_name });
      continue;
    }

    const key = normalize(row.ingredient_name);
    if (!byName.has(key)) {
      byName.set(key, { ingredient_name: row.ingredient_name.trim(), units: new Set(), recipes: new Map() });
    }
    const entry = byName.get(key);
    if (row.unit) entry.units.add(row.unit);
    entry.recipes.set(row.recipe_id, { recipe_id: row.recipe_id, recipe_name: recipe.recipe_name, times_served: recipe.times_served });
  }

  const ingredients = [...byName.values()].map(e => {
    const recipes = [...e.recipes.values()].sort((a, b) => b.times_served - a.times_served || a.recipe_name.localeCompare(b.recipe_name));
    return {
      ingredient_name: e.ingredient_name,
      units: [...e.units].sort(),
      recipe_count: recipes.length,
      times_served: recipes.reduce((n, r) => n + r.times_served, 0),
      single_recipe: recipes.length === 1,
      recipes,
    };
  }).sort((a, b) => b.times_served - a.times_served || a.ingredient_name.localeCompare(b.ingredient_name));

  const recipesWithout = served
    .filter(s => !recipesWithIngredients.has(s.recipe_id))
    .map(s => ({ recipe_id: s.recipe_id, recipe_name: s.recipe_name }))
    .sort((a, b) => a.recipe_name.localeCompare(b.recipe_name));

  return {
    ...base,
    recipes_on_menu: served.length,
    summary: {
      ingredients: ingredients.length,
      single_recipe: ingredients.filter(i => i.single_recipe).length,
      needs_review: needsReview.length,
      recipes_without_ingredients: recipesWithout.length,
    },
    ingredients,
    needs_review: needsReview,
    recipes_without_ingredients: recipesWithout,
  };
}
