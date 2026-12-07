import { STANDARD_COMPONENTS, parseComponentBatch, mergeComponents, readComponentTemplate } from '../../lib/menuComponents';
import { useState } from 'react';
const STANDARD = STANDARD_COMPONENTS;
const PRESETS = ['whole grain', 'legumes', 'protein', 'beverage', 'dessert', 'dairy alternative'];
export default function MenuComponentsEditor({ value, onChange }) {
  const [options, setOptions] = useState([...new Set([...STANDARD, ...value])]);
  const [name, setName] = useState('');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [history, setHistory] = useState([]);
  const [future, setFuture] = useState([]);
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [sort, setSort] = useState(false);
  const [template, setTemplate] = useState(() => { try { return readComponentTemplate(localStorage); } catch { return []; } });
  const [notice, setNotice] = useState('');
  const [rename, setRename] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const saved = useState([...value])[0];
  function apply(selected, available = options) {
    setHistory(rows => [...rows.slice(-19), {selected:[...value], options:[...options]}]);
    setFuture([]); setNotice('');
    setOptions(available); onChange(selected); setError('');
  }
  function normalized(raw) {
    const text = raw.trim().replace(/\s+/g,' ').toLowerCase();
    if (!/^[\p{L}\p{N}][\p{L}\p{N} &()’'.,/-]{0,59}$/u.test(text)) { setError('Enter a component name using 1–60 characters.'); return null; }
    return text;
  }
  function add(raw) {
    try {
      const names = parseComponentBatch(raw);
      const available = mergeComponents(options, names);
      const selected = mergeComponents(value, names);
      if (names.every(name => value.includes(name))) return setError('Those components are already selected.');
      apply(selected, available); setName('');
    } catch (error) { setError(error.message); }
  }
  function travel(from, setFrom, to, setTo) {
    const target = from.at(-1); if (!target) return;
    setTo([...to, {selected:[...value], options:[...options]}]);
    setFrom(from.slice(0,-1)); onChange(target.selected); setOptions(target.options); setError(''); setRename(null);
  }
  const visible = options.filter(v => v.includes(search.trim().toLowerCase()) && (!selectedOnly || value.includes(v)));
  if (sort) visible.sort((a,b) => a.localeCompare(b));
  const changes=[...value.filter(v=>!saved.includes(v)).map(v=>`Added ${v}`),...saved.filter(v=>!value.includes(v)).map(v=>`Removed ${v}`)];
  return <fieldset className="rounded-lg border border-blue-200 bg-blue-50 p-3 space-y-3 text-xs text-gray-700">
    <legend className="font-semibold px-1">Additional menu components</legend>
    <p>Select components confirmed by the ingredient review. Custom tags describe a recipe; they do not change the six required meal components.</p>
    <p aria-live="polite" className="font-medium">{value.length} selected · {options.length} available</p>
    <label className="block">Find a component<input aria-label="Find menu component" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search components…" className="block mt-1 w-full border rounded p-2 bg-white" /></label>
    <div className="flex flex-wrap gap-3 items-center">
      <label><input type="checkbox" checked={selectedOnly} onChange={e=>setSelectedOnly(e.target.checked)} /> Selected only</label>
      <label><input type="checkbox" checked={sort} onChange={e=>setSort(e.target.checked)} /> Sort A–Z</label>
      <button type="button" disabled={!visible.length} className="underline disabled:opacity-40" onClick={()=>apply([...new Set([...value,...visible])])}>Select visible</button>
      <button type="button" disabled={!visible.some(v=>value.includes(v))} className="underline disabled:opacity-40" onClick={()=>apply(value.filter(v=>!visible.includes(v)))}>Deselect visible</button>
    </div>
    <div className="max-h-52 overflow-y-auto space-y-2">
      {visible.map(component=><div key={component} className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 capitalize flex-1"><input type="checkbox" checked={value.includes(component)} onChange={e=>apply(e.target.checked?[...value,component]:value.filter(v=>v!==component))} />{component}</label>
        {!STANDARD.includes(component)&&<><button type="button" aria-label={`Rename component ${component}`} className="text-blue-700 underline" onClick={()=>{setRename(component);setRenameValue(component);}}>Rename</button><button type="button" aria-label={`Remove component ${component}`} className="text-red-700 underline" onClick={()=>apply(value.filter(v=>v!==component),options.filter(v=>v!==component))}>Remove</button></>}
      </div>)}
      {!visible.length&&<p role="status">No matching components. Clear the search or add a new one below.</p>}
    </div>
    {rename&&<div className="flex flex-wrap gap-2"><input aria-label="Rename menu component" value={renameValue} maxLength={60} onChange={e=>setRenameValue(e.target.value)} className="border rounded p-2" /><button type="button" className="text-blue-700 underline" onClick={()=>{const text=normalized(renameValue);if(!text)return;if(options.includes(text)&&text!==rename)return setError('That name already exists.');apply(value.map(v=>v===rename?text:v),options.map(v=>v===rename?text:v));setRename(null);}}>Apply name</button><button type="button" onClick={()=>setRename(null)}>Cancel</button></div>}
    <div className="flex flex-wrap gap-2"><textarea rows={2} aria-label="New menu component" value={name} onChange={e=>setName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();add(name);}}} maxLength={1800} placeholder="Add several: whole grain, legumes, beverage" className="border rounded p-2 bg-white" /><button type="button" onClick={()=>add(name)} className="border rounded bg-white px-3 py-2">Add component</button></div>
    <div className="flex flex-wrap gap-2"><span>Quick add:</span>{PRESETS.filter(v=>!options.includes(v)).map(v=><button type="button" key={v} className="rounded-full border border-blue-200 bg-white px-2 py-1 text-blue-800" onClick={()=>add(v)}>+ {v}</button>)}</div>
    <p>Separate names with commas, semicolons, or new lines. Enter adds them; Shift+Enter starts a new line.</p>
    <div className="flex flex-wrap gap-3">
      <button type="button" disabled={!value.length} onClick={()=>apply([])} className="underline disabled:opacity-40">Clear selections</button>
      <button type="button" disabled={!history.length} className="underline disabled:opacity-40" onClick={()=>travel(history,setHistory,future,setFuture)}>Undo last change</button>
      <button type="button" disabled={!future.length} className="underline disabled:opacity-40" onClick={()=>travel(future,setFuture,history,setHistory)}>Redo change</button>
      <button type="button" disabled={!changes.length} className="underline disabled:opacity-40" onClick={()=>apply([...saved],[...new Set([...STANDARD,...saved,...options])].slice(0,30))}>Restore saved selections</button>
    </div>
    <div className="border-t border-blue-200 pt-2 space-y-2">
      <p className="font-medium">My component template · this browser only</p>
      <p>A template selects tags for review. You must still confirm and save each recipe.</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={!value.length} className="underline disabled:opacity-40" onClick={()=>{try{localStorage.setItem('coa-menu-component-template-v1',JSON.stringify(value));setTemplate([...value]);setNotice('Template saved on this browser.');}catch{setError('Could not save a template on this browser.');}}}>Save selections as template</button>
        <button type="button" disabled={!template.length} className="underline disabled:opacity-40" onClick={()=>{try{apply(mergeComponents(value,template),mergeComponents(options,template));setNotice('Template added. Review the ingredients before saving.');}catch(error){setError(error.message);}}}>Apply template</button>
        <button type="button" disabled={!template.length} className="underline disabled:opacity-40" onClick={()=>{try{localStorage.removeItem('coa-menu-component-template-v1');setTemplate([]);setNotice('Template deleted.');}catch{setError('Could not delete template.');}}}>Delete template</button>
      </div>
      {!!template.length&&<p>Template: {template.join(', ')}</p>}
      {notice&&<p role="status">{notice}</p>}
    </div>
    {error&&<p role="alert" className="text-red-700">{error}</p>}
    {changes.length>0&&<p role="status" className="text-blue-800">Unsaved: {changes.join(' · ')}. Confirm and save the dietary review below.</p>}
  </fieldset>;
}
