export type RunStatus =
  | "submitted"
  | "retrieving"
  | "clarifying"
  | "generating"
  | "validating"
  | "awaiting_confirmation"
  | "queued"
  | "executing"
  | "interpreting"
  | "completed"
  | "rejected"
  | "failed"
  | "cancelled";

export type Metric = {
  id: string;
  data_source_id: string;
  code: string;
  name: string;
  aliases: string[];
  definition: string;
  sql_expression: string;
  query_from: string;
  joins: Array<Record<string, string>>;
  dimensions: Array<Record<string, string>>;
  default_filters: string[];
  source_tables: string[];
  time_field: string | null;
  owner: string;
  status: string;
  version: number;
  created_at: string;
  updated_at: string;
};

export type SessionSummary = {
  id: string;
  title: string;
  data_source: string;
  data_source_id: string | null;
  updated_at: string;
  last_status: RunStatus | null;
  risk_level: string | null;
  last_question: string | null;
};

export type Message = {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  run_id: string | null;
  created_at: string;
};

export type EvidenceItem = {
  type: string;
  id: string;
  label: string;
  definition: string;
  version?: number;
};

export type QueryRun = {
  id: string;
  session_id: string;
  question: string;
  status: RunStatus;
  data_source: string;
  data_source_id: string | null;
  agent_profile_id: string | null;
  confidence: number;
  risk_level: "low" | "medium" | "high";
  created_at: string;
  updated_at: string;
  sql: {
    text: string | null;
    normalized: string | null;
    hash: string | null;
    assumptions: string[];
    evidence: EvidenceItem[];
  };
  validation: {
    decision?: "pass" | "reject";
    rules?: string[];
    estimated_rows?: number;
    message?: string;
  };
  confirmation: null | {
    token?: string;
    expires_at: string;
  };
  clarification: null | {
    kind: string;
    title: string;
    message: string;
    options: Array<{ id: string; label: string; definition: string }>;
  };
  result: null | {
    execution_id: string;
    columns: string[];
    rows: Array<Record<string, unknown>>;
    row_count: number;
    truncated: boolean;
    elapsed_ms: number;
    narrative: string;
  };
  error: null | {
    code: string;
    message: string;
  };
};

export type SessionDetail = {
  id: string;
  title: string;
  data_source: string;
  data_source_id: string | null;
  created_at: string;
  updated_at: string;
  messages: Message[];
  runs: QueryRun[];
  current_run: QueryRun | null;
};

export type SchemaColumn = {
  name: string;
  type: string;
  nullable: boolean;
  primary_key: boolean;
};

export type SchemaTable = {
  table: string;
  columns: SchemaColumn[];
};

export type DataSource = {
  id: string;
  name: string;
  dialect: "sqlite" | "mysql" | "postgresql" | string;
  host: string | null;
  port: number | null;
  database_name: string | null;
  username: string | null;
  secret_ref: string | null;
  file_path: string | null;
  status: string;
  readonly_verified_at: string | null;
  schema_version: number;
  schema_table_count: number;
  schema_column_count: number;
  max_rows: number;
  timeout_seconds: number;
  created_at: string;
  updated_at: string;
  schema?: SchemaTable[];
};

export type AgentProfile = {
  id: string;
  data_source_id: string;
  name: string;
  provider: string;
  model: string;
  base_url: string | null;
  api_key_ref: string | null;
  prompt_version: string;
  mode: string;
  temperature: number;
  max_tokens: number;
  timeout_seconds: number;
  status: string;
  created_at: string;
  updated_at: string;
};

export type PermissionPolicy = {
  id: string;
  data_source_id: string;
  role_id: string;
  scope: string;
  row_predicate: string;
  masked_columns: string[];
  updated_at: string;
};

export type BootstrapData = {
  user: {
    id: string;
    name: string;
    title: string;
    department: string;
    roles: string[];
    data_scope: string;
  };
  data_source: {
    id: string;
    name: string;
    dialect: string;
    status: string;
    readonly_verified_at: string | null;
    schema_version: number;
    schema_table_count: number;
    schema_column_count: number;
  };
  data_sources: DataSource[];
  active_data_source_id: string;
  agents: AgentProfile[];
  examples: string[];
  metrics: Metric[];
  sessions: SessionSummary[];
  stats: {
    total_runs: number;
    completed_runs: number;
    rejected_runs: number;
    avg_elapsed_ms: number;
    feedback_count: number;
    audit_events: number;
  };
  capabilities: {
    query_mode: string;
    llm_provider: string;
    confirmation_policy: string;
    dialect: string;
    production_adapters: string[];
  };
};

export type AuditEvent = {
  id: number;
  trace_id: string;
  actor_id: string;
  action: string;
  resource_type: string;
  resource_id: string;
  result: string;
  risk_level: string;
  metadata: Record<string, unknown>;
  created_at: string;
};

export type ResultPage = {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  page: number;
  page_size: number;
  total: number;
  truncated: boolean;
};

