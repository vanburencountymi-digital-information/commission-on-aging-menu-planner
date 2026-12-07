import { Snowflake } from 'lucide-react';
import RecipeChip from './RecipeChip';
import ConflictBadge from './ConflictBadge';

export default function CalendarCell({ dateStr, menuDay, inMonth, isSelected, onSelect }) {
  const dayNum = parseInt(dateStr.slice(8), 10);
  const hotItems  = menuDay?.items?.filter(i => i.meal_type === 'HOT')  ?? [];
  const coldItems = menuDay?.items?.filter(i => i.meal_type === 'COLD') ?? [];
  const conflicts = menuDay?.conflicts ?? [];
  const dietaryWarnings = menuDay?.dietary_warnings ?? [];
  const hasDietaryConflict = dietaryWarnings.some(warning => warning.evidence);
  // Sides and breads normally stay out of the compact calendar, but show
  // any that caused a dietary warning so staff can see its source.
  const conflictingExtras = (menuDay?.items ?? []).filter(item =>
    !['HOT', 'COLD'].includes(item.meal_type) &&
    dietaryWarnings.some(warning => warning.evidence && warning.recipe_id === item.recipe_id)
  );

  // Show snowflake when there are frozen servings available (prepared > served)
  const hasFrozen = menuDay?.actual_prepared != null &&
                    menuDay?.actual_served != null &&
                    menuDay.actual_prepared > menuDay.actual_served;

  return (
    <div
      onClick={menuDay ? onSelect : undefined}
      className={[
        'min-h-32 p-2 border-r last:border-r-0 transition-colors',
        inMonth ? 'bg-white' : 'bg-gray-50',
        menuDay ? 'cursor-pointer hover:bg-blue-50' : 'cursor-default',
        isSelected ? 'ring-2 ring-inset ring-blue-500 bg-blue-50' : '',
      ].join(' ')}
    >
      {/* Date row */}
      <div className="flex items-start justify-between mb-1">
        <span className={`text-sm font-medium ${inMonth ? 'text-gray-900' : 'text-gray-300'}`}>
          {dayNum}
        </span>
        <div className="flex items-center gap-1">
          {menuDay?.is_holiday && (
            <span className="text-xs bg-amber-100 text-amber-700 px-1 rounded leading-tight">H</span>
          )}
          {hasFrozen && (
            <span title={`${menuDay.actual_prepared - menuDay.actual_served} frozen servings available`}>
              <Snowflake size={12} className="text-cyan-400" />
            </span>
          )}
          <ConflictBadge conflicts={conflicts} />
        </div>
      </div>

      {/* Items */}
      {menuDay && (
        <div className="space-y-0.5">
          {dietaryWarnings.length > 0 && (
            <button type="button" aria-label={`Review dietary warnings for ${dateStr}`}
              onClick={event => { event.stopPropagation(); onSelect?.(); }}
              className={`max-w-full text-left rounded px-1.5 py-0.5 text-xs font-medium ${hasDietaryConflict ? 'bg-amber-100 text-amber-900' : 'bg-gray-100 text-gray-700'}`}>
              {hasDietaryConflict ? 'Possible dietary conflict' : 'Dietary review needed'}
            </button>
          )}
          {hotItems.map(item => (
            <RecipeChip key={item.id} name={item.recipe_name} recipe={item} type="HOT" />
          ))}
          {coldItems.map(item => (
            <RecipeChip key={item.id} name={item.recipe_name} recipe={item} type="COLD" />
          ))}
          {conflictingExtras.map(item => (
            <div key={item.id} className="rounded border border-amber-300 bg-amber-50 px-1.5 py-1 text-xs text-amber-900">
              <p className="font-medium">{item.recipe_name}</p>
              <p>{[...new Set(dietaryWarnings.filter(warning => warning.evidence && warning.recipe_id === item.recipe_id).map(warning => warning.evidence))].join(', ')}</p>
            </div>
          ))}
          {hotItems.length === 0 && coldItems.length === 0 && conflictingExtras.length === 0 && (
            <span className="text-xs text-gray-300">+ add items</span>
          )}
        </div>
      )}
    </div>
  );
}
