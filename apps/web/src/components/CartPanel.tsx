'use client';

import { Clock, MapPin, Minus, Plus, ShieldCheck, ShoppingBag, Trash2 } from 'lucide-react';
import type { CartView } from '@/lib/api';

interface CartPanelProps {
  cart: CartView | null;
  busy: boolean;
  onUpdateQty: (dishId: string, quantity: number) => void;
  onClearConstraints: () => void;
  onAskPreview: () => void;
  onChangeLocation: () => void;
}

export function CartPanel({
  cart,
  busy,
  onUpdateQty,
  onClearConstraints,
  onAskPreview,
  onChangeLocation,
}: CartPanelProps) {
  const hasConstraints =
    cart &&
    (cart.activeConstraints.maxTotalInr !== undefined ||
      cart.activeConstraints.maxEtaMinutes !== undefined ||
      (cart.activeConstraints.extraAllergens?.length ?? 0) > 0 ||
      (cart.activeConstraints as any).dietOverride !== undefined);

  const budgetPct = cart
    ? Math.min(100, Math.round((cart.totalInr / Math.max(1, cart.budgetInr)) * 100))
    : 0;

  return (
    <div className="surface-card rounded-[24px] p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <ShoppingBag className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-[var(--ink-primary)]">Live Cart</h2>
            <p className="text-[11px] text-[var(--ink-secondary)]">
              {cart && cart.itemCount > 0
                ? `${cart.itemCount} item${cart.itemCount === 1 ? '' : 's'} · ${cart.restaurants.length} kitchen${cart.restaurants.length === 1 ? '' : 's'}`
                : 'Multi-kitchen cart synced with /mcp'}
            </p>
          </div>
        </div>
        {cart && cart.overallEtaMinutes > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-2)] px-2.5 py-1 text-xs font-semibold text-[var(--ink-primary)]">
            <Clock className="h-3.5 w-3.5 text-[var(--accent)]" />
            {cart.overallEtaMinutes} min
          </span>
        )}
      </div>

      {hasConstraints && cart && (
        <div className="mt-3 rounded-xl border border-[var(--amber-border)] bg-[var(--amber-soft)] p-2.5 text-[11px]">
          <div className="flex items-center justify-between font-semibold text-[var(--ink-primary)]">
            <span>Active Limits (Enforced in Code)</span>
            <button
              type="button"
              onClick={onClearConstraints}
              className="rounded-full border border-[var(--amber-border)] bg-[var(--surface-1)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)] hover:text-white"
            >
              Clear limits
            </button>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {cart.activeConstraints.maxTotalInr !== undefined && (
              <span className="rounded-full border border-[var(--amber-border)] bg-[var(--surface-1)] px-2 py-0.5 font-mono text-[var(--ink-primary)]">
                Max ₹{cart.activeConstraints.maxTotalInr}
              </span>
            )}
            {cart.activeConstraints.maxEtaMinutes !== undefined && (
              <span className="rounded-full border border-[var(--amber-border)] bg-[var(--surface-1)] px-2 py-0.5 font-mono text-[var(--ink-primary)]">
                ≤ {cart.activeConstraints.maxEtaMinutes}m
              </span>
            )}
            {(cart.activeConstraints.extraAllergens ?? []).map((a) => (
              <span
                key={a}
                className="rounded-full border border-[var(--crimson-border)] bg-[var(--surface-1)] px-2 py-0.5 font-mono text-[var(--crimson)]"
              >
                No {a}
              </span>
            ))}
          </div>
        </div>
      )}

      {!cart || cart.restaurants.length === 0 ? (
        <div className="mt-4 rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-2)]/65 p-5 text-center text-xs text-[var(--ink-secondary)]">
          <p className="font-semibold text-[var(--ink-primary)]">Your plate is empty</p>
          <p className="mt-1 leading-relaxed">
            Ask Genie for a meal, tap <span className="font-semibold text-[var(--accent)]">+ Add</span> on any card, or add via Antigravity / Claude over <span className="font-mono">/mcp</span>.
          </p>
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {cart.restaurants.map((group) => (
            <div
              key={group.restaurantId}
              className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)]/65 p-3"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
                <div>
                  <p className="text-xs font-bold text-[var(--ink-primary)]">{group.restaurantName}</p>
                  <p className="text-[11px] text-[var(--ink-secondary)]">
                    {group.cuisine} · {group.etaMinutes} min ETA
                  </p>
                </div>
                <span className="font-mono text-xs font-bold text-[var(--ink-primary)]">
                  ₹{group.subtotalInr}
                </span>
              </div>
              <div className="mt-2.5 space-y-2.5">
                {group.items.map((item) => (
                  <div key={item.dishId} className="flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-[var(--ink-primary)]">{item.name}</p>
                      <p className="text-[11px] text-[var(--ink-secondary)]">
                        ₹{item.unitPriceInr} × {item.quantity} · Spice {item.spiceLevel}/5
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onUpdateQty(item.dishId, item.quantity - 1)}
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--surface-1)] text-[var(--ink-primary)] transition hover:bg-[var(--surface-3)] disabled:opacity-50"
                        aria-label={`Decrease ${item.name}`}
                      >
                        {item.quantity === 1 ? (
                          <Trash2 className="h-3 w-3 text-[var(--crimson)]" />
                        ) : (
                          <Minus className="h-3 w-3" />
                        )}
                      </button>
                      <span className="w-5 text-center font-mono text-xs font-bold">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onUpdateQty(item.dishId, item.quantity + 1)}
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--surface-1)] text-[var(--ink-primary)] transition hover:bg-[var(--surface-3)] disabled:opacity-50"
                        aria-label={`Increase ${item.name}`}
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}

          {/* Budget Bar */}
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-[11px] text-[var(--ink-secondary)]">
              <span>Budget (₹{cart.budgetInr})</span>
              <span className={cart.budgetExceeded ? 'font-semibold text-[var(--amber)]' : ''}>
                {budgetPct}% used
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
              <div
                className={`h-full rounded-full transition-all duration-200 ${
                  cart.requiresHighValueReconfirmation
                    ? 'bg-[var(--crimson)]'
                    : cart.budgetExceeded
                      ? 'bg-[var(--amber)]'
                      : 'bg-[var(--sage)]'
                }`}
                style={{ width: `${budgetPct}%` }}
              />
            </div>
            {cart.requiresHighValueReconfirmation && (
              <p className="text-[11px] font-medium text-[var(--crimson)]">
                Above ₹2,000 — two-step high-value confirmation required before placing.
              </p>
            )}
          </div>

          {/* Totals */}
          <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-3 text-xs">
            <div className="flex justify-between text-[var(--ink-secondary)]">
              <span>Delivery Fee (Twiggy Genie)</span>
              <span className="font-semibold text-[var(--sage)]">FREE</span>
            </div>
            <div className="flex justify-between text-sm font-bold text-[var(--ink-primary)]">
              <span>Total</span>
              <span className="font-mono">₹{cart.totalInr}</span>
            </div>
            <div className="flex items-start justify-between gap-2 pt-1 text-[11px] text-[var(--ink-secondary)]">
              <div className="flex min-w-0 items-start gap-1.5">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                <span className="line-clamp-2">{cart.deliveryAddress}</span>
              </div>
              <button
                type="button"
                onClick={onChangeLocation}
                className="shrink-0 font-semibold text-[var(--accent)] hover:underline"
              >
                Change
              </button>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--sage)]">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Diet, allergens &amp; same-city verified in code</span>
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={onAskPreview}
            className="w-full rounded-xl bg-[var(--accent)] px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition duration-150 hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            Preview Order in Genie Chat
          </button>
        </div>
      )}
    </div>
  );
}
