import { useState } from 'react';
import { ArrowUp, ArrowDown, Trash2, Plus, ShieldAlert, FileText, ListOrdered } from 'lucide-react';
import { btnSecondary, inputCls } from '../panel/theme';
import { parseSteps, stepsToText } from '../../lib/recipeSteps';

export default function InstructionSteps({ value, onChange }) {
  const [bulk, setBulk] = useState(false);
  // The list is kept locally so a half-typed (empty) step isn't dropped while typing.
  const [steps, setSteps] = useState(() => { const p = parseSteps(value); return p.length ? p : [{ text: '', ccp: false }]; });

  const commit = (next) => { setSteps(next); onChange(stepsToText(next)); };
  const update = (i, patch) => commit(steps.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));
  const move = (i, d) => {
    const j = i + d; if (j < 0 || j >= steps.length) return;
    const next = [...steps]; [next[i], next[j]] = [next[j], next[i]]; commit(next);
  };
  const remove = (i) => commit(steps.length === 1 ? [{ text: '', ccp: false }] : steps.filter((_, idx) => idx !== i));
  const add = () => setSteps([...steps, { text: '', ccp: false }]);

  if (bulk) {
    return (
      <div>
        <p className="text-xs text-gray-500 mb-2">Paste or type all steps, one per line. Start a line with “CCP:” for a critical control point.</p>
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={10}
          className={`${inputCls} font-mono resize-y`}
          placeholder={'Preheat oven to 350°F\nCCP: Cook chicken to 165°F internal temperature'}
        />
        <button type="button" onClick={() => { const p = parseSteps(value); setSteps(p.length ? p : [{ text: '', ccp: false }]); setBulk(false); }}
          className="mt-2 text-sm text-green-800 hover:underline flex items-center gap-1.5"><ListOrdered size={14} />Back to step-by-step</button>
      </div>
    );
  }

  return (
    <div>
      <ol className="space-y-2">
        {steps.map((s, i) => (
          <li key={i} className={`flex items-start gap-2 rounded-lg border p-2 ${s.ccp ? 'border-amber-300 bg-amber-50' : 'border-gray-200 bg-white'}`}>
            <span className="mt-1.5 w-6 h-6 flex-shrink-0 rounded-full bg-green-100 text-green-800 text-xs font-semibold flex items-center justify-center">{i + 1}</span>
            <div className="flex-1 min-w-0">
              <textarea
                value={s.text}
                onChange={(e) => update(i, { text: e.target.value })}
                rows={2}
                aria-label={`Step ${i + 1}`}
                placeholder={i === 0 ? 'Describe the first step, for example “Preheat oven to 350°F”' : 'Describe this step'}
                className="w-full text-sm border-0 bg-transparent outline-none resize-y focus:ring-0"
              />
              <label className="inline-flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer select-none">
                <input type="checkbox" checked={s.ccp} onChange={(e) => update(i, { ccp: e.target.checked })} className="accent-amber-600" />
                <ShieldAlert size={12} className={s.ccp ? 'text-amber-700' : 'text-gray-400'} />
                Critical control point (food safety check, shown in bold)
              </label>
            </div>
            <div className="flex flex-col">
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move step ${i + 1} up`} className="p-1 text-gray-400 hover:text-gray-700 disabled:opacity-30"><ArrowUp size={14} /></button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === steps.length - 1} aria-label={`Move step ${i + 1} down`} className="p-1 text-gray-400 hover:text-gray-700 disabled:opacity-30"><ArrowDown size={14} /></button>
              <button type="button" onClick={() => remove(i)} aria-label={`Delete step ${i + 1}`} className="p-1 text-gray-400 hover:text-red-600"><Trash2 size={14} /></button>
            </div>
          </li>
        ))}
      </ol>
      <div className="flex items-center gap-3 mt-3">
        <button type="button" onClick={add} className={btnSecondary}><Plus size={14} />Add step</button>
        <button type="button" onClick={() => setBulk(true)} className="text-sm text-gray-600 hover:text-green-800 flex items-center gap-1.5"><FileText size={14} />Paste all steps at once</button>
      </div>
    </div>
  );
}
