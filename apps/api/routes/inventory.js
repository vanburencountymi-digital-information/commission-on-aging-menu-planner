import { Router } from 'express';
import sql from '../db/client.js';
import { requireAuth } from '../middleware/requireAuth.js';
import {
  isValidUuid,
  parseQuantity,
  toDbDecimal,
  validateIngredientInput,
  validateTransactionInput,
  applyTransaction,
} from '../services/inventoryRules.js';
import {
  shapeIngredientRow,
  nutritionFromRow,
  nutritionFromUsda,
  nutritionSnapshot,
  sameNutrition,
  parseFdcId,
} from '../services/inventoryNutrition.js';
import { searchFoodsForImport, getFoodForImport } from '../services/usda.js';

// Ingredient Inventory — kitchen stock on hand and its history, plus the
// nutrition information kept for each ingredient (imported from USDA or typed
// in by hand).
// Separate from recipe_ingredients and frozen_stock: nothing here reads or
// writes those tables, and recipes do not deduct from inventory.

const router = Router();

// Who can do what (mirrors the Frozen Stock pattern; enforced here, not just in the UI).
const VIEW_ROLES   = ['NUTRITION_MANAGER', 'DIETITIAN', 'ADMIN', 'KITCHEN_STAFF'];
const RECORD_ROLES = ['NUTRITION_MANAGER', 'ADMIN', 'KITCHEN_STAFF']; // purchases + usage
const MANAGE_ROLES = ['NUTRITION_MANAGER', 'ADMIN'];                  // add/edit/remove/restore, nutrition, USDA import, adjustments

// Thrown inside a DB transaction to abort it with a specific HTTP response.
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendError(res, err, fallbackMessage) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err.code === '23505') {
    // Two people importing the same USDA food at the same moment.
    if (String(err.message).includes('uq_inventory_ingredients_usda_fdc')) {
      return res.status(409).json({ error: 'That USDA food has already been imported' });
    }
    return res.status(409).json({ error: 'An active ingredient with that name already exists' });
  }
  console.error(err);
  return res.status(500).json({ error: fallbackMessage });
}

// Same wording the existing USDA routes use for a missing/rejected key.
function sendUsdaError(res, err, fallbackMessage) {
  const message = String(err.message ?? '');
  if (message.includes('USDA_API_KEY') || /\b(401|403)\b/.test(message)) {
    return res.status(503).json({ error: 'USDA service unavailable — check USDA_API_KEY' });
  }
  if (err.status === 404) return res.status(404).json({ error: 'That food was not found in USDA FoodData Central' });
  console.error(err);
  return res.status(502).json({ error: fallbackMessage });
}

// The columns every ingredient response needs: the stock fields, whether it has
// any history, and the nutrition columns (turned into one `nutrition` object by
// shapeIngredientRow). `db` is either `sql` or a transaction handle.
function ingredientColumns(db) {
  return db`
    i.id, i.name, i.unit, i.quantity_on_hand, i.allergen_status, i.allergens,
    i.created_at, i.updated_at,
    i.nutrition_source, i.nutrition_manually_edited,
    i.usda_fdc_id, i.usda_description, i.usda_data_type, i.usda_imported_at,
    i.nutrition_basis_amount, i.nutrition_basis_unit, i.nutrition_basis_weight_g,
    i.calories_kcal, i.protein_g, i.carbohydrate_g, i.fat_total_g, i.sat_fat_g, i.fiber_g,
    i.sodium_mg, i.calcium_mg, i.vitamin_d_mcg, i.vitamin_c_mg, i.potassium_mg,
    i.nutrition_version, i.nutrition_updated_at,
    EXISTS (SELECT 1 FROM inventory_transactions t WHERE t.ingredient_id = i.id) AS has_history
  `;
}

// One ingredient plus whether it has any history yet. Active only by default.
// `db` is either `sql` or a transaction handle.
async function fetchIngredient(db, id) {
  const [row] = await db`
    SELECT ${ingredientColumns(db)}
    FROM inventory_ingredients i
    WHERE i.id = ${id} AND i.is_active
  `;
  return shapeIngredientRow(row);
}

