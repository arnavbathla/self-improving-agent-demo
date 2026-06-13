# Enterprise Self-Improvement Infrastructure

A universal **self-improving substrate** that wraps any enterprise AI agent — in any
industry, running any workflow, on any model — and makes that agent **improve from
usage**. Foundation models are treated as swappable policies; the durable value lives
in the infrastructure around them.

The non-negotiable property this repo proves locally, with deterministic offline
models and synthetic enterprise workflows (no external API):

> Run 1 performs poorly → the system learns → it promotes a candidate improvement →
> Run 2 automatically uses the promoted policy → Run 2 scores better on verifiers/replay.

```
pnpm install
pnpm test            # 22 tests, incl. the two mandatory e2e proofs
pnpm self-improve demo
```

---

## 1. What this infrastructure is

It is the substrate that sits around an agent and closes a learning loop:

```
Policy Runtime → Trajectory Ledger → Verifier/Reward Fabric → Credit Assignment
→ Experience Compiler → Candidate Generators → Replay/Evaluation → Promotion Gate
→ Runtime Policy Store → Next Run (behaves differently)
```

It learns across five surfaces: **token-space** (memory, instructions, examples),
**harness** (prompts, tool order, retries, decomposition, verifier placement,
escalation), **environment** (replay cases, synthetic task families), **router**
(which model/policy per task), and **weights** (exported SFT/DPO/RL data + adapter
training hooks).

## 2. Why it is not just evals/observability

Logging traces, collecting feedback, storing memories, building evals, or exporting
training data are **not** sufficient. Here, future runs **automatically behave
differently** because the system promoted a policy that `buildRuntimeContext` now
loads. The proof is behavioral (`tests/e2e.test.ts`), not a dashboard.

## 3. How to wrap any agent

Implement the `EnterpriseAgent<Input, Output>` interface
([src/protocol/agent.ts](src/protocol/agent.ts)) and consult the injected
`RuntimeContext` so promoted policies change behavior:

```ts
import { z } from "zod";
import type { EnterpriseAgent } from "./src/protocol/agent.js";

class MyAgent implements EnterpriseAgent<MyIn, MyOut> {
  id = "my-agent"; name = "My Agent"; version = "1.0.0";
  industry = "healthcare"; workflow = "prior-auth"; taskTypes = ["decision"];
  inputSchema = MyInputSchema; outputSchema = MyOutputSchema;

  async run(input, ctx) {
    // 1. read ctx.activeHarnessPolicy.directives / ctx.promptInstructions
    // 2. select the model: registry.get(ctx.activeModelPolicy.modelId)
    // 3. emit Step events incl. memory_use / skill_use / model_call / decision
    return { output, steps, toolCalls, modelCalls, artifacts, confidence, metadata };
  }
}
```

Then run it through the substrate:

```ts
import { Infra } from "./src/core/infra.js";
import { createEngines } from "./src/core/setup.js";
import { runWithSelfImprovement } from "./src/runtime/selfImprove.js";

const infra = new Infra({ path: ".self-improve/local.db" });
const engines = createEngines();
const { run, learning } = await runWithSelfImprovement(infra, agent, input, {
  args: { enterpriseId, industry, workflow, taskType, riskLevel },
  engines, autoLearn: true,
  feedback: { kind: "correction", content: { note: "..." } },
});
```

The bundled [Enterprise Decision Agent](src/agents/enterpriseDecisionAgent.ts) is a
worked, industry-agnostic example.

## 4. How runtime context mutates future runs

`buildRuntimeContext` ([src/runtime/context.ts](src/runtime/context.ts)) is called
before **every** run. It loads the active (promoted) harness/verifier/router policies,
active memories and skills, runs the router, and injects everything into the agent and
the model request. Promotion changes what this function returns — that is the entire
mechanism. Behavior change is **never** keyed off a run counter.

## 5. How verifiers become rewards

The [verifier/reward fabric](src/verifiers) runs the active verifiers
(`VerifierResult { status, score, severity, evidence, failedStepIds, suggestedFixes,
rewardSignal }`) and aggregates a reward in `[-1, 1]`. Ten built-ins ship: Schema,
RequiredFields, Citation, Consistency, BusinessRule, HumanApproval, ToolUse,
LatencyCost, Regression, and an LLM-judge with a deterministic local fallback.
Verifiers are themselves learning objects: new ones can be proposed from failures and
must pass replay before activation.

