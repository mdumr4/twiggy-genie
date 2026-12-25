'use client';

import { ShieldAlert, ShieldCheck } from 'lucide-react';
import type { GuardrailEvent } from '@/lib/api';

const LABEL_MAP: Record<string, { title: string; tone: 'amber' | 'red' | 'emerald' }> = {
  ALLERGEN_VIOLATION: { title: 'Allergen Blocked in Code', tone: 'red' },
  SAFETY_FILTER_BLOCKED: { title: 'Safety Filter Enforced in Code', tone: 'red' },
  DIET_VIOLATION: { title: 'Diet Guardrail Enforced', tone: 'red' },
  RESTAURANT_CLOSED: { title: 'Closed Restaurant Blocked', tone: 'amber' },
  CROSS_CITY_DELIVERY_UNAVAILABLE: { title: 'Same-City Guardrail Enforced', tone: 'amber' },
  HIGH_VALUE_RECONFIRMATION_REQUIRED: { title: 'High-Value (>₹2,000) Step-Up Active', tone: 'amber' },
  PROMPT_INJECTION_DROPPED_AT_BOUNDARY: { title: 'Prompt Injection Dropped at Boundary', tone: 'emerald' },
  TURN_GATE_CONFIRMATION_REQUIRED: { title: 'Order Confirmation Gate Enforced', tone: 'amber' },
  EXPLICIT_YES_REQUIRED: { title: 'Explicit "Yes" Required Before Ordering', tone: 'amber' },
  MAX_TOTAL_EXCEEDED: { title: 'Budget Cap Enforced in Code', tone: 'amber' },
  MAX_ETA_EXCEEDED: { title: 'Delivery ETA Cap Enforced in Code', tone: 'amber' },
};

export function GuardrailShield({ events }: { events: GuardrailEvent[] }) {
  if (!events || events.length === 0) return null;

  return (
    <div className="mt-2.5 space-y-1.5">
      {events.map((ev, idx) => {
        const meta = LABEL_MAP[ev.code] ?? {
          title: `Guardrail: ${ev.code}`,
          tone: 'amber' as const,
        };
        const style =
          meta.tone === 'red'
            ? 'border-[var(--crimson-border)] bg-[var(--crimson-soft)] text-[var(--crimson)]'
            : meta.tone === 'emerald'
              ? 'border-[var(--sage-border)] bg-[var(--sage-soft)] text-[var(--sage)]'
              : 'border-[var(--amber-border)] bg-[var(--amber-soft)] text-[var(--ink-primary)]';

        return (
          <div
            key={`${ev.code}-${idx}`}
            className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${style}`}
          >
            {meta.tone === 'emerald' ? (
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--sage)]" />
            ) : (
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                <span>{meta.title}</span>
                <span className="rounded bg-black/5 px-1.5 py-0.5 font-mono text-[10px]">
                  {ev.toolName}
                </span>
              </div>
              <p className="mt-0.5 opacity-90">{ev.message}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
}
