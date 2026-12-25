'use client';

import { Sparkles } from 'lucide-react';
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

export function AuthScreen({ onAuthenticated }: { onAuthenticated: (user: UserProfile) => Promise<void> }) {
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
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-3xl border border-[#e6dfd3] bg-white p-7 shadow-sm">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#e85d2a] text-white">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-[#171614]">Twiggy Genie</h1>
            <p className="text-xs text-[#5c574f]">
              Safe AI food ordering across 6 Indian cities · MCP v2 Native
            </p>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 rounded-xl bg-[#f3efe7] p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setAuthMode('signup')}
            className={`rounded-lg py-2 transition ${
              authMode === 'signup' ? 'bg-white text-[#171614] shadow-2xs' : 'text-[#5c574f]'
            }`}
          >
            Create Account
          </button>
          <button
            type="button"
            onClick={() => setAuthMode('login')}
            className={`rounded-lg py-2 transition ${
              authMode === 'login' ? 'bg-white text-[#171614] shadow-2xs' : 'text-[#5c574f]'
            }`}
          >
            Sign In
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3 text-xs">
          {authMode === 'signup' && (
            <div>
              <label className="font-semibold text-[#5c574f]">Full Name</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Aarav Sharma"
                className="mt-1 w-full rounded-xl border border-[#dfd6c8] px-3 py-2"
              />
            </div>
          )}

          <div>
            <label className="font-semibold text-[#5c574f]">Email</label>
            <input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="aarav@example.com"
              className="mt-1 w-full rounded-xl border border-[#dfd6c8] px-3 py-2"
            />
          </div>

          <div>
            <label className="font-semibold text-[#5c574f]">Password</label>
            <input
              required
              type="password"
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Min 6 characters"
              className="mt-1 w-full rounded-xl border border-[#dfd6c8] px-3 py-2"
            />
          </div>

          {authMode === 'signup' && (
            <>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="font-semibold text-[#5c574f]">City</label>
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value as UserProfile['city'])}
                    className="mt-1 w-full rounded-xl border border-[#dfd6c8] px-2.5 py-2"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-[#5c574f]">Diet</label>
                  <select
                    value={diet}
                    onChange={(e) => setDiet(e.target.value as UserProfile['diet'])}
                    className="mt-1 w-full rounded-xl border border-[#dfd6c8] px-2.5 py-2"
                  >
                    <option value="veg">Vegetarian</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-Veg</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-semibold text-[#5c574f]">Default Budget (₹)</label>
                <input
                  type="number"
                  min={100}
                  value={budget}
                  onChange={(e) => setBudget(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-[#dfd6c8] px-3 py-2"
                />
              </div>

              <div>
                <label className="font-semibold text-[#5c574f]">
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
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                          active
                            ? 'border-red-300 bg-red-100 text-red-900'
                            : 'border-[#dfd6c8] bg-[#faf8f4] text-[#5c574f]'
                        }`}
                      >
                        {active ? `🚫 ${a}` : a}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {authErr && (
            <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
              {authErr}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-[#e85d2a] py-2.5 text-xs font-semibold text-white transition hover:bg-[#cf4c1c] disabled:opacity-50"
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
