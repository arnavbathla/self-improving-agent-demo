/**
 * Learning objects and policies are scoped along a hierarchy:
 * enterprise -> industry -> workflow -> agent -> taskType -> user/case.
 * The canonical scope key is a stable, parseable string.
 */
export interface Scope {
  enterpriseId: string;
  industry?: string;
  workflow?: string;
  agentId?: string;
  taskType?: string;
  userId?: string;
  caseId?: string;
}

export function scopeKey(scope: Scope): string {
  return [
    scope.enterpriseId,
    scope.industry ?? "*",
    scope.workflow ?? "*",
    scope.agentId ?? "*",
    scope.taskType ?? "*",
  ].join("::");
}

/** A broader scope key used for policy bindings (enterprise + agent + workflow + task). */
export function policyScopeKey(args: {
  enterpriseId: string;
  agentId: string;
  workflow?: string;
  taskType?: string;
}): string {
  return [args.enterpriseId, args.agentId, args.workflow ?? "*", args.taskType ?? "*"].join("::");
}

/**
 * Router policies bind at the agent level (their `routes` map already
 * discriminates per task type), so they are looked up at a single broad scope.
 */
export function routerScopeKey(args: { enterpriseId: string; agentId: string }): string {
  return [args.enterpriseId, args.agentId, "*", "*"].join("::");
}
