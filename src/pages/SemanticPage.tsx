import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpenCheck,
  CheckCircle2,
  LoaderCircle,
  Pencil,
  Plus,
  Save,
  Search,
  TableProperties,
  X,
} from "lucide-react";
import { api, type MetricPayload } from "../api";
import { LoadingState, PageHeader } from "../components";
import type { Metric } from "../types";

type MetricFormState = {
  code: string;
  name: string;
  aliases: string;
  definition: string;
  sql_expression: string;
  query_from: string;
  time_field: string;
  source_tables: string;
  owner: string;
  status: string;
  dimensions: string;
  joins: string;
  default_filters: string;
};

const emptyForm: MetricFormState = {
  code: "",
  name: "",
  aliases: "",
  definition: "",
  sql_expression: "",
  query_from: "",
  time_field: "",
  source_tables: "",
  owner: "数据管理员",
  status: "draft",
  dimensions: "[]",
  joins: "[]",
  default_filters: "",
};

function metricToForm(metric: Metric): MetricFormState {
  return {
    code: metric.code,
    name: metric.name,
    aliases: metric.aliases.join(", "),
    definition: metric.definition,
    sql_expression: metric.sql_expression,
    query_from: metric.query_from,
    time_field: metric.time_field ?? "",
    source_tables: metric.source_tables.join(", "),
    owner: metric.owner,
    status: "draft",
    dimensions: JSON.stringify(metric.dimensions, null, 2),
    joins: JSON.stringify(metric.joins, null, 2),
    default_filters: metric.default_filters.join("\n"),
  };
}