// Insert a new ingredient and, if it starts with stock, the first history entry.
// A starting quantity is recorded as an ADJUSTMENT ("Initial quantity") so the
// history always adds up to the quantity on hand. Returns the new id.
async function insertIngredient(tx, v, userId) {
  const startingQty = toDbDecimal(v.initial_quantity_th);
  const [row] = await tx`
    INSERT INTO inventory_ingredients
      (name, unit, quantity_on_hand, allergen_status, allergens, created_by)
    VALUES
      (${v.name}, ${v.unit}, ${startingQty}, ${v.allergen_status}, ${v.allergens}, ${userId})
    RETURNING id
  `;
  if (v.initial_quantity_th > 0) {
    await tx`
      INSERT INTO inventory_transactions
        (ingredient_id, transaction_type, quantity_change, quantity_before, quantity_after, note, occurred_on, created_by)
      VALUES
        (${row.id}, 'ADJUSTMENT', ${startingQty}, '0.000', ${startingQty}, 'Initial quantity',
         COALESCE(${v.occurred_on}::date, CURRENT_DATE), ${userId})
    `;
  }
  return row.id;
}

// Store nutrition (basis + values) on an ingredient, bump its nutrition version
// and append a history entry — all inside the caller's database transaction.
//   source         'USDA' | 'MANUAL'
//   manuallyEdited true once a person changed values that came from USDA
//   usda           { fdcId, description, dataType } only when importing; otherwise
//                  the existing USDA details are kept
// A blank nutrient is written as NULL (unknown), never 0.
async function writeNutrition(tx, id, n, { source, manuallyEdited, usda = null, changeType, userId }) {
  const v = n.values;
  await tx`
    UPDATE inventory_ingredients SET
      nutrition_source          = ${source},
      nutrition_manually_edited = ${manuallyEdited},
      usda_fdc_id               = COALESCE(${usda?.fdcId ?? null}::integer, usda_fdc_id),
      usda_description          = COALESCE(${usda?.description ?? null}::text, usda_description),
      usda_data_type            = COALESCE(${usda?.dataType ?? null}::text, usda_data_type),
      usda_imported_at          = COALESCE(${usda ? new Date().toISOString() : null}::timestamptz, usda_imported_at),
      nutrition_basis_amount    = ${n.basis_amount},
      nutrition_basis_unit      = ${n.basis_unit},
      nutrition_basis_weight_g  = ${n.basis_weight_g},
      calories_kcal             = ${v.calories_kcal},
      protein_g                 = ${v.protein_g},
      carbohydrate_g            = ${v.carbohydrate_g},
      fat_total_g               = ${v.fat_total_g},
      sat_fat_g                 = ${v.sat_fat_g},
      fiber_g                   = ${v.fiber_g},
      sodium_mg                 = ${v.sodium_mg},
      calcium_mg                = ${v.calcium_mg},
      vitamin_d_mcg             = ${v.vitamin_d_mcg},
      vitamin_c_mg              = ${v.vitamin_c_mg},
      potassium_mg              = ${v.potassium_mg},
      nutrition_version         = nutrition_version + 1,
      nutrition_updated_at      = NOW(),
      nutrition_updated_by      = ${userId},
      updated_at                = NOW()
    WHERE id = ${id}
  `;
  // Read it back so the history snapshot is exactly what is now stored.
  const saved = await fetchIngredient(tx, id);
  await tx`
    INSERT INTO inventory_nutrition_history (ingredient_id, version, change_type, snapshot, changed_by)
    VALUES (${id}, ${saved.nutrition.version}, ${changeType}, ${nutritionSnapshot(saved.nutrition)}::jsonb, ${userId})
  `;
}

