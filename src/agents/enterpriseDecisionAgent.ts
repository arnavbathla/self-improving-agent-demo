import type { EnterpriseAgent, AgentRunResult, Step, ToolCall, ModelCallRecord } from "../protocol/agent.js";
import type { ModelRegistry } from "../models/registry.js";
import type { RuntimeContext } from "../types/context.js";
import type { ModelRequest } from "../protocol/model.js";
import {
  DecisionInputSchema,
  DecisionOutputSchema,
  type DecisionInput,
  type DecisionOutput,
} from "./decisionTypes.js";
import { newId } from "../util/ids.js";

/**
 * Industry-agnostic Enterprise Decision Agent. It consults the injected
 * RuntimeContext (instructions, directives, memories, skills, routed model) so
 * that promoted policies change its behavior on future runs. Document access is
 * a deterministic mocked tool, so every trajectory is replayable.
 */
export class EnterpriseDecisionAgent implements EnterpriseAgent<DecisionInput, DecisionOutput> {
  readonly id = "enterprise-decision-agent";
  readonly name = "Enterprise Decision Agent";
  readonly version = "1.0.0";
  readonly industry = "generic";
  readonly workflow = "decisioning";
  readonly taskTypes = ["decision", "summary"];
  readonly inputSchema = DecisionInputSchema;
  readonly outputSchema = DecisionOutputSchema;

  constructor(private readonly registry: ModelRegistry) {}

  async run(input: DecisionInput, ctx: RuntimeContext): Promise<AgentRunResult<DecisionOutput>> {
    const steps: Step[] = [];
    const toolCalls: ToolCall[] = [];
    const modelCalls: ModelCallRecord[] = [];
    let clock = 0;
    const tick = () => clock++;

    const step = (type: Step["type"], inp: unknown, out: unknown, meta?: Record<string, unknown>): void => {
      const startedAt = tick();
      steps.push({
        stepId: newId("step"),
        type,
        input: inp,
        output: out,
        status: "ok",
        startedAt,
        endedAt: tick(),
        metadata: meta,
      });
    };

    // 1. plan
    step("plan", { task: input.task }, {
      strategy: ctx.activeHarnessPolicy.decomposition,
      requiredCitations: input.requiredCitations,
    });

    // 2. retrieve documents via deterministic mocked tool, honoring tool order
    for (const doc of input.documents) {
      const tc: ToolCall = {
        toolCallId: newId("tc"),
        tool: "read_document",
        input: { documentId: doc.documentId },
        output: { length: doc.text.length, title: doc.title ?? null },
        status: "ok",
        latencyMs: 1,
      };
      toolCalls.push(tc);
      step("tool_call", tc.input, tc.output, { tool: "read_document" });
    }
    step("retrieve", { count: input.documents.length }, { documentIds: input.documents.map((d) => d.documentId) });

    // 3. memory_use / skill_use events prove which learned objects were applied
    for (const m of ctx.activeMemories) {
      step("memory_use", { memoryId: m.id }, { content: m.content, type: m.type }, { version: m.version });
    }
    for (const s of ctx.activeSkills) {
      step("skill_use", { skillId: s.id, name: s.name }, { procedure: s.procedure }, { version: s.version });
    }

    // 4. model_call via the routed adapter
    const adapter = this.registry.get(ctx.activeModelPolicy.modelId);
    const request: ModelRequest = {
      instructions: ctx.promptInstructions,
      directives: ctx.activeHarnessPolicy.directives,
      payload: input,
      memories: ctx.activeMemories.map((m) => ({ id: m.id, content: m.content })),
      skills: ctx.activeSkills.map((s) => ({ id: s.id, name: s.name, procedure: s.procedure })),
    };
    const response = await adapter.generate(request);
    const modelCall: ModelCallRecord = {
      modelCallId: newId("mc"),
      modelId: adapter.modelId,
      modelVersion: adapter.version,
      request,
      response: response.output,
      tokensIn: response.tokensIn,
      tokensOut: response.tokensOut,
      cost: adapter.capabilities.costPerCall,
      latencyMs: adapter.capabilities.latencyMs,
    };
    modelCalls.push(modelCall);
    step("model_call", { modelId: adapter.modelId, instructions: request.instructions, directives: request.directives }, response.output, {
      reasoning: response.reasoning,
    });

    const output = response.output as DecisionOutput;

    // 5. decision / escalation events
    step("decision", { decision: output.decision }, { confidence: output.confidence });
    if (output.decision === "escalate") {
      step("escalation", { reason: "missing info on high-risk task" }, { escalated: true });
    }

    return {
      output,
      steps,
      toolCalls,
      modelCalls,
      artifacts: [],
      confidence: output.confidence,
      metadata: {
        modelId: adapter.modelId,
        harnessDirectives: ctx.activeHarnessPolicy.directives,
        usedMemoryIds: ctx.activeMemories.map((m) => m.id),
        usedSkillIds: ctx.activeSkills.map((s) => s.id),
      },
    };
  }
}
