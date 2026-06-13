import { z } from "zod";

export const DocumentSchema = z.object({
  documentId: z.string(),
  title: z.string().optional(),
  text: z.string(),
});

export const DecisionInputSchema = z.object({
  enterpriseId: z.string(),
  industry: z.string(),
  workflow: z.string(),
  taskType: z.string(),
  documents: z.array(DocumentSchema),
  task: z.string(),
  riskLevel: z.enum(["low", "medium", "high"]),
  /** how many claims must be backed by a citation */
  requiredCitations: z.number().int().nonnegative(),
});

export const CitationSchema = z.object({
  documentId: z.string(),
  quote: z.string(),
});

export const RationaleItemSchema = z.object({
  claim: z.string(),
  citation: CitationSchema.nullable(),
});

export const DecisionOutputSchema = z.object({
  decision: z.enum(["approve", "reject", "escalate", "proceed"]),
  summary: z.string(),
  rationale: z.array(RationaleItemSchema),
  missingInformation: z.array(z.string()),
  confidence: z.number().min(0).max(1),
});

export type DecisionInput = z.infer<typeof DecisionInputSchema>;
export type DecisionOutput = z.infer<typeof DecisionOutputSchema>;
export type Citation = z.infer<typeof CitationSchema>;
export type RationaleItem = z.infer<typeof RationaleItemSchema>;
