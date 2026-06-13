import Database from "better-sqlite3";
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = join(here, "schema.sql");

export type DB = Database.Database;

export interface OpenDbOptions {
  /** File path, or ":memory:" for ephemeral test databases. */
  path?: string;
}

/**
 * Opens a SQLite database and applies the schema idempotently (CREATE TABLE IF NOT EXISTS).
 * Works identically for file-backed and in-memory databases.
 */
export function openDb(options: OpenDbOptions = {}): DB {
  const path = options.path ?? ":memory:";
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new Database(path);
  db.pragma("foreign_keys = ON");
  const schema = readFileSync(SCHEMA_PATH, "utf8");
  db.exec(schema);
  return db;
}

let defaultDb: DB | null = null;

/** Process-wide default database (used by the CLI). Tests inject their own. */
export function getDefaultDb(path?: string): DB {
  if (!defaultDb) defaultDb = openDb({ path: path ?? ".self-improve/local.db" });
  return defaultDb;
}

export function setDefaultDb(db: DB): void {
  defaultDb = db;
}

export function resetDefaultDb(): void {
  if (defaultDb) defaultDb.close();
  defaultDb = null;
}
