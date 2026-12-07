# -*- coding: utf-8 -*-
"""
Section 5 — Ingredient Inventory [AUTO]

Needs a RUNNING API connected to a database where migration 013 has been applied.
Run it ONLY against a development/test database: it creates (and then archives)
a few ingredients named "ZZ-TEST ...". Archived rows stay in the database because
removing an ingredient keeps its history by design.

Not registered in run_all.py on purpose; run it directly:
  cd coa-tests/
  py -3 -X utf8 test_05_inventory.py

Roles (see apps/api/routes/inventory.js):
  nm (Nutrition Manager) / admin : add, edit, remove, adjust, purchase, usage
  kitchen (Kitchen Staff)        : view, purchase, usage
  rd (Dietitian)                 : view only

Test ids: 5.1 access, 5.2 add, 5.3 add validation, 5.4 purchase, 5.5 usage,
          5.6 adjustment, 5.7 edit, 5.8 history, 5.9 remove.
"""
import sys
import time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))

import httpx
from helpers import API_URL, get_session, record, skip, merge_results, print_summary, timed

MODULE = 'test_05_inventory'
BASE = f'{API_URL}/api/inventory'


def _q(value) -> float:
    """Quantities come back from the API as exact decimal strings, e.g. '12.500'."""
    return float(value)


