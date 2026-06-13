import type { Artifact, ModelCallRecord, Step, ToolCall } from "../protocol/agent.js";
import type { RuntimeContext } from "./context.js";

/**
 * Universal Trajectory Protocol: framework-independent record of one run.
 * Every trajectory is replayable when tools are mocked/deterministic.
 */
export interface Trajectory {
  id: string;
  enterpriseId: string;
  agentId: string;
  agentVersion: string;
  modelIds: string[];
  taskType: string;

  input: unknown;
  runtimeContext: RuntimeContext;

  plan: string[];
  steps: Step[];
  toolCalls: ToolCall[];
  modelCalls: ModelCallRecord[];
  retrievedContext: unknown[];
  memoryUsed: { id: string; content: string }[];
  skillsUsed: { id: string; name: string }[];

  output: unknown;
  confidence: number;

  cost: number;
  latencyMs: number;

  outcome: "pass" | "fail" | "warn";
  createdAt: number;
}
