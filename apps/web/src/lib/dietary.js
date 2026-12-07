export const DIETARY_FILTERS = [
  ['', 'Dietary: All'],
  ['NO_PORK', 'Pork not present (reviewed)'],
  ['NO_FISH', 'Fish not present (reviewed)'],
  ['NEITHER', 'Pork and fish not present (reviewed)'],
  ['UNVERIFIED', 'Needs dietary review'],
];

export function dietaryStatus(recipe, ingredient) {
  const term = ingredient.trim().toLowerCase();
  const value = ['pork', 'fish'].includes(term) ? recipe?.[`${term}_status`]
    : recipe?.custom_dietary?.find(entry => entry.ingredient.toLowerCase() === term)?.status;
  return recipe?.dietary_reviewed_at && ['CONTAINS', 'NOT_PRESENT'].includes(value) ? value : 'UNKNOWN';
}

export function matchesDietaryFilter(recipe, filter) {
  if (filter && typeof filter === 'object') {
    return (!filter.component || !!recipe?.dietary_reviewed_at && (recipe.reviewed_menu_components ?? []).includes(filter.component)) && matchesDietaryFilter(recipe, filter.legacy ?? '') && (filter.rules ?? []).every(rule =>
      !rule.ingredient.trim() || dietaryStatus(recipe, rule.ingredient) === rule.status);
  }
  const pork = dietaryStatus(recipe, 'pork');
  const fish = dietaryStatus(recipe, 'fish');
  switch (filter) {
    case 'NO_PORK': return pork === 'NOT_PRESENT';
    case 'NO_FISH': return fish === 'NOT_PRESENT';
    case 'NEITHER': return pork === 'NOT_PRESENT' && fish === 'NOT_PRESENT';
    case 'UNVERIFIED': return dietaryIngredients(recipe).some(ingredient => dietaryStatus(recipe, ingredient) === 'UNKNOWN');
    default: return !filter;
  }
}

export function dietaryIngredients(recipe) {
  return ['pork', 'fish', ...(recipe?.custom_dietary ?? []).map(entry => entry.ingredient)];
}
export function hasDietaryFilter(filter) {
  return typeof filter === 'object' ? !!(filter?.component || filter?.legacy || filter?.rules?.some(rule => rule.ingredient.trim())) : !!filter;
}
