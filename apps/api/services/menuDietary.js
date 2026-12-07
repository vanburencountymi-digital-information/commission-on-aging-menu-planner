// Recognize explicit "No <ingredient>" notes. Other planning prose stays advisory.
export function restrictionWarnings(notes, items) {
  const terms = String(notes ?? '').split(/[\n;·]+|,\s*(?=no\s)/i).flatMap(line => {
    const match = /^\s*no\s+([\p{L}\p{N}][\p{L}\p{N} &()’'.,/-]*?)\s*(?:[.!]|[—–:].*|\s+-\s+.*)?$/iu.exec(line);
    return match ? [match[1].trim().replace(/\s+/g, ' ').toLowerCase()] : [];
  });

  return items.flatMap(item => [...new Set(terms)].flatMap(term => {
    const variants = term.endsWith('ies') ? [term, term.slice(0, -3) + 'y']
      : term.endsWith('y') ? [term, term.slice(0, -1) + 'ies'] : [term, term + 's'];
    const pattern = new RegExp('(?<![\\p{L}\\p{N}])(?:' + variants.map(value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')(?![\\p{L}\\p{N}])', 'iu');
    const declaration = item.dietary_reviewed_at ? (['fish', 'pork'].includes(term) ? item[term + '_status'] : item.custom_dietary?.find(entry => entry.ingredient.toLowerCase() === term)?.status) : null;
    const ingredient = (item.ingredient_names ?? []).find(name => pattern.test(name));
    const nameMatch = pattern.test(item.recipe_name);
    if (ingredient || nameMatch || declaration === 'CONTAINS') {
      return [{ recipe: item.recipe_name, recipe_id: item.recipe_id, item_id: item.id, restriction: term, evidence: ingredient ?? (nameMatch ? item.recipe_name : 'reviewed dietary label') }];
    }
    if (declaration === 'NOT_PRESENT' && item.dietary_reviewed_at) return [];
    return [{ recipe: item.recipe_name, recipe_id: item.recipe_id, item_id: item.id, restriction: term, evidence: null }];
  }));
}
