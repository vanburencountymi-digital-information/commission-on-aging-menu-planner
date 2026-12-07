import { test } from 'node:test';
import assert from 'node:assert/strict';
import { restrictionWarnings } from '../apps/api/services/menuDietary.js';
import { REQUIRED_COMPONENTS, validateMenuCompleteness } from '../apps/api/services/menuCompleteness.js';
import { NUTRIENTS, monthlyNutrition, nutritionRows, summarizeNutrition } from '../apps/api/services/nutritionCoverage.js';

test('restriction warnings match ingredient and recipe evidence using whole words', () => {
  const result = restrictionWarnings('Vendor is closed; No blueberries\nNo pork — preference', [
    { recipe_name: 'Cobb Salad with Blueberry Muffin', ingredient_names: [], pork_status: 'NOT_PRESENT', dietary_reviewed_at: 'reviewed' },
    { recipe_name: 'Chili', ingredient_names: ['Ground pork', 'beans'] },
    { recipe_name: 'Porkless stew', ingredient_names: [] },
  ]);
  assert.deepEqual(result.filter(row => row.evidence).map(row => row.evidence), ['Cobb Salad with Blueberry Muffin', 'Ground pork']);
  assert.ok(result.some(row => row.recipe === 'Porkless stew' && row.restriction === 'pork' && !row.evidence));
  assert.ok(!result.some(row => row.recipe.includes('Muffin') && row.restriction === 'pork'));
});

test('restriction warnings respect reviewed declarations and never clear missing data', () => {
  const result = restrictionWarnings('No fish, no pork', [
    { recipe_name: 'Sauce', fish_status: 'CONTAINS', pork_status: 'NOT_PRESENT', dietary_reviewed_at: 'reviewed' },
    { recipe_name: 'Mystery meal', fish_status: 'NOT_PRESENT' },
  ]);
  assert.deepEqual(result.map(row => [row.restriction, row.evidence]),
    [['fish', 'reviewed dietary label'], ['fish', null], ['pork', null]]);
  assert.deepEqual(restrictionWarnings('Use extra fish this week', [{ recipe_name: 'Fish' }]), []);
});

const selections = [
  { recipe_id: 'main', meal_type: 'HOT' },
  { recipe_id: 'grain', meal_type: 'SIDE' },
  { recipe_id: 'vegetable', meal_type: 'SIDE' },
  { recipe_id: 'fruit', meal_type: 'FRUIT' },
  { recipe_id: 'bread', meal_type: 'BREAD' },
  { recipe_id: 'milk', meal_type: 'SIDE' },
];
const recipes = [
  { id: 'main', category: 'HOT_ENTREE' },
  { id: 'grain', reviewed_menu_components: ['grain'] },
  { id: 'vegetable', reviewed_menu_components: ['vegetable'] },
  { id: 'fruit', category: 'FRUIT' },
  { id: 'bread', category: 'BREAD' },
  { id: 'milk', reviewed_menu_components: ['milk'] },
];
const weekday = { service_date: '2026-11-16', items: [selections[0]] };
const proposal = suggestions => [{ service_date: weekday.service_date, suggestions }];

test('complete proposals include existing entries and reviewed components', () => {
  assert.deepEqual(validateMenuCompleteness([weekday], proposal(selections.slice(1)), recipes),
    [{ service_date: weekday.service_date, missing_components: [] }]);
});

test('validator identifies each of the six missing components', () => {
  REQUIRED_COMPONENTS.forEach((component, index) => {
    const days = [{ ...weekday, items: [] }];
    const incomplete = selections.filter((_, itemIndex) => itemIndex !== index);
    assert.deepEqual(validateMenuCompleteness(days, proposal(incomplete), recipes)[0].missing_components, [component]);
  });
});

test('validator flags omitted weekdays and ignores holidays, weekends and invented IDs', () => {
  const days = [weekday, { service_date: '2026-11-17', is_holiday: true }, { service_date: '2026-11-21' }, { service_date: '2026-11-18' }];
  const suggestions = [{ recipe_id: 'invented', meal_type: 'FRUIT' }, { recipe_id: 'main', meal_type: 'BREAD' }];
  const checked = validateMenuCompleteness(days, proposal(suggestions), recipes);
  assert.deepEqual(checked.map(day => day.missing_components), [REQUIRED_COMPONENTS.slice(1), REQUIRED_COMPONENTS]);
});

