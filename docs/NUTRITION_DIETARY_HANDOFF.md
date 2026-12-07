# Nutrition and dietary handoff — December 7, 2026

Local team branch: `feat/ritvik-dietary`. No push, shared deployment, client slide update, or client review is performed by this work.

## Working features

- Ingredient declarations: pork/fish plus up to 30 custom ingredients per recipe. Each is Contains, Not present in reviewed ingredients, or Not verified. A complete ingredient review is required to save verified declarations. Existing permissions remain Nutrition Manager/Admin for editing; other recipe viewers see labels only.
- Custom names are normalized, bounded, validated, and deduplicated. No ingredient absence is inferred from missing information. Existing callers may omit custom declarations without deleting them.
- Reviewed declarations persist in PostgreSQL as `recipes.custom_dietary`. Recipe/ingredient changes reset custom statuses to Not verified while keeping the tracked ingredient names, invalidate the entire review, and increment the review version. Concurrent stale saves fail rather than overwriting current data.
- Recipe list and day-picker filters accept arbitrary ingredient names, status selectors, combinations (match all), name suggestions, row removal, clear controls, and no-results recovery. Contains filters match saved reviewed declarations; they do not infer declarations from recipe names. Missing custom declarations match Needs review, never reviewed absence.
- The planning-notes restriction helper adds/removes explicit No ingredient lines while preserving other notes. Save notes refreshes warnings; save errors preserve input and offer retry. Warnings identify the recipe and evidence, with recipe links. Conflicting sides/breads are visible on the calendar as well as entrées.
- Daily/monthly nutrition identifies partial/unavailable data and contributing recipes; confirmed zeros remain distinct from missing values. No nutrition target has been changed in this update.
- Proposal review now displays backend completeness results, including omitted weekdays, missing components, complete days, and unavailable-check guidance. This is advisory; acceptance/approval policy is unchanged.
- Calendar day headings use the selected local calendar date, avoiding the previous-day UTC error.

## Local checks and evidence

Run `npm run test:dietary`, `npm run build --workspace=apps/web`, and `git diff --check` from the repository root. Tests cover migration repeatability/original schema, custom validation/persistence/removal, stale reviews and invalidation, legacy compatibility, combined filters, missing data, punctuation/Unicode restrictions, nutrition, and six-component completeness.

Screenshots and browser evidence are in the sibling `nutrition-evidence/final-features` directory. Browser checks cover review confirmation/save/reload, combined filters and empty results, restriction save/warnings, correct date, sample completeness output, and a read-only role fixture. The proposal-generation response in that check is intercepted sample data, not a live AI call. The local preview serves sample endpoints and is not production authentication or Cloud SQL.

## Database rollout

The integration plan reserves `011_dietary_labels.sql` for Ritvik. The previous local-only 013/014/015 migrations have been consolidated into this single repeatable migration; the corresponding local runners were removed to avoid colliding with Ravi/Aiden's reservations.

`npm run migrate:node11 --workspace=apps/api` permits only loopback PostgreSQL. Do not run it against shared Cloud SQL. Drake owns shared migrations, and the PM requests coordination before shared migration work. No shared migration has been applied here. A local database that had the earlier development migrations can apply 011 idempotently; its final schema/triggers remain compatible.

## Release checks still requiring the team

- Verify real session permissions, concurrent reviews, ingredient edits, and nutrition recalculation against staging data.
- Exercise live generation, saved proposals, component display, and existing acceptance/approval flow together with the responsible teammates. Sample UI checks do not prove this production integration.
- Confirm review terminology/responsibility and any nutrition/compliance requirements with the client/dietitian. Labels are ingredient-review records, not allergy or cross-contact certifications. Matching is literal with limited plural handling, not an exhaustive synonym or allergen engine.
- Review dependency audit findings through the release process. The frontend build passes with a bundle-size advisory; it is not a test failure.
- Obtain client feedback using CLIENT_REVIEW_CHECKLIST.md. Submit the local changes through the team's normal PR/review workflow when authorized. Do not represent client review, push, merge, or deployment as completed.


## Custom component update — December 7

Additional menu components now accept up to 30 normalized names instead of only the three standard choices. The editor provides custom add, rename, remove, search, quick-add suggestions, clear selections, undo, selection counts/unsaved-change feedback, reviewed component badges, and component filters in Recipes and the menu day picker. Standard grain/vegetable/milk names cannot be renamed or removed from the editor. Duplicate/empty/oversized names are handled explicitly. Saving still requires an ingredient review; edits invalidate reviewed component selections.

Migration 015 removes the old three-value database constraint and adds a 30-entry bound. API validation enforces name/type/length bounds. The fixed six-component completeness check is unchanged: custom tags such as whole grain or protein do not substitute for required components. Only the existing grain/vegetable/milk declarations and existing entrée/fruit/bread slot rules establish those requirements.

30 automated tests and the production build pass. A browser check exercises all ten improvements, duplicate validation, save/reload and filter behavior with local sample endpoints. Screenshots: sibling nutrition-evidence/component-editor.png and component-filter.png. Staging, real authentication/live AI and client confirmation remain pending. No shared deployment was made.

