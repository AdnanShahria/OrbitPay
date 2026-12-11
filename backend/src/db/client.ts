/// <reference types="@cloudflare/workers-types" />
import { drizzle, DrizzleD1Database } from 'drizzle-orm/d1';
import * as schema from './schema';

export type AppDb = DrizzleD1Database;

const dbCache = new WeakMap<D1Database, AppDb>();
const dbToD1 = new WeakMap<AppDb, D1Database>();

/**
 * Returns a memoized Drizzle D1 client per D1Database binding without passing `{ schema }`,
 * avoiding per-request relational schema reflection overhead (all queries use explicit builders).
 */
export const getDb = (d1: D1Database): AppDb => {
  const cached = dbCache.get(d1);
  if (cached) {
    return cached;
  }

  const db = drizzle(d1);
  dbCache.set(d1, db);
  dbToD1.set(db, d1);
  return db;
};

/**
 * Resolves the underlying D1Database binding for a memoized AppDb instance, if available.
 */
export const getD1Binding = (db: AppDb): D1Database | undefined => {
  return dbToD1.get(db);
};

export { schema };