const items = [{ recipe_id: 'a', recipe_name: 'Beans' }, { recipe_id: 'b', recipe_name: 'Rice' }];
const sampleCheck = () => [{ nutrient: 'sodium_mg', actual: 0, pct: 0, status: 'ok' }];
test('unavailable and partial nutrition cannot generate reassuring compliance statuses', () => {
  const absent = summarizeNutrition(items, {});
  assert.equal(absent.items_count, 2);
  assert.equal(absent.totals.sodium_mg, null);
  assert.equal(nutritionRows(absent, sampleCheck)[0].status, 'unavailable');
  const partial = summarizeNutrition(items, { a: { sodium_mg: '0', coverage_verified: true } });
  assert.equal(partial.totals.sodium_mg, 0);
  assert.deepEqual(partial.contributors.sodium_mg, ['Beans']);
  assert.deepEqual(partial.recipes_without_nutrition, ['Rice']);
  assert.equal(nutritionRows(partial, sampleCheck)[0].status, 'partial');
});

test('monthly averages exclude unavailable values and holidays but retain a verified zero', () => {
  const profile = sodium_mg => ({ ...Object.fromEntries(NUTRIENTS.map(key => [key, 10])), sodium_mg, coverage_verified: true });
  const zero = summarizeNutrition([items[0]], { a: profile(0) });
  const known = summarizeNutrition([items[1]], { b: profile(10) });
  const missing = summarizeNutrition([items[1]], { b: { sodium_mg: 0, coverage_verified: false } });
  const result = monthlyNutrition([zero, known, missing, { ...known, is_holiday: true }]);
  assert.equal(missing.totals.sodium_mg, null);
  assert.equal(result.totals.sodium_mg, 5);
  assert.equal(result.days_with_nutrition, 2);
  assert.equal(result.scheduled_days, 3);
  assert.equal(result.partial, true);
  assert.deepEqual(result.recipes_included, ['Beans', 'Rice']);
});


test('custom ingredient declarations drive warnings without inventing reviewed absence', () => {
  const item={id:'one',recipe_id:'r1',recipe_name:'Example',ingredient_names:[],dietary_reviewed_at:'today',custom_dietary:[{ingredient:'sesame',status:'CONTAINS'},{ingredient:'milk',status:'NOT_PRESENT'}]};
  assert.equal(restrictionWarnings('No sesame',[item])[0].evidence,'reviewed dietary label');
  assert.deepEqual(restrictionWarnings('No milk',[item]),[]);
  assert.equal(restrictionWarnings('No milk',[{...item,dietary_reviewed_at:null}])[0].evidence,null);
  assert.equal(restrictionWarnings('No milk',[{...item,ingredient_names:['Milk']}])[0].evidence,'Milk');
  assert.equal(restrictionWarnings('No sesame (seeds)',[{...item,ingredient_names:['Sesame (seeds)']}])[0].evidence,'Sesame (seeds)');
});

test('restriction matching safely handles Unicode, punctuation, and literal ingredient names', () => {
  const item = {recipe_name:'Example',ingredient_names:['Jalapeño', 'Sesame (seeds)'],id:'i',recipe_id:'r'};
  assert.equal(restrictionWarnings('No jalapeño',[item])[0].evidence,'Jalapeño');
  assert.equal(restrictionWarnings('No sesame (seeds)',[item])[0].evidence,'Sesame (seeds)');
  assert.equal(restrictionWarnings('No milk',[{...item,ingredient_names:['Buttermilk']}])[0].evidence,null);
});

test('descriptive custom components do not replace fixed required component rules',()=>{
 const rows=validateMenuCompleteness([{service_date:'2026-12-16',items:[{recipe_id:'r',meal_type:'SIDE'}]}],[],[{id:'r',category:'SIDE',reviewed_menu_components:['entrée','whole grain','fruit','bread']}]);
 assert.deepEqual(rows[0].missing_components,['entrée','grain','vegetable','fruit','bread','milk']);
});
