import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ScrollText, Search } from "lucide-react";
import { api } from "../api";
import { LoadingState, PageHeader, StatusBadge } from "../components";
import { formatDate } from "../format";

export function AuditPage() {
  const audit = useQuery({ queryKey: ["audit"], queryFn: api.auditEvents });
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const items = audit.data?.items ?? [];
    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((event) =>
      `${event.action} ${event.resource_type} ${event.resource_id} ${event.trace_id}`
        .toLowerCase()
        .includes(needle),
    );
  }, [audit.data?.items, query]);

  if (audit.isLoading) {
    return <LoadingState label="正在读取审计日志" />;
  }

  return (
    <div className="page-container">
      <PageHeader
        eyebrow="审计与合规"
        title="审计中心"
        description="问题、SQL、确认、执行、反馈和版本链统一追加记录。日志内容在入库前完成脱敏。"
        actions={
          <div className="header-stat">
            <strong>{audit.data?.items.length ?? 0}</strong>
            <span>最近事件</span>
          </div>
        }
      />

      <section className="data-panel">
        <div className="data-panel-toolbar">
          <label className="search-field wide">
            <Search size={15} aria-hidden="true" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索动作、资源或 trace_id"
              aria-label="搜索审计事件"
            />
          </label>
          <span className="panel-caption">最近 100 条</span>
        </div>

        <div className="table-scroller">
          <table className="management-table audit-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>动作</th>
                <th>资源</th>
                <th>结果</th>
                <th>风险</th>
                <th>操作人</th>
                <th>Trace</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((event) => (
                <tr key={event.id}>
                  <td>{formatDate(event.created_at)}</td>
                  <td>
                    <span className="audit-action">
                      <ScrollText size={14} aria-hidden="true" />
                      {event.action}
                    </span>
                  </td>
                  <td>
                    <strong>{event.resource_type}</strong>
                    <span className="table-subline">{event.resource_id}</span>
                  </td>
                  <td>
                    <StatusBadge status={event.result === "success" ? "completed" : "rejected"} />
                  </td>
                  <td>{event.risk_level}</td>
                  <td>{event.actor_id}</td>
                  <td className="mono audit-trace">{event.trace_id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

