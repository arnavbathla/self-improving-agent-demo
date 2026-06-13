import type { Infra } from "../core/infra.js";
import type { EnterpriseAgent } from "../protocol/agent.js";
import type { ModelRegistry } from "../models/registry.js";
import type { VerifierRegistry } from "../verifiers/registry.js";
import { runVerifiers } from "../verifiers/registry.js";
import type { RuntimeContext, ActiveMemory, ActiveSkill } from "../types/context.js";
import {
  DEFAULT_HARNESS_POLICY,
  DEFAULT_ROUTER_POLICY,
  DEFAULT_VERIFIER_POLICY,
  type HarnessPolicy,
  type VerifierPolicy,
} from "../types/policy.js";
import type { Trajectory } from "../types/trajectory.js";
import type { ReplayCaseRow } from "../db/stores.js";
import { newId } from "../util/ids.js";
import type { RiskLevel } from "../protocol/model.js";

export interface PolicyBundle {
  harnessPolicy: HarnessPolicy;
  verifierPolicy: VerifierPolicy;
  modelId: string;
  memories?: ActiveMemory[];
  skills?: ActiveSkill[];
}

export interface ReplayCaseResult {
  caseId: string;
  passed: boolean;
  score: number;
  mandatoryPass: boolean;
  confidence: number;
  cost: number;
  latencyMs: number;
  escalated: boolean;
  verifierStatuses: Record<string, string>;
}

export interface ReplayMetrics {
  passRate: number;
  avgScore: number;
  mandatoryPassRate: number;
  cost: number;
  latencyMs: number;
  confidenceCalibration: number;
  escalationRate: number;
  caseCount: number;
}

export interface ReplayRunResult {
  replayRunId: string;
  results: ReplayCaseResult[];
  metrics: ReplayMetrics;
}

export interface ReplayEngines {
  registry: ModelRegistry;
  verifiers: VerifierRegistry;
}

/**
 * Replays a policy bundle against every case in a suite using deterministic
 * mocked tools and a controlled runtime context. Produces per-case results and
 * aggregate metrics. Both baseline and candidate are run through this.
 */
export async function replayPolicy<I, O>(
  infra: Infra,
  agent: EnterpriseAgent<I, O>,
  bundle: PolicyBundle,
  suiteId: string,
  engines: ReplayEngines,
  meta: { policyType: string; baseline: boolean; candidateId?: string },
): Promise<ReplayRunResult> {
  const cases = infra.stores.replayCase.where({ suite_id: suiteId });
  const replayRunId = newId("replayrun");
  const results: ReplayCaseResult[] = [];

  for (const c of cases) {
    const res = await replayCase(infra, agent, bundle, c, engines);
    results.push(res);
    infra.stores.replayCaseResult.insert({
      id: newId("rcr"),
      enterpriseId: c.enterpriseId,
      replayRunId,
      caseId: c.id,
      passed: res.passed,
      score: res.score,
      createdAt: infra.now(),
      verifierStatuses: res.verifierStatuses,
    });
  }

  const metrics = aggregate(results);
  infra.stores.replayRun.insert({
    id: replayRunId,
    enterpriseId: cases[0]?.enterpriseId ?? "",
    suiteId,
    candidateId: meta.candidateId ?? null,
    createdAt: infra.now(),
    metrics: metrics as unknown as Record<string, number>,
    policyType: meta.policyType,
    baseline: meta.baseline,
  });

  return { replayRunId, results, metrics };
}

async function replayCase<I, O>(
  infra: Infra,
  agent: EnterpriseAgent<I, O>,
  bundle: PolicyBundle,
  c: ReplayCaseRow,
  engines: ReplayEngines,
): Promise<ReplayCaseResult> {
  const input = c.input as I & { riskLevel?: RiskLevel; industry?: string; workflow?: string; taskType?: string };
  const ctx = buildReplayContext(agent, bundle, c);
  const result = await agent.run(input, ctx);

  const cost = result.modelCalls.reduce((s, m) => s + m.cost, 0);
  const latencyMs = result.modelCalls.reduce((s, m) => s + m.latencyMs, 0);
  const trajectory: Trajectory = {
    id: newId("replaytraj"),
    enterpriseId: c.enterpriseId,
    agentId: agent.id,
    agentVersion: agent.version,
    modelIds: result.modelCalls.map((m) => m.modelId),
    taskType: ctx.taskType,
    input,
    runtimeContext: ctx,
    plan: [],
    steps: result.steps,
    toolCalls: result.toolCalls,
    modelCalls: result.modelCalls,
    retrievedContext: [],
    memoryUsed: [],
    skillsUsed: [],
    output: result.output,
    confidence: result.confidence,
    cost,
    latencyMs,
    outcome: "pass",
    createdAt: infra.now(),
  };

  const verifier = await runVerifiers(engines.verifiers, bundle.verifierPolicy, {
    input,
    output: result.output,
    trajectory,
    runtimeContext: ctx,
  });

  const verifierStatuses: Record<string, string> = {};
  for (const r of verifier.results) verifierStatuses[r.verifierId] = r.status;

  // A case passes if it meets its expected verifier behavior and mandatory verifiers pass.
  const expectedOk = Object.entries(c.expectedVerifierBehavior).every(([vid, expected]) => {
    const actual = verifierStatuses[vid];
    return actual === undefined || actual === expected || (expected === "pass" && actual === "pass");
  });
  const passed = verifier.mandatoryPass && verifier.failCount === 0 && expectedOk;
  const escalated = (result.output as { decision?: string }).decision === "escalate";

  return {
    caseId: c.id,
    passed,
    score: verifier.aggregateScore,
    mandatoryPass: verifier.mandatoryPass,
    confidence: result.confidence,
    cost,
    latencyMs,
    escalated,
    verifierStatuses,
  };
}

