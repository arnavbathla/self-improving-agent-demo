import type { Infra } from "../core/infra.js";
import type { ModelRegistry } from "../models/registry.js";
import type { ModelRoutingDecision } from "../types/context.js";
import type { RiskLevel } from "../protocol/model.js";
import type { ModelPolicyRecord, RouterPolicy } from "../types/policy.js";

const RISK_ORDER: Record<RiskLevel, number> = { low: 0, medium: 1, high: 2 };

export interface RouteArgs {
  enterpriseId: string;
  taskType: string;
  riskLevel: RiskLevel;
  routerPolicy: RouterPolicy;
  registry: ModelRegistry;
  /** enterprise-allowed model ids (BYOM / data policy) */
  allowedModelIds: string[];
}

/**
 * Chooses a model for a task based on the learned router policy, model
 * capabilities, risk, cost/latency constraints, and the enterprise data policy.
 * Never uses a model the enterprise has not allowed.
 */
export function routeModel(infra: Infra, args: RouteArgs): ModelRoutingDecision {
  const { taskType, riskLevel, routerPolicy, allowedModelIds } = args;
  const policies = listModelPolicies(infra, args.enterpriseId);

  const candidates = policies
    .filter((p) => p.status === "active")
    .filter((p) => args.registry.has(p.modelId))
    .filter((p) => allowedModelIds.length === 0 || allowedModelIds.includes(p.modelId))
    .filter((p) => RISK_ORDER[p.capabilities.maxRiskLevel] >= RISK_ORDER[riskLevel])
    .filter((p) => p.capabilities.taskTypes.includes(taskType) || p.capabilities.taskTypes.length === 0)
    .filter((p) => p.capabilities.costPerCall <= routerPolicy.constraints.maxCostPerCall)
    .filter((p) => p.capabilities.latencyMs <= routerPolicy.constraints.maxLatencyMs);

  const preferred = routerPolicy.routes[taskType];

  const scored = candidates
    .map((p) => ({ modelId: p.modelId, score: scoreModel(p, preferred, taskType) }))
    .sort((a, b) => b.score - a.score);

  let selected = scored[0]?.modelId ?? routerPolicy.defaultModelId;
  let reason = "default";
  if (preferred && scored.some((s) => s.modelId === preferred)) {
    selected = preferred;
    reason = `router policy routes "${taskType}" -> ${preferred}`;
  } else if (scored[0]) {
    reason = `highest scored allowed model for "${taskType}"`;
  }

  return {
    selectedModelId: selected,
    reason,
    candidates: scored,
    taskType,
  };
}

function scoreModel(p: ModelPolicyRecord, preferred: string | undefined, taskType: string): number {
  let score = 0;
  if (preferred && p.modelId === preferred) score += 100;
  if (p.capabilities.taskTypes.includes(taskType)) score += 5;
  // cheaper + faster is mildly preferred as a tiebreak
  score += 1 / (p.capabilities.costPerCall + 1);
  score += 1 / (p.capabilities.latencyMs + 1);
  return score;
}

export function listModelPolicies(infra: Infra, enterpriseId: string): ModelPolicyRecord[] {
  const scoped = infra.stores.modelPolicy.where({ enterprise_id: enterpriseId });
  const global = infra.stores.modelPolicy.where({ enterprise_id: null });
  return [...scoped, ...global];
}
