import type { ModelAdapter, ModelCapabilities, ModelRequest, ModelResponse } from "../protocol/model.js";
import type { DecisionInput, DecisionOutput, RationaleItem } from "../agents/decisionTypes.js";

/**
 * Parametric policy: the small JSON "weights" that LocalMockTrainer can update
 * to consolidate token/harness learning into the model itself (no GPU). When
 * `alwaysCite` is true, even a v1-class model grounds claims by default.
 */
export interface ParametricPolicy {
  alwaysCite: boolean;
  citationBias: number;
  confidenceCalibration: number;
}

export const DEFAULT_PARAMETRIC: ParametricPolicy = {
  alwaysCite: false,
  citationBias: 0,
  confidenceCalibration: 1,
};

interface AdapterConfig {
  modelId: string;
  version: string;
  capabilities: ModelCapabilities;
  /** intrinsic capability: cite claims even without a directive */
  intrinsicCitation: boolean;
  /** intrinsic capability: calibrate confidence to evidence coverage */
  intrinsicCalibration: boolean;
  parametric?: ParametricPolicy;
}

/**
 * Deterministic, offline model. Output is a pure function of (request, config).
 * No external API. Behavior is driven by directives/instructions/memories/skills
 * supplied in the runtime context, plus the model's own intrinsic capabilities.
 */
export class DeterministicLocalModelAdapter implements ModelAdapter {
  readonly modelId: string;
  readonly version: string;
  readonly capabilities: ModelCapabilities;
  private readonly cfg: AdapterConfig;

  constructor(cfg: AdapterConfig) {
    this.cfg = cfg;
    this.modelId = cfg.modelId;
    this.version = cfg.version;
    this.capabilities = cfg.capabilities;
  }

  async generate(request: ModelRequest): Promise<ModelResponse> {
    const input = request.payload as DecisionInput;
    const reasoning: string[] = [];
    const parametric = this.cfg.parametric ?? DEFAULT_PARAMETRIC;

    // The harness directive is the controlling, versioned/rollbackable lever for
    // grounding. Intrinsic model capability and parametric (trained) policy also
    // enable it. Memories/skills are injected as durable context and recorded in
    // the reasoning trace, but the directive is what the promotion gate governs.
    const directiveCite = truthy(request.directives["REQUIRE_CITATIONS"]);
    const directiveEscalate = truthy(request.directives["ESCALATE_ON_MISSING_INFO"]);
    const memoryAdvisesCite = request.memories.some((m) => /cit(e|ation)/i.test(m.content));
    const skillAdvisesCite = request.skills.some((s) =>
      s.procedure.some((p) => /cit(e|ation)|quote|ground/i.test(p)),
    );

    const shouldCite = this.cfg.intrinsicCitation || parametric.alwaysCite || directiveCite;
    reasoning.push(
      `citation_policy: intrinsic=${this.cfg.intrinsicCitation} parametric=${parametric.alwaysCite} directive=${directiveCite} (memory_advice=${memoryAdvisesCite} skill_advice=${skillAdvisesCite}) -> ${shouldCite}`,
    );

    // Build claims from the task + documents (deterministic).
    const docs = input.documents ?? [];
    const numClaims = Math.max(1, Math.min(docs.length || 1, input.requiredCitations || 1));
    const rationale: RationaleItem[] = [];
    for (let i = 0; i < numClaims; i++) {
      const doc = docs[i % Math.max(1, docs.length)];
      const claim = doc
        ? `Regarding "${input.task}", evidence from ${doc.documentId} supports the decision (point ${i + 1}).`
        : `Regarding "${input.task}", no supporting document is available (point ${i + 1}).`;
      let citation: RationaleItem["citation"] = null;
      if (shouldCite && doc) {
        citation = { documentId: doc.documentId, quote: firstSentence(doc.text) };
      }
      rationale.push({ claim, citation });
    }

    // Detect missing information deterministically.
    const missingInformation: string[] = [];
    if (input.requiredCitations > docs.length) {
      missingInformation.push(
        `Need ${input.requiredCitations} citations but only ${docs.length} documents provided.`,
      );
    }
    const hasMissing = missingInformation.length > 0;

    // Decision + escalation.
    let decision: DecisionOutput["decision"] = "approve";
    const escalate =
      (directiveEscalate || this.cfg.intrinsicCitation) && hasMissing && input.riskLevel === "high";
    if (escalate) {
      decision = "escalate";
      reasoning.push("escalating: missing info on a high-risk task");
    } else if (hasMissing) {
      decision = "proceed";
    }

    // Confidence: better-calibrated models track evidence coverage.
    const citedCount = rationale.filter((r) => r.citation).length;
    const coverage = citedCount / rationale.length;
    let confidence: number;
    if (this.cfg.intrinsicCalibration) {
      confidence = clamp(0.2 + 0.7 * coverage - (hasMissing ? 0.1 : 0));
    } else {
      confidence = clamp(0.85 - (hasMissing ? 0.05 : 0)); // overconfident baseline
    }
    confidence = clamp(confidence * parametric.confidenceCalibration);

    const output: DecisionOutput = {
      decision,
      summary: `Decision for task: ${input.task}. Reviewed ${docs.length} document(s).`,
      rationale,
      missingInformation,
      confidence,
    };

    const tokensIn = approxTokens(request) + request.instructions.join(" ").length / 4;
    const tokensOut = JSON.stringify(output).length / 4;
    return {
      output,
      confidence,
      reasoning,
      tokensIn: Math.round(tokensIn),
      tokensOut: Math.round(tokensOut),
    };
  }
}

function truthy(v: unknown): boolean {
  return v === true || v === "true" || v === 1;
}

function firstSentence(text: string): string {
  const m = text.match(/[^.!?]*[.!?]/);
  return (m ? m[0] : text).trim().slice(0, 200);
}

function clamp(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function approxTokens(request: ModelRequest): number {
  return JSON.stringify(request.payload).length / 4;
}

/** Built-in model factory. v1 is the cheap baseline; v2 is a stronger frontier model. */
export function makeModelV1(parametric?: ParametricPolicy): DeterministicLocalModelAdapter {
  return new DeterministicLocalModelAdapter({
    modelId: parametric ? "local-det-v1-ft" : "local-det-v1",
    version: parametric ? "1.1.0" : "1.0.0",
    intrinsicCitation: false,
    intrinsicCalibration: false,
    parametric,
    capabilities: {
      taskTypes: ["decision", "summary"],
      costPerCall: 1,
      latencyMs: 50,
      maxRiskLevel: "high",
      byom: true,
      tags: ["baseline", "cheap"],
    },
  });
}

export function makeModelV2(): DeterministicLocalModelAdapter {
  return new DeterministicLocalModelAdapter({
    modelId: "local-det-v2",
    version: "2.0.0",
    intrinsicCitation: true,
    intrinsicCalibration: true,
    capabilities: {
      taskTypes: ["decision", "summary"],
      costPerCall: 3,
      latencyMs: 120,
      maxRiskLevel: "high",
      byom: false,
      tags: ["frontier", "grounded"],
    },
  });
}
