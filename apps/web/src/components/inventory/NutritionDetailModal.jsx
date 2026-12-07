import { useQuery } from '@tanstack/react-query';
import { X, Apple } from 'lucide-react';
import {
  NUTRIENTS, NUTRITION_SOURCES, formatBasis, formatNutrient, nutritionSourceLabel, errorMessage,
} from './inventoryConstants';

const CHANGE_LABELS = { CREATED: 'Entered manually', IMPORTED: 'Imported from USDA', EDITED: 'Edited' };

const fmtDate = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

function ValuesTable({ values }) {
  return (
    <table className="w-full text-sm">
      <tbody className="divide-y divide-gray-100">
        {NUTRIENTS.map((n) => {
          const v = values[n.key];
          const unknown = v === null || v === undefined;
          return (
            <tr key={n.key}>
              <td className="py-1.5 text-gray-600">{n.label}</td>
              <td className={`py-1.5 text-right tabular-nums ${unknown ? 'text-gray-400 italic' : 'text-gray-900 font-medium'}`}>
                {formatNutrient(v)}{!unknown && <span className="text-gray-500 font-normal"> {n.unit}</span>}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// Read-only view of an ingredient's nutrition plus its change history.
export default function NutritionDetailModal({ api, ingredient, onClose }) {
  const n = ingredient.nutrition;
  const { data: history = [], isLoading, isError, error } = useQuery({
    queryKey: ['inventory', 'nutrition-history', ingredient.id, n?.version ?? 0],
    queryFn: () => api.listNutritionHistory(ingredient.id),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold text-gray-900 flex items-center gap-2">
            <Apple size={16} className="text-green-700" />
            Nutrition — {ingredient.name}
          </h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600" aria-label="Close"><X size={16} /></button>
        </div>

        {!n ? (
          <p className="text-sm text-gray-600 bg-gray-50 border rounded px-3 py-2">
            No nutrition information has been entered for this ingredient. Recipes that use it will be marked
            as missing nutrition.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <span className={`px-2 py-0.5 rounded-full text-xs font-medium border ${NUTRITION_SOURCES[n.source]?.badge ?? ''}`}>
                {nutritionSourceLabel(n)}
              </span>
              <span className="text-xs text-gray-500">Values are for {formatBasis(n.basis)}</span>
              <span className="text-xs text-gray-400">· version {n.version}</span>
            </div>
            {n.basis.weight_g !== null && (
              <p className="text-xs text-gray-500 mb-1">That amount weighs {formatNutrient(n.basis.weight_g)} g.</p>
            )}
            {n.usda && (
              <p className="text-xs text-gray-500 mb-1">
                USDA food #{n.usda.fdc_id}{n.usda.description ? ` — ${n.usda.description}` : ''}
                {n.usda.data_type ? ` (${n.usda.data_type})` : ''}
              </p>
            )}
            {n.missing.length > 0 && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2 my-2">
                {n.missing.length} value{n.missing.length === 1 ? ' is' : 's are'} not entered. Recipes using this
                ingredient will show those totals as incomplete, not as zero.
              </p>
            )}
            <ValuesTable values={n.values} />
          </>
        )}

        <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mt-5 mb-2">Change history</h3>
        {isLoading ? (
          <p className="text-sm text-gray-400">Loading…</p>
        ) : isError ? (
          <p className="text-sm text-red-600">{errorMessage(error, "Couldn't load the history.")}</p>
        ) : history.length === 0 ? (
          <p className="text-sm text-gray-400">No changes recorded.</p>
        ) : (
          <ul className="space-y-2">
            {history.map((h) => (
              <li key={h.id} className="text-sm border rounded px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-gray-800">v{h.version} · {CHANGE_LABELS[h.change_type] ?? h.change_type}</span>
                  <span className="text-xs text-gray-400">{fmtDate(h.changed_at)}</span>
                </div>
                <p className="text-xs text-gray-500">
                  by {h.changed_by_name ?? 'unknown user'} · values for {formatBasis(h.snapshot.basis)}
                  {h.snapshot.usda ? ` · USDA #${h.snapshot.usda.fdc_id}` : ''}
                </p>
              </li>
            ))}
          </ul>
        )}

        <div className="flex justify-end mt-5">
          <button onClick={onClose} className="px-4 py-2 text-sm rounded border border-gray-300 hover:bg-gray-50">Close</button>
        </div>
      </div>
    </div>
  );
}
