import { ALLERGEN_LABELS } from './inventoryConstants';

// Shows allergen information without ever implying "allergen-free" when the
// information is missing. Anything that isn't explicitly LISTED (with at least
// one allergen) or NONE_VERIFIED is shown as "not specified".
export default function AllergenBadges({ status, allergens = [] }) {
  if (status === 'LISTED' && allergens.length > 0) {
    return (
      <div className="flex flex-wrap gap-1">
        {allergens.map((code) => (
          <span
            key={code}
            className="px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800 border border-amber-200"
          >
            {ALLERGEN_LABELS[code] ?? code}
          </span>
        ))}
      </div>
    );
  }

  if (status === 'NONE_VERIFIED') {
    return (
      <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-700">
        No known allergens (verified)
      </span>
    );
  }

  return (
    <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-500 border border-dashed border-gray-300">
      Allergens not specified
    </span>
  );
}
