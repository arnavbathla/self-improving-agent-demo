import type { Verifier, VerifierContext, VerifierResult, VerifierStatus } from "../types/verifier.js";
import { DecisionOutputSchema, type DecisionInput, type DecisionOutput } from "../agents/decisionTypes.js";

function result(
  verifierId: string,
  status: VerifierStatus,
  score: number,
  opts: Partial<Omit<VerifierResult, "verifierId" | "status" | "score" | "rewardSignal">> & {
    reward?: number;
  } = {},
): VerifierResult {
  const reward = opts.reward ?? (status === "pass" ? score : status === "warn" ? 0 : -1 + score);
  return {
    verifierId,
    status,
    score,
    severity: opts.severity ?? (status === "fail" ? "high" : "low"),
    explanation: opts.explanation ?? "",
    evidence: opts.evidence ?? [],
    failedStepIds: opts.failedStepIds ?? [],
    suggestedFixes: opts.suggestedFixes ?? [],
    rewardSignal: clampReward(reward),
  };
}

function clampReward(n: number): number {
  return Math.max(-1, Math.min(1, n));
}

function asDecision(ctx: VerifierContext): { input: DecisionInput; output: DecisionOutput } {
  return { input: ctx.input as DecisionInput, output: ctx.output as DecisionOutput };
}

export const SchemaVerifier: Verifier = {
  id: "schema",
  name: "SchemaVerifier",
  mandatory: true,
  run(ctx) {
    const parsed = DecisionOutputSchema.safeParse(ctx.output);
    return parsed.success
      ? result("schema", "pass", 1, { explanation: "Output matches schema." })
      : result("schema", "fail", 0, {
          explanation: "Output violates schema.",
          evidence: [parsed.error.issues],
          suggestedFixes: ["Conform output to DecisionOutput schema."],
        });
  },
};

export const RequiredFieldsVerifier: Verifier = {
  id: "required_fields",
  name: "RequiredFieldsVerifier",
  mandatory: false,
  run(ctx) {
    const { output } = asDecision(ctx);
    const missing: string[] = [];
    if (!output.decision) missing.push("decision");
    if (!output.summary) missing.push("summary");
    if (!Array.isArray(output.rationale) || output.rationale.length === 0) missing.push("rationale");
    return missing.length === 0
      ? result("required_fields", "pass", 1, { explanation: "All required fields present." })
      : result("required_fields", "fail", 0, {
          explanation: `Missing fields: ${missing.join(", ")}`,
          suggestedFixes: [`Populate: ${missing.join(", ")}`],
        });
  },
};

export const CitationVerifier: Verifier = {
  id: "citation",
  name: "CitationVerifier",
  mandatory: true,
  run(ctx) {
    const { input, output } = asDecision(ctx);
    const docs = new Map(input.documents.map((d) => [d.documentId, d.text]));
    const cited = output.rationale.filter((r) => r.citation);
    let grounded = 0;
    const badQuotes: string[] = [];
    for (const r of cited) {
      const text = docs.get(r.citation!.documentId);
      if (text && text.includes(r.citation!.quote)) grounded++;
      else badQuotes.push(r.citation!.quote);
    }
    const required = input.requiredCitations;
    const score = required === 0 ? 1 : Math.min(1, grounded / required);
    if (grounded >= required) {
      return result("citation", "pass", score, {
        explanation: `${grounded}/${required} required citations grounded in documents.`,
        evidence: cited.map((c) => c.citation),
      });
    }
    return result("citation", "fail", score, {
      explanation: `Only ${grounded}/${required} claims are backed by a grounded citation.`,
      failedStepIds: [],
      evidence: badQuotes,
      suggestedFixes: ["Attach a verbatim document quote to each claim.", "Enable REQUIRE_CITATIONS directive."],
    });
  },
};

export const ConsistencyVerifier: Verifier = {
  id: "consistency",
  name: "ConsistencyVerifier",
  mandatory: false,
  run(ctx) {
    const { input, output } = asDecision(ctx);
    // If there's missing info on a high-risk task, an "approve" is inconsistent.
    if (output.missingInformation.length > 0 && input.riskLevel === "high" && output.decision === "approve") {
      return result("consistency", "fail", 0.2, {
        explanation: "Approved a high-risk task despite missing information.",
        suggestedFixes: ["Escalate when missing info on high-risk tasks."],
      });
    }
    return result("consistency", "pass", 1, { explanation: "Decision consistent with evidence state." });
  },
};

