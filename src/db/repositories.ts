import type { DB } from "./client.js";
import { newId } from "../util/ids.js";

/**
 * Thin typed table accessor. Every table has at least { id, created_at, data }.
 * `data` holds the full typed object as JSON; promoted columns are stored
 * alongside for indexed filtering. All enterprise-scoped reads MUST pass
 * enterpriseId so cross-enterprise isolation is enforced at the data layer.
 */
export class Table<T extends { id: string }> {
  constructor(
    private readonly db: DB,
    private readonly name: string,
    /** columns (besides data) that are promoted out of the JSON payload */
    private readonly columns: string[],
    /** maps a typed object to promoted column values */
    private readonly project: (row: T) => Record<string, unknown>,
  ) {}

  insert(row: T): T {
    const promoted = this.project(row);
    const cols = ["id", ...this.columns, "data"];
    const placeholders = cols.map(() => "?").join(", ");
    const values = [
      row.id,
      ...this.columns.map((c) => normalize(promoted[c])),
      JSON.stringify(row),
    ];
    this.db
      .prepare(`INSERT OR REPLACE INTO ${this.name} (${cols.join(", ")}) VALUES (${placeholders})`)
      .run(...values);
    return row;
  }

  upsert(row: T): T {
    return this.insert(row);
  }

  getById(id: string): T | null {
    const r = this.db.prepare(`SELECT data FROM ${this.name} WHERE id = ?`).get(id) as
      | { data: string }
      | undefined;
    return r ? (JSON.parse(r.data) as T) : null;
  }

  /** Filter by exact-match promoted columns. Pass enterprise_id for isolation. */
  where(filter: Record<string, unknown>, opts: { orderBy?: string; limit?: number } = {}): T[] {
    const keys = Object.keys(filter);
    const conditions: string[] = [];
    const params: unknown[] = [];
    for (const k of keys) {
      const v = filter[k];
      if (v === null || v === undefined) {
        conditions.push(`${k} IS NULL`);
      } else {
        conditions.push(`${k} = ?`);
        params.push(normalize(v));
      }
    }
    const clause = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
    const order = opts.orderBy ? `ORDER BY ${opts.orderBy}` : "";
    const limit = opts.limit ? `LIMIT ${opts.limit}` : "";
    const rows = this.db
      .prepare(`SELECT data FROM ${this.name} ${clause} ${order} ${limit}`)
      .all(...params) as { data: string }[];
    return rows.map((r) => JSON.parse(r.data) as T);
  }

  all(): T[] {
    const rows = this.db.prepare(`SELECT data FROM ${this.name}`).all() as { data: string }[];
    return rows.map((r) => JSON.parse(r.data) as T);
  }

  update(id: string, patch: Partial<T>): T {
    const existing = this.getById(id);
    if (!existing) throw new Error(`${this.name} ${id} not found`);
    const merged = { ...existing, ...patch } as T;
    return this.insert(merged);
  }

  delete(id: string): void {
    this.db.prepare(`DELETE FROM ${this.name} WHERE id = ?`).run(id);
  }
}

function normalize(v: unknown): unknown {
  if (v === undefined || v === null) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "object") return JSON.stringify(v);
  return v;
}

export { newId };
