-- Enterprise Self-Improvement Infrastructure: local SQLite schema.
-- Every enterprise-scoped table carries enterprise_id and is filtered on read.
-- Nested/structured payloads live in JSON `data` columns; commonly-filtered
-- fields are promoted to indexed columns.

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS enterprise (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  data_policy   TEXT NOT NULL DEFAULT '{}', -- JSON: allowedModels, byom config, residency
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS agent_definition (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  name          TEXT NOT NULL,
  version       TEXT NOT NULL,
  industry      TEXT,
  workflow      TEXT,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS model_policy (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT,                       -- NULL = global/shared model registration
  model_id      TEXT NOT NULL,
  name          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active',
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL DEFAULT '{}'  -- JSON: capabilities, cost, latency, version, parametricPolicyRef
);

-- Generic active runtime policy binding (one active row per scope_key + policy_type).
CREATE TABLE IF NOT EXISTS runtime_policy (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  policy_type   TEXT NOT NULL,              -- memory|skill|harness|verifier|router|model|environment
  scope_key     TEXT NOT NULL,              -- enterprise:agent:workflow:taskType
  version       INTEGER NOT NULL DEFAULT 1,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_runtime_policy_scope
  ON runtime_policy (enterprise_id, policy_type, scope_key, active);

CREATE TABLE IF NOT EXISTS runtime_context_snapshot (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  run_id        TEXT,
  agent_id      TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL              -- JSON: full RuntimeContext
);

CREATE TABLE IF NOT EXISTS trajectory (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  agent_id      TEXT NOT NULL,
  agent_version TEXT,
  task_type     TEXT,
  outcome       TEXT,                       -- pass|fail|warn
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL              -- JSON: full Trajectory
);
CREATE INDEX IF NOT EXISTS idx_trajectory_ent ON trajectory (enterprise_id, agent_id);

CREATE TABLE IF NOT EXISTS trajectory_event (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  trajectory_id TEXT NOT NULL,
  seq           INTEGER NOT NULL,
  type          TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_event_traj ON trajectory_event (trajectory_id, seq);

CREATE TABLE IF NOT EXISTS verifier (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT,                       -- NULL = built-in/global
  name          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active',
  mandatory     INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS verifier_result (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  trajectory_id TEXT NOT NULL,
  verifier_id   TEXT NOT NULL,
  status        TEXT NOT NULL,
  score         REAL NOT NULL,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_vr_traj ON verifier_result (trajectory_id);

CREATE TABLE IF NOT EXISTS reward_signal (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  trajectory_id TEXT NOT NULL,
  source        TEXT NOT NULL,             -- verifier id or 'aggregate'
  value         REAL NOT NULL,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS human_feedback (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  trajectory_id TEXT NOT NULL,
  kind          TEXT NOT NULL,             -- correction|approval|rating
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS credit_assignment (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  run_id        TEXT NOT NULL,
  recommended_surface TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS learning_object (
  id            TEXT PRIMARY KEY,          -- content-addressed hash id (idempotent)
  enterprise_id TEXT NOT NULL,
  kind          TEXT NOT NULL,             -- memory|skill|harness_patch|verifier|replay_case|env_spec|preference_pair|rl_transition|routing_signal|training_example
  source_run_id TEXT,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lo_ent ON learning_object (enterprise_id, kind);

CREATE TABLE IF NOT EXISTS memory (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  scope_key     TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active', -- active|stale|deleted
  version       INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  data          TEXT NOT NULL              -- JSON: content, type, provenance, scope
);
CREATE INDEX IF NOT EXISTS idx_mem_scope ON memory (enterprise_id, scope_key, status);

CREATE TABLE IF NOT EXISTS memory_version (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  memory_id     TEXT NOT NULL,
  version       INTEGER NOT NULL,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL              -- snapshot of memory at version
);
CREATE INDEX IF NOT EXISTS idx_memver ON memory_version (memory_id, version);

CREATE TABLE IF NOT EXISTS skill (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  scope_key     TEXT NOT NULL,
  name          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active',
  version       INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  data          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_skill_scope ON skill (enterprise_id, scope_key, status);

CREATE TABLE IF NOT EXISTS skill_version (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  skill_id      TEXT NOT NULL,
  version       INTEGER NOT NULL,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL
);

-- harness/verifier/router policies are stored as runtime_policy rows (policy_type),
-- but we keep dedicated tables too for clarity / typed history.
CREATE TABLE IF NOT EXISTS harness_policy (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  scope_key     TEXT NOT NULL,
  version       INTEGER NOT NULL DEFAULT 1,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS verifier_policy (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  scope_key     TEXT NOT NULL,
  version       INTEGER NOT NULL DEFAULT 1,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS router_policy (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  scope_key     TEXT NOT NULL,
  version       INTEGER NOT NULL DEFAULT 1,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS synthetic_environment (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  failure_mode  TEXT,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS replay_suite (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  name          TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS replay_case (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  suite_id      TEXT NOT NULL,
  failure_mode  TEXT,
  difficulty    REAL NOT NULL DEFAULT 0.5,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_case_suite ON replay_case (suite_id);

CREATE TABLE IF NOT EXISTS replay_run (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  suite_id      TEXT NOT NULL,
  candidate_id  TEXT,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS replay_case_result (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  replay_run_id TEXT NOT NULL,
  case_id       TEXT NOT NULL,
  passed        INTEGER NOT NULL,
  score         REAL NOT NULL,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS candidate_policy (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  policy_type   TEXT NOT NULL,
  scope_key     TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending', -- pending|promoted|rejected|archived
  failure_mode  TEXT,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cand ON candidate_policy (enterprise_id, policy_type, scope_key, status);

CREATE TABLE IF NOT EXISTS policy_archive (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  policy_type   TEXT NOT NULL,
  scope_key     TEXT NOT NULL,
  reason        TEXT,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS promotion_decision (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  candidate_id  TEXT NOT NULL,
  decision      TEXT NOT NULL,             -- promote|reject|needs_review
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS adapter_training_job (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'created',
  trainer       TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id            TEXT PRIMARY KEY,
  enterprise_id TEXT,
  action        TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  data          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_ent ON audit_log (enterprise_id, action);