## 6. How credit assignment works

[assignCredit](src/credit/assignCredit.ts) maps failed/warned verifiers and human
feedback to root-cause **failure modes** (bad citation/evidence, missing escalation,
bad tool order, bad model choice, verifier gap, …) and recommends the **learning
surface** to target (memory | skill | harness | verifier | router | model | environment).

## 7. How learning objects are generated

[compileExperience](src/experience/compileExperience.ts) reads the trajectory +
verifiers + feedback + credit assignment and emits ten kinds of learning object —
MemoryCandidate, SkillCandidate, HarnessPatchCandidate, VerifierCandidate, ReplayCase,
SyntheticEnvironmentSpec, PreferencePair, RLTransition, RoutingSignal, TrainingExample.
It is **idempotent**: every id is a content hash, so recompiling never duplicates.

## 8. How memory consolidation works

[consolidateMemory](src/memory/consolidate.ts) is **not** append-only. It materializes
memory candidates, deduplicates identical content, detects contradictions (and marks
the older one stale), compresses near-duplicate clusters into higher-level rules,
preserves provenance, versions every change, and supports rollback. Active memories
change future runtime context.

## 9. How harness patches are generated

[generateHarnessPatch](src/harness/generatePatch.ts) turns failure modes into candidate
patches (prompt, tool order, retry, decomposition, verifier-gate, escalation, model
routing, memory retrieval). Each patch carries its expected improvement, risk, rollback
plan, source evidence, and target scope. **Patches are never activated directly** — they
go through replay and promotion.

## 10. How synthetic environments are generated

[generateSyntheticEnvironment](src/environment/generate.ts) deterministically perturbs
source inputs (reorder documents, drop fields, contradictory/distractor evidence, edge
values, high-risk variants) to produce a replayable suite with expected verifier
behavior, difficulty calibration, tags, and a mandatory verifier set. Self-improvement
needs environments, not just examples.

## 11. How policy search works

[searchCandidatePolicies](src/search/policySearch.ts) maintains a population of
candidate policies (single patches, the full combination, and deterministic mutations),
evaluates each on replay, ranks by pass rate then score, preserves diversity by origin,
archives losers, and keeps the top-k. Winners are only **activated by the promotion
gate**.

## 12. How replay/promotion works

[replayPolicy](src/replay/engine.ts) runs baseline and candidate bundles against the
same cases with deterministic tools and a controlled context, producing per-case results
and metrics (pass rate, avg score, mandatory pass rate, regressions, cost, latency,
calibration, escalation rate). [evaluatePromotion](src/promotion/gate.ts) auto-promotes
only when the candidate improves aggregate score, has **zero regressions**, keeps
mandatory verifiers passing, and stays within cost/latency bounds. On promotion it
activates the binding, bumps the version, snapshots the previous policy, writes a
rollback plan, and audit-logs — so the next runtime context uses it immediately.

## 13. How foundation model upgrades are benchmarked

Register a new model with [registerModelPolicy](src/router/benchmark.ts), then
[benchmarkNewModel](src/router/benchmark.ts) runs it against replay suites **per task
type** using a neutral harness (intrinsic capability). The router policy is updated
**only for task types where the new model strictly wins** — never a global switch. The
demo registers a deterministic `local-det-v2` and routes only `decision` (citation-heavy)
to it, keeping `summary` on the cheaper `local-det-v1`.

## 14. How BYOM works

Each enterprise has a data policy with `allowedModels`
([schema](src/db/schema.sql), [setup](src/core/setup.ts)). The router never selects a
model the enterprise has not allowed, and respects risk/cost/latency constraints and
per-task capabilities ([router](src/router/router.ts)). Models marked `byom: true` run on
enterprise-controlled infra.

## 15. How adapter/weight consolidation hooks work

The [TrainerAdapter](src/trainer/types.ts) protocol exposes `createDataset`,
`trainAdapter`, `evaluateAdapter`. Two implementations ship:

