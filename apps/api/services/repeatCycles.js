import sql from '../db/client.js';

// Per-category recipe repeat cycle ("cooldown"), in calendar days. A recipe
// should not reappear within this many days of another use of the same recipe.
//
// These are the DEFAULTS. Live values are stored in recipe_cooldown_settings
// (migration 012) and edited by NUTRITION_MANAGER / ADMIN; use
// loadRepeatCycles() to read them. If the table doesn't exist yet (migration
// not run), the defaults below are used so nothing breaks.
//
// PLACEHOLDER VALUES: these numbers are demo values, not confirmed by the
// client. Once confirmed, change them here AND in the seed in
// db/migrations/012_repeat_rules.sql.
//
// Repeat tolerance scales with how many options a category has and how
// noticeable repetition is: entrees are the most memorable part of a meal,
// while breads and fruit have small recipe pools where a strict cycle is
// impossible to satisfy.
export const REPEAT_CYCLE_DAYS = {
  HOT_ENTREE:  21,
  COLD_ENTREE: 21,
  SIDE:        10,
  DESSERT:     10,
  FRUIT:        7,
  BREAD:        5,
};

// Fallback for any category not listed above.
export const DEFAULT_REPEAT_CYCLE_DAYS = 21;

// Longest default cycle. Prefer maxRepeatCycle(cycles) with loaded values.
export const MAX_REPEAT_CYCLE_DAYS = Math.max(
  DEFAULT_REPEAT_CYCLE_DAYS,
  ...Object.values(REPEAT_CYCLE_DAYS),
);

export const CATEGORY_LABELS = {
  HOT_ENTREE:  'Hot entrees',
  COLD_ENTREE: 'Cold entrees',
  SIDE:        'Sides',
  DESSERT:     'Desserts',
  FRUIT:       'Fruit',
  BREAD:       'Bread',
};

// Repeat cycle (in days) for a recipe category, with a safe default.
// Pass `cycles` from loadRepeatCycles() to use configured values.
export function repeatCycleFor(category, cycles = REPEAT_CYCLE_DAYS) {
  return cycles[category] ?? DEFAULT_REPEAT_CYCLE_DAYS;
}

export function maxRepeatCycle(cycles = REPEAT_CYCLE_DAYS) {
  return Math.max(DEFAULT_REPEAT_CYCLE_DAYS, ...Object.values(cycles));
}

// Reads configured cooldown days, merged over the defaults.
export async function loadRepeatCycles() {
  try {
    const rows = await sql`SELECT category, cooldown_days FROM recipe_cooldown_settings`;
    const cycles = { ...REPEAT_CYCLE_DAYS };
    for (const r of rows) cycles[r.category] = Number(r.cooldown_days);
    return cycles;
  } catch (err) {
    if (err.code === '42P01') return { ...REPEAT_CYCLE_DAYS }; // table missing — migration 012 not run
    throw err;
  }
}

// Categories subject to the same-week variety rule: the same recipe should
// not appear 3 or more times within one Mon–Fri service week. These are the
// small-pool categories where short cycles alone are not enough to prevent
// a recipe dominating a single week.
export const WEEKLY_REPEAT_CATEGORIES = ['FRUIT', 'BREAD'];

// ---------------------------------------------------------------------------

function toDateStr(v) {
  return v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
}

function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function formatDate(dateStr) {
  return new Date(dateStr + 'T00:00:00Z').toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
}

// Checks whether placing `recipeId` on `serviceDate` falls inside the recipe
// category's cooldown window (± cooldown days, inclusive, across all menus).
// Returns null when allowed, otherwise a violation with a human-readable reason:
//   { recipe_id, recipe_name, category, cooldown_days, conflicting_date,
//     day_gap, available_from, message }
// `available_from` is the first date on/after serviceDate that is more than
// cooldown_days away from every existing use (earlier and later ones).
export async function findCooldownViolation({ recipeId, serviceDate, excludeItemId = null, cycles = null }) {
  const [recipe] = await sql`SELECT id, name, category FROM recipes WHERE id = ${recipeId}`;
  if (!recipe) return null;

  const cooldownDays = repeatCycleFor(recipe.category, cycles ?? await loadRepeatCycles());
  if (cooldownDays <= 0) return null;

  const date = toDateStr(serviceDate);
  // Every use from one cooldown before serviceDate onward: the nearest one is
  // the conflict; all of them are needed to find the next free date.
  const uses = await sql`
    SELECT DISTINCT md.service_date::text AS service_date,
           (md.service_date - ${date}::date) AS day_gap
    FROM menu_day_items mdi
    JOIN menu_days md ON md.id = mdi.menu_day_id
    WHERE mdi.recipe_id = ${recipeId}
      ${excludeItemId ? sql`AND mdi.id != ${excludeItemId}` : sql``}
      AND md.service_date >= ${date}::date - ${cooldownDays}::int
    ORDER BY service_date
  `;
  const hits = uses
    .filter(u => Math.abs(Number(u.day_gap)) <= cooldownDays)
    .sort((a, b) => Math.abs(a.day_gap) - Math.abs(b.day_gap) || a.service_date.localeCompare(b.service_date));
  if (hits.length === 0) return null;

  // Walk forward: while some use is within the cooldown of the candidate date,
  // jump to the day after that use's cooldown ends.
  let availableFrom = date;
  for (const u of uses) {
    if (u.service_date >= addDays(availableFrom, -cooldownDays) &&
        u.service_date <= addDays(availableFrom, cooldownDays)) {
      availableFrom = addDays(u.service_date, cooldownDays + 1);
    }
  }

  const nearest = hits[0];
  const gap = Number(nearest.day_gap);
  const label = CATEGORY_LABELS[recipe.category] ?? recipe.category;
  const usableAgain = `It can be used again starting ${formatDate(availableFrom)}.`;

  let message;
  if (gap === 0) {
    message = `"${recipe.name}" is already on the menu that day. ${label} have a ${cooldownDays}-day cooldown. ${usableAgain}`;
  } else if (gap < 0) {
    message = `"${recipe.name}" was served on ${formatDate(nearest.service_date)} (${-gap} day${gap === -1 ? '' : 's'} earlier). ` +
      `${label} have a ${cooldownDays}-day cooldown. ${usableAgain}`;
  } else {
    message = `"${recipe.name}" is already scheduled on ${formatDate(nearest.service_date)} (${gap} day${gap === 1 ? '' : 's'} later). ` +
      `${label} have a ${cooldownDays}-day cooldown. ${usableAgain}`;
  }

  return {
    recipe_id: recipe.id,
    recipe_name: recipe.name,
    category: recipe.category,
    cooldown_days: cooldownDays,
    conflicting_date: nearest.service_date,
    day_gap: gap,
    available_from: availableFrom,
    message,
  };
}