def run() -> list:
    results = []
    created_ids = []   # archived again in the cleanup step at the end

    print(f'\n{"="*60}')
    print(f'  {MODULE} — Ingredient Inventory')
    print('=' * 60)

    nm = get_session('nm')
    kitchen = get_session('kitchen')
    rd = get_session('rd')

    stamp = int(time.time())
    name = f'ZZ-TEST Flour {stamp}'

    def check(test_id, method, endpoint, expected, resp, ms, ok=True, notes=''):
        """Record a result: PASS only if the status matches AND the body check passed."""
        status = 'PASS' if (resp.status_code == expected and ok) else 'FAIL'
        if resp.status_code == expected and not ok:
            notes = notes or 'status OK but response body was not as expected'
        record(results, test_id, method, endpoint, expected, resp.status_code, ms,
               status=status, notes=notes)

    def body(resp):
        try:
            return resp.json()
        except Exception:
            return {}

    def find(listing, ingredient_id):
        return next((i for i in listing if i['id'] == ingredient_id), None)

    # ------------------------------------------------------------------
    # 5.1 Access control
    # ------------------------------------------------------------------
    r, ms = timed(httpx.get, f'{BASE}/ingredients')
    check('5.1.1', 'GET', '/api/inventory/ingredients (no login)', 401, r, ms)

    r, ms = timed(httpx.get, f'{BASE}/ingredients', cookies=rd)
    check('5.1.2', 'GET', '/api/inventory/ingredients (dietitian)', 200, r, ms)

    r, ms = timed(httpx.get, f'{BASE}/ingredients', cookies=kitchen)
    check('5.1.3', 'GET', '/api/inventory/ingredients (kitchen)', 200, r, ms)

    r, ms = timed(httpx.post, f'{BASE}/ingredients',
                  json={'name': f'ZZ-TEST blocked {stamp}', 'unit': 'lb'}, cookies=kitchen)
    check('5.1.4', 'POST', '/api/inventory/ingredients (kitchen)', 403, r, ms,
          notes='kitchen staff cannot add ingredients')

    r, ms = timed(httpx.post, f'{BASE}/ingredients',
                  json={'name': f'ZZ-TEST blocked {stamp}', 'unit': 'lb'}, cookies=rd)
    check('5.1.5', 'POST', '/api/inventory/ingredients (dietitian)', 403, r, ms)

    # ------------------------------------------------------------------
    # 5.2 Add ingredient (with allergens + starting quantity)
    # ------------------------------------------------------------------
    r, ms = timed(httpx.post, f'{BASE}/ingredients', cookies=nm, json={
        'name': name, 'unit': 'lbs', 'initial_quantity': '25',
        'allergen_status': 'LISTED', 'allergens': ['wheat', 'soy'],
    })
    data = body(r)
    ing_id = data.get('id')
    if ing_id:
        created_ids.append(ing_id)
    check('5.2.1', 'POST', '/api/inventory/ingredients', 201, r, ms,
          ok=(data.get('unit') == 'lb' and _q(data.get('quantity_on_hand', -1)) == 25
              and data.get('allergen_status') == 'LISTED'
              and sorted(data.get('allergens', [])) == ['soy', 'wheat']),
          notes='unit "lbs" is stored as lb; quantity 25; two allergens')

    if not ing_id:
        for tid in ['5.2.2', '5.3', '5.4', '5.5', '5.6', '5.7', '5.8', '5.9']:
            skip(results, tid, '-', '-', 'ingredient could not be created')
        print_summary(results, MODULE)
        return results

    r, ms = timed(httpx.post, f'{BASE}/ingredients', cookies=nm,
                  json={'name': f'ZZ-TEST Plain {stamp}', 'unit': 'each'})
    data = body(r)
    if data.get('id'):
        created_ids.append(data['id'])
    check('5.2.2', 'POST', '/api/inventory/ingredients (no allergen info)', 201, r, ms,
          ok=(data.get('allergen_status') == 'UNKNOWN' and data.get('allergens') == []
              and _q(data.get('quantity_on_hand', -1)) == 0),
          notes='missing allergen info must be UNKNOWN, never "none"')

    # ------------------------------------------------------------------
    # 5.3 Add validation
    # ------------------------------------------------------------------
    bad_creates = [
        ('5.3.1', {'unit': 'lb'}, 400, 'name is required'),
        ('5.3.2', {'name': f'ZZ-TEST bad unit {stamp}', 'unit': 'kg'}, 400, 'unsupported unit'),
        ('5.3.3', {'name': f'ZZ-TEST neg {stamp}', 'unit': 'lb', 'initial_quantity': '-5'}, 400, 'negative starting quantity'),
        ('5.3.4', {'name': f'ZZ-TEST alg {stamp}', 'unit': 'lb', 'allergen_status': 'LISTED', 'allergens': ['pork']}, 400, 'unknown allergen'),
        ('5.3.5', {'name': f'ZZ-TEST alg2 {stamp}', 'unit': 'lb', 'allergen_status': 'LISTED', 'allergens': []}, 400, 'LISTED needs an allergen'),
        ('5.3.6', {'name': name.lower(), 'unit': 'lb'}, 409, 'duplicate active name (case-insensitive)'),
    ]
    for tid, payload, expected, note in bad_creates:
        r, ms = timed(httpx.post, f'{BASE}/ingredients', json=payload, cookies=nm)
        check(tid, 'POST', '/api/inventory/ingredients', expected, r, ms, notes=note)

    # ------------------------------------------------------------------
    # 5.4 Purchases (kitchen staff are allowed)
    # ------------------------------------------------------------------
    r, ms = timed(httpx.post, f'{BASE}/ingredients/{ing_id}/transactions', cookies=kitchen,
                  json={'transaction_type': 'PURCHASE', 'quantity': '10.5', 'note': 'ZZ-TEST delivery'})
    data = body(r)
    check('5.4.1', 'POST', '/api/inventory/ingredients/:id/transactions (purchase)', 201, r, ms,
          ok=(_q(data.get('ingredient', {}).get('quantity_on_hand', -1)) == 35.5
              and _q(data.get('transaction', {}).get('quantity_change', 0)) == 10.5
              and _q(data.get('transaction', {}).get('quantity_before', -1)) == 25),
          notes='25 + 10.5 = 35.5')

    for tid, qty, note in [('5.4.2', '0', 'zero'), ('5.4.3', '-3', 'negative'), ('5.4.4', 'abc', 'not a number'), ('5.4.5', '1.2345', 'too many decimals')]:
        r, ms = timed(httpx.post, f'{BASE}/ingredients/{ing_id}/transactions', cookies=nm,
                      json={'transaction_type': 'PURCHASE', 'quantity': qty})
        check(tid, 'POST', '/api/inventory/ingredients/:id/transactions (purchase)', 400, r, ms, notes=f'rejects {note}')

    # ------------------------------------------------------------------
    # 5.5 Usage — never below zero
    # ------------------------------------------------------------------
    r, ms = timed(httpx.post, f'{BASE}/ingredients/{ing_id}/transactions', cookies=kitchen,
                  json={'transaction_type': 'USAGE', 'quantity': '5.5'})
    data = body(r)
    check('5.5.1', 'POST', '/api/inventory/ingredients/:id/transactions (usage)', 201, r, ms,
          ok=(_q(data.get('ingredient', {}).get('quantity_on_hand', -1)) == 30
              and _q(data.get('transaction', {}).get('quantity_change', 0)) == -5.5),
          notes='35.5 - 5.5 = 30; recorded as a negative change')

    r, ms = timed(httpx.post, f'{BASE}/ingredients/{ing_id}/transactions', cookies=nm,
                  json={'transaction_type': 'USAGE', 'quantity': '30.001'})
    check('5.5.2', 'POST', '/api/inventory/ingredients/:id/transactions (usage > stock)', 409, r, ms,
          notes='cannot use more than is on hand')

    r, ms = timed(httpx.get, f'{BASE}/ingredients', cookies=nm)
    row = find(body(r) if r.status_code == 200 else [], ing_id)
    check('5.5.3', 'GET', '/api/inventory/ingredients (stock unchanged after refusal)', 200, r, ms,
          ok=bool(row) and _q(row['quantity_on_hand']) == 30)

    for tid, qty in [('5.5.4', '0'), ('5.5.5', '-1')]:
        r, ms = timed(httpx.post, f'{BASE}/ingredients/{ing_id}/transactions', cookies=nm,
                      json={'transaction_type': 'USAGE', 'quantity': qty})
        check(tid, 'POST', '/api/inventory/ingredients/:id/transactions (usage)', 400, r, ms, notes=f'rejects {qty}')

    r, ms = timed(httpx.post, f'{BASE}/ingredients/{ing_id}/transactions', cookies=kitchen,
                  json={'transaction_type': 'USAGE', 'quantity': '30'})
    check('5.5.6', 'POST', '/api/inventory/ingredients/:id/transactions (use everything)', 201, r, ms,
          ok=_q(body(r).get('ingredient', {}).get('quantity_on_hand', -1)) == 0)

    r, ms = timed(httpx.get, f'{BASE}/ingredients', cookies=nm)
    row = find(body(r) if r.status_code == 200 else [], ing_id)
    check('5.5.7', 'GET', '/api/inventory/ingredients (used up = 0, still listed)', 200, r, ms,
          ok=bool(row) and _q(row['quantity_on_hand']) == 0,
          notes='an ingredient at 0 stays in the list as out of stock')

    r, ms = timed(httpx.post, f'{BASE}/ingredients/{ing_id}/transactions', cookies=rd,
                  json={'transaction_type': 'PURCHASE', 'quantity': '1'})
    check('5.5.8', 'POST', '/api/inventory/ingredients/:id/transactions (dietitian)', 403, r, ms,
          notes='dietitian is view-only')

    # ------------------------------------------------------------------
    # 5.6 Adjustments (managers only, reason required)
    # ------------------------------------------------------------------
    r, ms = timed(httpx.post, f'{BASE}/ingredients/{ing_id}/transactions', cookies=kitchen,
                  json={'transaction_type': 'ADJUSTMENT', 'new_quantity': '4', 'note': 'count'})
    check('5.6.1', 'POST', '/api/inventory/ingredients/:id/transactions (adjust, kitchen)', 403, r, ms)

    r, ms = timed(httpx.post, f'{BASE}/ingredients/{ing_id}/transactions', cookies=nm,
                  json={'transaction_type': 'ADJUSTMENT', 'new_quantity': '4'})
    check('5.6.2', 'POST', '/api/inventory/ingredients/:id/transactions (adjust, no reason)', 400, r, ms)

    r, ms = timed(httpx.post, f'{BASE}/ingredients/{ing_id}/transactions', cookies=nm,
                  json={'transaction_type': 'ADJUSTMENT', 'new_quantity': '-4', 'note': 'count'})
    check('5.6.3', 'POST', '/api/inventory/ingredients/:id/transactions (adjust, negative)', 400, r, ms)

    r, ms = timed(httpx.post, f'{BASE}/ingredients/{ing_id}/transactions', cookies=nm,
                  json={'transaction_type': 'ADJUSTMENT', 'new_quantity': '4', 'note': 'ZZ-TEST count'})
    data = body(r)
    check('5.6.4', 'POST', '/api/inventory/ingredients/:id/transactions (adjust)', 201, r, ms,
          ok=(_q(data.get('ingredient', {}).get('quantity_on_hand', -1)) == 4
              and _q(data.get('transaction', {}).get('quantity_change', 0)) == 4),
          notes='counted quantity becomes the new quantity; the difference is recorded')

    # ------------------------------------------------------------------
    # 5.7 Edit
    # ------------------------------------------------------------------
    r, ms = timed(httpx.patch, f'{BASE}/ingredients/{ing_id}', cookies=nm,
                  json={'name': f'{name} (edited)', 'allergen_status': 'NONE_VERIFIED', 'allergens': []})
    data = body(r)
    check('5.7.1', 'PATCH', '/api/inventory/ingredients/:id', 200, r, ms,
          ok=(data.get('name') == f'{name} (edited)' and data.get('allergen_status') == 'NONE_VERIFIED'))

    r, ms = timed(httpx.patch, f'{BASE}/ingredients/{ing_id}', cookies=nm, json={'quantity_on_hand': '999'})
    check('5.7.2', 'PATCH', '/api/inventory/ingredients/:id (edit quantity)', 400, r, ms,
          notes='quantity can only change through transactions')

    r, ms = timed(httpx.patch, f'{BASE}/ingredients/{ing_id}', cookies=nm, json={'unit': 'oz'})
    check('5.7.3', 'PATCH', '/api/inventory/ingredients/:id (unit after history)', 409, r, ms,
          notes='unit locks once stock has been recorded')

    r, ms = timed(httpx.patch, f'{BASE}/ingredients/{ing_id}', cookies=kitchen, json={'name': 'nope'})
    check('5.7.4', 'PATCH', '/api/inventory/ingredients/:id (kitchen)', 403, r, ms)

    r, ms = timed(httpx.patch, f'{BASE}/ingredients/not-a-real-id', cookies=nm, json={'name': 'x'})
    check('5.7.5', 'PATCH', '/api/inventory/ingredients/not-a-real-id', 404, r, ms,
          notes='malformed id gives 404, not a 500')

    # ------------------------------------------------------------------
    # 5.8 History
    # ------------------------------------------------------------------
    r, ms = timed(httpx.get, f'{BASE}/transactions', params={'ingredient_id': ing_id}, cookies=rd)
    rows = body(r) if r.status_code == 200 else []
    types = [t['transaction_type'] for t in rows]
    check('5.8.1', 'GET', '/api/inventory/transactions?ingredient_id=', 200, r, ms,
          ok=(len(rows) == 5 and types.count('PURCHASE') == 1 and types.count('USAGE') == 2
              and types.count('ADJUSTMENT') == 2),   # initial quantity + the count
          notes='initial quantity, purchase, 2 usages, adjustment')
    check('5.8.2', 'GET', '/api/inventory/transactions (fields)', 200, r, ms,
          ok=all(t.get('occurred_on') and 'quantity_change' in t and 'quantity_before' in t
                 and 'quantity_after' in t and t.get('transaction_type') for t in rows),
          notes='each row has date, signed quantity, before/after and type')
    check('5.8.3', 'GET', '/api/inventory/transactions (adds up)', 200, r, ms,
          ok=bool(rows) and round(sum(_q(t['quantity_change']) for t in rows), 3) == 4,
          notes='history sums to the quantity on hand (4)')

    r, ms = timed(httpx.get, f'{BASE}/transactions', params={'ingredient_id': 'not-a-real-id'}, cookies=nm)
    check('5.8.4', 'GET', '/api/inventory/transactions?ingredient_id=bad', 400, r, ms)

    # ------------------------------------------------------------------
    # 5.9 Remove = archive (history is kept)
    # ------------------------------------------------------------------
    r, ms = timed(httpx.delete, f'{BASE}/ingredients/{ing_id}', cookies=kitchen)
    check('5.9.1', 'DELETE', '/api/inventory/ingredients/:id (kitchen)', 403, r, ms)

    r, ms = timed(httpx.delete, f'{BASE}/ingredients/{ing_id}', cookies=nm)
    check('5.9.2', 'DELETE', '/api/inventory/ingredients/:id', 204, r, ms)
    created_ids.remove(ing_id)

    r, ms = timed(httpx.get, f'{BASE}/ingredients', cookies=nm)
    check('5.9.3', 'GET', '/api/inventory/ingredients (after remove)', 200, r, ms,
          ok=find(body(r) if r.status_code == 200 else [], ing_id) is None,
          notes='removed ingredient leaves the list')

    r, ms = timed(httpx.get, f'{BASE}/transactions', params={'ingredient_id': ing_id}, cookies=nm)
    rows = body(r) if r.status_code == 200 else []
    check('5.9.4', 'GET', '/api/inventory/transactions (after remove)', 200, r, ms,
          ok=len(rows) == 5 and all(t.get('ingredient_archived') for t in rows),
          notes='history is kept and marked as belonging to a removed ingredient')

    r, ms = timed(httpx.delete, f'{BASE}/ingredients/{ing_id}', cookies=nm)
    check('5.9.5', 'DELETE', '/api/inventory/ingredients/:id (already removed)', 404, r, ms)

    r, ms = timed(httpx.post, f'{BASE}/ingredients/{ing_id}/transactions', cookies=nm,
                  json={'transaction_type': 'PURCHASE', 'quantity': '1'})
    check('5.9.6', 'POST', '/api/inventory/ingredients/:id/transactions (removed)', 404, r, ms)

    # ------------------------------------------------------------------
    # Cleanup: archive whatever this run left active
    # ------------------------------------------------------------------
    for leftover in created_ids:
        httpx.delete(f'{BASE}/ingredients/{leftover}', cookies=nm)

    print_summary(results, MODULE)
    return results


if __name__ == '__main__':
    results = run()
    merge_results(results)
    print(f'\n  Results written to test_results.json')
    sys.exit(1 if any(r['status'] == 'FAIL' for r in results) else 0)
