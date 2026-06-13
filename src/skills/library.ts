import type { Infra } from "../core/infra.js";
import type { SkillRow } from "../db/stores.js";
import type { SkillCandidate } from "../types/learning.js";
import { newId } from "../util/ids.js";

export interface SkillInstallReport {
  created: number;
  updated: number;
  activeCount: number;
}

/**
 * Installs/updates skills from compiled skill candidates for a scope. Skills are
 * versioned and active skills are injected into runtime context (skill_use).
 */
export function installSkills(
  infra: Infra,
  scope: { enterpriseId: string; scopeKey: string },
): SkillInstallReport {
  const { enterpriseId, scopeKey } = scope;
  const report: SkillInstallReport = { created: 0, updated: 0, activeCount: 0 };

  const candidates = infra.stores.learningObject
    .where({ enterprise_id: enterpriseId, kind: "skill" })
    .filter((o): o is SkillCandidate => o.kind === "skill" && o.scopeKey === scopeKey);

  for (const c of candidates) {
    const prior = infra.stores.skill.getById(c.id);
    const row: SkillRow = {
      id: c.id,
      enterpriseId,
      scopeKey,
      name: c.name,
      status: "active",
      version: (prior?.version ?? 0) + 1,
      createdAt: prior?.createdAt ?? infra.now(),
      updatedAt: infra.now(),
      inputContract: c.inputContract,
      outputContract: c.outputContract,
      procedure: c.procedure,
      tools: c.requiredTools,
      examples: c.examples,
      verifiers: c.requiredVerifiers,
      failureModes: c.failureModes,
      metrics: {},
      provenance: { runId: c.sourceRunId, evidence: "compiled from failure" },
      rollbackPlan: "Restore previous skill version from skill_version snapshots.",
    };
    snapshotSkill(infra, row);
    infra.stores.skill.insert(row);
    if (prior) report.updated++;
    else report.created++;
  }

  report.activeCount = infra.stores.skill.where({
    enterprise_id: enterpriseId,
    scope_key: scopeKey,
    status: "active",
  }).length;
  infra.audit("skill.install", enterpriseId, { scopeKey, ...report });
  return report;
}

function snapshotSkill(infra: Infra, row: SkillRow): void {
  infra.stores.skillVersion.insert({
    id: newId("skillver"),
    enterpriseId: row.enterpriseId,
    skillId: row.id,
    version: row.version,
    createdAt: infra.now(),
    snapshot: row,
  });
}

export function rollbackSkill(infra: Infra, skillId: string): SkillRow | null {
  const versions = infra.stores.skillVersion
    .where({ skill_id: skillId }, { orderBy: "version DESC" })
    .map((v) => v.snapshot);
  const prior = versions[1];
  if (!prior) return null;
  const current = infra.stores.skill.getById(skillId);
  const restored: SkillRow = { ...prior, version: (current?.version ?? prior.version) + 1, updatedAt: infra.now() };
  infra.stores.skill.insert(restored);
  snapshotSkill(infra, restored);
  return restored;
}
