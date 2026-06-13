import type { CreditAssignment, FailureMode } from "../types/credit.js";
import type { HarnessPatchCandidate } from "../types/learning.js";
import type { HarnessPolicy } from "../types/policy.js";
import { hashId } from "../util/ids.js";

export interface PatchGenArgs {
  enterpriseId: string;
  scopeKey: string;
  runId?: string;
  createdAt: number;
}

/**
 * Derives candidate harness patches from a credit assignment. Patches are
 * NEVER activated here; they are proposals that must pass replay + promotion.
 */
export function generateHarnessPatch(
  credit: CreditAssignment,
  args: PatchGenArgs,
): HarnessPatchCandidate[] {
  const patches: HarnessPatchCandidate[] = [];
  const add = (
    patchType: HarnessPatchCandidate["patchType"],
    change: Partial<HarnessPolicy>,
    expectedImprovement: string,
    risk: HarnessPatchCandidate["risk"],
    evidence: string,
  ): void => {
    patches.push({
      id: hashId("lo_harness", [args.scopeKey, patchType, change]),
      kind: "harness_patch",
      enterpriseId: args.enterpriseId,
      sourceRunId: args.runId,
      scopeKey: args.scopeKey,
      createdAt: args.createdAt,
      patchType,
      change,
      targetScopeKey: args.scopeKey,
      expectedImprovement,
      risk,
      rollbackPlan: "Restore previous harness policy version via policy archive.",
      sourceEvidence: evidence,
    });
  };

  const has = (m: FailureMode): boolean => credit.failureModes.includes(m);

  if (has("bad_citation_evidence")) {
    add(
      "prompt_patch",
      {
        directives: { REQUIRE_CITATIONS: true },
        promptInstructions: ["Attach a verbatim document quote as a citation to every claim."],
      },
      "Citation verifier should pass once every claim is grounded.",
      "low",
      credit.causalHypothesis,
    );
  }
  if (has("missing_human_escalation")) {
    add(
      "escalation_policy_patch",
      {
        directives: { ESCALATE_ON_MISSING_INFO: true },
        escalationPolicy: {
          escalateOnMissingInfo: true,
          escalateOnHighRiskLowConfidence: true,
          confidenceThreshold: 0.8,
        },
      },
      "High-risk tasks with missing info will escalate instead of auto-approving.",
      "low",
      credit.causalHypothesis,
    );
  }
  if (has("bad_tool_order")) {
    add(
      "tool_order_patch",
      { toolOrder: ["read_document"] },
      "Ensure all documents are read before deciding.",
      "low",
      credit.causalHypothesis,
    );
  }
  if (has("bad_reasoning")) {
    add(
      "decomposition_patch",
      { decomposition: "plan_then_execute", retryPolicy: { maxRetries: 1, retryOnVerifierFail: true } },
      "Plan-then-execute with one retry improves reasoning quality.",
      "medium",
      credit.causalHypothesis,
    );
  }
  if (has("bad_output_formatting")) {
    add(
      "prompt_patch",
      { promptInstructions: ["Return output strictly conforming to the required schema."] },
      "Schema/required-field verifiers will pass.",
      "low",
      credit.causalHypothesis,
    );
  }
  if (has("bad_confidence_calibration")) {
    add(
      "verifier_gate_patch",
      { verifierPlacement: "gate" },
      "Gate on verifiers inline to catch low-confidence high-risk decisions.",
      "medium",
      credit.causalHypothesis,
    );
  }

  return patches;
}
