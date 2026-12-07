import { toGrams } from './ingredientUnits.js';
import { NUTRIENTS, nutrientValue } from './nutritionCoverage.js';
import { validateMenuCompleteness } from './menuCompleteness.js';
export function validateReadinessRange(from, to) {
  const valid = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
  return valid(from) && valid(to) && to >= from && (Date.parse(to)-Date.parse(from))/86400000 <= 92;
}
export function buildReadiness(recipes, days) {
  const activeIds=new Set(recipes.filter(recipe=>recipe.is_active).map(recipe=>recipe.id));
  const rows = recipes.map(recipe => {
    const ingredients = recipe.ingredients ?? [];
    const profile = recipe.profile;
    const missingNutrients = NUTRIENTS.filter(key => nutrientValue(profile?.[key]) == null || (Number(profile?.[key]) === 0 && profile?.coverage_verified === false));
    const ingredientIssues = ingredients.flatMap(ingredient => {
      const reasons=[];
      if (!ingredient.usda_fdc_id) reasons.push('USDA link missing');
      if (!(Number(ingredient.quantity_per_100_svgs)>0)) reasons.push('Positive quantity needed');
      if (!ingredient.unit?.trim()) reasons.push('Unit missing');
      else if (Number(ingredient.quantity_per_100_svgs)>0 && toGrams(Number(ingredient.quantity_per_100_svgs),ingredient.unit,ingredient.ingredient_name) == null) reasons.push('Unit conversion needs attention');
      return reasons.length ? [{name:ingredient.ingredient_name,reasons}] : [];
    });
    const reviewNeeded = !recipe.dietary_reviewed_at || ['pork','fish'].some(term=>!['CONTAINS','NOT_PRESENT'].includes(recipe[term+'_status'])) || (recipe.custom_dietary ?? []).some(entry=>!['CONTAINS','NOT_PRESENT'].includes(entry.status));
    const dates = [...new Set(days.filter(day=>!day.is_holiday && day.items.some(item=>item.recipe_id===recipe.id)).map(day=>(day.service_date instanceof Date ? day.service_date.toISOString() : String(day.service_date)).slice(0,10)))].sort();
    const changedSinceCalculation = !!profile?.last_calculated_at && Date.parse(recipe.updated_at)>Date.parse(profile.last_calculated_at);
    const issues=[];
    if(!ingredients.length)issues.push('No ingredients');
    if(ingredientIssues.length)issues.push('Ingredient data needs attention');
    if(missingNutrients.length)issues.push('Nutrition incomplete');
    if(reviewNeeded)issues.push('Dietary review needed');
    if(changedSinceCalculation)issues.push('Updated since calculation');
    return {id:recipe.id,name:recipe.name,category:recipe.category,ingredient_count:ingredients.length,ingredient_issues:ingredientIssues,missing_nutrients:missingNutrients,review_needed:reviewNeeded,changed_since_calculation:changedSinceCalculation,last_calculated_at:profile?.last_calculated_at??null,dates,issues};
  }).filter(row=>activeIds.has(row.id) || row.dates.length);
  rows.sort((a,b)=>b.dates.length-a.dates.length || b.issues.length-a.issues.length || a.name.localeCompare(b.name));
  return {recipes:rows,components:validateMenuCompleteness(days,[],recipes),nutrients:NUTRIENTS,generated_at:new Date().toISOString()};
}
export async function loadReadiness(sql,from,to) {
  const recipes=await sql`SELECT r.*, to_jsonb(np) AS profile,
    COALESCE((SELECT jsonb_agg(to_jsonb(ri) ORDER BY ri.ingredient_name) FROM recipe_ingredients ri WHERE ri.recipe_id=r.id),'[]'::jsonb) AS ingredients
    FROM recipes r LEFT JOIN nutrition_profiles np ON np.recipe_id=r.id`;
  const days=await sql`SELECT md.id,md.service_date,md.is_holiday,
    COALESCE((SELECT jsonb_agg(to_jsonb(mdi)) FROM menu_day_items mdi WHERE mdi.menu_day_id=md.id),'[]'::jsonb) AS items
    FROM menu_days md JOIN menus m ON m.id=md.menu_id
    WHERE md.service_date BETWEEN ${from}::date AND ${to}::date AND m.status != 'ARCHIVED' ORDER BY md.service_date`;
  return buildReadiness(recipes,days);
}
