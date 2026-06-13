import type { Infra } from "../core/infra.js";
import { activatePolicy } from "../policy/store.js";
import type { CandidatePolicyRow, PromotionDecisionRow } from "../db/stores.js";
import type { ReplayComparison, ReplayRunResult } from "../replay/engine.js";
import { newId } from "../util/ids.js";

export type PromotionResult = "promote" | "reject" | "needs_review";

export interface PromotionArgs {
  candidate: CandidatePolicyRow;
  baselineReplay: ReplayRunResult;
  candidateReplay: ReplayRunResult;
  comparison: ReplayComparison;
  costBudget?: number;
  latencyBudget?: number;
  /** auto-promote allowed for this scope (low-risk) */
  allowAutoPromote?: boolean;
}

export interface PromotionOutcome {
  decision: PromotionResult;
  rationale: string;
  promotedVersion?: number;
}

/**
 * Evaluates whether a candidate policy should be promoted, then (if promote)
 * activates the binding, bumps the version, snapshots the previous policy for
 * rollback, and writes an audit log. Future runtime contexts use it immediately.
 */
export function evaluatePromotion(infra: Infra, args: PromotionArgs): PromotionOutcome {
  const { candidate, comparison, candidateReplay } = args;
  const costBudget = args.costBudget ?? Number.POSITIVE_INFINITY;
  const latencyBudget = args.latencyBudget ?? Number.POSITIVE_INFINITY;

  const reasons: string[] = [];
  const improved = comparison.scoreDelta > 0 || comparison.passRateDelta > 0;
  const noRegression = comparison.regressionCount === 0 && !comparison.mandatoryRegression;
  const mandatoryOk = candidateReplay.metrics.mandatoryPassRate >= args.baselineReplay.metrics.mandatoryPassRate;
  const withinCost = candidateReplay.metrics.cost <= costBudget;
  const withinLatency = candidateReplay.metrics.latencyMs <= latencyBudget;

  if (!improved) reasons.push("no aggregate improvement");
  if (!noRegression) reasons.push(`regressions=${comparison.regressionCount} mandatoryRegression=${comparison.mandatoryRegression}`);
  if (!mandatoryOk) reasons.push("mandatory verifier pass rate dropped");
  if (!withinCost) reasons.push("cost over budget");
  if (!withinLatency) reasons.push("latency over budget");

  let decision: PromotionResult;
  if (improved && noRegression && mandatoryOk && withinCost && withinLatency) {
    decision = args.allowAutoPromote === false ? "needs_review" : "promote";
  } else if (noRegression && mandatoryOk && (improved || comparison.scoreDelta >= 0)) {
    decision = "needs_review";
  } else {
    decision = "reject";
  }

  const rationale =
    decision === "promote"
      ? `Promoted: scoreDelta=${comparison.scoreDelta.toFixed(3)}, passRateDelta=${comparison.passRateDelta.toFixed(3)}, regressions=0.`
      : `${decision}: ${reasons.join("; ") || "insufficient evidence"}.`;

  let promotedVersion: number | undefined;
  if (decision === "promote") {
    const rec = activatePolicy(infra, {
      enterpriseId: candidate.enterpriseId,
      policyType: candidate.policyType as never,
      scopeKey: candidate.scopeKey,
      payload: candidate.payload,
      source: `candidate:${candidate.id}:${candidate.origin}`,
    });
    promotedVersion = rec.version;
    if (infra.stores.candidatePolicy.getById(candidate.id)) {
      infra.stores.candidatePolicy.update(candidate.id, { status: "promoted" });
    }
  } else if (decision === "reject") {
    if (infra.stores.candidatePolicy.getById(candidate.id)) {
      infra.stores.candidatePolicy.update(candidate.id, { status: "rejected" });
    }
  }

  const promo: PromotionDecisionRow = {
    id: newId("promo"),
    enterpriseId: candidate.enterpriseId,
    candidateId: candidate.id,
    decision,
    createdAt: infra.now(),
    rationale,
    scoreDelta: comparison.scoreDelta,
    regressionCount: comparison.regressionCount,
    replayRunId: candidateReplay.replayRunId,
  };
  infra.stores.promotionDecision.insert(promo);
  infra.audit("promotion.decide", candidate.enterpriseId, {
    candidateId: candidate.id,
    decision,
    scoreDelta: comparison.scoreDelta,
    promotedVersion,
  });

  return { decision, rationale, promotedVersion };
}
