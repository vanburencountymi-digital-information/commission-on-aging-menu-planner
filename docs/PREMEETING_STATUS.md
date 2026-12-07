# Pre-meeting handoff

Branch: feat/ritvik-dietary; target: main. Ready for integration review, not approved for production.

## Implemented

Reviewed dietary/custom ingredient labels and filters; guided restrictions and API warnings; partial nutrition with contributing recipes; six-component checks; customizable component editing, batch entry/history/templates; Nutrition Readiness repair queues, batch recalculation controls and CSV handoff.

## Verified

39 isolated tests and the production build pass. The build retains a bundle-size advisory. Local browser flows were checked with sample endpoints; batch calculation responses were simulated. Screenshots are in docs/demo and use local sample records.

The real cross-user API test in coa-tests/test_05_dietary.py is skipped until a real local PostgreSQL/API and local role accounts are configured. Do not describe this as verified production persistence, authentication, or USDA behavior.

## Required before integration/release

- PM/Drake review of assigned 011_dietary_labels.sql; Drake owns shared migrations. The developer runner permits loopback only. No shared database has been changed.
- Agreement with Ravi on allergen meanings, vocabulary and reviewer responsibility. Ingredient absence is not allergy/cross-contact certification.
- Real API/session/database verification and a combined team workflow test.
- Aiden/Alice review of shared calendar/proposal changes; dependency audit review and client confirmation.
- Teammate/PM approval and merge. No self-merge or deployment.

## Demonstration

Open a recipe; inspect ingredients and custom declarations. Demonstrate components and filters. Open the No blueberries calendar warning. Show partial nutrition, then Nutrition Readiness and its repair links/export/calculation controls.

Sample preview: http://127.0.0.1:3101/recipes on Ritvik's computer while the preview process is running. This is not a hosted URL teammates can open remotely. The preview script and local fixture files are not included in this PR.
