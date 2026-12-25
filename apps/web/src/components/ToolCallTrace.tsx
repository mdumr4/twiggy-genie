'use client';

import { CheckCircle2, ChevronDown, ChevronRight, Wrench, XCircle } from 'lucide-react';
import { useState } from 'react';
import type { ToolTraceEntry } from '@/lib/api';

export function ToolCallTrace({ trace }: { trace: ToolTraceEntry[] }) {
  const [open, setOpen] = useState(false);
  if (!trace || trace.length === 0) return null;

  const totalMs = trace.reduce((acc, t) => acc + (t.latencyMs || 0), 0);

  return (
    <div className="mb-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)]/70 text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[var(--ink-secondary)] transition hover:text-[var(--ink-primary)]"
      >
        <span className="flex items-center gap-1.5 font-medium">
          <Wrench className="h-3.5 w-3.5 text-[var(--accent)]" />
          <span>
            {trace.length} MCP tool call{trace.length === 1 ? '' : 's'}
          </span>
          <span className="font-mono text-[10px] opacity-75">({totalMs}ms)</span>
        </span>
        <span className="flex items-center gap-1 text-[11px]">
          {open ? 'Hide trace' : 'Inspect'}
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </span>
      </button>

      {open && (
        <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] px-3 py-1.5">
          {trace.map((item, idx) => (
            <div key={`${item.toolName}-${idx}`} className="py-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {item.ok ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-[var(--sage)]" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5 text-[var(--crimson)]" />
                  )}
                  <span className="font-mono font-semibold text-[var(--ink-primary)]">
                    {item.toolName}
                  </span>
                </div>
                <span className="font-mono text-[10px] text-[var(--ink-secondary)]">
                  {item.latencyMs}ms
                </span>
              </div>
              <p className="mt-0.5 text-[var(--ink-secondary)]">{item.summary}</p>
              {Object.keys(item.args || {}).length > 0 && (
                <pre className="mt-1 overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-1)] p-2 font-mono text-[10px] text-[var(--ink-primary)]">
                  {JSON.stringify(item.args)}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
