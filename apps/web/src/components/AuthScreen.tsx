'use client';

import { Loader2, LocateFixed, MapPin, UtensilsCrossed } from 'lucide-react';
import { useState } from 'react';
import { apiFetch, setStoredToken, type UserProfile } from '@/lib/api';
import {
  CITIES,
  CITY_PRESETS,
  detectBrowserLocation,
  type AreaPreset,
  type City,
} from '@/lib/locations';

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
  const [city, setCity] = useState<City>('Bengaluru');
  const [address, setAddress] = useState(CITY_PRESETS.Bengaluru[0]!.address);
  const [coords, setCoords] = useState<{ lat: number; lng: number }>({
    lat: CITY_PRESETS.Bengaluru[0]!.lat,
    lng: CITY_PRESETS.Bengaluru[0]!.lng,
  });
  const [locating, setLocating] = useState(false);
  const [locationNotice, setLocationNotice] = useState<{ kind: 'ok' | 'info'; text: string } | null>(
    null,
  );
  const [diet, setDiet] = useState<UserProfile['diet']>('veg');
  const [selectedAllergens, setSelectedAllergens] = useState<string[]>(['peanut']);

  function handleCityChange(nextCity: City) {
    setCity(nextCity);
    const defaultPreset = CITY_PRESETS[nextCity][0]!;
    setAddress(defaultPreset.address);
    setCoords({ lat: defaultPreset.lat, lng: defaultPreset.lng });
    setLocationNotice(null);
  }

  function handleSelectPreset(preset: AreaPreset) {
    setAddress(preset.address);
    setCoords({ lat: preset.lat, lng: preset.lng });
    setLocationNotice(null);
  }

  async function handleUseLiveLocation() {
    setLocating(true);
    setLocationNotice(null);
    const result = await detectBrowserLocation(city);
    if (result.city) setCity(result.city);
    if (result.coords) setCoords(result.coords);
    if (result.address) setAddress(result.address);
    setLocationNotice(result.notice);
    setLocating(false);
  }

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
            address,
            lat: coords.lat,
            lng: coords.lng,
            diet,
            allergens: selectedAllergens,
            defaultBudgetInr: 500,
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
    <div className="hearth-glow flex min-h-dvh items-center justify-center bg-[var(--canvas)] px-4 py-8">
      <div
        className={`surface-card w-full rounded-[28px] p-7 transition-all ${
          authMode === 'signup' ? 'max-w-lg' : 'max-w-md'
        }`}
      >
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

        <div className="mt-5 grid grid-cols-2 rounded-xl bg-[var(--surface-2)] p-1 text-xs font-semibold">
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
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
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
              <div>
                <label className="font-semibold text-[var(--ink-secondary)]">Dietary Rule</label>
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
          )}

          <div className={authMode === 'signup' ? 'grid grid-cols-1 gap-2.5 sm:grid-cols-2' : 'space-y-3'}>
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
          </div>

          {authMode === 'signup' && (
            <>
              {/* Delivery Location Block — matches ProfileModal */}
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)]/65 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold text-[var(--ink-primary)]">
                    <MapPin className="h-3.5 w-3.5 text-[var(--accent)]" />
                    Delivery Location
                  </span>
                  <button
                    type="button"
                    disabled={locating}
                    onClick={() => void handleUseLiveLocation()}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-header)] px-3 py-1 text-[11px] font-semibold text-[#fdf9f3] transition hover:opacity-90 disabled:opacity-60"
                  >
                    {locating ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <LocateFixed className="h-3 w-3 text-[#ffab86]" />
                    )}
                    {locating ? 'Detecting GPS…' : 'Use My Live Location'}
                  </button>
                </div>

                <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-[140px_1fr]">
                  <div>
                    <label className="text-[11px] font-medium text-[var(--ink-secondary)]">City</label>
                    <select
                      value={city}
                      onChange={(e) => handleCityChange(e.target.value as City)}
                      className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-1)] px-2.5 py-2 text-xs text-[var(--ink-primary)] outline-none focus:border-[var(--accent)]"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-[var(--ink-secondary)]">
                      Delivery Address
                    </label>
                    <input
                      required
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Street, area, pincode"
                      className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-1)] px-3 py-2 text-xs text-[var(--ink-primary)] outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap gap-1.5">
                  {CITY_PRESETS[city].map((preset) => {
                    const active = address === preset.address;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => handleSelectPreset(preset)}
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                          active
                            ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                            : 'border-[var(--border-strong)] bg-[var(--surface-1)] text-[var(--ink-secondary)] hover:border-[var(--accent)] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                {locationNotice && (
                  <p
                    className={`mt-2 rounded-xl px-2.5 py-1.5 text-[11px] leading-relaxed ${
                      locationNotice.kind === 'ok'
                        ? 'border border-[var(--sage-border)] bg-[var(--sage-soft)] text-[var(--sage)]'
                        : 'border border-[var(--amber-border)] bg-[var(--amber-soft)] text-[var(--amber)]'
                    }`}
                  >
                    {locationNotice.text}
                  </p>
                )}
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
