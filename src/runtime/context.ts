import type { Infra } from "../core/infra.js";
import type { EnterpriseAgent } from "../protocol/agent.js";
import type { ModelRegistry } from "../models/registry.js";
import type { RuntimeContext, ActiveMemory, ActiveSkill } from "../types/context.js";
import {
  DEFAULT_HARNESS_POLICY,
  DEFAULT_ROUTER_POLICY,
  DEFAULT_VERIFIER_POLICY,
  type HarnessPolicy,
  type RouterPolicy,
  type VerifierPolicy,
} from "../types/policy.js";
import { policyScopeKey, routerScopeKey } from "../types/scope.js";
import { applicableScopeKeys } from "../policy/scopeMatch.js";
import { getActivePayload } from "../policy/store.js";
import { routeModel } from "../router/router.js";
import { newId } from "../util/ids.js";
import type { RiskLevel } from "../protocol/model.js";

export interface BuildContextArgs {
  enterpriseId: string;
  industry: string;
  workflow: string;
  taskType: string;
  riskLevel: RiskLevel;
  registry: ModelRegistry;
  runId?: string;
}

/**
 * Assembles the RuntimeContext before EVERY run. This is the ONLY mechanism by
 * which learning changes behavior: promoted policies/memories/skills are loaded
 * here and injected into the agent + model request.
 */
export function buildRuntimeContext<I, O>(
  infra: Infra,
  agent: EnterpriseAgent<I, O>,
  args: BuildContextArgs,
): RuntimeContext {
  const { enterpriseId } = args;
  const scope = policyScopeKey({
    enterpriseId,
    agentId: agent.id,
    workflow: args.workflow,
    taskType: args.taskType,
  });

  const routerScope = routerScopeKey({ enterpriseId, agentId: agent.id });
  const harness = getActivePayload<HarnessPolicy>(infra, enterpriseId, "harness", scope, DEFAULT_HARNESS_POLICY);
  const verifier = getActivePayload<VerifierPolicy>(infra, enterpriseId, "verifier", scope, DEFAULT_VERIFIER_POLICY);
  const router = getActivePayload<RouterPolicy>(infra, enterpriseId, "router", routerScope, DEFAULT_ROUTER_POLICY);

  // memories / skills active for any applicable scope
  const scopeKeys = applicableScopeKeys({
    enterpriseId,
    agentId: agent.id,
    workflow: args.workflow,
    taskType: args.taskType,
  });
  const activeMemories = loadActiveMemories(infra, enterpriseId, scopeKeys);
  const activeSkills = loadActiveSkills(infra, enterpriseId, scopeKeys);

  // enterprise data policy / allowed models
  const ent = infra.stores.enterprise.getById(enterpriseId);
  const allowedModelIds = ent?.dataPolicy.allowedModels ?? [];

  const routingDecision = routeModel(infra, {
    enterpriseId,
    taskType: args.taskType,
    riskLevel: args.riskLevel,
    routerPolicy: router.payload,
    registry: args.registry,
    allowedModelIds,
  });
  const selectedAdapter = args.registry.get(routingDecision.selectedModelId);

  const memVersion = maxVersion(activeMemories.map((m) => m.version));
  const skillVersion = maxVersion(activeSkills.map((s) => s.version));

  const promptInstructions = [
    ...harness.payload.promptInstructions,
    ...activeMemories.filter((m) => m.type === "rule").map((m) => `Memory rule: ${m.content}`),
  ];

  const snapshotId = newId("ctx");
  const context: RuntimeContext = {
    enterpriseId,
    agentId: agent.id,
    industry: args.industry,
    workflow: args.workflow,
    taskType: args.taskType,
    riskLevel: args.riskLevel,
    activeMemories,
    activeSkills,
    activeHarnessPolicy: harness.payload,
    activeVerifierPolicy: verifier.payload,
    activeRouterPolicy: router.payload,
    activeModelPolicy: { modelId: selectedAdapter.modelId, version: selectedAdapter.version },
    activeEnvironmentPolicy: { suiteIds: [] },
    modelRoutingDecision: routingDecision,
    promptInstructions,
    toolPolicy: { toolOrder: harness.payload.toolOrder, allowed: agent.taskTypes.length ? ["read_document"] : [] },
    retryPolicy: harness.payload.retryPolicy,
    escalationPolicy: harness.payload.escalationPolicy,
    learningVersions: {
      memoryVersion: memVersion,
      skillVersion,
      harnessVersion: harness.version,
      verifierVersion: verifier.version,
      routerVersion: router.version,
      modelPolicyVersion: 1,
    },
    snapshotId,
  };

  infra.stores.contextSnapshot.insert({
    id: snapshotId,
    enterpriseId,
    runId: args.runId ?? null,
    agentId: agent.id,
    createdAt: infra.now(),
    context,
  });

  return context;
}

function loadActiveMemories(infra: Infra, enterpriseId: string, scopeKeys: string[]): ActiveMemory[] {
  const out: ActiveMemory[] = [];
  for (const sk of scopeKeys) {
    const rows = infra.stores.memory.where({
      enterprise_id: enterpriseId,
      scope_key: sk,
      status: "active",
    });
    for (const r of rows) {
      out.push({ id: r.id, content: r.content, type: r.type, scopeKey: r.scopeKey, version: r.version });
    }
  }
  return dedupeById(out);
}

function loadActiveSkills(infra: Infra, enterpriseId: string, scopeKeys: string[]): ActiveSkill[] {
  const out: ActiveSkill[] = [];
  for (const sk of scopeKeys) {
    const rows = infra.stores.skill.where({
      enterprise_id: enterpriseId,
      scope_key: sk,
      status: "active",
    });
    for (const r of rows) {
      out.push({ id: r.id, name: r.name, version: r.version, procedure: r.procedure, tools: r.tools });
    }
  }
  return dedupeById(out);
}

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Map<string, T>();
  for (const i of items) if (!seen.has(i.id)) seen.set(i.id, i);
  return [...seen.values()];
}

function maxVersion(versions: number[]): number {
  return versions.length ? Math.max(...versions) : 0;
}
