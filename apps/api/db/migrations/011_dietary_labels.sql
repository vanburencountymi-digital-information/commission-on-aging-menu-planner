-- Consolidated local-only dietary schema. Reserved for Ritvik in the integration plan.
-- Never run against shared Cloud SQL; the project database owner applies shared migrations.

-- Existing recipes remain unverified. No suitability is inferred from names or protein groups.
ALTER TABLE recipes ADD COLUMN IF NOT EXISTS pork_status TEXT NOT NULL DEFAULT 'UNKNOWN'
  CHECK (pork_status IN ('UNKNOWN', 'CONTAINS', 'NOT_PRESENT'));
ALTER TABLE recipes ADD COLUMN IF NOT EXISTS fish_status TEXT NOT NULL DEFAULT 'UNKNOWN'
  CHECK (fish_status IN ('UNKNOWN', 'CONTAINS', 'NOT_PRESENT'));
ALTER TABLE recipes ADD COLUMN IF NOT EXISTS dietary_reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE recipes ADD COLUMN IF NOT EXISTS dietary_reviewed_at TIMESTAMPTZ;
ALTER TABLE recipes ADD COLUMN IF NOT EXISTS dietary_version INTEGER NOT NULL DEFAULT 0;

ALTER TABLE recipes ADD COLUMN IF NOT EXISTS reviewed_menu_components TEXT[] NOT NULL DEFAULT '{}'
  CHECK (reviewed_menu_components <@ ARRAY['grain', 'vegetable', 'milk']::text[]);
ALTER TABLE nutrition_profiles ADD COLUMN IF NOT EXISTS coverage_verified BOOLEAN NOT NULL DEFAULT FALSE;

-- Ingredient changes invalidate the review even when made outside the recipe editor.
CREATE OR REPLACE FUNCTION invalidate_ingredient_dietary_review() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    UPDATE recipes SET pork_status = 'UNKNOWN', fish_status = 'UNKNOWN', reviewed_menu_components = '{}',
      dietary_reviewed_by = NULL, dietary_reviewed_at = NULL, updated_at = clock_timestamp() WHERE id = OLD.recipe_id;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    UPDATE recipes SET pork_status = 'UNKNOWN', fish_status = 'UNKNOWN', reviewed_menu_components = '{}',
      dietary_reviewed_by = NULL, dietary_reviewed_at = NULL, updated_at = clock_timestamp() WHERE id = NEW.recipe_id;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS ingredient_dietary_review ON recipe_ingredients;
CREATE TRIGGER ingredient_dietary_review AFTER INSERT OR UPDATE OR DELETE ON recipe_ingredients
  FOR EACH ROW EXECUTE FUNCTION invalidate_ingredient_dietary_review();

CREATE OR REPLACE FUNCTION invalidate_recipe_dietary_review() RETURNS trigger AS $$
BEGIN
  NEW.dietary_version := OLD.dietary_version + 1;
  IF NEW.name IS DISTINCT FROM OLD.name
     OR NEW.instructions IS DISTINCT FROM OLD.instructions
     OR NEW.protein_group IS DISTINCT FROM OLD.protein_group THEN
    NEW.pork_status := 'UNKNOWN';
    NEW.fish_status := 'UNKNOWN';
    NEW.reviewed_menu_components := '{}';
    NEW.dietary_reviewed_by := NULL;
    NEW.dietary_reviewed_at := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS recipe_dietary_review ON recipes;
CREATE TRIGGER recipe_dietary_review BEFORE UPDATE ON recipes
  FOR EACH ROW EXECUTE FUNCTION invalidate_recipe_dietary_review();


-- Custom declarations remain unverified until an ingredient review is saved.
ALTER TABLE recipes ADD COLUMN IF NOT EXISTS custom_dietary JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(custom_dietary) = 'array');

-- Ingredient changes invalidate the review even when made outside the recipe editor.
CREATE OR REPLACE FUNCTION invalidate_ingredient_dietary_review() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    UPDATE recipes SET pork_status = 'UNKNOWN', fish_status = 'UNKNOWN', reviewed_menu_components = '{}', custom_dietary = COALESCE((SELECT jsonb_agg(jsonb_build_object('ingredient', entry->>'ingredient', 'status', 'UNKNOWN')) FROM jsonb_array_elements(custom_dietary) entry), '[]'::jsonb),
      dietary_reviewed_by = NULL, dietary_reviewed_at = NULL, updated_at = clock_timestamp() WHERE id = OLD.recipe_id;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    UPDATE recipes SET pork_status = 'UNKNOWN', fish_status = 'UNKNOWN', reviewed_menu_components = '{}', custom_dietary = COALESCE((SELECT jsonb_agg(jsonb_build_object('ingredient', entry->>'ingredient', 'status', 'UNKNOWN')) FROM jsonb_array_elements(custom_dietary) entry), '[]'::jsonb),
      dietary_reviewed_by = NULL, dietary_reviewed_at = NULL, updated_at = clock_timestamp() WHERE id = NEW.recipe_id;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS ingredient_dietary_review ON recipe_ingredients;
CREATE TRIGGER ingredient_dietary_review AFTER INSERT OR UPDATE OR DELETE ON recipe_ingredients
  FOR EACH ROW EXECUTE FUNCTION invalidate_ingredient_dietary_review();

CREATE OR REPLACE FUNCTION invalidate_recipe_dietary_review() RETURNS trigger AS $$
BEGIN
  NEW.dietary_version := OLD.dietary_version + 1;
  IF NEW.name IS DISTINCT FROM OLD.name
     OR NEW.instructions IS DISTINCT FROM OLD.instructions
     OR NEW.protein_group IS DISTINCT FROM OLD.protein_group THEN
    NEW.pork_status := 'UNKNOWN';
    NEW.fish_status := 'UNKNOWN';
    NEW.reviewed_menu_components := '{}';
    NEW.custom_dietary := COALESCE((SELECT jsonb_agg(jsonb_build_object('ingredient', entry->>'ingredient', 'status', 'UNKNOWN')) FROM jsonb_array_elements(NEW.custom_dietary) entry), '[]'::jsonb);
    NEW.dietary_reviewed_by := NULL;
    NEW.dietary_reviewed_at := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS recipe_dietary_review ON recipes;
CREATE TRIGGER recipe_dietary_review BEFORE UPDATE ON recipes
  FOR EACH ROW EXECUTE FUNCTION invalidate_recipe_dietary_review();


-- Custom review tags are descriptive; they do not change required meal components.
ALTER TABLE recipes DROP CONSTRAINT IF EXISTS recipes_reviewed_menu_components_check;
ALTER TABLE recipes DROP CONSTRAINT IF EXISTS recipes_menu_components_limit;
ALTER TABLE recipes ADD CONSTRAINT recipes_menu_components_limit CHECK (cardinality(reviewed_menu_components) <= 30);
