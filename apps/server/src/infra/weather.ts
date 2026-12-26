import { CITY_DEFAULTS, type City } from '@twiggy/domain';

export interface CityContextSuggestion {
  readonly city: City;
  readonly mealWindow: 'breakfast' | 'lunch' | 'evening_snacks' | 'dinner' | 'late_night';
  readonly istHour: number;
  readonly weather: {
    readonly temperatureC: number | null;
    readonly condition: string;
    readonly isRainy: boolean;
    readonly source: 'open-meteo' | 'fallback';
  };
  readonly headline: string;
  readonly suggestedPrompts: readonly string[];
}

const weatherCache = new Map<City, { expiresAt: number; data: CityContextSuggestion['weather'] }>();
const WEATHER_TTL_MS = 5 * 60 * 1000;

function decodeWmoWeather(code: number): { condition: string; isRainy: boolean } {
  if (code === 0) return { condition: 'Clear sky', isRainy: false };
  if (code <= 3) return { condition: 'Partly cloudy', isRainy: false };
  if (code <= 48) return { condition: 'Misty', isRainy: false };
  if (code <= 67 || (code >= 80 && code <= 82) || code >= 95) {
    return { condition: 'Rainy', isRainy: true };
  }
  return { condition: 'Mild', isRainy: false };
}

async function fetchCityWeather(city: City): Promise<CityContextSuggestion['weather']> {
  const cached = weatherCache.get(city);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const { lat, lng } = CITY_DEFAULTS[city];
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3_000);
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,weather_code`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as {
      current?: { temperature_2m?: number; weather_code?: number };
    };
    const temp = typeof body.current?.temperature_2m === 'number' ? body.current.temperature_2m : null;
    const code = typeof body.current?.weather_code === 'number' ? body.current.weather_code : 1;
    const decoded = decodeWmoWeather(code);
    const data: CityContextSuggestion['weather'] = {
      temperatureC: temp,
      condition: decoded.condition,
      isRainy: decoded.isRainy,
      source: 'open-meteo',
    };
    weatherCache.set(city, { expiresAt: Date.now() + WEATHER_TTL_MS, data });
    return data;
  } catch {
    const fallback: CityContextSuggestion['weather'] = {
      temperatureC: null,
      condition: 'Pleasant',
      isRainy: false,
      source: 'fallback',
    };
    // Negative-cache failures for 60s so Open-Meteo outages never add 3s to every chat turn
    weatherCache.set(city, { expiresAt: Date.now() + 60_000, data: fallback });
    return fallback;
  } finally {
    clearTimeout(timeout);
  }
}

export async function getContextualSuggestions(
  city: City,
  now = new Date(),
): Promise<CityContextSuggestion> {
  // Compute IST hour (UTC+5:30)
  const istMinutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % (24 * 60);
  const istHour = Math.floor(istMinutes / 60);

  let mealWindow: CityContextSuggestion['mealWindow'];
  if (istHour >= 6 && istHour < 11) mealWindow = 'breakfast';
  else if (istHour >= 11 && istHour < 16) mealWindow = 'lunch';
  else if (istHour >= 16 && istHour < 19) mealWindow = 'evening_snacks';
  else if (istHour >= 19 && istHour < 23) mealWindow = 'dinner';
  else mealWindow = 'late_night';

  const weather = await fetchCityWeather(city);

  let headline = `Fresh picks in ${city}`;
  const prompts: string[] = [];

  if (weather.isRainy) {
    headline = `Rainy in ${city}${weather.temperatureC !== null ? ` (${Math.round(weather.temperatureC)}°C)` : ''} — craving something hot & spicy?`;
    prompts.push(
      'Order something hot and spicy under ₹300 that arrives in 30 minutes',
      'Bhai barish ho rahi hai, kuch teekha street food ₹250 ke andar mangwa de',
    );
  } else if (mealWindow === 'breakfast') {
    headline = `Good morning, ${city} — quick South Indian breakfast?`;
    prompts.push(
      'Order a light South Indian breakfast under ₹250 arriving within 30 minutes',
      'Idli sambar or dosa from a top-rated place nearby',
    );
  } else if (mealWindow === 'lunch') {
    headline = `Lunchtime in ${city}${weather.temperatureC !== null ? ` · ${Math.round(weather.temperatureC)}°C` : ''}`;
    prompts.push(
      'Order something spicy under ₹300 that arrives in 30 minutes',
      'Get me a light lunch under ₹350 from a highly rated restaurant',
    );
  } else if (mealWindow === 'evening_snacks') {
    headline = `Chai-time snacks in ${city}`;
    prompts.push(
      'Show me spicy Street Food or South Indian dishes under ₹300 arriving fast',
      'Bhai shaam ke liye kuch chatpata ₹250 ke andar bhej de',
    );
  } else if (mealWindow === 'late_night') {
    headline = `Late-night cravings in ${city}${weather.temperatureC !== null ? ` · ${Math.round(weather.temperatureC)}°C` : ''}`;
    prompts.push(
      'Something quick and spicy under ₹300 arriving within 30 minutes',
      'Show me open late-night comfort food nearby',
    );
  } else {
    headline = `Dinner time in ${city}${weather.temperatureC !== null ? ` · ${Math.round(weather.temperatureC)}°C` : ''}`;
    prompts.push(
      'A dinner under ₹350 arriving within 30 minutes',
      'Something spicy under ₹300, fast delivery',
    );
  }

  return {
    city,
    mealWindow,
    istHour,
    weather,
    headline,
    suggestedPrompts: prompts,
  };
}