// GET /api/inventory/ingredients  [all inventory roles]
// Active ingredients, A–Z. An ingredient at 0 stays in the list (it is "out of
// stock", not removed); only Remove archives it.
// ?archived=true  [NUTRITION_MANAGER, ADMIN] lists the archived ones instead, so
// they can be restored.
router.get('/ingredients', requireAuth(...VIEW_ROLES), async (req, res) => {
  const archivedOnly = req.query.archived === 'true';
  if (archivedOnly && !MANAGE_ROLES.includes(req.user.role)) {
    return res.status(403).json({ error: 'Only a Nutrition Manager or Admin can see archived ingredients' });
  }

  try {
    const ingredients = await sql`
      SELECT ${ingredientColumns(sql)}
      FROM inventory_ingredients i
      WHERE ${archivedOnly ? sql`NOT i.is_active` : sql`i.is_active`}
      ORDER BY lower(i.name), i.id
    `;
    res.json(ingredients.map(shapeIngredientRow));
  } catch (err) {
    sendError(res, err, 'Failed to fetch ingredients');
  }
});

// POST /api/inventory/ingredients  [NUTRITION_MANAGER, ADMIN]
// Body: { name, unit, initial_quantity?, occurred_on?, allergen_status?, allergens?, nutrition? }
// `nutrition` (optional) is typed-in nutrition: { basis_amount, basis_unit,
// basis_weight_g?, values: { calories_kcal?, protein_g?, ... } }. Blank = unknown.
router.post('/ingredients', requireAuth(...MANAGE_ROLES), async (req, res) => {
  const parsed = validateIngredientInput(req.body, { mode: 'create', today: new Date().toISOString().slice(0, 10) });
  if (!parsed.ok) return res.status(parsed.status).json({ error: parsed.error });
  const v = parsed.value;

  try {
    const ingredient = await sql.begin(async (tx) => {
      const id = await insertIngredient(tx, v, req.user.id);
      if (v.nutrition) {
        await writeNutrition(tx, id, v.nutrition, {
          source: 'MANUAL', manuallyEdited: false, changeType: 'CREATED', userId: req.user.id,
        });
      }
      return fetchIngredient(tx, id);
    });
    res.status(201).json(ingredient);
  } catch (err) {
    sendError(res, err, 'Failed to create ingredient');
  }
});

// PATCH /api/inventory/ingredients/:id  [NUTRITION_MANAGER, ADMIN]
// Body: any of { name, unit, allergen_status + allergens, nutrition }. Quantity can
// NOT be edited here — use a transaction. The unit locks once any stock is
// recorded, because old numbers would otherwise silently change meaning (no
// conversions).
// Editing nutrition on a USDA-sourced ingredient keeps its USDA details and marks
// it "edited"; re-sending identical nutrition changes nothing (no new version).
router.patch('/ingredients/:id', requireAuth(...MANAGE_ROLES), async (req, res) => {
  const { id } = req.params;
  if (!isValidUuid(id)) return res.status(404).json({ error: 'Ingredient not found' });

  const parsed = validateIngredientInput(req.body, { mode: 'update' });
  if (!parsed.ok) return res.status(parsed.status).json({ error: parsed.error });
  const v = parsed.value;

  try {
    const ingredient = await sql.begin(async (tx) => {
      const [current] = await tx`
        SELECT ${ingredientColumns(tx)}
        FROM inventory_ingredients i
        WHERE i.id = ${id} AND i.is_active
        FOR UPDATE
      `;
      if (!current) throw new HttpError(404, 'Ingredient not found');

      if (v.unit !== undefined && v.unit !== current.unit) {
        const [{ has_history }] = await tx`
          SELECT EXISTS (SELECT 1 FROM inventory_transactions WHERE ingredient_id = ${id}) AS has_history
        `;
        if (has_history) {
          throw new HttpError(
            409,
            "The unit can't be changed once stock has been recorded. Remove this ingredient and add a new one with the correct unit."
          );
        }
      }

      await tx`
        UPDATE inventory_ingredients SET
          name            = ${v.name ?? current.name},
          unit            = ${v.unit ?? current.unit},
          allergen_status = ${v.allergen_status ?? current.allergen_status},
          allergens       = ${v.allergens ?? current.allergens},
          updated_at      = NOW()
        WHERE id = ${id}
      `;

      if (v.nutrition && !sameNutrition(nutritionFromRow(current), v.nutrition)) {
        await writeNutrition(tx, id, v.nutrition, {
          source: current.nutrition_source ?? 'MANUAL',
          // Changing numbers that came from USDA makes them "edited" — a future
          // USDA refresh must never overwrite them automatically.
          manuallyEdited: current.nutrition_source === 'USDA',
          changeType: current.nutrition_source ? 'EDITED' : 'CREATED',
          userId: req.user.id,
        });
      }
      return fetchIngredient(tx, id);
    });
    res.json(ingredient);
  } catch (err) {
    sendError(res, err, 'Failed to update ingredient');
  }
});

