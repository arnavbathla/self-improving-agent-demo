import type { Infra } from "../core/infra.js";
import { newId } from "../util/ids.js";
import type { PolicyType, RuntimePolicyRecord } from "../types/policy.js";

/** Returns the active policy record for a (type, scope), or null. */
export function getActivePolicy(
  infra: Infra,
  enterpriseId: string,
  policyType: PolicyType,
  scopeKey: string,
): RuntimePolicyRecord | null {
  const rows = infra.stores.runtimePolicy.where(
    { enterprise_id: enterpriseId, policy_type: policyType, scope_key: scopeKey, active: true },
    { orderBy: "version DESC", limit: 1 },
  );
  return rows[0] ?? null;
}

/** Returns the active policy payload or a supplied default. */
export function getActivePayload<T>(
  infra: Infra,
  enterpriseId: string,
  policyType: PolicyType,
  scopeKey: string,
  fallback: T,
): { payload: T; version: number } {
  const rec = getActivePolicy(infra, enterpriseId, policyType, scopeKey);
  if (!rec) return { payload: fallback, version: 0 };
  return { payload: rec.payload as T, version: rec.version };
}

export interface ActivateArgs {
  enterpriseId: string;
  policyType: PolicyType;
  scopeKey: string;
  payload: unknown;
  source: string;
}

/**
 * Activates a new policy version for a scope:
 *  - deactivates the current active record
 *  - snapshots the previous policy into policy_archive (rollback support)
 *  - bumps the version
 *  - writes an audit log entry
 */
export function activatePolicy(infra: Infra, args: ActivateArgs): RuntimePolicyRecord {
  const prev = getActivePolicy(infra, args.enterpriseId, args.policyType, args.scopeKey);
  if (prev) {
    infra.stores.runtimePolicy.update(prev.id, { active: false });
    infra.stores.policyArchive.insert({
      id: newId("arch"),
      enterpriseId: args.enterpriseId,
      policyType: args.policyType,
      scopeKey: args.scopeKey,
      reason: "superseded",
      createdAt: infra.now(),
      snapshot: prev,
    });
  }
  const rec: RuntimePolicyRecord = {
    id: newId("rp"),
    enterpriseId: args.enterpriseId,
    policyType: args.policyType,
    scopeKey: args.scopeKey,
    version: (prev?.version ?? 0) + 1,
    active: true,
    createdAt: infra.now(),
    payload: args.payload,
    supersededPolicyId: prev?.id,
    source: args.source,
  };
  infra.stores.runtimePolicy.insert(rec);
  infra.audit("policy.activate", args.enterpriseId, {
    policyType: args.policyType,
    scopeKey: args.scopeKey,
    version: rec.version,
    source: args.source,
  });
  return rec;
}

/**
 * Rolls a scope back to the previously archived policy version (restores prior
 * behavior). Returns the restored record, or null if there is nothing to roll back to.
 */
export function rollbackPolicy(
  infra: Infra,
  enterpriseId: string,
  policyType: PolicyType,
  scopeKey: string,
): RuntimePolicyRecord | null {
  const archived = infra.stores.policyArchive
    .where(
      { enterprise_id: enterpriseId, policy_type: policyType, scope_key: scopeKey },
      { orderBy: "created_at DESC" },
    )
    .filter((a) => a.reason === "superseded");
  const current = getActivePolicy(infra, enterpriseId, policyType, scopeKey);
  const latest = archived[0];

  // No archived prior version: the active policy superseded the implicit default.
  // Roll back by deactivating it so the scope reverts to the default policy.
  if (!latest) {
    if (!current) return null;
    infra.stores.runtimePolicy.update(current.id, { active: false });
    infra.audit("policy.rollback", enterpriseId, { policyType, scopeKey, revertedTo: "default" });
    return { ...current, active: false };
  }

  const restored = latest.snapshot as RuntimePolicyRecord;
  if (current) infra.stores.runtimePolicy.update(current.id, { active: false });

  const rec: RuntimePolicyRecord = {
    id: newId("rp"),
    enterpriseId,
    policyType,
    scopeKey,
    version: (current?.version ?? restored.version) + 1,
    active: true,
    createdAt: infra.now(),
    payload: restored.payload,
    supersededPolicyId: current?.id,
    source: `rollback:${restored.id}`,
  };
  infra.stores.runtimePolicy.insert(rec);
  // consume the archive entry so repeated rollbacks walk further back
  infra.stores.policyArchive.update(latest.id, { reason: "rolled_back" });
  infra.audit("policy.rollback", enterpriseId, { policyType, scopeKey, version: rec.version });
  return rec;
}
