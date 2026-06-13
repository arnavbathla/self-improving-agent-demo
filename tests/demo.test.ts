import { describe, it, expect, vi } from "vitest";
import { runDemo } from "../src/cli/demo.js";

describe("CLI demo", () => {
  it("18. complete CLI demo runs end to end without external APIs", async () => {
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.join(" "));
    });
    try {
      await runDemo();
    } finally {
      spy.mockRestore();
    }
    const text = logs.join("\n");
    expect(text).toContain("BEFORE");
    expect(text).toContain("PROMOTION");
    expect(text).toContain("AFTER");
    expect(text).toContain("SCORE IMPROVED");
    expect(text).toContain("routing \"decision\" now selects: local-det-v2");
    expect(text).toMatch(/Self-improvement loop verified/);
  });
});
