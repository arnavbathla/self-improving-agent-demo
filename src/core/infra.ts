import { openDb, type DB } from "../db/client.js";
import { createStores, type Stores } from "../db/stores.js";
import { newId } from "../util/ids.js";

/**
 * Bundles the database, typed stores, and a deterministic clock. A single
 * Infra instance is threaded through the whole self-improvement pipeline so
 * tests can inject an in-memory db and a fixed clock for reproducibility.
 */
export class Infra {
  readonly db: DB;
  readonly stores: Stores;
  private tick = 0;
  private readonly base: number;

  constructor(opts: { db?: DB; path?: string; clockStart?: number } = {}) {
    this.db = opts.db ?? openDb({ path: opts.path });
    this.stores = createStores(this.db);
    this.base = opts.clockStart ?? 1_700_000_000_000;
  }

  /** Monotonic deterministic timestamp (ms). */
  now(): number {
    return this.base + this.tick++;
  }

  audit(action: string, enterpriseId: string | null, detail: Record<string, unknown>): void {
    this.stores.auditLog.insert({
      id: newId("audit"),
      enterpriseId,
      action,
      createdAt: this.now(),
      detail,
    });
  }

  close(): void {
    this.db.close();
  }
}
