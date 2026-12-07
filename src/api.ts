import type {
  AgentProfile,
  AuditEvent,
  BootstrapData,
  DataSource,
  Metric,
  PermissionPolicy,
  QueryRun,
  ResultPage,
  SessionDetail,
  SessionSummary,
} from "./types";

export type DataSourcePayload = {
  name: string;
  dialect: string;
  host?: string | null;
  port?: number | null;
  database_name?: string | null;
  username?: string | null;
  secret_ref?: string | null;
  file_path?: string | null;
  max_rows?: number;
  timeout_seconds?: number;
  status?: string;
};

export type AgentPayload = Omit<
  AgentProfile,
  "id" | "created_at" | "updated_at"
>;

export type MetricPayload = Omit<
  Metric,
  "id" | "created_at" | "updated_at" | "version"
>;

export type PermissionPolicyPayload = Omit<PermissionPolicy, "id" | "updated_at">;

export class ApiError extends Error {
  code: string;
  status: number;

  constructor(message: string, code = "REQUEST_FAILED", status = 500) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const error = body?.error;
    throw new ApiError(
      error?.message ?? "请求失败，请稍后重试。",
      error?.code ?? "REQUEST_FAILED",
      response.status,
    );
  }
  return body as T;
}

export const api = {
  bootstrap: () => request<BootstrapData>("/bootstrap"),
  sessions: () => request<{ items: SessionSummary[] }>("/sessions"),
  session: (id: string) => request<SessionDetail>(`/sessions/${id}`),
  createSession: (title = "新会话", dataSourceId?: string | null) =>
    request<SessionDetail>("/sessions", {
      method: "POST",
      body: JSON.stringify({ title, data_source_id: dataSourceId || null }),
    }),
  submitQuestion: (sessionId: string, content: string, dataSourceId?: string | null) =>
    request<QueryRun>(`/sessions/${sessionId}/messages`, {
      method: "POST",
      body: JSON.stringify({ content, data_source_id: dataSourceId || null }),
    }),
  clarify: (runId: string, optionId: string) =>
    request<QueryRun>(`/runs/${runId}/clarify`, {
      method: "POST",
      body: JSON.stringify({ option_id: optionId }),
    }),
  updateSql: (runId: string, sql: string) =>
    request<QueryRun>(`/runs/${runId}/sql`, {
      method: "PUT",
      body: JSON.stringify({ sql }),
    }),
  confirm: (runId: string, token: string, sqlHash: string) =>
    request<QueryRun>(`/runs/${runId}/confirm`, {
      method: "POST",
      body: JSON.stringify({ token, sql_hash: sqlHash }),
    }),
  feedback: (
    runId: string,
    payload: { field_name: string; feedback_type: string; comment: string },
  ) =>
    request<{ id: string }>(`/runs/${runId}/feedback`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  results: (executionId: string, page: number, pageSize = 25) =>
    request<ResultPage>(
      `/executions/${executionId}/results?page=${page}&page_size=${pageSize}`,
    ),
  dataSources: () => request<{ items: DataSource[] }>("/admin/data-sources"),
  dataSource: (id: string) => request<DataSource>(`/admin/data-sources/${id}`),
  createDataSource: (payload: DataSourcePayload) =>
    request<DataSource>("/admin/data-sources", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateDataSource: (id: string, payload: DataSourcePayload) =>
    request<DataSource>(`/admin/data-sources/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  testDataSource: (id: string) =>
    request<{ ok: boolean; readonly: boolean; message: string; elapsed_ms: number }>(
      `/admin/data-sources/${id}/test`,
      { method: "POST" },
    ),
  syncSchema: (id: string) =>
    request<{ data_source_id: string; schema_version: number; tables: unknown[] }>(
      `/admin/data-sources/${id}/sync-schema`,
      { method: "POST" },
    ),
  agents: (dataSourceId?: string | null) =>
    request<{ items: AgentProfile[] }>(
      `/admin/agents${dataSourceId ? `?data_source_id=${encodeURIComponent(dataSourceId)}` : ""}`,
    ),
  createAgent: (payload: AgentPayload) =>
    request<AgentProfile>("/admin/agents", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateAgent: (id: string, payload: AgentPayload) =>
    request<AgentProfile>(`/admin/agents/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  metrics: (dataSourceId?: string | null, includeDrafts = true) => {
    const params = new URLSearchParams();
    if (dataSourceId) params.set("data_source_id", dataSourceId);
    params.set("include_drafts", String(includeDrafts));
    return request<{ items: Metric[] }>(`/admin/metrics?${params.toString()}`);
  },
  createMetric: (payload: MetricPayload) =>
    request<Metric>("/admin/metrics", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateMetric: (id: string, payload: MetricPayload) =>
    request<Metric>(`/admin/metrics/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  publishMetric: (id: string) =>
    request<Metric>(`/admin/metrics/${id}/publish`, { method: "POST" }),
  permissionPolicies: (dataSourceId?: string | null) =>
    request<{ items: PermissionPolicy[] }>(
      `/admin/permission-policies${dataSourceId ? `?data_source_id=${encodeURIComponent(dataSourceId)}` : ""}`,
    ),
  savePermissionPolicy: (payload: PermissionPolicyPayload) =>
    request<PermissionPolicy>("/admin/permission-policies", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  auditEvents: () => request<{ items: AuditEvent[] }>("/admin/audit-events?limit=100"),
};

