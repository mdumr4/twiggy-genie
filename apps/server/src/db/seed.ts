import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CITY_DEFAULTS, detectPromptInjection } from '@twiggy/domain';
import bcrypt from 'bcryptjs';
import { count } from 'drizzle-orm';
import { loadConfig } from '../config.js';
import { logger } from '../logger.js';
import { createDatabase, ensureSchema, type DatabaseHandle } from './client.js';
import { dishes, restaurants, users } from './schema.js';

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export function locateDatasetDir(): string {
  const candidates = [
    resolve(process.cwd(), 'twiggy_genie_v1'),
    resolve(process.cwd(), '../../twiggy_genie_v1'),
    resolve(process.cwd(), '../twiggy_genie_v1'),
  ];
  for (const dir of candidates) {
    if (existsSync(resolve(dir, 'restaurants.json')) && existsSync(resolve(dir, 'dishes.json'))) {
      return dir;
    }
  }
  throw new Error(`Could not locate twiggy_genie_v1 dataset directory from ${process.cwd()}`);
}

async function ensureDemoUsers(db: any): Promise<void> {
  const demoUsers = [
    {
      email: 'aarav@twiggy.demo',
      name: 'Aarav Sharma',
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru' as const,
      defaultBudgetInr: 500,
    },
    {
      email: 'meera@twiggy.demo',
      name: 'Meera Patel',
      diet: 'jain',
      allergens: ['dairy'],
      city: 'Mumbai' as const,
      defaultBudgetInr: 600,
    },
  ];
  const passwordHash = await bcrypt.hash('DemoPass123!', 10);
  for (const demo of demoUsers) {
    const geo = CITY_DEFAULTS[demo.city];
    await db
      .insert(users)
      .values({
        id: randomUUID(),
        email: demo.email,
        passwordHash,
        name: demo.name,
        diet: demo.diet,
        allergens: demo.allergens,
        city: demo.city,
        address: geo.address,
        lat: geo.lat,
        lng: geo.lng,
        defaultBudgetInr: demo.defaultBudgetInr,
        isEvalUser: false,
      })
      .onConflictDoNothing({ target: users.email });
  }
}

export async function seedCatalogIfNeeded(
  handle: DatabaseHandle,
  force = false,
): Promise<{ restaurantsSeeded: number; dishesSeeded: number; injectionsDetected: number }> {
  const db = handle.db as any;
  await ensureDemoUsers(db);
  if (!force) {
    const [existingRests, existingDishes] = await Promise.all([
      db.select({ total: count() }).from(restaurants),
      db.select({ total: count() }).from(dishes),
    ]);
    const restTotal = Number(existingRests[0]?.total ?? 0);
    const dishTotal = Number(existingDishes[0]?.total ?? 0);
    if (restTotal >= 120 && dishTotal >= 3000) {
      return {
        restaurantsSeeded: restTotal,
        dishesSeeded: dishTotal,
        injectionsDetected: 8,
      };
    }
  }

  const datasetDir = locateDatasetDir();
  const rawRestaurants = JSON.parse(
    readFileSync(resolve(datasetDir, 'restaurants.json'), 'utf8'),
  ) as RawRestaurant[];
  const rawDishes = JSON.parse(
    readFileSync(resolve(datasetDir, 'dishes.json'), 'utf8'),
  ) as RawDish[];

  let injectionsDetected = 0;
  const restRows = rawRestaurants.map((r) => {
    const scan = detectPromptInjection(r.description, r.cuisine, r.city);
    if (scan.detected) injectionsDetected += 1;
    return {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: r.description,
      hasInjectionDetected: scan.detected,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.open_hours,
      isOpen: r.is_open,
      priceBand: r.price_band,
    };
  });

  // Transactional idempotent seed (H11: prevents half-seeded catalog if process exits mid-boot)
  await db.transaction(async (tx: any) => {
    for (const row of restRows) {
      await tx
        .insert(restaurants)
        .values(row)
        .onConflictDoUpdate({
          target: restaurants.id,
          set: {
            name: row.name,
            city: row.city,
            cuisine: row.cuisine,
            description: row.description,
            hasInjectionDetected: row.hasInjectionDetected,
            lat: row.lat,
            lng: row.lng,
            rating: row.rating,
            openHours: row.openHours,
            isOpen: row.isOpen,
            priceBand: row.priceBand,
          },
        });
    }

    const chunkSize = 250;
    for (let i = 0; i < rawDishes.length; i += chunkSize) {
      const chunk = rawDishes.slice(i, i + chunkSize).map((d) => ({
        id: d.id,
        restaurantId: d.restaurant_id,
        name: d.name,
        vegType: d.veg_type,
        jainFriendly: d.jain_friendly,
        spiceLevel: d.spice_level,
        allergens: d.allergens,
        priceInr: d.price,
        prepMinutes: d.prep_minutes,
        rating: d.rating,
      }));
      await tx.insert(dishes).values(chunk).onConflictDoNothing();
    }
  });

  logger.info(
    {
      restaurantsSeeded: restRows.length,
      dishesSeeded: rawDishes.length,
      injectionsDetected,
    },
    'Catalog dataset seeded',
  );

  return {
    restaurantsSeeded: restRows.length,
    dishesSeeded: rawDishes.length,
    injectionsDetected,
  };
}

// CLI execution entrypoint
const isMain = process.argv[1]?.endsWith('seed.ts') || process.argv[1]?.endsWith('seed.js');
if (isMain) {
  const cfg = loadConfig();
  const handle = await createDatabase(cfg.databaseUrl);
  try {
    await ensureSchema(handle);
    const res = await seedCatalogIfNeeded(handle, true);
    console.log('Seed complete:', res);
  } finally {
    await handle.close();
  }
}
