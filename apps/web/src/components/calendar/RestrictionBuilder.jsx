import { useState } from 'react';

export default function RestrictionBuilder({ notes, onChange }) {
  const [ingredient, setIngredient] = useState('');
  const [error, setError] = useState('');
  const lines = notes.split('\n');
  const restrictions = lines.map((line, index) => ({ line, index })).filter(row => /^\s*no\s+\S/i.test(row.line));
  return <div className="mt-2 space-y-2">
    <div className="flex flex-wrap gap-2">
      {restrictions.map(row => <button key={row.index} type="button" title="Remove this restriction, then save notes" aria-label={`Remove restriction ${row.line.trim()}`} onClick={() => onChange(lines.filter((_, i) => i !== row.index).join('\n'))} className="rounded-full border border-amber-300 bg-white px-2 py-1 text-xs text-amber-900">{row.line.trim()} ×</button>)}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <label className="text-xs text-amber-900">Avoid ingredient
        <input aria-label="Ingredient to avoid" value={ingredient} maxLength={60} placeholder="e.g. sesame" onChange={event => { setIngredient(event.target.value); setError(''); }} className="ml-2 rounded border border-amber-200 bg-white p-1.5" />
      </label>
      <button type="button" className="rounded border border-amber-300 bg-white px-2 py-1.5 text-xs" onClick={() => {
        const name = ingredient.trim().replace(/\s+/g, ' ');
        if (!/^[\p{L}\p{N}][\p{L}\p{N} &()’'.,/-]{0,59}$/u.test(name)) return setError('Enter one ingredient name, up to 60 characters.');
        if (restrictions.some(row => row.line.trim().toLowerCase() === `no ${name.toLowerCase()}`)) return setError('That restriction is already listed.');
        onChange([...lines.filter(line => line.trim()), `No ${name}`].join('\n')); setIngredient(''); setError('');
      }}>Add restriction</button>
    </div>
    {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    <p className="text-xs text-amber-800">Save notes to refresh warnings. Other planning notes are preserved; these checks support ingredient review.</p>
  </div>;
}
