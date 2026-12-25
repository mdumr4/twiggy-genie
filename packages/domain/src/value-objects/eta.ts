import type { City, GeoPoint } from '../entities/types.js';

export const CITY_DEFAULTS: Record<City, { lat: number; lng: number; address: string }> = {
  Bengaluru: {
    lat: 12.9716,
    lng: 77.5946,
    address: '100 Feet Road, Indiranagar, Bengaluru 560038',
  },
  Mumbai: {
    lat: 19.0596,
    lng: 72.8295,
    address: '14th Road, Bandra West, Mumbai 400050',
  },
  Delhi: {
    lat: 28.6225,
    lng: 77.2146,
    address: 'Connaught Place, Block B, New Delhi 110001',
  },
  Hyderabad: {
    lat: 17.3892,
    lng: 78.4804,
    address: 'Road No. 12, Banjara Hills, Hyderabad 500034',
  },
  Pune: {
    lat: 18.5116,
    lng: 73.8745,
    address: 'Lane 7, Koregaon Park, Pune 411001',
  },
  Chennai: {
    lat: 13.0689,
    lng: 80.2747,
    address: 'Khader Nawaz Khan Road, Nungambakkam, Chennai 600006',
  },
};

const EARTH_RADIUS_KM = 6371.0;
const URBAN_DELIVERY_SPEED_KMH = 25.0;
const PICKUP_HANDOFF_MINUTES = 5;

export function haversineDistanceKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function calculateTravelMinutes(restaurant: GeoPoint, user: GeoPoint): number {
  const km = haversineDistanceKm(restaurant, user);
  return Math.ceil((km / URBAN_DELIVERY_SPEED_KMH) * 60) + PICKUP_HANDOFF_MINUTES;
}

export function calculateDishEtaMinutes(
  prepMinutes: number,
  restaurant: GeoPoint,
  user: GeoPoint,
): number {
  return prepMinutes + calculateTravelMinutes(restaurant, user);
}
