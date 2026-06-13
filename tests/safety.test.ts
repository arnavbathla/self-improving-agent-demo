import { describe, it, expect } from "vitest";
import { makeHarness, runAndLearn, argsFor, demoCase } from "./helpers.js";
import { execute } from "../src/runtime/run.js";
import { rollbackPolicy, getActivePolicy } from "../src/policy/store.js";
import { policyScopeKey } from "../src/types/scope.js";
import { RedactionService } from "../src/security/redaction.js";

describe("safety + isolation", () => {
  it("16. rollback restores the prior policy and behavior", async () => {
    const h = makeHarness();
    const input = demoCase(h.enterpriseId);
    const scopeKey = policyScopeKey({
      enterpriseId: h.enterpriseId,
      agentId: h.agent.id,
      workflow: input.workflow,
      taskType: input.taskType,
    });

    await runAndLearn(h, input);
    const promoted = getActivePolicy(h.infra, h.enterpriseId, "harness", scopeKey)!;
    expect(promoted.version).toBe(1);
    const r2 = await execute(h.infra, h.agent, input, argsFor(input), h.engines);
    expect(r2.verifier.results.find((v) => v.verifierId === "citation")!.status).toBe("pass");

    // rollback to the pre-promotion (default) policy
    const restored = rollbackPolicy(h.infra, h.enterpriseId, "harness", scopeKey);
    expect(restored).not.toBeNull();
    const r3 = await execute(h.infra, h.agent, input, argsFor(input), h.engines);
    // behavior reverts: citations no longer required -> citation fails again
    expect(r3.context.activeHarnessPolicy.directives["REQUIRE_CITATIONS"]).toBeUndefined();
    expect(r3.verifier.results.find((v) => v.verifierId === "citation")!.status).toBe("fail");
    h.infra.close();
  });

  it("16b. memory rollback restores prior version", async () => {
    const h = makeHarness();
    const { learn } = await runAndLearn(h);
    const mem = h.infra.stores.memory.where({ enterprise_id: h.enterpriseId, status: "active" })[0]!;
    const { upsertMemory, rollbackMemory } = await import("../src/memory/consolidate.js");
    upsertMemory(h.infra, { ...mem, content: "EDITED CONTENT" });
    expect(h.infra.stores.memory.getById(mem.id)!.content).toBe("EDITED CONTENT");
    const restored = rollbackMemory(h.infra, mem.id);
    expect(restored!.content).toBe(mem.content);
    h.infra.close();
  });

  it("17. enterprise isolation prevents cross-enterprise memory leakage", async () => {
    const a = makeHarness("ent_alpha");
    const b = makeHarness("ent_beta");
    await runAndLearn(a);

    // beta has learned nothing; its active memories must be empty
    const betaInput = demoCase(b.enterpriseId);
    const rb = await execute(b.infra, b.agent, betaInput, argsFor(betaInput), b.engines);
    expect(rb.context.activeMemories.length).toBe(0);
    expect(rb.context.activeSkills.length).toBe(0);

    // alpha's memories are scoped to alpha only
    const alphaMem = a.infra.stores.memory.where({ enterprise_id: "ent_alpha", status: "active" });
    expect(alphaMem.length).toBeGreaterThan(0);
    const leak = a.infra.stores.memory.where({ enterprise_id: "ent_beta" });
    expect(leak.length).toBe(0);
    a.infra.close();
    b.infra.close();
  });

  it("redaction scrubs PII before training export", () => {
    const r = new RedactionService();
    const out = r.redact({
      note: "Contact john.doe@acme.com or 415-555-1234, SSN 123-45-6789",
      ssn: "999-00-1111",
    }) as { note: string; ssn: string };
    expect(out.note).not.toContain("john.doe@acme.com");
    expect(out.note).toContain("[REDACTED_EMAIL]");
    expect(out.note).toContain("[REDACTED_PHONE]");
    expect(out.note).toContain("[REDACTED_SSN]");
    expect(out.ssn).toBe("[REDACTED]");
  });
});
