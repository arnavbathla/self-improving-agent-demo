import type { RiskLevel } from "../protocol/model.js";
import type { HarnessPolicy, RouterPolicy, VerifierPolicy } from "./policy.js";

export interface ActiveMemory {
  id: string;
  content: string;
  type: string;
  scopeKey: string;
  version: number;
}

export interface ActiveSkill {
  id: string;
  name: string;
  version: number;
  procedure: string[];
  tools: string[];
}

export interface ModelRoutingDecision {
  selectedModelId: string;
  reason: string;
  candidates: { modelId: string; score: number }[];
  taskType: string;
}

export interface LearningVersions {
  memoryVersion: number;
  skillVersion: number;
  harnessVersion: number;
  verifierVersion: number;
  routerVersion: number;
  modelPolicyVersion: number;
}

/**
 * RuntimeContext is assembled before EVERY run by buildRuntimeContext().
 * It is the ONLY channel through which learning changes future behavior.
 */
export interface RuntimeContext {
  enterpriseId: string;
  agentId: string;
  industry: string;
  workflow: string;
  taskType: string;
  riskLevel: RiskLevel;

  activeMemories: ActiveMemory[];
  activeSkills: ActiveSkill[];
  activeHarnessPolicy: HarnessPolicy;
  activeVerifierPolicy: VerifierPolicy;
  activeRouterPolicy: RouterPolicy;
  activeModelPolicy: { modelId: string; version: string };
  activeEnvironmentPolicy: { suiteIds: string[] };

  modelRoutingDecision: ModelRoutingDecision;
  promptInstructions: string[];
  toolPolicy: { toolOrder: string[]; allowed: string[] };
  retryPolicy: HarnessPolicy["retryPolicy"];
  escalationPolicy: HarnessPolicy["escalationPolicy"];

  learningVersions: LearningVersions;

  /** unique id of the snapshot persisted for this context */
  snapshotId: string;
}
