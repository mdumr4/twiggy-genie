import type { UserProfile } from './api';

export type City = UserProfile['city'];

export const CITIES: City[] = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];

export interface AreaPreset {
  label: string;
  address: string;
  lat: number;
  lng: number;
}

export const CITY_CENTERS: Record<City, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Pune: { lat: 18.5204, lng: 73.8567 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
};

export const CITY_PRESETS: Record<City, AreaPreset[]> = {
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

export function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface LiveLocationResult {
  city?: City;
  address?: string;
  coords?: { lat: number; lng: number };
  notice: { kind: 'ok' | 'info'; text: string };
}

export function detectBrowserLocation(currentCity: City): Promise<LiveLocationResult> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve({
        notice: {
          kind: 'info',
          text: 'Browser location is unavailable here — pick any neighborhood preset below.',
        },
      });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;

        let nearestCity: City = currentCity;
        let minDist = Infinity;
        for (const c of CITIES) {
          const d = distanceKm(latitude, longitude, CITY_CENTERS[c].lat, CITY_CENTERS[c].lng);
          if (d < minDist) {
            minDist = d;
            nearestCity = c;
          }
        }

        if (minDist <= 15) {
          let resolvedAddress = `Live Location (${latitude.toFixed(4)}, ${longitude.toFixed(4)}), ${nearestCity}`;
          try {
            const res = await fetch(
              `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${latitude}&lon=${longitude}`,
              { headers: { Accept: 'application/json' } },
            );
            const data = (await res.json()) as { display_name?: string };
            if (data.display_name) {
              resolvedAddress = data.display_name.split(',').slice(0, 4).join(',').trim();
            }
          } catch {
            // Keep coordinate fallback
          }

          resolve({
            city: nearestCity,
            address: resolvedAddress,
            coords: { lat: latitude, lng: longitude },
            notice: {
              kind: 'ok',
              text: `Live GPS matched ${nearestCity} (${minDist.toFixed(1)} km from city center). ETAs will calculate from your exact location.`,
            },
          });
        } else if (minDist <= 55) {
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
          resolve({
            city: nearestCity,
            address: nearestPreset.address,
            coords: { lat: nearestPreset.lat, lng: nearestPreset.lng },
            notice: {
              kind: 'info',
              text: `You're in outer ${nearestCity} (~${minDist.toFixed(0)} km from our central demo kitchens). Routed to nearest service zone: ${nearestPreset.label} — or pick any area below.`,
            },
          });
        } else {
          resolve({
            notice: {
              kind: 'info',
              text: `Your GPS is outside our 6 delivery cities (nearest: ${nearestCity}). Pick a ${currentCity} neighborhood below or switch cities.`,
            },
          });
        }
      },
      () => {
        resolve({
          notice: {
            kind: 'info',
            text: 'Location permission was declined — choose a neighborhood preset below or type your address.',
          },
        });
      },
      { enableHighAccuracy: false, timeout: 8_000 },
    );
  });
}
