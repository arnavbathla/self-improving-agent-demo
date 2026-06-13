// Public entrypoints for the Enterprise Self-Improvement Infrastructure.
export { Infra } from "./core/infra.js";
export { openDb } from "./db/client.js";
export { createStores } from "./db/stores.js";
export { seedEnterprise, createEngines, demoCase } from "./core/setup.js";

export type { EnterpriseAgent, AgentRunResult, Step } from "./protocol/agent.js";
export type { ModelAdapter, ModelRequest, ModelResponse } from "./protocol/model.js";
export { DeterministicLocalModelAdapter, makeModelV1, makeModelV2 } from "./models/deterministicLocal.js";
export { ModelRegistry, defaultRegistry } from "./models/registry.js";
export { EnterpriseDecisionAgent } from "./agents/enterpriseDecisionAgent.js";

export { buildRuntimeContext } from "./runtime/context.js";
export { execute } from "./runtime/run.js";
export { runWithSelfImprovement, learnFromRun, submitFeedback } from "./runtime/selfImprove.js";

export { runVerifiers, VerifierRegistry } from "./verifiers/registry.js";
export { BUILTIN_VERIFIERS } from "./verifiers/builtins.js";
export { assignCredit } from "./credit/assignCredit.js";
export { compileExperience } from "./experience/compileExperience.js";
export { consolidateMemory, rollbackMemory } from "./memory/consolidate.js";
export { installSkills, rollbackSkill } from "./skills/library.js";
export { generateHarnessPatch } from "./harness/generatePatch.js";
export { generateSyntheticEnvironment } from "./environment/generate.js";
export { searchCandidatePolicies } from "./search/policySearch.js";
export { compareReplays, replayPolicy } from "./replay/engine.js";
export { evaluatePromotion } from "./promotion/gate.js";
export { activatePolicy, rollbackPolicy, getActivePayload, getActivePolicy } from "./policy/store.js";
export { registerModelPolicy, benchmarkNewModel } from "./router/benchmark.js";
export { routeModel } from "./router/router.js";
export { LocalMockTrainer } from "./trainer/localMock.js";
export { ExternalTrainerAdapter } from "./trainer/external.js";
export { RedactionService, redactionService } from "./security/redaction.js";
