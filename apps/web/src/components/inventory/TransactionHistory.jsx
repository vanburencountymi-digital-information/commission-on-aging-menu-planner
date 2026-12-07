import { useQuery } from '@tanstack/react-query';
import { History } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import {
  TRANSACTION_TYPE_META, unitLabel, formatQuantity, formatSignedQuantity,
} from './inventoryConstants';

// Newest first. Shows every purchase, usage and adjustment with its date,
// signed quantity and the quantity before/after.
export default function TransactionHistory({ api, ingredients, ingredientId, onIngredientChange }) {
  const { data: rows = [], isLoading, isError } = useQuery({
    queryKey: ['inventory', 'transactions', ingredientId || 'all'],
    queryFn: () => api.listTransactions(ingredientId ? { ingredient_id: ingredientId } : {}),
  });

  return (
    <div>
      <div className="flex items-center justify-between mb-3 gap-3">
        <select
          value={ingredientId}
          onChange={(e) => onIngredientChange(e.target.value)}
          className="text-sm border rounded px-3 py-2 outline-none focus:border-blue-400 bg-white"
          aria-label="Filter history by ingredient"
        >
          <option value="">All ingredients</option>
          {ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
        </select>
        <span className="text-xs text-gray-400">
          {rows.length} transaction{rows.length === 1 ? '' : 's'}
        </span>
      </div>

      {isLoading ? (
        <p className="text-sm text-gray-400 py-8 text-center">Loading…</p>
      ) : isError ? (
        <p className="text-sm text-red-600 py-8 text-center">Couldn&apos;t load the history. Please try again.</p>
      ) : rows.length === 0 ? (
        <div className="text-center py-12 text-gray-400">
          <History size={32} className="mx-auto mb-2 text-gray-300" />
          <p className="text-sm">No transactions recorded yet</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-xs text-gray-500 uppercase tracking-wide">
                <th className="text-left pb-2 font-medium">Date</th>
                <th className="text-left pb-2 font-medium">Ingredient</th>
                <th className="text-left pb-2 font-medium">Type</th>
                <th className="text-right pb-2 font-medium">Change</th>
                <th className="text-right pb-2 font-medium">Before → After</th>
                <th className="text-left pb-2 font-medium pl-4">Note</th>
                <th className="text-left pb-2 font-medium">By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((t) => {
                const meta = TRANSACTION_TYPE_META[t.transaction_type];
                const label = unitLabel(t.ingredient_unit);
                const positive = Number(t.quantity_change) > 0;
                return (
                  <tr key={t.id}>
                    <td className="py-2 text-gray-600 whitespace-nowrap">{format(parseISO(t.occurred_on), 'MMM d, yyyy')}</td>
                    <td className="py-2 font-medium text-gray-800">
                      {t.ingredient_name}
                      {t.ingredient_archived && <span className="ml-1.5 text-xs font-normal text-gray-400">(removed)</span>}
                    </td>
                    <td className="py-2">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${meta?.badge ?? 'bg-gray-100 text-gray-600'}`}>
                        {meta?.label ?? t.transaction_type}
                      </span>
                    </td>
                    <td className={`py-2 text-right tabular-nums font-medium whitespace-nowrap ${positive ? 'text-green-700' : 'text-amber-700'}`}>
                      {formatSignedQuantity(t.quantity_change)} {label}
                    </td>
                    <td className="py-2 text-right tabular-nums text-gray-500 whitespace-nowrap">
                      {formatQuantity(t.quantity_before)} → {formatQuantity(t.quantity_after)}
                    </td>
                    <td className="py-2 pl-4 text-xs text-gray-500 max-w-xs truncate" title={t.note ?? ''}>{t.note || '—'}</td>
                    <td className="py-2 text-xs text-gray-500">{t.created_by_name || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
