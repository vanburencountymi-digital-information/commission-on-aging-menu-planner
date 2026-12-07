import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Plus, Trash2, Search, ArrowLeft, Wand2, Sparkles, Link2, X, ChevronDown, ChevronRight, Check, AlertTriangle, Circle,
} from 'lucide-react';
import { recipesApi } from '../lib/api';
import USDASearchModal from '../components/recipes/USDASearchModal';
import InventoryPickerModal, { useInventoryOptions } from '../components/recipes/InventoryPickerModal';
import IngredientSearchBox from '../components/recipes/IngredientSearchBox';
import InstructionSteps from '../components/recipes/InstructionSteps';
import { RECIPE_UNITS as UNITS, checkLineUnit, defaultRecipeUnit } from '../lib/recipeUnits';
import { btnPrimary, btnSecondary, inputCls, labelCls, card } from '../components/panel/theme';

const CATEGORIES = ['HOT_ENTREE', 'COLD_ENTREE', 'SIDE', 'FRUIT', 'BREAD', 'DESSERT'];
const PROTEIN_GROUPS = ['CHICKEN', 'FISH', 'BEEF', 'PORK', 'EGG', 'LEGUME', 'OTHER'];
const SEASONS_LIST = ['SPRING', 'SUMMER', 'FALL', 'WINTER'];
const VENDORS = ['GFS', 'OTHER', 'LOCAL', 'SYSCO'];

const prettyCategory = (c) => c.split('_').map((w) => w[0] + w.slice(1).toLowerCase()).join(' ');
const EMPTY_ING = (over = {}) => ({
  ingredient_name: '', quantity_per_100_svgs: '', unit: 'oz',
  usda_fdc_id: null, _usdaDesc: '', _usdaReason: null,
  inventory_ingredient_id: null,
  vendor: 'GFS', gfs_product_code: '', case_size: '', order_unit: '',
  ...over,
});

function Field({ label, children, required, hint }) {
  return (
    <div>
      <label className={labelCls}>
        {label}{required && <span className="text-red-500 ml-0.5">*</span>}
      </label>
      {children}
      {hint && <p className="text-xs text-gray-500 mt-1">{hint}</p>}
    </div>
  );
}

