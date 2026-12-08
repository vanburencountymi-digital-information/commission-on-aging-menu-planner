import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X, BarChart3, AlertTriangle } from 'lucide-react';
import { ingredientUsageApi } from '../../lib/api';

const MONTH_NAMES = ['', 'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

// Ingredient usage for the month (read-only): how often each ingredient is used,
// and which ingredients only one recipe on the menu uses. Computed from the
// menu × recipe ingredients; does not use inventory or purchase data.
export default function IngredientUsagePanel({ menuId, menuYear, menuMonth, onClose }) {
  const [onlySingle, setOnlySingle] = useState(false);

  const { data, isLoading, error } = useQuery({
    queryKey: ['ingredient-usage', menuId],
    queryFn: () => ingredientUsageApi.get(menuId),
  });

  const rows = (data?.ingredients ?? []).filter(i => !onlySingle || i.single_recipe);
  const maxServed = Math.max(1, ...(data?.ingredients ?? []).map(i => i.times_served));

  return (
    <div className="w-[480px] flex-shrink-0 border-l bg-white flex flex-col overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b bg-slate-700 text-white flex-shrink-0">
        <div className="flex items-center gap-2">
          <BarChart3 size={16} />
          <span className="font-semibold text-sm">Ingredient Usage</span>
          <span className="text-slate-300 text-sm">— {MONTH_NAMES[menuMonth]} {menuYear}</span>
        </div>
        <button onClick={onClose} className="p-1 rounded hover:bg-slate-600 transition-colors">
          <X size={16} />
        </button>
      </div>

      {isLoading && <p className="p-4 text-sm text-gray-400">Loading…</p>}
      {error && <p className="p-4 text-sm text-red-600">{error.response?.data?.error ?? 'Could not load ingredient usage.'}</p>}

      {data && data.recipes_on_menu === 0 && (
        <p className="p-4 text-sm text-gray-400">No recipes on this menu yet.</p>
      )}

      {data && data.recipes_on_menu > 0 && (
        <div className="flex-1 overflow-y-auto">
          {/* Summary */}
          <div className="grid grid-cols-3 gap-2 p-4 border-b">
            <div className="rounded border p-2">
              <p className="text-lg font-semibold text-gray-900 tabular-nums">{data.summary.ingredients}</p>
              <p className="text-[11px] text-gray-500">ingredients across {data.recipes_on_menu} recipes</p>
            </div>
            <button
              onClick={() => setOnlySingle(v => !v)}
              className={`rounded border p-2 text-left transition-colors ${
                onlySingle ? 'bg-amber-100 border-amber-400' : 'bg-amber-50 border-amber-200 hover:bg-amber-100'
              }`}
              title="Show only ingredients used by a single recipe"
            >
              <p className="text-lg font-semibold text-amber-800 tabular-nums">{data.summary.single_recipe}</p>
              <p className="text-[11px] text-amber-700">used by one recipe only {onlySingle ? '(filtered)' : ''}</p>
            </button>
            <div className="rounded border p-2">
              <p className="text-lg font-semibold text-gray-900 tabular-nums">{data.summary.needs_review}</p>
              <p className="text-[11px] text-gray-500">ingredient names need review</p>
            </div>
          </div>

          <p className="px-4 pt-3 text-[11px] text-gray-400">
            Counts how many times each ingredient's recipes are served this month (holidays excluded),
            from this month's menu and each recipe's ingredient list.
            <span className="text-amber-700"> ⚠ One recipe only</span> = no other recipe on this month's
            menu uses it. Quantities are in the Order List.
          </p>

          {/* Table */}
          <table className="w-full text-left mt-2">
            <thead>
              <tr className="border-b text-[11px] text-gray-500 uppercase tracking-wide">
                <th className="px-4 py-2">Ingredient</th>
                <th className="px-2 py-2 w-32">Times served</th>
                <th className="px-4 py-2">Used in</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map(i => (
                <tr key={i.ingredient_name} className={i.single_recipe ? 'bg-amber-50/60' : ''}>
                  <td className="px-4 py-1.5 text-xs font-medium text-gray-800 align-top">
                    {i.ingredient_name}
                    {i.single_recipe && (
                      <span className="ml-1.5 inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-700 bg-amber-100 rounded px-1 py-0.5 whitespace-nowrap">
                        <AlertTriangle size={9} /> One recipe only
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-1.5 align-top">
                    <div className="flex items-center gap-1.5">
                      <div className="h-1.5 rounded bg-slate-400" style={{ width: `${(i.times_served / maxServed) * 64}px` }} />
                      <span className="text-xs tabular-nums text-gray-700">{i.times_served}×</span>
                    </div>
                  </td>
                  <td className="px-4 py-1.5 text-[11px] text-gray-500 align-top">
                    {i.recipes.map(r => `${r.recipe_name} (${r.times_served}×)`).join(', ')}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={3} className="px-4 py-3 text-xs text-gray-400 italic">No ingredients to show.</td></tr>
              )}
            </tbody>
          </table>

          {(data.recipes_without_ingredients.length > 0 || data.needs_review.length > 0) && (
            <div className="m-4 p-3 rounded border bg-gray-50 text-[11px] text-gray-600 space-y-1">
              <p className="font-semibold text-gray-700">Not included in the counts</p>
              {data.recipes_without_ingredients.length > 0 && (
                <p>Recipes with no ingredients recorded: {data.recipes_without_ingredients.map(r => r.recipe_name).join(', ')}</p>
              )}
              {data.needs_review.length > 0 && (
                <p>
                  Ingredient names flagged "[needs review]" ({data.needs_review.length}), in:{' '}
                  {[...new Set(data.needs_review.map(n => n.recipe_name))].join(', ')}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
