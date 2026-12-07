import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import {
  unitLabel, formatQuantity, parseQuantityInput, round3, todayLocalIso, errorMessage,
} from './inventoryConstants';

const META = {
  PURCHASE: {
    title: 'Record Purchase',
    qtyLabel: 'Quantity purchased',
    cta: 'Record Purchase',
    button: 'bg-green-600 hover:bg-green-700',
    help: 'Adds to the quantity on hand.',
  },
  USAGE: {
    title: 'Record Usage',
    qtyLabel: 'Quantity used',
    cta: 'Record Usage',
    button: 'bg-amber-600 hover:bg-amber-700',
    help: 'Subtracts from the quantity on hand. It cannot go below zero.',
  },
  ADJUSTMENT: {
    title: 'Adjust Quantity',
    qtyLabel: 'New quantity on hand',
    cta: 'Save Adjustment',
    button: 'bg-blue-600 hover:bg-blue-700',
    help: 'Use after a count or to correct a mistake. Enter what is actually on hand now.',
  },
};

// Purchase / usage / adjustment for one ingredient. Quantities are always in the
// ingredient's own unit — there is no unit picker and no conversion.
export default function StockActionModal({ api, ingredient, type, onClose }) {
  const qc = useQueryClient();
  const uid = useId();
  const meta = META[type];
  const label = unitLabel(ingredient.unit);
  const onHand = Number(ingredient.quantity_on_hand);

  const [qty, setQty] = useState(type === 'ADJUSTMENT' ? formatQuantity(ingredient.quantity_on_hand) : '');
  const [date, setDate] = useState(todayLocalIso());
  const [note, setNote] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const mutation = useMutation({
    mutationFn: (payload) => api.recordTransaction(ingredient.id, payload),
    // Wait for the refreshed list before closing, so the new quantity is already showing.
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['inventory'] });
      onClose();
    },
  });

  const check = parseQuantityInput(qty, { unit: ingredient.unit, allowZero: type === 'ADJUSTMENT' });
  let problem = check.ok ? '' : check.error;
  let after = null;
  if (check.ok) {
    if (type === 'PURCHASE') after = round3(onHand + check.value);
    if (type === 'USAGE') {
      if (check.value > onHand) problem = `Only ${formatQuantity(onHand)} ${label} on hand`;
      else after = round3(onHand - check.value);
    }
    if (type === 'ADJUSTMENT') {
      if (check.value === onHand) problem = 'That matches the current quantity';
      else after = check.value;
    }
  }
  const noteError = type === 'ADJUSTMENT' && !note.trim() ? 'Add a short reason for the adjustment' : '';

  const submit = () => {
    setSubmitted(true);
    if (problem || noteError || !date) return;
    const payload = type === 'ADJUSTMENT'
      ? { transaction_type: type, new_quantity: qty.trim(), occurred_on: date, note: note.trim() }
      : { transaction_type: type, quantity: qty.trim(), occurred_on: date, ...(note.trim() && { note: note.trim() }) };
    mutation.mutate(payload);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-md p-6">
        <div className="flex items-center justify-between mb-1">
          <h2 className="font-semibold text-gray-900">{meta.title}</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600" aria-label="Close"><X size={16} /></button>
        </div>
        <p className="text-sm text-gray-600">{ingredient.name}</p>
        <p className="text-xs text-gray-500 mb-4">
          On hand now: <span className="font-medium tabular-nums">{formatQuantity(ingredient.quantity_on_hand)} {label}</span>
        </p>

        <div className="space-y-4">
          <div>
            <label htmlFor={`${uid}-qty`} className="block text-xs font-medium text-gray-600 mb-1">{meta.qtyLabel}</label>
            <div className="flex items-center gap-2">
              <input
                id={`${uid}-qty`}
                type="text"
                inputMode="decimal"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                className="flex-1 text-sm border rounded px-3 py-2 outline-none focus:border-blue-400 tabular-nums"
                autoFocus
              />
              <span className="text-sm text-gray-500 w-16">{label}</span>
            </div>
            <p className="text-xs text-gray-400 mt-1">{meta.help}</p>
            {(submitted || qty.trim() !== '') && problem && <p className="text-xs text-red-600 mt-1">{problem}</p>}
            {after !== null && (
              <p className="text-xs text-gray-600 mt-1">
                After this: <span className="font-medium tabular-nums">{formatQuantity(after)} {label}</span>
              </p>
            )}
          </div>

          <div>
            <label htmlFor={`${uid}-date`} className="block text-xs font-medium text-gray-600 mb-1">Date</label>
            <input
              id={`${uid}-date`}
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full text-sm border rounded px-3 py-2 outline-none focus:border-blue-400"
            />
          </div>

          <div>
            <label htmlFor={`${uid}-note`} className="block text-xs font-medium text-gray-600 mb-1">
              {type === 'ADJUSTMENT' ? 'Reason' : 'Note (optional)'}
            </label>
            <input
              id={`${uid}-note`}
              type="text"
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
              placeholder={type === 'PURCHASE' ? 'Invoice #, delivery, etc.' : type === 'USAGE' ? 'Meal or reason' : 'e.g. Monthly count'}
              className="w-full text-sm border rounded px-3 py-2 outline-none focus:border-blue-400"
            />
            {submitted && noteError && <p className="text-xs text-red-600 mt-1">{noteError}</p>}
          </div>

          {mutation.isError && (
            <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">
              {errorMessage(mutation.error)}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-2 mt-5">
          <button onClick={onClose} className="px-4 py-2 text-sm rounded border border-gray-300 hover:bg-gray-50">Cancel</button>
          <button
            onClick={submit}
            disabled={mutation.isPending}
            className={`px-4 py-2 text-sm rounded text-white disabled:opacity-50 ${meta.button}`}
          >
            {mutation.isPending ? 'Saving…' : meta.cta}
          </button>
        </div>
      </div>
    </div>
  );
}
