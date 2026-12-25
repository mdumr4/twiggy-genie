'use client';

import { Check, FastForward, Package, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { API_BASE, getStoredToken, type OrderRecord } from '@/lib/api';

const STAGES: OrderRecord['status'][] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

const LABELS: Record<string, string> = {
  PLACED: 'Placed',
  ACCEPTED: 'Accepted',
  PREPARING: 'Preparing',
  OUT_FOR_DELIVERY: 'On the way',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

interface OrderTrackerProps {
  order: OrderRecord;
  onCancel: (orderId: string) => void;
  onAdvance: (orderId: string) => void;
  onStatusUpdated: (orderId: string, status: OrderRecord['status']) => void;
}

export function OrderTracker({
  order,
  onCancel,
  onAdvance,
  onStatusUpdated,
}: OrderTrackerProps) {
  const [liveStatus, setLiveStatus] = useState<OrderRecord['status']>(order.status);

  useEffect(() => {
    setLiveStatus(order.status);
  }, [order.status]);

  useEffect(() => {
    if (liveStatus === 'DELIVERED' || liveStatus === 'CANCELLED') return;
    const token = getStoredToken();
    const url = `${API_BASE}/api/orders/${order.id}/stream`;

    // Use fetch-based SSE reader so Authorization Bearer header works cross-origin cleanly
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch(url, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          credentials: 'include',
          signal: controller.signal,
        });
        if (!res.ok || !res.body) return;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const frames = buf.split('\n\n');
          buf = frames.pop() ?? '';
          for (const frame of frames) {
            const dataLine = frame
              .split('\n')
              .find((l) => l.startsWith('data:'));
            if (!dataLine) continue;
            try {
              const parsed = JSON.parse(dataLine.slice(5).trim());
              if (parsed.status) {
                setLiveStatus(parsed.status);
                onStatusUpdated(order.id, parsed.status);
              }
            } catch {
              // ignore ping/non-json
            }
          }
        }
      } catch {
        // stream aborted on unmount
      }
    })();

    return () => controller.abort();
  }, [order.id, liveStatus, onStatusUpdated]);

  const currentIndex = STAGES.indexOf(liveStatus);
  const canCancel = liveStatus === 'PLACED' || liveStatus === 'ACCEPTED';
  const isTerminal = liveStatus === 'DELIVERED' || liveStatus === 'CANCELLED';

  return (
    <div className="rounded-2xl border border-[#e6dfd3] bg-white p-4 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
            <Package className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-xs font-bold text-[#171614]">{order.id}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  liveStatus === 'CANCELLED'
                    ? 'bg-red-100 text-red-800'
                    : liveStatus === 'DELIVERED'
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-900'
                }`}
              >
                {LABELS[liveStatus] ?? liveStatus}
              </span>
            </div>
            <p className="text-[11px] text-[#5c574f]">
              ₹{order.totalInr} · {order.items.length} item{order.items.length === 1 ? '' : 's'}
            </p>
          </div>
        </div>
        {!isTerminal && (
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
            Live SSE
          </span>
        )}
      </div>

      {liveStatus === 'CANCELLED' ? (
        <div className="mt-3 flex items-center gap-2 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-800">
          <XCircle className="h-4 w-4 shrink-0" />
          <span>This order was cancelled within the cancellation window.</span>
        </div>
      ) : (
        <div className="mt-4">
          <div className="grid grid-cols-5 gap-1">
            {STAGES.map((stage, idx) => {
              const reached = idx <= currentIndex;
              return (
                <div key={stage} className="flex flex-col items-center gap-1">
                  <div
                    className={`flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-bold transition ${
                      reached
                        ? 'bg-[#147a4d] text-white'
                        : 'border border-[#dfd6c8] bg-[#faf8f4] text-[#9b9488]'
                    }`}
                  >
                    {reached ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                  </div>
                  <span className="text-center text-[9px] font-medium text-[#5c574f]">
                    {LABELS[stage]}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {!isTerminal && (
        <div className="mt-3 flex items-center gap-2 pt-2 border-t border-[#eee7db]">
          {canCancel && (
            <button
              type="button"
              onClick={() => onCancel(order.id)}
              className="flex-1 rounded-xl border border-red-200 bg-red-50 px-3 py-1.5 text-[11px] font-semibold text-red-800 hover:bg-red-100"
            >
              Cancel Order
            </button>
          )}
          <button
            type="button"
            onClick={() => onAdvance(order.id)}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl border border-[#dfd6c8] bg-[#faf8f4] px-3 py-1.5 text-[11px] font-semibold text-[#171614] hover:bg-[#f3efe7]"
            title="Advance order status immediately for live demo"
          >
            <FastForward className="h-3.5 w-3.5 text-[#e85d2a]" />
            Advance Stage
          </button>
        </div>
      )}
    </div>
  );
}
