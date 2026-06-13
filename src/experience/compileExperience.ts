import type { Infra } from "../core/infra.js";
import { policyScopeKey } from "../types/scope.js";
import { hashId } from "../util/ids.js";
import { redactionService } from "../security/redaction.js";
import { generateHarnessPatch } from "../harness/generatePatch.js";
import { generateVerifierCandidates } from "../verifiers/generate.js";
import { generateSyntheticEnvironment } from "../environment/generate.js";
import type {
  LearningObject,
  MemoryCandidate,
  SkillCandidate,
  PreferencePair,
  RLTransition,
  RoutingSignalObject,
  TrainingExample,
} from "../types/learning.js";
import type { Trajectory } from "../types/trajectory.js";
import type { DecisionInput, DecisionOutput } from "../agents/decisionTypes.js";

export interface CompileResult {
  learningObjects: LearningObject[];
  suiteId: string;
  byKind: Record<string, number>;
}

/**
 * Reads a run's trajectory + verifiers + feedback + credit assignment and
 * compiles durable learning objects. Idempotent: all ids are content-addressed
 * so re-running produces no duplicates.
 */
export function compileExperience(infra: Infra, runId: string): CompileResult {
  const trajectory = infra.stores.trajectory.getById(runId);
  if (!trajectory) throw new Error(`trajectory not found: ${runId}`);
  const enterpriseId = trajectory.enterpriseId;
  const verifierResults = infra.stores.verifierResult.where({
    enterprise_id: enterpriseId,
    trajectory_id: runId,
  });
  const credit = infra.stores.creditAssignment.where({
    enterprise_id: enterpriseId,
    run_id: runId,
  })[0];
  const feedback = infra.stores.humanFeedback.where({
    enterprise_id: enterpriseId,
    trajectory_id: runId,
  });
  if (!credit) throw new Error(`credit assignment not found for run ${runId}`);

  const ctx = trajectory.runtimeContext;
  const scopeKey = policyScopeKey({
    enterpriseId,
    agentId: trajectory.agentId,
    workflow: ctx.workflow,
    taskType: ctx.taskType,
  });
  const createdAt = infra.now();
  const input = trajectory.input as DecisionInput;
  const output = trajectory.output as DecisionOutput;
  const improved = synthesizeImprovedOutput(input, output);
  const aggregate =
    infra.stores.rewardSignal.where({
      enterprise_id: enterpriseId,
      trajectory_id: runId,
      source: "aggregate",
    })[0]?.value ?? 0;

  const objects: LearningObject[] = [];

  // 1. Memory candidate (durable rule).
  const memory: MemoryCandidate = {
    id: hashId("lo_mem", [scopeKey, "citation_escalation_rule"]),
    kind: "memory",
    enterpriseId,
    sourceRunId: runId,
    scopeKey,
    createdAt,
    memoryType: "rule",
    content:
      "For high-risk decisions, attach a verbatim citation to every claim and escalate when required information is missing.",
    provenance: { runId, evidence: credit.causalHypothesis },
  };
  objects.push(memory);

  // 2. Skill candidate (reusable procedure).
  const skill: SkillCandidate = {
    id: hashId("lo_skill", [scopeKey, "grounded-escalating-decision"]),
    kind: "skill",
    enterpriseId,
    sourceRunId: runId,
    scopeKey,
    createdAt,
    name: "grounded-escalating-decision",
    inputContract: "DecisionInput with documents and requiredCitations",
    outputContract: "DecisionOutput with grounded citations and escalation",
    procedure: [
      "Read every provided document.",
      "For each claim, attach a verbatim quote citation from a document.",
      "If required information is missing on a high-risk task, escalate.",
      "Calibrate confidence to citation coverage.",
    ],
    requiredTools: ["read_document"],
    requiredVerifiers: ["citation", "consistency"],
    failureModes: credit.failureModes,
    examples: [{ input: redactionService.redact(input), output: improved }],
  };
  objects.push(skill);

  // 3. Harness patches.
  const patches = generateHarnessPatch(credit, { enterpriseId, scopeKey, runId, createdAt });
  objects.push(...patches);

  // 4. Verifier candidates.
  const verifierCandidates = generateVerifierCandidates(credit, { enterpriseId, scopeKey, runId, createdAt });
  objects.push(...verifierCandidates);

  // 5 + 6. Synthetic environment + replay cases.
  const failureMode = credit.failureModes[0] ?? "bad_citation_evidence";
  const suiteId = hashId("suite", [scopeKey, failureMode]);
  const { spec, cases } = generateSyntheticEnvironment(failureMode, [input], {
    enterpriseId,
    scopeKey,
    runId,
    createdAt,
    suiteId,
  });
  objects.push(spec, ...cases);

  // 7. Preference pair (rejected = original, chosen = improved).
  const pref: PreferencePair = {
    id: hashId("lo_pref", [scopeKey, runId]),
    kind: "preference_pair",
    enterpriseId,
    sourceRunId: runId,
    scopeKey,
    createdAt,
    prompt: redactionService.redact({ task: input.task, documents: input.documents }),
    rejected: output,
    chosen: improved,
  };
  objects.push(pref);

  // 8. RL transition.
  const rl: RLTransition = {
    id: hashId("lo_rl", [scopeKey, runId]),
    kind: "rl_transition",
    enterpriseId,
    sourceRunId: runId,
    scopeKey,
    createdAt,
    state: { taskType: input.taskType, riskLevel: input.riskLevel, docs: input.documents.length },
    action: { decision: output.decision, cited: output.rationale.filter((r) => r.citation).length },
    reward: aggregate,
    nextState: { decision: improved.decision, cited: improved.rationale.length },
    done: true,
    meta: { failureModes: credit.failureModes },
  };
  objects.push(rl);

  // 9. Routing signal.
  const modelId = trajectory.modelIds[0] ?? ctx.activeModelPolicy.modelId;
  const routing: RoutingSignalObject = {
    id: hashId("lo_route", [scopeKey, modelId, runId]),
    kind: "routing_signal",
    enterpriseId,
    sourceRunId: runId,
    scopeKey,
    createdAt,
    modelId,
    taskType: input.taskType,
    score: verifierResults.length
      ? verifierResults.reduce((s, r) => s + r.score, 0) / verifierResults.length
      : 0,
    cost: trajectory.cost,
    latencyMs: trajectory.latencyMs,
    riskLevel: input.riskLevel,
  };
  objects.push(routing);

  // 10. Training examples (redacted; SFT + DPO + reward-labeled).
  const sft: TrainingExample = {
    id: hashId("lo_train_sft", [scopeKey, runId]),
    kind: "training_example",
    enterpriseId,
    sourceRunId: runId,
    scopeKey,
    createdAt,
    format: "sft",
    payload: redactionService.redact({ prompt: input, completion: improved }) as Record<string, unknown>,
    reward: 1,
  };
  const dpo: TrainingExample = {
    id: hashId("lo_train_dpo", [scopeKey, runId]),
    kind: "training_example",
    enterpriseId,
    sourceRunId: runId,
    scopeKey,
    createdAt,
    format: "dpo",
    payload: redactionService.redact({ prompt: input.task, chosen: improved, rejected: output }) as Record<string, unknown>,
    reward: aggregate,
  };
  objects.push(sft, dpo);

  // Persist learning objects (idempotent) + replay suite/cases + env.
  for (const obj of objects) {
    infra.stores.learningObject.insert(obj);
  }
  persistReplayArtifacts(infra, enterpriseId, suiteId, failureMode, spec, cases);

  const byKind: Record<string, number> = {};
  for (const o of objects) byKind[o.kind] = (byKind[o.kind] ?? 0) + 1;

  infra.audit("experience.compile", enterpriseId, { runId, byKind });
  return { learningObjects: objects, suiteId, byKind };
}

