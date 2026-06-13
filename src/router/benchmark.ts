import type { Infra } from "../core/infra.js";
import type { EnterpriseAgent } from "../protocol/agent.js";
import type { ModelAdapter } from "../protocol/model.js";
import type { ModelRegistry } from "../models/registry.js";
import type { VerifierRegistry } from "../verifiers/registry.js";
import { runVerifiers } from "../verifiers/registry.js";
import { buildReplayContext } from "../replay/engine.js";
import { activatePolicy, getActivePayload } from "../policy/store.js";
import {
  DEFAULT_HARNESS_POLICY,
  DEFAULT_ROUTER_POLICY,
  DEFAULT_VERIFIER_POLICY,
  type ModelPolicyRecord,
  type RouterPolicy,
} from "../types/policy.js";
import type { ReplayCaseRow } from "../db/stores.js";
import { newId } from "../util/ids.js";

export interface RegisterModelArgs {
  enterpriseId: string | null;
  name: string;
  /** add this model to an enterprise's allowed-models data policy */
  allowForEnterpriseId?: string;
  parametricPolicyRef?: string;
}

/** Registers a model adapter as a ModelPolicy and (optionally) allows it for an enterprise. */
export function registerModelPolicy(
  infra: Infra,
  registry: ModelRegistry,
  adapter: ModelAdapter,
  args: RegisterModelArgs,
): ModelPolicyRecord {
  if (!registry.has(adapter.modelId)) registry.register(adapter);
  const record: ModelPolicyRecord = {
    id: newId("mp"),
    enterpriseId: args.enterpriseId,
    modelId: adapter.modelId,
    name: args.name,
    status: "active",
    capabilities: adapter.capabilities,
    version: adapter.version,
    parametricPolicyRef: args.parametricPolicyRef,
    createdAt: infra.now(),
  };
  infra.stores.modelPolicy.insert(record);

  if (args.allowForEnterpriseId) {
    const ent = infra.stores.enterprise.getById(args.allowForEnterpriseId);
    if (ent && !ent.dataPolicy.allowedModels.includes(adapter.modelId)) {
      ent.dataPolicy.allowedModels.push(adapter.modelId);
      infra.stores.enterprise.insert(ent);
    }
  }
  infra.audit("model.register", args.enterpriseId, { modelId: adapter.modelId, name: args.name });
  return record;
}

export interface PerTaskBenchmark {
  taskType: string;
  activeModelId: string;
  activeScore: number;
  activePassRate: number;
  newModelId: string;
  newScore: number;
  newPassRate: number;
  winner: string;
  routeUpdated: boolean;
}

export interface BenchmarkResult {
  perTask: PerTaskBenchmark[];
  updatedRouterVersion: number;
  routerPolicy: RouterPolicy;
}

/**
 * Benchmarks a newly-registered model against the active model on replay suites,
 * per task type. Updates the router policy ONLY for task types where the new
 * model wins; never switches globally. Produces per-task routing recommendations.
 */
export async function benchmarkNewModel<I, O>(
  infra: Infra,
  agent: EnterpriseAgent<I, O>,
  engines: { registry: ModelRegistry; verifiers: VerifierRegistry },
  args: { enterpriseId: string; scopeKey: string; newModelId: string; suiteIds: string[]; winMargin?: number },
): Promise<BenchmarkResult> {
  const winMargin = args.winMargin ?? 0.01;
  const router = getActivePayload<RouterPolicy>(
    infra,
    args.enterpriseId,
    "router",
    args.scopeKey,
    DEFAULT_ROUTER_POLICY,
  ).payload;
  const activeModelId = router.defaultModelId;

  // Gather all cases across suites, grouped by task type.
  const cases: ReplayCaseRow[] = [];
  for (const sid of args.suiteIds) cases.push(...infra.stores.replayCase.where({ suite_id: sid }));
  const byTask = new Map<string, ReplayCaseRow[]>();
  for (const c of cases) {
    const tt = (c.input as { taskType?: string }).taskType ?? "decision";
    byTask.set(tt, [...(byTask.get(tt) ?? []), c]);
  }

  const newRoutes = { ...router.routes };
  const perTask: PerTaskBenchmark[] = [];

  for (const [taskType, group] of byTask) {
    const active = await scoreModelOnCases(infra, agent, engines, activeModelId, group);
    const challenger = await scoreModelOnCases(infra, agent, engines, args.newModelId, group);
    // The new model wins a task type only if it strictly improves the pass rate
    // (a higher quality score on an equal pass rate is not enough to switch).
    const newWins = challenger.passRate > active.passRate + winMargin;
    if (newWins) newRoutes[taskType] = args.newModelId;
    perTask.push({
      taskType,
      activeModelId,
      activeScore: active.score,
      activePassRate: active.passRate,
      newModelId: args.newModelId,
      newScore: challenger.score,
      newPassRate: challenger.passRate,
      winner: newWins ? args.newModelId : activeModelId,
      routeUpdated: newWins,
    });
  }

  const updatedPolicy: RouterPolicy = { ...router, routes: newRoutes };
  const rec = activatePolicy(infra, {
    enterpriseId: args.enterpriseId,
    policyType: "router",
    scopeKey: args.scopeKey,
    payload: updatedPolicy,
    source: `benchmark:${args.newModelId}`,
  });

  infra.audit("model.benchmark", args.enterpriseId, {
    newModelId: args.newModelId,
    perTask: perTask.map((p) => ({ taskType: p.taskType, winner: p.winner })),
  });

  return { perTask, updatedRouterVersion: rec.version, routerPolicy: updatedPolicy };
}

async function scoreModelOnCases<I, O>(
  infra: Infra,
  agent: EnterpriseAgent<I, O>,
  engines: { registry: ModelRegistry; verifiers: VerifierRegistry },
  modelId: string,
  cases: ReplayCaseRow[],
): Promise<{ score: number; passRate: number }> {
  if (cases.length === 0) return { score: 0, passRate: 0 };
  let scoreSum = 0;
  let passes = 0;
  // Neutral harness measures intrinsic model capability (no learned directives).
  const bundle = {
    harnessPolicy: DEFAULT_HARNESS_POLICY,
    verifierPolicy: DEFAULT_VERIFIER_POLICY,
    modelId,
    memories: [],
    skills: [],
  };
  for (const c of cases) {
    const ctx = buildReplayContext(agent, bundle, c);
    const result = await agent.run(c.input as I, ctx);
    const verifier = await runVerifiers(engines.verifiers, DEFAULT_VERIFIER_POLICY, {
      input: c.input,
      output: result.output,
      trajectory: {
        id: "bench",
        enterpriseId: c.enterpriseId,
        agentId: agent.id,
        agentVersion: agent.version,
        modelIds: [modelId],
        taskType: ctx.taskType,
        input: c.input,
        runtimeContext: ctx,
        plan: [],
        steps: result.steps,
        toolCalls: result.toolCalls,
        modelCalls: result.modelCalls,
        retrievedContext: [],
        memoryUsed: [],
        skillsUsed: [],
        output: result.output,
        confidence: result.confidence,
        cost: result.modelCalls.reduce((s, m) => s + m.cost, 0),
        latencyMs: result.modelCalls.reduce((s, m) => s + m.latencyMs, 0),
        outcome: "pass",
        createdAt: infra.now(),
      },
      runtimeContext: ctx,
    });
    scoreSum += verifier.aggregateScore;
    if (verifier.mandatoryPass && verifier.failCount === 0) passes++;
  }
  return { score: scoreSum / cases.length, passRate: passes / cases.length };
}
