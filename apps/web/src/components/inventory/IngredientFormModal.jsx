import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import SlideOver from '../panel/SlideOver';
import { btnPrimary, btnSecondary, inputCls, labelCls } from '../panel/theme';
import {
  UNITS, ALLERGENS, unitLabel, formatQuantity, parseQuantityInput, errorMessage, todayLocalIso,
} from './inventoryConstants';
import NutritionFields from './NutritionFields';
import { nutritionFormFrom, validateNutritionForm } from './nutritionForm';

const ALLERGEN_MODES = [
  { value: 'UNKNOWN',       label: 'Not specified',                 help: "Allergen information hasn't been entered yet." },
  { value: 'NONE_VERIFIED', label: 'No known allergens (verified)', help: 'Only choose this after checking the product label.' },
  { value: 'LISTED',        label: 'Contains allergens',            help: 'Select every allergen that applies.' },
];

// Add (ingredient = null) or edit an ingredient. Quantity is NOT editable here
// when editing — stock changes go through Purchase / Usage / Adjust so the
// history stays complete.
export default function IngredientFormModal({ api, ingredient = null, onClose }) {
  const qc = useQueryClient();
  const uid = useId();
  const isEdit = Boolean(ingredient);
  const unitLocked = isEdit && ingredient.has_history;

  const [name, setName] = useState(ingredient?.name ?? '');
  const [unit, setUnit] = useState(ingredient?.unit ?? 'lb');
  const [startQty, setStartQty] = useState('');
  const [mode, setMode] = useState(ingredient?.allergen_status ?? 'UNKNOWN');
  const [selected, setSelected] = useState(() => new Set(ingredient?.allergens ?? []));
  const [nutritionForm, setNutritionForm] = useState(() => nutritionFormFrom(ingredient));
  const [submitted, setSubmitted] = useState(false);

  const mutation = useMutation({
    mutationFn: (payload) => (isEdit
      ? api.updateIngredient(ingredient.id, payload)
      : api.createIngredient(payload)),
    // Wait for the refreshed list before closing, so the new quantity is already showing.
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['inventory'] });
      onClose();
    },
  });

  const nameError = name.trim() ? '' : 'Name is required';
  const qtyCheck = !isEdit && startQty.trim() !== ''
    ? parseQuantityInput(startQty, { unit, allowZero: true })
    : { ok: true };
  const nutritionCheck = validateNutritionForm(nutritionForm);
  const allergenError = mode === 'LISTED' && selected.size === 0 ? 'Choose at least one allergen' : '';

  const toggleAllergen = (code) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(code)) next.delete(code); else next.add(code);
    return next;
  });

  const submit = () => {
    setSubmitted(true);
    if (nameError || !qtyCheck.ok || allergenError || !nutritionCheck.ok) return;
    const payload = {
      name: name.trim(),
      unit,
      allergen_status: mode,
      allergens: mode === 'LISTED' ? ALLERGENS.map((a) => a.code).filter((c) => selected.has(c)) : [],
    };
    // Nutrition is only sent when the section is on. On edit the API ignores it if nothing changed.
    if (nutritionCheck.payload) payload.nutrition = nutritionCheck.payload;
    if (!isEdit && startQty.trim() !== '') {
      payload.initial_quantity = startQty.trim();
      payload.occurred_on = todayLocalIso(); // local date, so the history isn't dated by server time
    }
    mutation.mutate(payload);
  };

  const Section = ({ n, title, hint, children }) => (
    <section className="mb-7">
      <div className="flex items-center gap-2 mb-1">
        <span className="w-5 h-5 rounded-full bg-green-100 text-green-800 text-xs font-semibold flex items-center justify-center">{n}</span>
        <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
      </div>
      {hint && <p className="text-xs text-gray-500 mb-3 ml-7">{hint}</p>}
      <div className="ml-7">{children}</div>
    </section>
  );

  return (
    <SlideOver
      title={isEdit ? `Edit ${ingredient.name}` : 'Add ingredient'}
      subtitle={isEdit ? 'Change the details below. Stock changes are recorded with Purchase, Use or Adjust.' : 'Fill in section 1 to get started. Sections 2 and 3 can be added later.'}
      onClose={onClose}
      width="max-w-2xl"
      footer={(
        <>
          <button onClick={onClose} className={btnSecondary}>Cancel</button>
          <button onClick={submit} disabled={mutation.isPending} className={btnPrimary}>
            {mutation.isPending ? 'Saving…' : isEdit ? 'Save changes' : 'Add ingredient'}
          </button>
        </>
      )}
    >
      <Section n="1" title="Basics" hint="The name recipes will search for, and the unit you count stock in.">
        <div className="space-y-4">
          <div>
            <label htmlFor={`${uid}-name`} className={labelCls}>Ingredient name</label>
            <input
              id={`${uid}-name`}
              type="text"
              value={name}
              maxLength={100}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. All-purpose flour"
              className={inputCls}
              autoFocus
            />
            {submitted && nameError && <p className="text-xs text-red-600 mt-1">{nameError}</p>}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${uid}-unit`} className={labelCls}>Stock unit</label>
              <select id={`${uid}-unit`} value={unit} onChange={(e) => setUnit(e.target.value)} disabled={unitLocked}
                className={`${inputCls} disabled:bg-gray-50 disabled:text-gray-500`}>
                {UNITS.map((u) => <option key={u.code} value={u.code}>{u.label}</option>)}
              </select>
            </div>
            {isEdit ? (
              <div>
                <label className={labelCls}>Quantity on hand</label>
                <p className="text-sm py-2 font-medium text-gray-800 tabular-nums">
                  {formatQuantity(ingredient.quantity_on_hand)} {unitLabel(ingredient.unit)}
                </p>
              </div>
            ) : (
              <div>
                <label htmlFor={`${uid}-qty`} className={labelCls}>Starting quantity (optional)</label>
                <input id={`${uid}-qty`} type="text" inputMode="decimal" value={startQty}
                  onChange={(e) => setStartQty(e.target.value)} placeholder="0" className={inputCls} />
              </div>
            )}
          </div>
          {unitLocked && (
            <p className="text-xs text-gray-500">
              The unit is locked because stock has already been recorded in {unitLabel(ingredient.unit)}.
              To use a different unit, remove this ingredient and add a new one.
            </p>
          )}
          {!qtyCheck.ok && <p className="text-xs text-red-600">{qtyCheck.error}</p>}
        </div>
      </Section>

      <Section n="2" title="Allergens" hint="Be careful here: “verified” should only be chosen after checking the product label.">
        <fieldset>
          <legend className="sr-only">Allergen information</legend>
          <div className="space-y-2">
            {ALLERGEN_MODES.map((m) => (
              <label key={m.value}
                className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors ${mode === m.value ? 'border-green-600 bg-green-50' : 'border-gray-200 hover:bg-gray-50'}`}>
                <input type="radio" name="allergen-mode" value={m.value} checked={mode === m.value}
                  onChange={() => setMode(m.value)} className="mt-1 accent-green-700" />
                <span>
                  <span className="text-sm font-medium text-gray-800">{m.label}</span>
                  <span className="block text-xs text-gray-500">{m.help}</span>
                </span>
              </label>
            ))}
          </div>
          {mode === 'LISTED' && (
            <div className="mt-3 flex flex-wrap gap-2">
              {ALLERGENS.map((a) => (
                <label key={a.code}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-sm cursor-pointer select-none transition-colors ${selected.has(a.code) ? 'bg-green-700 border-green-700 text-white' : 'bg-white border-gray-300 text-gray-700 hover:border-green-600'}`}>
                  <input type="checkbox" checked={selected.has(a.code)} onChange={() => toggleAllergen(a.code)} className="sr-only" />
                  {a.label}
                </label>
              ))}
            </div>
          )}
          {submitted && allergenError && <p className="text-xs text-red-600 mt-2">{allergenError}</p>}
        </fieldset>
      </Section>

      <Section n="3" title="Nutrition" hint="Recipes use these values to calculate nutrition. Leave a box blank if you don’t know it: blank means unknown, not zero.">
        <NutritionFields
          form={nutritionForm}
          onChange={setNutritionForm}
          errors={nutritionCheck.errors}
          submitted={submitted}
          existing={ingredient?.nutrition ?? null}
        />
      </Section>

      {mutation.isError && (
        <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {errorMessage(mutation.error)}
        </p>
      )}
    </SlideOver>
  );
}
