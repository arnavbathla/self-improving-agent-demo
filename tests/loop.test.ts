import { describe, it, expect } from "vitest";
import { makeHarness, runAndLearn, argsFor, demoCase } from "./helpers.js";
import { execute } from "../src/runtime/run.js";
import { evaluatePromotion } from "../src/promotion/gate.js";
import type { ReplayRunResult } from "../src/replay/engine.js";

describe("trajectory + verifier fabric", () => {
  it("1. captures the trajectory with steps, tool calls, model calls and persists events", async () => {
    const h = makeHarness();
    const input = demoCase(h.enterpriseId);
    const r = await execute(h.infra, h.agent, input, argsFor(input), h.engines);
    const persisted = h.infra.stores.trajectory.getById(r.trajectory.id);
    expect(persisted).not.toBeNull();
    expect(persisted!.steps.length).toBeGreaterThan(0);
    expect(persisted!.modelCalls.length).toBe(1);
    const events = h.infra.stores.trajectoryEvent.where({ trajectory_id: r.trajectory.id });
    expect(events.length).toBeGreaterThan(0);
    h.infra.close();
  });

  it("2. verifiers produce reward signals persisted per verifier and an aggregate", async () => {
    const h = makeHarness();
    const input = demoCase(h.enterpriseId);
    const r = await execute(h.infra, h.agent, input, argsFor(input), h.engines);
    for (const vr of r.verifier.results) {
      expect(vr.rewardSignal).toBeGreaterThanOrEqual(-1);
      expect(vr.rewardSignal).toBeLessThanOrEqual(1);
    }
    const rewards = h.infra.stores.rewardSignal.where({ trajectory_id: r.trajectory.id });
    expect(rewards.some((x) => x.source === "aggregate")).toBe(true);
    expect(rewards.length).toBe(r.verifier.results.length + 1);
    h.infra.close();
  });
});

