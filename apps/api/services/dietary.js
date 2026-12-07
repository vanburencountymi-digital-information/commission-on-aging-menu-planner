const STATUSES = new Set(['UNKNOWN', 'CONTAINS', 'NOT_PRESENT']);

export function validateDietaryReview(body) {
  if (!body || !STATUSES.has(body.pork_status) || !STATUSES.has(body.fish_status)) {
    return 'pork_status and fish_status must each be UNKNOWN, CONTAINS, or NOT_PRESENT';
  }
  if (!Number.isSafeInteger(body.recipe_version) || body.recipe_version < 0) {
    return 'recipe_version must identify the current recipe version';
  }
  if (body.menu_components !== undefined && (!Array.isArray(body.menu_components)
      || body.menu_components.length > 30 || body.menu_components.some(value =>
        typeof value !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N} &()’'.,/-]{0,59}$/u.test(value.trim())))) {
    return 'Menu components must be up to 30 names, each 1–60 characters.';
  }
  if (body.custom_dietary !== undefined) {
    if (!Array.isArray(body.custom_dietary) || body.custom_dietary.length > 30) return 'Add up to 30 custom ingredients.';
    const names = new Set();
    for (const entry of body.custom_dietary) {
      if (!entry || typeof entry.ingredient !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N} &()’'.,/-]{0,59}$/u.test(entry.ingredient.trim())) return 'Ingredient names must be 1–60 letters, numbers, spaces, or common punctuation.';
      const name = entry.ingredient.trim().replace(/\s+/g, ' ').toLowerCase();
      if (['pork', 'fish'].includes(name) || names.has(name)) return 'Each ingredient must be unique. Use the existing pork and fish fields for those ingredients.';
      if (!STATUSES.has(entry.status)) return 'Choose Contains, Not present, or Not verified for each ingredient.';
      names.add(name);
    }
  }
  return null;
}

export async function saveDietaryReview(sql, recipeId, body, userId) {
  return sql.begin(async tx => {
    // Lock against concurrent reviews and ingredient-trigger invalidations.
    const [recipe] = await tx`SELECT * FROM recipes WHERE id = ${recipeId} FOR UPDATE`;
    if (!recipe) return { status: 404, error: 'Recipe not found' };
    if (recipe.dietary_version !== body.recipe_version) {
      return { status: 409, error: 'Recipe changed. Reload and review the current ingredients before saving.' };
    }
    const [{ count }] = await tx`SELECT COUNT(*)::int AS count FROM recipe_ingredients WHERE recipe_id = ${recipeId}`;
    const custom = (body.custom_dietary ?? recipe.custom_dietary ?? []).map(entry => ({ ingredient: entry.ingredient.trim().replace(/\s+/g, ' ').toLowerCase(), status: entry.status }));
    const components = [...new Set((body.menu_components ?? recipe.reviewed_menu_components).map(value => value.trim().replace(/\s+/g, ' ').toLowerCase()))];
    if (count === 0 && (custom.some(entry => entry.status !== 'UNKNOWN') || components.length || body.pork_status !== 'UNKNOWN' || body.fish_status !== 'UNKNOWN')) {
      return { status: 400, error: 'Add a complete ingredient list before verifying dietary information.' };
    }
    if ((recipe.protein_group === 'PORK' && body.pork_status === 'NOT_PRESENT')
        || (recipe.protein_group === 'FISH' && body.fish_status === 'NOT_PRESENT')) {
      return { status: 409, error: 'Dietary review conflicts with the recipe protein group. Correct the recipe before reviewing.' };
    }
    const reviewed = body.pork_status !== 'UNKNOWN' || body.fish_status !== 'UNKNOWN' || components.length > 0 || custom.some(entry => entry.status !== 'UNKNOWN');
    const [updated] = await tx`
      UPDATE recipes SET custom_dietary = ${JSON.stringify(custom)}::jsonb, pork_status = ${body.pork_status}, fish_status = ${body.fish_status},
        reviewed_menu_components = ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(components)}::jsonb)),
        dietary_reviewed_by = ${reviewed ? userId : null},
        dietary_reviewed_at = ${reviewed ? new Date() : null}, updated_at = NOW()
      WHERE id = ${recipeId} RETURNING *
    `;
    return { status: 200, recipe: updated };
  });
}