function splitList(value: string): string[] {
  return value
    .split(/[,，\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseObjectList(value: string, label: string): Array<Record<string, string>> {
  const parsed = JSON.parse(value || "[]");
  if (!Array.isArray(parsed)) {
    throw new Error(`${label}必须是 JSON 数组。`);
  }
  return parsed;
}

export function SemanticPage() {
  const queryClient = useQueryClient();
  const bootstrap = useQuery({ queryKey: ["bootstrap"], queryFn: api.bootstrap });
  const sources = useQuery({ queryKey: ["dataSources"], queryFn: api.dataSources });
  const [dataSourceId, setDataSourceId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [form, setForm] = useState<MetricFormState>(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!dataSourceId && sources.data?.items[0]) {
      setDataSourceId(
        bootstrap.data?.active_data_source_id ?? sources.data.items[0].id,
      );
    }
  }, [bootstrap.data?.active_data_source_id, dataSourceId, sources.data?.items]);

  const metrics = useQuery({
    queryKey: ["metrics", dataSourceId],
    queryFn: () => api.metrics(dataSourceId),
    enabled: Boolean(dataSourceId),
  });

  useEffect(() => {
    setSelectedId(null);
    setEditingId(null);
  }, [dataSourceId]);

  const filtered = useMemo(() => {
    const items = metrics.data?.items ?? [];
    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((metric) =>
      `${metric.name} ${metric.code} ${metric.aliases.join(" ")} ${metric.definition}`
        .toLowerCase()
        .includes(needle),
    );
  }, [metrics.data?.items, query]);

  const selected =
    filtered.find((metric) => metric.id === selectedId) ??
    metrics.data?.items.find((metric) => metric.id === selectedId) ??
    filtered[0] ??
    null;

  function startCreate() {
    setEditingId("new");
    setForm(emptyForm);
    setFormError(null);
  }

  function startEdit(metric: Metric) {
    setEditingId(metric.id);
    setForm(metricToForm(metric));
    setFormError(null);
  }

  const saveMetric = useMutation({
    mutationFn: async () => {
      if (!dataSourceId) throw new Error("请先选择数据源。");
      let dimensions: Array<Record<string, string>>;
      let joins: Array<Record<string, string>>;
      try {
        dimensions = parseObjectList(form.dimensions, "维度配置");
        joins = parseObjectList(form.joins, "Join 配置");
      } catch (error) {
        throw new Error(error instanceof Error ? error.message : "JSON 配置格式错误。");
      }
      const payload: MetricPayload = {
        data_source_id: dataSourceId,
        code: form.code.trim(),
        name: form.name.trim(),
        aliases: splitList(form.aliases),
        definition: form.definition.trim(),
        sql_expression: form.sql_expression.trim(),
        query_from: form.query_from.trim(),
        joins,
        dimensions,
        default_filters: form.default_filters
          .split("\n")
          .map((item) => item.trim())
          .filter(Boolean),
        time_field: form.time_field.trim() || null,
        source_tables: splitList(form.source_tables),
        owner: form.owner.trim() || "未指定",
        status: form.status,
      };
      return editingId && editingId !== "new"
        ? api.updateMetric(editingId, payload)
        : api.createMetric(payload);
    },
    onSuccess: (metric) => {
      setFormError(null);
      setEditingId(null);
      setSelectedId(metric.id);
      queryClient.invalidateQueries({ queryKey: ["metrics", dataSourceId] });
      queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
    },
    onError: (error) => {
      setFormError(error instanceof Error ? error.message : "指标保存失败。");
    },
  });

  const publishMetric = useMutation({
    mutationFn: (metricId: string) => api.publishMetric(metricId),
    onSuccess: (metric) => {
      setSelectedId(metric.id);
      queryClient.invalidateQueries({ queryKey: ["metrics", dataSourceId] });
      queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
    },
    onError: (error) => {
      setFormError(error instanceof Error ? error.message : "指标发布失败。");
    },
  });

  if (metrics.isLoading || sources.isLoading) {
    return <LoadingState label="正在加载语义层" />;
  }

  return (
    <div className="page-container">
      <PageHeader
        eyebrow="数据管理员"
        title="语义中心"
        description="按数据源维护指标、SQL 表达式、维度、默认过滤和别名。运行时只加载已发布指标。"
        actions={
          <button
            type="button"
            className="primary-button"
            onClick={startCreate}
            disabled={!dataSourceId}
          >
            <Plus size={16} aria-hidden="true" />
            新增指标
          </button>
        }
      />

      <div className="management-layout semantic-layout">
        <section className="data-panel">
          <div className="data-panel-toolbar semantic-toolbar">
            <label className="search-field wide">
              <Search size={15} aria-hidden="true" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索指标、别名或口径"
                aria-label="搜索指标"
              />
            </label>
            <select
              className="compact-select"
              value={dataSourceId ?? ""}
              onChange={(event) => setDataSourceId(event.target.value || null)}
              aria-label="选择数据源"
            >
              {(sources.data?.items ?? []).map((source) => (
                <option value={source.id} key={source.id}>
                  {source.name}
                </option>
              ))}
            </select>
            <span className="panel-caption">
              {metrics.data?.items.filter((item) => item.status === "published").length ?? 0}{" "}
              个已发布
            </span>
          </div>

          <div className="table-scroller">
            <table className="management-table">
              <thead>
                <tr>
                  <th>指标</th>
                  <th>口径</th>
                  <th>来源表</th>
                  <th>负责人</th>
                  <th>版本</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((metric) => (
                  <tr
                    key={metric.id}
                    className={selected?.id === metric.id ? "selected-row" : ""}
                    onClick={() => {
                      setSelectedId(metric.id);
                      setEditingId(null);
                    }}
                  >
                    <td>
                      <strong>{metric.name}</strong>
                      <span className="table-subline">{metric.code}</span>
                    </td>
                    <td className="definition-cell">{metric.definition}</td>
                    <td>{metric.source_tables.join(", ")}</td>
                    <td>{metric.owner}</td>
                    <td>v{metric.version}</td>
                    <td>
                      <span
                        className={`status-badge ${
                          metric.status === "published"
                            ? "status-success"
                            : "status-warning"
                        }`}
                      >
                        {metric.status === "published" ? "已发布" : "草稿"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <aside className="metric-detail-panel semantic-detail">
          {editingId ? (
            <>
              <div className="detail-panel-toolbar">
                <div>
                  <span className="eyebrow">指标编辑器</span>
                  <h2>{editingId === "new" ? "新增指标" : "编辑指标"}</h2>
                </div>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => {
                    setEditingId(null);
                    setFormError(null);
                  }}
                  aria-label="关闭指标编辑器"
                >
                  <X size={17} />
                </button>
              </div>
              <div className="metric-form">
                <label className="form-field">
                  <span>指标编码</span>
                  <input
                    value={form.code}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, code: event.target.value }))
                    }
                    placeholder="gmv"
                  />
                </label>
                <label className="form-field">
                  <span>指标名称</span>
                  <input
                    value={form.name}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, name: event.target.value }))
                    }
                    placeholder="GMV"
                  />
                </label>
                <label className="form-field">
                  <span>别名</span>
                  <input
                    value={form.aliases}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, aliases: event.target.value }))
                    }
                    placeholder="成交额, 销售额"
                  />
                </label>
                <label className="form-field">
                  <span>来源表</span>
                  <input
                    value={form.source_tables}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        source_tables: event.target.value,
                      }))
                    }
                    placeholder="orders, channels"
                  />
                </label>
                <label className="form-field">
                  <span>口径说明</span>
                  <textarea
                    value={form.definition}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, definition: event.target.value }))
                    }
                    rows={3}
                  />
                </label>
                <label className="form-field">
                  <span>SQL 表达式</span>
                  <textarea
                    className="mono-input"
                    value={form.sql_expression}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        sql_expression: event.target.value,
                      }))
                    }
                    rows={3}
                    placeholder="ROUND(SUM(o.gmv), 2) AS gmv"
                  />
                </label>
                <label className="form-field">
                  <span>FROM 子句</span>
                  <input
                    className="mono-input"
                    value={form.query_from}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, query_from: event.target.value }))
                    }
                    placeholder="orders AS o"
                  />
                </label>
                <label className="form-field">
                  <span>时间字段</span>
                  <input
                    value={form.time_field}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, time_field: event.target.value }))
                    }
                    placeholder="paid_at"
                  />
                </label>
                <label className="form-field">
                  <span>负责人</span>
                  <input
                    value={form.owner}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, owner: event.target.value }))
                    }
                  />
                </label>
                <label className="form-field">
                  <span>默认过滤（每行一条）</span>
                  <textarea
                    className="mono-input"
                    value={form.default_filters}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        default_filters: event.target.value,
                      }))
                    }
                    rows={3}
                    placeholder="o.status = 'paid'"
                  />
                </label>
                <details className="advanced-config">
                  <summary>维度与 Join JSON</summary>
                  <label className="form-field">
                    <span>维度配置</span>
                    <textarea
                      className="mono-input"
                      value={form.dimensions}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          dimensions: event.target.value,
                        }))
                      }
                      rows={6}
                    />
                  </label>
                  <label className="form-field">
                    <span>Join 配置</span>
                    <textarea
                      className="mono-input"
                      value={form.joins}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, joins: event.target.value }))
                      }
                      rows={4}
                    />
                  </label>
                </details>
              </div>
              {formError ? <p className="form-error">{formError}</p> : null}
              <div className="form-actions stacked">
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => saveMetric.mutate()}
                  disabled={
                    !form.code.trim() ||
                    !form.name.trim() ||
                    !form.sql_expression.trim() ||
                    !form.query_from.trim() ||
                    saveMetric.isPending
                  }
                >
                  {saveMetric.isPending ? (
                    <LoaderCircle size={16} className="spin" />
                  ) : (
                    <Save size={16} />
                  )}
                  保存草稿
                </button>
              </div>
            </>
          ) : selected ? (
            <>
              <div className="metric-detail-icon">
                <BookOpenCheck size={20} aria-hidden="true" />
              </div>
              <span className="eyebrow">指标详情</span>
              <h2>{selected.name}</h2>
              <p>{selected.definition}</p>
              <dl className="detail-list">
                <div>
                  <dt>别名</dt>
                  <dd>{selected.aliases.join("、")}</dd>
                </div>
                <div>
                  <dt>时间字段</dt>
                  <dd>{selected.time_field ?? "未配置"}</dd>
                </div>
                <div>
                  <dt>来源表</dt>
                  <dd>
                    <TableProperties size={14} aria-hidden="true" />{" "}
                    {selected.source_tables.join(", ")}
                  </dd>
                </div>
                <div>
                  <dt>当前版本</dt>
                  <dd>v{selected.version}</dd>
                </div>
                <div>
                  <dt>状态</dt>
                  <dd>{selected.status === "published" ? "已发布" : "草稿"}</dd>
                </div>
              </dl>
              <pre className="metric-sql-preview">{selected.sql_expression}</pre>
              {formError ? <p className="form-error">{formError}</p> : null}
              <div className="form-actions stacked">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => startEdit(selected)}
                >
                  <Pencil size={15} />
                  编辑指标
                </button>
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => publishMetric.mutate(selected.id)}
                  disabled={
                    selected.status === "published" || publishMetric.isPending
                  }
                >
                  {publishMetric.isPending ? (
                    <LoaderCircle size={15} className="spin" />
                  ) : (
                    <CheckCircle2 size={15} />
                  )}
                  {selected.status === "published" ? "已发布" : "发布指标"}
                </button>
              </div>
              <div className="version-note">
                <strong>发布规则</strong>
                <p>保存会生成新版本；发布后新的查询才可使用该指标，历史运行继续保留原证据链。</p>
              </div>
            </>
          ) : (
            <p className="empty-inline">该数据源还没有指标，请新增并发布。</p>
          )}
        </aside>
      </div>
    </div>
  );
}
