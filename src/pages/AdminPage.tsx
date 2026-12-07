import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Database,
  LoaderCircle,
  PlugZap,
  Plus,
  RefreshCw,
  Save,
  TableProperties,
} from "lucide-react";
import { api, type AgentPayload, type DataSourcePayload } from "../api";
import { LoadingState, PageHeader } from "../components";
import type { AgentProfile, DataSource } from "../types";

type SourceFormState = {
  name: string;
  dialect: string;
  host: string;
  port: string;
  database_name: string;
  username: string;
  secret_ref: string;
  file_path: string;
  max_rows: string;
  timeout_seconds: string;
  status: string;
};

type AgentFormState = {
  name: string;
  provider: string;
  model: string;
  base_url: string;
  api_key_ref: string;
  prompt_version: string;
  mode: string;
  temperature: string;
  max_tokens: string;
  timeout_seconds: string;
  status: string;
};

const emptySource: SourceFormState = {
  name: "",
  dialect: "sqlite",
  host: "",
  port: "",
  database_name: "",
  username: "",
  secret_ref: "",
  file_path: "",
  max_rows: "1000",
  timeout_seconds: "30",
  status: "active",
};

const emptyAgent: AgentFormState = {
  name: "数据问答 Agent",
  provider: "internal",
  model: "deterministic-demo",
  base_url: "",
  api_key_ref: "",
  prompt_version: "rule-v1",
  mode: "rule_based",
  temperature: "0",
  max_tokens: "1200",
  timeout_seconds: "20",
  status: "active",
};

function sourceToForm(source: DataSource): SourceFormState {
  return {
    name: source.name,
    dialect: source.dialect,
    host: source.host ?? "",
    port: source.port ? String(source.port) : "",
    database_name: source.database_name ?? "",
    username: source.username ?? "",
    secret_ref: source.secret_ref ?? "",
    file_path: source.file_path ?? "",
    max_rows: String(source.max_rows),
    timeout_seconds: String(source.timeout_seconds),
    status: source.status,
  };
}

function agentToForm(agent: AgentProfile | undefined): AgentFormState {
  if (!agent) return emptyAgent;
  return {
    name: agent.name,
    provider: agent.provider,
    model: agent.model,
    base_url: agent.base_url ?? "",
    api_key_ref: agent.api_key_ref ?? "",
    prompt_version: agent.prompt_version,
    mode: agent.mode,
    temperature: String(agent.temperature),
    max_tokens: String(agent.max_tokens),
    timeout_seconds: String(agent.timeout_seconds),
    status: agent.status,
  };
}

function Notice({ tone, children }: { tone: "success" | "error"; children: string }) {
  return (
    <div className={`admin-notice ${tone}`} role={tone === "error" ? "alert" : "status"}>
      {tone === "success" ? (
        <CheckCircle2 size={15} aria-hidden="true" />
      ) : (
        <AlertCircle size={15} aria-hidden="true" />
      )}
      {children}
    </div>
  );
}

