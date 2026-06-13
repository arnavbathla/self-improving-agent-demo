import type { Infra } from "../core/infra.js";
import type { EnterpriseAgent } from "../protocol/agent.js";
import type { RunArgs, RunEngines, ExecuteResult } from "./run.js";
import { execute } from "./run.js";
import { assignCredit } from "../credit/assignCredit.js";
import { compileExperience, type CompileResult } from "../experience/compileExperience.js";
import { consolidateMemory, type ConsolidationReport } from "../memory/consolidate.js";
import { installSkills, type SkillInstallReport } from "../skills/library.js";
import { searchCandidatePolicies, type SearchResult } from "../search/policySearch.js";
import { evaluatePromotion, type PromotionOutcome } from "../promotion/gate.js";
import { getActivePayload } from "../policy/store.js";
import { policyScopeKey } from "../types/scope.js";
import {
  DEFAULT_HARNESS_POLICY,
  DEFAULT_VERIFIER_POLICY,
  type HarnessPolicy,
  type VerifierPolicy,
} from "../types/policy.js";
import type { CreditAssignment } from "../types/credit.js";
import type { HumanFeedbackRow } from "../db/stores.js";
import { newId } from "../util/ids.js";

export interface FeedbackInput {
  kind: "correction" | "approval" | "rating";
  content: Record<string, unknown>;
}

/** Records human feedback on a run (correction/approval/rating). */
export function submitFeedback(infra: Infra, trajectoryId: string, feedback: FeedbackInput): HumanFeedbackRow {
  const traj = infra.stores.trajectory.getById(trajectoryId);
  if (!traj) throw new Error(`trajectory not found: ${trajectoryId}`);
  const row: HumanFeedbackRow = {
    id: newId("fb"),
    enterpriseId: traj.enterpriseId,
    trajectoryId,
    kind: feedback.kind,
    createdAt: infra.now(),
    content: feedback.content,
  };
  infra.stores.humanFeedback.insert(row);
  infra.audit("feedback.submit", traj.enterpriseId, { trajectoryId, kind: feedback.kind });
  return row;
}

export interface LearnReport {
  credit: CreditAssignment;
  compile: CompileResult;
  consolidation: ConsolidationReport;
  skills: SkillInstallReport;
  search: SearchResult;
  promotion: PromotionOutcome | null;
  promotedScopeKey: string;
}

/**
 * Runs the full learning loop for a completed run: credit assignment -> experience
 * compilation -> memory consolidation -> skill install -> policy search over
 * candidates (replayed) -> promotion gate. Returns a structured report.
 */
export async function learnFromRun<I, O>(
  infra: Infra,
  agent: EnterpriseAgent<I, O>,
  engines: RunEngines,
  runId: string,
  opts: { allowAutoPromote?: boolean } = {},
): Promise<LearnReport> {
  const trajectory = infra.stores.trajectory.getById(runId);
  if (!trajectory) throw new Error(`trajectory not found: ${runId}`);
  const enterpriseId = trajectory.enterpriseId;
  const ctx = trajectory.runtimeContext;
  const scopeKey = policyScopeKey({
    enterpriseId,
    agentId: trajectory.agentId,
    workflow: ctx.workflow,
    taskType: ctx.taskType,
  });

  const verifierResults = infra.stores.verifierResult.where({ enterprise_id: enterpriseId, trajectory_id: runId });
  const feedback = infra.stores.humanFeedback.where({ enterprise_id: enterpriseId, trajectory_id: runId });

  const credit = assignCredit(infra, trajectory, verifierResults, feedback);
  const compile = compileExperience(infra, runId);
  const consolidation = consolidateMemory(infra, { enterpriseId, scopeKey });
  const skills = installSkills(infra, { enterpriseId, scopeKey });

  const baselineHarness = getActivePayload<HarnessPolicy>(infra, enterpriseId, "harness", scopeKey, DEFAULT_HARNESS_POLICY).payload;
  const verifierPolicy = getActivePayload<VerifierPolicy>(infra, enterpriseId, "verifier", scopeKey, DEFAULT_VERIFIER_POLICY).payload;
  const modelId = ctx.activeModelPolicy.modelId;

  const search = await searchCandidatePolicies(infra, agent, engines, {
    enterpriseId,
    scopeKey,
    suiteId: compile.suiteId,
    baselineHarness,
    verifierPolicy,
    modelId,
    failureMode: credit.failureModes[0] ?? "bad_citation_evidence",
  });

  let promotion: PromotionOutcome | null = null;
  if (search.best) {
    const costBudget = search.baselineReplay.metrics.cost * 3 + 10;
    const latencyBudget = search.baselineReplay.metrics.latencyMs * 3 + 1000;
    promotion = evaluatePromotion(infra, {
      candidate: search.best.candidate,
      baselineReplay: search.baselineReplay,
      candidateReplay: search.best.replay,
      comparison: search.best.comparison,
      costBudget,
      latencyBudget,
      allowAutoPromote: opts.allowAutoPromote ?? true,
    });
  }

  return { credit, compile, consolidation, skills, search, promotion, promotedScopeKey: scopeKey };
}

export interface SelfImproveOptions<I> {
  args: RunArgs;
  engines: RunEngines;
  autoLearn?: boolean;
  feedback?: FeedbackInput;
  allowAutoPromote?: boolean;
}

export interface SelfImproveResult<O> {
  run: ExecuteResult<O>;
  learning: LearnReport | null;
}

/**
 * Convenience wrapper: build context -> run agent -> persist trajectory -> verify
 * -> (optionally) submit feedback and run the learning loop. Returns output plus
 * learning metadata.
 */
export async function runWithSelfImprovement<I, O>(
  infra: Infra,
  agent: EnterpriseAgent<I, O>,
  input: I,
  options: SelfImproveOptions<I>,
): Promise<SelfImproveResult<O>> {
  const run = await execute(infra, agent, input, options.args, options.engines);
  if (options.feedback) submitFeedback(infra, run.trajectory.id, options.feedback);

  let learning: LearnReport | null = null;
  const shouldLearn = options.autoLearn && (run.trajectory.outcome !== "pass" || !!options.feedback);
  if (shouldLearn) {
    learning = await learnFromRun(infra, agent, options.engines, run.trajectory.id, {
      allowAutoPromote: options.allowAutoPromote,
    });
  }
  return { run, learning };
}
