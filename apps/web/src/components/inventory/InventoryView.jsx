import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Package, Plus, Search, Pencil, Trash2, History, SlidersHorizontal, List, X, Download, RotateCcw,
} from 'lucide-react';
import AllergenBadges from './AllergenBadges';
import IngredientFormModal from './IngredientFormModal';
import StockActionModal from './StockActionModal';
import TransactionHistory from './TransactionHistory';
import NutritionDetailModal from './NutritionDetailModal';
import UsdaImportModal from './UsdaImportModal';
import { btnPrimary, btnSecondary, inputCls, card } from '../panel/theme';
import {
  ALLERGEN_LABELS, NUTRIENTS, NUTRITION_SOURCES, unitLabel, formatQuantity, isOutOfStock, errorMessage,
  nutritionSourceLabel,
} from './inventoryConstants';

// Source chip + how complete the values are. "No nutrition" is shown plainly
// so a missing value is never mistaken for zero.
function NutritionCell({ nutrition, onOpen }) {
  if (!nutrition) {
    return (
      <button onClick={onOpen} className="text-xs text-gray-400 hover:text-gray-600 hover:underline" title="No nutrition entered">
        No nutrition
      </button>
    );
  }
  const entered = NUTRIENTS.length - nutrition.missing.length;
  const complete = nutrition.missing.length === 0;
  return (
    <button onClick={onOpen} className="flex items-center gap-1.5 text-left" title="View nutrition details">
      <span className={`px-2 py-0.5 rounded-full text-xs font-medium border ${NUTRITION_SOURCES[nutrition.source]?.badge ?? ''}`}>
        {nutritionSourceLabel(nutrition)}
      </span>
      <span className={`text-xs ${complete ? 'text-gray-500' : 'text-amber-700'}`}>
        {complete ? 'Complete' : `${entered}/${NUTRIENTS.length} values`}
      </span>
    </button>
  );
}

// "Remove" archives the ingredient: it leaves this list but its history is kept.
function RemoveDialog({ api, ingredient, onClose }) {
  const qc = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api.removeIngredient(ingredient.id),
    // Wait for the refreshed list before closing, so the new quantity is already showing.
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['inventory'] });
      onClose();
    },
  });
  const hasStock = !isOutOfStock(ingredient);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-md p-6">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold text-gray-900">Remove ingredient?</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600" aria-label="Close"><X size={16} /></button>
        </div>
        <p className="text-sm text-gray-700">
          <span className="font-medium">{ingredient.name}</span> will be removed from the inventory list.
          Its purchase and usage history is kept.
        </p>
        {hasStock && (
          <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2 mt-3">
            It still has {formatQuantity(ingredient.quantity_on_hand)} {unitLabel(ingredient.unit)} on hand.
            If it was simply used up, record usage instead so it stays in the list as out of stock.
          </p>
        )}
        {remove.isError && <p className="text-sm text-red-600 mt-3">{errorMessage(remove.error)}</p>}
        <div className="flex justify-end gap-2 mt-5">
          <button onClick={onClose} className="px-4 py-2 text-sm rounded border border-gray-300 hover:bg-gray-50">Cancel</button>
          <button
            onClick={() => remove.mutate()}
            disabled={remove.isPending}
            className="px-4 py-2 text-sm rounded bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
          >
            {remove.isPending ? 'Removing…' : 'Remove'}
          </button>
        </div>
      </div>
    </div>
  );
}

function IconButton({ title, onClick, danger = false, children }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className={`p-1.5 rounded text-gray-400 transition-colors ${danger ? 'hover:text-red-500 hover:bg-red-50' : 'hover:text-gray-700 hover:bg-gray-100'}`}
    >
      {children}
    </button>
  );
}

/**
 * The whole Inventory screen. It talks to `api` (see inventoryApi in lib/api.js
 * for the real one) and is told what the signed-in user may do:
 *   canRecord — record purchases and usage
 *   canManage — add / edit / remove ingredients and make adjustments
 */
