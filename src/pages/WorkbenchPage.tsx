import {
  lazy,
  type ReactNode,
  Suspense,
  type FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  Check,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  Database,
  FileSearch,
  LoaderCircle,
  MessageSquarePlus,
  LineChart,
  PieChart,
  Plus,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Table2,
  X,
} from "lucide-react";
import { api, ApiError } from "../api";
import { EmptyState, LoadingState, PageHeader, RiskBadge, StatusBadge } from "../components";
import { formatCell, formatDate, formatNumber, statusLabel } from "../format";
import type { QueryRun, SessionDetail, SessionSummary } from "../types";

const ChartView = lazy(() => import("../ChartView"));
type ChartMode = "table" | "bar" | "line" | "pie";

const stageOrder = [
  ["retrieving", "检索语义"],
  ["generating", "生成 SQL"],
  ["validating", "安全校验"],
  ["awaiting_confirmation", "人工确认"],
  ["executing", "只读执行"],
  ["completed", "结果解读"],
] as const;

function replaceRun(session: SessionDetail, run: QueryRun): SessionDetail {
  const runs = [run, ...session.runs.filter((item) => item.id !== run.id)];
  return {
    ...session,
    runs,
    current_run: run,
    updated_at: run.updated_at,
  };
}

function RunStageRail({ status }: { status: QueryRun["status"] }) {
  const currentIndex = stageOrder.findIndex(([key]) => key === status);
  const isDone = status === "completed";
  const isError = status === "failed" || status === "rejected";
  return (
    <ol className={`stage-rail ${isError ? "has-error" : ""}`} aria-label="查询处理阶段">
      {stageOrder.map(([key, label], index) => {
        const done = isDone || (currentIndex >= 0 && index < currentIndex);
        const active = key === status;
        return (
          <li key={key} className={done ? "done" : active ? "active" : ""}>
            <span className="stage-dot">
              {done ? (
                <Check size={12} aria-hidden="true" />
              ) : active ? (
                <LoaderCircle size={12} className="spin" aria-hidden="true" />
              ) : null}
            </span>
            <span>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

function ClarificationPanel({
  run,
  onChoose,
  pending,
}: {
  run: QueryRun;
  onChoose: (optionId: string) => void;
  pending: boolean;
}) {
  if (!run.clarification) return null;
  return (
    <section className="resolution-panel">
      <div className="panel-heading">
        <div>
          <span className="eyebrow">口径澄清</span>
          <h2>{run.clarification.title}</h2>
          <p>{run.clarification.message}</p>
        </div>
        <RiskBadge risk={run.risk_level} />
      </div>
      <div className="option-grid">
        {run.clarification.options.map((option) => (
          <button
            className="option-button"
            key={option.id}
            type="button"
            onClick={() => onChoose(option.id)}
            disabled={pending}
          >
            <span>{option.label}</span>
            <small>{option.definition}</small>
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        ))}
      </div>
    </section>
  );
}

function SqlReviewPanel({
  run,
  onConfirm,
  onUpdate,
  confirming,
  updating,
  error,
}: {
  run: QueryRun;
  onConfirm: () => void;
  onUpdate: (sql: string) => void;
  confirming: boolean;
  updating: boolean;
  error: string | null;
}) {
  const [sqlText, setSqlText] = useState(run.sql.text ?? "");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setSqlText(run.sql.text ?? "");
  }, [run.id, run.sql.text]);

  const dirty = sqlText.trim() !== (run.sql.text ?? "").trim();
  const canConfirm =
    run.status === "awaiting_confirmation" && run.confirmation?.token && run.sql.hash;

  async function copySql() {
    await navigator.clipboard.writeText(sqlText);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }

  return (
    <section className="review-panel">
      <div className="panel-heading review-heading">
        <div>
          <span className="eyebrow">Ask first</span>
          <h2>SQL 审核与执行确认</h2>
          <p>系统已完成只读、对象权限、LIMIT 与风险校验。请确认口径后执行。</p>
        </div>
        <div className="review-badges">
          <RiskBadge risk={run.risk_level} />
          <StatusBadge status={run.status} />
        </div>
      </div>

      <div className="review-metrics">
        <div>
          <span>组合置信度</span>
          <strong>{Math.round(run.confidence * 100)}%</strong>
        </div>
        <div>
          <span>预计扫描行数</span>
          <strong>{formatNumber(run.validation.estimated_rows ?? 0)}</strong>
        </div>
        <div>
          <span>已应用规则</span>
          <strong>{run.validation.rules?.length ?? 0}</strong>
        </div>
        <div>
          <span>确认有效期</span>
          <strong>15 分钟</strong>
        </div>
      </div>

      <div className="sql-editor-shell">
        <div className="sql-editor-toolbar">
          <span>SQLite 演示方言 · 只读</span>
          <button type="button" className="subtle-button" onClick={copySql}>
            {copied ? <Check size={15} aria-hidden="true" /> : <Clipboard size={15} aria-hidden="true" />}
            {copied ? "已复制" : "复制 SQL"}
          </button>
        </div>
        <textarea
          className="sql-editor"
          value={sqlText}
          onChange={(event) => setSqlText(event.target.value)}
          spellCheck={false}
          aria-label="可编辑 SQL"
        />
      </div>

      <div className="review-grid">
        <div>
          <h3>关键假设</h3>
          <ul className="assumption-list">
            {run.sql.assumptions.map((assumption) => (
              <li key={assumption}>{assumption}</li>
            ))}
          </ul>
        </div>
        <div>
          <h3>校验规则</h3>
          <div className="rule-list">
            {(run.validation.rules ?? []).map((rule) => (
              <span key={rule}>
                <Check size={13} aria-hidden="true" />
                {rule}
              </span>
            ))}
          </div>
        </div>
      </div>

      {error ? (
        <div className="inline-error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          {error}
        </div>
      ) : null}

      <div className="review-actions">
        <button
          className="secondary-button"
          type="button"
          onClick={() => onUpdate(sqlText)}
          disabled={!dirty || updating || confirming}
        >
          {updating ? <LoaderCircle size={16} className="spin" /> : <ShieldAlert size={16} />}
          重新校验 SQL
        </button>
        <button
          className="primary-button"
          type="button"
          onClick={onConfirm}
          disabled={!canConfirm || confirming || updating}
        >
          {confirming ? <LoaderCircle size={16} className="spin" /> : <PlayIcon />}
          {confirming ? "执行中" : "确认并执行"}
        </button>
      </div>
    </section>
  );
}

function PlayIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4.5 2.8v10.4L13 8 4.5 2.8Z" fill="currentColor" />
    </svg>
  );
}

function FeedbackBox({
  run,
  field,
  onClose,
}: {
  run: QueryRun;
  field: string;
  onClose: () => void;
}) {
  const [type, setType] = useState("wrong_definition");
  const [comment, setComment] = useState("");
  const [state, setState] = useState<"idle" | "submitting" | "success" | "error">("idle");
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!comment.trim()) return;
    setState("submitting");
    try {
      await api.feedback(run.id, {
        field_name: field,
        feedback_type: type,
        comment: comment.trim(),
      });
      setState("success");
      setMessage("反馈已记录，将进入字段级质量闭环。");
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : "提交失败");
    }
  }

  return (
    <form className="feedback-box" onSubmit={submit}>
      <div className="feedback-heading">
        <div>
          <strong>反馈字段：{field}</strong>
          <span>记录字段口径、错误值或缺失原因。</span>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="关闭字段反馈">
          <X size={17} />
        </button>
      </div>
      <label>
        问题类型
        <select value={type} onChange={(event) => setType(event.target.value)}>
          <option value="wrong_definition">口径错误</option>
          <option value="wrong_value">数值错误</option>
          <option value="missing_value">字段缺失</option>
          <option value="other">其他</option>
        </select>
      </label>
      <label>
        说明
        <textarea
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          placeholder="说明期望口径或最终采用值"
          maxLength={2000}
        />
      </label>
      {state === "success" || state === "error" ? (
        <p className={state === "error" ? "form-error" : "form-success"}>{message}</p>
      ) : null}
      <button
        className="secondary-button"
        type="submit"
        disabled={!comment.trim() || state === "submitting" || state === "success"}
      >
        {state === "submitting" ? <LoaderCircle size={15} className="spin" /> : <MessageSquarePlus size={15} />}
        提交反馈
      </button>
    </form>
  );
}

