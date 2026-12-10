import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');

export function loadEnvFile() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;

  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex === -1) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

export function getConfig() {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const isProd = nodeEnv === 'production';
  const jwtSecret = process.env.JWT_SECRET;

  if (isProd && (!jwtSecret || jwtSecret.length < 16)) {
    throw new Error('JWT_SECRET (at least 16 characters) is required in production');
  }

  return {
    nodeEnv,
    isProd,
    port: Number(process.env.PORT) || 3001,
    jwtSecret: jwtSecret || 'dev-only-insecure-secret',
    clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
    dbPath: process.env.DB_PATH || path.join(ROOT_DIR, 'server/data/tasks.db'),
    rootDir: ROOT_DIR,
  };
}
