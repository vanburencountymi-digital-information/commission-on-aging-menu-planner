// DEV-ONLY entry point for previewing the Inventory page with sample data.
// Open http://localhost:3000/inventory-preview.html while `npm run dev:web` is running.
//
// It does not use the app's login, AuthContext, router or the real API, so it
// works without a database or Google Cloud access and changes nothing about how
// the normal app signs people in. It is not part of `npm run build`.

import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import InventoryView from '../components/inventory/InventoryView';
import { createDemoInventoryApi } from './inventoryDemoApi';
import '../index.css';

if (!import.meta.env.DEV) {
  throw new Error('The inventory preview is only available in development mode.');
}

const ROLES = [
  { value: 'NUTRITION_MANAGER', label: 'Nutrition Manager (full access)', manage: true,  record: true  },
  { value: 'KITCHEN_STAFF',     label: 'Kitchen Staff (purchases & usage)', manage: false, record: true  },
  { value: 'DIETITIAN',         label: 'Dietitian (view only)',            manage: false, record: false },
];

function PreviewApp() {
  const queryClient = useQueryClient();
  const [api, setApi] = useState(() => createDemoInventoryApi());
  const [resetCount, setResetCount] = useState(0);
  const [roleValue, setRoleValue] = useState(ROLES[0].value);
  const role = ROLES.find((r) => r.value === roleValue);

  const reset = () => {
    setApi(createDemoInventoryApi());
    queryClient.clear();
    setResetCount((n) => n + 1);
  };

  return (
    <div className="flex flex-col h-screen bg-gray-50">
      <div className="bg-amber-100 border-b border-amber-300 text-amber-900 text-xs px-4 py-2 flex items-center gap-x-5 gap-y-1 flex-wrap">
        <strong>DEV PREVIEW — sample data only.</strong>
        <span>Nothing is saved, and no database or login is used. Refreshing resets the data.</span>
        <label className="flex items-center gap-2">
          Viewing as
          <select
            value={roleValue}
            onChange={(e) => setRoleValue(e.target.value)}
            className="border border-amber-300 rounded px-2 py-0.5 bg-white text-amber-900"
          >
            {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </label>
        <button onClick={reset} className="underline hover:no-underline">Reset sample data</button>
      </div>
      <div className="flex-1 overflow-hidden">
        <InventoryView key={resetCount} api={api} canManage={role.manage} canRecord={role.record} />
      </div>
    </div>
  );
}

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <PreviewApp />
    </QueryClientProvider>
  </StrictMode>
);
