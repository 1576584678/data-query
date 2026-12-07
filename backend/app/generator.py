from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any


EXAMPLES = [
    "上周各渠道 GMV",
    "近 30 天订单趋势",
    "本月各区域销售额",
    "最近 7 天客单价，按地区",
]


@dataclass(slots=True)
class Clarification:
    kind: str
    title: str
    message: str
    options: list[dict[str, str]]


@dataclass(slots=True)
class Draft:
    sql: str
    assumptions: list[str]
    evidence: list[dict[str, object]]
    confidence: float
    metric_code: str


def _range_for_question(question: str) -> tuple[date, date, str]:
    today = date.today()
    if "上周" in question:
        start = today - timedelta(days=today.weekday() + 7)
        return start, start + timedelta(days=7), "上周"
    if "本月" in question:
        start = today.replace(day=1)
        return start, today + timedelta(days=1), "本月"
    if "最近7天" in question or "近7天" in question or "最近 7 天" in question:
        return today - timedelta(days=6), today + timedelta(days=1), "最近 7 天"
    if "今年" in question:
        start = today.replace(month=1, day=1)
        return start, today + timedelta(days=1), "今年"
    return today - timedelta(days=29), today + timedelta(days=1), "近 30 天"


def _normalize(value: str) -> str:
    return value.lower().replace(" ", "")


def _matching_metrics(question: str, metrics: list[dict[str, Any]]) -> list[dict[str, Any]]:
    normalized = _normalize(question)
    matches = []
    for metric in metrics:
        if metric.get("status") != "published":
            continue
        aliases = [metric.get("name", ""), *(metric.get("aliases") or [])]
        if any(_normalize(str(alias)) in normalized for alias in aliases if alias):
            matches.append(metric)
    if not matches and "订单" in question and "趋势" in question:
        matches = [
            metric
            for metric in metrics
            if metric.get("code") == "order_count" and metric.get("status") == "published"
        ]
    return matches


def clarification_for_question(
    question: str,
    metrics: list[dict[str, Any]],
) -> Clarification | None:
    matches = _matching_metrics(question, metrics)
    if len(matches) <= 1:
        return None
    current_range = _range_for_question(question)[2]
    return Clarification(
        kind="metric",
        title="该问题存在多个已发布口径",
        message=f"{current_range}的数据应使用哪个口径？选择后会继续生成并校验 SQL。",
        options=[
            {
                "id": str(metric["code"]),
                "label": str(metric["name"]),
                "definition": str(metric.get("definition") or ""),
            }
            for metric in matches
        ],
    )


def _base_alias(query_from: str) -> str:
    match = re.search(r"\bAS\s+([A-Za-z_][A-Za-z0-9_]*)\s*$", query_from, re.IGNORECASE)
    return match.group(1) if match else ""


def _qualify(column: str, query_from: str) -> str:
    alias = _base_alias(query_from)
    return f"{alias}.{column}" if alias and "." not in column else column


def _selected_dimension(
    question: str,
    metric: dict[str, Any],
) -> dict[str, Any] | None:
    for dimension in metric.get("dimensions") or []:
        aliases = dimension.get("aliases") or []
        if any(str(alias) in question for alias in aliases):
            return dimension
    return None


def _metric_output_alias(sql_expression: str) -> str:
    match = re.search(r"\bAS\s+([A-Za-z_][A-Za-z0-9_]*)\s*$", sql_expression, re.IGNORECASE)
    return match.group(1) if match else "metric_value"


def propose(
    question: str,
    metrics: list[dict[str, Any]],
    data_source: dict[str, Any],
    selected_metric: str | None = None,
) -> Draft:
    matches = _matching_metrics(question, metrics)
    if selected_metric:
        metric = next((item for item in matches if item.get("code") == selected_metric), None)
    else:
        metric = matches[0] if len(matches) == 1 else None
    if not metric:
        raise ValueError(
            "当前问题还没有匹配到该数据源已发布的指标。请先在语义中心发布指标，"
            "或使用已配置的指标名称与别名。"
        )

    query_from = str(metric.get("query_from") or "")
    if not query_from:
        raise ValueError("指标缺少 FROM 子句，请先在语义中心补全。")
    sql_expression = str(metric.get("sql_expression") or "")
    if not sql_expression:
        raise ValueError("指标缺少 SQL 表达式，请先在语义中心补全。")

    start, end, range_label = _range_for_question(question)
    dimension = _selected_dimension(question, metric)
    select_parts = []
    group_sql = ""
    join_sql = " ".join(
        str(item.get("join") or "")
        for item in [*(metric.get("joins") or []), dimension or {}]
        if item.get("join")
    )
    if dimension:
        select_parts.extend([str(dimension.get("select") or ""), sql_expression])
        if dimension.get("group"):
            group_sql = f"GROUP BY {dimension['group']}"
    else:
        select_parts.append(sql_expression)

    filters = [str(item) for item in metric.get("default_filters") or [] if item]
    time_field = metric.get("time_field")
    if time_field:
        qualified_time = _qualify(str(time_field), query_from)
        filters.extend(
            [
                f"{qualified_time} >= '{start:%Y-%m-%d}'",
                f"{qualified_time} < '{end:%Y-%m-%d}'",
            ]
        )
    where_sql = f"WHERE {' AND '.join(filters)}" if filters else ""
    order_alias = _metric_output_alias(sql_expression)
    order_sql = f"ORDER BY {order_alias} DESC" if dimension and order_alias != "metric_value" else ""
    sql = "\n".join(
        part
        for part in [
            f"SELECT {', '.join(part for part in select_parts if part)}",
            f"FROM {query_from}",
            join_sql,
            where_sql,
            group_sql,
            order_sql,
            "LIMIT 1000",
        ]
        if part
    )

    assumptions = [f"统计范围为{range_label}，按指标配置的时间字段筛选。"]
    if filters:
        assumptions.append("已应用指标默认过滤条件与数据源超时限制。")
    if dimension:
        assumptions.append(f"按“{dimension.get('key') or '维度'}”聚合展示。")
    else:
        assumptions.append("问题未要求拆分维度，返回汇总结果。")

    source_tables = metric.get("source_tables") or []
    table_evidence = []
    if source_tables:
        table_evidence.append(
            {
                "type": "table",
                "id": source_tables[0],
                "label": source_tables[0],
                "definition": f"来自数据源 {data_source.get('name')} 的已同步 Schema。",
            }
        )
    return Draft(
        sql=sql,
        assumptions=assumptions,
        evidence=[
            {
                "type": "metric",
                "id": metric["id"],
                "label": metric["name"],
                "definition": metric.get("definition") or "",
                "version": metric.get("version", 1),
            },
            *table_evidence,
        ],
        confidence=0.9 if dimension else 0.86,
        metric_code=str(metric["code"]),
    )

