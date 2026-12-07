import { useId } from 'react';
import { NUTRIENTS, BASIS_UNITS, basisUnitKind, nutritionSourceLabel } from './inventoryConstants';
import { countEntered } from './nutritionForm';

// The nutrition section of the ingredient form. `form` / `onChange` come from
// IngredientFormModal (see nutritionForm.js). `existing` is the ingredient's
// saved nutrition (null when none) and is only used for the notices.
export default function NutritionFields({ form, onChange, errors, submitted, existing }) {
  const uid = useId();
  const set = (patch) => onChange({ ...form, ...patch });
  const setValue = (key, v) => onChange({ ...form, values: { ...form.values, [key]: v } });
  const kind = basisUnitKind(form.basisUnit);
  const canSwitchOff = !existing; // saved nutrition can't be removed, only corrected

  if (!form.enabled) {
    return (
      <div className="border rounded-lg p-3 bg-gray-50">
        <p className="text-sm font-medium text-gray-800">Nutrition information</p>
        <p className="text-xs text-gray-500 mt-0.5">None entered. Recipes will show this ingredient as missing nutrition.</p>
        <button
          type="button"
          onClick={() => set({ enabled: true })}
          className="mt-2 text-sm text-green-700 hover:underline"
        >
          Enter nutrition manually
        </button>
      </div>
    );
  }

  return (
    <fieldset className="border rounded-lg p-3">
      <legend className="px-1 text-sm font-medium text-gray-800">Nutrition information</legend>

      {existing && (
        <p className="text-xs text-gray-600 mb-2">
          Source: <span className="font-medium">{nutritionSourceLabel(existing)}</span>
          {existing.source === 'USDA' && (
            <> — imported from USDA{existing.usda?.description ? ` (${existing.usda.description})` : ''}.
              {' '}Changing a value marks it as edited and keeps the change history; the original USDA values stay in the history.</>
          )}
        </p>
      )}

      <p className="text-xs text-gray-500 mb-2">
        Leave a box blank if the value is unknown — blank is <span className="font-medium">not</span> the same as 0.
        Type 0 only when the real value is zero.
      </p>

      <div className="grid grid-cols-3 gap-2 mb-1">
        <div>
          <label htmlFor={`${uid}-amt`} className="block text-xs font-medium text-gray-600 mb-1">Values are for</label>
          <input
            id={`${uid}-amt`}
            type="text"
            inputMode="decimal"
            value={form.basisAmount}
            onChange={(e) => set({ basisAmount: e.target.value })}
            className="w-full text-sm border rounded px-2 py-1.5 outline-none focus:border-green-600"
          />
        </div>
        <div>
          <label htmlFor={`${uid}-unit`} className="block text-xs font-medium text-gray-600 mb-1">Unit</label>
          <select
            id={`${uid}-unit`}
            value={form.basisUnit}
            onChange={(e) => set({ basisUnit: e.target.value, weight: basisUnitKind(e.target.value) === 'mass' ? '' : form.weight })}
            className="w-full text-sm border rounded px-2 py-1.5 outline-none focus:border-green-600 bg-white"
          >
            {BASIS_UNITS.map((u) => <option key={u.code} value={u.code}>{u.label}</option>)}
          </select>
        </div>
        {kind !== 'mass' && (
          <div>
            <label htmlFor={`${uid}-wt`} className="block text-xs font-medium text-gray-600 mb-1">Weight in g (optional)</label>
            <input
              id={`${uid}-wt`}
              type="text"
              inputMode="decimal"
              value={form.weight}
              onChange={(e) => set({ weight: e.target.value })}
              placeholder="e.g. 120"
              className="w-full text-sm border rounded px-2 py-1.5 outline-none focus:border-green-600"
            />
          </div>
        )}
      </div>
      {submitted && errors.basisAmount && <p className="text-xs text-red-600">{errors.basisAmount}</p>}
      {submitted && errors.weight && <p className="text-xs text-red-600">{errors.weight}</p>}
      {kind !== 'mass' && (
        <p className="text-xs text-gray-500 mb-2">
          The weight lets recipes convert between weight and volume/count for this ingredient. Without it, those
          conversions are flagged as unsupported — never guessed.
        </p>
      )}

      <div className="grid grid-cols-2 gap-x-3 gap-y-2 mt-2">
        {NUTRIENTS.map((n) => (
          <div key={n.key}>
            <label htmlFor={`${uid}-${n.key}`} className="block text-xs text-gray-600 mb-0.5">
              {n.label} ({n.unit})
            </label>
            <input
              id={`${uid}-${n.key}`}
              type="text"
              inputMode="decimal"
              value={form.values[n.key]}
              onChange={(e) => setValue(n.key, e.target.value)}
              placeholder="Unknown"
              className="w-full text-sm border rounded px-2 py-1.5 outline-none focus:border-green-600"
            />
            {submitted && errors[n.key] && <p className="text-xs text-red-600">{errors[n.key]}</p>}
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between mt-2">
        <span className="text-xs text-gray-400">{countEntered(form)} of {NUTRIENTS.length} values entered</span>
        {canSwitchOff && (
          <button type="button" onClick={() => set({ enabled: false })} className="text-xs text-gray-500 hover:underline">
            Don&rsquo;t enter nutrition
          </button>
        )}
      </div>
    </fieldset>
  );
}