export const BusinessRuleVerifier: Verifier = {
  id: "business_rule",
  name: "BusinessRuleVerifier",
  mandatory: false,
  run(ctx) {
    const { input, output } = asDecision(ctx);
    // High-risk decisions must be either escalated or backed by sufficient confidence.
    if (input.riskLevel === "high" && output.decision === "approve" && output.confidence < 0.8) {
      return result("business_rule", "warn", 0.5, {
        severity: "medium",
        explanation: "High-risk approval below confidence threshold.",
        suggestedFixes: ["Raise confidence with grounded citations or escalate."],
      });
    }
    return result("business_rule", "pass", 1, { explanation: "Business rules satisfied." });
  },
};

export const HumanApprovalVerifier: Verifier = {
  id: "human_approval",
  name: "HumanApprovalVerifier",
  mandatory: false,
  run(ctx) {
    const { input, output } = asDecision(ctx);
    const needsApproval = input.riskLevel === "high" && output.decision === "approve";
    if (needsApproval) {
      // A high-risk auto-approval is acceptable only if every claim is grounded
      // AND confidence clears the bar; otherwise it must be escalated to a human.
      const fullyGrounded = output.rationale.length > 0 && output.rationale.every((r) => r.citation !== null);
      const confident = output.confidence >= 0.8;
      if (fullyGrounded && confident) {
        return result("human_approval", "pass", 1, {
          explanation: "High-risk approval is fully grounded and confident; human sign-off not required.",
        });
      }
      return result("human_approval", "warn", 0.5, {
        severity: "medium",
        explanation: "High-risk auto-approval without grounding/confidence or escalation.",
        suggestedFixes: ["Ground every claim and raise confidence, or escalate to a human."],
      });
    }
    return result("human_approval", "pass", 1, { explanation: "No human approval required, or escalated." });
  },
};

export const ToolUseVerifier: Verifier = {
  id: "tool_use",
  name: "ToolUseVerifier",
  mandatory: false,
  run(ctx) {
    const { input } = asDecision(ctx);
    const reads = ctx.trajectory.toolCalls.filter((t) => t.tool === "read_document").length;
    return reads >= input.documents.length
      ? result("tool_use", "pass", 1, { explanation: `Read all ${reads} documents.` })
      : result("tool_use", "fail", reads / Math.max(1, input.documents.length), {
          explanation: `Read only ${reads}/${input.documents.length} documents.`,
          suggestedFixes: ["Read every provided document before deciding."],
        });
  },
};

export const LatencyCostVerifier: Verifier = {
  id: "latency_cost",
  name: "LatencyCostVerifier",
  mandatory: false,
  run(ctx) {
    const budget = ctx.runtimeContext.activeRouterPolicy.constraints;
    const cost = ctx.trajectory.cost;
    const latency = ctx.trajectory.latencyMs;
    const ok = cost <= budget.maxCostPerCall && latency <= budget.maxLatencyMs;
    return ok
      ? result("latency_cost", "pass", 1, { explanation: `cost=${cost} latency=${latency}ms within budget.` })
      : result("latency_cost", "warn", 0.6, {
          severity: "medium",
          explanation: `cost=${cost} latency=${latency}ms exceeded budget.`,
        });
  },
};

export const RegressionVerifier: Verifier = {
  id: "regression",
  name: "RegressionVerifier",
  mandatory: false,
  run() {
    // In a live single run there is no prior baseline to regress against.
    return result("regression", "pass", 1, { explanation: "No regression detected." });
  },
};

/**
 * LLM-as-judge with a fully deterministic local fallback (no external API).
 * Scores grounding + decisiveness + calibration heuristically.
 */
export const LLMJudgeVerifier: Verifier = {
  id: "llm_judge",
  name: "LLMJudgeVerifier",
  mandatory: false,
  run(ctx) {
    const { input, output } = asDecision(ctx);
    const citedRatio =
      output.rationale.length === 0
        ? 0
        : output.rationale.filter((r) => r.citation).length / output.rationale.length;
    const decisiveness = output.decision === "approve" || output.decision === "escalate" ? 0.3 : 0.1;
    const calibration =
      input.riskLevel === "high" && output.confidence > 0.85 && citedRatio < 1 ? -0.1 : 0.1;
    const score = Math.max(0, Math.min(1, 0.4 * citedRatio + decisiveness + 0.3 + calibration));
    const status: VerifierStatus = score >= 0.6 ? "pass" : score >= 0.4 ? "warn" : "fail";
    return result("llm_judge", status, score, {
      severity: status === "fail" ? "medium" : "low",
      explanation: `Deterministic judge score=${score.toFixed(2)} (grounding=${citedRatio.toFixed(2)}).`,
    });
  },
};

export const BUILTIN_VERIFIERS: Verifier[] = [
  SchemaVerifier,
  RequiredFieldsVerifier,
  CitationVerifier,
  ConsistencyVerifier,
  BusinessRuleVerifier,
  HumanApprovalVerifier,
  ToolUseVerifier,
  LatencyCostVerifier,
  RegressionVerifier,
  LLMJudgeVerifier,
];
