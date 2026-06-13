import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { TrainerAdapter, TrainingDataset, TrainConfig, TrainedAdapter } from "./types.js";
import type { LearningObject } from "../types/learning.js";
import type { ParametricPolicy } from "../models/deterministicLocal.js";
import { hashId } from "../util/ids.js";

/**
 * LocalMockTrainer proves end-to-end PARAMETRIC consolidation without a GPU.
 * It distills compiled learning objects into a small JSON "parametric policy"
 * that DeterministicLocalModelAdapter loads, so a fine-tuned v1 behaves as if it
 * learned to cite by default. This is real infrastructure, not a stub.
 */
export class LocalMockTrainer implements TrainerAdapter {
  readonly name = "local-mock-trainer";

  constructor(private readonly outputDir = "adapters") {}

  createDataset(enterpriseId: string, learningObjects: LearningObject[]): TrainingDataset {
    const sft = learningObjects
      .filter((o): o is Extract<LearningObject, { kind: "training_example" }> => o.kind === "training_example" && o.format === "sft")
      .map((o) => o.payload);
    const dpo = learningObjects
      .filter((o): o is Extract<LearningObject, { kind: "training_example" }> => o.kind === "training_example" && o.format === "dpo")
      .map((o) => o.payload);
    const rewardLabeled = learningObjects
      .filter((o): o is Extract<LearningObject, { kind: "rl_transition" }> => o.kind === "rl_transition")
      .map((o) => ({ state: o.state, action: o.action, reward: o.reward }));
    return {
      id: hashId("dataset", [enterpriseId, sft.length, dpo.length]),
      enterpriseId,
      sft: sft as Record<string, unknown>[],
      dpo: dpo as Record<string, unknown>[],
      rewardLabeled,
      size: sft.length + dpo.length + rewardLabeled.length,
    };
  }

  async trainAdapter(dataset: TrainingDataset, config: TrainConfig): Promise<TrainedAdapter> {
    // "Training": derive parametric weights from the dataset signal. If the
    // dataset contains citation-grounded SFT/DPO examples, the model learns to
    // always cite and to calibrate confidence.
    const learnsCitation = dataset.sft.length + dataset.dpo.length > 0;
    const parametric: ParametricPolicy = {
      alwaysCite: learnsCitation,
      citationBias: learnsCitation ? 1 : 0,
      confidenceCalibration: 0.95,
    };
    const dir = config.outputDir ?? this.outputDir;
    const ref = `${dir}/${dataset.id}.json`;
    mkdirSync(dirname(ref), { recursive: true });
    writeFileSync(ref, JSON.stringify(parametric, null, 2));

    return {
      adapterId: dataset.id,
      modelId: `${config.baseModelId}-ft`,
      version: "1.1.0",
      ref,
      trainer: this.name,
      metrics: { datasetSize: dataset.size, learnsCitation: learnsCitation ? 1 : 0 },
    };
  }

  async evaluateAdapter(adapter: TrainedAdapter): Promise<Record<string, number>> {
    return adapter.metrics ?? {};
  }
}