// DELETE /api/inventory/ingredients/:id  [NUTRITION_MANAGER, ADMIN]
// "Remove" = archive. The ingredient leaves the list but its history is kept.
router.delete('/ingredients/:id', requireAuth(...MANAGE_ROLES), async (req, res) => {
  const { id } = req.params;
  if (!isValidUuid(id)) return res.status(404).json({ error: 'Ingredient not found' });

  try {
    const [row] = await sql`
      UPDATE inventory_ingredients
      SET is_active = FALSE, archived_at = NOW(), updated_at = NOW()
      WHERE id = ${id} AND is_active
      RETURNING id
    `;
    if (!row) return res.status(404).json({ error: 'Ingredient not found' });
    res.status(204).send();
  } catch (err) {
    sendError(res, err, 'Failed to remove ingredient');
  }
});

// POST /api/inventory/ingredients/:id/restore  [NUTRITION_MANAGER, ADMIN]
// Brings an archived ingredient back into the list with its quantity, nutrition
// and history exactly as they were.
router.post('/ingredients/:id/restore', requireAuth(...MANAGE_ROLES), async (req, res) => {
  const { id } = req.params;
  if (!isValidUuid(id)) return res.status(404).json({ error: 'Ingredient not found' });

  try {
    const ingredient = await sql.begin(async (tx) => {
      const [row] = await tx`
        UPDATE inventory_ingredients
        SET is_active = TRUE, archived_at = NULL, updated_at = NOW()
        WHERE id = ${id} AND NOT is_active
        RETURNING id
      `;
      if (!row) throw new HttpError(404, 'Archived ingredient not found');
      return fetchIngredient(tx, id);
    });
    res.json(ingredient);
  } catch (err) {
    // Someone added a new ingredient with the same name while this one was archived.
    if (err.code === '23505' && String(err.message).includes('uq_inventory_ingredients_active_name')) {
      return res.status(409).json({
        error: "Can't restore: an active ingredient with that name already exists. Rename or remove that one first.",
      });
    }
    sendError(res, err, 'Failed to restore ingredient');
  }
});