## Faster component editing — second round, December 7

Ten additional improvements: batch entry (comma/semicolon/newline-separated), Enter-to-add / Shift+Enter newline, multi-step undo (20 recent changes), redo, select visible search results, deselect visible results, selected-only view, alphabetical sorting, restore saved selections, and a reusable browser-local component template with save/apply/delete controls. Duplicate batch names are normalized and merged; batches exceeding the 30-component inventory limit fail without partial application. Invalid stored templates and blocked storage fail safely.

Template preferences stay in this browser, are not shared across staff, and contain component names only. Applying a template changes the unsaved selection; it never verifies or saves a recipe automatically. Existing recipe version checks, review permissions, invalidation, and meal-completeness requirements are unchanged. This update requires no new database migration.

32 automated tests and the frontend build pass. Browser checks cover batch/keyboard editing, multi-step undo/redo, bulk visible selection, view controls, restore, template reload/delete, absence of automatic API writes, and explicit review save/reload. Screenshot: sibling nutrition-evidence/component-round2.png. Existing bundle-size advisory remains. Work remains local; staging and client review are still required.

## Nutrition Readiness workspace — larger workflow gaps, December 7

Ten connected capabilities now support preparing real menus:

1. A central, refreshable recipe-readiness queue with overview counts.
2. Service-date filtering (up to 92 days) and prioritization by scheduled use; inactive recipes still appear if scheduled. Archived menus and holiday usage are excluded.
3. Ingredient repair diagnostics for absent lists, missing USDA links, invalid quantities, blank units, and unsupported quantity conversions, with edit links.
4. Per-recipe missing nutrient coverage and last-calculated information; confirmed zero is retained. Nutrient names and units are readable in the UI/export.
5. A freshness queue flags recipe updates after calculation. It explicitly notes that a review-only change can cause the flag; it does not assert the nutrition is wrong.
6. A dedicated dietary-review queue for unresolved built-in or custom declarations, linked to ingredient review.
7. Selected-recipe recalculation, up to 50 at a time, processed sequentially through the existing authenticated calculation endpoint. This updates cached nutrition without verifying declarations or approving menus.
8. Calculation progress, per-recipe errors, failed-only retry, and stop-after-current controls. Leaving the page stops further queued requests; this is a browser-managed queue, not a durable background job.
9. A preflight of existing scheduled meal components, independent of AI generation, with a calendar repair link. Existing component requirements remain unchanged.
10. A filtered CSV handoff export with spreadsheet-formula neutralization, so staff can review and share the repair queue outside the app.

Readiness API access is limited to Nutrition Manager, Admin and Dietitian. Only Nutrition Manager/Admin see recalculation controls; write authorization remains enforced by the existing calculation endpoint. Kitchen Staff do not see this workspace. No new database migration is required beyond the existing branch prerequisites. USDA unit conversion logic was extracted unchanged into a shared helper so readiness diagnostics match the calculator.

Verification: 39 automated tests pass, including an isolated PostgreSQL schema test of the actual readiness SQL, archived-menu exclusion, calendar dates, nutrient zero/missing cases, ingredient diagnostics and safe CSV. Browser checks verify scheduled filtering/search, diagnostics, export, sequential work/retry/cancellation, date-error recovery and a dietitian fixture. Browser calculations are simulated; no live USDA call or production session was tested. The sample preview explicitly reports live recalculation unavailable rather than fabricating nutrition values. Screenshot: sibling nutrition-evidence/readiness-workspace.png.

Production build and changed backend syntax checks pass. The existing bundle-size advisory remains. Staging, live USDA credentials/limits, real session authorization and client review remain release checks. No shared app, client document, or slides were changed.


## December 1 integration plan reconciliation

Latest origin/main was fetched and merged locally, including the team's AI model retirement fix. The local branch remains unpushed. Source plan: https://docs.google.com/document/d/1MUiY3MVIKatcoG9aFT0iWId8wU8ZdsUK-b_ho-MX1Fs/edit

The requested real-API persistence and permission scenario is in `coa-tests/test_05_dietary.py`. It logs in with separate NM/RD/Kitchen sessions, creates a test-only recipe, confirms unknown defaults, saves a reviewed recipe, reads it as a second user, checks review timestamps, rejects stale and unauthorized writes, and checks missing nutrition returns unavailable. It refuses remote targets and sample-preview ports. Run it against the real localhost:3001 API and local PostgreSQL with configured local role accounts. It is separate from the simulated preview and isolated SQL tests; do not report it as passed unless it actually runs.

Allergen contract for Ravi: UNKNOWN means Not specified; CONTAINS means Contains; NOT_PRESENT means reviewed ingredient absence. Dietary absence is not an inventory-wide “No known allergens” certification. Proposed interoperability is shared three-state meaning, never unknown=free; agree on the actual allergen vocabulary/list and verification ownership with Ravi before integrating inventory. No inventory schema or allergen-free inference is implemented here.

Remaining external gates: real local Postgres/session test, PM/Drake migration coordination, agreement with Ravi, reviewed PR/merge, and shared end-to-end test. These cannot be represented as complete by the local sample demo.
