export type FailureMode =
  | "bad_input_understanding"
  | "missing_context"
  | "bad_memory_retrieval"
  | "bad_tool_choice"
  | "bad_tool_order"
  | "bad_model_choice"
  | "bad_prompt_harness"
  | "bad_reasoning"
  | "bad_citation_evidence"
  | "bad_output_formatting"
  | "bad_confidence_calibration"
  | "missing_human_escalation"
  | "verifier_gap"
  | "environment_gap";

export type LearningSurface =
  | "memory"
  | "skill"
  | "harness"
  | "verifier"
  | "router"
  | "model"
  | "environment";

export interface CreditAssignment {
  id: string;
  runId: string;
  enterpriseId: string;
  failureModes: FailureMode[];
  blamedStepIds: string[];
  causalHypothesis: string;
  recommendedLearningSurface: LearningSurface;
  confidence: number;
  createdAt: number;
}
