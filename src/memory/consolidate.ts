import type { Infra } from "../core/infra.js";
import type { MemoryRow } from "../db/stores.js";
import type { MemoryCandidate } from "../types/learning.js";
import { hashId, newId } from "../util/ids.js";

export interface ConsolidationReport {
  created: number;
  deduped: number;
  contradictionsResolved: number;
  compressed: number;
  staleMarked: number;
  activeCount: number;
}

/**
 * Sleep-time memory consolidation (NOT append-only):
 *  - materializes memory candidates into versioned memory rows
 *  - dedups identical content
 *  - detects contradictions and marks the older one stale
 *  - compresses repeated near-duplicates into a higher-level rule
 *  - preserves provenance, versions every change, supports rollback
 */
export function consolidateMemory(
  infra: Infra,
  scope: { enterpriseId: string; scopeKey: string },
): ConsolidationReport {
  const { enterpriseId, scopeKey } = scope;
  const report: ConsolidationReport = {
    created: 0,
    deduped: 0,
    contradictionsResolved: 0,
    compressed: 0,
    staleMarked: 0,
    activeCount: 0,
  };

  // 1. Materialize candidate memories (idempotent) into the memory table.
  const candidates = infra.stores.learningObject
    .where({ enterprise_id: enterpriseId, kind: "memory" })
    .filter((o): o is MemoryCandidate => o.kind === "memory" && o.scopeKey === scopeKey);

  for (const c of candidates) {
    const existing = activeMemories(infra, enterpriseId, scopeKey).find((m) => m.content === c.content);
    if (existing) {
      report.deduped++;
      continue;
    }
    upsertMemory(infra, {
      id: c.id,
      enterpriseId,
      scopeKey,
      status: "active",
      version: 1,
      createdAt: infra.now(),
      updatedAt: infra.now(),
      content: c.content,
      type: c.memoryType,
      provenance: { runId: c.provenance.runId, evidence: c.provenance.evidence },
    });
    report.created++;
  }

  // 2. Contradiction detection: if one rule asserts "always X" and another
  //    "never X" for the same key phrase, the newer one wins; older is stale.
  const active = activeMemories(infra, enterpriseId, scopeKey);
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i]!;
      const b = active[j]!;
      if (contradicts(a.content, b.content)) {
        const older = a.createdAt <= b.createdAt ? a : b;
        markStale(infra, older);
        report.contradictionsResolved++;
        report.staleMarked++;
      }
    }
  }

  // 3. Compression: cluster near-duplicate active memories (same leading topic)
  //    into a single higher-level rule.
  const remaining = activeMemories(infra, enterpriseId, scopeKey);
  const clusters = new Map<string, MemoryRow[]>();
  for (const m of remaining) {
    const key = topicKey(m.content);
    clusters.set(key, [...(clusters.get(key) ?? []), m]);
  }
  for (const [, group] of clusters) {
    if (group.length > 2) {
      const merged = group.map((g) => g.content).join(" ");
      const rule = `Consolidated rule: ${merged}`.slice(0, 500);
      const compressedId = hashId("mem_compressed", [scopeKey, topicKey(group[0]!.content)]);
      upsertMemory(infra, {
        id: compressedId,
        enterpriseId,
        scopeKey,
        status: "active",
        version: 1,
        createdAt: infra.now(),
        updatedAt: infra.now(),
        content: rule,
        type: "rule",
        provenance: { evidence: "compressed", mergedFrom: group.map((g) => g.id) },
      });
      for (const g of group) markStale(infra, g);
      report.compressed++;
      report.staleMarked += group.length;
    }
  }

  report.activeCount = activeMemories(infra, enterpriseId, scopeKey).length;
  infra.audit("memory.consolidate", enterpriseId, { scopeKey, ...report });
  return report;
}

function activeMemories(infra: Infra, enterpriseId: string, scopeKey: string): MemoryRow[] {
  return infra.stores.memory.where({ enterprise_id: enterpriseId, scope_key: scopeKey, status: "active" });
}

/** Inserts a new memory, or bumps version and snapshots the prior state. */
export function upsertMemory(infra: Infra, row: MemoryRow): MemoryRow {
  const prior = infra.stores.memory.getById(row.id);
  if (prior) {
    snapshotMemory(infra, prior);
    const next: MemoryRow = { ...row, version: prior.version + 1, createdAt: prior.createdAt, updatedAt: infra.now() };
    infra.stores.memory.insert(next);
    snapshotMemory(infra, next);
    return next;
  }
  infra.stores.memory.insert(row);
  snapshotMemory(infra, row);
  return row;
}

function snapshotMemory(infra: Infra, row: MemoryRow): void {
  infra.stores.memoryVersion.insert({
    id: newId("memver"),
    enterpriseId: row.enterpriseId,
    memoryId: row.id,
    version: row.version,
    createdAt: infra.now(),
    snapshot: row,
  });
}

function markStale(infra: Infra, row: MemoryRow): void {
  if (row.status !== "active") return;
  const next = { ...row, status: "stale" as const, version: row.version + 1, updatedAt: infra.now() };
  infra.stores.memory.insert(next);
  snapshotMemory(infra, next);
}

/** Rolls a memory back to its previous version snapshot. */
export function rollbackMemory(infra: Infra, memoryId: string): MemoryRow | null {
  const versions = infra.stores.memoryVersion
    .where({ memory_id: memoryId }, { orderBy: "version DESC" })
    .map((v) => v.snapshot);
  // versions[0] is current; versions[1] is the prior state to restore
  const prior = versions[1];
  if (!prior) return null;
  const current = infra.stores.memory.getById(memoryId);
  const restored: MemoryRow = { ...prior, version: (current?.version ?? prior.version) + 1, updatedAt: infra.now() };
  infra.stores.memory.insert(restored);
  snapshotMemory(infra, restored);
  infra.audit("memory.rollback", restored.enterpriseId, { memoryId, restoredTo: prior.version });
  return restored;
}

function contradicts(a: string, b: string): boolean {
  const aPos = /\balways\b/i.test(a);
  const bNeg = /\b(never|do not|don't)\b/i.test(b);
  const aNeg = /\b(never|do not|don't)\b/i.test(a);
  const bPos = /\balways\b/i.test(b);
  const sameTopic = topicKey(a) === topicKey(b);
  return sameTopic && ((aPos && bNeg) || (aNeg && bPos));
}

function topicKey(content: string): string {
  return content
    .toLowerCase()
    .replace(/[^a-z\s]/g, "")
    .split(/\s+/)
    .filter((w) => w.length > 3)
    .slice(0, 3)
    .join("_");
}
