import { existsSync, readFileSync } from "node:fs";
import type { ModelAdapter } from "../protocol/model.js";
import {
  DeterministicLocalModelAdapter,
  makeModelV1,
  makeModelV2,
  type ParametricPolicy,
} from "./deterministicLocal.js";

/**
 * Holds live model adapters keyed by modelId. Foundation models are swappable
 * policies; registering a new one (e.g. v2) makes it available to the router.
 */
export class ModelRegistry {
  private adapters = new Map<string, ModelAdapter>();

  register(adapter: ModelAdapter): void {
    this.adapters.set(adapter.modelId, adapter);
  }

  get(modelId: string): ModelAdapter {
    const a = this.adapters.get(modelId);
    if (!a) throw new Error(`model not registered: ${modelId}`);
    return a;
  }

  has(modelId: string): boolean {
    return this.adapters.has(modelId);
  }

  list(): ModelAdapter[] {
    return [...this.adapters.values()];
  }

  /** Build an adapter from a model policy's parametric ref (LocalMockTrainer output). */
  registerParametric(modelId: string, version: string, ref: string): ModelAdapter {
    let parametric: ParametricPolicy | undefined;
    if (existsSync(ref)) {
      parametric = JSON.parse(readFileSync(ref, "utf8")) as ParametricPolicy;
    }
    const base = makeModelV1(parametric);
    const adapter = new DeterministicLocalModelAdapter({
      modelId,
      version,
      intrinsicCitation: false,
      intrinsicCalibration: false,
      parametric,
      capabilities: base.capabilities,
    });
    this.register(adapter);
    return adapter;
  }
}

/** Registry preloaded with the v1 baseline. */
export function defaultRegistry(): ModelRegistry {
  const r = new ModelRegistry();
  r.register(makeModelV1());
  return r;
}

export { makeModelV1, makeModelV2 };
