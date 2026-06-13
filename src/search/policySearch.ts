import type { Infra } from "../core/infra.js";
import type { EnterpriseAgent } from "../protocol/agent.js";
import type { HarnessPatchCandidate } from "../types/learning.js";
import type { HarnessPolicy, VerifierPolicy } from "../types/policy.js";
import { compareReplays, replayPolicy, type PolicyBundle, type ReplayEngines, type ReplayRunResult, type ReplayComparison } from "../replay/engine.js";
import type { CandidatePolicyRow } from "../db/stores.js";
import { hashId, newId } from "../util/ids.js";
import { SeededRng } from "../util/rng.js";

export interface SearchArgs {
  enterpriseId: string;
  scopeKey: string;
  suiteId: string;
  baselineHarness: HarnessPolicy;
  verifierPolicy: VerifierPolicy;
  modelId: string;
  failureMode: string;
  topK?: number;
}

export interface ScoredCandidate {
  candidate: CandidatePolicyRow;
  replay: ReplayRunResult;
  comparison: ReplayComparison;
}

export interface SearchResult {
  baselineReplay: ReplayRunResult;
  candidates: ScoredCandidate[];
  best: ScoredCandidate | null;
}

/**
 * Maintains a population of candidate policies, evaluates each on replay,
 * compares to baseline, archives losers, and keeps the top-k by replay score.
 * This is the self-improving search. Winners are only ACTIVATED by the
 * promotion gate, never here.
 */
export async function searchCandidatePolicies<I, O>(
  infra: Infra,
  agent: EnterpriseAgent<I, O>,
  engines: ReplayEngines,
  args: SearchArgs,
): Promise<SearchResult> {
  const baseBundle: PolicyBundle = {
    harnessPolicy: args.baselineHarness,
    verifierPolicy: args.verifierPolicy,
    modelId: args.modelId,
    memories: [],
    skills: [],
  };
  const baselineReplay = await replayPolicy(infra, agent, baseBundle, args.suiteId, engines, {
    policyType: "harness",
    baseline: true,
  });

  // 1. Gather harness patches from compiled experience for this scope.
  const patches = infra.stores.learningObject
    .where({ enterprise_id: args.enterpriseId, kind: "harness_patch" })
    .filter((o): o is HarnessPatchCandidate => o.kind === "harness_patch" && o.scopeKey === args.scopeKey);

  // 2. Build candidate harness policies: each single patch, the full combination,
  //    and a few deterministic mutations for diversity.
  const variants: { harness: HarnessPolicy; origin: string }[] = [];
  for (const p of patches) {
    variants.push({ harness: mergeHarness(args.baselineHarness, p.change), origin: `patch:${p.patchType}` });
  }
  if (patches.length > 1) {
    let combined = args.baselineHarness;
    for (const p of patches) combined = mergeHarness(combined, p.change);
    variants.push({ harness: combined, origin: "combination:all_patches" });
  }
  variants.push(...mutationVariants(args.baselineHarness, args.scopeKey));

  // 3. Evaluate every candidate on replay.
  const scored: ScoredCandidate[] = [];
  let generation = 1;
  for (const v of variants) {
    const candidate: CandidatePolicyRow = {
      id: hashId("cand", [args.scopeKey, v.origin, v.harness]),
      enterpriseId: args.enterpriseId,
      policyType: "harness",
      scopeKey: args.scopeKey,
      status: "pending",
      failureMode: args.failureMode,
      createdAt: infra.now(),
      payload: v.harness,
      generation,
      origin: v.origin,
    };
    const bundle: PolicyBundle = {
      harnessPolicy: v.harness,
      verifierPolicy: args.verifierPolicy,
      modelId: args.modelId,
      memories: [],
      skills: [],
    };
    const replay = await replayPolicy(infra, agent, bundle, args.suiteId, engines, {
      policyType: "harness",
      baseline: false,
      candidateId: candidate.id,
    });
    candidate.replayScore = replay.metrics.avgScore;
    infra.stores.candidatePolicy.insert(candidate);
    const comparison = compareReplays(baselineReplay, replay);
    scored.push({ candidate, replay, comparison });
    generation++;
  }

  // 4. Rank by pass rate then score; preserve diversity by origin; archive losers.
  scored.sort((a, b) => rank(b) - rank(a));
  const topK = args.topK ?? 4;
  const kept = dedupeByOrigin(scored, topK);
  const keptIds = new Set(kept.map((s) => s.candidate.id));
  for (const s of scored) {
    if (!keptIds.has(s.candidate.id)) {
      infra.stores.candidatePolicy.update(s.candidate.id, { status: "archived" });
      infra.stores.policyArchive.insert({
        id: newId("arch"),
        enterpriseId: args.enterpriseId,
        policyType: "harness",
        scopeKey: args.scopeKey,
        reason: "search_loser",
        createdAt: infra.now(),
        snapshot: s.candidate,
      });
    }
  }

  // 5. Best non-baseline candidate that actually improves and has no regression.
  const best =
    kept.find(
      (s) => s.comparison.scoreDelta > 0 && s.comparison.regressionCount === 0 && !s.comparison.mandatoryRegression,
    ) ?? kept[0] ?? null;

  infra.audit("policy.search", args.enterpriseId, {
    scopeKey: args.scopeKey,
    candidates: scored.length,
    kept: kept.length,
    bestOrigin: best?.candidate.origin ?? null,
  });

  return { baselineReplay, candidates: scored, best };
}

function rank(s: ScoredCandidate): number {
  return s.replay.metrics.passRate * 100 + s.replay.metrics.avgScore - s.replay.metrics.cost * 0.001;
}

function dedupeByOrigin(scored: ScoredCandidate[], topK: number): ScoredCandidate[] {
  const seen = new Set<string>();
  const out: ScoredCandidate[] = [];
  for (const s of scored) {
    const key = s.candidate.origin.split(":")[0]!;
    if (seen.has(key) && out.length >= topK) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= topK) break;
  }
  return out.length ? out : scored.slice(0, topK);
}

/** Deep-merges a harness patch onto a base policy. */
export function mergeHarness(base: HarnessPolicy, change: Partial<HarnessPolicy>): HarnessPolicy {
  return {
    directives: { ...base.directives, ...(change.directives ?? {}) },
    promptInstructions: dedupe([...base.promptInstructions, ...(change.promptInstructions ?? [])]),
    toolOrder: change.toolOrder ?? base.toolOrder,
    retryPolicy: { ...base.retryPolicy, ...(change.retryPolicy ?? {}) },
    decomposition: change.decomposition ?? base.decomposition,
    verifierPlacement: change.verifierPlacement ?? base.verifierPlacement,
    escalationPolicy: { ...base.escalationPolicy, ...(change.escalationPolicy ?? {}) },
  };
}

function dedupe(items: string[]): string[] {
  return [...new Set(items)];
}

/** Deterministic mutations toggling directives, for population diversity. */
function mutationVariants(base: HarnessPolicy, scopeKey: string): { harness: HarnessPolicy; origin: string }[] {
  const rng = new SeededRng(`mutate:${scopeKey}`);
  const out: { harness: HarnessPolicy; origin: string }[] = [];
  const directiveKeys = ["REQUIRE_CITATIONS", "ESCALATE_ON_MISSING_INFO"];
  for (let i = 0; i < 2; i++) {
    const key = rng.pick(directiveKeys);
    out.push({
      harness: mergeHarness(base, { directives: { [key]: true } }),
      origin: `mutation:${key}`,
    });
  }
  return out;
}
