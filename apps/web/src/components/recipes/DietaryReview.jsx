import MenuComponentsEditor from './MenuComponentsEditor';
import { useState, useId } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { recipesApi } from '../../lib/api';
import { dietaryStatus } from '../../lib/dietary';
import DietaryLabels from './DietaryLabels';

export default function DietaryReview({ recipe, canReview }) {
  const ingredientListId = useId();
  const suggestions = [...new Set([...(recipe.ingredients ?? []).map(row => row.ingredient_name), 'milk', 'eggs', 'wheat', 'soy', 'peanuts', 'sesame'])].filter(Boolean);
  const qc = useQueryClient();
  const [pork, setPork] = useState(() => dietaryStatus(recipe, 'pork'));
  const [fish, setFish] = useState(() => dietaryStatus(recipe, 'fish'));
  const [custom, setCustom] = useState(recipe.custom_dietary ?? []);
  const [newIngredient, setNewIngredient] = useState('');
  const [ingredientError, setIngredientError] = useState('');
  const [components, setComponents] = useState(recipe.reviewed_menu_components ?? []);
  const hasIngredients = (recipe.ingredients?.length ?? 0) > 0;
  const [confirmed, setConfirmed] = useState(false);
  const mutation = useMutation({
    mutationFn: () => recipesApi.reviewDietary(recipe.id, {
      pork_status: pork, fish_status: fish, recipe_version: recipe.dietary_version, menu_components: components, custom_dietary: custom,
    }),
    onSuccess: () => {
      setConfirmed(false);
      for (const key of ['recipe', 'recipes', 'menu', 'recipes-pending', 'kitchen-current']) qc.invalidateQueries({ queryKey: [key] });
    },
  });
  return (
    <section className="mb-6" aria-label="Dietary review">
      <h2 className="text-sm font-semibold text-gray-800 mb-2">Dietary information</h2>
      <DietaryLabels recipe={recipe} />
      <p className="text-xs text-gray-500 mt-2">Ingredient review only. Allergy suitability and cross-contact require separate confirmation.</p>
      {recipe.dietary_reviewed_at && <p className="text-xs text-gray-500 mt-1">Last reviewed: {new Date(recipe.dietary_reviewed_at).toLocaleString()}</p>}
      {canReview && !hasIngredients && <p className="mt-2 text-xs text-gray-600">Add ingredients in Edit Recipe to record a dietary review.</p>}
      {canReview && hasIngredients && <form className="mt-3 space-y-2" onSubmit={e => { e.preventDefault(); mutation.mutate(); }}>
        <div className="flex flex-wrap gap-3">
          {[['Pork', pork, setPork], ['Fish', fish, setFish]].map(([label, value, setter]) => (
            <label key={label} className="text-xs text-gray-700">{label}
              <select aria-label={`${label} ingredient status`} value={value} onChange={e => { setter(e.target.value); setConfirmed(false); }} className="ml-2 border rounded px-2 py-1">
                <option value="UNKNOWN">Not verified</option>
                <option value="CONTAINS">Contains</option>
                <option value="NOT_PRESENT">Not present in reviewed ingredients</option>
              </select>
            </label>
          ))}
        </div>
        <div className="rounded-lg border bg-gray-50 p-3 space-y-2">
          <h3 className="text-xs font-semibold">Custom ingredient declarations</h3>
          <p className="text-xs text-gray-500">Add anything you need to track, such as blueberries, milk, or sesame. These are ingredient declarations, not allergy certifications.</p>
          {custom.map((entry, index) => <div key={entry.ingredient} className="flex flex-wrap items-center gap-2 text-xs">
            <span className="min-w-24 font-medium capitalize">{entry.ingredient}</span>
            <select aria-label={`${entry.ingredient} ingredient status`} value={entry.status} onChange={event => { setCustom(custom.map((row, i) => i === index ? { ...row, status: event.target.value } : row)); setConfirmed(false); }} className="border rounded bg-white p-1">
              <option value="UNKNOWN">Not verified</option><option value="CONTAINS">Contains</option><option value="NOT_PRESENT">Not present in reviewed ingredients</option>
            </select>
            <button type="button" aria-label={`Remove ${entry.ingredient} declaration`} onClick={() => { setCustom(custom.filter((_, i) => i !== index)); setConfirmed(false); }} className="text-red-700 underline">Remove</button>
          </div>)}
          <div className="flex flex-wrap gap-2">
            <input list={ingredientListId} aria-label="New ingredient declaration" placeholder="e.g. blueberries" maxLength={60} value={newIngredient} onChange={event => { setNewIngredient(event.target.value); setIngredientError(''); }} className="border rounded p-2 text-xs" />
            <datalist id={ingredientListId}>{suggestions.map(name => <option key={name} value={name} />)}</datalist>
            <button type="button" className="border rounded px-3 py-1 text-xs bg-white" onClick={() => {
              const ingredient = newIngredient.trim().replace(/\s+/g, ' ').toLowerCase();
              if (!/^[\p{L}\p{N}][\p{L}\p{N} &()’'.,/-]{0,59}$/u.test(ingredient)) return setIngredientError('Enter an ingredient name using letters, numbers, spaces, or common punctuation.');
              if (['pork', 'fish', ...custom.map(entry => entry.ingredient.toLowerCase())].includes(ingredient)) return setIngredientError('This ingredient already has a field.');
              if (custom.length >= 30) return setIngredientError('You can track up to 30 custom ingredients.');
              mutation.reset(); setCustom([...custom, { ingredient, status: 'UNKNOWN' }]); setNewIngredient(''); setIngredientError(''); setConfirmed(false);
            }}>Add ingredient</button>
          </div>
          {ingredientError && <p role="alert" className="text-xs text-red-700">{ingredientError}</p>}
          <p className="text-xs text-gray-500">Changes are saved with “Save dietary review” below.</p>
        </div>
        <MenuComponentsEditor value={components} onChange={value => { setComponents(value); setConfirmed(false); mutation.reset(); }} />
        <label className="flex items-start gap-2 text-xs text-gray-600">
          <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
          I checked the complete ingredient list, including sauces and substitutions. Recipe or ingredient changes require a new review.
        </label>
        <button disabled={!confirmed || mutation.isPending} className="text-xs bg-blue-600 text-white rounded px-3 py-1.5 disabled:opacity-50">{mutation.isPending ? 'Saving…' : 'Save dietary review'}</button>
        {mutation.isError && <p role="alert" className="text-xs text-red-600">{mutation.error.response?.data?.error ?? 'Could not save dietary review. Please try again.'}</p>}
        {mutation.isSuccess && <p role="status" className="text-xs text-green-700">Dietary review saved.</p>}
      </form>}
    </section>
  );
}
