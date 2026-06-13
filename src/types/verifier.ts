import type { RuntimeContext } from "./context.js";
import type { Trajectory } from "./trajectory.js";

export type VerifierStatus = "pass" | "fail" | "warn" | "error";

export interface VerifierResult {
  verifierId: string;
  status: VerifierStatus;
  /** normalized 0..1 score */
  score: number;
  severity: "low" | "medium" | "high";
  explanation: string;
  evidence: unknown[];
  failedStepIds: string[];
  suggestedFixes: string[];
  /** reward signal in [-1, 1]; positive = good */
  rewardSignal: number;
}

export interface VerifierContext<Input = unknown, Output = unknown> {
  input: Input;
  output: Output;
  trajectory: Trajectory;
  runtimeContext: RuntimeContext;
}

export interface Verifier {
  readonly id: string;
  readonly name: string;
  readonly mandatory: boolean;
  run(ctx: VerifierContext): VerifierResult | Promise<VerifierResult>;
}

export interface RewardSignal {
  id: string;
  trajectoryId: string;
  source: string;
  value: number;
  createdAt: number;
}
