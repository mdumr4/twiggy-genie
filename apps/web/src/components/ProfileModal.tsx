'use client';

import { Heart, Loader2, LocateFixed, MapPin, Shield, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiFetch, type UserProfile } from '@/lib/api';
import {
  CITIES,
  CITY_PRESETS,
  detectBrowserLocation,
  type AreaPreset,
  type City,
} from '@/lib/locations';

const DIETS: { value: UserProfile['diet']; label: string }[] = [
  { value: 'veg', label: 'Vegetarian' },
  { value: 'jain', label: 'Jain (No Onion/Garlic)' },
  { value: 'eggetarian', label: 'Eggetarian' },
  { value: 'nonveg', label: 'Non-Vegetarian' },
];

const ALLERGENS = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'];

export function ProfileModal({
  user,
  onUpdated,
  onClose,
}: {
  user: UserProfile;
  onUpdated: (u: UserProfile) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState<City>(user.city);
  const [address, setAddress] = useState(user.address);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationNotice, setLocationNotice] = useState<{ kind: 'ok' | 'info'; text: string } | null>(null);

  const [diet, setDiet] = useState<UserProfile['diet']>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(user.defaultBudgetInr);
  const [saving, setSaving] = useState(false);
  const [prefs, setPrefs] = useState<{
    totalCompletedOrders: number;
    favoriteRestaurants: Array<{ restaurantName: string; orderCount: number }>;
    favoriteDishes: Array<{ dishName: string; restaurantName: string; orderCount: number }>;
  } | null>(null);

  useEffect(() => {
    void apiFetch<{ preferences: any }>('/api/profile')
      .then((res) => setPrefs(res.preferences))
      .catch(() => {});
  }, []);

  function toggleAllergen(a: string) {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  }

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
    setLocationNotice({
      kind: 'ok',
      text: `Delivery location set to ${preset.label}, ${city} — live ETAs will calculate from here.`,
    });
  }

  async function handleUseLiveLocation() {
    setLocating(true);
    setLocationNotice(null);
    const result = await detectBrowserLocation(city);
    if (result.city) setCity(result.city);
    if (result.coords) setCoords(result.coords);
    if (result.address) {
      setAddress(result.address);
    } else if (!address.trim()) {
      const fallback = CITY_PRESETS[result.city ?? city][0]!;
      setAddress(fallback.address);
      setCoords({ lat: fallback.lat, lng: fallback.lng });
    }
    setLocationNotice(result.notice);
    setLocating(false);
  }

  async function handleSave() {
    setSaving(true);
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          name,
          city,
          address,
          ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
          diet,
          allergens,
          defaultBudgetInr: budget,
        }),
      });
      onUpdated(res.user);
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
      <div className="surface-card max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[24px] p-6 shadow-xl">
        <div className="flex items-start justify-between border-b border-[var(--border-subtle)] pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--sage-soft)] text-[var(--sage)]">
              <Shield className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-[var(--ink-primary)]">
                Delivery Location &amp; Safety Profile
              </h2>
              <p className="text-xs text-[var(--ink-secondary)]">
                Your location, diet &amp; allergens are enforced deterministically in code.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile"
            className="rounded-xl p-2 text-[var(--ink-secondary)] transition hover:bg-[var(--surface-2)] hover:text-[var(--ink-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4 text-xs">
          {/* Delivery Location Block */}
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)]/65 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold text-[var(--ink-primary)]">
                <MapPin className="h-3.5 w-3.5 text-[var(--accent)]" />
                Delivery Location
              </span>
              <button
                type="button"
                disabled={locating}
                onClick={handleUseLiveLocation}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-header)] px-3 py-1.5 text-[11px] font-semibold text-[#fdf9f3] transition hover:opacity-90 disabled:opacity-60"
              >
                {locating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <LocateFixed className="h-3.5 w-3.5 text-[#ffab86]" />
                )}
                {locating ? 'Detecting GPS…' : 'Use My Live Location'}
              </button>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label className="font-semibold text-[var(--ink-secondary)]">City</label>
                <select
                  value={city}
                  onChange={(e) => handleCityChange(e.target.value as City)}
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
                <label className="font-semibold text-[var(--ink-secondary)]">Name</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-1)] px-3 py-2 text-sm text-[var(--ink-primary)] outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>

            {/* Quick Neighborhood Presets for Selected City */}
            <div className="mt-3">
              <span className="text-[11px] font-medium text-[var(--ink-secondary)]">
                Quick {city} areas:
              </span>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {CITY_PRESETS[city].map((preset) => {
                  const selected = address === preset.address;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => handleSelectPreset(preset)}
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                        selected
                          ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                          : 'border-[var(--border-strong)] bg-[var(--surface-1)] text-[var(--ink-primary)] hover:border-[var(--accent-border)]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-3">
              <div className="flex items-center justify-between">
                <label className="font-semibold text-[var(--ink-secondary)]">Delivery Address</label>
                <span className="text-[10px] font-medium text-[var(--sage)]">
                  Protected from AI prompt hijacks
                </span>
              </div>
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Street, neighborhood, pincode"
                className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-1)] px-3 py-2 text-sm text-[var(--ink-primary)] outline-none focus:border-[var(--accent)]"
              />
            </div>

            {locationNotice && (
              <p
                className={`mt-2.5 rounded-xl border px-3 py-2 text-[11px] font-medium ${
                  locationNotice.kind === 'ok'
                    ? 'border-[var(--sage-border)] bg-[var(--sage-soft)] text-[var(--sage)]'
                    : 'border-[var(--amber-border)] bg-[var(--amber-soft)] text-[var(--ink-primary)]'
                }`}
              >
                {locationNotice.text}
              </p>
            )}
          </div>

          {/* Diet & Optional Spending Alert */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="font-semibold text-[var(--ink-secondary)]">Dietary Rule</label>
              <select
                value={diet}
                onChange={(e) => setDiet(e.target.value as UserProfile['diet'])}
                className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-1)] px-2.5 py-2 text-sm text-[var(--ink-primary)] outline-none focus:border-[var(--accent)]"
              >
                {DIETS.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="font-semibold text-[var(--ink-secondary)]">
                Spending Alert (₹, Optional)
              </label>
              <input
                type="number"
                min={50}
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-1)] px-3 py-2 text-sm text-[var(--ink-primary)] outline-none focus:border-[var(--accent)]"
              />
              <p className="mt-0.5 text-[10px] text-[var(--ink-muted)]">
                Genie warns you if a cart exceeds this amount.
              </p>
            </div>
          </div>

          <div>
            <label className="font-semibold text-[var(--ink-secondary)]">
              Hard-Blocked Allergens
            </label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {ALLERGENS.map((a) => {
                const active = allergens.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => toggleAllergen(a)}
                    className={`rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                      active
                        ? 'border-[var(--crimson-border)] bg-[var(--crimson-soft)] text-[var(--crimson)]'
                        : 'border-[var(--border-strong)] bg-[var(--surface-2)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {active ? `No ${a}` : a}
                  </button>
                );
              })}
            </div>
          </div>

          {prefs && prefs.totalCompletedOrders > 0 && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)]/65 p-3">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--ink-primary)]">
                <Heart className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>Preference Memory ({prefs.totalCompletedOrders} orders)</span>
              </div>
              {prefs.favoriteDishes.length > 0 && (
                <p className="mt-1 text-[11px] text-[var(--ink-secondary)]">
                  Usuals:{' '}
                  {prefs.favoriteDishes
                    .slice(0, 3)
                    .map((d) => `${d.dishName} (${d.restaurantName})`)
                    .join(' · ')}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="mt-5 flex justify-end gap-2 border-t border-[var(--border-subtle)] pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[var(--border-strong)] px-4 py-2 text-xs font-semibold text-[var(--ink-secondary)] transition hover:bg-[var(--surface-2)]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save Location & Profile'}
          </button>
        </div>
      </div>
    </div>
  );
}
