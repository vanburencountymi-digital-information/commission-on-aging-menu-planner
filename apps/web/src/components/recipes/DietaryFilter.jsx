import { useId } from 'react';
import { DIETARY_FILTERS, dietaryIngredients, hasDietaryFilter } from '../../lib/dietary';

export default function DietaryFilter({ value, onChange, recipes = [] }) {
  const listId = useId();
  const legacy = typeof value === 'string' ? value : value?.legacy ?? '';
  const component = typeof value === 'object' ? value?.component ?? '' : '';
  const componentOptions = [...new Set(recipes.filter(recipe => recipe.dietary_reviewed_at).flatMap(recipe => recipe.reviewed_menu_components ?? []))].sort();
  const rules = typeof value === 'object' ? value?.rules ?? [] : [];
  const options = [...new Set(['milk', 'eggs', 'wheat', 'soy', 'peanuts', 'sesame', 'blueberries', ...recipes.flatMap(dietaryIngredients)])].sort();
  const update = next => onChange({ legacy, component, rules: next });
  return <fieldset className="flex flex-wrap items-center gap-2 text-xs">
    <legend className="sr-only">Ingredient filters</legend>
    <select aria-label="Dietary filter" value={legacy} onChange={event => onChange({ legacy: event.target.value, component, rules })} className="border rounded-md py-1.5 px-2 bg-white">
      {DIETARY_FILTERS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select>
    <select aria-label="Menu component filter" value={component} onChange={event => onChange({ legacy, rules, component: event.target.value })} className="border rounded-md py-1.5 px-2 bg-white">
      <option value="">Component: All</option>{componentOptions.map(name => <option key={name} value={name}>Component: {name}</option>)}
    </select>
    {rules.map((rule, index) => <div key={index} className="flex flex-wrap items-center gap-1 rounded border border-blue-200 bg-blue-50 p-1">
      <select aria-label={`Ingredient filter ${index + 1} status`} value={rule.status} onChange={event => update(rules.map((row, i) => i === index ? { ...row, status: event.target.value } : row))} className="border rounded bg-white p-1">
        <option value="CONTAINS">Contains</option><option value="NOT_PRESENT">Not present (reviewed)</option><option value="UNKNOWN">Needs review</option>
      </select>
      <input aria-label={`Ingredient filter ${index + 1} name`} list={listId} placeholder="Any ingredient…" value={rule.ingredient} maxLength={60} onChange={event => update(rules.map((row, i) => i === index ? { ...row, ingredient: event.target.value } : row))} className="w-36 min-w-0 border rounded p-1" />
      <button type="button" aria-label={`Remove ingredient filter ${index + 1}`} onClick={() => update(rules.filter((_, i) => i !== index))} className="px-2 py-1 text-gray-600 hover:text-red-700">×</button>
    </div>)}
    <datalist id={listId}>{options.map(name => <option key={name} value={name} />)}</datalist>
    <button type="button" onClick={() => update([...rules, { ingredient: '', status: 'CONTAINS' }])} className="rounded border border-blue-300 px-2 py-1.5 text-blue-700 hover:bg-blue-50">+ Ingredient filter</button>
    {hasDietaryFilter(value) && <button type="button" onClick={() => onChange('')} className="text-blue-700 underline">Clear ingredient filters</button>}
    {rules.length > 0 && <p className="w-full text-gray-500">Match all filters. Absence requires a saved ingredient review; missing declarations need review.</p>}
  </fieldset>;
}
