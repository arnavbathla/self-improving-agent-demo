import type { RiskLevel } from "../protocol/model.js";

export type PolicyType =
  | "memory"
  | "skill"
  | "harness"
  | "verifier"
  | "router"
  | "model"
  | "environment";

/**
 * The harness policy is the single most important learnable control surface
 * for the demo: it toggles directives the model adapter reads, and orders tools.
 */
export interface HarnessPolicy {
  /** directives injected into every model request (e.g. REQUIRE_CITATIONS) */
  directives: Record<string, boolean | string | number>;
  /** extra natural-language instructions prepended to the prompt */
  promptInstructions: string[];
  /** ordered list of tools the harness prefers */
  toolOrder: string[];
  retryPolicy: { maxRetries: number; retryOnVerifierFail: boolean };
  decomposition: "single_pass" | "plan_then_execute";
  /** where verifiers are applied: after the run (post) or inline (gate) */
  verifierPlacement: "post" | "gate";
  escalationPolicy: {
    escalateOnMissingInfo: boolean;
    escalateOnHighRiskLowConfidence: boolean;
    confidenceThreshold: number;
  };
}

export interface VerifierPolicy {
  /** verifier ids active for this scope */
  activeVerifierIds: string[];
  /** verifier ids that MUST pass for promotion */
  mandatoryVerifierIds: string[];
}

export interface RouterPolicy {
  /** per-task-type preferred model id, learned from benchmarks */
  routes: Record<string, string>;
  /** default model id when no per-task route exists */
  defaultModelId: string;
  /** constraints applied during routing */
  constraints: {
    maxCostPerCall: number;
    maxLatencyMs: number;
  };
}

export interface ModelPolicyRecord {
  id: string;
  enterpriseId: string | null;
  modelId: string;
  name: string;
  status: "active" | "inactive";
  capabilities: {
    taskTypes: string[];
    costPerCall: number;
    latencyMs: number;
    maxRiskLevel: RiskLevel;
    byom: boolean;
    tags?: string[];
  };
  version: string;
  /** ref to a parametric policy JSON used by the deterministic local model */
  parametricPolicyRef?: string;
  createdAt: number;
}

/** A versioned, active policy binding row. */
export interface RuntimePolicyRecord {
  id: string;
  enterpriseId: string;
  policyType: PolicyType;
  scopeKey: string;
  version: number;
  active: boolean;
  createdAt: number;
  /** the policy payload, shape depends on policyType */
  payload: unknown;
  /** rollback metadata */
  supersededPolicyId?: string;
  source?: string;
}

export const DEFAULT_HARNESS_POLICY: HarnessPolicy = {
  directives: {},
  promptInstructions: ["Produce a decision with a short rationale."],
  toolOrder: ["read_document"],
  retryPolicy: { maxRetries: 0, retryOnVerifierFail: false },
  decomposition: "single_pass",
  verifierPlacement: "post",
  escalationPolicy: {
    escalateOnMissingInfo: false,
    escalateOnHighRiskLowConfidence: false,
    confidenceThreshold: 0.5,
  },
};

export const DEFAULT_ROUTER_POLICY: RouterPolicy = {
  routes: {},
  defaultModelId: "local-det-v1",
  constraints: { maxCostPerCall: 100, maxLatencyMs: 10000 },
};

export const DEFAULT_VERIFIER_POLICY: VerifierPolicy = {
  activeVerifierIds: [
    "schema",
    "required_fields",
    "citation",
    "consistency",
    "business_rule",
    "human_approval",
    "tool_use",
    "latency_cost",
    "llm_judge",
  ],
  mandatoryVerifierIds: ["schema", "citation"],
};
