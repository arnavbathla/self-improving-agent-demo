/**
 * Produces the set of scope keys (most specific -> most general) that are
 * "active" for a run. Memories/skills stored at any of these scopes apply.
 * Format matches policyScopeKey: enterprise::agent::workflow::taskType.
 */
export function applicableScopeKeys(args: {
  enterpriseId: string;
  agentId: string;
  workflow: string;
  taskType: string;
}): string[] {
  const { enterpriseId, agentId, workflow, taskType } = args;
  const keys = new Set<string>([
    [enterpriseId, agentId, workflow, taskType].join("::"),
    [enterpriseId, agentId, workflow, "*"].join("::"),
    [enterpriseId, agentId, "*", "*"].join("::"),
    [enterpriseId, "*", "*", "*"].join("::"),
  ]);
  return [...keys];
}
