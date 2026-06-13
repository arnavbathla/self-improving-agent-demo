import type { DB } from "./client.js";
import { Table } from "./repositories.js";
import type { Trajectory } from "../types/trajectory.js";
import type { CreditAssignment } from "../types/credit.js";
import type { LearningObject } from "../types/learning.js";
import type { ModelPolicyRecord, RuntimePolicyRecord } from "../types/policy.js";
import type { VerifierResult } from "../types/verifier.js";
import type { RuntimeContext } from "../types/context.js";

export interface EnterpriseRow {
  id: string;
  name: string;
  dataPolicy: { allowedModels: string[]; residency?: string; byom?: Record<string, unknown> };
  createdAt: number;
}

export interface AgentDefinitionRow {
  id: string;
  enterpriseId: string;
  name: string;
  version: string;
  industry: string;
  workflow: string;
  taskTypes: string[];
  createdAt: number;
}

export interface TrajectoryEventRow {
  id: string;
  enterpriseId: string;
  trajectoryId: string;
  seq: number;
  type: string;
  createdAt: number;
  payload: unknown;
}

export interface VerifierRow {
  id: string;
  enterpriseId: string | null;
  name: string;
  status: string;
  mandatory: boolean;
  createdAt: number;
  spec?: Record<string, unknown>;
}

export interface RewardSignalRow {
  id: string;
  enterpriseId: string;
  trajectoryId: string;
  source: string;
  value: number;
  createdAt: number;
}

export interface HumanFeedbackRow {
  id: string;
  enterpriseId: string;
  trajectoryId: string;
  kind: "correction" | "approval" | "rating";
  createdAt: number;
  content: Record<string, unknown>;
}

export interface MemoryRow {
  id: string;
  enterpriseId: string;
  scopeKey: string;
  status: "active" | "stale" | "deleted";
  version: number;
  createdAt: number;
  updatedAt: number;
  content: string;
  type: string;
  provenance: { runId?: string; evidence: string; mergedFrom?: string[] };
}

export interface MemoryVersionRow {
  id: string;
  enterpriseId: string;
  memoryId: string;
  version: number;
  createdAt: number;
  snapshot: Omit<MemoryRow, never>;
}

export interface SkillRow {
  id: string;
  enterpriseId: string;
  scopeKey: string;
  name: string;
  status: "active" | "inactive" | "deleted";
  version: number;
  createdAt: number;
  updatedAt: number;
  inputContract: string;
  outputContract: string;
  procedure: string[];
  tools: string[];
  examples: unknown[];
  verifiers: string[];
  failureModes: string[];
  metrics: Record<string, number>;
  provenance: { runId?: string; evidence: string };
  rollbackPlan: string;
}

export interface SkillVersionRow {
  id: string;
  enterpriseId: string;
  skillId: string;
  version: number;
  createdAt: number;
  snapshot: SkillRow;
}

export interface SyntheticEnvironmentRow {
  id: string;
  enterpriseId: string;
  failureMode: string;
  createdAt: number;
  perturbationDimensions: string[];
  verifierSet: string[];
  difficultyCalibration: { min: number; max: number };
  suiteId: string;
}

export interface ReplaySuiteRow {
  id: string;
  enterpriseId: string;
  name: string;
  createdAt: number;
  tags: string[];
}

export interface ReplayCaseRow {
  id: string;
  enterpriseId: string;
  suiteId: string;
  failureMode: string | null;
  difficulty: number;
  createdAt: number;
  input: unknown;
  expectedVerifierBehavior: Record<string, "pass" | "fail" | "warn">;
  toolsMock: Record<string, unknown>;
  tags: string[];
  mandatoryVerifiers: string[];
}

export interface ReplayRunRow {
  id: string;
  enterpriseId: string;
  suiteId: string;
  candidateId: string | null;
  createdAt: number;
  metrics: Record<string, number>;
  policyType: string;
  baseline: boolean;
}

export interface ReplayCaseResultRow {
  id: string;
  enterpriseId: string;
  replayRunId: string;
  caseId: string;
  passed: boolean;
  score: number;
  createdAt: number;
  verifierStatuses: Record<string, string>;
}

export interface CandidatePolicyRow {
  id: string;
  enterpriseId: string;
  policyType: string;
  scopeKey: string;
  status: "pending" | "promoted" | "rejected" | "archived";
  failureMode: string | null;
  createdAt: number;
  payload: unknown;
  parentId?: string;
  generation: number;
  origin: string;
  replayScore?: number;
}

