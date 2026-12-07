# -*- coding: utf-8 -*-
"""
Section 6 — Approval permissions by role, recipe cooldown, repeat rules [AUTO]

  6.1  Approval permissions by role: who may submit / approve / reject / publish
  6.2  Recipe cooldown: adding a recipe inside its cooldown is blocked on save,
       with the reason and the date it can be used again
  6.3  Repeat rules: Nutrition Manager / Admin may change them; Dietitian may
       only view; Kitchen may not see them; rejected changes leave values alone

Self-contained: each run creates fresh menus in an unused month, starting at
TEST_YEAR + 4, so it never touches the TEST_MONTH menu and is safe to re-run.
Never publishes, so it cannot change which menu kitchen staff see as current.
"""
import re
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))

import httpx
from helpers import (
    API_URL, TEST_YEAR,
    get_session, record, skip, merge_results, print_summary, timed,
)

MODULE = 'test_06_roles_and_repeat_rules'
FIRST_YEAR = TEST_YEAR + 4


def _new_menu(nm):
    """Create a DRAFT menu in the first unused month from FIRST_YEAR on."""
    for year in range(FIRST_YEAR, FIRST_YEAR + 10):
        for month in range(1, 13):
            r = httpx.post(f'{API_URL}/api/menus', json={'year': year, 'month': month}, cookies=nm)
            if r.status_code == 201:
                return httpx.get(f'{API_URL}/api/menus/{r.json()["id"]}', cookies=nm).json()
            if r.status_code != 409:
                return None
    return None


def _status(menu_id, nm):
    return httpx.get(f'{API_URL}/api/menus/{menu_id}', cookies=nm).json().get('status')


def _try(results, tid, cookies, method, path, expected, label, body=None):
    r, ms = timed(httpx.request, method, f'{API_URL}{path}', json=body, cookies=cookies)
    record(results, tid, method, label, expected, r.status_code, ms)
    return r


def approval_by_role(results, s, recipe_id):
    menu = _new_menu(s['nm'])
    if not menu:
        skip(results, '6.1', 'POST', '/api/menus', 'could not create a fresh menu')
        return
    mid = menu['id']
    # Fill every weekday with a HOT item so the menu can be submitted.
    for day in menu['days']:
        if not day.get('is_holiday'):
            httpx.post(f'{API_URL}/api/menus/{mid}/days/{day["id"]}/items',
                       json={'recipe_id': recipe_id, 'meal_type': 'HOT', 'override': True}, cookies=s['nm'])

    p = f'/api/menus/{mid}'
    # Submit: only Nutrition Manager / Admin
    _try(results, '6.1.1', s['rd'],      'POST', f'{p}/submit', 403, 'submit as DIETITIAN')
    _try(results, '6.1.2', s['kitchen'], 'POST', f'{p}/submit', 403, 'submit as KITCHEN_STAFF')
    _try(results, '6.1.3', s['nm'],      'POST', f'{p}/submit', 200, 'submit as NUTRITION_MANAGER')

    # Approve / reject: only Dietitian / Admin
    _try(results, '6.1.4', s['nm'],      'POST', f'{p}/approve', 403, 'approve as NUTRITION_MANAGER')
    _try(results, '6.1.5', s['kitchen'], 'POST', f'{p}/approve', 403, 'approve as KITCHEN_STAFF')
    _try(results, '6.1.6', s['nm'],      'POST', f'{p}/reject', 403, 'reject as NUTRITION_MANAGER', {'rd_notes': 'x'})
    _try(results, '6.1.7', s['kitchen'], 'POST', f'{p}/reject', 403, 'reject as KITCHEN_STAFF', {'rd_notes': 'x'})
    record(results, '6.1.8', 'GET', 'status still SUBMITTED after denied attempts',
           200, 200 if _status(mid, s['nm']) == 'SUBMITTED' else 0, 0)
    _try(results, '6.1.9', s['rd'],      'POST', f'{p}/approve', 200, 'approve as DIETITIAN')

    # Publish: only Nutrition Manager / Admin (not tested positively: would change
    # the kitchen's current menu)
    _try(results, '6.1.10', s['rd'],      'POST', f'{p}/publish', 403, 'publish as DIETITIAN')
    _try(results, '6.1.11', s['kitchen'], 'POST', f'{p}/publish', 403, 'publish as KITCHEN_STAFF')
    record(results, '6.1.12', 'GET', 'status APPROVED after denied publishes',
           200, 200 if _status(mid, s['nm']) == 'APPROVED' else 0, 0)


