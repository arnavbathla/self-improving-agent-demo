/**
 * Model Adapter Protocol.
 *
 * Foundation models are swappable POLICIES behind this interface. The core
 * infrastructure never depends on any specific model or external API.
 */

export interface ModelCapabilities {
  /** task types this model is allowed/known to handle */
  taskTypes: string[];
  /** relative cost per call (arbitrary units, lower is cheaper) */
  costPerCall: number;
  /** typical latency in ms */
  latencyMs: number;
  /** risk levels this model is approved for */
  maxRiskLevel: RiskLevel;
  /** whether the model runs on enterprise-controlled infra (BYOM) */
  byom: boolean;
  /** free-form skill tags */
  tags?: string[];
}

export type RiskLevel = "low" | "medium" | "high";

export interface ModelRequest {
  /** structured instruction set assembled from the runtime context */
  instructions: string[];
  /** flags toggled by harness/memory policies, e.g. REQUIRE_CITATIONS */
  directives: Record<string, boolean | string | number>;
  /** the raw task payload (agent input) */
  payload: unknown;
  /** active memories injected as context */
  memories: { id: string; content: string }[];
  /** active skills injected as context */
  skills: { id: string; name: string; procedure: string[] }[];
}

export interface ModelResponse {
  /** model output payload */
  output: unknown;
  /** model-reported confidence 0..1 */
  confidence: number;
  /** opaque reasoning trace (deterministic) */
  reasoning: string[];
  tokensIn: number;
  tokensOut: number;
}

export interface ModelAdapter {
  readonly modelId: string;
  readonly version: string;
  readonly capabilities: ModelCapabilities;
  /** Deterministic for local adapters: output is a pure function of the request. */
  generate(request: ModelRequest): Promise<ModelResponse>;
}