export default function InventoryView({ api, canManage = false, canRecord = false }) {
  const [tab, setTab] = useState('ingredients');
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState(null);
  const [stockAction, setStockAction] = useState(null); // { ingredient, type }
  const [removing, setRemoving] = useState(null);
  const [historyFor, setHistoryFor] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [nutritionFor, setNutritionFor] = useState(null); // ingredient id
  const [showArchived, setShowArchived] = useState(false);
  const [filter, setFilter] = useState('all'); // all | out | nonutrition | noallergen
  const qc = useQueryClient();

  const { data: ingredients = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: ['inventory', 'ingredients'],
    queryFn: () => api.listIngredients(),
  });

  // Archived ingredients are only listed (and restorable) for people who can manage the inventory.
  const archivedQuery = useQuery({
    queryKey: ['inventory', 'ingredients', 'archived'],
    queryFn: () => api.listIngredients({ archived: true }),
    enabled: canManage && showArchived,
  });
  const restore = useMutation({
    mutationFn: (id) => api.restoreIngredient(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['inventory'] }),
  });
  const nutritionIngredient = ingredients.find((i) => i.id === nutritionFor) ?? null;

  const term = search.trim().toLowerCase();
  const matchesSearch = (i) => !term
    || i.name.toLowerCase().includes(term)
    || (i.allergen_status === 'LISTED'
      && i.allergens.some((a) => (ALLERGEN_LABELS[a] ?? a).toLowerCase().includes(term)));
  const FILTERS = {
    all: () => true,
    out: (i) => isOutOfStock(i),
    nonutrition: (i) => !i.nutrition || i.nutrition.missing.length > 0,
    noallergen: (i) => i.allergen_status === 'UNKNOWN',
  };
  const visible = ingredients.filter((i) => matchesSearch(i) && FILTERS[filter](i));
  const counts = Object.fromEntries(Object.entries(FILTERS).map(([k, fn]) => [k, ingredients.filter(fn).length]));
  const outCount = ingredients.filter(isOutOfStock).length;
  // If the ingredient being filtered on was removed, fall back to "All ingredients"
  // so the dropdown and the table never disagree.
  const historyFilter = ingredients.some((i) => i.id === historyFor) ? historyFor : '';

  const showHistory = (ingredientId) => {
    setHistoryFor(ingredientId);
    setTab('history');
  };

  const Stat = ({ id, label, value, tone }) => (
    <button
      type="button"
      onClick={() => { setFilter(id); setTab('ingredients'); }}
      className={`${card} text-left px-4 py-3 transition-colors hover:border-green-600 ${filter === id ? 'border-green-600 ring-2 ring-green-100' : ''}`}
    >
      <p className="text-xs text-gray-500">{label}</p>
      <p className={`text-2xl font-semibold tabular-nums ${tone}`}>{value}</p>
    </button>
  );

  return (
    <div className="h-full overflow-y-auto p-6 bg-gray-50">
      <div className="max-w-6xl mx-auto">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 mb-5">
          <div>
            <p className="text-xs font-medium text-green-800 uppercase tracking-wide">Kitchen</p>
            <h1 className="text-2xl font-semibold text-gray-900">Ingredient Inventory</h1>
            <p className="text-sm text-gray-500 mt-0.5">The master list of ingredients. Recipes pick from here, so keep names, allergens and nutrition up to date.</p>
          </div>
          {canManage && (
            <div className="flex items-center gap-2 flex-shrink-0">
              <button onClick={() => setShowImport(true)} className={btnSecondary} title="Search the USDA database and copy its nutrition into a new ingredient">
                <Download size={15} />
                Import from USDA
              </button>
              <button onClick={() => setShowAdd(true)} className={btnPrimary}>
                <Plus size={15} />
                Add ingredient
              </button>
            </div>
          )}
        </div>

        {/* Summary cards (click one to filter the list) */}
        {!isLoading && !isError && ingredients.length > 0 && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
            <Stat id="all" label="Ingredients" value={counts.all} tone="text-gray-900" />
            <Stat id="out" label="Out of stock" value={counts.out} tone={counts.out ? 'text-red-600' : 'text-gray-900'} />
            <Stat id="nonutrition" label="Need nutrition" value={counts.nonutrition} tone={counts.nonutrition ? 'text-amber-700' : 'text-gray-900'} />
            <Stat id="noallergen" label="Allergens not specified" value={counts.noallergen} tone={counts.noallergen ? 'text-amber-700' : 'text-gray-900'} />
          </div>
        )}

        {/* Tabs */}
        <div className="flex gap-1 border-b border-gray-200 mb-5">
          {[
            { id: 'ingredients', label: 'Ingredients', icon: List },
            { id: 'history', label: 'Stock history', icon: History },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex items-center gap-1.5 px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
                tab === id ? 'border-green-700 text-green-800' : 'border-transparent text-gray-500 hover:text-gray-700'
              }`}
            >
              <Icon size={14} />
              {label}
            </button>
          ))}
        </div>

        {tab === 'history' && (
          <TransactionHistory
            api={api}
            ingredients={ingredients}
            ingredientId={historyFilter}
            onIngredientChange={setHistoryFor}
          />
        )}

        {tab === 'ingredients' && (
          <div>
            <div className="flex items-center justify-between mb-3 gap-3 flex-wrap">
              <div className="relative w-full max-w-sm">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by ingredient or allergen…"
                  aria-label="Search ingredients"
                  className={`${inputCls} pl-9`}
                />
              </div>
              <div className="flex items-center gap-1.5 text-xs">
                {[['all', 'All'], ['out', 'Out of stock'], ['nonutrition', 'Needs nutrition'], ['noallergen', 'No allergen info']].map(([id, label]) => (
                  <button
                    key={id}
                    onClick={() => setFilter(id)}
                    className={`px-3 py-1.5 rounded-full border transition-colors ${filter === id ? 'bg-green-700 border-green-700 text-white' : 'bg-white border-gray-300 text-gray-600 hover:border-green-600'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {isLoading ? (
              <p className="text-sm text-gray-400 py-8 text-center">Loading…</p>
            ) : isError ? (
              <div className="text-center py-12">
                <p className="text-sm text-red-600 mb-2">{errorMessage(error, "Couldn't load the inventory.")}</p>
                <button onClick={() => refetch()} className="text-sm text-green-700 hover:underline">Try again</button>
              </div>
            ) : ingredients.length === 0 ? (
              <div className="text-center py-12 text-gray-400">
                <Package size={32} className="mx-auto mb-2 text-gray-300" />
                <p className="text-sm">No ingredients yet</p>
                {canManage && <p className="text-xs mt-1">Use &ldquo;Add Ingredient&rdquo; to get started.</p>}
              </div>
            ) : visible.length === 0 ? (
              <div className="text-center py-12">
                <p className="text-sm text-gray-500">No ingredients match{search ? <> &ldquo;{search}&rdquo;</> : ' this filter'}.</p>
                <button onClick={() => { setSearch(''); setFilter('all'); }} className="text-sm text-green-800 hover:underline mt-1">Clear search and filters</button>
              </div>
            ) : (
              <div className={`${card} overflow-x-auto`}>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-gray-50 text-xs text-gray-500 uppercase tracking-wide [&>th]:px-4 [&>th]:py-2.5">
                      <th className="text-left font-medium">Ingredient</th>
                      <th className="text-right font-medium">On hand</th>
                      <th className="text-left font-medium">Allergens</th>
                      <th className="text-left font-medium">Nutrition</th>
                      <th><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {visible.map((i) => {
                      const out = isOutOfStock(i);
                      return (
                        <tr key={i.id} className="hover:bg-gray-50/70 [&>td]:px-4">
                          <td className="py-3 font-medium text-gray-800">{i.name}</td>
                          <td className="py-3 text-right whitespace-nowrap">
                            {out && (
                              <span className="mr-2 px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-700">
                                Out of stock
                              </span>
                            )}
                            <span className={`tabular-nums font-semibold ${out ? 'text-red-600' : 'text-gray-900'}`}>
                              {formatQuantity(i.quantity_on_hand)}
                            </span>{' '}
                            <span className="text-gray-500">{unitLabel(i.unit)}</span>
                          </td>
                          <td className="py-3"><AllergenBadges status={i.allergen_status} allergens={i.allergens} /></td>
                          <td className="py-3"><NutritionCell nutrition={i.nutrition} onOpen={() => setNutritionFor(i.id)} /></td>
                          <td className="py-3">
                            <div className="flex items-center justify-end gap-1.5">
                              {canRecord && (
                                <>
                                  <button
                                    onClick={() => setStockAction({ ingredient: i, type: 'PURCHASE' })}
                                    className="text-xs px-2 py-1 rounded bg-green-100 text-green-700 hover:bg-green-200"
                                  >
                                    Purchase
                                  </button>
                                  <button
                                    onClick={() => setStockAction({ ingredient: i, type: 'USAGE' })}
                                    className="text-xs px-2 py-1 rounded bg-amber-100 text-amber-700 hover:bg-amber-200"
                                  >
                                    Use
                                  </button>
                                </>
                              )}
                              {canManage && (
                                <IconButton title="Adjust quantity" onClick={() => setStockAction({ ingredient: i, type: 'ADJUSTMENT' })}>
                                  <SlidersHorizontal size={14} />
                                </IconButton>
                              )}
                              <IconButton title="View history" onClick={() => showHistory(i.id)}><History size={14} /></IconButton>
                              {canManage && (
                                <>
                                  <IconButton title="Edit ingredient" onClick={() => setEditing(i)}><Pencil size={14} /></IconButton>
                                  <IconButton title="Remove ingredient" danger onClick={() => setRemoving(i)}><Trash2 size={14} /></IconButton>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {canManage && (
              <div className="mt-6 border-t pt-4">
                <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer">
                  <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
                  Show removed (archived) ingredients
                </label>
                {showArchived && (
                  archivedQuery.isLoading ? (
                    <p className="text-sm text-gray-400 mt-3">Loading…</p>
                  ) : archivedQuery.isError ? (
                    <p className="text-sm text-red-600 mt-3">{errorMessage(archivedQuery.error, "Couldn't load archived ingredients.")}</p>
                  ) : (archivedQuery.data ?? []).length === 0 ? (
                    <p className="text-sm text-gray-400 mt-3">No archived ingredients.</p>
                  ) : (
                    <ul className="mt-3 divide-y border rounded-lg">
                      {archivedQuery.data.map((a) => (
                        <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2">
                          <span className="text-sm text-gray-600">
                            {a.name}
                            {a.nutrition?.usda && <span className="text-xs text-gray-400"> · USDA #{a.nutrition.usda.fdc_id}</span>}
                          </span>
                          <button
                            onClick={() => restore.mutate(a.id)}
                            disabled={restore.isPending}
                            className="flex items-center gap-1 text-xs px-2.5 py-1 rounded bg-green-50 text-green-800 hover:bg-green-100 disabled:opacity-50"
                          >
                            <RotateCcw size={11} /> Restore
                          </button>
                        </li>
                      ))}
                    </ul>
                  )
                )}
                {restore.isError && <p className="text-sm text-red-600 mt-2">{errorMessage(restore.error)}</p>}
              </div>
            )}

            {!canRecord && !canManage && ingredients.length > 0 && (
              <p className="text-xs text-gray-400 mt-4">You have view-only access to the inventory.</p>
            )}
          </div>
        )}
      </div>

      {showAdd && <IngredientFormModal api={api} onClose={() => setShowAdd(false)} />}
      {editing && <IngredientFormModal api={api} ingredient={editing} onClose={() => setEditing(null)} />}
      {stockAction && (
        <StockActionModal
          api={api}
          ingredient={stockAction.ingredient}
          type={stockAction.type}
          onClose={() => setStockAction(null)}
        />
      )}
      {showImport && <UsdaImportModal api={api} onClose={() => setShowImport(false)} />}
      {nutritionIngredient && (
        <NutritionDetailModal api={api} ingredient={nutritionIngredient} onClose={() => setNutritionFor(null)} />
      )}
      {removing && <RemoveDialog api={api} ingredient={removing} onClose={() => setRemoving(null)} />}
    </div>
  );
}
