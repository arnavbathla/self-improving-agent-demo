import { describe, it, expect } from "vitest";
import { makeHarness, runAndLearn, argsFor, demoCase } from "./helpers.js";
import { execute } from "../src/runtime/run.js";
import type { DecisionOutput } from "../src/agents/decisionTypes.js";

describe("mandatory e2e", () => {
  it("test_self_improvement_loop_changes_future_behavior", async () => {
    const h = makeHarness();
    const input = demoCase(h.enterpriseId);

    // 1. baseline run
    const r1 = await execute(h.infra, h.agent, input, argsFor(input), h.engines);
    // 2. assert verifier failure
    expect(r1.trajectory.outcome).toBe("fail");
    expect(r1.verifier.results.find((v) => v.verifierId === "citation")!.status).toBe("fail");
    const score1 = r1.verifier.aggregateScore;

    // 3-7. submit correction + run learning loop -> candidate + synthetic cases + promotion
    const { learn } = await runAndLearn(h, input);
    expect(learn.search.candidates.length).toBeGreaterThan(1);
    expect(h.infra.stores.replayCase.where({ suite_id: learn.compile.suiteId }).length).toBeGreaterThan(0);
    expect(learn.promotion?.decision).toBe("promote");

    // 8. run similar task again
    const r2 = await execute(h.infra, h.agent, input, argsFor(input), h.engines);

    // 9. runtime context includes promoted policy
    expect(r2.context.learningVersions.harnessVersion).toBe(1);
    expect(r2.context.activeHarnessPolicy.directives["REQUIRE_CITATIONS"]).toBe(true);

    // 10. trace includes policy/memory/skill use
    const types = new Set(r2.trajectory.steps.map((s) => s.type));
    expect(types.has("memory_use")).toBe(true);
    expect(types.has("skill_use")).toBe(true);
    const modelCallStep = r2.trajectory.steps.find((s) => s.type === "model_call")!;
    expect((modelCallStep.input as { directives: Record<string, unknown> }).directives["REQUIRE_CITATIONS"]).toBe(true);

    // 11. verifier score improved
    expect(r2.verifier.aggregateScore).toBeGreaterThan(score1);
    expect(r2.verifier.results.find((v) => v.verifierId === "citation")!.status).toBe("pass");
    const out2 = r2.output as DecisionOutput;
    expect(out2.rationale.every((x) => x.citation !== null)).toBe(true);

    h.infra.close();
  });

  it("12+13. next run uses promoted policy and scores better", async () => {
    const h = makeHarness();
    const input = demoCase(h.enterpriseId);
    const r1 = await execute(h.infra, h.agent, input, argsFor(input), h.engines);
    await runAndLearn(h, input);
    const r2 = await execute(h.infra, h.agent, input, argsFor(input), h.engines);
    expect(r2.context.learningVersions.harnessVersion).toBeGreaterThan(r1.context.learningVersions.harnessVersion);
    expect(r2.verifier.aggregateScore).toBeGreaterThan(r1.verifier.aggregateScore);
    h.infra.close();
  });
});
