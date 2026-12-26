'use client';

import { Heart, Loader2, LocateFixed, MapPin, Shield, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiFetch, type UserProfile } from '@/lib/api';

type City = UserProfile['city'];

const CITIES: City[] = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];

interface AreaPreset {
  label: string;
  address: string;
  lat: number;
  lng: number;
}

const CITY_CENTERS: Record<City, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Pune: { lat: 18.5204, lng: 73.8567 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
};

const CITY_PRESETS: Record<City, AreaPreset[]> = {
  Bengaluru: [
    { label: 'Indiranagar', address: '100 Feet Road, Indiranagar, Bengaluru 560038', lat: 12.9784, lng: 77.6408 },
    { label: 'Koramangala', address: '80 Feet Road, 4th Block, Koramangala, Bengaluru 560034', lat: 12.9352, lng: 77.6245 },
    { label: 'HSR Layout', address: '27th Main Road, Sector 1, HSR Layout, Bengaluru 560102', lat: 12.9121, lng: 77.6446 },
    { label: 'Whitefield', address: 'ITPL Main Road, Whitefield, Bengaluru 560066', lat: 12.9698, lng: 77.75 },
  ],
  Mumbai: [
    { label: 'Bandra West', address: 'Linking Road, Bandra West, Mumbai 400050', lat: 19.0607, lng: 72.8362 },
    { label: 'Andheri West', address: 'Lokhandwala Complex, Andheri West, Mumbai 400053', lat: 19.1364, lng: 72.8296 },
    { label: 'Lower Parel', address: 'Senapati Bapat Marg, Lower Parel, Mumbai 400013', lat: 18.9977, lng: 72.8376 },
    { label: 'Powai', address: 'Hiranandani Gardens, Powai, Mumbai 400076', lat: 19.1197, lng: 72.9051 },
  ],
  Delhi: [
    { label: 'Connaught Place', address: 'Block B, Connaught Place, New Delhi 110001', lat: 28.6315, lng: 77.2167 },
    { label: 'Hauz Khas', address: 'Hauz Khas Enclave, New Delhi 110016', lat: 28.5494, lng: 77.2001 },
    { label: 'Saket', address: 'District Centre, Saket, New Delhi 110017', lat: 28.5244, lng: 77.2066 },
  ],
  Hyderabad: [
    { label: 'Banjara Hills', address: 'Road No. 12, Banjara Hills, Hyderabad 500034', lat: 17.4126, lng: 78.439 },
    { label: 'Jubilee Hills', address: 'Road No. 36, Jubilee Hills, Hyderabad 500033', lat: 17.4319, lng: 78.4073 },
    { label: 'Gachibowli', address: 'Financial District, Gachibowli, Hyderabad 500032', lat: 17.4401, lng: 78.3489 },
  ],
  Pune: [
    { label: 'Koregaon Park', address: 'North Main Road, Koregaon Park, Pune 411001', lat: 18.5362, lng: 73.894 },
    { label: 'Baner', address: 'Baner High Street, Baner, Pune 411045', lat: 18.559, lng: 73.7868 },
    { label: 'Viman Nagar', address: 'Datta Mandir Chowk, Viman Nagar, Pune 411014', lat: 18.5679, lng: 73.9143 },
  ],
  Chennai: [
    { label: 'T. Nagar', address: 'Usman Road, T. Nagar, Chennai 600017', lat: 13.0418, lng: 80.2341 },
    { label: 'Adyar', address: 'LB Road, Adyar, Chennai 600020', lat: 13.0012, lng: 80.2565 },
    { label: 'Anna Nagar', address: '2nd Avenue, Anna Nagar, Chennai 600040', lat: 13.085, lng: 80.2101 },
  ],
};

const DIETS: { value: UserProfile['diet']; label: string }[] = [
  { value: 'veg', label: 'Vegetarian' },
  { value: 'jain', label: 'Jain (No Onion/Garlic)' },
  { value: 'eggetarian', label: 'Eggetarian' },
  { value: 'nonveg', label: 'Non-Vegetarian' },
];

const ALLERGENS = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'];

function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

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

  function handleUseLiveLocation() {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocationNotice({
        kind: 'info',
        text: 'Browser location is unavailable here — pick any neighborhood preset below.',
      });
      return;
    }

    setLocating(true);
    setLocationNotice(null);

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;

        // Check nearest supported Twiggy city (within 45 km)
        let nearestCity: City = city;
        let minDist = Infinity;
        for (const c of CITIES) {
          const d = distanceKm(latitude, longitude, CITY_CENTERS[c].lat, CITY_CENTERS[c].lng);
          if (d < minDist) {
            minDist = d;
            nearestCity = c;
          }
        }

        if (minDist <= 15) {
          // Inside the city's actual ~15 km demo kitchen delivery zone — use exact live GPS!
          setCity(nearestCity);
          setCoords({ lat: latitude, lng: longitude });

          try {
            const res = await fetch(
              `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${latitude}&lon=${longitude}`,
              { headers: { Accept: 'application/json' } },
            );
            const data = (await res.json()) as { display_name?: string };
            if (data.display_name) {
              const shortAddr = data.display_name.split(',').slice(0, 4).join(',').trim();
              setAddress(shortAddr);
            } else {
              setAddress(`Live Location (${latitude.toFixed(4)}, ${longitude.toFixed(4)}), ${nearestCity}`);
            }
          } catch {
            setAddress(`Live Location (${latitude.toFixed(4)}, ${longitude.toFixed(4)}), ${nearestCity}`);
          }

          setLocationNotice({
            kind: 'ok',
            text: `Live GPS matched ${nearestCity} (${minDist.toFixed(1)} km from city center). ETAs will calculate from your exact location.`,
          });
        } else if (minDist <= 55) {
          // Outer metro of a supported city — pick nearest in-zone neighborhood so ETAs stay realistic (~20-40 min)
          setCity(nearestCity);
          const presets = CITY_PRESETS[nearestCity];
          let nearestPreset = presets[0]!;
          let bestPresetDist = Infinity;
          for (const p of presets) {
            const pd = distanceKm(latitude, longitude, p.lat, p.lng);
            if (pd < bestPresetDist) {
              bestPresetDist = pd;
              nearestPreset = p;
            }
          }
          setCoords({ lat: nearestPreset.lat, lng: nearestPreset.lng });
          setAddress(nearestPreset.address);
          setLocationNotice({
            kind: 'info',
            text: `You're in outer ${nearestCity} (~${minDist.toFixed(0)} km from our 20 central demo kitchens, which would cause 90+ min ETAs). Snapped routing to nearest service zone: ${nearestPreset.label} — or pick any area below.`,
          });
        } else {
          const fallback = CITY_PRESETS[city][0]!;
          setLocationNotice({
            kind: 'info',
            text: `Your GPS is outside our 6 delivery cities (nearest: ${nearestCity}). Pick a ${city} neighborhood below or switch cities.`,
          });
          if (!address.trim()) {
            setAddress(fallback.address);
            setCoords({ lat: fallback.lat, lng: fallback.lng });
          }
        }
        setLocating(false);
      },
      () => {
        setLocating(false);
        setLocationNotice({
          kind: 'info',
          text: 'Location permission was declined — choose a neighborhood preset below or type your address.',
        });
      },
      { enableHighAccuracy: false, timeout: 8_000 },
    );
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
