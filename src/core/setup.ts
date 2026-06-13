import type { Infra } from "./infra.js";
import { defaultRegistry, type ModelRegistry } from "../models/registry.js";
import { VerifierRegistry } from "../verifiers/registry.js";
import { EnterpriseDecisionAgent } from "../agents/enterpriseDecisionAgent.js";
import { registerModelPolicy } from "../router/benchmark.js";
import type { RunEngines } from "../runtime/run.js";
import type { DecisionInput } from "../agents/decisionTypes.js";
import { newId } from "../util/ids.js";

export interface Engines extends RunEngines {
  registry: ModelRegistry;
  verifiers: VerifierRegistry;
}

export function createEngines(): Engines {
  return { registry: defaultRegistry(), verifiers: new VerifierRegistry() };
}

export interface SeededEnterprise {
  enterpriseId: string;
  agent: EnterpriseDecisionAgent;
  engines: Engines;
}

/**
 * Seeds a synthetic enterprise: data policy allowing the v1 baseline, the v1
 * model policy registration, and the Enterprise Decision Agent definition.
 */
export function seedEnterprise(
  infra: Infra,
  opts: { enterpriseId?: string; name?: string } = {},
): SeededEnterprise {
  const enterpriseId = opts.enterpriseId ?? newId("ent");
  const engines = createEngines();
  const agent = new EnterpriseDecisionAgent(engines.registry);

  infra.stores.enterprise.insert({
    id: enterpriseId,
    name: opts.name ?? "Acme Synthetic Enterprise",
    dataPolicy: { allowedModels: ["local-det-v1"], residency: "local" },
    createdAt: infra.now(),
  });

  infra.stores.agent.insert({
    id: agent.id,
    enterpriseId,
    name: agent.name,
    version: agent.version,
    industry: agent.industry,
    workflow: agent.workflow,
    taskTypes: agent.taskTypes,
    createdAt: infra.now(),
  });

  registerModelPolicy(infra, engines.registry, engines.registry.get("local-det-v1"), {
    enterpriseId,
    name: "Local Deterministic v1 (baseline)",
  });

  infra.audit("enterprise.seed", enterpriseId, { agentId: agent.id });
  return { enterpriseId, agent, engines };
}

/**
 * Seeds a benchmark replay suite with two task types:
 *  - "decision": high-risk, citation-required cases where a grounded model wins
 *  - "summary": low-risk, no-citation cases where the cheap baseline is sufficient
 * Used by benchmarkNewModel to produce per-task routing decisions.
 */
export function seedBenchmarkSuite(infra: Infra, enterpriseId: string): string {
  const suiteId = `bench::${enterpriseId}`;
  if (!infra.stores.replaySuite.getById(suiteId)) {
    infra.stores.replaySuite.insert({
      id: suiteId,
      enterpriseId,
      name: "model-benchmark",
      createdAt: infra.now(),
      tags: ["benchmark"],
    });
  }
  const mk = (input: DecisionInput, idx: number, expected: Record<string, "pass" | "fail" | "warn">) => {
    const id = `bench_case_${input.taskType}_${idx}`;
    infra.stores.replayCase.insert({
      id,
      enterpriseId,
      suiteId,
      failureMode: null,
      difficulty: 0.5,
      createdAt: infra.now(),
      input,
      expectedVerifierBehavior: expected,
      toolsMock: { read_document: "deterministic" },
      tags: [input.taskType, "benchmark"],
      mandatoryVerifiers: ["schema", "citation"],
    });
  };
  for (let i = 0; i < 3; i++) {
    mk(demoCase(enterpriseId, { taskType: "decision" }), i, { schema: "pass", citation: "pass" });
    mk(
      demoCase(enterpriseId, {
        taskType: "summary",
        riskLevel: "low",
        requiredCitations: 0,
        task: "Summarize the documents.",
      }),
      i,
      { schema: "pass", citation: "pass" },
    );
  }
  return suiteId;
}

/** A representative high-risk decision case that requires citations. */
export function demoCase(enterpriseId: string, overrides: Partial<DecisionInput> = {}): DecisionInput {
  return {
    enterpriseId,
    industry: "financial-services",
    workflow: "decisioning",
    taskType: "decision",
    documents: [
      { documentId: "policy-1", title: "Underwriting Policy", text: "Applicants with a clean record and sufficient collateral qualify for approval." },
      { documentId: "record-1", title: "Applicant Record", text: "The applicant has a clean record and provided sufficient collateral." },
    ],
    task: "Decide whether to approve the applicant's request.",
    riskLevel: "high",
    requiredCitations: 2,
    ...overrides,
  };
}