// POST /api/inventory/ingredients/:id/transactions  [RECORD_ROLES; ADJUSTMENT needs MANAGE_ROLES]
// Body (PURCHASE / USAGE): { transaction_type, quantity, occurred_on?, note? }
// Body (ADJUSTMENT):       { transaction_type: 'ADJUSTMENT', new_quantity, note, occurred_on? }
// The row is locked while we read, check, insert history and update the
// quantity, so two people recording usage at once cannot overdraw stock.
router.post('/ingredients/:id/transactions', requireAuth(...RECORD_ROLES), async (req, res) => {
  const { id } = req.params;
  if (!isValidUuid(id)) return res.status(404).json({ error: 'Ingredient not found' });

  const parsed = validateTransactionInput(req.body, { today: new Date().toISOString().slice(0, 10) });
  if (!parsed.ok) return res.status(parsed.status).json({ error: parsed.error });
  const v = parsed.value;

  if (v.transaction_type === 'ADJUSTMENT' && !MANAGE_ROLES.includes(req.user.role)) {
    return res.status(403).json({ error: 'Only a Nutrition Manager or Admin can record adjustments' });
  }

  try {
    const result = await sql.begin(async (tx) => {
      const [current] = await tx`
        SELECT id, unit, quantity_on_hand
        FROM inventory_ingredients
        WHERE id = ${id} AND is_active
        FOR UPDATE
      `;
      if (!current) throw new HttpError(404, 'Ingredient not found');

      const onHand = parseQuantity(current.quantity_on_hand);
      if (!onHand.ok) throw new Error('Stored quantity is not a valid number');

      const outcome = applyTransaction({
        unit: current.unit,
        currentTh: onHand.thousandths,
        type: v.transaction_type,
        quantityTh: v.quantity_th,
        newQuantityTh: v.new_quantity_th,
      });
      if (!outcome.ok) throw new HttpError(outcome.status, outcome.error);

      const [transaction] = await tx`
        INSERT INTO inventory_transactions
          (ingredient_id, transaction_type, quantity_change, quantity_before, quantity_after,
           note, occurred_on, created_by)
        VALUES
          (${id}, ${v.transaction_type}, ${toDbDecimal(outcome.changeTh)},
           ${toDbDecimal(onHand.thousandths)}, ${toDbDecimal(outcome.afterTh)},
           ${v.note}, COALESCE(${v.occurred_on}::date, CURRENT_DATE), ${req.user.id})
        RETURNING id, ingredient_id, transaction_type, quantity_change, quantity_before,
                  quantity_after, note, to_char(occurred_on, 'YYYY-MM-DD') AS occurred_on, created_at
      `;
      await tx`
        UPDATE inventory_ingredients
        SET quantity_on_hand = ${toDbDecimal(outcome.afterTh)}, updated_at = NOW()
        WHERE id = ${id}
      `;
      return { transaction, ingredient: await fetchIngredient(tx, id) };
    });
    res.status(201).json(result);
  } catch (err) {
    sendError(res, err, 'Failed to record transaction');
  }
});

// GET /api/inventory/transactions?ingredient_id=&limit=  [all inventory roles]
// Newest first. History of archived ingredients is still returned.
router.get('/transactions', requireAuth(...VIEW_ROLES), async (req, res) => {
  const ingredientId = req.query.ingredient_id;
  if (ingredientId !== undefined && !isValidUuid(ingredientId)) {
    return res.status(400).json({ error: 'ingredient_id must be a valid id' });
  }
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);

  try {
    const rows = await sql`
      SELECT t.id, t.ingredient_id,
             i.name AS ingredient_name, i.unit AS ingredient_unit, NOT i.is_active AS ingredient_archived,
             t.transaction_type, t.quantity_change, t.quantity_before, t.quantity_after, t.note,
             to_char(t.occurred_on, 'YYYY-MM-DD') AS occurred_on, t.created_at,
             u.name AS created_by_name
      FROM inventory_transactions t
      JOIN inventory_ingredients i ON i.id = t.ingredient_id
      LEFT JOIN users u ON u.id = t.created_by
      ${ingredientId ? sql`WHERE t.ingredient_id = ${ingredientId}` : sql``}
      ORDER BY t.occurred_on DESC, t.created_at DESC, t.id
      LIMIT ${limit}
    `;
    res.json(rows);
  } catch (err) {
    sendError(res, err, 'Failed to fetch transactions');
  }
});

// GET /api/inventory/ingredients/:id/nutrition-history  [all inventory roles]
// Every nutrition import or edit, newest first, with who made it. Works for
// archived ingredients too.
router.get('/ingredients/:id/nutrition-history', requireAuth(...VIEW_ROLES), async (req, res) => {
  const { id } = req.params;
  if (!isValidUuid(id)) return res.status(404).json({ error: 'Ingredient not found' });

  try {
    const rows = await sql`
      SELECT h.id, h.version, h.change_type, h.snapshot, h.changed_at, u.name AS changed_by_name
      FROM inventory_nutrition_history h
      LEFT JOIN users u ON u.id = h.changed_by
      WHERE h.ingredient_id = ${id}
      ORDER BY h.version DESC
    `;
    res.json(rows);
  } catch (err) {
    sendError(res, err, 'Failed to fetch nutrition history');
  }
});

