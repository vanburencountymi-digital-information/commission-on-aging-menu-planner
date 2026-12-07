import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle, RefreshCw, Info } from 'lucide-react';
import { recipeNutritionApi } from '../../lib/recipeNutritionApi';

// Shows what kind of nutrition a recipe has, so verified, estimated and
// incomplete values can never be mistaken for each other:
//   VERIFIED    strict calculation from Inventory, all 11 nutrients known
//   INCOMPLETE  strict calculation with missing / unsupported data (not published)
//   ESTIMATED   older (legacy) calculation: conversions are assumed and unknown
//               values counted as 0
const NUTRIENTS = [
  ['calories_kcal', 'Calories', 'kcal'], ['protein_g', 'Protein', 'g'], ['carbohydrate_g', 'Carbohydrate', 'g'],
  ['fat_total_g', 'Total fat', 'g'], ['sat_fat_g', 'Saturated fat', 'g'], ['fiber_g', 'Fiber', 'g'],
  ['sodium_mg', 'Sodium', 'mg'], ['calcium_mg', 'Calcium', 'mg'], ['vitamin_d_mcg', 'Vitamin D', 'mcg'],
  ['vitamin_c_mg', 'Vitamin C', 'mg'], ['potassium_mg', 'Potassium', 'mg'],
];

const fmt = (v) => (v === null || v === undefined ? 'Unknown' : String(Math.round(Number(v) * 100) / 100));
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

const LINE_STATE = {
  UNLINKED: 'Not linked',
  NEEDS_REVIEW: 'Needs review',
  INVALID_QUANTITY: 'Invalid quantity',
  MISSING_INGREDIENT: 'Link broken',
  NO_NUTRITION: 'No nutrition',
  UNSUPPORTED_CONVERSION: 'Unsupported conversion',
  UNKNOWN_UNIT: 'Unknown unit',
  PARTIAL_VALUES: 'Some values missing',
};

function Box({ tone, icon: Icon, title, children }) {
  const tones = {
    green: 'bg-green-50 border-green-200 text-green-800',
    amber: 'bg-amber-50 border-amber-200 text-amber-800',
    red: 'bg-red-50 border-red-200 text-red-800',
    gray: 'bg-gray-50 border-gray-200 text-gray-700',
  };
  return (
    <div className={`flex items-start gap-2 border rounded-lg px-3 py-2 mb-2 ${tones[tone]}`}>
      <Icon className="w-4 h-4 flex-shrink-0 mt-0.5" />
      <div className="text-sm">
        <p className="font-semibold">{title}</p>
        {children && <div className="text-xs mt-0.5 space-y-1">{children}</div>}
      </div>
    </div>
  );
}

