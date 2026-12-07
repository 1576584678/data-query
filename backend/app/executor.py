from __future__ import annotations

from dataclasses import dataclass

from .connectors import execute_query


@dataclass(slots=True)
class ExecutionResult:
    columns: list[str]
    rows: list[dict[str, object]]
    row_count: int
    truncated: bool
    elapsed_ms: int
    narrative: str


def _format_number(value: float) -> str:
    if abs(value) >= 100_000_000:
        return f"{value / 100_000_000:.2f} 亿元"
    if abs(value) >= 10_000:
        return f"{value / 10_000:.2f} 万元"
    return f"{value:,.2f}"


def _narrative(columns: list[str], rows: list[dict[str, object]], truncated: bool) -> str:
    if not rows:
        return "查询执行成功，但没有符合条件的记录。可尝试放宽时间范围或减少过滤条件。"

    numeric_columns = [
        column
        for column in columns
        if any(isinstance(row.get(column), (int, float)) for row in rows[:5])
    ]
    dimension = next((column for column in columns if column not in numeric_columns), None)
    metric = numeric_columns[0] if numeric_columns else None
    if dimension and metric and len(rows) > 1:
        top = rows[0]
        value = float(top[metric])
        text = f"共返回 {len(rows)} 行。{top[dimension]} 的 {metric} 最高，为 {_format_number(value)}。"
    elif metric and len(rows) == 1:
        value = float(rows[0][metric])
        text = f"查询结果为 {_format_number(value)}。"
    else:
        text = f"查询执行成功，共返回 {len(rows)} 行结果。"
    if truncated:
        text += " 结果已达到服务端行数上限。"
    return text


def execute_readonly(sql: str, data_source: dict[str, object]) -> ExecutionResult:
    executed = execute_query(data_source, sql)
    columns = executed["columns"]
    rows = executed["rows"]
    truncated = executed["truncated"]
    return ExecutionResult(
        columns=columns,
        rows=rows,
        row_count=executed["row_count"],
        truncated=truncated,
        elapsed_ms=executed["elapsed_ms"],
        narrative=_narrative(columns, rows, truncated),
    )