- **[LocalMockTrainer](src/trainer/localMock.ts)** distills compiled learning objects
  into a small JSON "parametric policy" that `DeterministicLocalModelAdapter` loads — a
  GPU-free, end-to-end proof of parametric consolidation. It registers as a new
  model policy, routable as a BYOM alternative.
- **[ExternalTrainerAdapter](src/trainer/external.ts)** is a real production hook (not a
  stub): it writes the dataset to disk and invokes a configured shell `command` or
  `webhookUrl`. With neither configured it throws.

Order matters: token/context/harness updates happen first; **weight/adapter updates
happen later and only after replay success**. Training data is redacted by the
[RedactionService](src/security/redaction.ts) first.

## 16. How to run the self-improvement demo

```
pnpm self-improve demo
```

prints five sections: **Before** (run 1 score + failed verifier + active versions),
**Learning** (credit assignment, learning objects, synthetic cases, candidate replay
results), **Promotion** (winner, score delta, regression count, activated version),
**After** (run 2 score, citation pass, and a trace excerpt proving `memory_use` /
`skill_use` / promoted harness directives were used), and **Foundation model upgrade**
(v1 vs v2 per-task scores, router update, final selected model).

## 17. How to rollback promoted policies

```ts
import { rollbackPolicy } from "./src/policy/store.js";
import { rollbackMemory } from "./src/memory/consolidate.js";
import { rollbackSkill } from "./src/skills/library.js";

rollbackPolicy(infra, enterpriseId, "harness", scopeKey); // reverts to prior/default
rollbackMemory(infra, memoryId);
rollbackSkill(infra, skillId);
```

Every promotion snapshots the previous policy into `policy_archive` and writes an audit
log, so rollback restores prior behavior (verified in `tests/safety.test.ts`).

---

## Architecture map

| Concern | Module |
| --- | --- |
| Agent protocol | [src/protocol/agent.ts](src/protocol/agent.ts) |
| Model protocol + deterministic models | [src/protocol/model.ts](src/protocol/model.ts), [src/models](src/models) |
| Runtime context + orchestration | [src/runtime](src/runtime) |
| Trajectory schema | [src/types/trajectory.ts](src/types/trajectory.ts) |
| Verifier/reward fabric | [src/verifiers](src/verifiers) |
| Credit assignment | [src/credit](src/credit) |
| Experience compiler | [src/experience](src/experience) |
| Memory consolidation | [src/memory](src/memory) |
| Skill library | [src/skills](src/skills) |
| Harness patches | [src/harness](src/harness) |
| Synthetic environments | [src/environment](src/environment) |
| Policy search | [src/search](src/search) |
| Replay/regression | [src/replay](src/replay) |
| Promotion gate | [src/promotion](src/promotion) |
| Router + model upgrade | [src/router](src/router) |
| Trainer adapters | [src/trainer](src/trainer) |
| Persistence (SQLite) | [src/db](src/db) |
| Security/redaction | [src/security](src/security) |

## Enterprise isolation & security

`enterpriseId` is stamped on every enterprise-scoped row and all reads filter by it
(`tests/safety.test.ts` proves no cross-enterprise leakage). Promotions are audit-logged,
every promoted policy is rollbackable, training data is redacted, and BYOM model config
is scoped per enterprise. No secrets are committed.

## Limitations (V1)

- Models are deterministic local stand-ins; the citation/escalation levers are encoded
  as harness directives so the loop is fully reproducible offline.
- Memory/skill are injected as durable context and traced, but the harness directive is
  the controlling, gate-governed lever for the demo behavior.
- Policy search is local/evolutionary over a small variant set, not a large-scale optimizer.
- The LLM-judge verifier uses a deterministic heuristic fallback (pluggable for a real model).

## Next hardening steps

- Plug a real model adapter behind `ModelAdapter` and a real judge behind the LLM-judge.
- Promote memory/skill/verifier candidates through the same gate as harness (per-surface
  promotion bundles + transactional rollback across surfaces).
- Add concurrency-safe policy activation, dataset versioning, and richer redaction.
- Expand synthetic environment generators and add bandit/Bayesian policy search.
