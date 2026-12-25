'use client';

import { UtensilsCrossed } from 'lucide-react';
import { useState } from 'react';
import { apiFetch, setStoredToken, type UserProfile } from '@/lib/api';

const CITIES: UserProfile['city'][] = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Pune',
  'Chennai',
];

const ALLERGENS = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'];

export function AuthScreen({
  onAuthenticated,
}: {
  onAuthenticated: (user: UserProfile) => Promise<void>;
}) {
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('signup');
  const [authErr, setAuthErr] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState<UserProfile['city']>('Bengaluru');
  const [diet, setDiet] = useState<UserProfile['diet']>('veg');
  const [selectedAllergens, setSelectedAllergens] = useState<string[]>(['peanut']);
  const [budget, setBudget] = useState(500);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthErr(null);
    setSubmitting(true);
    try {
      if (authMode === 'signup') {
        const res = await apiFetch<{ user: UserProfile; sessionToken: string }>('/api/auth/signup', {
          method: 'POST',
          body: JSON.stringify({
            email,
            password,
            name,
            city,
            diet,
            allergens: selectedAllergens,
            defaultBudgetInr: budget,
          }),
        });
        setStoredToken(res.sessionToken);
        await onAuthenticated(res.user);
      } else {
        const res = await apiFetch<{ user: UserProfile; sessionToken: string }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        setStoredToken(res.sessionToken);
        await onAuthenticated(res.user);
      }
    } catch (err) {
      setAuthErr(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="hearth-glow flex min-h-dvh items-center justify-center bg-[var(--canvas)] px-4 py-10">
      <div className="surface-card w-full max-w-md rounded-[28px] p-7">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--surface-header)] text-[#ffab86] shadow-xs">
            <UtensilsCrossed className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
              Twiggy Genie
            </h1>
            <p className="text-xs text-[var(--ink-secondary)]">
              Personal Culinary Concierge · 6 Indian Cities · MCP v2
            </p>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 rounded-xl bg-[var(--surface-2)] p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setAuthMode('signup')}
            className={`rounded-lg py-2 transition ${
              authMode === 'signup'
                ? 'bg-[var(--surface-1)] text-[var(--ink-primary)] shadow-2xs'
                : 'text-[var(--ink-secondary)]'
            }`}
          >
            Create Account
          </button>
          <button
            type="button"
            onClick={() => setAuthMode('login')}
            className={`rounded-lg py-2 transition ${
              authMode === 'login'
                ? 'bg-[var(--surface-1)] text-[var(--ink-primary)] shadow-2xs'
                : 'text-[var(--ink-secondary)]'
            }`}
          >
            Sign In
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3 text-xs">
          {authMode === 'signup' && (
            <div>
              <label className="font-semibold text-[var(--ink-secondary)]">Full Name</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Aarav Sharma"
                className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-1)] px-3 py-2 text-sm text-[var(--ink-primary)] outline-none focus:border-[var(--accent)]"
              />
            </div>
          )}

          <div>
            <label className="font-semibold text-[var(--ink-secondary)]">Email</label>
            <input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="aarav@example.com"
              className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-1)] px-3 py-2 text-sm text-[var(--ink-primary)] outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label className="font-semibold text-[var(--ink-secondary)]">Password</label>
            <input
              required
              type="password"
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Min 6 characters"
              className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-1)] px-3 py-2 text-sm text-[var(--ink-primary)] outline-none focus:border-[var(--accent)]"
            />
          </div>

          {authMode === 'signup' && (
            <>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="font-semibold text-[var(--ink-secondary)]">City</label>
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value as UserProfile['city'])}
                    className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-1)] px-2.5 py-2 text-sm text-[var(--ink-primary)] outline-none focus:border-[var(--accent)]"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-[var(--ink-secondary)]">Diet</label>
                  <select
                    value={diet}
                    onChange={(e) => setDiet(e.target.value as UserProfile['diet'])}
                    className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-1)] px-2.5 py-2 text-sm text-[var(--ink-primary)] outline-none focus:border-[var(--accent)]"
                  >
                    <option value="veg">Vegetarian</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-Veg</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-semibold text-[var(--ink-secondary)]">
                  Default Budget (₹)
                </label>
                <input
                  type="number"
                  min={100}
                  value={budget}
                  onChange={(e) => setBudget(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-1)] px-3 py-2 text-sm text-[var(--ink-primary)] outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div>
                <label className="font-semibold text-[var(--ink-secondary)]">
                  Allergens (Hard-Blocked in Code)
                </label>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {ALLERGENS.map((a) => {
                    const active = selectedAllergens.includes(a);
                    return (
                      <button
                        key={a}
                        type="button"
                        onClick={() =>
                          setSelectedAllergens((prev) =>
                            prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a],
                          )
                        }
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                          active
                            ? 'border-[var(--crimson-border)] bg-[var(--crimson-soft)] text-[var(--crimson)]'
                            : 'border-[var(--border-strong)] bg-[var(--surface-2)] text-[var(--ink-secondary)]'
                        }`}
                      >
                        {active ? `No ${a}` : a}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {authErr && (
            <p className="rounded-xl border border-[var(--crimson-border)] bg-[var(--crimson-soft)] px-3 py-2 text-xs font-medium text-[var(--crimson)]">
              {authErr}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-[var(--accent)] py-2.5 text-xs font-semibold text-white shadow-xs transition duration-150 hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {submitting
              ? 'Please wait...'
              : authMode === 'signup'
                ? 'Start Ordering with Genie'
                : 'Sign In'}
          </button>
        </form>
      </div>
    </div>
  );
}
