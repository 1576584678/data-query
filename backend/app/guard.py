from __future__ import annotations

import hashlib
from dataclasses import dataclass, field

import sqlglot
from sqlglot import exp

from .config import MAX_RESULT_ROWS


ALLOWED_TABLES = {"orders", "channels"}
ALLOWED_COLUMNS = {
    "id",
    "order_no",
    "channel_id",
    "region",
    "department_id",
    "status",
    "paid_at",
    "quantity",
    "unit_price",
    "discount",
    "gmv",
    "customer_id",
    "name",
    "order_count",
    "avg_order_value",
    "trade_date",
}
DENIED_FUNCTIONS = {
    "load_extension",
    "readfile",
    "writefile",
    "sleep",
    "pg_sleep",
    "benchmark",
    "dblink",
}


@dataclass(slots=True)
class ValidationResult:
    ok: bool
    normalized_sql: str
    sql_hash: str
    risk_level: str = "low"
    rules: list[str] = field(default_factory=list)
    estimated_rows: int = 0
    error_code: str | None = None
    message: str | None = None


def _reject(message: str, error_code: str) -> ValidationResult:
    return ValidationResult(
        ok=False,
        normalized_sql="",
        sql_hash="",
        error_code=error_code,
        message=message,
        rules=[error_code],
    )


def validate_sql(
    sql: str,
    *,
    allowed_tables: set[str] | None = None,
    allowed_columns: set[str] | None = None,
    dialect: str = "sqlite",
    time_field: str | None = "paid_at",
) -> ValidationResult:
    if len(sql.encode("utf-8")) > 100 * 1024:
        return _reject("SQL 超过 100 KB 限制。", "SQL_TOO_LARGE")

    try:
        statements = sqlglot.parse(sql, read="postgres" if dialect == "postgresql" else dialect)
    except Exception as exc:
        return _reject(f"SQL 语法无法解析：{exc}", "SQL_PARSE_ERROR")

    statements = [statement for statement in statements if statement is not None]
    if len(statements) != 1:
        return _reject("只允许执行一条 SQL 语句。", "MULTIPLE_STATEMENTS")

    expression = statements[0]
    if not isinstance(expression, (exp.Select, exp.Union)):
        return _reject("只允许只读 SELECT 查询。", "READ_ONLY_REQUIRED")

    for node_type in (
        exp.Insert,
        exp.Update,
        exp.Delete,
        exp.Create,
        exp.Drop,
        exp.Alter,
        exp.Command,
        exp.Transaction,
    ):
        if expression.find(node_type):
            return _reject("SQL 包含禁止的写操作或管理语句。", "WRITE_OPERATION_FORBIDDEN")

    permitted_tables = ALLOWED_TABLES if allowed_tables is None else allowed_tables
    permitted_columns = ALLOWED_COLUMNS if allowed_columns is None else allowed_columns
    aliases = {alias.alias for alias in expression.find_all(exp.Alias) if alias.alias}
    permitted_columns = permitted_columns | aliases

    tables = {table.name for table in expression.find_all(exp.Table)}
    if not tables:
        return _reject("SQL 未引用授权数据表。", "NO_SOURCE_TABLE")
    if blocked := sorted(table for table in tables if table not in permitted_tables):
        return _reject(f"检测到未授权对象：{', '.join(blocked)}。", "TABLE_FORBIDDEN")

    columns = {column.name for column in expression.find_all(exp.Column)}
    if blocked := sorted(column for column in columns if column not in permitted_columns):
        return _reject(f"检测到未授权字段：{', '.join(blocked)}。", "COLUMN_FORBIDDEN")

    for function in expression.find_all(exp.Func):
        function_name = function.sql_name().lower()
        if function_name in DENIED_FUNCTIONS:
            return _reject(f"函数 {function_name} 不在只读白名单内。", "FUNCTION_FORBIDDEN")

    for star in expression.find_all(exp.Star):
        if not isinstance(star.parent, exp.Count):
            return _reject("最终查询不允许 SELECT *，请明确字段。", "SELECT_STAR_FORBIDDEN")

    normalized_expression = expression.copy()
    limit_node = normalized_expression.args.get("limit")
    limit_value: int | None = None
    if isinstance(limit_node, exp.Limit) and isinstance(limit_node.expression, exp.Literal):
        try:
            limit_value = int(limit_node.expression.this)
        except (TypeError, ValueError):
            limit_value = None
    if limit_value is None or limit_value <= 0 or limit_value > MAX_RESULT_ROWS:
        normalized_expression = normalized_expression.limit(MAX_RESULT_ROWS)
        limit_value = MAX_RESULT_ROWS

    normalized_sql = normalized_expression.sql(
        dialect="postgres" if dialect == "postgresql" else dialect,
        pretty=False,
    )
    sql_hash = "sha256:" + hashlib.sha256(normalized_sql.encode("utf-8")).hexdigest()
    has_time_filter = bool(
        time_field and any(column.name == time_field for column in expression.find_all(exp.Column))
    )
    risk_level = "low" if len(tables) == 1 or has_time_filter else "medium"
    estimated_rows = min(limit_value, 9000 if not has_time_filter else 2800)

    return ValidationResult(
        ok=True,
        normalized_sql=normalized_sql,
        sql_hash=sql_hash,
        risk_level=risk_level,
        estimated_rows=estimated_rows,
        rules=["single_statement", "read_only", "object_allowlist", "limit_enforced"],
    )

