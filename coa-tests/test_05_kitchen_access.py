# -*- coding: utf-8 -*-
"""
Section 5 — Kitchen staff menu access [AUTO]

API-level checks (not just UI) that KITCHEN_STAFF can see menus but cannot
edit them or change their approval state.

Self-contained: creates its own menu in a far-future year so it does not touch
the TEST_MONTH menu used by test_03/test_04.
"""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))

import httpx
from helpers import (
    API_URL, TEST_YEAR,
    get_session, record, skip, merge_results, print_summary, timed,
)

MODULE = 'test_05_kitchen_access'

ACCESS_YEAR  = TEST_YEAR + 3
ACCESS_MONTH = 3


def _menu_for(year, month, nm):
    """Return the menu for year/month, creating it as DRAFT if missing."""
    r = httpx.post(f'{API_URL}/api/menus', json={'year': year, 'month': month}, cookies=nm)
    if r.status_code == 201:
        return r.json()
    r = httpx.get(f'{API_URL}/api/menus', params={'year': year, 'month': month}, cookies=nm)
    if r.status_code == 200 and r.json():
        return r.json()[0]
    return None


def run() -> list:
    results = []
    print(f'\n{"="*60}')
    print(f'  {MODULE} — Kitchen staff menu access')
    print('='*60)

    nm      = get_session('nm')
    kitchen = get_session('kitchen')

    hot = httpx.get(f'{API_URL}/api/recipes', params={'category': 'HOT_ENTREE'}, cookies=nm).json()
    menu = _menu_for(ACCESS_YEAR, ACCESS_MONTH, nm)
    if not hot or not menu:
        skip(results, '5.0', 'POST', '/api/menus', 'could not create fixture menu')
        merge_results(results)
        return results
    recipe_id, m_id = hot[0]['id'], menu['id']

    # Make sure the fixture has one item to try deleting.
    menu = httpx.get(f'{API_URL}/api/menus/{m_id}', cookies=nm).json()
    day_id = menu['days'][0]['id']
    if not menu['days'][0]['items']:
        httpx.post(f'{API_URL}/api/menus/{m_id}/days/{day_id}/items',
                   json={'recipe_id': recipe_id, 'meal_type': 'HOT', 'override': True}, cookies=nm)
        menu = httpx.get(f'{API_URL}/api/menus/{m_id}', cookies=nm).json()
    item_id = menu['days'][0]['items'][0]['id']

    # --- 5.1 Kitchen can see menus --------------------------------------------
    for tid, path in [
        ('5.1.1', f'/api/menus/{m_id}'),
        ('5.1.2', f'/api/menus/{m_id}/nutrition'),
    ]:
        r, ms = timed(httpx.get, f'{API_URL}{path}', cookies=kitchen)
        record(results, tid, 'GET', f'{path} (kitchen)', 200, r.status_code, ms)

    # --- 5.2 Kitchen cannot edit menus or change approval state ---------------
    writes = [
        ('5.2.1',  'POST',   '/api/menus', {'year': ACCESS_YEAR, 'month': ACCESS_MONTH + 1}),
        ('5.2.2',  'POST',   f'/api/menus/{m_id}/days/{day_id}/items', {'recipe_id': recipe_id, 'meal_type': 'SIDE'}),
        ('5.2.3',  'DELETE', f'/api/menus/{m_id}/days/{day_id}/items/{item_id}', None),
        ('5.2.4',  'PATCH',  f'/api/menus/{m_id}/days/{day_id}', {'is_holiday': True}),
        ('5.2.5',  'PATCH',  f'/api/menus/{m_id}', {'planning_notes': 'kitchen edit'}),
        ('5.2.6',  'POST',   f'/api/menus/{m_id}/submit', None),
        ('5.2.7',  'POST',   f'/api/menus/{m_id}/approve', None),
        ('5.2.8',  'POST',   f'/api/menus/{m_id}/reject', {'rd_notes': 'kitchen'}),
        ('5.2.9',  'POST',   f'/api/menus/{m_id}/publish', None),
        ('5.2.10', 'POST',   f'/api/menus/{m_id}/archive', None),
        ('5.2.11', 'PATCH',  f'/api/menus/{m_id}/narrative', {'narrative': 'kitchen'}),
        ('5.2.12', 'PATCH',  f'/api/menus/{m_id}/days/{day_id}/servings', {'estimated_servings': 1}),
    ]
    for tid, method, path, body in writes:
        r, ms = timed(httpx.request, method, f'{API_URL}{path}', json=body, cookies=kitchen)
        record(results, tid, method, f'{path} (kitchen)', 403, r.status_code, ms)

    after = httpx.get(f'{API_URL}/api/menus/{m_id}', cookies=nm).json()
    unchanged = after['status'] == menu['status'] and \
        sum(len(d['items']) for d in after['days']) == sum(len(d['items']) for d in menu['days'])
    record(results, '5.2.13', 'GET', f'/api/menus/{m_id} (unchanged after kitchen writes)',
           200, 200 if unchanged else 0, 0,
           notes='' if unchanged else 'menu changed after kitchen write attempts')

    merge_results(results)
    print_summary(results, MODULE)
    return results


if __name__ == '__main__':
    run()
