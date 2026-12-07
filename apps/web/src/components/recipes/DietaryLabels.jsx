import { dietaryStatus, dietaryIngredients } from '../../lib/dietary';

export default function DietaryLabels({ recipe }) {
  return (
    <span className="inline-flex flex-wrap gap-1" aria-label="Dietary information">
      {recipe?.dietary_reviewed_at && (recipe.reviewed_menu_components ?? []).map(component => <span key={`component-${component}`} className="text-[10px] rounded px-1 py-0.5 bg-blue-100 text-blue-900" title="Reviewed menu component; not a nutrition compliance result">Component: {component}</span>)}
      {dietaryIngredients(recipe).map(ingredient => {
        const status = dietaryStatus(recipe, ingredient);
        const label = status === 'CONTAINS' ? `Contains ${ingredient}`
          : status === 'NOT_PRESENT' ? `${ingredient.charAt(0).toUpperCase() + ingredient.slice(1)} not present (reviewed)`
          : `${ingredient.charAt(0).toUpperCase() + ingredient.slice(1)}: Not verified`;
        return <span key={ingredient} className={`text-[10px] rounded px-1 py-0.5 ${
          status === 'CONTAINS' ? 'bg-amber-100 text-amber-900' : 'bg-gray-100 text-gray-700'
        }`} title="Ingredient review only. Does not assess allergies or cross-contact.">{label}</span>;
      })}
    </span>
  );
}
