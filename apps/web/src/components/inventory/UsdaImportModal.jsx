import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X, Search, Download, RotateCcw } from 'lucide-react';
import { UNITS, errorMessage, parseQuantityInput, todayLocalIso } from './inventoryConstants';

// Search USDA FoodData Central and save a food as an inventory ingredient.
// Nutrition comes from USDA (per 100 g) and is stored by the server — this
// screen never sends nutrition values. Allergens are NOT known from USDA, so
// the new ingredient starts as "Not specified" until someone sets them.
export default function UsdaImportModal({ api, onClose }) {
  const qc = useQueryClient();
  const uid = useId();
  const [query, setQuery] = useState('');
  const [includeBranded, setIncludeBranded] = useState(false);
  const [picked, setPicked] = useState(null); // the search result being imported
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('lb');
  const [startQty, setStartQty] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [done, setDone] = useState(null); // message after a restore

  const search = useMutation({
    mutationFn: () => api.usdaSearch(query.trim(), { includeBranded }),
  });

  const refresh = () => qc.invalidateQueries({ queryKey: ['inventory'] });

  const importIt = useMutation({
    mutationFn: (payload) => api.usdaImport(payload),
    onSuccess: async () => { await refresh(); onClose(); },
  });

  const restore = useMutation({
    mutationFn: (id) => api.restoreIngredient(id),
    onSuccess: async (row) => {
      await refresh();
      setDone(`"${row.name}" was restored to the inventory.`);
      setPicked(null);
    },
  });

  const runSearch = (e) => {
    e.preventDefault();
    setDone(null);
    if (query.trim()) search.mutate();
  };

  const choose = (food) => {
    setPicked(food);
    setName(food.description);
    setSubmitted(false);
    importIt.reset();
  };

  const qtyCheck = startQty.trim() !== ''
    ? parseQuantityInput(startQty, { unit, allowZero: true })
    : { ok: true };
  const nameError = name.trim() ? '' : 'Name is required';

  const submit = () => {
    setSubmitted(true);
    if (nameError || !qtyCheck.ok) return;
    const payload = { fdc_id: picked.fdcId, name: name.trim(), unit };
    if (startQty.trim() !== '') {
      payload.initial_quantity = startQty.trim();
      payload.occurred_on = todayLocalIso();
    }
    importIt.mutate(payload);
  };

  const results = search.data ?? [];
  // A duplicate import is refused by the server; if that item is archived, offer to restore it.
  const dupError = importIt.error?.response?.status === 409 ? importIt.error.response.data : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-xl p-6 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold text-gray-900 flex items-center gap-2">
            <Download size={16} className="text-green-700" />
            Import from USDA
          </h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600" aria-label="Close"><X size={16} /></button>
        </div>

        {done && <p className="text-sm text-green-800 bg-green-50 border border-green-200 rounded px-3 py-2 mb-3">{done}</p>}

        {!picked ? (
          <>
            <form onSubmit={runSearch} className="flex gap-2">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={query}
                  maxLength={100}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="e.g. all-purpose flour"
                  aria-label="Search USDA foods"
                  className="w-full text-sm border rounded-lg pl-9 pr-3 py-2 outline-none focus:border-green-600"
                  autoFocus
                />
              </div>
              <button
                type="submit"
                disabled={search.isPending || !query.trim()}
                className="px-4 py-2 text-sm rounded-lg bg-green-700 text-white hover:bg-green-800 disabled:opacity-50"
              >
                {search.isPending ? 'Searching…' : 'Search'}
              </button>
            </form>
            <label className="flex items-center gap-2 text-xs text-gray-600 mt-2 cursor-pointer">
              <input type="checkbox" checked={includeBranded} onChange={(e) => setIncludeBranded(e.target.checked)} />
              Include branded products (everyday foods are shown by default)
            </label>

            {search.isError && <p className="text-sm text-red-600 mt-3">{errorMessage(search.error, 'USDA search failed.')}</p>}
            {restore.isError && <p className="text-sm text-red-600 mt-3">{errorMessage(restore.error)}</p>}

            {search.isSuccess && results.length === 0 && (
              <p className="text-sm text-gray-400 py-6 text-center">
                No USDA foods found{includeBranded ? '' : ' — try including branded products'}.
              </p>
            )}

            {results.length > 0 && (
              <ul className="mt-3 divide-y border rounded-lg">
                {results.map((f) => {
                  const dup = f.already_imported;
                  return (
                    <li key={f.fdcId} className="flex items-center justify-between gap-3 px-3 py-2">
                      <div className="min-w-0">
                        <p className="text-sm text-gray-800 truncate" title={f.description}>{f.description}</p>
                        <p className="text-xs text-gray-400">
                          {f.dataType ?? 'USDA'}{f.brandOwner ? ` · ${f.brandOwner}` : ''} · #{f.fdcId}
                        </p>
                      </div>
                      {!dup ? (
                        <button onClick={() => choose(f)} className="text-xs px-2.5 py-1 rounded bg-green-50 text-green-800 hover:bg-green-100 whitespace-nowrap">
                          Import
                        </button>
                      ) : dup.archived ? (
                        <button
                          onClick={() => restore.mutate(dup.id)}
                          disabled={restore.isPending}
                          className="flex items-center gap-1 text-xs px-2.5 py-1 rounded bg-amber-50 text-amber-800 hover:bg-amber-100 whitespace-nowrap disabled:opacity-50"
                          title={`"${dup.name}" was imported before and is archived`}
                        >
                          <RotateCcw size={11} /> Archived — restore
                        </button>
                      ) : (
                        <span className="text-xs text-gray-500 whitespace-nowrap" title={dup.name}>Already imported</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-gray-700">
              <span className="font-medium">{picked.description}</span>
              <span className="block text-xs text-gray-400">{picked.dataType ?? 'USDA'} · #{picked.fdcId}</span>
            </p>

            <div>
              <label htmlFor={`${uid}-name`} className="block text-xs font-medium text-gray-600 mb-1">Ingredient name in your inventory</label>
              <input
                id={`${uid}-name`}
                type="text"
                value={name}
                maxLength={100}
                onChange={(e) => setName(e.target.value)}
                className="w-full text-sm border rounded px-3 py-2 outline-none focus:border-green-600"
              />
              <p className="text-xs text-gray-500 mt-1">Rename it to something your kitchen recognises; the USDA description is kept separately.</p>
              {submitted && nameError && <p className="text-xs text-red-600 mt-1">{nameError}</p>}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor={`${uid}-unit`} className="block text-xs font-medium text-gray-600 mb-1">Measurement unit</label>
                <select
                  id={`${uid}-unit`}
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  className="w-full text-sm border rounded px-3 py-2 bg-white outline-none focus:border-green-600"
                >
                  {UNITS.map((u) => <option key={u.code} value={u.code}>{u.label}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor={`${uid}-qty`} className="block text-xs font-medium text-gray-600 mb-1">Starting quantity (optional)</label>
                <input
                  id={`${uid}-qty`}
                  type="text"
                  inputMode="decimal"
                  value={startQty}
                  onChange={(e) => setStartQty(e.target.value)}
                  placeholder="0"
                  className="w-full text-sm border rounded px-3 py-2 outline-none focus:border-green-600"
                />
              </div>
            </div>
            {!qtyCheck.ok && <p className="text-xs text-red-600 -mt-2">{qtyCheck.error}</p>}

            <p className="text-xs text-gray-600 bg-gray-50 border rounded px-3 py-2">
              Nutrition values (per 100 g) are copied from USDA. Anything USDA doesn&rsquo;t report is saved as
              &ldquo;not entered&rdquo;, not zero. USDA doesn&rsquo;t provide allergens, so allergens will show
              &ldquo;Not specified&rdquo; until you set them.
            </p>

            {importIt.isError && (
              <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">
                {errorMessage(importIt.error, 'Import failed.')}
                {dupError?.archived && (
                  <button
                    onClick={() => restore.mutate(dupError.existing_id)}
                    disabled={restore.isPending}
                    className="block mt-1 text-green-800 hover:underline disabled:opacity-50"
                  >
                    Restore the archived ingredient
                  </button>
                )}
              </div>
            )}

            <div className="flex justify-between gap-2">
              <button onClick={() => setPicked(null)} className="px-4 py-2 text-sm rounded border border-gray-300 hover:bg-gray-50">Back to results</button>
              <button
                onClick={submit}
                disabled={importIt.isPending}
                className="px-4 py-2 text-sm rounded bg-green-700 text-white hover:bg-green-800 disabled:opacity-50"
              >
                {importIt.isPending ? 'Importing…' : 'Import ingredient'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
