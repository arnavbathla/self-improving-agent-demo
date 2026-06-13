import type { FailureMode } from "./credit.js";
import type { HarnessPolicy } from "./policy.js";

export type LearningObjectKind =
  | "memory"
  | "skill"
  | "harness_patch"
  | "verifier"
  | "replay_case"
  | "env_spec"
  | "preference_pair"
  | "rl_transition"
  | "routing_signal"
  | "training_example";

export interface LearningObjectBase {
  id: string;
  kind: LearningObjectKind;
  enterpriseId: string;
  sourceRunId?: string;
  scopeKey: string;
  createdAt: number;
}

export interface MemoryCandidate extends LearningObjectBase {
  kind: "memory";
  content: string;
  memoryType: "fact" | "rule" | "preference" | "pattern";
  provenance: { runId?: string; evidence: string };
}

export interface SkillCandidate extends LearningObjectBase {
  kind: "skill";
  name: string;
  inputContract: string;
  outputContract: string;
  procedure: string[];
  requiredTools: string[];
  requiredVerifiers: string[];
  failureModes: string[];
  examples: unknown[];
}

export type HarnessPatchType =
  | "prompt_patch"
  | "tool_order_patch"
  | "retry_policy_patch"
  | "decomposition_patch"
  | "verifier_gate_patch"
  | "escalation_policy_patch"
  | "model_routing_patch"
  | "memory_retrieval_patch";

export interface HarnessPatchCandidate extends LearningObjectBase {
  kind: "harness_patch";
  patchType: HarnessPatchType;
  /** partial harness policy to merge */
  change: Partial<HarnessPolicy>;
  targetScopeKey: string;
  expectedImprovement: string;
  risk: "low" | "medium" | "high";
  rollbackPlan: string;
  sourceEvidence: string;
  replaySuiteId?: string;
}

export interface VerifierCandidate extends LearningObjectBase {
  kind: "verifier";
  name: string;
  rule: string;
  spec: Record<string, unknown>;
  positiveExamples: unknown[];
  negativeExamples: unknown[];
}

export interface ReplayCaseObject extends LearningObjectBase {
  kind: "replay_case";
  suiteId: string;
  input: unknown;
  expectedVerifierBehavior: Record<string, "pass" | "fail" | "warn">;
  toolsMock: Record<string, unknown>;
  tags: string[];
  difficulty: number;
  failureMode?: FailureMode;
}

export interface SyntheticEnvironmentSpecObject extends LearningObjectBase {
  kind: "env_spec";
  perturbationDimensions: string[];
  verifierSet: string[];
  difficultyCalibration: { min: number; max: number };
  failureMode: FailureMode;
}

export interface PreferencePair extends LearningObjectBase {
  kind: "preference_pair";
  prompt: unknown;
  rejected: unknown;
  chosen: unknown;
}

export interface RLTransition extends LearningObjectBase {
  kind: "rl_transition";
  state: unknown;
  action: unknown;
  reward: number;
  nextState: unknown;
  done: boolean;
  meta: Record<string, unknown>;
}

export interface RoutingSignalObject extends LearningObjectBase {
  kind: "routing_signal";
  modelId: string;
  taskType: string;
  score: number;
  cost: number;
  latencyMs: number;
  riskLevel: string;
}

export interface TrainingExample extends LearningObjectBase {
  kind: "training_example";
  format: "sft" | "dpo" | "rl";
  /** redacted, training-ready payload */
  payload: Record<string, unknown>;
  reward?: number;
}

export type LearningObject =
  | MemoryCandidate
  | SkillCandidate
  | HarnessPatchCandidate
  | VerifierCandidate
  | ReplayCaseObject
  | SyntheticEnvironmentSpecObject
  | PreferencePair
  | RLTransition
  | RoutingSignalObject
  | TrainingExample;
