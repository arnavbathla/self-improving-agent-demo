import type { Verifier, VerifierContext, VerifierResult } from "../types/verifier.js";
import { BUILTIN_VERIFIERS } from "./builtins.js";
import type { VerifierPolicy } from "../types/policy.js";

export class VerifierRegistry {
  private byId = new Map<string, Verifier>();

  constructor(verifiers: Verifier[] = BUILTIN_VERIFIERS) {
    for (const v of verifiers) this.byId.set(v.id, v);
  }

  register(v: Verifier): void {
    this.byId.set(v.id, v);
  }

  get(id: string): Verifier | undefined {
    return this.byId.get(id);
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }
}

export interface VerifierRunSummary {
  results: VerifierResult[];
  aggregateScore: number;
  mandatoryPass: boolean;
  passCount: number;
  failCount: number;
  /** aggregate reward in [-1,1] */
  aggregateReward: number;
}

/** Runs the active verifiers for a scope and aggregates scores + rewards. */
export async function runVerifiers(
  registry: VerifierRegistry,
  policy: VerifierPolicy,
  ctx: VerifierContext,
): Promise<VerifierRunSummary> {
  const ids = policy.activeVerifierIds.filter((id) => registry.has(id));
  const results: VerifierResult[] = [];
  for (const id of ids) {
    const v = registry.get(id)!;
    results.push(await v.run(ctx));
  }
  const passCount = results.filter((r) => r.status === "pass").length;
  const failCount = results.filter((r) => r.status === "fail").length;
  const aggregateScore = results.length
    ? results.reduce((s, r) => s + r.score, 0) / results.length
    : 0;
  const aggregateReward = results.length
    ? results.reduce((s, r) => s + r.rewardSignal, 0) / results.length
    : 0;
  const mandatoryPass = policy.mandatoryVerifierIds.every((id) => {
    const r = results.find((x) => x.verifierId === id);
    return r ? r.status === "pass" : true;
  });
  return { results, aggregateScore, mandatoryPass, passCount, failCount, aggregateReward };
}