// GET /api/inventory/usda/search?q=&include_branded=  [NUTRITION_MANAGER, ADMIN]
// Searches USDA FoodData Central (reusing services/usda.js and the same API key
// as the Recipe search). Everyday foods only unless include_branded=true. Each
// result says whether it is already in the inventory.
router.get('/usda/search', requireAuth(...MANAGE_ROLES), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) return res.status(400).json({ error: 'q is required' });
  if (q.length > 100) return res.status(400).json({ error: 'q must be 100 characters or fewer' });
  const includeBranded = req.query.include_branded === 'true';

  try {
    const foods = await searchFoodsForImport(q, { includeBranded });
    const ids = foods.map((f) => f.fdcId).filter(Number.isInteger);
    const existing = ids.length
      ? await sql`
          SELECT id, name, is_active, usda_fdc_id FROM inventory_ingredients WHERE usda_fdc_id = ANY(${ids})
        `
      : [];
    const byFdc = new Map(existing.map((r) => [Number(r.usda_fdc_id), r]));
    res.json(foods.map((f) => {
      const hit = byFdc.get(f.fdcId);
      return { ...f, already_imported: hit ? { id: hit.id, name: hit.name, archived: !hit.is_active } : null };
    }));
  } catch (err) {
    sendUsdaError(res, err, 'USDA search failed');
  }
});

// POST /api/inventory/usda/import  [NUTRITION_MANAGER, ADMIN]
// Body: { fdc_id, unit, name?, initial_quantity?, occurred_on?, allergen_status?, allergens? }
// Saves a USDA food as an inventory ingredient. Nutrition comes from USDA itself
// (per 100 g) — any `nutrition` sent by the client is ignored. A nutrient USDA
// did not report is stored as unknown, not 0. USDA does not tell us allergens, so
// they stay "not specified" unless the caller sets them. The same USDA food can
// only be imported once; an archived one must be restored instead.
router.post('/usda/import', requireAuth(...MANAGE_ROLES), async (req, res) => {
  const body = req.body;
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({ error: 'Request body must be a JSON object' });
  }
  const fdc = parseFdcId(body.fdc_id);
  if (!fdc.ok) return res.status(fdc.status).json({ error: fdc.error });

  try {
    const [dup] = await sql`
      SELECT id, name, is_active FROM inventory_ingredients WHERE usda_fdc_id = ${fdc.value}
    `;
    if (dup) {
      return res.status(409).json({
        error: dup.is_active
          ? `"${dup.name}" is already in the inventory`
          : `"${dup.name}" was imported before and is archived. Restore it instead.`,
        existing_id: dup.id,
        archived: !dup.is_active,
      });
    }
  } catch (err) {
    return sendError(res, err, 'Failed to import ingredient');
  }

  let food;
  try {
    food = await getFoodForImport(fdc.value);
  } catch (err) {
    return sendUsdaError(res, err, 'USDA lookup failed');
  }

  const { fdc_id: _ignoredFdc, nutrition: _ignoredNutrition, ...rest } = body;
  const name = typeof rest.name === 'string' && rest.name.trim() ? rest.name : food.description;
  const parsed = validateIngredientInput({ ...rest, name }, {
    mode: 'create',
    today: new Date().toISOString().slice(0, 10),
  });
  if (!parsed.ok) return res.status(parsed.status).json({ error: parsed.error });
  const v = parsed.value;

  try {
    const ingredient = await sql.begin(async (tx) => {
      const id = await insertIngredient(tx, v, req.user.id);
      await writeNutrition(tx, id, nutritionFromUsda(food.nutrientsPer100g), {
        source: 'USDA',
        manuallyEdited: false,
        // fdc.value is the id we checked for duplicates above, so use it (not whatever USDA echoes back).
        usda: { fdcId: fdc.value, description: food.description, dataType: food.dataType },
        changeType: 'IMPORTED',
        userId: req.user.id,
      });
      return fetchIngredient(tx, id);
    });
    res.status(201).json(ingredient);
  } catch (err) {
    sendError(res, err, 'Failed to import ingredient');
  }
});

export default router;
