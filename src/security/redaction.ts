/**
 * Redacts PII before any data leaves the trajectory ledger as a training example.
 * Deterministic and dependency-free.
 */
const PATTERNS: { name: string; re: RegExp; tag: string }[] = [
  { name: "email", re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, tag: "[REDACTED_EMAIL]" },
  { name: "ssn", re: /\b\d{3}-\d{2}-\d{4}\b/g, tag: "[REDACTED_SSN]" },
  { name: "phone", re: /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g, tag: "[REDACTED_PHONE]" },
  { name: "account", re: /\b[A-Z]{2,4}-?\d{6,}\b/g, tag: "[REDACTED_ACCOUNT]" },
  { name: "ccard", re: /\b(?:\d[ -]?){13,16}\b/g, tag: "[REDACTED_CARD]" },
];

const SENSITIVE_KEYS = /(ssn|password|secret|token|apikey|api_key|account|email|phone)/i;

export class RedactionService {
  redactString(value: string): string {
    let out = value;
    for (const p of PATTERNS) out = out.replace(p.re, p.tag);
    return out;
  }

  /** Deep-redacts an object: string values are scrubbed, and keys flagged
   *  sensitive are fully masked. */
  redact<T>(value: T): T {
    return this.walk(value) as T;
  }

  private walk(value: unknown, keyHint?: string): unknown {
    if (typeof value === "string") {
      if (keyHint && SENSITIVE_KEYS.test(keyHint)) return "[REDACTED]";
      return this.redactString(value);
    }
    if (Array.isArray(value)) return value.map((v) => this.walk(v));
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) {
        out[k] = SENSITIVE_KEYS.test(k) ? "[REDACTED]" : this.walk(v, k);
      }
      return out;
    }
    return value;
  }
}

export const redactionService = new RedactionService();
