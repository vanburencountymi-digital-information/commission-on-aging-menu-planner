import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Plus, Link2 } from 'lucide-react';
import { useInventoryOptions } from './InventoryPickerModal';
import { nutritionChip } from '../../lib/recipeUnits';
import { inputCls } from '../panel/theme';

// "Add an ingredient": type to search the Inventory and click (or press Enter) to add a line.
// If nothing fits, the last choice adds a plain ingredient that is not in Inventory.
export default function IngredientSearchBox({ onPick, onAddCustom }) {
  const { data = [], isLoading, isError } = useInventoryOptions();
  const [term, setTerm] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef(null);
  const q = term.trim().toLowerCase();

  const matches = useMemo(() => {
    const list = data.filter((i) => !q || i.name.toLowerCase().includes(q));
    // names that start with the search first
    list.sort((a, b) => Number(b.name.toLowerCase().startsWith(q)) - Number(a.name.toLowerCase().startsWith(q)) || a.name.localeCompare(b.name));
    return list.slice(0, 8);
  }, [data, q]);
  const showCustom = term.trim().length > 0 && !data.some((i) => i.name.toLowerCase() === q);
  const total = matches.length + (showCustom ? 1 : 0);

  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, []);

  const choose = (idx) => {
    if (idx < matches.length) onPick(matches[idx]);
    else onAddCustom(term.trim());
    setTerm('');
    setOpen(false);
  };

  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, total - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter') { if (open && total > 0) { e.preventDefault(); choose(active); } }
    else if (e.key === 'Escape') setOpen(false);
  };

  return (
    <div ref={box} className="relative">
      <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
      <input
        value={term}
        onChange={(e) => { setTerm(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKey}
        placeholder="Search Inventory and add an ingredient…"
        aria-label="Search Inventory to add an ingredient"
        role="combobox"
        aria-expanded={open}
        className={`${inputCls} pl-9`}
      />
      {open && (
        <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-xl shadow-lg overflow-hidden">
          {isLoading && <p className="px-4 py-3 text-sm text-gray-400">Loading Inventory…</p>}
          {isError && <p className="px-4 py-3 text-sm text-red-600">Couldn’t load Inventory. You can still add ingredients by name.</p>}
          {!isLoading && !isError && matches.length === 0 && !showCustom && <p className="px-4 py-3 text-sm text-gray-500">Inventory is empty. Type a name to add an ingredient.</p>}
          <ul role="listbox" className="max-h-72 overflow-y-auto">
            {matches.map((i, idx) => {
              const chip = nutritionChip(i.nutrition);
              return (
                <li key={i.id} role="option" aria-selected={active === idx}>
                  <button
                    type="button"
                    onMouseEnter={() => setActive(idx)}
                    onClick={() => choose(idx)}
                    className={`w-full text-left px-4 py-2.5 flex items-center justify-between gap-3 ${active === idx ? 'bg-green-50' : ''}`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Link2 size={13} className="text-green-700 flex-shrink-0" />
                      <span className="text-sm text-gray-900 truncate">{i.name}</span>
                    </span>
                    <span className={`text-xs px-2 py-0.5 rounded-full whitespace-nowrap ${chip.cls}`}>{chip.text}</span>
                  </button>
                </li>
              );
            })}
            {showCustom && (
              <li role="option" aria-selected={active === matches.length}>
                <button
                  type="button"
                  onMouseEnter={() => setActive(matches.length)}
                  onClick={() => choose(matches.length)}
                  className={`w-full text-left px-4 py-2.5 flex items-center gap-2 border-t border-gray-100 ${active === matches.length ? 'bg-green-50' : ''}`}
                >
                  <Plus size={13} className="text-gray-500 flex-shrink-0" />
                  <span className="text-sm text-gray-700">Add “{term.trim()}” without Inventory <span className="text-gray-400">(no verified nutrition)</span></span>
                </button>
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
