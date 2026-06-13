import { createHash, randomUUID } from "node:crypto";

/** Deterministic, content-addressed id. Used for idempotent learning objects. */
export function hashId(prefix: string, parts: unknown[]): string {
  const h = createHash("sha256");
  h.update(parts.map((p) => stableStringify(p)).join("\u0000"));
  return `${prefix}_${h.digest("hex").slice(0, 24)}`;
}

/** Random id for runtime objects that are not content addressed. */
export function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 24)}`;
}

/** Stable JSON stringify with sorted keys so hashes are deterministic. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortKeys((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

export function sha256(value: unknown): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}
