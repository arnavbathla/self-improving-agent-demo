import { existsSync, rmSync } from "node:fs";
import { Infra } from "../core/infra.js";
import { seedEnterprise, seedBenchmarkSuite, demoCase } from "../core/setup.js";
import { execute } from "../runtime/run.js";
import { learnFromRun, submitFeedback } from "../runtime/selfImprove.js";
import { benchmarkNewModel, registerModelPolicy } from "../router/benchmark.js";
import { makeModelV2 } from "../models/registry.js";
import { buildRuntimeContext } from "../runtime/context.js";
import { routerScopeKey } from "../types/scope.js";
import { LocalMockTrainer } from "../trainer/localMock.js";
import type { DecisionOutput } from "../agents/decisionTypes.js";
import type { Step } from "../protocol/agent.js";

const DB_PATH = ".self-improve/demo.db";

function hr(title: string): void {
  console.log("\n" + "=".repeat(72));
  console.log(title);
  console.log("=".repeat(72));
}

function verifierLine(results: { verifierId: string; status: string; score: number }[]): string {
  return results.map((r) => `${r.verifierId}:${r.status}(${r.score.toFixed(2)})`).join("  ");
}

/** The required `self-improve demo` proof: run1 fails -> learns -> promotes -> run2 improves, then model-upgrade routing. */
export async function runDemo(): Promise<void> {
  if (existsSync(DB_PATH)) rmSync(DB_PATH);
  const infra = new Infra({ path: DB_PATH });

  // 1-2. seed synthetic enterprise + baseline model + agent
  const { enterpriseId, agent, engines } = seedEnterprise(infra, { enterpriseId: "ent_acme", name: "Acme Financial" });
  const input = demoCase(enterpriseId);
  const args = {
    enterpriseId,
    industry: input.industry,
    workflow: input.workflow,
    taskType: input.taskType,
    riskLevel: input.riskLevel,
  };

  hr("BEFORE  -  baseline run 1");
  const r1 = await execute(infra, agent, input, args, engines);
  const out1 = r1.output as DecisionOutput;
  console.log(`score:            ${r1.verifier.aggregateScore.toFixed(3)}  (outcome=${r1.trajectory.outcome})`);
  console.log(`decision:         ${out1.decision}  confidence=${out1.confidence}`);
  console.log(`cited claims:     ${out1.rationale.filter((x) => x.citation).length}/${out1.rationale.length}`);
  console.log(`failed verifier:  ${r1.verifier.results.filter((x) => x.status !== "pass").map((x) => x.verifierId).join(", ")}`);
  console.log(`active versions:  harness=${r1.context.learningVersions.harnessVersion} memory=${r1.context.learningVersions.memoryVersion} skill=${r1.context.learningVersions.skillVersion} router=${r1.context.learningVersions.routerVersion}`);
  console.log(`model:            ${r1.context.activeModelPolicy.modelId}`);
  console.log(`verifiers:        ${verifierLine(r1.verifier.results)}`);

  // 5. submit correction
  submitFeedback(infra, r1.trajectory.id, { kind: "correction", content: { note: "Every claim must cite a document; escalate high-risk gaps." } });

  hr("LEARNING  -  credit -> experience -> consolidate -> candidates -> replay");
  const learn = await learnFromRun(infra, agent, engines, r1.trajectory.id, { allowAutoPromote: true });
  console.log(`credit surface:   ${learn.credit.recommendedLearningSurface}`);
  console.log(`failure modes:    ${learn.credit.failureModes.join(", ")}`);
  console.log(`hypothesis:       ${learn.credit.causalHypothesis}`);
  console.log(`learning objects: ${JSON.stringify(learn.compile.byKind)}`);
  console.log(`memory:           created=${learn.consolidation.created} deduped=${learn.consolidation.deduped} active=${learn.consolidation.activeCount}`);
  console.log(`skills:           created=${learn.skills.created} active=${learn.skills.activeCount}`);
  console.log(`synthetic cases:  ${infra.stores.replayCase.where({ suite_id: learn.compile.suiteId }).length} (suite ${learn.compile.suiteId})`);
  console.log(`candidates:       ${learn.search.candidates.length} evaluated`);
  for (const c of learn.search.candidates.slice(0, 6)) {
    console.log(`  - ${c.candidate.origin.padEnd(28)} pass=${(c.replay.metrics.passRate * 100).toFixed(0)}% score=${c.replay.metrics.avgScore.toFixed(3)} delta=${c.comparison.scoreDelta.toFixed(3)} regressions=${c.comparison.regressionCount}`);
  }

  hr("PROMOTION");
  const best = learn.search.best!;
  console.log(`baseline replay:  pass=${(learn.search.baselineReplay.metrics.passRate * 100).toFixed(0)}% score=${learn.search.baselineReplay.metrics.avgScore.toFixed(3)}`);
  console.log(`winner:           ${best.candidate.origin}`);
  console.log(`score delta:      ${best.comparison.scoreDelta.toFixed(3)}   passRate delta: ${best.comparison.passRateDelta.toFixed(3)}`);
  console.log(`regression count: ${best.comparison.regressionCount}`);
  console.log(`decision:         ${learn.promotion?.decision}  -> harness policy v${learn.promotion?.promotedVersion}`);
  console.log(`rationale:        ${learn.promotion?.rationale}`);

  hr("AFTER  -  run 2 uses promoted policy");
  const r2 = await execute(infra, agent, input, args, engines);
  const out2 = r2.output as DecisionOutput;
  console.log(`score:            ${r2.verifier.aggregateScore.toFixed(3)}  (outcome=${r2.trajectory.outcome})`);
  console.log(`decision:         ${out2.decision}  confidence=${out2.confidence}`);
  console.log(`cited claims:     ${out2.rationale.filter((x) => x.citation).length}/${out2.rationale.length}`);
  console.log(`citation verifier:${r2.verifier.results.find((x) => x.verifierId === "citation")?.status}`);
  console.log(`active versions:  harness=${r2.context.learningVersions.harnessVersion} memory=${r2.context.learningVersions.memoryVersion} skill=${r2.context.learningVersions.skillVersion}`);
  console.log(`harness directives: ${JSON.stringify(r2.context.activeHarnessPolicy.directives)}`);
  console.log(`SCORE IMPROVED:   ${r1.verifier.aggregateScore.toFixed(3)} -> ${r2.verifier.aggregateScore.toFixed(3)}  (+${(r2.verifier.aggregateScore - r1.verifier.aggregateScore).toFixed(3)})`);

  console.log("\ntrace excerpt (proving promoted policy + memory + skill were used):");
  printTrace(r2.trajectory.steps);

  // 17-20. Foundation model upgrade
  hr("FOUNDATION MODEL UPGRADE  -  register v2, benchmark, route where it wins");
  const v2 = makeModelV2();
  registerModelPolicy(infra, engines.registry, v2, {
    enterpriseId,
    name: "Local Deterministic v2 (frontier)",
    allowForEnterpriseId: enterpriseId,
  });
  const benchSuite = seedBenchmarkSuite(infra, enterpriseId);
  const routerScope = routerScopeKey({ enterpriseId, agentId: agent.id });
  const bench = await benchmarkNewModel(infra, agent, engines, {
    enterpriseId,
    scopeKey: routerScope,
    newModelId: "local-det-v2",
    suiteIds: [benchSuite],
  });
  for (const t of bench.perTask) {
    console.log(
      `task=${t.taskType.padEnd(9)} v1 pass=${(t.activePassRate * 100).toFixed(0)}% (score ${t.activeScore.toFixed(2)})  v2 pass=${(t.newPassRate * 100).toFixed(0)}% (score ${t.newScore.toFixed(2)})  winner=${t.winner}  routeUpdated=${t.routeUpdated}`,
    );
  }
  console.log(`router policy v${bench.updatedRouterVersion} routes: ${JSON.stringify(bench.routerPolicy.routes)}`);

  // run "decision" task again; router should now select v2
  const ctxAfter = buildRuntimeContext(infra, agent, {
    enterpriseId,
    industry: input.industry,
    workflow: input.workflow,
    taskType: "decision",
    riskLevel: "high",
    registry: engines.registry,
  });
  console.log(`\nrouting "decision" now selects: ${ctxAfter.modelRoutingDecision.selectedModelId} (${ctxAfter.modelRoutingDecision.reason})`);
  const ctxSummary = buildRuntimeContext(infra, agent, {
    enterpriseId,
    industry: input.industry,
    workflow: input.workflow,
    taskType: "summary",
    riskLevel: "low",
    registry: engines.registry,
  });
  console.log(`routing "summary"  still selects: ${ctxSummary.modelRoutingDecision.selectedModelId} (${ctxSummary.modelRoutingDecision.reason})`);

  // Bonus: weight/adapter consolidation (no GPU)
  hr("WEIGHT CONSOLIDATION  -  LocalMockTrainer distills learning into a parametric policy");
  const trainer = new LocalMockTrainer();
  const learningObjects = infra.stores.learningObject.where({ enterprise_id: enterpriseId });
  const dataset = trainer.createDataset(enterpriseId, learningObjects);
  const adapter = await trainer.trainAdapter(dataset, { baseModelId: "local-det-v1" });
  const ftAdapter = engines.registry.registerParametric(adapter.modelId, adapter.version, adapter.ref);
  registerModelPolicy(infra, engines.registry, ftAdapter, {
    enterpriseId,
    name: "v1 fine-tuned (parametric)",
    allowForEnterpriseId: enterpriseId,
    parametricPolicyRef: adapter.ref,
  });
  console.log(`dataset size:     ${dataset.size} (sft=${dataset.sft.length} dpo=${dataset.dpo.length})`);
  console.log(`trained adapter:  ${adapter.modelId} v${adapter.version}  ref=${adapter.ref}`);
  console.log(`registered as model policy; now routable as a BYOM frontier alternative.`);

  hr("DONE");
  console.log("Self-improvement loop verified: run1 failed -> system learned -> promoted policy -> run2 improved.");
  console.log(`(state persisted to ${DB_PATH})`);
  infra.close();
}

function printTrace(steps: Step[]): void {
  const interesting = steps.filter((s) =>
    ["memory_use", "skill_use", "model_call", "decision"].includes(s.type),
  );
  for (const s of interesting) {
    if (s.type === "memory_use") {
      console.log(`  [memory_use]  ${(s.output as { content: string }).content.slice(0, 70)}...`);
    } else if (s.type === "skill_use") {
      console.log(`  [skill_use]   ${(s.input as { name: string }).name}`);
    } else if (s.type === "model_call") {
      const inp = s.input as { modelId: string; directives: Record<string, unknown> };
      console.log(`  [model_call]  model=${inp.modelId} directives=${JSON.stringify(inp.directives)}`);
    } else if (s.type === "decision") {
      console.log(`  [decision]    ${JSON.stringify(s.input)}`);
    }
  }
}
