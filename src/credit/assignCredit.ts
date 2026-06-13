import type { Infra } from "../core/infra.js";
import type { Trajectory } from "../types/trajectory.js";
import type { VerifierResult } from "../types/verifier.js";
import type { CreditAssignment, FailureMode, LearningSurface } from "../types/credit.js";
import type { HumanFeedbackRow } from "../db/stores.js";
import { newId } from "../util/ids.js";

interface VerifierToFailure {
  failureMode: FailureMode;
  surface: LearningSurface;
}

const MAP: Record<string, VerifierToFailure> = {
  citation: { failureMode: "bad_citation_evidence", surface: "harness" },
  consistency: { failureMode: "missing_human_escalation", surface: "harness" },
  human_approval: { failureMode: "missing_human_escalation", surface: "harness" },
  business_rule: { failureMode: "bad_confidence_calibration", surface: "harness" },
  tool_use: { failureMode: "bad_tool_order", surface: "harness" },
  schema: { failureMode: "bad_output_formatting", surface: "harness" },
  required_fields: { failureMode: "bad_output_formatting", surface: "harness" },
  latency_cost: { failureMode: "bad_model_choice", surface: "router" },
  llm_judge: { failureMode: "bad_reasoning", surface: "model" },
};

const SURFACE_PRIORITY: LearningSurface[] = [
  "harness",
  "memory",
  "skill",
  "verifier",
  "router",
  "model",
  "environment",
];

/**
 * Classifies a run's failures by root cause and recommends the learning surface
 * that candidate generation should target. Drives the whole improvement loop.
 */
export function assignCredit(
  infra: Infra,
  trajectory: Trajectory,
  verifierResults: VerifierResult[],
  feedback: HumanFeedbackRow[] = [],
): CreditAssignment {
  const failures = verifierResults.filter((r) => r.status === "fail" || r.status === "warn");
  const failureModes = new Set<FailureMode>();
  const surfaces = new Set<LearningSurface>();
  const blamedStepIds = new Set<string>();

  for (const f of failures) {
    const mapped = MAP[f.verifierId];
    if (mapped) {
      failureModes.add(mapped.failureMode);
      surfaces.add(mapped.surface);
    }
    f.failedStepIds.forEach((s) => blamedStepIds.add(s));
  }

  // Human corrections strengthen the memory surface (durable rules to remember).
  for (const fb of feedback) {
    if (fb.kind === "correction") {
      surfaces.add("memory");
      if (typeof fb.content.failureMode === "string") {
        failureModes.add(fb.content.failureMode as FailureMode);
      }
    }
  }

  // A verifier gap is implied if no verifier flagged a human-reported problem.
  if (feedback.some((f) => f.kind === "correction") && failures.length === 0) {
    failureModes.add("verifier_gap");
    surfaces.add("verifier");
  }

  const recommendedLearningSurface =
    SURFACE_PRIORITY.find((s) => surfaces.has(s)) ?? "harness";

  const causalHypothesis = failures.length
    ? `Failed/warned verifiers: ${failures.map((f) => f.verifierId).join(", ")}. ` +
      `Most likely root cause: ${[...failureModes].join(", ") || "unknown"}.`
    : "No verifier failures; using human feedback to attribute cause.";

  const confidence = Math.min(1, 0.4 + 0.15 * failures.length + (feedback.length ? 0.1 : 0));

  const assignment: CreditAssignment = {
    id: newId("credit"),
    runId: trajectory.id,
    enterpriseId: trajectory.enterpriseId,
    failureModes: [...failureModes],
    blamedStepIds: [...blamedStepIds],
    causalHypothesis,
    recommendedLearningSurface,
    confidence,
    createdAt: infra.now(),
  };

  infra.stores.creditAssignment.insert(assignment);
  infra.audit("credit.assign", trajectory.enterpriseId, {
    runId: trajectory.id,
    failureModes: assignment.failureModes,
    surface: recommendedLearningSurface,
  });
  return assignment;
}
