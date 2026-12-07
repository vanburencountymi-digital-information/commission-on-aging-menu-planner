export const REQUIRED_COMPONENTS = ['entrée', 'grain', 'vegetable', 'fruit', 'bread', 'milk'];

// Use structured slots or reviewed recipe metadata only. A generic side or
// composite recipe does not establish that any specific component is present.
const SLOT_COMPONENT = new Map([
  ['HOT', 'entrée'], ['COLD', 'entrée'], ['FRUIT', 'fruit'], ['BREAD', 'bread'],
]);

export function validateMenuCompleteness(serviceDays, proposalDays, recipes) {
  const byId = new Map(recipes.map(recipe => [recipe.id, recipe]));
  const proposedByDate = new Map();
  for (const day of proposalDays) {
    if (!Array.isArray(day?.suggestions)) continue;
    const suggestions = day.suggestions.filter(item => byId.has(item?.recipe_id));
    proposedByDate.set(day.service_date, [...(proposedByDate.get(day.service_date) ?? []), ...suggestions]);
  }

  return serviceDays.flatMap(day => {
    const date = new Date(day.service_date);
    if (!Number.isFinite(date.getTime()) || day.is_holiday || [0, 6].includes(date.getUTCDay())) return [];
    const service_date = date.toISOString().slice(0, 10);
    const items = [...(day.items ?? []), ...(proposedByDate.get(service_date) ?? [])];
    const found = new Set();
    for (const item of items) {
      const recipe = byId.get(item.recipe_id);
      const category = recipe?.category ?? item.category;
      const slot = SLOT_COMPONENT.get(item.meal_type);
      if ((slot === 'entrée' && ['HOT_ENTREE', 'COLD_ENTREE'].includes(category))
          || (['fruit', 'bread'].includes(slot) && category === item.meal_type)) found.add(slot);
      for (const component of recipe?.reviewed_menu_components ?? item.reviewed_menu_components ?? []) {
        if (['grain', 'vegetable', 'milk'].includes(component)) found.add(component);
      }
    }
    return [{ service_date, missing_components: REQUIRED_COMPONENTS.filter(component => !found.has(component)) }];
  });
}