/** Builds a fully-controlled RuntimeContext from an explicit policy bundle (no DB reads). */
export function buildReplayContext<I, O>(
  agent: EnterpriseAgent<I, O>,
  bundle: PolicyBundle,
  c: ReplayCaseRow,
): RuntimeContext {
  const input = c.input as { riskLevel?: RiskLevel; industry?: string; workflow?: string; taskType?: string };
  const memories = bundle.memories ?? [];
  const skills = bundle.skills ?? [];
  const promptInstructions = [
    ...bundle.harnessPolicy.promptInstructions,
    ...memories.filter((m) => m.type === "rule").map((m) => `Memory rule: ${m.content}`),
  ];
  return {
    enterpriseId: c.enterpriseId,
    agentId: agent.id,
    industry: input.industry ?? agent.industry,
    workflow: input.workflow ?? agent.workflow,
    taskType: input.taskType ?? agent.taskTypes[0] ?? "decision",
    riskLevel: input.riskLevel ?? "high",
    activeMemories: memories,
    activeSkills: skills,
    activeHarnessPolicy: bundle.harnessPolicy,
    activeVerifierPolicy: bundle.verifierPolicy,
    activeRouterPolicy: DEFAULT_ROUTER_POLICY,
    activeModelPolicy: { modelId: bundle.modelId, version: "replay" },
    activeEnvironmentPolicy: { suiteIds: [c.suiteId] },
    modelRoutingDecision: { selectedModelId: bundle.modelId, reason: "replay-fixed", candidates: [], taskType: input.taskType ?? "decision" },
    promptInstructions,
    toolPolicy: { toolOrder: bundle.harnessPolicy.toolOrder, allowed: ["read_document"] },
    retryPolicy: bundle.harnessPolicy.retryPolicy,
    escalationPolicy: bundle.harnessPolicy.escalationPolicy,
    learningVersions: {
      memoryVersion: 0,
      skillVersion: 0,
      harnessVersion: 0,
      verifierVersion: 0,
      routerVersion: 0,
      modelPolicyVersion: 0,
    },
    snapshotId: "replay",
  };
}

function aggregate(results: ReplayCaseResult[]): ReplayMetrics {
  const n = results.length || 1;
  const passRate = results.filter((r) => r.passed).length / n;
  const avgScore = results.reduce((s, r) => s + r.score, 0) / n;
  const mandatoryPassRate = results.filter((r) => r.mandatoryPass).length / n;
  const cost = results.reduce((s, r) => s + r.cost, 0);
  const latencyMs = results.reduce((s, r) => s + r.latencyMs, 0);
  // calibration: 1 - mean |confidence - passed|
  const calib =
    1 - results.reduce((s, r) => s + Math.abs(r.confidence - (r.passed ? 1 : 0)), 0) / n;
  const escalationRate = results.filter((r) => r.escalated).length / n;
  return {
    passRate,
    avgScore,
    mandatoryPassRate,
    cost,
    latencyMs,
    confidenceCalibration: calib,
    escalationRate,
    caseCount: results.length,
  };
}

export interface ReplayComparison {
  scoreDelta: number;
  passRateDelta: number;
  regressionCount: number;
  mandatoryRegression: boolean;
  costDelta: number;
  latencyDelta: number;
  regressedCaseIds: string[];
}

/** Compares a candidate replay run to the baseline, detecting regressions. */
export function compareReplays(
  baseline: ReplayRunResult,
  candidate: ReplayRunResult,
  thresholds = { scoreDrop: 0.05 },
): ReplayComparison {
  const baseById = new Map(baseline.results.map((r) => [r.caseId, r]));
  const regressedCaseIds: string[] = [];
  let mandatoryRegression = false;

  for (const cand of candidate.results) {
    const base = baseById.get(cand.caseId);
    if (!base) continue;
    if (base.passed && !cand.passed) regressedCaseIds.push(cand.caseId);
    else if (cand.score < base.score - thresholds.scoreDrop) regressedCaseIds.push(cand.caseId);
    if (base.mandatoryPass && !cand.mandatoryPass) mandatoryRegression = true;
  }

  return {
    scoreDelta: candidate.metrics.avgScore - baseline.metrics.avgScore,
    passRateDelta: candidate.metrics.passRate - baseline.metrics.passRate,
    regressionCount: new Set(regressedCaseIds).size,
    mandatoryRegression,
    costDelta: candidate.metrics.cost - baseline.metrics.cost,
    latencyDelta: candidate.metrics.latencyMs - baseline.metrics.latencyMs,
    regressedCaseIds: [...new Set(regressedCaseIds)],
  };
}