function SectionCard({ n, title, hint, action, children }) {
  return (
    <section className={`${card} p-5 mb-5`}>
      <div className="flex items-start justify-between gap-4 mb-4">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 w-6 h-6 rounded-full bg-green-700 text-white text-xs font-semibold flex items-center justify-center flex-shrink-0">{n}</span>
          <div>
            <h2 className="text-base font-semibold text-gray-900">{title}</h2>
            {hint && <p className="text-sm text-gray-500 mt-0.5">{hint}</p>}
          </div>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export default function RecipeEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const isNew = !id;

  // Load existing recipe data for edit mode
  const { data: existing, isLoading } = useQuery({
    queryKey: ['recipe', id],
    queryFn: () => recipesApi.get(id),
    enabled: !isNew,
  });

  // Form state — populated from existing recipe once loaded
  const [form, setForm] = useState(null);
  const [ingredients, setIngredients] = useState(null);
  const [usdaModalIdx, setUsdaModalIdx] = useState(null);
  const [inventoryModalIdx, setInventoryModalIdx] = useState(null);
  const [openRow, setOpenRow] = useState(null);
  const [moreDetails, setMoreDetails] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const inventoryOptions = useInventoryOptions();
  const inventoryItem = (invId) => (inventoryOptions.data ?? []).find((i) => i.id === invId);
  const [errors, setErrors] = useState({});
  const [autoLinking, setAutoLinking] = useState(false);
  const [autoLinkResult, setAutoLinkResult] = useState(null);

  async function handleAutoLink() {
    const unlinked = ingredients.filter(i => i.ingredient_name.trim() && !i.usda_fdc_id);
    if (unlinked.length === 0) { setAutoLinkResult('All ingredients already linked.'); return; }
    setAutoLinking(true);
    setAutoLinkResult(null);
    let linked = 0, aiLinked = 0, notFound = 0;
    const updated = [...ingredients];
    for (let i = 0; i < updated.length; i++) {
      const ing = updated[i];
      if (!ing.ingredient_name.trim() || ing.usda_fdc_id) continue;
      try {
        const result = await recipesApi.usdaAiLink(
          ing.ingredient_name.trim(),
          form?.name ?? '',
          form?.category ?? '',
        );
        if (result?.fdcId) {
          updated[i] = {
            ...ing,
            usda_fdc_id:  result.fdcId,
            _usdaDesc:    result.description ?? '',
            _usdaReason:  result.reason ?? null,
          };
          linked++;
          if (result.reason) aiLinked++;
        } else {
          notFound++;
        }
      } catch {
        notFound++;
      }
      // Small delay to avoid hammering USDA + Claude APIs
      await new Promise(r => setTimeout(r, 200));
    }
    setIngredients(updated);
    setAutoLinking(false);
    setAutoLinkResult(
      `Linked ${linked} ingredient${linked !== 1 ? 's' : ''}` +
      (aiLinked > 0 ? ` (${aiLinked} AI-selected)` : '') +
      (notFound > 0 ? `, ${notFound} not found` : '') +
      '.'
    );
  }

  // Initialise form once existing recipe loads
  if (!isNew && existing && form === null) {
    setForm({
      name: existing.name,
      category: existing.category,
      base_servings: existing.base_servings,
      serving_size_oz: existing.serving_size_oz ?? '',
      serving_utensil: existing.serving_utensil ?? '',
      cooking_temp_f: existing.cooking_temp_f ?? '',
      internal_temp_f: existing.internal_temp_f ?? '',
      instructions: existing.instructions ?? '',
      protein_group: existing.protein_group ?? '',
      seasons: existing.seasons ?? [],
      source: existing.source ?? '',
      is_active: existing.is_active ?? true,
    });
    setIngredients((existing.ingredients ?? []).map(ing => ({
      ingredient_name:       ing.ingredient_name,
      quantity_per_100_svgs: ing.quantity_per_100_svgs,
      unit:                  ing.unit,
      usda_fdc_id:           ing.usda_fdc_id           ?? null,
      inventory_ingredient_id: ing.inventory_ingredient_id ?? null,
      _usdaDesc:             '',
      _usdaReason:           null,
      vendor:                ing.vendor                ?? 'GFS',
      gfs_product_code:      ing.gfs_product_code      ?? '',
      case_size:             ing.case_size             ?? '',
      order_unit:            ing.order_unit            ?? '',
    })));
  }

  if (isNew && form === null) {
    setForm({
      name: '', category: 'HOT_ENTREE', base_servings: 100,
      serving_size_oz: '', serving_utensil: '', cooking_temp_f: '',
      internal_temp_f: '', instructions: '', protein_group: '',
      seasons: [], source: '', is_active: true,
    });
    setIngredients([]);
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        ...form,
        base_servings: Number(form.base_servings) || 100,
        serving_size_oz:  form.serving_size_oz  !== '' ? Number(form.serving_size_oz)  : null,
        cooking_temp_f:   form.cooking_temp_f   !== '' ? Number(form.cooking_temp_f)   : null,
        internal_temp_f:  form.internal_temp_f  !== '' ? Number(form.internal_temp_f)  : null,
        protein_group: form.protein_group || null,
        source:        form.source || null,
      };

      let recipe;
      if (isNew) {
        recipe = await recipesApi.create(payload);
      } else {
        recipe = await recipesApi.update(id, payload);
      }

      const ingPayload = ingredients
        .filter(i => i.ingredient_name.trim())
        .map(i => ({
          ingredient_name:       i.ingredient_name.trim(),
          quantity_per_100_svgs: Number(i.quantity_per_100_svgs) || 0,
          unit:                  i.unit,
          usda_fdc_id:           i.usda_fdc_id           ?? null,
          inventory_ingredient_id: i.inventory_ingredient_id ?? null,
          vendor:                i.vendor                || 'GFS',
          gfs_product_code:      i.gfs_product_code?.trim() || null,
          case_size:             i.case_size?.trim()     || null,
          order_unit:            i.order_unit?.trim()    || null,
        }));
      await recipesApi.setIngredients(recipe.id, ingPayload);

      // Auto-recalculate nutrition profile if any ingredients have USDA FDC IDs
      // Recipes with Inventory links use the strict calculation on the recipe page instead
      // (nothing is recalculated automatically for them).
      const hasUsda = ingPayload.some(i => i.usda_fdc_id);
      const hasInventoryLinks = ingPayload.some(i => i.inventory_ingredient_id);
      if (hasUsda && !hasInventoryLinks) {
        try { await recipesApi.recalculate(recipe.id); } catch { /* non-fatal */ }
      }

      return recipe;
    },
    onSuccess: (recipe) => {
      qc.invalidateQueries({ queryKey: ['recipes'] });
      qc.invalidateQueries({ queryKey: ['recipe', recipe.id] });
      navigate(`/recipes/${recipe.id}`);
    },
  });

  const named = (ingredients ?? []).filter((i) => i.ingredient_name.trim());
  const badQty = (i) => !(Number(i.quantity_per_100_svgs) > 0);
  const linkedCount = named.filter((i) => i.inventory_ingredient_id).length;
  const unitProblems = named.filter((i) => i.inventory_ingredient_id && checkLineUnit(i.unit, inventoryItem(i.inventory_ingredient_id)).level === 'warn').length;
  const checklist = form ? [
    { ok: form.name.trim().length > 0, label: 'Recipe has a name', required: true },
    { ok: named.length > 0, label: 'At least one ingredient', required: true },
    { ok: named.length > 0 && !named.some(badQty), label: 'Every ingredient has a quantity', required: true },
    { ok: form.instructions.trim().length > 0, label: 'Instructions added', required: false },
  ] : [];

  function handleSave() {
    setSubmitted(true);
    const errs = {};
    if (!form.name.trim()) errs.name = 'Give the recipe a name';
    if (!form.category)     errs.category = 'Required';
    if (Object.keys(errs).length > 0) { setErrors(errs); window.scrollTo?.({ top: 0 }); return; }
    if (named.some(badQty)) { setErrors({}); return; }
    setErrors({});
    saveMutation.mutate();
  }

  function setField(key, val) {
    setForm(f => ({ ...f, [key]: val }));
    if (errors[key]) setErrors(e => ({ ...e, [key]: undefined }));
  }

  function toggleSeason(s) {
    setForm(f => ({
      ...f,
      seasons: f.seasons.includes(s) ? f.seasons.filter(x => x !== s) : [...f.seasons, s],
    }));
  }

  function setIng(i, key, val) {
    setIngredients(list => list.map((r, idx) => idx === i ? { ...r, [key]: val } : r));
  }

  const addFromInventory = (inv) => setIngredients((list) => [...list, EMPTY_ING({
    ingredient_name: inv.name, inventory_ingredient_id: inv.id, unit: defaultRecipeUnit(inv.unit),
  })]);
  const addCustom = (name) => setIngredients((list) => [...list, EMPTY_ING({ ingredient_name: name })]);
  function removeIng(i) { setIngredients(list => list.filter((_, idx) => idx !== i)); setOpenRow(null); }

  function handleUsdaSelect(food) {
    setIngredients(list => list.map((r, idx) =>
      idx === usdaModalIdx
        ? { ...r, usda_fdc_id: food.fdcId, _usdaDesc: food.description,
            ingredient_name: r.ingredient_name || food.description }
        : r
    ));
    setUsdaModalIdx(null);
  }

  if (!isNew && isLoading) return <div className="p-8 text-sm text-gray-400">Loading…</div>;
  if (!form) return null;

  const back = () => navigate(isNew ? '/recipes' : `/recipes/${id}`);

  return (
    <div className="flex flex-col h-full overflow-hidden bg-gray-50">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-3 border-b bg-white flex-shrink-0">
        <div className="flex items-center gap-3">
          <button onClick={back} className="p-1.5 rounded-md text-gray-400 hover:text-gray-700 hover:bg-gray-100" aria-label="Back">
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <p className="text-xs font-medium text-green-800 uppercase tracking-wide">Recipes</p>
            <h1 className="text-lg font-semibold text-gray-900 leading-tight">{isNew ? 'New recipe' : `Edit ${existing?.name ?? 'recipe'}`}</h1>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={back} className={btnSecondary}>Cancel</button>
          <button onClick={handleSave} disabled={saveMutation.isPending} className={btnPrimary}>
            {saveMutation.isPending ? 'Saving…' : 'Save recipe'}
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-6xl mx-auto p-6 grid grid-cols-1 lg:grid-cols-[1fr_17rem] gap-6 items-start">
          <div>
            {saveMutation.isError && (
              <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
                {saveMutation.error?.response?.data?.error ?? 'Failed to save recipe.'}
              </div>
            )}

            {/* 1. Basics */}
            <SectionCard n="1" title="Recipe basics" hint="Start with the name and type of dish. Everything else is optional.">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <Field label="Recipe name" required>
                    <input value={form.name} onChange={e => setField('name', e.target.value)} autoFocus={isNew}
                      placeholder="e.g. Baked chicken with herbs"
                      className={`${inputCls} ${errors.name ? 'border-red-400' : ''}`} />
                    {errors.name && <p className="text-xs text-red-600 mt-1">{errors.name}</p>}
                  </Field>
                </div>
                <Field label="Category" required>
                  <select value={form.category} onChange={e => setField('category', e.target.value)} className={inputCls}>
                    {CATEGORIES.map(c => <option key={c} value={c}>{prettyCategory(c)}</option>)}
                  </select>
                </Field>
                <Field label="Servings this recipe makes" hint="Quantities below are always entered for 100 servings.">
                  <input type="number" min="1" value={form.base_servings} onChange={e => setField('base_servings', e.target.value)} className={inputCls} />
                </Field>
              </div>

              <button type="button" onClick={() => setMoreDetails(v => !v)}
                className="mt-4 flex items-center gap-1 text-sm text-green-800 hover:underline">
                {moreDetails ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                {moreDetails ? 'Hide more details' : 'More details (serving size, temperatures, seasons…)'}
              </button>
              {moreDetails && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
                  <Field label="Protein group">
                    <select value={form.protein_group} onChange={e => setField('protein_group', e.target.value)} className={inputCls}>
                      <option value="">None</option>
                      {PROTEIN_GROUPS.map(g => <option key={g} value={g}>{prettyCategory(g)}</option>)}
                    </select>
                  </Field>
                  <Field label="Serving size (oz)">
                    <input type="number" step="0.01" value={form.serving_size_oz} onChange={e => setField('serving_size_oz', e.target.value)} className={inputCls} />
                  </Field>
                  <Field label="Serving utensil">
                    <input value={form.serving_utensil} onChange={e => setField('serving_utensil', e.target.value)} placeholder="e.g. 4 oz ladle" className={inputCls} />
                  </Field>
                  <Field label="Source">
                    <input value={form.source} onChange={e => setField('source', e.target.value)} placeholder="Where the recipe came from" className={inputCls} />
                  </Field>
                  <Field label="Cooking temperature (°F)">
                    <input type="number" value={form.cooking_temp_f} onChange={e => setField('cooking_temp_f', e.target.value)} className={inputCls} />
                  </Field>
                  <Field label="Internal temperature (°F)">
                    <input type="number" value={form.internal_temp_f} onChange={e => setField('internal_temp_f', e.target.value)} className={inputCls} />
                  </Field>
                  <div className="sm:col-span-2">
                    <label className={labelCls}>Seasons</label>
                    <div className="flex gap-2 flex-wrap">
                      {SEASONS_LIST.map(s => (
                        <button key={s} type="button" onClick={() => toggleSeason(s)}
                          className={`px-3 py-1 text-xs rounded-full border transition-colors ${form.seasons.includes(s) ? 'bg-green-700 text-white border-green-700' : 'text-gray-600 border-gray-300 hover:border-green-600'}`}>
                          {prettyCategory(s)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <label className="sm:col-span-2 flex items-center gap-2 text-sm text-gray-700">
                    <input type="checkbox" checked={form.is_active} onChange={e => setField('is_active', e.target.checked)} className="rounded accent-green-700" />
                    Active recipe (available to put on the calendar)
                  </label>
                </div>
              )}
            </SectionCard>

            {/* 2. Ingredients */}
            <SectionCard
              n="2"
              title="Ingredients"
              hint="Search the Inventory and click an ingredient to add it. Enter how much is needed to make 100 servings."
              action={(
                <button onClick={handleAutoLink} disabled={autoLinking || named.length === 0}
                  title="Automatically match USDA food records for ingredients that have none"
                  className="flex items-center gap-1 text-xs text-gray-500 hover:text-green-800 disabled:opacity-40 whitespace-nowrap">
                  <Wand2 className="w-3.5 h-3.5" />
                  {autoLinking ? 'Matching…' : 'Auto-match USDA'}
                </button>
              )}
            >
              <IngredientSearchBox onPick={addFromInventory} onAddCustom={addCustom} />
              {autoLinkResult && (
                <p className="text-xs text-violet-700 bg-violet-50 border border-violet-200 rounded px-3 py-1.5 mt-3 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 flex-shrink-0" />{autoLinkResult}
                </p>
              )}

              {ingredients.length === 0 ? (
                <div className="mt-4 border border-dashed border-gray-300 rounded-xl py-8 text-center">
                  <p className="text-sm text-gray-600">No ingredients yet</p>
                  <p className="text-xs text-gray-400 mt-1">Use the search box above to add the first one.</p>
                </div>
              ) : (
                <div className="mt-4 border border-gray-200 rounded-xl divide-y divide-gray-100">
                  <div className="hidden sm:grid grid-cols-[1fr_6rem_6.5rem_5.5rem] gap-3 px-3 py-2 bg-gray-50 rounded-t-xl text-xs font-medium text-gray-500 uppercase tracking-wide">
                    <span>Ingredient</span><span>Quantity</span><span>Unit</span><span className="text-right">&nbsp;</span>
                  </div>
                  {ingredients.map((ing, i) => {
                    const item = ing.inventory_ingredient_id ? inventoryItem(ing.inventory_ingredient_id) : null;
                    const linked = Boolean(ing.inventory_ingredient_id);
                    const check = linked ? checkLineUnit(ing.unit, item) : null;
                    const qtyBad = submitted && ing.ingredient_name.trim() && badQty(ing);
                    const perServing = Number(ing.quantity_per_100_svgs) > 0 ? Math.round((Number(ing.quantity_per_100_svgs) / 100) * 1000) / 1000 : null;
                    const expanded = openRow === i;
                    return (
                      <div key={i} className="px-3 py-3">
                        <div className="grid grid-cols-1 sm:grid-cols-[1fr_6rem_6.5rem_5.5rem] gap-3 items-start">
                          <div className="min-w-0">
                            <input
                              value={ing.ingredient_name}
                              onChange={e => setIng(i, 'ingredient_name', e.target.value)}
                              placeholder="Ingredient name"
                              aria-label={`Ingredient ${i + 1} name`}
                              className="w-full text-sm font-medium text-gray-900 border border-transparent hover:border-gray-300 focus:border-green-600 rounded px-1.5 py-1 outline-none"
                            />
                            <div className="flex items-center gap-2 mt-1 px-1.5 flex-wrap">
                              {linked ? (
                                <>
                                  <span className="inline-flex items-center gap-1 text-xs text-green-800 bg-green-50 px-2 py-0.5 rounded-full">
                                    <Link2 size={11} />From Inventory{item && item.name !== ing.ingredient_name ? `: ${item.name}` : ''}
                                  </span>
                                  <button onClick={() => setInventoryModalIdx(i)} className="text-xs text-gray-500 hover:text-green-800 hover:underline">Change</button>
                                  <button onClick={() => setIng(i, 'inventory_ingredient_id', null)} title="Unlink from Inventory" className="text-xs text-gray-400 hover:text-red-600 flex items-center gap-0.5"><X size={11} />Unlink</button>
                                </>
                              ) : (
                                <>
                                  <span className="text-xs text-gray-500">Not in Inventory</span>
                                  <button onClick={() => setInventoryModalIdx(i)} className="text-xs text-green-800 hover:underline flex items-center gap-1"><Link2 size={11} />Link to Inventory</button>
                                </>
                              )}
                            </div>
                          </div>
                          <div>
                            <input
                              type="number" step="0.001" min="0"
                              value={ing.quantity_per_100_svgs}
                              onChange={e => setIng(i, 'quantity_per_100_svgs', e.target.value)}
                              placeholder="0"
                              aria-label={`Ingredient ${i + 1} quantity`}
                              className={`${inputCls} ${qtyBad ? 'border-red-400' : ''}`}
                            />
                            {perServing !== null && <p className="text-[11px] text-gray-400 mt-0.5">{perServing} {ing.unit} each serving</p>}
                          </div>
                          <select value={ing.unit} onChange={e => setIng(i, 'unit', e.target.value)} aria-label={`Ingredient ${i + 1} unit`} className={inputCls}>
                            {UNITS.map(u => <option key={u} value={u}>{u}</option>)}
                          </select>
                          <div className="flex items-center justify-end gap-0.5">
                            <button onClick={() => setOpenRow(expanded ? null : i)} aria-expanded={expanded}
                              title="More options" className="p-1.5 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100">
                              {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                            </button>
                            <button onClick={() => removeIng(i)} aria-label={`Remove ingredient ${i + 1}`} className="p-1.5 rounded text-gray-400 hover:text-red-600 hover:bg-red-50"><Trash2 size={16} /></button>
                          </div>
                        </div>
                        {qtyBad && <p className="text-xs text-red-600 mt-1 px-1.5">Enter how much is needed (more than 0).</p>}
                        {check && check.level !== 'ok' && (
                          <p className={`text-xs mt-2 px-2 py-1.5 rounded flex items-start gap-1.5 ${check.level === 'warn' ? 'bg-amber-50 text-amber-800' : 'bg-gray-50 text-gray-600'}`}>
                            <AlertTriangle size={13} className="mt-0.5 flex-shrink-0" />{check.message}
                          </p>
                        )}
                        {expanded && (
                          <div className="mt-3 p-3 bg-gray-50 rounded-lg space-y-3">
                            <div className="flex items-center gap-2 flex-wrap">
                              <button onClick={() => setUsdaModalIdx(i)}
                                title={ing.usda_fdc_id ? `FDC #${ing.usda_fdc_id}${ing._usdaDesc ? ` — ${ing._usdaDesc}` : ''}` : 'Search USDA FoodData Central'}
                                className={`px-2.5 py-1.5 rounded border text-xs flex items-center gap-1.5 ${ing.usda_fdc_id ? 'border-green-600 text-green-800 bg-green-50' : 'border-gray-300 text-gray-600 bg-white hover:border-green-600'}`}>
                                <Search className="w-3.5 h-3.5" />
                                {ing.usda_fdc_id ? `USDA #${ing.usda_fdc_id}` : 'Match a USDA food record'}
                                {ing._usdaReason && <Sparkles className="w-3 h-3 opacity-70" />}
                              </button>
                              <span className="text-xs text-gray-400">Only used by the older nutrition calculation.</span>
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                              <select value={ing.vendor || ''} onChange={e => setIng(i, 'vendor', e.target.value)} aria-label="Vendor" className="text-xs border border-gray-300 rounded px-2 py-1.5 bg-white">
                                {VENDORS.map(v => <option key={v} value={v}>{v}</option>)}
                                <option value="">Untagged</option>
                              </select>
                              <input value={ing.gfs_product_code} onChange={e => setIng(i, 'gfs_product_code', e.target.value)} placeholder="Product code" aria-label="Product code" className="text-xs border border-gray-300 rounded px-2 py-1.5 bg-white" />
                              <input value={ing.case_size} onChange={e => setIng(i, 'case_size', e.target.value)} placeholder='Case size, e.g. "6×5 lb"' aria-label="Case size" className="text-xs border border-gray-300 rounded px-2 py-1.5 bg-white" />
                              <input value={ing.order_unit} onChange={e => setIng(i, 'order_unit', e.target.value)} placeholder="Order unit" aria-label="Order unit" className="text-xs border border-gray-300 rounded px-2 py-1.5 bg-white" />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </SectionCard>

            {/* 3. Instructions */}
            <SectionCard n="3" title="Instructions" hint="Add one step at a time. Tick “critical control point” on food-safety steps, such as a safe internal temperature.">
              <InstructionSteps value={form.instructions} onChange={(v) => setField('instructions', v)} />
            </SectionCard>
          </div>

          {/* Side summary */}
          <aside className="lg:sticky lg:top-6 space-y-4">
            <div className={`${card} p-4`}>
              <h3 className="text-sm font-semibold text-gray-900 mb-3">Before you save</h3>
              <ul className="space-y-2">
                {checklist.map((c) => (
                  <li key={c.label} className="flex items-start gap-2 text-sm">
                    {c.ok
                      ? <Check size={16} className="text-green-700 mt-0.5 flex-shrink-0" />
                      : <Circle size={16} className={`mt-0.5 flex-shrink-0 ${c.required ? 'text-amber-500' : 'text-gray-300'}`} />}
                    <span className={c.ok ? 'text-gray-700' : c.required ? 'text-gray-900' : 'text-gray-500'}>
                      {c.label}{!c.required && !c.ok && <span className="text-gray-400"> (optional)</span>}
                    </span>
                  </li>
                ))}
              </ul>
              <button onClick={handleSave} disabled={saveMutation.isPending} className={`${btnPrimary} w-full mt-4`}>
                {saveMutation.isPending ? 'Saving…' : 'Save recipe'}
              </button>
            </div>

            <div className={`${card} p-4`}>
              <h3 className="text-sm font-semibold text-gray-900 mb-2">Nutrition</h3>
              {named.length === 0 ? (
                <p className="text-sm text-gray-500">Add ingredients to see how nutrition will be calculated.</p>
              ) : (
                <>
                  <p className="text-sm text-gray-700">
                    <span className="font-semibold">{linkedCount}</span> of <span className="font-semibold">{named.length}</span> ingredients are from Inventory.
                  </p>
                  {linkedCount < named.length && (
                    <p className="text-xs text-amber-800 bg-amber-50 rounded px-2 py-1.5 mt-2">
                      Ingredients that aren’t from Inventory can’t be verified. Link them to get complete nutrition.
                    </p>
                  )}
                  {unitProblems > 0 && (
                    <p className="text-xs text-amber-800 bg-amber-50 rounded px-2 py-1.5 mt-2">
                      {unitProblems} ingredient{unitProblems > 1 ? 's use' : ' uses'} a unit that can’t be converted. See the notes in the list.
                    </p>
                  )}
                  <p className="text-xs text-gray-500 mt-2">After saving, open the recipe and choose “Calculate nutrition”.</p>
                </>
              )}
            </div>
          </aside>
        </div>
      </div>

      {inventoryModalIdx !== null && (
        <InventoryPickerModal
          currentId={ingredients[inventoryModalIdx]?.inventory_ingredient_id}
          onSelect={(inv) => {
            setIngredients((list) => list.map((r, idx) => (idx === inventoryModalIdx
              ? { ...r, inventory_ingredient_id: inv.id, ingredient_name: r.ingredient_name.trim() ? r.ingredient_name : inv.name }
              : r)));
            setInventoryModalIdx(null);
          }}
          onClose={() => setInventoryModalIdx(null)}
        />
      )}

      {usdaModalIdx !== null && (
        <USDASearchModal
          onSelect={handleUsdaSelect}
          onClose={() => setUsdaModalIdx(null)}
        />
      )}
    </div>
  );
}
