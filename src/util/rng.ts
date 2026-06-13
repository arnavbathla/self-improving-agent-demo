import { createHash } from "node:crypto";

/**
 * Deterministic PRNG (mulberry32) seeded from an arbitrary string.
 * Every "search"/"synthetic" step uses this so the demo and tests are reproducible.
 */
export class SeededRng {
  private state: number;

  constructor(seed: string | number) {
    if (typeof seed === "number") {
      this.state = seed >>> 0;
    } else {
      const digest = createHash("sha256").update(seed).digest();
      this.state = digest.readUInt32LE(0);
    }
  }

  /** Float in [0, 1). */
  next(): number {
    this.state |= 0;
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Integer in [min, max]. */
  int(min: number, max: number): number {
    return Math.floor(this.next() * (max - min + 1)) + min;
  }

  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new Error("pick from empty array");
    return items[this.int(0, items.length - 1)]!;
  }

  /** Deterministic shuffle (Fisher-Yates). */
  shuffle<T>(items: readonly T[]): T[] {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(0, i);
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  }
}