export function AdminPage() {
  const queryClient = useQueryClient();
  const bootstrap = useQuery({ queryKey: ["bootstrap"], queryFn: api.bootstrap });
  const sources = useQuery({ queryKey: ["dataSources"], queryFn: api.dataSources });
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [creatingSource, setCreatingSource] = useState(false);
  const [sourceForm, setSourceForm] = useState<SourceFormState>(emptySource);
  const [agentForm, setAgentForm] = useState<AgentFormState>(emptyAgent);
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(
    null,
  );

  useEffect(() => {
    if (!selectedSourceId && !creatingSource && sources.data?.items[0]) {
      setSelectedSourceId(
        bootstrap.data?.active_data_source_id ?? sources.data.items[0].id,
      );
    }
  }, [
    bootstrap.data?.active_data_source_id,
    creatingSource,
    selectedSourceId,
    sources.data?.items,
  ]);

  const detail = useQuery({
    queryKey: ["dataSource", selectedSourceId],
    queryFn: () => api.dataSource(selectedSourceId!),
    enabled: Boolean(selectedSourceId) && !creatingSource,
  });
  const agents = useQuery({
    queryKey: ["agents", selectedSourceId],
    queryFn: () => api.agents(selectedSourceId),
    enabled: Boolean(selectedSourceId) && !creatingSource,
  });

  useEffect(() => {
    if (creatingSource) {
      setSourceForm(emptySource);
      setAgentForm(emptyAgent);
      setSelectedTable(null);
      return;
    }
    if (detail.data) {
      setSourceForm(sourceToForm(detail.data));
      setSelectedTable(detail.data.schema?.[0]?.table ?? null);
    }
  }, [creatingSource, detail.data]);

  useEffect(() => {
    setAgentForm(agentToForm(agents.data?.items[0]));
  }, [agents.data?.items, selectedSourceId]);

  const sourcePayload = useMemo<DataSourcePayload>(
    () => ({
      name: sourceForm.name.trim(),
      dialect: sourceForm.dialect,
      host: sourceForm.host.trim() || null,
      port: sourceForm.port ? Number(sourceForm.port) : null,
      database_name: sourceForm.database_name.trim() || null,
      username: sourceForm.username.trim() || null,
      secret_ref: sourceForm.secret_ref.trim() || null,
      file_path: sourceForm.file_path.trim() || null,
      max_rows: Number(sourceForm.max_rows),
      timeout_seconds: Number(sourceForm.timeout_seconds),
      status: sourceForm.status,
    }),
    [sourceForm],
  );

  const saveSource = useMutation({
    mutationFn: () =>
      creatingSource || !selectedSourceId
        ? api.createDataSource(sourcePayload)
        : api.updateDataSource(selectedSourceId, sourcePayload),
    onSuccess: (source) => {
      setCreatingSource(false);
      setSelectedSourceId(source.id);
      setNotice({ tone: "success", text: "数据源配置已保存。" });
      queryClient.invalidateQueries({ queryKey: ["dataSources"] });
      queryClient.invalidateQueries({ queryKey: ["dataSource", source.id] });
      queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
    },
    onError: (error) => {
      setNotice({
        tone: "error",
        text: error instanceof Error ? error.message : "数据源保存失败。",
      });
    },
  });

  const testSource = useMutation({
    mutationFn: () => api.testDataSource(selectedSourceId!),
    onSuccess: (result) => {
      setNotice({
        tone: result.ok && result.readonly ? "success" : "error",
        text: result.message,
      });
      queryClient.invalidateQueries({ queryKey: ["dataSources"] });
      queryClient.invalidateQueries({ queryKey: ["dataSource", selectedSourceId] });
    },
    onError: (error) => {
      setNotice({
        tone: "error",
        text: error instanceof Error ? error.message : "连接测试失败。",
      });
    },
  });

  const syncSchema = useMutation({
    mutationFn: () => api.syncSchema(selectedSourceId!),
    onSuccess: (result) => {
      setNotice({
        tone: "success",
        text: `Schema 已同步，共发现 ${result.tables.length} 张表。`,
      });
      queryClient.invalidateQueries({ queryKey: ["dataSources"] });
      queryClient.invalidateQueries({ queryKey: ["dataSource", selectedSourceId] });
      queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
    },
    onError: (error) => {
      setNotice({
        tone: "error",
        text: error instanceof Error ? error.message : "Schema 同步失败。",
      });
    },
  });

  const saveAgent = useMutation({
    mutationFn: () => {
      if (!selectedSourceId) throw new Error("请先保存数据源。");
      const payload: AgentPayload = {
        data_source_id: selectedSourceId,
        name: agentForm.name.trim(),
        provider: agentForm.provider.trim(),
        model: agentForm.model.trim(),
        base_url: agentForm.base_url.trim(),
        api_key_ref: agentForm.api_key_ref.trim(),
        prompt_version: agentForm.prompt_version.trim(),
        mode: agentForm.mode,
        temperature: Number(agentForm.temperature),
        max_tokens: Number(agentForm.max_tokens),
        timeout_seconds: Number(agentForm.timeout_seconds),
        status: agentForm.status,
      };
      const existing = agents.data?.items[0];
      return existing ? api.updateAgent(existing.id, payload) : api.createAgent(payload);
    },
    onSuccess: () => {
      setNotice({ tone: "success", text: "Agent 配置已保存并绑定到当前数据源。" });
      queryClient.invalidateQueries({ queryKey: ["agents", selectedSourceId] });
      queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
    },
    onError: (error) => {
      setNotice({
        tone: "error",
        text: error instanceof Error ? error.message : "Agent 保存失败。",
      });
    },
  });

  if (sources.isLoading || bootstrap.isLoading) {
    return <LoadingState label="正在加载数据源配置" />;
  }

  const sourceItems = sources.data?.items ?? [];
  const currentSource = creatingSource ? null : detail.data;
  const currentTable = currentSource?.schema?.find((table) => table.table === selectedTable);

  return (
    <div className="page-container">
      <PageHeader
        eyebrow="连接与运行配置"
        title="数据源与 Agent"
        description="按数据库分别配置只读连接、Schema、Agent 模型和运行边界。工作台会按所选数据源加载对应语义与执行器。"
        actions={
          <button
            type="button"
            className="primary-button"
            onClick={() => {
              setCreatingSource(true);
              setSelectedSourceId(null);
              setNotice(null);
            }}
          >
            <Plus size={16} aria-hidden="true" />
            新增数据源
          </button>
        }
      />

      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}

      <section className="data-panel admin-source-list">
        <div className="section-heading">
          <div>
            <h2>已配置数据源</h2>
            <p>连接凭据只保存环境变量引用，不把密码写入元数据库。</p>
          </div>
          <span className="panel-caption">{sourceItems.length} 个连接</span>
        </div>
        <div className="table-scroller">
          <table className="management-table">
            <thead>
              <tr>
                <th>名称</th>
                <th>类型</th>
                <th>Schema</th>
                <th>只读验证</th>
                <th>运行限制</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {sourceItems.map((source) => (
                <tr
                  key={source.id}
                  className={
                    !creatingSource && selectedSourceId === source.id ? "selected-row" : ""
                  }
                  onClick={() => {
                    setCreatingSource(false);
                    setSelectedSourceId(source.id);
                    setNotice(null);
                  }}
                >
                  <td>
                    <strong>{source.name}</strong>
                    <span className="table-subline">{source.id}</span>
                  </td>
                  <td>{source.dialect}</td>
                  <td>
                    v{source.schema_version} · {source.schema_table_count} 表 /{" "}
                    {source.schema_column_count} 字段
                  </td>
                  <td>{source.readonly_verified_at ? "已验证" : "未验证"}</td>
                  <td>
                    {source.max_rows} 行 / {source.timeout_seconds}s
                  </td>
                  <td>
                    <span
                      className={`status-badge ${
                        source.status === "active" ? "status-success" : "status-danger"
                      }`}
                    >
                      {source.status === "active" ? "可用" : "异常"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="admin-workspace">
        <section className="admin-config-section">
          <div className="admin-section-heading">
            <div>
              <span className="eyebrow">连接配置</span>
              <h2>{creatingSource ? "新增数据源" : currentSource?.name ?? "数据源"}</h2>
            </div>
            <Database size={20} aria-hidden="true" />
          </div>

          <div className="form-grid">
            <label className="form-field">
              <span>名称</span>
              <input
                value={sourceForm.name}
                onChange={(event) =>
                  setSourceForm((current) => ({ ...current, name: event.target.value }))
                }
                placeholder="例如：订单分析库"
              />
            </label>
            <label className="form-field">
              <span>数据库类型</span>
              <select
                value={sourceForm.dialect}
                onChange={(event) =>
                  setSourceForm((current) => ({ ...current, dialect: event.target.value }))
                }
              >
                <option value="sqlite">SQLite</option>
                <option value="mysql">MySQL</option>
                <option value="postgresql">PostgreSQL</option>
              </select>
            </label>

            {sourceForm.dialect === "sqlite" ? (
              <label className="form-field span-2">
                <span>SQLite 文件路径</span>
                <input
                  value={sourceForm.file_path}
                  onChange={(event) =>
                    setSourceForm((current) => ({
                      ...current,
                      file_path: event.target.value,
                    }))
                  }
                  placeholder="C:\\data\\analytics.sqlite3"
                />
              </label>
            ) : (
              <>
                <label className="form-field">
                  <span>主机</span>
                  <input
                    value={sourceForm.host}
                    onChange={(event) =>
                      setSourceForm((current) => ({ ...current, host: event.target.value }))
                    }
                    placeholder="127.0.0.1"
                  />
                </label>
                <label className="form-field">
                  <span>端口</span>
                  <input
                    type="number"
                    value={sourceForm.port}
                    onChange={(event) =>
                      setSourceForm((current) => ({ ...current, port: event.target.value }))
                    }
                    placeholder={sourceForm.dialect === "mysql" ? "3306" : "5432"}
                  />
                </label>
                <label className="form-field">
                  <span>数据库名</span>
                  <input
                    value={sourceForm.database_name}
                    onChange={(event) =>
                      setSourceForm((current) => ({
                        ...current,
                        database_name: event.target.value,
                      }))
                    }
                  />
                </label>
                <label className="form-field">
                  <span>用户名</span>
                  <input
                    value={sourceForm.username}
                    onChange={(event) =>
                      setSourceForm((current) => ({
                        ...current,
                        username: event.target.value,
                      }))
                    }
                  />
                </label>
                <label className="form-field span-2">
                  <span>密码环境变量名</span>
                  <input
                    value={sourceForm.secret_ref}
                    onChange={(event) =>
                      setSourceForm((current) => ({
                        ...current,
                        secret_ref: event.target.value,
                      }))
                    }
                    placeholder="DATAQUERY_DB_PASSWORD"
                  />
                </label>
              </>
            )}

            <label className="form-field">
              <span>最大返回行数</span>
              <input
                type="number"
                min={10}
                max={5000}
                value={sourceForm.max_rows}
                onChange={(event) =>
                  setSourceForm((current) => ({ ...current, max_rows: event.target.value }))
                }
              />
            </label>
            <label className="form-field">
              <span>查询超时（秒）</span>
              <input
                type="number"
                min={5}
                max={120}
                value={sourceForm.timeout_seconds}
                onChange={(event) =>
                  setSourceForm((current) => ({
                    ...current,
                    timeout_seconds: event.target.value,
                  }))
                }
              />
            </label>
            <label className="form-field">
              <span>状态</span>
              <select
                value={sourceForm.status}
                onChange={(event) =>
                  setSourceForm((current) => ({ ...current, status: event.target.value }))
                }
              >
                <option value="active">启用</option>
                <option value="disabled">停用</option>
              </select>
            </label>
          </div>

          <div className="form-actions">
            <button
              type="button"
              className="primary-button"
              onClick={() => saveSource.mutate()}
              disabled={!sourceForm.name.trim() || saveSource.isPending}
            >
              {saveSource.isPending ? (
                <LoaderCircle size={16} className="spin" />
              ) : (
                <Save size={16} />
              )}
              保存配置
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => testSource.mutate()}
              disabled={!currentSource || testSource.isPending}
            >
              {testSource.isPending ? (
                <LoaderCircle size={16} className="spin" />
              ) : (
                <PlugZap size={16} />
              )}
              测试只读连接
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => syncSchema.mutate()}
              disabled={!currentSource || syncSchema.isPending}
            >
              {syncSchema.isPending ? (
                <LoaderCircle size={16} className="spin" />
              ) : (
                <RefreshCw size={16} />
              )}
              同步 Schema
            </button>
          </div>

          {currentSource?.schema?.length ? (
            <div className="schema-browser">
              <div className="schema-table-list" aria-label="Schema 数据表">
                {currentSource.schema.map((table) => (
                  <button
                    type="button"
                    key={table.table}
                    className={table.table === selectedTable ? "active" : ""}
                    onClick={() => setSelectedTable(table.table)}
                  >
                    <TableProperties size={14} aria-hidden="true" />
                    <span>{table.table}</span>
                    <small>{table.columns.length}</small>
                  </button>
                ))}
              </div>
              <div className="schema-columns">
                <h3>{currentTable?.table ?? "选择数据表"}</h3>
                <div className="schema-column-list">
                  {currentTable?.columns.map((column) => (
                    <span key={column.name}>
                      <strong>{column.name}</strong>
                      {column.type}
                      {column.primary_key ? <em>PK</em> : null}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <p className="admin-empty">
              保存并测试连接后同步 Schema。指标与 SQL 白名单会按同步结果生成。
            </p>
          )}
        </section>

        <section className="admin-config-section">
          <div className="admin-section-heading">
            <div>
              <span className="eyebrow">Agent 绑定</span>
              <h2>{agents.data?.items[0]?.name ?? "当前数据源 Agent"}</h2>
            </div>
            <Bot size={20} aria-hidden="true" />
          </div>

          <div className="form-grid">
            <label className="form-field">
              <span>Agent 名称</span>
              <input
                value={agentForm.name}
                onChange={(event) =>
                  setAgentForm((current) => ({ ...current, name: event.target.value }))
                }
              />
            </label>
            <label className="form-field">
              <span>Provider</span>
              <input
                value={agentForm.provider}
                onChange={(event) =>
                  setAgentForm((current) => ({ ...current, provider: event.target.value }))
                }
              />
            </label>
            <label className="form-field">
              <span>模型</span>
              <input
                value={agentForm.model}
                onChange={(event) =>
                  setAgentForm((current) => ({ ...current, model: event.target.value }))
                }
              />
            </label>
            <label className="form-field">
              <span>Prompt 版本</span>
              <input
                value={agentForm.prompt_version}
                onChange={(event) =>
                  setAgentForm((current) => ({
                    ...current,
                    prompt_version: event.target.value,
                  }))
                }
              />
            </label>
            <label className="form-field span-2">
              <span>Base URL</span>
              <input
                value={agentForm.base_url}
                onChange={(event) =>
                  setAgentForm((current) => ({ ...current, base_url: event.target.value }))
                }
                placeholder="https://gateway.example.com/v1"
              />
            </label>
            <label className="form-field">
              <span>API Key 环境变量名</span>
              <input
                value={agentForm.api_key_ref}
                onChange={(event) =>
                  setAgentForm((current) => ({
                    ...current,
                    api_key_ref: event.target.value,
                  }))
                }
                placeholder="DATAQUERY_AGENT_KEY"
              />
            </label>
            <label className="form-field">
              <span>运行模式</span>
              <select
                value={agentForm.mode}
                onChange={(event) =>
                  setAgentForm((current) => ({ ...current, mode: event.target.value }))
                }
              >
                <option value="rule_based">规则生成</option>
                <option value="llm_gateway">LLM Gateway</option>
              </select>
            </label>
            <label className="form-field">
              <span>Temperature</span>
              <input
                type="number"
                min={0}
                max={2}
                step={0.1}
                value={agentForm.temperature}
                onChange={(event) =>
                  setAgentForm((current) => ({
                    ...current,
                    temperature: event.target.value,
                  }))
                }
              />
            </label>
            <label className="form-field">
              <span>Max tokens</span>
              <input
                type="number"
                min={128}
                max={32000}
                value={agentForm.max_tokens}
                onChange={(event) =>
                  setAgentForm((current) => ({
                    ...current,
                    max_tokens: event.target.value,
                  }))
                }
              />
            </label>
            <label className="form-field">
              <span>超时（秒）</span>
              <input
                type="number"
                min={1}
                max={120}
                value={agentForm.timeout_seconds}
                onChange={(event) =>
                  setAgentForm((current) => ({
                    ...current,
                    timeout_seconds: event.target.value,
                  }))
                }
              />
            </label>
            <label className="form-field">
              <span>状态</span>
              <select
                value={agentForm.status}
                onChange={(event) =>
                  setAgentForm((current) => ({ ...current, status: event.target.value }))
                }
              >
                <option value="active">启用</option>
                <option value="disabled">停用</option>
              </select>
            </label>
          </div>

          <div className="form-actions">
            <button
              type="button"
              className="primary-button"
              onClick={() => saveAgent.mutate()}
              disabled={!currentSource || !agentForm.name.trim() || saveAgent.isPending}
            >
              {saveAgent.isPending ? (
                <LoaderCircle size={16} className="spin" />
              ) : (
                <Save size={16} />
              )}
              保存 Agent
            </button>
          </div>

          <div className="agent-binding-note">
            <strong>运行时绑定</strong>
            <p>
              提问先按数据源读取已发布指标和 Agent 配置，再生成 SQL。修改配置不会影响已经确认的执行。
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
