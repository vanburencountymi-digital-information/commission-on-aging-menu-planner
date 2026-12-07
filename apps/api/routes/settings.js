import { Router } from 'express';
import sql from '../db/client.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { REPEAT_CYCLE_DAYS, CATEGORY_LABELS, loadRepeatCycles } from '../services/repeatCycles.js';

const router = Router();

const CATEGORIES = Object.keys(REPEAT_CYCLE_DAYS);

async function cooldownRows() {
  const cycles = await loadRepeatCycles();
  let meta = [];
  try {
    meta = await sql`
      SELECT s.category, s.default_days, s.updated_at, u.name AS updated_by_name
      FROM recipe_cooldown_settings s
      LEFT JOIN users u ON u.id = s.updated_by
    `;
  } catch (err) {
    if (err.code !== '42P01') throw err; // table missing → defaults only
  }
  const metaBy = Object.fromEntries(meta.map(m => [m.category, m]));
  return CATEGORIES.map(category => ({
    category,
    label: CATEGORY_LABELS[category] ?? category,
    cooldown_days: cycles[category],
    default_days: metaBy[category]?.default_days ?? REPEAT_CYCLE_DAYS[category],
    updated_at: metaBy[category]?.updated_at ?? null,
    updated_by_name: metaBy[category]?.updated_by_name ?? null,
  }));
}

// GET /api/settings/cooldowns  [NUTRITION_MANAGER, ADMIN, DIETITIAN (read-only)]
// Returns one row per recipe category: cooldown_days (live), default_days,
// and who last changed it and when.
router.get('/cooldowns', requireAuth('NUTRITION_MANAGER', 'ADMIN', 'DIETITIAN'), async (_req, res) => {
  try {
    res.json(await cooldownRows());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load cooldown settings' });
  }
});

// PUT /api/settings/cooldowns  [NUTRITION_MANAGER, ADMIN]
// Body: { cooldowns: { HOT_ENTREE: 21, SIDE: 10, ... } } — any subset of categories.
// Each value must be a whole number of days from 0 (no cooldown) to 365.
router.put('/cooldowns', requireAuth('NUTRITION_MANAGER', 'ADMIN'), async (req, res) => {
  try {
    const input = req.body?.cooldowns;
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return res.status(400).json({ error: 'Body must be { cooldowns: { CATEGORY: days } }' });
    }
    const entries = Object.entries(input);
    if (entries.length === 0) return res.status(400).json({ error: 'No cooldowns provided' });

    for (const [category, days] of entries) {
      if (!CATEGORIES.includes(category)) {
        return res.status(400).json({ error: `Unknown category: ${category}` });
      }
      if (!Number.isInteger(days) || days < 0 || days > 365) {
        return res.status(400).json({ error: `${category}: days must be a whole number from 0 to 365` });
      }
    }

    try {
      await sql.begin(async tx => {
        for (const [category, days] of entries) {
          await tx`
            INSERT INTO recipe_cooldown_settings (category, cooldown_days, default_days, updated_by, updated_at)
            VALUES (${category}::recipe_category, ${days}, ${REPEAT_CYCLE_DAYS[category]}, ${req.user.id}, NOW())
            ON CONFLICT (category) DO UPDATE
              SET cooldown_days = EXCLUDED.cooldown_days,
                  updated_by    = EXCLUDED.updated_by,
                  updated_at    = NOW()
          `;
        }
      });
    } catch (err) {
      if (err.code === '42P01') {
        return res.status(503).json({ error: 'Cooldown settings table is missing — run migration 012 (node apps/api/db/migrate12_repeat_rules.js)' });
      }
      throw err;
    }

    res.json(await cooldownRows());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to save cooldown settings' });
  }
});

export default router;
