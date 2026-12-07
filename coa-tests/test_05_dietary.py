"""Real local API persistence/role checks. Never runs against remote or sample hosts.
Run with a real local API on port 3001 and TEST_NM/TEST_RD/TEST_KITCHEN credentials.
No migrations, seeds, shared DB writes, or sample-preview endpoints are used here.
"""
import os
import unittest
from urllib.parse import urlparse
import json
import urllib.request
import urllib.error
import http.cookiejar
from pathlib import Path
# Local test settings only; do not read the app's database URL or secrets.
settings=Path(__file__).with_name('.env')
if settings.exists():
    for line in settings.read_text().splitlines():
        if line.strip() and not line.lstrip().startswith('#') and '=' in line:
            key,value=line.split('=',1);os.environ.setdefault(key.strip(),value.strip())
API_URL=os.environ.get('API_URL','http://localhost:3001')
CREDS={role:(os.environ.get('TEST_'+prefix+'_EMAIL'),os.environ.get('TEST_'+prefix+'_PASSWORD')) for role,prefix in [('nm','NM'),('rd','RD'),('kitchen','KITCHEN')]}
class Response:
    def __init__(self,status,body): self.status_code=status;self.body=body
    def json(self): return json.loads(self.body)
    def raise_for_status(self):
        if self.status_code>=400:raise RuntimeError('Local API returned HTTP '+str(self.status_code))
class Client:
    def __init__(self,base_url,timeout=20):
        self.base=base_url;self.timeout=timeout
        self.opener=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    def request(self,method,path,json=None):
        body=None if json is None else __import__('json').dumps(json).encode()
        request=urllib.request.Request(self.base+path,data=body,method=method,headers={'Content-Type':'application/json'})
        try:
            with self.opener.open(request,timeout=self.timeout) as r:return Response(r.status,r.read())
        except urllib.error.HTTPError as error:return Response(error.code,error.read())
    def get(self,path):return self.request('GET',path)
    def post(self,path,json):return self.request('POST',path,json)
    def put(self,path,json):return self.request('PUT',path,json)
    def close(self):pass

class DietaryApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        target=urlparse(API_URL)
        if target.hostname not in ('localhost','127.0.0.1','::1') or target.port != 3001:
            raise unittest.SkipTest('Requires the real local API on port 3001; remote/sample targets are refused.')
        if any(not all(CREDS[role]) for role in ('nm','rd','kitchen')):
            raise unittest.SkipTest('Real local role credentials are not configured. Do not use Cloud SQL credentials.')
        cls.clients={}
        for role in ('nm','rd','kitchen'):
            client=Client(base_url=API_URL,timeout=20)
            response=client.post('/api/auth/login',json=dict(zip(('email','password'),CREDS[role])))
            if response.status_code!=200:
                raise RuntimeError('Local authentication failed for '+role)
            cls.clients[role]=client
        response=cls.clients['nm'].post('/api/recipes',json={'name':'[LOCAL DIETARY TEST] Blueberry muffin','category':'BREAD','base_servings':100})
        response.raise_for_status();cls.recipe_id=response.json()['id']
        response=cls.clients['nm'].put('/api/recipes/'+cls.recipe_id+'/ingredients',json=[{'ingredient_name':'Blueberries','quantity_per_100_svgs':100,'unit':'g'}])
        response.raise_for_status()

    @classmethod
    def tearDownClass(cls):
        if hasattr(cls,'recipe_id'):
            # Archive only the test-created recipe; never delete existing records.
            cls.clients['nm'].put('/api/recipes/'+cls.recipe_id,json={'is_active':False})
        for client in getattr(cls,'clients',{}).values():client.close()

    def test_persistence_refresh_other_user_and_write_permissions(self):
        path='/api/recipes/'+self.recipe_id
        r=self.clients['nm'].get(path);r.raise_for_status();recipe=r.json()
        self.assertEqual(recipe['pork_status'],'UNKNOWN')
        payload={'pork_status':'NOT_PRESENT','fish_status':'CONTAINS','recipe_version':recipe['dietary_version'],'menu_components':[]}
        self.assertEqual(self.clients['rd'].put(path+'/dietary',json=payload).status_code,403)
        self.assertEqual(self.clients['kitchen'].put(path+'/dietary',json=payload).status_code,403)
        self.assertEqual(Client(API_URL).put(path+'/dietary',json=payload).status_code,401)
        saved=self.clients['nm'].put(path+'/dietary',json=payload);saved.raise_for_status()
        reader=self.clients['rd'].get(path);reader.raise_for_status();value=reader.json()
        self.assertEqual(value['pork_status'],'NOT_PRESENT');self.assertEqual(value['fish_status'],'CONTAINS')
        self.assertIsNotNone(value['dietary_reviewed_at'])
        self.assertEqual(self.clients['nm'].put(path+'/dietary',json=payload).status_code,409)
        # Missing profile must be an explicit unavailable response, not a zero profile.
        self.assertEqual(self.clients['rd'].get('/api/nutrition/recipe/'+self.recipe_id).status_code,404)

if __name__=='__main__':unittest.main(verbosity=2)
