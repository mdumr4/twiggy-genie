'use client';

import { CheckCircle2, ChevronDown, ChevronRight, Wrench, XCircle } from 'lucide-react';
import { useState } from 'react';
import type { ToolTraceEntry } from '@/lib/api';

export function ToolCallTrace({ trace }: { trace: ToolTraceEntry[] }) {
  const [open, setOpen] = useState(false);
  if (!trace || trace.length === 0) return null;

  const totalMs = trace.reduce((acc, t) => acc + (t.latencyMs || 0), 0);

  return (
    <div className="mb-2 rounded-xl border border-[#e6dfd3] bg-[#faf8f4] text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[#5c574f] hover:text-[#171614]"
      >
        <span className="flex items-center gap-1.5 font-medium">
          <Wrench className="h-3.5 w-3.5 text-[#e85d2a]" />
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
        <div className="divide-y divide-[#e6dfd3] border-t border-[#e6dfd3] px-3 py-1.5">
          {trace.map((item, idx) => (
            <div key={`${item.toolName}-${idx}`} className="py-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {item.ok ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5 text-red-600" />
                  )}
                  <span className="font-mono font-semibold text-[#171614]">{item.toolName}</span>
                </div>
                <span className="font-mono text-[10px] text-[#5c574f]">{item.latencyMs}ms</span>
              </div>
              <p className="mt-0.5 text-[#5c574f]">{item.summary}</p>
              {Object.keys(item.args || {}).length > 0 && (
                <pre className="mt-1 overflow-x-auto rounded-lg bg-white p-2 font-mono text-[10px] text-[#3a3630] border border-[#eee7db]">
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