export interface PolicyArchiveRow {
  id: string;
  enterpriseId: string;
  policyType: string;
  scopeKey: string;
  reason: string;
  createdAt: number;
  snapshot: unknown;
}

export interface PromotionDecisionRow {
  id: string;
  enterpriseId: string;
  candidateId: string;
  decision: "promote" | "reject" | "needs_review";
  createdAt: number;
  rationale: string;
  scoreDelta: number;
  regressionCount: number;
  replayRunId?: string;
}

export interface AdapterTrainingJobRow {
  id: string;
  enterpriseId: string;
  status: "created" | "running" | "succeeded" | "failed";
  trainer: string;
  createdAt: number;
  datasetSize: number;
  config: Record<string, unknown>;
  result?: Record<string, unknown>;
}

export interface AuditLogRow {
  id: string;
  enterpriseId: string | null;
  action: string;
  createdAt: number;
  detail: Record<string, unknown>;
}

export interface CreditAssignmentRow extends CreditAssignment {}

export interface RuntimeContextSnapshotRow {
  id: string;
  enterpriseId: string;
  runId: string | null;
  agentId: string;
  createdAt: number;
  context: RuntimeContext;
}

export interface Stores {
  enterprise: Table<EnterpriseRow>;
  agent: Table<AgentDefinitionRow>;
  modelPolicy: Table<ModelPolicyRecord>;
  runtimePolicy: Table<RuntimePolicyRecord>;
  contextSnapshot: Table<RuntimeContextSnapshotRow>;
  trajectory: Table<Trajectory>;
  trajectoryEvent: Table<TrajectoryEventRow>;
  verifier: Table<VerifierRow>;
  verifierResult: Table<VerifierResult & { id: string; enterpriseId: string; trajectoryId: string; createdAt: number }>;
  rewardSignal: Table<RewardSignalRow>;
  humanFeedback: Table<HumanFeedbackRow>;
  creditAssignment: Table<CreditAssignmentRow>;
  learningObject: Table<LearningObject>;
  memory: Table<MemoryRow>;
  memoryVersion: Table<MemoryVersionRow>;
  skill: Table<SkillRow>;
  skillVersion: Table<SkillVersionRow>;
  syntheticEnvironment: Table<SyntheticEnvironmentRow>;
  replaySuite: Table<ReplaySuiteRow>;
  replayCase: Table<ReplayCaseRow>;
  replayRun: Table<ReplayRunRow>;
  replayCaseResult: Table<ReplayCaseResultRow>;
  candidatePolicy: Table<CandidatePolicyRow>;
  policyArchive: Table<PolicyArchiveRow>;
  promotionDecision: Table<PromotionDecisionRow>;
  adapterTrainingJob: Table<AdapterTrainingJobRow>;
  auditLog: Table<AuditLogRow>;
}

