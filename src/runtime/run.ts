import type { Infra } from "../core/infra.js";
import type { EnterpriseAgent } from "../protocol/agent.js";
import type { ModelRegistry } from "../models/registry.js";
import type { VerifierRegistry, VerifierRunSummary } from "../verifiers/registry.js";
import { runVerifiers } from "../verifiers/registry.js";
import { buildRuntimeContext } from "./context.js";
import type { RuntimeContext } from "../types/context.js";
import type { Trajectory } from "../types/trajectory.js";
import type { VerifierResult } from "../types/verifier.js";
import type { RiskLevel } from "../protocol/model.js";
import { newId } from "../util/ids.js";

export interface RunArgs {
  enterpriseId: string;
  industry: string;
  workflow: string;
  taskType: string;
  riskLevel: RiskLevel;
}

export interface RunEngines {
  registry: ModelRegistry;
  verifiers: VerifierRegistry;
}

export interface ExecuteResult<O> {
  trajectory: Trajectory;
  context: RuntimeContext;
  verifier: VerifierRunSummary;
  output: O;
}

/**
 * One full execution: build runtime context -> run agent -> persist trajectory +
 * events -> run verifiers -> persist verifier results + reward signals -> set outcome.
 * This is the unit the replay engine and orchestrator both build on.
 */
export async function execute<I, O>(
  infra: Infra,
  agent: EnterpriseAgent<I, O>,
  input: I,
  args: RunArgs,
  engines: RunEngines,
): Promise<ExecuteResult<O>> {
  const runId = newId("run");
  const ctx = buildRuntimeContext(infra, agent, { ...args, registry: engines.registry, runId });

  const started = infra.now();
  const result = await agent.run(input, ctx);
  const ended = infra.now();

  const cost = result.modelCalls.reduce((s, m) => s + m.cost, 0);
  const latencyMs = result.modelCalls.reduce((s, m) => s + m.latencyMs, 0) + (ended - started);

  const trajectory: Trajectory = {
    id: runId,
    enterpriseId: args.enterpriseId,
    agentId: agent.id,
    agentVersion: agent.version,
    modelIds: result.modelCalls.map((m) => m.modelId),
    taskType: args.taskType,
    input,
    runtimeContext: ctx,
    plan: result.steps.filter((s) => s.type === "plan").map((s) => JSON.stringify(s.output)),
    steps: result.steps,
    toolCalls: result.toolCalls,
    modelCalls: result.modelCalls,
    retrievedContext: result.toolCalls.map((t) => t.output),
    memoryUsed: ctx.activeMemories.map((m) => ({ id: m.id, content: m.content })),
    skillsUsed: ctx.activeSkills.map((s) => ({ id: s.id, name: s.name })),
    output: result.output,
    confidence: result.confidence,
    cost,
    latencyMs,
    outcome: "pass",
    createdAt: infra.now(),
  };

  // Run verifiers and emit verifier_use events.
  const verifier = await runVerifiers(engines.verifiers, ctx.activeVerifierPolicy, {
    input,
    output: result.output,
    trajectory,
    runtimeContext: ctx,
  });
  for (const r of verifier.results) {
    trajectory.steps.push({
      stepId: newId("step"),
      type: "verifier_use",
      input: { verifierId: r.verifierId },
      output: { status: r.status, score: r.score },
      status: r.status === "error" ? "error" : "ok",
      startedAt: ended,
      endedAt: ended,
      metadata: { reward: r.rewardSignal },
    });
  }
  trajectory.outcome = !verifier.mandatoryPass || verifier.failCount > 0 ? "fail" : verifier.passCount === verifier.results.length ? "pass" : "warn";

  persistTrajectory(infra, trajectory, verifier.results, verifier.aggregateReward);

  return { trajectory, context: ctx, verifier, output: result.output };
}

function persistTrajectory(
  infra: Infra,
  trajectory: Trajectory,
  results: VerifierResult[],
  aggregateReward: number,
): void {
  infra.stores.trajectory.insert(trajectory);
  trajectory.steps.forEach((s, i) => {
    infra.stores.trajectoryEvent.insert({
      id: newId("ev"),
      enterpriseId: trajectory.enterpriseId,
      trajectoryId: trajectory.id,
      seq: i,
      type: s.type,
      createdAt: infra.now(),
      payload: s,
    });
  });
  for (const r of results) {
    infra.stores.verifierResult.insert({
      ...r,
      id: newId("vr"),
      enterpriseId: trajectory.enterpriseId,
      trajectoryId: trajectory.id,
      createdAt: infra.now(),
    });
    infra.stores.rewardSignal.insert({
      id: newId("rw"),
      enterpriseId: trajectory.enterpriseId,
      trajectoryId: trajectory.id,
      source: r.verifierId,
      value: r.rewardSignal,
      createdAt: infra.now(),
    });
  }
  infra.stores.rewardSignal.insert({
    id: newId("rw"),
    enterpriseId: trajectory.enterpriseId,
    trajectoryId: trajectory.id,
    source: "aggregate",
    value: aggregateReward,
    createdAt: infra.now(),
  });
}
