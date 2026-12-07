import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, CircleDot, LoaderCircle } from "lucide-react";
import { riskLabel, statusLabel } from "./format";

export function StatusBadge({ status }: { status: string | null | undefined }) {
  const tone =
    status === "completed"
      ? "success"
      : status === "failed" || status === "rejected"
        ? "danger"
        : status === "awaiting_confirmation" || status === "clarifying"
          ? "warning"
          : "neutral";
  return <span className={`status-badge status-${tone}`}>{statusLabel(status)}</span>;
}

export function RiskBadge({ risk }: { risk: string | null | undefined }) {
  return (
    <span className={`risk-badge risk-${risk ?? "low"}`}>
      {risk === "low" ? (
        <CheckCircle2 size={13} aria-hidden="true" />
      ) : risk === "medium" ? (
        <CircleDot size={13} aria-hidden="true" />
      ) : (
        <AlertTriangle size={13} aria-hidden="true" />
      )}
      {riskLabel(risk)}
    </span>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        {eyebrow ? <span className="eyebrow">{eyebrow}</span> : null}
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}

export function LoadingState({ label = "正在加载" }: { label?: string }) {
  return (
    <div className="loading-state" role="status">
      <LoaderCircle size={18} className="spin" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  icon,
}: {
  title: string;
  description: string;
  icon?: ReactNode;
}) {
  return (
    <div className="empty-state">
      {icon ? <div className="empty-icon">{icon}</div> : null}
      <h2>{title}</h2>
      <p>{description}</p>
    </div>
  );
}