export function createStores(db: DB): Stores {
  return {
    enterprise: new Table(db, "enterprise", ["name", "created_at"], (r) => ({
      name: r.name,
      created_at: r.createdAt,
    })),
    agent: new Table(db, "agent_definition", ["enterprise_id", "name", "version", "industry", "workflow", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      name: r.name,
      version: r.version,
      industry: r.industry,
      workflow: r.workflow,
      created_at: r.createdAt,
    })),
    modelPolicy: new Table(db, "model_policy", ["enterprise_id", "model_id", "name", "status", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      model_id: r.modelId,
      name: r.name,
      status: r.status,
      created_at: r.createdAt,
    })),
    runtimePolicy: new Table(db, "runtime_policy", ["enterprise_id", "policy_type", "scope_key", "version", "active", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      policy_type: r.policyType,
      scope_key: r.scopeKey,
      version: r.version,
      active: r.active,
      created_at: r.createdAt,
    })),
    contextSnapshot: new Table(db, "runtime_context_snapshot", ["enterprise_id", "run_id", "agent_id", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      run_id: r.runId,
      agent_id: r.agentId,
      created_at: r.createdAt,
    })),
    trajectory: new Table(db, "trajectory", ["enterprise_id", "agent_id", "agent_version", "task_type", "outcome", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      agent_id: r.agentId,
      agent_version: r.agentVersion,
      task_type: r.taskType,
      outcome: r.outcome,
      created_at: r.createdAt,
    })),
    trajectoryEvent: new Table(db, "trajectory_event", ["enterprise_id", "trajectory_id", "seq", "type", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      trajectory_id: r.trajectoryId,
      seq: r.seq,
      type: r.type,
      created_at: r.createdAt,
    })),
    verifier: new Table(db, "verifier", ["enterprise_id", "name", "status", "mandatory", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      name: r.name,
      status: r.status,
      mandatory: r.mandatory,
      created_at: r.createdAt,
    })),
    verifierResult: new Table(db, "verifier_result", ["enterprise_id", "trajectory_id", "verifier_id", "status", "score", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      trajectory_id: r.trajectoryId,
      verifier_id: r.verifierId,
      status: r.status,
      score: r.score,
      created_at: r.createdAt,
    })),
    rewardSignal: new Table(db, "reward_signal", ["enterprise_id", "trajectory_id", "source", "value", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      trajectory_id: r.trajectoryId,
      source: r.source,
      value: r.value,
      created_at: r.createdAt,
    })),
    humanFeedback: new Table(db, "human_feedback", ["enterprise_id", "trajectory_id", "kind", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      trajectory_id: r.trajectoryId,
      kind: r.kind,
      created_at: r.createdAt,
    })),
    creditAssignment: new Table(db, "credit_assignment", ["enterprise_id", "run_id", "recommended_surface", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      run_id: r.runId,
      recommended_surface: r.recommendedLearningSurface,
      created_at: r.createdAt,
    })),
    learningObject: new Table(db, "learning_object", ["enterprise_id", "kind", "source_run_id", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      kind: r.kind,
      source_run_id: r.sourceRunId ?? null,
      created_at: r.createdAt,
    })),
    memory: new Table(db, "memory", ["enterprise_id", "scope_key", "status", "version", "created_at", "updated_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      scope_key: r.scopeKey,
      status: r.status,
      version: r.version,
      created_at: r.createdAt,
      updated_at: r.updatedAt,
    })),
    memoryVersion: new Table(db, "memory_version", ["enterprise_id", "memory_id", "version", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      memory_id: r.memoryId,
      version: r.version,
      created_at: r.createdAt,
    })),
    skill: new Table(db, "skill", ["enterprise_id", "scope_key", "name", "status", "version", "created_at", "updated_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      scope_key: r.scopeKey,
      name: r.name,
      status: r.status,
      version: r.version,
      created_at: r.createdAt,
      updated_at: r.updatedAt,
    })),
    skillVersion: new Table(db, "skill_version", ["enterprise_id", "skill_id", "version", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      skill_id: r.skillId,
      version: r.version,
      created_at: r.createdAt,
    })),
    syntheticEnvironment: new Table(db, "synthetic_environment", ["enterprise_id", "failure_mode", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      failure_mode: r.failureMode,
      created_at: r.createdAt,
    })),
    replaySuite: new Table(db, "replay_suite", ["enterprise_id", "name", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      name: r.name,
      created_at: r.createdAt,
    })),
    replayCase: new Table(db, "replay_case", ["enterprise_id", "suite_id", "failure_mode", "difficulty", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      suite_id: r.suiteId,
      failure_mode: r.failureMode,
      difficulty: r.difficulty,
      created_at: r.createdAt,
    })),
    replayRun: new Table(db, "replay_run", ["enterprise_id", "suite_id", "candidate_id", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      suite_id: r.suiteId,
      candidate_id: r.candidateId,
      created_at: r.createdAt,
    })),
    replayCaseResult: new Table(db, "replay_case_result", ["enterprise_id", "replay_run_id", "case_id", "passed", "score", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      replay_run_id: r.replayRunId,
      case_id: r.caseId,
      passed: r.passed,
      score: r.score,
      created_at: r.createdAt,
    })),
    candidatePolicy: new Table(db, "candidate_policy", ["enterprise_id", "policy_type", "scope_key", "status", "failure_mode", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      policy_type: r.policyType,
      scope_key: r.scopeKey,
      status: r.status,
      failure_mode: r.failureMode,
      created_at: r.createdAt,
    })),
    policyArchive: new Table(db, "policy_archive", ["enterprise_id", "policy_type", "scope_key", "reason", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      policy_type: r.policyType,
      scope_key: r.scopeKey,
      reason: r.reason,
      created_at: r.createdAt,
    })),
    promotionDecision: new Table(db, "promotion_decision", ["enterprise_id", "candidate_id", "decision", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      candidate_id: r.candidateId,
      decision: r.decision,
      created_at: r.createdAt,
    })),
    adapterTrainingJob: new Table(db, "adapter_training_job", ["enterprise_id", "status", "trainer", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      status: r.status,
      trainer: r.trainer,
      created_at: r.createdAt,
    })),
    auditLog: new Table(db, "audit_log", ["enterprise_id", "action", "created_at"], (r) => ({
      enterprise_id: r.enterpriseId,
      action: r.action,
      created_at: r.createdAt,
    })),
  };
}
