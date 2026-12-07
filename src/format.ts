export function formatDate(value: string | null | undefined): string {
  if (!value) return "暂无";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat("zh-CN", {
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatCell(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "number") return formatNumber(value);
  if (typeof value === "boolean") return value ? "是" : "否";
  return String(value);
}

export function statusLabel(status: string | null | undefined): string {
  const labels: Record<string, string> = {
    submitted: "已提交",
    retrieving: "检索中",
    clarifying: "待澄清",
    generating: "生成中",
    validating: "校验中",
    awaiting_confirmation: "待确认",
    queued: "排队中",
    executing: "执行中",
    interpreting: "解读中",
    completed: "已完成",
    rejected: "已拒绝",
    failed: "失败",
    cancelled: "已取消",
  };
  return status ? labels[status] ?? status : "暂无运行";
}

export function riskLabel(risk: string | null | undefined): string {
  return { low: "低风险", medium: "中风险", high: "高风险" }[risk ?? ""] ?? "未知风险";
}