describe("learning loop", () => {
  it("3. credit assignment identifies the failure surface", async () => {
    const h = makeHarness();
    const { learn } = await runAndLearn(h);
    expect(learn.credit.failureModes).toContain("bad_citation_evidence");
    expect(learn.credit.recommendedLearningSurface).toBe("harness");
    h.infra.close();
  });

  it("4. experience compiler creates all learning-object kinds", async () => {
    const h = makeHarness();
    const { learn } = await runAndLearn(h);
    const kinds = learn.compile.byKind;
    for (const kind of ["memory", "skill", "harness_patch", "verifier", "replay_case", "env_spec", "preference_pair", "rl_transition", "routing_signal", "training_example"]) {
      expect(kinds[kind] ?? 0).toBeGreaterThan(0);
    }
    h.infra.close();
  });

  it("4b. experience compiler is idempotent (content-addressed, no duplicates)", async () => {
    const h = makeHarness();
    const { r1 } = await runAndLearn(h);
    const before = h.infra.stores.learningObject.where({ enterprise_id: h.enterpriseId }).length;
    const { compileExperience } = await import("../src/experience/compileExperience.js");
    compileExperience(h.infra, r1.trajectory.id);
    const after = h.infra.stores.learningObject.where({ enterprise_id: h.enterpriseId }).length;
    expect(after).toBe(before);
    h.infra.close();
  });

  it("5. memory consolidation deduplicates and versions memories", async () => {
    const h = makeHarness();
    const { learn } = await runAndLearn(h);
    expect(learn.consolidation.created).toBeGreaterThan(0);
    const mems = h.infra.stores.memory.where({ enterprise_id: h.enterpriseId, status: "active" });
    expect(mems.length).toBeGreaterThan(0);
    const versions = h.infra.stores.memoryVersion.where({ memory_id: mems[0]!.id });
    expect(versions.length).toBeGreaterThan(0);
    // second consolidation must dedupe, not duplicate
    const { consolidateMemory } = await import("../src/memory/consolidate.js");
    const again = consolidateMemory(h.infra, { enterpriseId: h.enterpriseId, scopeKey: mems[0]!.scopeKey });
    expect(again.created).toBe(0);
    expect(again.deduped).toBeGreaterThan(0);
    h.infra.close();
  });

  it("6. harness patch is generated from the failure", async () => {
    const h = makeHarness();
    const { learn } = await runAndLearn(h);
    expect((learn.compile.byKind["harness_patch"] ?? 0)).toBeGreaterThan(0);
    const patches = h.infra.stores.learningObject.where({ enterprise_id: h.enterpriseId, kind: "harness_patch" });
    const prompt = patches.find((p) => p.kind === "harness_patch" && p.patchType === "prompt_patch");
    expect(prompt).toBeTruthy();
    h.infra.close();
  });

  it("7. synthetic replay cases are generated from the failure mode", async () => {
    const h = makeHarness();
    const { learn } = await runAndLearn(h);
    const cases = h.infra.stores.replayCase.where({ suite_id: learn.compile.suiteId });
    expect(cases.length).toBeGreaterThanOrEqual(6);
    expect(cases.every((c) => c.failureMode === "bad_citation_evidence")).toBe(true);
    h.infra.close();
  });

  it("8. policy search creates multiple candidates", async () => {
    const h = makeHarness();
    const { learn } = await runAndLearn(h);
    expect(learn.search.candidates.length).toBeGreaterThan(1);
    h.infra.close();
  });

  it("9. replay compares baseline vs candidate deterministically", async () => {
    const a = makeHarness("ent_a");
    const b = makeHarness("ent_b");
    const la = await runAndLearn(a);
    const lb = await runAndLearn(b);
    expect(la.learn.search.baselineReplay.metrics.avgScore).toBeCloseTo(
      lb.learn.search.baselineReplay.metrics.avgScore,
      10,
    );
    expect(la.learn.search.best!.replay.metrics.avgScore).toBeCloseTo(
      lb.learn.search.best!.replay.metrics.avgScore,
      10,
    );
    a.infra.close();
    b.infra.close();
  });

  it("10. promotion gate rejects regressions", async () => {
    const h = makeHarness();
    const candidate = {
      id: "c1",
      enterpriseId: h.enterpriseId,
      policyType: "harness",
      scopeKey: "s",
      status: "pending" as const,
      failureMode: null,
      createdAt: 0,
      payload: {},
      generation: 1,
      origin: "test",
    };
    const baseline: ReplayRunResult = {
      replayRunId: "b",
      results: [{ caseId: "x", passed: true, score: 1, mandatoryPass: true, confidence: 0.9, cost: 1, latencyMs: 1, escalated: false, verifierStatuses: {} }],
      metrics: { passRate: 1, avgScore: 1, mandatoryPassRate: 1, cost: 1, latencyMs: 1, confidenceCalibration: 1, escalationRate: 0, caseCount: 1 },
    };
    const cand: ReplayRunResult = {
      replayRunId: "c",
      results: [{ caseId: "x", passed: false, score: 0.5, mandatoryPass: false, confidence: 0.9, cost: 1, latencyMs: 1, escalated: false, verifierStatuses: {} }],
      metrics: { passRate: 0, avgScore: 0.5, mandatoryPassRate: 0, cost: 1, latencyMs: 1, confidenceCalibration: 1, escalationRate: 0, caseCount: 1 },
    };
    const { compareReplays } = await import("../src/replay/engine.js");
    const outcome = evaluatePromotion(h.infra, {
      candidate,
      baselineReplay: baseline,
      candidateReplay: cand,
      comparison: compareReplays(baseline, cand),
    });
    expect(outcome.decision).toBe("reject");
    h.infra.close();
  });

  it("11. promotion gate activates the winning policy (versioned)", async () => {
    const h = makeHarness();
    const { learn } = await runAndLearn(h);
    expect(learn.promotion?.decision).toBe("promote");
    expect(learn.promotion?.promotedVersion).toBe(1);
    h.infra.close();
  });
});
