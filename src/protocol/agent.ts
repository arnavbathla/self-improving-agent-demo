import type { z } from "zod";
import type { RuntimeContext } from "../types/context.js";

export type StepType =
  | "plan"
  | "retrieve"
  | "tool_call"
  | "model_call"
  | "memory_use"
  | "skill_use"
  | "verifier_use"
  | "decision"
  | "escalation"
  | "other";

export type StepStatus = "ok" | "error" | "skipped";

export interface Step {
  stepId: string;
  type: StepType;
  input: unknown;
  output: unknown;
  status: StepStatus;
  startedAt: number;
  endedAt: number;
  metadata?: Record<string, unknown>;
}

export interface ToolCall {
  toolCallId: string;
  tool: string;
  input: unknown;
  output: unknown;
  status: StepStatus;
  latencyMs: number;
}

export interface ModelCallRecord {
  modelCallId: string;
  modelId: string;
  modelVersion: string;
  request: unknown;
  response: unknown;
  tokensIn: number;
  tokensOut: number;
  cost: number;
  latencyMs: number;
}

export interface Artifact {
  artifactId: string;
  kind: string;
  value: unknown;
}

export interface AgentRunResult<Output> {
  output: Output;
  steps: Step[];
  toolCalls: ToolCall[];
  modelCalls: ModelCallRecord[];
  artifacts: Artifact[];
  confidence: number;
  metadata: Record<string, unknown>;
}

/**
 * Agent Adapter Protocol.
 *
 * Any enterprise agent, in any industry, on any model, implements this to be
 * wrapped by the self-improvement substrate. The agent MUST consult the
 * injected RuntimeContext so promoted policies change its behavior.
 */
export interface EnterpriseAgent<Input, Output> {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly industry: string;
  readonly workflow: string;
  readonly taskTypes: string[];
  readonly inputSchema: z.ZodType<Input>;
  readonly outputSchema: z.ZodType<Output>;
  run(input: Input, runtimeContext: RuntimeContext): Promise<AgentRunResult<Output>>;
}