function ResultPanel({ run }: { run: QueryRun }) {
  const result = run.result;
  const [page, setPage] = useState(1);
  const [feedbackField, setFeedbackField] = useState<string | null>(null);
  const [chartMode, setChartMode] = useState<ChartMode>("table");
  const pageSize = 25;
  const resultPage = useQuery({
    queryKey: ["results", result?.execution_id, page],
    queryFn: () => api.results(result!.execution_id, page, pageSize),
    enabled: Boolean(result?.execution_id),
    placeholderData: page === 1 ? undefined : (previous) => previous,
  });
  const total = resultPage.data?.total ?? result?.row_count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const rows = resultPage.data?.rows ?? (page === 1 ? result?.rows : []) ?? [];
  const chartResult = useQuery({
    queryKey: ["chart-results", result?.execution_id],
    queryFn: () => api.results(result!.execution_id, 1, 100),
    enabled: Boolean(result?.execution_id) && chartMode !== "table",
  });
  const chartRows = chartResult.data?.rows ?? result?.rows ?? [];

  if (!result) return null;

  const chartOptions: Array<{ value: ChartMode; label: string; icon: ReactNode }> = [
    { value: "table", label: "表格", icon: <Table2 size={15} /> },
    { value: "bar", label: "柱状图", icon: <BarChart3 size={15} /> },
    { value: "line", label: "折线图", icon: <LineChart size={15} /> },
    { value: "pie", label: "饼图", icon: <PieChart size={15} /> },
  ];

  return (
    <section className="result-panel">
      <div className="result-summary">
        <div className="result-icon">
          <Sparkles size={20} aria-hidden="true" />
        </div>
        <div>
          <span className="eyebrow">分析结论</span>
          <h2>{result.narrative}</h2>
          <p>
            返回 {result.row_count} 行 · 执行 {result.elapsed_ms} ms
            {result.truncated ? " · 结果已截断" : ""}
          </p>
        </div>
      </div>

      <div className="result-view-bar">
        <div>
          <h3>结果表达</h3>
          <span>图表与数据表共用同一结果集</span>
        </div>
        <div className="chart-switcher" role="group" aria-label="切换结果表达">
          {chartOptions.map((option) => (
            <button
              type="button"
              key={option.value}
              className={chartMode === option.value ? "active" : ""}
              onClick={() => setChartMode(option.value)}
              aria-pressed={chartMode === option.value}
            >
              {option.icon}
              <span>{option.label}</span>
            </button>
          ))}
        </div>
      </div>

      {chartMode !== "table" ? (
        <div className="chart-shell">
          {chartResult.isFetching ? (
            <div className="chart-loading">
              <LoaderCircle size={16} className="spin" aria-hidden="true" />
              正在准备图表数据
            </div>
          ) : (
            <Suspense
              fallback={
                <div className="chart-loading">
                  <LoaderCircle size={16} className="spin" aria-hidden="true" />
                  正在加载图表组件
                </div>
              }
            >
              <ChartView
                columns={result.columns}
                rows={chartRows}
                mode={chartMode}
              />
            </Suspense>
          )}
        </div>
      ) : null}

      <div className="result-table-header">
        <div>
          <h3>查询结果</h3>
          <span>服务端分页取数，当前页面仅渲染 25 行</span>
        </div>
        <span className="table-count">
          <Table2 size={15} aria-hidden="true" />
          {total} 行
        </span>
      </div>

      <div className="table-scroller">
        <table className="result-table">
          <thead>
            <tr>
              {result.columns.map((column) => (
                <th key={column}>
                  <span>{column}</span>
                  <button
                    type="button"
                    className="field-feedback-button"
                    onClick={() => setFeedbackField(column)}
                    aria-label={`反馈字段 ${column}`}
                    title={`反馈字段 ${column}`}
                  >
                    <MessageSquarePlus size={14} />
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={`${page}-${index}`}>
                {result.columns.map((column) => (
                  <td key={column} className={typeof row[column] === "number" ? "numeric-cell" : ""}>
                    {formatCell(row[column])}
                  </td>
                ))}
              </tr>
            ))}
            {resultPage.isFetching ? (
              <tr>
                <td colSpan={result.columns.length} className="table-loading-cell">
                  <LoaderCircle size={15} className="spin" aria-hidden="true" />
                  正在读取分页结果
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div className="table-pagination">
        <span>
          第 {page} / {totalPages} 页
        </span>
        <div>
          <button
            type="button"
            className="icon-button"
            onClick={() => setPage((value) => Math.max(1, value - 1))}
            disabled={page <= 1}
            aria-label="上一页"
          >
            <ChevronLeft size={17} />
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
            disabled={page >= totalPages}
            aria-label="下一页"
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </div>

      {feedbackField ? (
        <FeedbackBox run={run} field={feedbackField} onClose={() => setFeedbackField(null)} />
      ) : null}
    </section>
  );
}

function ErrorPanel({ run }: { run: QueryRun }) {
  if (!run.error && run.status !== "rejected") return null;
  return (
    <section className="error-panel" role="alert">
      <AlertCircle size={20} aria-hidden="true" />
      <div>
        <h2>{run.status === "rejected" ? "安全规则拒绝执行" : "暂时无法完成查询"}</h2>
        <p>{run.error?.message ?? "请修改问题或 SQL 后重试。"}</p>
        {run.error?.code ? <code>{run.error.code}</code> : null}
      </div>
    </section>
  );
}

function Inspector({
  run,
  examples,
}: {
  run: QueryRun | null;
  examples: string[];
}) {
  return (
    <aside className="inspection-panel" aria-label="查询上下文">
      <div className="inspector-header">
        <div>
          <span className="eyebrow">可追溯上下文</span>
          <h2>证据与版本</h2>
        </div>
        <FileSearch size={19} aria-hidden="true" />
      </div>

      {run ? (
        <>
          <section className="inspector-section">
            <h3>运行状态</h3>
            <dl className="detail-list">
              <div>
                <dt>状态</dt>
                <dd>
                  <StatusBadge status={run.status} />
                </dd>
              </div>
              <div>
                <dt>风险</dt>
                <dd>
                  <RiskBadge risk={run.risk_level} />
                </dd>
              </div>
              <div>
                <dt>置信度</dt>
                <dd>{Math.round(run.confidence * 100)}%</dd>
              </div>
              <div>
                <dt>数据源</dt>
                <dd>{run.data_source}</dd>
              </div>
            </dl>
          </section>

          <section className="inspector-section">
            <h3>命中语义</h3>
            <div className="evidence-list">
              {run.sql.evidence.map((item) => (
                <div key={`${item.type}-${item.id}`} className="evidence-item">
                  <span>{item.type === "metric" ? "指标" : "数据表"}</span>
                  <strong>{item.label}</strong>
                  <p>{item.definition}</p>
                  {item.version ? <small>v{item.version}</small> : null}
                </div>
              ))}
            </div>
          </section>

          <section className="inspector-section">
            <h3>版本链</h3>
            <dl className="detail-list compact">
              <div>
                <dt>SQL 哈希</dt>
                <dd className="mono ellipsis">{run.sql.hash?.slice(0, 20) ?? "待生成"}</dd>
              </div>
              <div>
                <dt>语义版本</dt>
                <dd>sem-2026.12.07-3</dd>
              </div>
              <div>
                <dt>规则版本</dt>
                <dd>guard-v1.0</dd>
              </div>
              <div>
                <dt>模型</dt>
                <dd>deterministic-demo</dd>
              </div>
            </dl>
          </section>
        </>
      ) : (
        <section className="inspector-section">
          <h3>可以这样问</h3>
          <ul className="example-list">
            {examples.map((example) => (
              <li key={example}>{example}</li>
            ))}
          </ul>
          <p className="inspector-note">系统只使用已发布指标和权限内字段，不会自由扫描整库。</p>
        </section>
      )}
    </aside>
  );
}

function SessionRail({
  sessions,
  selectedId,
  onSelect,
  onNew,
  creating,
}: {
  sessions: SessionSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  creating: boolean;
}) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(
    () =>
      sessions.filter((session) =>
        `${session.title} ${session.last_question ?? ""}`
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
      ),
    [sessions, query],
  );

  return (
    <aside className="session-rail" aria-label="查询会话">
      <div className="session-rail-header">
        <div>
          <span className="eyebrow">工作区</span>
          <h2>查询会话</h2>
        </div>
        <button
          className="icon-button"
          type="button"
          onClick={onNew}
          disabled={creating}
          aria-label="新建查询会话"
          title="新建查询会话"
        >
          {creating ? <LoaderCircle size={17} className="spin" /> : <Plus size={18} />}
        </button>
      </div>

      <label className="search-field">
        <Search size={15} aria-hidden="true" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索会话"
          aria-label="搜索查询会话"
        />
      </label>

      <div className="session-list">
        {filtered.map((session) => (
          <button
            type="button"
            key={session.id}
            className={`session-item ${selectedId === session.id ? "active" : ""}`}
            onClick={() => onSelect(session.id)}
          >
            <span className="session-title">{session.title}</span>
            <span className="session-meta">
              <span>{formatDate(session.updated_at)}</span>
              <span>{statusLabel(session.last_status)}</span>
            </span>
          </button>
        ))}
        {!filtered.length ? <p className="session-empty">没有匹配的会话</p> : null}
      </div>
    </aside>
  );
}

export function WorkbenchPage() {
  const queryClient = useQueryClient();
  const bootstrap = useQuery({ queryKey: ["bootstrap"], queryFn: api.bootstrap });
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
    () => localStorage.getItem("dataquery-selected-session"),
  );
  const [question, setQuestion] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [selectedDataSourceId, setSelectedDataSourceId] = useState<string | null>(
    null,
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const previousRunStatus = useRef<QueryRun["status"] | null>(null);

  useEffect(() => {
    const sessions = bootstrap.data?.sessions ?? [];
    if (!selectedSessionId && sessions[0]) {
      setSelectedSessionId(sessions[0].id);
    }
  }, [bootstrap.data?.sessions, selectedSessionId]);

  useEffect(() => {
    if (!selectedDataSourceId && bootstrap.data) {
      setSelectedDataSourceId(bootstrap.data.active_data_source_id);
    }
  }, [bootstrap.data, selectedDataSourceId]);

  useEffect(() => {
    if (selectedSessionId) {
      localStorage.setItem("dataquery-selected-session", selectedSessionId);
    }
  }, [selectedSessionId]);

  const sessionQuery = useQuery({
    queryKey: ["session", selectedSessionId],
    queryFn: () => api.session(selectedSessionId!),
    enabled: Boolean(selectedSessionId),
  });

  useEffect(() => {
    if (sessionQuery.data?.data_source_id) {
      setSelectedDataSourceId(sessionQuery.data.data_source_id);
    }
  }, [sessionQuery.data?.data_source_id, sessionQuery.data?.id]);

  useEffect(() => {
    previousRunStatus.current = null;
    scrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [selectedSessionId]);

  useEffect(() => {
    const run = sessionQuery.data?.current_run;
    if (!run) {
      previousRunStatus.current = null;
      return;
    }
    if (previousRunStatus.current === null) {
      scrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
    } else if (previousRunStatus.current !== run.status) {
      scrollRef.current?.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: "smooth",
      });
    }
    previousRunStatus.current = run.status;
  }, [sessionQuery.data?.current_run]);

  const createSession = useMutation({
    mutationFn: (dataSourceId?: string | null) =>
      api.createSession("新会话", dataSourceId),
    onSuccess: (session) => {
      setSelectedSessionId(session.id);
      queryClient.setQueryData(["session", session.id], session);
      queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
    },
  });

  const submit = useMutation({
    mutationFn: async ({
      sessionId,
      content,
      dataSourceId,
    }: {
      sessionId: string;
      content: string;
      dataSourceId?: string | null;
    }) => api.submitQuestion(sessionId, content, dataSourceId),
  });

  const clarify = useMutation({
    mutationFn: ({ runId, optionId }: { runId: string; optionId: string }) =>
      api.clarify(runId, optionId),
    onSuccess: (run) => {
      queryClient.setQueryData<SessionDetail>(["session", run.session_id], (previous) =>
        previous ? replaceRun(previous, run) : previous,
      );
    },
  });

  const updateSql = useMutation({
    mutationFn: ({ runId, sql }: { runId: string; sql: string }) =>
      api.updateSql(runId, sql),
    onSuccess: (run) => {
      setReviewError(null);
      queryClient.setQueryData<SessionDetail>(["session", run.session_id], (previous) =>
        previous ? replaceRun(previous, run) : previous,
      );
    },
    onError: (error) => {
      setReviewError(error instanceof Error ? error.message : "SQL 校验失败");
    },
  });

  const confirm = useMutation({
    mutationFn: ({
      runId,
      token,
      sqlHash,
    }: {
      runId: string;
      token: string;
      sqlHash: string;
    }) => api.confirm(runId, token, sqlHash),
    onSuccess: (run) => {
      setReviewError(null);
      queryClient.setQueryData<SessionDetail>(["session", run.session_id], (previous) => {
        if (!previous) return previous;
        const updated = replaceRun(previous, run);
        if (run.result?.narrative) {
          updated.messages = [
            ...previous.messages,
            {
              id: `assistant-${run.id}`,
              role: "assistant",
              content: run.result.narrative,
              run_id: run.id,
              created_at: run.updated_at,
            },
          ];
        }
        return updated;
      });
      queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
    },
    onError: (error) => {
      setReviewError(error instanceof Error ? error.message : "执行失败");
    },
  });

  const session = sessionQuery.data ?? null;
  const currentRun = session?.current_run ?? null;
  const userMessages = session?.messages.filter((message) => message.role === "user") ?? [];

  async function createAndSelect() {
    setSubmitError(null);
    const created = await createSession.mutateAsync(selectedDataSourceId);
    return created.id;
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const content = question.trim();
    if (!content || submit.isPending) return;
    setSubmitError(null);
    try {
      const sessionId = selectedSessionId ?? (await createAndSelect());
      const run = await submit.mutateAsync({
        sessionId,
        content,
        dataSourceId: selectedDataSourceId,
      });
      queryClient.setQueryData<SessionDetail>(["session", sessionId], (previous) => {
        if (!previous) return previous;
        const messages = [
          ...previous.messages,
          {
            id: `user-${run.id}`,
            role: "user" as const,
            content,
            run_id: run.id,
            created_at: run.created_at,
          },
        ];
        return {
          ...replaceRun(previous, run),
          messages,
        };
      });
      setQuestion("");
      queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
    } catch (error) {
      setSubmitError(error instanceof ApiError ? error.message : "查询提交失败");
    }
  }

  function handleConfirm() {
    if (!currentRun?.confirmation?.token || !currentRun.sql.hash) return;
    confirm.mutate({
      runId: currentRun.id,
      token: currentRun.confirmation.token,
      sqlHash: currentRun.sql.hash,
    });
  }

  if (bootstrap.isLoading) {
    return <LoadingState label="正在加载数据源与语义层" />;
  }

  if (bootstrap.isError || !bootstrap.data) {
    return (
      <div className="page-container">
        <EmptyState
          title="无法连接后端"
          description="请确认 FastAPI 服务已在 127.0.0.1:8000 启动。"
          icon={<Database size={22} />}
        />
      </div>
    );
  }

  const selectedDataSource =
    bootstrap.data.data_sources.find((source) => source.id === selectedDataSourceId) ??
    bootstrap.data.data_source;

  return (
    <div className="workbench-page">
      <div className="workbench-topbar">
        <div>
          <span className="live-dot" />
          <Database size={14} aria-hidden="true" />
          <select
            className="source-select"
            value={selectedDataSourceId ?? selectedDataSource.id}
            onChange={(event) => setSelectedDataSourceId(event.target.value)}
            aria-label="选择分析数据源"
          >
            {bootstrap.data.data_sources.map((source) => (
              <option value={source.id} key={source.id}>
                {source.name}
              </option>
            ))}
          </select>
          <span>Schema v{selectedDataSource.schema_version}</span>
        </div>
        <div className="topbar-meta">
          <span>
            {selectedDataSource.readonly_verified_at ? "只读连接已验证" : "待验证连接"}
          </span>
          <span>全部 SQL 人工确认</span>
        </div>
      </div>

      <div className="workbench-grid">
        <SessionRail
          sessions={bootstrap.data.sessions}
          selectedId={selectedSessionId}
          onSelect={setSelectedSessionId}
          onNew={() => createSession.mutate(selectedDataSourceId)}
          creating={createSession.isPending}
        />

        <section className="conversation-panel">
          <div className="conversation-header">
            <div>
              <span className="eyebrow">受控问数</span>
              <h1>{session?.title ?? "新建分析"}</h1>
            </div>
            <select
              className="mobile-session-select"
              value={selectedSessionId ?? ""}
              onChange={(event) => setSelectedSessionId(event.target.value || null)}
              aria-label="选择查询会话"
            >
              <option value="">新会话</option>
              {bootstrap.data.sessions.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </div>

          <div className="conversation-scroll" ref={scrollRef}>
            {!userMessages.length ? (
              <div className="conversation-empty">
                <div className="empty-brand">
                  <Sparkles size={24} aria-hidden="true" />
                </div>
                <h2>用业务语言问数，先审核 SQL，再执行</h2>
                <p>已连接权限内语义层。系统会展示指标口径、关键假设和只读 SQL。</p>
                <div className="example-grid">
                  {bootstrap.data.examples.map((example) => (
                    <button
                      type="button"
                      key={example}
                      onClick={() => setQuestion(example)}
                      className="example-button"
                    >
                      <span>{example}</span>
                      <ArrowRight size={15} aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {userMessages.map((message) => (
              <div className="user-message" key={message.id}>
                <div className="message-meta">
                  <span>{bootstrap.data.user.name}</span>
                  <span>{formatDate(message.created_at)}</span>
                </div>
                <p>{message.content}</p>
              </div>
            ))}

            {currentRun ? (
              <div className="run-stack" key={currentRun.id}>
                <RunStageRail status={currentRun.status} />
                {currentRun.status === "clarifying" ? (
                  <ClarificationPanel
                    run={currentRun}
                    onChoose={(optionId) =>
                      clarify.mutate({ runId: currentRun.id, optionId })
                    }
                    pending={clarify.isPending}
                  />
                ) : null}
                {currentRun.status === "awaiting_confirmation" ||
                (currentRun.sql.text && currentRun.status === "rejected") ? (
                  <SqlReviewPanel
                    key={currentRun.id}
                    run={currentRun}
                    onConfirm={handleConfirm}
                    onUpdate={(sql) => updateSql.mutate({ runId: currentRun.id, sql })}
                    confirming={confirm.isPending}
                    updating={updateSql.isPending}
                    error={reviewError}
                  />
                ) : null}
                {currentRun.result ? <ResultPanel run={currentRun} /> : null}
                <ErrorPanel run={currentRun} />
              </div>
            ) : null}
          </div>

          <form className="composer" onSubmit={handleSubmit}>
            <label htmlFor="question-input">描述你要分析的问题</label>
            <div className="composer-box">
              <textarea
                id="question-input"
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                placeholder="例如：上周各渠道 GMV"
                rows={2}
                maxLength={2000}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
              />
              <button
                type="submit"
                className="send-button"
                disabled={!question.trim() || submit.isPending || createSession.isPending}
                aria-label="提交问题"
              >
                {submit.isPending ? <LoaderCircle size={18} className="spin" /> : <Send size={18} />}
              </button>
            </div>
            <div className="composer-footer">
              <span>{question.length} / 2000</span>
              <span>默认近 30 天 · Enter 提交，Shift + Enter 换行</span>
            </div>
            {submitError ? (
              <p className="form-error" role="alert">
                {submitError}
              </p>
            ) : null}
          </form>
        </section>

        <Inspector run={currentRun} examples={bootstrap.data.examples} />
      </div>
    </div>
  );
}

