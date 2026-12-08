import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Clock } from 'lucide-react';
import { settingsApi } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';

const NO_ROWS = [];

export default function RepeatRules() {
  const { user } = useAuth();
  const canEdit = ['NUTRITION_MANAGER', 'ADMIN'].includes(user?.role);
  const qc = useQueryClient();

  const { data, isLoading, error } = useQuery({
    queryKey: ['cooldowns'],
    queryFn: settingsApi.getCooldowns,
  });
  const rows = data ?? NO_ROWS;

  const [draft, setDraft] = useState({});
  useEffect(() => {
    setDraft(Object.fromEntries(rows.map(r => [r.category, String(r.cooldown_days)])));
  }, [rows]);

  const save = useMutation({
    mutationFn: (cooldowns) => settingsApi.updateCooldowns(cooldowns),
    onSuccess: (data) => qc.setQueryData(['cooldowns'], data),
  });

  const invalid = rows.some(r => {
    const v = draft[r.category];
    return !/^\d+$/.test(v ?? '') || Number(v) > 365;
  });
  const changed = rows.filter(r => draft[r.category] !== String(r.cooldown_days));

  function handleSave() {
    save.mutate(Object.fromEntries(changed.map(r => [r.category, Number(draft[r.category])])));
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="px-6 py-3 border-b bg-white flex-shrink-0">
        <h1 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
          <Clock size={18} className="text-slate-500" /> Recipe Repeat Rules
        </h1>
        <p className="text-xs text-gray-400 mt-0.5">
          A recipe can't be used again within its category's cooldown. Adding one that is still in
          cooldown is blocked with the reason; planners can choose "Add anyway", which is recorded as a
          repeat warning for the dietitian.
        </p>
      </div>

      <div className="flex-1 overflow-auto p-6">
        <div className="max-w-xl bg-white rounded-lg border overflow-hidden">
          {isLoading && <p className="p-4 text-sm text-gray-400">Loading…</p>}
          {error && <p className="p-4 text-sm text-red-600">Could not load repeat rules.</p>}
          {!isLoading && !error && (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b">
                <tr className="text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">
                  <th className="px-4 py-2">Category</th>
                  <th className="px-4 py-2">Cooldown (days)</th>
                  <th className="px-4 py-2">Default</th>
                  <th className="px-4 py-2">Last changed</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.category} className="border-b last:border-b-0">
                    <td className="px-4 py-2 font-medium text-gray-800">{r.label}</td>
                    <td className="px-4 py-2">
                      {canEdit ? (
                        <input
                          type="number"
                          min="0"
                          max="365"
                          value={draft[r.category] ?? ''}
                          onChange={e => setDraft(d => ({ ...d, [r.category]: e.target.value }))}
                          className="w-20 border rounded px-2 py-1 text-sm"
                        />
                      ) : (
                        <span>{r.cooldown_days}</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-gray-400">{r.default_days}</td>
                    <td className="px-4 py-2 text-xs text-gray-400">
                      {r.updated_by_name
                        ? `${r.updated_by_name}, ${new Date(r.updated_at).toLocaleDateString()}`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {canEdit && !isLoading && !error && (
          <div className="max-w-xl mt-3 flex items-center gap-3">
            <button
              onClick={handleSave}
              disabled={invalid || changed.length === 0 || save.isPending}
              className="px-4 py-2 bg-slate-700 hover:bg-slate-800 text-white text-sm font-medium rounded-lg disabled:opacity-40"
            >
              {save.isPending ? 'Saving…' : 'Save changes'}
            </button>
            {invalid && <span className="text-xs text-red-600">Use whole numbers from 0 to 365.</span>}
            {save.isError && (
              <span className="text-xs text-red-600">{save.error.response?.data?.error ?? 'Save failed'}</span>
            )}
            {save.isSuccess && changed.length === 0 && <span className="text-xs text-green-700">Saved.</span>}
          </div>
        )}
        <p className="max-w-xl mt-3 text-xs text-gray-400">
          0 days turns the cooldown off for that category. Changes apply to new additions; recipes
          already on menus are not removed.
        </p>
        <p className="max-w-xl mt-2 text-xs text-amber-700">
          The default values are placeholders until the client confirms them. To change the defaults,
          edit REPEAT_CYCLE_DAYS in apps/api/services/repeatCycles.js and the seed in
          apps/api/db/migrations/012_repeat_rules.sql.
        </p>
      </div>
    </div>
  );
}
