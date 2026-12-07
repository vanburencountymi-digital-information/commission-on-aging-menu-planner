export const NUTRIENT_LABELS = {calories_kcal:'Calories (kcal)',protein_g:'Protein (g)',fat_total_g:'Total fat (g)',carbohydrate_g:'Carbohydrate (g)',sat_fat_g:'Saturated fat (g)',sodium_mg:'Sodium (mg)',fiber_g:'Fiber (g)',calcium_mg:'Calcium (mg)',vitamin_d_mcg:'Vitamin D (mcg)',vitamin_c_mg:'Vitamin C (mg)',potassium_mg:'Potassium (mg)'};
export function readinessCsv(rows) {
  const cell = value => {
    let text=String(value??'');
    if (/^[\s]*[=+@-]/.test(text))text="'"+text;
    return '"'+text.replaceAll('"','""')+'"';
  };
  const lines=[['Recipe','Service dates','Issues','Missing nutrients','Ingredient fixes','Last calculated']];
  for(const row of rows)lines.push([row.name,row.dates.join('; '),row.issues.join('; '),row.missing_nutrients.map(key=>NUTRIENT_LABELS[key]??key).join('; '),row.ingredient_issues.map(i=>i.name+': '+i.reasons.join(', ')).join('; '),row.last_calculated_at]);
  return lines.map(line=>line.map(cell).join(',')).join('\r\n');
}