def cooldown_block(results, s, recipe_id):
    menu = _new_menu(s['nm'])
    if not menu:
        skip(results, '6.2', 'POST', '/api/menus', 'could not create a fresh menu')
        return
    mid = menu['id']
    days = [d for d in menu['days'] if not d.get('is_holiday')]
    first, second = days[0], days[1]

    r = httpx.post(f'{API_URL}/api/menus/{mid}/days/{first["id"]}/items',
                   json={'recipe_id': recipe_id, 'meal_type': 'HOT', 'override': True}, cookies=s['nm'])
    record(results, '6.2.1', 'POST', f'add recipe on {first["service_date"][:10]}', 201, r.status_code, 0)

    # Same recipe a few days later, no override → blocked on save
    r = _try(results, '6.2.2', s['nm'], 'POST', f'/api/menus/{mid}/days/{second["id"]}/items', 409,
             f'add same recipe on {second["service_date"][:10]} (inside cooldown)',
             {'recipe_id': recipe_id, 'meal_type': 'HOT'})
    body = r.json() if r.status_code == 409 else {}
    cd = body.get('cooldown') or {}
    msg = cd.get('message', '')
    has_reason = body.get('code') == 'RECIPE_COOLDOWN' and 'cooldown' in msg
    has_date = bool(cd.get('available_from')) and bool(re.search(r'used again starting \w+ \d+, \d{4}', msg))
    record(results, '6.2.3', 'POST', 'block gives the reason', 200, 200 if has_reason else 0, 0, notes=msg)
    record(results, '6.2.4', 'POST', 'block gives the date usable again', 200, 200 if has_date else 0, 0,
           notes=f'available_from={cd.get("available_from")}')

    day = httpx.get(f'{API_URL}/api/menus/{mid}', cookies=s['nm']).json()
    saved = next(d for d in day['days'] if d['id'] == second['id'])['items']
    record(results, '6.2.5', 'GET', 'blocked recipe was not saved', 200, 200 if not saved else 0, 0)


def repeat_rules(results, s):
    url = '/api/settings/cooldowns'
    before = httpx.get(f'{API_URL}{url}', cookies=s['nm']).json()
    side = next(r for r in before if r['category'] == 'SIDE')['cooldown_days']
    change = {'cooldowns': {'SIDE': side + 1}}

    _try(results, '6.3.1', s['nm'],      'GET', url, 200, 'view rules as NUTRITION_MANAGER')
    _try(results, '6.3.2', s['admin'],   'GET', url, 200, 'view rules as ADMIN')
    _try(results, '6.3.3', s['rd'],      'GET', url, 200, 'view rules as DIETITIAN')
    _try(results, '6.3.4', s['kitchen'], 'GET', url, 403, 'view rules as KITCHEN_STAFF')
    _try(results, '6.3.5', s['rd'],      'PUT', url, 403, 'change rule as DIETITIAN', change)
    _try(results, '6.3.6', s['kitchen'], 'PUT', url, 403, 'change rule as KITCHEN_STAFF', change)
    _try(results, '6.3.7', None,         'PUT', url, 401, 'change rule without login', change)
    after = httpx.get(f'{API_URL}{url}', cookies=s['nm']).json()
    still = next(r for r in after if r['category'] == 'SIDE')['cooldown_days']
    record(results, '6.3.8', 'GET', 'rule unchanged after rejected changes', 200, 200 if still == side else 0, 0,
           notes=f'SIDE cooldown {side} -> {still}')

    # Nutrition Manager can change it (then put it back)
    r = _try(results, '6.3.9', s['nm'], 'PUT', url, 200, 'change rule as NUTRITION_MANAGER', change)
    row = next((x for x in r.json() if x['category'] == 'SIDE'), {}) if r.status_code == 200 else {}
    record(results, '6.3.10', 'PUT', 'change records who made it', 200,
           200 if row.get('updated_by_name') and row.get('updated_at') else 0, 0,
           notes=f'updated_by={row.get("updated_by_name")}')
    httpx.put(f'{API_URL}{url}', json={'cooldowns': {'SIDE': side}}, cookies=s['nm'])


def run() -> list:
    results = []
    print(f'\n{"="*60}')
    print(f'  {MODULE} — Approval roles, cooldown, repeat rules')
    print('='*60)

    s = {role: get_session(role) for role in ('nm', 'rd', 'admin', 'kitchen')}
    hot = httpx.get(f'{API_URL}/api/recipes', params={'category': 'HOT_ENTREE'}, cookies=s['nm']).json()
    if not hot:
        skip(results, '6.0', 'GET', '/api/recipes', 'no active HOT_ENTREE recipe')
    else:
        approval_by_role(results, s, hot[0]['id'])
        cooldown_block(results, s, hot[-1]['id'])
        repeat_rules(results, s)

    merge_results(results)
    print_summary(results, MODULE)
    return results


if __name__ == '__main__':
    run()
