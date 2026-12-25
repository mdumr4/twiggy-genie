'use client';

import { Clock, Flame, Plus, Star, Store } from 'lucide-react';
import { useState } from 'react';
import type { ShownDishCard, ShownRestaurantCard } from '@/lib/api';

function VegBadge({
  vegType,
  jainFriendly,
}: {
  vegType: ShownDishCard['vegType'];
  jainFriendly: boolean;
}) {
  const color =
    vegType === 'veg'
      ? 'border-[var(--sage)] text-[var(--sage)]'
      : vegType === 'egg'
        ? 'border-[var(--amber)] text-[var(--amber)]'
        : 'border-[var(--crimson)] text-[var(--crimson)]';
  const dot =
    vegType === 'veg'
      ? 'bg-[var(--sage)]'
      : vegType === 'egg'
        ? 'bg-[var(--amber)]'
        : 'bg-[var(--crimson)]';

  return (
    <span className="inline-flex items-center gap-1">
      <span
        className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border ${color}`}
        title={vegType}
      >
        <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      </span>
      {jainFriendly && (
        <span className="rounded bg-[var(--sage-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--sage)]">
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
    <div className="mt-3 space-y-2.5">
      {hasDishes && (
        <>
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            <span>Verified Kitchen Matches</span>
            <span>Click + Add or say “option 1”</span>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {dishes!.map((dish, idx) => (
              <div
                key={`${dish.dishId}-${idx}`}
                className="flex flex-col justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)]/70 p-3.5 transition duration-150 hover:-translate-y-0.5 hover:border-[var(--accent-border)] hover:bg-[var(--surface-1)] hover:shadow-xs"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--surface-header)] text-[10px] font-bold text-[#fdf9f3]">
                        {idx + 1}
                      </span>
                      <VegBadge vegType={dish.vegType} jainFriendly={dish.jainFriendly} />
                    </div>
                    <span className="font-mono text-xs font-bold text-[var(--ink-primary)]">
                      ₹{dish.priceInr}
                    </span>
                  </div>

                  <p className="mt-2 text-[13px] font-bold leading-snug text-[var(--ink-primary)]">
                    {dish.name}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] text-[var(--ink-secondary)]">
                    {dish.restaurantName} · {dish.cuisine}
                  </p>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--ink-secondary)]">
                    <span className="inline-flex items-center gap-0.5">
                      <Clock className="h-3 w-3 text-[var(--ink-muted)]" />
                      {dish.etaMinutes}m
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <Star className="h-3 w-3 fill-[var(--amber)] text-[var(--amber)]" />
                      {dish.rating.toFixed(1)}
                    </span>
                    <span
                      className={`inline-flex items-center gap-0.5 ${
                        dish.spiceLevel >= 4 ? 'font-semibold text-[var(--accent)]' : ''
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
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-[11px] font-semibold text-white shadow-2xs transition duration-150 hover:bg-[var(--accent-hover)] disabled:opacity-50"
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
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            Verified Restaurants
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {restaurants!.map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)]/70 p-3"
              >
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 truncate text-xs font-bold text-[var(--ink-primary)]">
                    <Store className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                    <span className="truncate">{r.name}</span>
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--ink-secondary)]">
                    {r.cuisine} · ★ {r.rating.toFixed(1)} · ~{r.minEtaMinutes}m
                  </p>
                </div>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onInspectRestaurant(r)}
                  className="shrink-0 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-1)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink-primary)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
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
