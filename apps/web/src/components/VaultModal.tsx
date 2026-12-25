'use client';

import { Check, Copy, KeyRound, ShieldCheck, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';

interface VaultTokenRow {
  id: string;
  label: string;
  tokenType: string;
  scopes: string[];
  expiresAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}

interface AuditRow {
  id: string;
  toolName: string;
  outcome: string;
  guardrailCode: string | null;
  latencyMs: number;
  createdAt: string;
}

export function VaultModal({ onClose }: { onClose: () => void }) {
  const [tokens, setTokens] = useState<VaultTokenRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);
  const [mcpEndpoint, setMcpEndpoint] = useState('http://localhost:4000/mcp');
  const [label, setLabel] = useState('Claude Connector');
  const [preset, setPreset] = useState<'browse' | 'cart' | 'full'>('full');
  const [ttlSeconds, setTtlSeconds] = useState(900);
  const [mintedToken, setMintedToken] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [tab, setTab] = useState<'tokens' | 'audit'>('tokens');
  const [loading, setLoading] = useState(false);

  const loadData = useCallback(async () => {
    const [tRes, aRes] = await Promise.all([
      apiFetch<{ tokens: VaultTokenRow[]; mcpEndpoint: string }>('/api/vault/tokens'),
      apiFetch<{ logs: AuditRow[] }>('/api/vault/audit'),
    ]);
    setTokens(tRes.tokens);
    setMcpEndpoint(tRes.mcpEndpoint);
    setAuditLogs(aRes.logs);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleMint() {
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; mcpEndpoint: string }>('/api/vault/tokens', {
        method: 'POST',
        body: JSON.stringify({ label, preset, ttlSeconds, tokenType: 'short_jwt' }),
      });
      setMintedToken(res.token);
      setMcpEndpoint(res.mcpEndpoint);
      await loadData();
    } finally {
      setLoading(false);
    }
  }

  async function handleRevoke(tokenId: string) {
    await apiFetch(`/api/vault/tokens/${tokenId}`, { method: 'DELETE' });
    await loadData();
  }

  function copyText(key: string, text: string) {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  }

  const claudeRemoteJson = JSON.stringify(
    {
      mcpServers: {
        'twiggy-genie': {
          command: 'npx',
          args: [
            'mcp-remote',
            mcpEndpoint,
            '--header',
            `Authorization: Bearer ${mintedToken ?? '<YOUR_SHORT_LIVED_TOKEN>'}`,
          ],
        },
      },
    },
    null,
    2,
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#e6dfd3] bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-[#eee7db] pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#fff1eb] text-[#e85d2a]">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#171614]">MCP Token Vault</h2>
              <p className="text-xs text-[#5c574f]">
                Mint short-lived, least-privilege tokens for Claude, Cursor, or MCP Inspector with instant revocation.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#5c574f] hover:bg-[#f3efe7]"
            aria-label="Close Vault"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mint Form */}
        <div className="mt-4 rounded-xl border border-[#e6dfd3] bg-[#faf8f4] p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="text-[11px] font-semibold text-[#5c574f]">Token Label</label>
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#dfd6c8] bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#5c574f]">Scope Preset</label>
              <select
                value={preset}
                onChange={(e) => setPreset(e.target.value as 'browse' | 'cart' | 'full')}
                className="mt-1 w-full rounded-lg border border-[#dfd6c8] bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="full">Full Ordering (all 11 tools)</option>
                <option value="cart">Browse + Cart (no placing)</option>
                <option value="browse">Read-Only Browse</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#5c574f]">Short-Lived TTL</label>
              <select
                value={ttlSeconds}
                onChange={(e) => setTtlSeconds(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-[#dfd6c8] bg-white px-2.5 py-1.5 text-xs"
              >
                <option value={900}>15 minutes (Recommended)</option>
                <option value={3600}>1 hour</option>
                <option value={86400}>24 hours</option>
              </select>
            </div>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={handleMint}
            className="mt-3 rounded-xl bg-[#e85d2a] px-4 py-2 text-xs font-semibold text-white hover:bg-[#cf4c1c] disabled:opacity-50"
          >
            {loading ? 'Minting...' : 'Mint Short-Lived MCP Token'}
          </button>

          {mintedToken && (
            <div className="mt-4 space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold text-emerald-900">
                  <ShieldCheck className="h-4 w-4" /> Token shown once — copy now
                </span>
                <button
                  type="button"
                  onClick={() => copyText('tok', mintedToken)}
                  className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-[#171614] border border-emerald-200"
                >
                  {copiedKey === 'tok' ? <Check className="h-3 w-3 text-emerald-700" /> : <Copy className="h-3 w-3" />}
                  {copiedKey === 'tok' ? 'Copied' : 'Copy Token'}
                </button>
              </div>
              <pre className="overflow-x-auto rounded-lg bg-white p-2 font-mono text-[10px] text-[#171614] border border-emerald-200">
                {mintedToken}
              </pre>

              <div className="space-y-1.5 text-[11px] text-[#171614]">
                <p className="font-semibold">1. Claude Custom Connector / MCP Inspector (Recommended Remote Setup)</p>
                <p className="font-mono text-[10px] text-[#5c574f]">
                  URL: <span className="text-[#171614]">{mcpEndpoint}</span> · Header:{' '}
                  <span className="text-[#171614]">Authorization: Bearer &lt;token&gt;</span>
                </p>
                <div className="flex items-center justify-between pt-1">
                  <p className="font-semibold">2. Claude Desktop Local Bridge (claude_desktop_config.json via mcp-remote)</p>
                  <button
                    type="button"
                    onClick={() => copyText('cfg', claudeRemoteJson)}
                    className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-0.5 text-[10px] font-semibold border border-[#dfd6c8]"
                  >
                    {copiedKey === 'cfg' ? <Check className="h-3 w-3 text-emerald-700" /> : <Copy className="h-3 w-3" />}
                    Copy JSON
                  </button>
                </div>
                <pre className="overflow-x-auto rounded-lg bg-white p-2 font-mono text-[10px] border border-[#e6dfd3]">
                  {claudeRemoteJson}
                </pre>
              </div>
            </div>
          )}
        </div>

        {/* Tabs */}
        <div className="mt-5 flex gap-2 border-b border-[#eee7db]">
          <button
            type="button"
            onClick={() => setTab('tokens')}
            className={`border-b-2 px-3 py-2 text-xs font-semibold ${
              tab === 'tokens'
                ? 'border-[#e85d2a] text-[#171614]'
                : 'border-transparent text-[#5c574f]'
            }`}
          >
            Active & Past Tokens ({tokens.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`border-b-2 px-3 py-2 text-xs font-semibold ${
              tab === 'audit'
                ? 'border-[#e85d2a] text-[#171614]'
                : 'border-transparent text-[#5c574f]'
            }`}
          >
            MCP Audit Log ({auditLogs.length})
          </button>
        </div>

        {tab === 'tokens' ? (
          <div className="mt-3 space-y-2">
            {tokens.length === 0 ? (
              <p className="py-4 text-center text-xs text-[#5c574f]">No tokens minted yet.</p>
            ) : (
              tokens.map((t) => {
                const revoked = Boolean(t.revokedAt);
                const expired = new Date(t.expiresAt).getTime() <= Date.now();
                return (
                  <div
                    key={t.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[#eee7db] p-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[#171614]">{t.label}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            revoked
                              ? 'bg-red-100 text-red-800'
                              : expired
                                ? 'bg-gray-100 text-gray-600'
                                : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {revoked ? 'Revoked' : expired ? 'Expired' : 'Active'}
                        </span>
                      </div>
                      <p className="mt-0.5 font-mono text-[10px] text-[#5c574f]">
                        Scopes: {t.scopes.join(', ')} · Expires {new Date(t.expiresAt).toLocaleTimeString()}
                      </p>
                    </div>
                    {!revoked && !expired && (
                      <button
                        type="button"
                        onClick={() => handleRevoke(t.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] font-semibold text-red-800 hover:bg-red-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Revoke
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <div className="mt-3 max-h-64 overflow-y-auto divide-y divide-[#eee7db] rounded-xl border border-[#eee7db]">
            {auditLogs.length === 0 ? (
              <p className="py-4 text-center text-xs text-[#5c574f]">No MCP tool calls recorded yet.</p>
            ) : (
              auditLogs.map((log) => (
                <div key={log.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                  <div>
                    <span className="font-mono font-semibold text-[#171614]">{log.toolName}</span>
                    {log.guardrailCode && (
                      <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] text-amber-900">
                        {log.guardrailCode}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[10px] text-[#5c574f]">
                    <span
                      className={
                        log.outcome === 'ALLOW'
                          ? 'font-semibold text-emerald-700'
                          : 'font-semibold text-red-700'
                      }
                    >
                      {log.outcome}
                    </span>
                    <span>{log.latencyMs}ms</span>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
