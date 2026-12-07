// Pure logic behind the new Recipe editor (no browser, no database).
//   node --test apps/api/tests/recipeEditorLogic.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { conversionMultiplier } from '../services/nutritionCalc.js';
import { checkLineUnit, unitKind, defaultRecipeUnit, RECIPE_UNITS, nutritionChip } from '../../web/src/lib/recipeUnits.js';
import { parseSteps, stepsToText } from '../../web/src/lib/recipeSteps.js';

const BASES = [
  { amount: 100, unit: 'g', weight_g: null }, { amount: 4, unit: 'oz', weight_g: null }, { amount: 1, unit: 'lb', weight_g: null },
  { amount: 1, unit: 'cup', weight_g: null }, { amount: 1, unit: 'cup', weight_g: 120 }, { amount: 2, unit: 'tbsp', weight_g: null },
  { amount: 240, unit: 'ml', weight_g: null }, { amount: 1, unit: 'l', weight_g: null }, { amount: 1, unit: 'each', weight_g: null },
  { amount: 1, unit: 'each', weight_g: 50 }, { amount: 1, unit: 'serving', weight_g: null }, { amount: 1, unit: 'serving', weight_g: 85 },
];

describe('editor unit warnings agree with the server calculation', () => {
  test('for every editor unit x basis, warn <=> the server cannot convert', () => {
    let n = 0;
    for (const unit of RECIPE_UNITS) {
      for (const basis of BASES) {
        const server = conversionMultiplier(10, unit, basis);
        const client = checkLineUnit(unit, { nutrition: { basis, missing: [] } });
        assert.equal(client.level === 'ok', server.ok, `${unit} vs ${basis.amount} ${basis.unit}${basis.weight_g ? ' +weight' : ''}: client ${client.level}, server ok=${server.ok}`);
        assert.equal(client.level === 'warn', !server.ok);
        if (client.level === 'warn') assert.ok(client.message.length > 10);
        n++;
      }
    }
    assert.equal(n, RECIPE_UNITS.length * BASES.length);
  });
  test('no nutrition in Inventory is informational, never silently fine', () => {
    assert.equal(checkLineUnit('oz', { nutrition: null }).level, 'info');
    assert.equal(checkLineUnit('oz', undefined).level, 'info');
  });
  test('unknown unit is a warning', () => {
    assert.equal(checkLineUnit('handful', { nutrition: { basis: BASES[0], missing: [] } }).level, 'warn');
  });
  test('default unit from stock unit stays a valid editor unit', () => {
    for (const u of ['lb', 'oz', 'cup', 'gal', 'each']) assert.ok(RECIPE_UNITS.includes(defaultRecipeUnit(u)), u);
    assert.equal(defaultRecipeUnit('gal'), 'gallon');
    assert.ok(unitKind(defaultRecipeUnit('gal')));
  });
  test('nutrition chip never calls missing data complete', () => {
    assert.match(nutritionChip(null).text, /No nutrition/);
    assert.match(nutritionChip({ missing: ['sodium_mg'] }).text, /10\/11/);
    assert.match(nutritionChip({ missing: [] }).text, /complete/);
  });
});

describe('instruction steps keep the stored text format', () => {
  test('stored text is one step per line, no numbers, CCP prefix kept', () => {
    const text = stepsToText([{ text: 'Preheat oven', ccp: false }, { text: 'Cook to 165°F', ccp: true }, { text: '  ', ccp: false }]);
    assert.equal(text, 'Preheat oven\nCCP: Cook to 165°F');
  });
  test('older numbered text loads without the numbers, and CCP is detected', () => {
    const steps = parseSteps('1. Preheat oven\n2) Mix\n3. CCP: Cook to 165°F\n\n4. Hold above 135°F (CCP)');
    assert.deepEqual(steps.map((s) => s.text), ['Preheat oven', 'Mix', 'Cook to 165°F', 'Hold above 135°F (CCP)']);
    assert.deepEqual(steps.map((s) => s.ccp), [false, false, true, true]);
  });
  test('round trip is stable and does not double the CCP prefix', () => {
    const once = stepsToText(parseSteps('1. Mix\n2. CCP: Cook to 165°F\n3. Hold (CCP) above 135°F'));
    assert.equal(stepsToText(parseSteps(once)), once);
    assert.ok(!/CCP: .*CCP:/.test(once));
    assert.equal(once, 'Mix\nCCP: Cook to 165°F\nHold (CCP) above 135°F');
  });
  test('the recipe card rule (a line containing CCP is bold) still sees every CCP step', () => {
    const lines = stepsToText(parseSteps('Mix\nCCP: Cook')).split('\n');
    assert.deepEqual(lines.map((l) => /\bCCP\b/i.test(l)), [false, true]);
  });
  test('empty input gives no steps and empty text', () => {
    assert.deepEqual(parseSteps(''), []);
    assert.deepEqual(parseSteps(null), []);
    assert.equal(stepsToText([]), '');
  });
});
