import { describe, it, expect } from "vitest";
import { makeHarness } from "./helpers.js";
import { seedBenchmarkSuite } from "../src/core/setup.js";
import { benchmarkNewModel, registerModelPolicy } from "../src/router/benchmark.js";
import { makeModelV2 } from "../src/models/registry.js";
import { buildRuntimeContext } from "../src/runtime/context.js";
import { routerScopeKey } from "../src/types/scope.js";
import { LocalMockTrainer } from "../src/trainer/localMock.js";

async function setupBenchmark(enterpriseId: string) {
  const h = makeHarness(enterpriseId);
  const suiteId = seedBenchmarkSuite(h.infra, h.enterpriseId);
  const v2 = makeModelV2();
  registerModelPolicy(h.infra, h.engines.registry, v2, {
    enterpriseId: h.enterpriseId,
    name: "v2",
    allowForEnterpriseId: h.enterpriseId,
  });
  const scope = routerScopeKey({ enterpriseId: h.enterpriseId, agentId: h.agent.id });
  const bench = await benchmarkNewModel(h.infra, h.agent, h.engines, {
    enterpriseId: h.enterpriseId,
    scopeKey: scope,
    newModelId: "local-det-v2",
    suiteIds: [suiteId],
  });
  return { h, bench };
}

describe("foundation model upgrade", () => {
  it("14. benchmark updates router only for the winning task type", async () => {
    const { h, bench } = await setupBenchmark("ent_model");
    const decision = bench.perTask.find((t) => t.taskType === "decision")!;
    const summary = bench.perTask.find((t) => t.taskType === "summary")!;
    expect(decision.routeUpdated).toBe(true);
    expect(decision.winner).toBe("local-det-v2");
    expect(summary.routeUpdated).toBe(false);
    expect(summary.winner).toBe("local-det-v1");
    expect(bench.routerPolicy.routes["decision"]).toBe("local-det-v2");
    expect(bench.routerPolicy.routes["summary"]).toBeUndefined();
    h.infra.close();
  });

  it("test_foundation_model_upgrade_improves_router", async () => {
    const { h } = await setupBenchmark("ent_router");
    const ctxDecision = buildRuntimeContext(h.infra, h.agent, {
      enterpriseId: h.enterpriseId,
      industry: "financial-services",
      workflow: "decisioning",
      taskType: "decision",
      riskLevel: "high",
      registry: h.engines.registry,
    });
    expect(ctxDecision.modelRoutingDecision.selectedModelId).toBe("local-det-v2");

    const ctxSummary = buildRuntimeContext(h.infra, h.agent, {
      enterpriseId: h.enterpriseId,
      industry: "financial-services",
      workflow: "decisioning",
      taskType: "summary",
      riskLevel: "low",
      registry: h.engines.registry,
    });
    expect(ctxSummary.modelRoutingDecision.selectedModelId).toBe("local-det-v1");
    h.infra.close();
  });

  it("15. local mock trainer creates an adapter and a model policy", async () => {
    const h = makeHarness("ent_train");
    // generate learning objects to train on
    const { runAndLearn } = await import("./helpers.js");
    await runAndLearn(h);
    const trainer = new LocalMockTrainer(".self-improve/test-adapters");
    const objects = h.infra.stores.learningObject.where({ enterprise_id: h.enterpriseId });
    const dataset = trainer.createDataset(h.enterpriseId, objects);
    expect(dataset.size).toBeGreaterThan(0);
    const adapter = await trainer.trainAdapter(dataset, { baseModelId: "local-det-v1" });
    expect(adapter.modelId).toBe("local-det-v1-ft");
    const ftAdapter = h.engines.registry.registerParametric(adapter.modelId, adapter.version, adapter.ref);
    const rec = registerModelPolicy(h.infra, h.engines.registry, ftAdapter, {
      enterpriseId: h.enterpriseId,
      name: "ft",
      allowForEnterpriseId: h.enterpriseId,
      parametricPolicyRef: adapter.ref,
    });
    expect(rec.modelId).toBe("local-det-v1-ft");
    expect(h.engines.registry.has("local-det-v1-ft")).toBe(true);
    h.infra.close();
  });
});
