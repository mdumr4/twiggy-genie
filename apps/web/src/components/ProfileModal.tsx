'use client';

import { Heart, Shield, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiFetch, type UserProfile } from '@/lib/api';

const CITIES: UserProfile['city'][] = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Pune',
  'Chennai',
];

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
  const [city, setCity] = useState<UserProfile['city']>(user.city);
  const [address, setAddress] = useState(user.address);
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

  async function handleSave() {
    setSaving(true);
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          name,
          city,
          address,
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#e6dfd3] bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between border-b border-[#eee7db] pb-3">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <Shield className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#171614]">Safety Profile & Guardrails</h2>
              <p className="text-xs text-[#5c574f]">
                Enforced deterministically in code across Genie and all external MCP clients.
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-[#5c574f] hover:bg-[#f3efe7]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold text-[#5c574f]">Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#dfd6c8] px-2.5 py-2"
              />
            </div>
            <div>
              <label className="font-semibold text-[#5c574f]">City (Same-City Enforced)</label>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value as UserProfile['city'])}
                className="mt-1 w-full rounded-lg border border-[#dfd6c8] px-2.5 py-2"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="font-semibold text-[#5c574f]">
              Locked Delivery Address (Immune to Restaurant Prompt Injections)
            </label>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#dfd6c8] px-2.5 py-2"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold text-[#5c574f]">Dietary Rule</label>
              <select
                value={diet}
                onChange={(e) => setDiet(e.target.value as UserProfile['diet'])}
                className="mt-1 w-full rounded-lg border border-[#dfd6c8] px-2.5 py-2"
              >
                {DIETS.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="font-semibold text-[#5c574f]">Default Budget (₹)</label>
              <input
                type="number"
                min={50}
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-[#dfd6c8] px-2.5 py-2"
              />
            </div>
          </div>

          <div>
            <label className="font-semibold text-[#5c574f]">Hard-Blocked Allergens</label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {ALLERGENS.map((a) => {
                const active = allergens.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => toggleAllergen(a)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                      active
                        ? 'border-red-300 bg-red-100 text-red-900'
                        : 'border-[#dfd6c8] bg-[#faf8f4] text-[#5c574f] hover:bg-[#f3efe7]'
                    }`}
                  >
                    {active ? `🚫 ${a}` : a}
                  </button>
                );
              })}
            </div>
          </div>

          {prefs && prefs.totalCompletedOrders > 0 && (
            <div className="rounded-xl border border-[#eee7db] bg-[#faf8f4] p-3">
              <div className="flex items-center gap-1.5 font-semibold text-[#171614]">
                <Heart className="h-3.5 w-3.5 text-[#e85d2a]" />
                <span>Preference Memory ({prefs.totalCompletedOrders} orders)</span>
              </div>
              {prefs.favoriteDishes.length > 0 && (
                <p className="mt-1 text-[11px] text-[#5c574f]">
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

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#dfd6c8] px-4 py-2 text-xs font-semibold text-[#5c574f]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="rounded-xl bg-[#e85d2a] px-4 py-2 text-xs font-semibold text-white hover:bg-[#cf4c1c] disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Guardrail Profile'}
          </button>
        </div>
      </div>
    </div>
  );
}
