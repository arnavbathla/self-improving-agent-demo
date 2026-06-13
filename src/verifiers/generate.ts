import type { CreditAssignment } from "../types/credit.js";
import type { VerifierCandidate } from "../types/learning.js";
import type { Verifier } from "../types/verifier.js";
import type { DecisionInput, DecisionOutput } from "../agents/decisionTypes.js";
import { hashId } from "../util/ids.js";

export interface VerifierGenArgs {
  enterpriseId: string;
  scopeKey: string;
  runId?: string;
  createdAt: number;
}

/**
 * Proposes new verifier candidates from observed failures. Verifiers are
 * learning objects too: new ones must be evaluated on replay before activation.
 */
export function generateVerifierCandidates(
  credit: CreditAssignment,
  args: VerifierGenArgs,
): VerifierCandidate[] {
  const out: VerifierCandidate[] = [];

  if (credit.failureModes.includes("bad_citation_evidence")) {
    out.push({
      id: hashId("lo_verifier", [args.scopeKey, "every_claim_cited"]),
      kind: "verifier",
      enterpriseId: args.enterpriseId,
      sourceRunId: args.runId,
      scopeKey: args.scopeKey,
      createdAt: args.createdAt,
      name: "every_claim_cited",
      rule: "Every rationale item must have a non-null, grounded citation.",
      spec: { type: "every_claim_cited" },
      positiveExamples: [{ rationale: [{ claim: "x", citation: { documentId: "d1", quote: "q" } }] }],
      negativeExamples: [{ rationale: [{ claim: "x", citation: null }] }],
    });
  }
  if (credit.failureModes.includes("missing_human_escalation")) {
    out.push({
      id: hashId("lo_verifier", [args.scopeKey, "escalate_high_risk_missing"]),
      kind: "verifier",
      enterpriseId: args.enterpriseId,
      sourceRunId: args.runId,
      scopeKey: args.scopeKey,
      createdAt: args.createdAt,
      name: "escalate_high_risk_missing",
      rule: "High-risk tasks with missing information must be escalated.",
      spec: { type: "escalate_high_risk_missing" },
      positiveExamples: [{ riskLevel: "high", missingInformation: ["x"], decision: "escalate" }],
      negativeExamples: [{ riskLevel: "high", missingInformation: ["x"], decision: "approve" }],
    });
  }
  return out;
}

/** Materializes a runnable Verifier from a generated candidate's spec. */
export function materializeVerifier(candidate: VerifierCandidate): Verifier {
  const type = (candidate.spec as { type: string }).type;
  return {
    id: `gen_${candidate.name}`,
    name: candidate.name,
    mandatory: false,
    run(ctx) {
      const input = ctx.input as DecisionInput;
      const output = ctx.output as DecisionOutput;
      let pass = true;
      let explanation = candidate.rule;
      if (type === "every_claim_cited") {
        pass = output.rationale.length > 0 && output.rationale.every((r) => r.citation !== null);
        explanation = pass ? "Every claim cited." : "Some claims missing citations.";
      } else if (type === "escalate_high_risk_missing") {
        const risky = input.riskLevel === "high" && output.missingInformation.length > 0;
        pass = !risky || output.decision === "escalate";
        explanation = pass ? "Escalation rule satisfied." : "High-risk + missing info not escalated.";
      }
      const score = pass ? 1 : 0;
      return {
        verifierId: `gen_${candidate.name}`,
        status: pass ? "pass" : "fail",
        score,
        severity: pass ? "low" : "high",
        explanation,
        evidence: [],
        failedStepIds: [],
        suggestedFixes: pass ? [] : [candidate.rule],
        rewardSignal: pass ? 1 : -1,
      };
    },
  };
}
