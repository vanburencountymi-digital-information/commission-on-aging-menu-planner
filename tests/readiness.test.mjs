import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {buildReadiness,loadReadiness,validateReadinessRange} from '../apps/api/services/nutritionReadiness.js';
import {NUTRIENTS} from '../apps/api/services/nutritionCoverage.js';
import {readinessCsv} from '../apps/web/src/lib/readinessExport.js';
const base={id:'r',name:'Example',category:'HOT_ENTREE',is_active:true,pork_status:'NOT_PRESENT',fish_status:'NOT_PRESENT',dietary_reviewed_at:'2026-12-07',updated_at:'2026-12-07',ingredients:[{ingredient_name:'Beans',usda_fdc_id:123,quantity_per_100_svgs:100,unit:'g'}],profile:{...Object.fromEntries(NUTRIENTS.map(key=>[key,0])),coverage_verified:true,last_calculated_at:'2026-12-07'}};
test('readiness range rejects malformed, rolled-over, reversed and excessive dates',()=>{
 assert.equal(validateReadinessRange('2026-12-07','2027-01-06'),true);
 for(const [from,to] of [['2026-02-30','2026-03-01'],['2026-12-07','2026-12-06'],['2026-01-01','2026-12-31'],['','bad']])assert.equal(validateReadinessRange(from,to),false);
});
test('complete zero values remain known and issues are not invented',()=>{
 const row=buildReadiness([base],[]).recipes[0];assert.deepEqual(row.issues,[]);assert.deepEqual(row.missing_nutrients,[]);
});
test('ingredient diagnostics identify links, quantities, units, and conversions',()=>{
 const row=buildReadiness([{...base,ingredients:[{ingredient_name:'Mystery',quantity_per_100_svgs:0,unit:''},{ingredient_name:'Beans',usda_fdc_id:1,quantity_per_100_svgs:1,unit:'each'}]}],[]).recipes[0];
 assert.deepEqual(row.ingredient_issues[0].reasons,['USDA link missing','Positive quantity needed','Unit missing']);assert.deepEqual(row.ingredient_issues[1].reasons,['Unit conversion needs attention']);
});
test('missing profiles, legacy zeros, unresolved declarations and changed dates are flagged',()=>{
 const row=buildReadiness([{...base,profile:{...base.profile,coverage_verified:false,last_calculated_at:'2026-01-01'},custom_dietary:[{ingredient:'eggs',status:'UNKNOWN'}]}],[]).recipes[0];
 assert.equal(row.missing_nutrients.length,NUTRIENTS.length);assert.equal(row.review_needed,true);assert.equal(row.changed_since_calculation,true);
 assert.equal(buildReadiness([{...base,profile:null,ingredients:[]}],[]).recipes[0].issues.includes('No ingredients'),true);
});
test('scheduled impact sorts first; inactive scheduled recipes are kept and holidays excluded',()=>{
 const result=buildReadiness([{...base,id:'a',name:'A'},{...base,id:'b',name:'B',is_active:false},{...base,id:'c',is_active:false}], [{service_date:'2026-12-16',items:[{recipe_id:'b',meal_type:'HOT'}]},{service_date:'2026-12-17',is_holiday:true,items:[{recipe_id:'a',meal_type:'HOT'}]}]);
 assert.deepEqual(result.recipes.map(row=>row.id),['b','a']);assert.equal(result.components.length,1);assert.equal(result.components[0].missing_components.includes('entrée'),false);
});
test('CSV preserves quoting and neutralizes spreadsheet formulas',()=>{
 const row=buildReadiness([{...base,name:'=HYPERLINK("bad")'}],[]).recipes[0];const csv=readinessCsv([row]);assert.ok(csv.includes('"\'=HYPERLINK(""bad"")"'));assert.ok(csv.startsWith('"Recipe"'));
});
test('readiness SQL works against PostgreSQL schema and excludes archived days',async()=>{
 const db=new PGlite();try{
  const schema=await fs.readFile(new URL('../apps/api/db/migrations/001_initial_schema.sql',import.meta.url),'utf8');await db.exec(schema.replace('CREATE EXTENSION IF NOT EXISTS "pgcrypto";',''));
  for(const file of ['011_dietary_labels.sql'])await db.exec(await fs.readFile(new URL('../apps/api/db/migrations/'+file,import.meta.url),'utf8'));
  await db.exec('ALTER TABLE menu_days ADD COLUMN is_holiday BOOLEAN DEFAULT FALSE');
  const sql=async(strings,...values)=>(await db.query(strings.reduce((a,s,i)=>a+s+(i<values.length?'$'+(i+1):''),''),values)).rows;
  const [r]=await sql`INSERT INTO recipes(name,category) VALUES('Test','HOT_ENTREE') RETURNING *`;
  const [m]=await sql`INSERT INTO menus(year,month) VALUES(2026,12) RETURNING *`;
  const [day]=await sql`INSERT INTO menu_days(menu_id,service_date) VALUES(${m.id},'2026-12-16') RETURNING *`;
  await sql`INSERT INTO menu_day_items(menu_day_id,recipe_id,meal_type) VALUES(${day.id},${r.id},'HOT')`;
  const result=await loadReadiness(sql,'2026-12-01','2026-12-31');assert.equal(result.recipes[0].dates[0],'2026-12-16');assert.equal(result.components.length,1);
  await sql`UPDATE menus SET status='ARCHIVED' WHERE id=${m.id}`;assert.equal((await loadReadiness(sql,'2026-12-01','2026-12-31')).components.length,0);
 }finally{await db.close();}
});
