import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { validateDietaryReview, saveDietaryReview } from '../apps/api/services/dietary.js';
import { dietaryStatus, matchesDietaryFilter } from '../apps/web/src/lib/dietary.js';

const reviewer = '00000000-0000-0000-0000-000000000001';
let db;
let sql;
const migration = await fs.readFile(new URL('../apps/api/db/migrations/011_dietary_labels.sql', import.meta.url), 'utf8');
before(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE TABLE nutrition_profiles (id UUID PRIMARY KEY);
    CREATE TABLE users (id UUID PRIMARY KEY);
    CREATE TABLE recipes (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT,
      instructions TEXT, protein_group TEXT, updated_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE recipe_ingredients (id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      recipe_id UUID REFERENCES recipes(id), ingredient_name TEXT);
    INSERT INTO users VALUES ('${reviewer}');
    INSERT INTO recipes (id, name) VALUES ('00000000-0000-0000-0000-000000000002', 'Legacy recipe');
  `);
  await db.exec(migration);
  sql = async (strings, ...values) => {
    const text = strings.reduce((acc, s, i) => acc + s + (i < values.length ? `$${i + 1}` : ''), '');
    const result = await db.query(text, values);
    return result.rows;
  };
  sql.begin = fn => db.transaction(async tx => {
    const tag = async (strings, ...values) => (await tx.query(
      strings.reduce((acc, s, i) => acc + s + (i < values.length ? `$${i + 1}` : ''), ''), values,
    )).rows;
    return fn(tag);
  });
});
after(async () => { await db?.close(); });
async function recipe({ ingredient = 'Beans', protein = null } = {}) {
  const [r] = await sql`INSERT INTO recipes (name, protein_group) VALUES ('Example', ${protein}) RETURNING *`;
  if (ingredient) await sql`INSERT INTO recipe_ingredients (recipe_id, ingredient_name) VALUES (${r.id}, ${ingredient})`;
  return current(r.id);
}
async function current(id) { return (await sql`SELECT * FROM recipes WHERE id = ${id}`)[0]; }
async function review(r, pork = 'NOT_PRESENT', fish = 'NOT_PRESENT') {
  return saveDietaryReview(sql, r.id, { pork_status: pork, fish_status: fish, recipe_version: r.dietary_version }, reviewer);
}
const checked = (pork, fish) => ({ pork_status: pork, fish_status: fish, dietary_reviewed_at: '2026-11-06T12:00:00Z' });

test('rejects missing, invalid, and non-string statuses or versions', () => {
  for (const body of [null, {}, {pork_status: false, fish_status:'UNKNOWN'}, {pork_status:'FREE',fish_status:'UNKNOWN'}, {pork_status:'UNKNOWN',fish_status:'UNKNOWN',recipe_version:'bad'}]) {
    assert.ok(validateDietaryReview(body));
  }
  assert.equal(validateDietaryReview({pork_status:'UNKNOWN',fish_status:'CONTAINS',recipe_version:0}), null);
});
test('missing data and protein group alone never satisfy absence filters', () => {
  for (const r of [undefined, {}, {protein_group:'CHICKEN'}, {pork_status:'NOT_PRESENT'}, {pork_status:'INVALID',dietary_reviewed_at:'today'}]) {
    assert.equal(dietaryStatus(r, 'pork'), 'UNKNOWN');
    for (const filter of ['NO_PORK','NO_FISH','NEITHER']) assert.equal(matchesDietaryFilter(r, filter), false);
    assert.equal(matchesDietaryFilter(r, 'UNVERIFIED'), true);
  }
});
test('filters distinguish pork, fish, both, neither, and partial reviews', () => {
  const pork=checked('CONTAINS','NOT_PRESENT'), fish=checked('NOT_PRESENT','CONTAINS');
  assert.equal(matchesDietaryFilter(pork,'NO_PORK'),false);
  assert.equal(matchesDietaryFilter(pork,'NO_FISH'),true);
  assert.equal(matchesDietaryFilter(fish,'NO_PORK'),true);
  assert.equal(matchesDietaryFilter(fish,'NO_FISH'),false);
  assert.equal(matchesDietaryFilter(checked('CONTAINS','CONTAINS'),'NEITHER'),false);
  assert.equal(matchesDietaryFilter(checked('NOT_PRESENT','NOT_PRESENT'),'NEITHER'),true);
  assert.equal(matchesDietaryFilter(checked('NOT_PRESENT','UNKNOWN'),'NEITHER'),false);
  assert.equal(matchesDietaryFilter(checked('NOT_PRESENT','UNKNOWN'),'UNVERIFIED'),true);
  assert.equal(matchesDietaryFilter({},''),true);
});
test('migration is repeatable and existing records default to unknown', async () => {
  await db.exec(migration);
  const r=await current('00000000-0000-0000-0000-000000000002');
  assert.equal(r.pork_status,'UNKNOWN'); assert.equal(r.fish_status,'UNKNOWN');
  assert.equal(r.dietary_reviewed_at,null);
});
test('review saves independent declarations and reviewer without inventing absence', async () => {
  const result=await review(await recipe(), 'CONTAINS','UNKNOWN');
  assert.equal(result.status,200);
  assert.equal(result.recipe.pork_status,'CONTAINS');
  assert.equal(result.recipe.fish_status,'UNKNOWN');
  assert.equal(result.recipe.dietary_reviewed_by,reviewer);
  assert.ok(result.recipe.dietary_reviewed_at);
  assert.equal((await review({...result.recipe,dietary_version:result.recipe.dietary_version-1})).status,409);
});
test('empty ingredient list cannot be verified', async () => {
  const r=await recipe({ingredient:null});
  assert.equal((await review(r)).status,400);
  assert.equal((await review(r,'CONTAINS','UNKNOWN')).status,400);
  assert.equal((await review(r,'UNKNOWN','UNKNOWN')).status,200);
});
test('conflicting protein-group declarations fail', async () => {
  assert.equal((await review(await recipe({protein:'PORK'}))).status,409);
  assert.equal((await review(await recipe({protein:'FISH'}))).status,409);
});
test('stale review and unknown recipe fail without saving', async () => {
  const r=await recipe();
  await sql`UPDATE recipes SET updated_at = updated_at + interval '1 second' WHERE id=${r.id}`;
  assert.equal((await review(r)).status,409);
  assert.equal((await current(r.id)).pork_status,'UNKNOWN');
  assert.equal((await review({...r,id:'00000000-0000-0000-0000-000000000099'})).status,404);
});
test('ingredient insert, update, delete reset labels and stale review version', async () => {
  for (const action of ['insert','update','delete']) {
    const r=await recipe(); const saved=(await review(r)).recipe;
    if(action==='insert')await sql`INSERT INTO recipe_ingredients (recipe_id,ingredient_name) VALUES (${r.id},'Sauce')`;
    if(action==='update')await sql`UPDATE recipe_ingredients SET ingredient_name='Bacon' WHERE recipe_id=${r.id}`;
    if(action==='delete')await sql`DELETE FROM recipe_ingredients WHERE recipe_id=${r.id}`;
    const changed=await current(r.id);
    assert.equal(changed.pork_status,'UNKNOWN');assert.equal(changed.fish_status,'UNKNOWN');
    assert.equal(changed.dietary_reviewed_by,null);assert.equal(changed.dietary_reviewed_at,null);
    assert.equal((await review(saved)).status,409);
  }
});
test('moving an ingredient invalidates both recipes', async () => {
  const a=(await review(await recipe())).recipe, b=(await review(await recipe())).recipe;
  await sql`UPDATE recipe_ingredients SET recipe_id=${b.id} WHERE recipe_id=${a.id}`;
  assert.equal((await current(a.id)).pork_status,'UNKNOWN');
  assert.equal((await current(b.id)).pork_status,'UNKNOWN');
});
test('recipe name, instructions, and protein edits reset dietary review', async () => {
  for (const statement of ['name=\'New recipe\'','instructions=\'Add fish sauce\'','protein_group=\'FISH\'']) {
    const r=(await review(await recipe())).recipe;
    await db.exec(`UPDATE recipes SET ${statement}, updated_at=clock_timestamp() WHERE id='${r.id}'`);
    assert.equal((await current(r.id)).fish_status,'UNKNOWN');
  }
});
test('resetting both declarations clears verification metadata', async () => {
  const r=(await review(await recipe())).recipe;
  const cleared=(await review(r,'UNKNOWN','UNKNOWN')).recipe;
  assert.equal(cleared.dietary_reviewed_at,null);assert.equal(cleared.dietary_reviewed_by,null);
});
test('database rejects invalid dietary values', async () => {
  const r=await recipe();
  await assert.rejects(sql`UPDATE recipes SET pork_status='SAFE' WHERE id=${r.id}`);
});


test('reviewed menu components persist and are cleared when ingredients change', async () => {
  const r = await recipe();
  const payload = { pork_status: 'UNKNOWN', fish_status: 'UNKNOWN', recipe_version: r.dietary_version, menu_components: ['grain', 'milk', 'grain'] };
  assert.equal(validateDietaryReview(payload), null);
  assert.ok(validateDietaryReview({ ...payload, menu_components: [''] }));
  const saved = await saveDietaryReview(sql, r.id, payload, reviewer);
  assert.deepEqual(saved.recipe.reviewed_menu_components, ['grain', 'milk']);
  await sql`UPDATE recipe_ingredients SET ingredient_name = 'Rice' WHERE recipe_id = ${r.id}`;
  assert.deepEqual((await current(r.id)).reviewed_menu_components, []);
});

test('migration applies to the original application schema', async () => {
  const fresh = new PGlite();
  try {
    const schema = await fs.readFile(new URL('../apps/api/db/migrations/001_initial_schema.sql', import.meta.url), 'utf8');
    // PGlite has built-in gen_random_uuid, but this test does not load pgcrypto.
    await fresh.exec(schema.replace('CREATE EXTENSION IF NOT EXISTS "pgcrypto";', ''));
    await fresh.exec(migration);
    const { rows } = await fresh.query("SELECT coverage_verified FROM nutrition_profiles");
    assert.deepEqual(rows, []);
  } finally {
    await fresh.close();
  }
});


test('custom declarations validate names, duplicates, statuses, and bounds', () => {
  const base = { pork_status: 'UNKNOWN', fish_status: 'UNKNOWN', recipe_version: 0 };
  for (const custom_dietary of [null, {}, [{ingredient:' ',status:'CONTAINS'}], [{ingredient:'Pork',status:'CONTAINS'}], [{ingredient:'milk',status:'safe'}], [{ingredient:'milk',status:'CONTAINS'},{ingredient:' MILK ',status:'UNKNOWN'}], Array.from({length:31},(_,i)=>({ingredient:'item'+i,status:'UNKNOWN'}))]) assert.ok(validateDietaryReview({...base,custom_dietary}));
  assert.equal(validateDietaryReview({...base,custom_dietary:[{ingredient:'Sesame (seeds)',status:'CONTAINS'}]}),null);
});

test('custom declarations persist, support combined filters, and invalidate on ingredient edits', async () => {
  const r = await recipe();
  const saved = await saveDietaryReview(sql,r.id,{pork_status:'UNKNOWN',fish_status:'UNKNOWN',recipe_version:r.dietary_version,custom_dietary:[{ingredient:'  Blueberries  ',status:'CONTAINS'},{ingredient:'milk',status:'NOT_PRESENT'}]},reviewer);
  assert.equal(saved.status,200);
  assert.equal(dietaryStatus(saved.recipe,'BLUEBERRIES'),'CONTAINS');
  assert.equal(matchesDietaryFilter(saved.recipe,{rules:[{ingredient:'blueberries',status:'CONTAINS'},{ingredient:'milk',status:'NOT_PRESENT'}]}),true);
  assert.equal(matchesDietaryFilter(saved.recipe,{rules:[{ingredient:'sesame',status:'NOT_PRESENT'}]}),false);
  assert.equal(matchesDietaryFilter(saved.recipe,{rules:[{ingredient:'sesame',status:'UNKNOWN'}]}),true);
  const stale = await saveDietaryReview(sql,r.id,{pork_status:'UNKNOWN',fish_status:'UNKNOWN',recipe_version:r.dietary_version,custom_dietary:[]},reviewer);
  assert.equal(stale.status,409);
  await sql`UPDATE recipe_ingredients SET ingredient_name='Peanuts' WHERE recipe_id=${r.id}`;
  const updated=await current(r.id);
  assert.deepEqual(updated.custom_dietary,[{ingredient:'blueberries',status:'UNKNOWN'},{ingredient:'milk',status:'UNKNOWN'}]);
  assert.equal(dietaryStatus(updated,'blueberries'),'UNKNOWN');
});

test('custom reviewed declarations require ingredients and are invalidated by recipe edits', async () => {
  const r = await recipe({ingredient:null});
  assert.equal((await saveDietaryReview(sql,r.id,{pork_status:'UNKNOWN',fish_status:'UNKNOWN',recipe_version:r.dietary_version,custom_dietary:[{ingredient:'eggs',status:'NOT_PRESENT'}]},reviewer)).status,400);
  const other=await recipe();
  await saveDietaryReview(sql,other.id,{pork_status:'UNKNOWN',fish_status:'UNKNOWN',recipe_version:other.dietary_version,custom_dietary:[{ingredient:'eggs',status:'CONTAINS'}]},reviewer);
  await sql`UPDATE recipes SET instructions='Add eggs' WHERE id=${other.id}`;
  assert.deepEqual((await current(other.id)).custom_dietary,[{ingredient:'eggs',status:'UNKNOWN'}]);
});

test('legacy clients preserve custom declarations while explicit removal clears them', async () => {
  let r=await recipe();
  r=(await saveDietaryReview(sql,r.id,{pork_status:'UNKNOWN',fish_status:'UNKNOWN',recipe_version:r.dietary_version,custom_dietary:[{ingredient:'sesame',status:'CONTAINS'}]},reviewer)).recipe;
  r=(await review(r,'UNKNOWN','UNKNOWN')).recipe;
  assert.equal(dietaryStatus(r,'sesame'),'CONTAINS');
  r=(await saveDietaryReview(sql,r.id,{pork_status:'UNKNOWN',fish_status:'UNKNOWN',recipe_version:r.dietary_version,custom_dietary:[]},reviewer)).recipe;
  assert.equal(r.dietary_reviewed_at,null);
  assert.deepEqual(r.custom_dietary,[]);
});

test('custom menu components normalize, persist, filter, and require re-review', async()=>{
 const r=await recipe();
 const body={pork_status:'UNKNOWN',fish_status:'UNKNOWN',recipe_version:r.dietary_version,menu_components:[' Whole  Grain ','whole grain','legumes']};
 assert.equal(validateDietaryReview(body),null);
 const saved=(await saveDietaryReview(sql,r.id,body,reviewer)).recipe;
 assert.deepEqual(saved.reviewed_menu_components,['whole grain','legumes']);
 assert.equal(matchesDietaryFilter(saved,{component:'whole grain'}),true);
 assert.equal(matchesDietaryFilter({...saved,dietary_reviewed_at:null},{component:'whole grain'}),false);
 await sql`UPDATE recipe_ingredients SET ingredient_name='New beans' WHERE recipe_id=${r.id}`;
 assert.equal(matchesDietaryFilter(await current(r.id),{component:'whole grain'}),false);
 for(const menu_components of [null,[''],[123],['x'.repeat(61)],Array(31).fill('grain')])assert.ok(validateDietaryReview({...body,menu_components}));
});


test('batch components normalize and merge atomically within limits', async()=>{
 const {parseComponentBatch,mergeComponents}=await import('../apps/web/src/lib/menuComponents.js');
 assert.deepEqual(parseComponentBatch(' Whole  grain, legumes;WHOLE grain\njalapeño'),['whole grain','legumes','jalapeño']);
 assert.throws(()=>parseComponentBatch(' , ; '));
 assert.throws(()=>parseComponentBatch('beans,<script>'));
 assert.throws(()=>parseComponentBatch('a'.repeat(61)));
 assert.deepEqual(mergeComponents(['milk'],['milk','legumes']),['milk','legumes']);
 assert.throws(()=>mergeComponents(Array.from({length:30},(_,i)=>'tag'+i),['extra']));
});
test('browser templates reject malformed data and preserve valid normalized names', async()=>{
 const {readComponentTemplate}=await import('../apps/web/src/lib/menuComponents.js');
 const storage=value=>({getItem:()=>value});
 for(const value of ['invalid','null','{}','[123]','["<script>"]',JSON.stringify(Array(31).fill('milk'))])assert.deepEqual(readComponentTemplate(storage(value)),[]);
 assert.deepEqual(readComponentTemplate(storage('[" Whole Grain ","whole grain","seed, blend"]')),['whole grain','seed, blend']);
 assert.deepEqual(readComponentTemplate({getItem(){throw new Error('blocked')}}),[]);
});
