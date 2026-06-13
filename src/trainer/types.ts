import type { LearningObject } from "../types/learning.js";

export interface TrainingDataset {
  id: string;
  enterpriseId: string;
  sft: Record<string, unknown>[];
  dpo: Record<string, unknown>[];
  rewardLabeled: Record<string, unknown>[];
  size: number;
}

export interface TrainConfig {
  baseModelId: string;
  outputDir?: string;
  epochs?: number;
  [k: string]: unknown;
}

export interface TrainedAdapter {
  adapterId: string;
  modelId: string;
  version: string;
  /** filesystem ref to a parametric policy / adapter artifact */
  ref: string;
  trainer: string;
  metrics?: Record<string, number>;
}

/**
 * Trainer Adapter Protocol. Token/context/harness learning happens first; weight
 * or adapter consolidation happens later and ONLY after replay success.
 */
export interface TrainerAdapter {
  readonly name: string;
  createDataset(enterpriseId: string, learningObjects: LearningObject[]): TrainingDataset;
  trainAdapter(dataset: TrainingDataset, config: TrainConfig): Promise<TrainedAdapter>;
  evaluateAdapter(adapter: TrainedAdapter): Promise<Record<string, number>>;
}
