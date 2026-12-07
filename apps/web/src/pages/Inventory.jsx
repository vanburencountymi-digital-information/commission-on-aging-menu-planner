import { useAuth } from '../contexts/AuthContext';
import { inventoryApi } from '../lib/api';
import InventoryView from '../components/inventory/InventoryView';

// Who can do what mirrors the API (which enforces it): Nutrition Manager and
// Admin manage ingredients and make adjustments; Kitchen Staff record purchases
// and usage; Dietitian is view-only.
const MANAGE_ROLES = ['NUTRITION_MANAGER', 'ADMIN'];
const RECORD_ROLES = ['NUTRITION_MANAGER', 'ADMIN', 'KITCHEN_STAFF'];

export default function Inventory() {
  const { user } = useAuth();
  return (
    <InventoryView
      api={inventoryApi}
      canManage={MANAGE_ROLES.includes(user?.role)}
      canRecord={RECORD_ROLES.includes(user?.role)}
    />
  );
}
