'use client';

import { Clock, MapPin, Minus, Plus, ShieldCheck, ShoppingBag, Trash2 } from 'lucide-react';
import type { CartView } from '@/lib/api';

interface CartPanelProps {
  cart: CartView | null;
  busy: boolean;
  onUpdateQty: (dishId: string, quantity: number) => void;
  onClearConstraints: () => void;
  onAskPreview: () => void;
}

export function CartPanel({
  cart,
  busy,
  onUpdateQty,
  onClearConstraints,
  onAskPreview,
}: CartPanelProps) {
  const hasConstraints =
    cart &&
    (cart.activeConstraints.maxTotalInr !== undefined ||
      cart.activeConstraints.maxEtaMinutes !== undefined ||
      (cart.activeConstraints.extraAllergens?.length ?? 0) > 0 ||
      cart.activeConstraints.minSpice !== undefined);

  const budgetPct = cart ? Math.min(100, Math.round((cart.totalInr / Math.max(1, cart.budgetInr)) * 100)) : 0;

  return (
    <div className="rounded-2xl border border-[#e6dfd3] bg-white p-4 shadow-xs">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#fff1eb] text-[#e85d2a]">
            <ShoppingBag className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#171614]">Live Cart</h2>
            <p className="text-[11px] text-[#5c574f]">
              {cart && cart.itemCount > 0
                ? `${cart.itemCount} item${cart.itemCount === 1 ? '' : 's'} · ${cart.restaurants.length} restaurant${cart.restaurants.length === 1 ? '' : 's'}`
                : 'Multi-restaurant cart ready'}
            </p>
          </div>
        </div>
        {cart && cart.overallEtaMinutes > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#f3efe7] px-2.5 py-1 text-xs font-medium text-[#171614]">
            <Clock className="h-3.5 w-3.5 text-[#e85d2a]" />
            {cart.overallEtaMinutes} min
          </span>
        )}
      </div>

      {hasConstraints && cart && (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 text-[11px]">
          <div className="flex items-center justify-between font-semibold text-amber-950">
            <span>Active Order Limits (Enforced in Code)</span>
            <button
              type="button"
              onClick={onClearConstraints}
              className="text-[10px] underline hover:text-amber-700"
            >
              Clear
            </button>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {cart.activeConstraints.maxTotalInr !== undefined && (
              <span className="rounded-full bg-white px-2 py-0.5 font-mono text-amber-900 border border-amber-200">
                Max ₹{cart.activeConstraints.maxTotalInr}
              </span>
            )}
            {cart.activeConstraints.maxEtaMinutes !== undefined && (
              <span className="rounded-full bg-white px-2 py-0.5 font-mono text-amber-900 border border-amber-200">
                ≤ {cart.activeConstraints.maxEtaMinutes}m
              </span>
            )}
            {cart.activeConstraints.minSpice !== undefined && (
              <span className="rounded-full bg-white px-2 py-0.5 font-mono text-amber-900 border border-amber-200">
                Spice ≥ {cart.activeConstraints.minSpice}
              </span>
            )}
            {(cart.activeConstraints.extraAllergens ?? []).map((a) => (
              <span
                key={a}
                className="rounded-full bg-white px-2 py-0.5 font-mono text-red-800 border border-red-200"
              >
                No {a}
              </span>
            ))}
          </div>
        </div>
      )}

      {!cart || cart.restaurants.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-[#dfd6c8] bg-[#faf8f4] p-5 text-center text-xs text-[#5c574f]">
          <p className="font-medium text-[#171614]">Your cart is empty</p>
          <p className="mt-1">
            Ask Genie for a meal, or add items from Claude / Cursor via <span className="font-mono">/mcp</span> — changes sync here live.
          </p>
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {cart.restaurants.map((group) => (
            <div
              key={group.restaurantId}
              className="rounded-xl border border-[#eee7db] bg-[#faf8f4] p-3"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[#e6dfd3] pb-2">
                <div>
                  <p className="text-xs font-semibold text-[#171614]">{group.restaurantName}</p>
                  <p className="text-[11px] text-[#5c574f]">
                    {group.cuisine} · {group.etaMinutes} min ETA
                  </p>
                </div>
                <span className="font-mono text-xs font-semibold text-[#171614]">
                  ₹{group.subtotalInr}
                </span>
              </div>
              <div className="mt-2 space-y-2">
                {group.items.map((item) => (
                  <div key={item.dishId} className="flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-[#171614]">{item.name}</p>
                      <p className="text-[11px] text-[#5c574f]">
                        ₹{item.unitPriceInr} × {item.quantity} · Spice {item.spiceLevel}/5
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onUpdateQty(item.dishId, item.quantity - 1)}
                        className="flex h-6 w-6 items-center justify-center rounded-lg border border-[#dfd6c8] bg-white text-[#171614] hover:bg-[#f3efe7] disabled:opacity-50"
                        aria-label={`Decrease ${item.name}`}
                      >
                        {item.quantity === 1 ? (
                          <Trash2 className="h-3 w-3 text-red-600" />
                        ) : (
                          <Minus className="h-3 w-3" />
                        )}
                      </button>
                      <span className="w-5 text-center font-mono text-xs font-semibold">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onUpdateQty(item.dishId, item.quantity + 1)}
                        className="flex h-6 w-6 items-center justify-center rounded-lg border border-[#dfd6c8] bg-white text-[#171614] hover:bg-[#f3efe7] disabled:opacity-50"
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
            <div className="flex items-center justify-between text-[11px] text-[#5c574f]">
              <span>Budget (₹{cart.budgetInr})</span>
              <span className={cart.budgetExceeded ? 'font-semibold text-amber-700' : ''}>
                {budgetPct}% used
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#eee7db]">
              <div
                className={`h-full rounded-full transition-all ${
                  cart.requiresHighValueReconfirmation
                    ? 'bg-red-500'
                    : cart.budgetExceeded
                      ? 'bg-amber-500'
                      : 'bg-emerald-600'
                }`}
                style={{ width: `${budgetPct}%` }}
              />
            </div>
            {cart.requiresHighValueReconfirmation && (
              <p className="text-[11px] font-medium text-amber-800">
                Above ₹2,000 — two-step high-value confirmation required before placing.
              </p>
            )}
          </div>

          {/* Totals */}
          <div className="space-y-1 border-t border-[#e6dfd3] pt-3 text-xs">
            <div className="flex justify-between text-[#5c574f]">
              <span>Delivery Fee (Twiggy Genie)</span>
              <span className="font-medium text-emerald-700">FREE</span>
            </div>
            <div className="flex justify-between text-sm font-bold text-[#171614]">
              <span>Total</span>
              <span className="font-mono">₹{cart.totalInr}</span>
            </div>
            <div className="flex items-start gap-1.5 pt-1 text-[11px] text-[#5c574f]">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#e85d2a]" />
              <span className="line-clamp-2">{cart.deliveryAddress}</span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Diet, allergens & same-city verified in code</span>
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={onAskPreview}
            className="w-full rounded-xl bg-[#e85d2a] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#cf4c1c] disabled:opacity-50"
          >
            Preview Order in Genie Chat
          </button>
        </div>
      )}
    </div>
  );
}
