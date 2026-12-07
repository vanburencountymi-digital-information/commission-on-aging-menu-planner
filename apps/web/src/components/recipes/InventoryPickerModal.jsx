import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X, Search } from 'lucide-react';
import { inventoryApi } from '../../lib/api';

// Pick the Inventory ingredient a recipe line uses. Nutrition for the line then
// comes from Inventory. An ingredient without nutrition can still be linked, but
// the recipe will show as incomplete until nutrition is entered there.
export function useInventoryOptions() {
  return useQuery({
    queryKey: ['recipe-inventory-options'],
    queryFn: () => inventoryApi.listIngredients(),
    staleTime: 60_000,
    retry: false,
  });
}

const BASIS_LABEL = { g: 'g', oz: 'oz', lb: 'lb', ml: 'ml', l: 'L', tsp: 'tsp', tbsp: 'tbsp', cup: 'cup', each: 'each', serving: 'serving' };

function nutritionChip(n) {
  if (!n) return { text: 'No nutrition', cls: 'bg-gray-100 text-gray-500' };
  if (n.missing.length > 0) return { text: `${11 - n.missing.length}/11 values`, cls: 'bg-amber-50 text-amber-700' };
  return { text: 'Complete', cls: 'bg-green-50 text-green-700' };
}

export default function InventoryPickerModal({ currentId, onSelect, onClose }) {
  const [term, setTerm] = useState('');
  const { data = [], isLoading, isError } = useInventoryOptions();
  const q = term.trim().toLowerCase();
  const shown = data.filter((i) => !q || i.name.toLowerCase().includes(q));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-lg p-5 max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold text-gray-900">Link to Inventory ingredient</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600" aria-label="Close"><X size={16} /></button>
        </div>
        <div className="relative mb-2">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            autoFocus
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="Search Inventory…"
            aria-label="Search Inventory"
            className="w-full text-sm border rounded-lg pl-9 pr-3 py-2 outline-none focus:border-green-600"
          />
        </div>
        <p className="text-xs text-gray-500 mb-2">
          Nutrition for this line will come from Inventory. An ingredient with no (or partial) nutrition can be linked,
          but the recipe will show as incomplete until it is filled in there.
        </p>
        <div className="overflow-y-auto border rounded-lg divide-y flex-1 min-h-[8rem]">
          {isLoading && <p className="p-4 text-sm text-gray-400">Loading…</p>}
          {isError && <p className="p-4 text-sm text-red-600">Couldn&rsquo;t load Inventory. You may not have access to it.</p>}
          {!isLoading && !isError && shown.length === 0 && <p className="p-4 text-sm text-gray-400">No ingredients found.</p>}
          {shown.map((i) => {
            const chip = nutritionChip(i.nutrition);
            return (
              <button
                key={i.id}
                onClick={() => onSelect(i)}
                className={`w-full text-left px-3 py-2 flex items-center justify-between gap-3 hover:bg-green-50 ${i.id === currentId ? 'bg-green-50' : ''}`}
              >
                <span className="min-w-0">
                  <span className="block text-sm text-gray-800 truncate">{i.name}</span>
                  {i.nutrition && (
                    <span className="block text-xs text-gray-400">
                      values per {i.nutrition.basis.amount} {BASIS_LABEL[i.nutrition.basis.unit] ?? i.nutrition.basis.unit}
                    </span>
                  )}
                </span>
                <span className={`text-xs px-2 py-0.5 rounded-full whitespace-nowrap ${chip.cls}`}>{chip.text}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
