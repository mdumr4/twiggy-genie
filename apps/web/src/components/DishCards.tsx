'use client';

import { Clock, Flame, Plus, Star, Store } from 'lucide-react';
import { useState } from 'react';
import type { ShownDishCard, ShownRestaurantCard } from '@/lib/api';

function VegBadge({ vegType, jainFriendly }: { vegType: ShownDishCard['vegType']; jainFriendly: boolean }) {
  const color =
    vegType === 'veg'
      ? 'border-emerald-600 text-emerald-600'
      : vegType === 'egg'
        ? 'border-amber-600 text-amber-600'
        : 'border-red-600 text-red-600';
  const dot =
    vegType === 'veg'
      ? 'bg-emerald-600'
      : vegType === 'egg'
        ? 'bg-amber-600'
        : 'bg-red-600';

  return (
    <span className="inline-flex items-center gap-1">
      <span
        className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border ${color}`}
        title={vegType}
      >
        <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      </span>
      {jainFriendly && (
        <span className="rounded bg-emerald-50 px-1 py-0.5 text-[10px] font-semibold text-emerald-800">
          Jain
        </span>
      )}
    </span>
  );
}

export function DishCards({
  dishes,
  restaurants,
  disabled,
  onQuickAdd,
  onInspectRestaurant,
}: {
  dishes?: ShownDishCard[];
  restaurants?: ShownRestaurantCard[];
  disabled?: boolean;
  onQuickAdd: (dish: ShownDishCard) => Promise<void>;
  onInspectRestaurant: (restaurant: ShownRestaurantCard) => void;
}) {
  const [addingId, setAddingId] = useState<string | null>(null);

  const hasDishes = Boolean(dishes && dishes.length > 0);
  const hasRestaurants = Boolean(!hasDishes && restaurants && restaurants.length > 0);

  if (!hasDishes && !hasRestaurants) return null;

  return (
    <div className="mt-3 space-y-2">
      {hasDishes && (
        <>
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-[#7c7468]">
            <span>Verified Catalog Matches</span>
            <span>Click + Add or say “option 1”</span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {dishes!.map((dish, idx) => (
              <div
                key={`${dish.dishId}-${idx}`}
                className="flex flex-col justify-between rounded-2xl border border-[#e6dfd3] bg-[#faf8f4] p-3 transition hover:border-[#d4c6b2] hover:bg-white"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#171614] text-[10px] font-bold text-white">
                        {idx + 1}
                      </span>
                      <VegBadge vegType={dish.vegType} jainFriendly={dish.jainFriendly} />
                    </div>
                    <span className="font-mono text-xs font-bold text-[#171614]">
                      ₹{dish.priceInr}
                    </span>
                  </div>

                  <p className="mt-1.5 text-xs font-bold leading-snug text-[#171614]">
                    {dish.name}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] text-[#5c574f]">
                    {dish.restaurantName} · {dish.cuisine}
                  </p>
                </div>

                <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[#ece4d8] pt-2">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#5c574f]">
                    <span className="inline-flex items-center gap-0.5">
                      <Clock className="h-3 w-3 text-[#7c7468]" />
                      {dish.etaMinutes}m
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <Star className="h-3 w-3 fill-amber-400 text-amber-500" />
                      {dish.rating.toFixed(1)}
                    </span>
                    <span
                      className={`inline-flex items-center gap-0.5 ${
                        dish.spiceLevel >= 4 ? 'font-semibold text-[#c2410c]' : ''
                      }`}
                    >
                      <Flame className="h-3 w-3" />
                      {dish.spiceLevel}/5
                    </span>
                  </div>

                  <button
                    type="button"
                    disabled={disabled || addingId === dish.dishId}
                    onClick={async () => {
                      setAddingId(dish.dishId);
                      try {
                        await onQuickAdd(dish);
                      } finally {
                        setAddingId(null);
                      }
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#e85d2a] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[#cf4c1c] disabled:opacity-50"
                  >
                    <Plus className="h-3 w-3" />
                    {addingId === dish.dishId ? 'Adding...' : 'Add'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {hasRestaurants && (
        <>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#7c7468]">
            Verified Restaurants
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {restaurants!.map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between gap-2 rounded-2xl border border-[#e6dfd3] bg-[#faf8f4] p-3"
              >
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 truncate text-xs font-bold text-[#171614]">
                    <Store className="h-3.5 w-3.5 shrink-0 text-[#e85d2a]" />
                    <span className="truncate">{r.name}</span>
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#5c574f]">
                    {r.cuisine} · ⭐ {r.rating.toFixed(1)} · ~{r.minEtaMinutes}m
                  </p>
                </div>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onInspectRestaurant(r)}
                  className="shrink-0 rounded-lg border border-[#dfd6c8] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#171614] hover:border-[#e85d2a] hover:text-[#e85d2a] disabled:opacity-50"
                >
                  Menu
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
