export const STANDARD_COMPONENTS = ['grain', 'vegetable', 'milk'];
export function parseComponentBatch(raw) {
  const names = String(raw).split(/[,;\n]+/).map(name => name.trim().replace(/\s+/g, ' ').toLowerCase()).filter(Boolean);
  if (!names.length) throw new Error('Enter at least one component.');
  if (names.some(name => !/^[\p{L}\p{N}][\p{L}\p{N} &()’'./-]{0,59}$/u.test(name))) throw new Error('Each component must be 1–60 characters using letters, numbers, spaces, or common punctuation.');
  return [...new Set(names)];
}
export function mergeComponents(available, added) {
  const merged = [...new Set([...available, ...added])];
  if (merged.length > 30) throw new Error('Keep up to 30 components. Remove unused custom components first.');
  return merged;
}
export function readComponentTemplate(storage) {
  try {
    const value = JSON.parse(storage.getItem('coa-menu-component-template-v1'));
    if (!Array.isArray(value) || value.length > 30 || value.some(name => typeof name !== 'string')) return [];
    const names = value.map(name => name.trim().replace(/\s+/g, ' ').toLowerCase());
    if (names.some(name => !/^[\p{L}\p{N}][\p{L}\p{N} &()’'.,/-]{0,59}$/u.test(name))) return [];
    return [...new Set(names)];
  } catch { return []; }
}
