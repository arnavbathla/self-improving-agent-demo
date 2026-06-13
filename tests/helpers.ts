import { Infra } from "../src/core/infra.js";
import { seedEnterprise, demoCase, type SeededEnterprise } from "../src/core/setup.js";
import { execute, type RunArgs } from "../src/runtime/run.js";
import { learnFromRun, submitFeedback } from "../src/runtime/selfImprove.js";
import type { DecisionInput } from "../src/agents/decisionTypes.js";

export interface TestHarness extends SeededEnterprise {
  infra: Infra;
}

/** Fresh in-memory infra + seeded enterprise for an isolated, deterministic test. */
export function makeHarness(enterpriseId = "ent_test"): TestHarness {
  const infra = new Infra(); // in-memory
  const seeded = seedEnterprise(infra, { enterpriseId });
  return { infra, ...seeded };
}

export function argsFor(input: DecisionInput): RunArgs {
  return {
    enterpriseId: input.enterpriseId,
    industry: input.industry,
    workflow: input.workflow,
    taskType: input.taskType,
    riskLevel: input.riskLevel,
  };
}

/** Runs baseline -> feedback -> full learning loop and returns everything. */
export async function runAndLearn(h: TestHarness, input?: DecisionInput) {
  const decisionInput = input ?? demoCase(h.enterpriseId);
  const args = argsFor(decisionInput);
  const r1 = await execute(h.infra, h.agent, decisionInput, args, h.engines);
  submitFeedback(h.infra, r1.trajectory.id, { kind: "correction", content: { note: "cite + escalate" } });
  const learn = await learnFromRun(h.infra, h.agent, h.engines, r1.trajectory.id, { allowAutoPromote: true });
  return { decisionInput, args, r1, learn };
}

export { demoCase };