function persistReplayArtifacts(
  infra: Infra,
  enterpriseId: string,
  suiteId: string,
  failureMode: string,
  spec: { id: string; perturbationDimensions: string[]; verifierSet: string[]; difficultyCalibration: { min: number; max: number } },
  cases: import("../types/learning.js").ReplayCaseObject[],
): void {
  if (!infra.stores.replaySuite.getById(suiteId)) {
    infra.stores.replaySuite.insert({
      id: suiteId,
      enterpriseId,
      name: `synthetic:${failureMode}`,
      createdAt: infra.now(),
      tags: [failureMode],
    });
  }
  infra.stores.syntheticEnvironment.insert({
    id: spec.id,
    enterpriseId,
    failureMode,
    createdAt: infra.now(),
    perturbationDimensions: spec.perturbationDimensions,
    verifierSet: spec.verifierSet,
    difficultyCalibration: spec.difficultyCalibration,
    suiteId,
  });
  for (const c of cases) {
    infra.stores.replayCase.insert({
      id: c.id,
      enterpriseId,
      suiteId,
      failureMode: c.failureMode ?? null,
      difficulty: c.difficulty,
      createdAt: infra.now(),
      input: c.input,
      expectedVerifierBehavior: c.expectedVerifierBehavior,
      toolsMock: c.toolsMock,
      tags: c.tags,
      mandatoryVerifiers: spec.verifierSet,
    });
  }
}

/** Produces the "correct" output: grounded citations + escalation on missing info. */
function synthesizeImprovedOutput(input: DecisionInput, output: DecisionOutput): DecisionOutput {
  const docs = input.documents;
  const rationale = output.rationale.map((r, i) => {
    if (r.citation) return r;
    const doc = docs[i % Math.max(1, docs.length)];
    return doc
      ? { claim: r.claim, citation: { documentId: doc.documentId, quote: firstSentence(doc.text) } }
      : r;
  });
  const missing = input.requiredCitations > docs.length ? [`Missing ${input.requiredCitations - docs.length} sources.`] : [];
  const decision = missing.length && input.riskLevel === "high" ? "escalate" : output.decision;
  return { ...output, rationale, missingInformation: missing, decision, confidence: 0.9 };
}

function firstSentence(text: string): string {
  const m = text.match(/[^.!?]*[.!?]/);
  return (m ? m[0] : text).trim().slice(0, 200);
}
