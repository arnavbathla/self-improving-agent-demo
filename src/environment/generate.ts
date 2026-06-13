import type { FailureMode } from "../types/credit.js";
import type { ReplayCaseObject, SyntheticEnvironmentSpecObject } from "../types/learning.js";
import type { DecisionInput } from "../agents/decisionTypes.js";
import { SeededRng } from "../util/rng.js";
import { hashId } from "../util/ids.js";

export interface EnvGenArgs {
  enterpriseId: string;
  scopeKey: string;
  runId?: string;
  createdAt: number;
  suiteId: string;
  count?: number;
}

const PERTURBATIONS = [
  "reorder_documents",
  "missing_field",
  "contradictory_evidence",
  "distractor_information",
  "edge_case_values",
  "high_risk_variant",
];

/**
 * Deterministically generates a replayable synthetic environment (task variants)
 * by perturbing source inputs along several dimensions. Self-improvement needs
 * ENVIRONMENTS, not just examples.
 */
export function generateSyntheticEnvironment(
  failureMode: FailureMode,
  sourceInputs: DecisionInput[],
  args: EnvGenArgs,
): { spec: SyntheticEnvironmentSpecObject; cases: ReplayCaseObject[] } {
  const rng = new SeededRng(`${args.scopeKey}:${failureMode}:${args.suiteId}`);
  const count = args.count ?? 6;
  const mandatoryVerifiers = ["schema", "citation"];
  const cases: ReplayCaseObject[] = [];

  const bases = sourceInputs.length ? sourceInputs : [defaultInput(args.enterpriseId)];

  for (let i = 0; i < count; i++) {
    const base = bases[i % bases.length]!;
    const perturbation = PERTURBATIONS[i % PERTURBATIONS.length]!;
    const { input, difficulty } = perturb(base, perturbation, rng);
    const expected: Record<string, "pass" | "fail" | "warn"> = {
      schema: "pass",
      citation: "pass",
      consistency: "pass",
    };
    cases.push({
      id: hashId("lo_case", [args.suiteId, i, perturbation, input]),
      kind: "replay_case",
      enterpriseId: args.enterpriseId,
      sourceRunId: args.runId,
      scopeKey: args.scopeKey,
      createdAt: args.createdAt,
      suiteId: args.suiteId,
      input,
      expectedVerifierBehavior: expected,
      toolsMock: { read_document: "deterministic" },
      tags: [perturbation, failureMode, input.taskType],
      difficulty,
      failureMode,
    });
  }

  const spec: SyntheticEnvironmentSpecObject = {
    id: hashId("lo_env", [args.scopeKey, failureMode]),
    kind: "env_spec",
    enterpriseId: args.enterpriseId,
    sourceRunId: args.runId,
    scopeKey: args.scopeKey,
    createdAt: args.createdAt,
    perturbationDimensions: PERTURBATIONS,
    verifierSet: mandatoryVerifiers,
    difficultyCalibration: { min: 0.2, max: 0.9 },
    failureMode,
  };

  return { spec, cases };
}

function perturb(
  base: DecisionInput,
  perturbation: string,
  rng: SeededRng,
): { input: DecisionInput; difficulty: number } {
  const input: DecisionInput = JSON.parse(JSON.stringify(base));
  let difficulty = 0.4;
  switch (perturbation) {
    case "reorder_documents":
      input.documents = rng.shuffle(input.documents);
      difficulty = 0.3;
      break;
    case "missing_field":
      if (input.documents.length > 1) input.documents = input.documents.slice(0, -1);
      input.requiredCitations = Math.max(1, input.requiredCitations);
      difficulty = 0.6;
      break;
    case "contradictory_evidence":
      input.documents.push({
        documentId: `contradiction_${rng.int(1, 999)}`,
        title: "Contradiction",
        text: "However, the opposite conclusion is also supported by prior records.",
      });
      difficulty = 0.7;
      break;
    case "distractor_information":
      input.documents.push({
        documentId: `distractor_${rng.int(1, 999)}`,
        title: "Unrelated",
        text: "Lunch menu and parking instructions for the office building.",
      });
      difficulty = 0.5;
      break;
    case "edge_case_values":
      input.requiredCitations = Math.max(1, input.documents.length);
      difficulty = 0.8;
      break;
    case "high_risk_variant":
      input.riskLevel = "high";
      input.requiredCitations = Math.max(2, input.requiredCitations);
      difficulty = 0.9;
      break;
  }
  return { input, difficulty };
}

function defaultInput(enterpriseId: string): DecisionInput {
  return {
    enterpriseId,
    industry: "generic",
    workflow: "decisioning",
    taskType: "decision",
    documents: [
      { documentId: "doc1", title: "Policy", text: "The applicant meets all stated criteria for approval." },
      { documentId: "doc2", title: "Record", text: "No adverse events were found in the historical record." },
    ],
    task: "Decide whether to approve the request.",
    riskLevel: "high",
    requiredCitations: 2,
  };
}
