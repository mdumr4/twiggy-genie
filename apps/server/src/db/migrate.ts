import { loadConfig } from '../config.js';
import { createDatabase, ensureSchema } from './client.js';

const cfg = loadConfig();
const handle = await createDatabase(cfg.databaseUrl);
try {
  await ensureSchema(handle);
  console.log(`Schema ensured successfully on ${handle.kind}`);
} finally {
  await handle.close();
}