function ConfirmReplace({ legacy, fresh, busy, onCancel, onConfirm }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-md p-5">
        <h3 className="font-semibold text-gray-900 mb-1">Replace the older estimate?</h3>
        <p className="text-sm text-gray-600 mb-3">
          This recipe has an older, estimated nutrition profile that Calendar and DRI reports use today. The new
          calculation is complete and verified. Replacing changes the values those reports see.
        </p>
        <table className="w-full text-sm mb-4">
          <thead>
            <tr className="text-xs text-gray-500 text-left">
              <th className="py-1 font-medium">Per serving</th>
              <th className="py-1 font-medium text-right">Older estimate</th>
              <th className="py-1 font-medium text-right">New (verified)</th>
            </tr>
          </thead>
          <tbody>
            {NUTRIENTS.map(([key, label, unit]) => (
              <tr key={key} className="border-t">
                <td className="py-1 text-gray-600">{label}</td>
                <td className="py-1 text-right tabular-nums text-gray-500">{fmt(legacy?.values?.[key])} {unit}</td>
                <td className="py-1 text-right tabular-nums text-gray-900">{fmt(fresh[key])} {unit}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex justify-end gap-2">
          <button onClick={onCancel} className="px-3 py-1.5 text-sm rounded border border-gray-300 hover:bg-gray-50">Keep older estimate</button>
          <button onClick={onConfirm} disabled={busy} className="px-3 py-1.5 text-sm rounded bg-green-700 text-white hover:bg-green-800 disabled:opacity-50">
            {busy ? 'Replacing…' : 'Replace with verified values'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function RecipeNutritionStatus({ recipeId, canEdit, hasLinks }) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(null); // { legacy, result }
  const [note, setNote] = useState('');

  const { data, isError } = useQuery({
    queryKey: ['recipe-nutrition-detail', recipeId],
    queryFn: () => recipeNutritionApi.detail(recipeId),
    enabled: !!recipeId,
    retry: false,
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['recipe-nutrition-detail', recipeId] });
    qc.invalidateQueries({ queryKey: ['recipe-nutrition', recipeId] });
    qc.invalidateQueries({ queryKey: ['nutrition'] });
  };

  const calc = useMutation({
    mutationFn: (confirmReplaceLegacy) => recipeNutritionApi.calculate(recipeId, { confirmReplaceLegacy }),
    onSuccess: (out) => {
      if (out.action === 'NEEDS_CONFIRMATION') {
        setConfirm({ legacy: out.legacy_profile, result: out.result });
        return;
      }
      setConfirm(null);
      const msgs = {
        INSERT_PROFILE: 'Calculated. All values are known, so they are now the recipe’s verified nutrition.',
        UPDATE_PROFILE: 'Calculated. The verified values were saved.',
        DELETE_STRICT_PROFILE: 'Calculated. The recipe is no longer complete, so its previously verified values were removed from Calendar and DRI totals.',
        LEAVE_LEGACY_PROFILE: 'Calculated. The recipe is incomplete. The older estimate is still what Calendar and DRI use.',
        NONE: 'Calculated. The recipe is incomplete, so no nutrition was published.',
      };
      setNote(msgs[out.action] ?? 'Calculated.');
      refresh();
    },
  });

  // Not available (for example migration 015 is not applied yet): behave like before.
  if (isError || !data) return null;
  const { state, saved, profile } = data;
  const problems = (saved?.lines ?? []).filter((l) => l.state !== 'OK');
  const errMsg = calc.error?.response?.data?.error ?? (calc.isError ? 'Calculation failed.' : '');

  return (
    <div className="mb-3">
      {state.kind === 'VERIFIED' && (
        <Box tone="green" icon={CheckCircle} title="Verified nutrition">
          <p>Calculated from Inventory: every ingredient is linked, every conversion is exact and all 11 nutrients are known.
            {saved?.calculated_at && ` Last calculated ${fmtDate(saved.calculated_at)}.`}</p>
        </Box>
      )}

      {state.kind === 'INCOMPLETE' && (
        <Box tone="red" icon={AlertTriangle} title="Incomplete — not verified">
          <p>Some data is missing, so these totals are not complete and are not used in Calendar or DRI totals.</p>
          {state.legacy_profile_in_use ? (
            <p className="font-medium">
              Calendar and DRI reports are still using an older estimate{profile?.last_calculated_at ? ` from ${fmtDate(profile.last_calculated_at)}` : ''}.
              Those values are estimates, not verified nutrition.
            </p>
          ) : (
            <p>This recipe is left out of Calendar and DRI totals and is listed there as missing nutrition.</p>
          )}
        </Box>
      )}

      {state.kind === 'ESTIMATED' && (
        <Box tone="amber" icon={Info} title="Estimated nutrition — not verified">
          <p>These values come from an older calculation: some unit conversions are assumed and any unknown value counts as 0.
            {profile?.last_calculated_at && ` Last calculated ${fmtDate(profile.last_calculated_at)}.`}</p>
          {hasLinks
            ? <p>Run the strict calculation to check whether this recipe can be verified.</p>
            : <p>Link ingredients to Inventory to get verified nutrition.</p>}
        </Box>
      )}

      {state.kind === 'NONE' && hasLinks && (
        <Box tone="gray" icon={Info} title="Nutrition not calculated yet">
          <p>Click Calculate nutrition to check the linked ingredients.</p>
        </Box>
      )}

      {state.stale && (
        <Box tone="amber" icon={AlertTriangle} title="Changed since last calculated">
          <ul className="list-disc pl-4">
            {[...new Set(state.stale_reasons.map((r) => r.message))].map((m) => <li key={m}>{m}</li>)}
          </ul>
          <p>The saved values below are from the earlier calculation. Calculate again to update them.</p>
        </Box>
      )}

      {state.kind === 'INCOMPLETE' && saved && (
        <div className="border rounded-lg p-3 mb-2">
          {problems.length > 0 && (
            <>
              <p className="text-xs font-semibold text-gray-700 mb-1">What needs fixing</p>
              <ul className="mb-3 space-y-1">
                {problems.map((l) => (
                  <li key={l.id} className="text-xs text-gray-700">
                    <span className="font-medium">{l.name}</span>
                    <span className="ml-1 px-1.5 py-0.5 rounded bg-red-50 text-red-700">{LINE_STATE[l.state] ?? l.state}</span>
                    {l.message && <span className="block text-gray-500">{l.message}</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="text-xs font-semibold text-gray-700 mb-1">Partial totals per serving (not verified)</p>
          <p className="text-xs text-gray-500 mb-1">Only known data is added up. Missing values are not counted as 0, so real amounts are at least this much.</p>
          <div className="grid grid-cols-1 text-sm">
            {NUTRIENTS.map(([key, label, unit]) => {
              const complete = saved.nutrient_status?.[key]?.complete;
              return (
                <div key={key} className="flex justify-between py-1 border-b border-gray-100">
                  <span className="text-gray-600">{label}</span>
                  <span className={`tabular-nums ${complete ? 'text-gray-800' : 'text-amber-700'}`}>
                    {complete || saved.per_serving?.[key] === null ? '' : '≥ '}{fmt(saved.per_serving?.[key])} {saved.per_serving?.[key] === null ? '' : unit}
                    {!complete && <span className="ml-1 text-xs">incomplete</span>}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {note && <p className="text-xs text-gray-600 mb-2">{note}</p>}
      {errMsg && <p className="text-xs text-red-600 mb-2">{errMsg}</p>}

      {canEdit && (hasLinks || state.profile_source === 'STRICT') && (
        <button
          onClick={() => { setNote(''); calc.mutate(false); }}
          disabled={calc.isPending}
          className="flex items-center gap-1.5 px-3 py-1.5 text-sm border rounded-md text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          title="Calculate nutrition from the linked Inventory ingredients"
        >
          <RefreshCw className={`w-4 h-4 ${calc.isPending ? 'animate-spin' : ''}`} />
          {calc.isPending ? 'Calculating…' : 'Calculate nutrition'}
        </button>
      )}

      {confirm && (
        <ConfirmReplace
          legacy={confirm.legacy}
          fresh={confirm.result.per_serving}
          busy={calc.isPending}
          onCancel={() => setConfirm(null)}
          onConfirm={() => calc.mutate(true)}
        />
      )}
    </div>
  );
}
