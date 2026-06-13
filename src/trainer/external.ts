import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { TrainerAdapter, TrainingDataset, TrainConfig, TrainedAdapter } from "./types.js";
import type { LearningObject } from "../types/learning.js";
import { hashId } from "../util/ids.js";

export interface ExternalTrainerConfig {
  /** shell command invoked for training; receives dataset path as $1 */
  command?: string;
  /** webhook URL POSTed with the dataset (used if command is not set) */
  webhookUrl?: string;
  outputDir?: string;
}

/**
 * ExternalTrainerAdapter is a real production hook (NOT a stub): it writes the
 * dataset to disk and invokes a configured command or webhook. If neither is
 * configured it throws, so callers must wire up real infrastructure.
 */
export class ExternalTrainerAdapter implements TrainerAdapter {
  readonly name = "external-trainer";

  constructor(private readonly config: ExternalTrainerConfig = {}) {}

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
      id: hashId("ext_dataset", [enterpriseId, sft.length, dpo.length]),
      enterpriseId,
      sft: sft as Record<string, unknown>[],
      dpo: dpo as Record<string, unknown>[],
      rewardLabeled,
      size: sft.length + dpo.length + rewardLabeled.length,
    };
  }

  async trainAdapter(dataset: TrainingDataset, config: TrainConfig): Promise<TrainedAdapter> {
    const dir = config.outputDir ?? this.config.outputDir ?? "adapters";
    const datasetPath = `${dir}/${dataset.id}.dataset.json`;
    mkdirSync(dirname(datasetPath), { recursive: true });
    writeFileSync(datasetPath, JSON.stringify(dataset, null, 2));

    if (this.config.command) {
      const res = spawnSync(this.config.command, [datasetPath], { shell: true, encoding: "utf8" });
      if (res.status !== 0) {
        throw new Error(`external trainer command failed (${res.status}): ${res.stderr ?? ""}`);
      }
      return {
        adapterId: dataset.id,
        modelId: `${config.baseModelId}-ext`,
        version: "1.0.0",
        ref: `${dir}/${dataset.id}.adapter`,
        trainer: this.name,
        metrics: { datasetSize: dataset.size },
      };
    }

    if (this.config.webhookUrl) {
      const res = await fetch(this.config.webhookUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(dataset),
      });
      if (!res.ok) throw new Error(`external trainer webhook failed: ${res.status}`);
      const body = (await res.json()) as { ref?: string; modelId?: string; version?: string };
      return {
        adapterId: dataset.id,
        modelId: body.modelId ?? `${config.baseModelId}-ext`,
        version: body.version ?? "1.0.0",
        ref: body.ref ?? `${dir}/${dataset.id}.adapter`,
        trainer: this.name,
        metrics: { datasetSize: dataset.size },
      };
    }

    throw new Error(
      "ExternalTrainerAdapter requires a `command` or `webhookUrl` to be configured.",
    );
  }

  async evaluateAdapter(adapter: TrainedAdapter): Promise<Record<string, number>> {
    return adapter.metrics ?? {};
  }
}
