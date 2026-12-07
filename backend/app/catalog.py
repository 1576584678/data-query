from __future__ import annotations

import uuid
from typing import Any

from .connectors import introspect_schema, test_connection
from .errors import ServiceError
from .store import json_dumps, json_loads, meta_connection, utc_now


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:16]}"


def _data_source_dict(row: Any, include_schema: bool = False) -> dict[str, object]:
    schema = json_loads(row["schema_json"], [])
    result = {
        "id": row["id"],
        "name": row["name"],
        "dialect": row["dialect"],
        "host": row["host"],
        "port": row["port"],
        "database_name": row["database_name"],
        "username": row["username"],
        "secret_ref": row["secret_ref"],
        "file_path": row["file_path"],
        "status": row["status"],
        "readonly_verified_at": row["readonly_verified_at"],
        "schema_version": row["schema_version"],
        "schema_table_count": len(schema),
        "schema_column_count": sum(len(table.get("columns", [])) for table in schema),
        "max_rows": row["max_rows"],
        "timeout_seconds": row["timeout_seconds"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }
    if include_schema:
        result["schema"] = schema
    return result


def _agent_dict(row: Any) -> dict[str, object]:
    return {
        "id": row["id"],
        "data_source_id": row["data_source_id"],
        "name": row["name"],
        "provider": row["provider"],
        "model": row["model"],
        "base_url": row["base_url"],
        "api_key_ref": row["api_key_ref"],
        "prompt_version": row["prompt_version"],
        "mode": row["mode"],
        "temperature": row["temperature"],
        "max_tokens": row["max_tokens"],
        "timeout_seconds": row["timeout_seconds"],
        "status": row["status"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _metric_dict(row: Any) -> dict[str, object]:
    return {
        "id": row["id"],
        "data_source_id": row["data_source_id"],
        "code": row["code"],
        "name": row["name"],
        "aliases": json_loads(row["aliases_json"], []),
        "definition": row["definition"],
        "sql_expression": row["sql_expression"],
        "query_from": row["query_from"],
        "joins": json_loads(row["joins_json"], []),
        "dimensions": json_loads(row["dimensions_json"], []),
        "default_filters": json_loads(row["default_filters_json"], []),
        "time_field": row["time_field"],
        "source_tables": json_loads(row["source_tables_json"], []),
        "owner": row["owner"],
        "status": row["status"],
        "version": row["version"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _policy_dict(row: Any) -> dict[str, object]:
    return {
        "id": row["id"],
        "data_source_id": row["data_source_id"],
        "role_id": row["role_id"],
        "scope": row["scope"],
        "row_predicate": row["row_predicate"],
        "masked_columns": json_loads(row["masked_columns_json"], []),
        "updated_at": row["updated_at"],
    }


def list_data_sources() -> list[dict[str, object]]:
    with meta_connection() as conn:
        rows = conn.execute("SELECT * FROM data_sources ORDER BY updated_at DESC").fetchall()
        return [_data_source_dict(row) for row in rows]


def get_data_source(data_source_id: str, include_schema: bool = True) -> dict[str, object]:
    with meta_connection() as conn:
        row = conn.execute("SELECT * FROM data_sources WHERE id = ?", (data_source_id,)).fetchone()
        if not row:
            raise ServiceError("DATA_SOURCE_NOT_FOUND", "数据源不存在。", 404)
        return _data_source_dict(row, include_schema=include_schema)


def get_data_source_for_runtime(data_source_id: str | None) -> dict[str, object]:
    if data_source_id:
        source = get_data_source(data_source_id)
        if source["status"] != "active":
            raise ServiceError("DATA_SOURCE_DISABLED", "该数据源已停用或异常。", 409)
        return source
    sources = list_data_sources()
    active = next((item for item in sources if item["status"] == "active"), None)
    if not active:
        raise ServiceError("NO_ACTIVE_DATA_SOURCE", "没有可用的数据源，请先配置并启用。", 409)
    return get_data_source_for_runtime(str(active["id"]))


def save_data_source(payload: dict[str, Any], data_source_id: str | None = None) -> dict[str, object]:
    name = str(payload.get("name") or "").strip()
    dialect = str(payload.get("dialect") or "sqlite").lower()
    if not name:
        raise ServiceError("NAME_REQUIRED", "数据源名称不能为空。", 422)
    if dialect not in {"sqlite", "mysql", "postgres", "postgresql"}:
        raise ServiceError("DIALECT_UNSUPPORTED", "仅支持 SQLite、MySQL 和 PostgreSQL。", 422)
    if dialect == "sqlite" and not payload.get("file_path"):
        raise ServiceError("FILE_REQUIRED", "SQLite 数据源必须填写文件路径。", 422)
    if dialect in {"mysql", "postgres", "postgresql"} and not payload.get("database_name"):
        raise ServiceError("DATABASE_REQUIRED", "数据库名不能为空。", 422)

    now = utc_now()
    with meta_connection() as conn:
        existing = None
        if data_source_id:
            existing = conn.execute(
                "SELECT * FROM data_sources WHERE id = ?", (data_source_id,)
            ).fetchone()
            if not existing:
                raise ServiceError("DATA_SOURCE_NOT_FOUND", "数据源不存在。", 404)
        source_id = data_source_id or _new_id("ds")
        values = {
            "name": name,
            "dialect": "postgresql" if dialect == "postgres" else dialect,
            "host": payload.get("host") or None,
            "port": int(payload.get("port") or 0) or None,
            "database_name": payload.get("database_name") or None,
            "username": payload.get("username") or None,
            "secret_ref": payload.get("secret_ref") or None,
            "file_path": payload.get("file_path") or None,
            "max_rows": min(max(int(payload.get("max_rows") or 1000), 10), 5000),
            "timeout_seconds": min(max(int(payload.get("timeout_seconds") or 30), 5), 120),
            "status": payload.get("status") or "active",
        }
        if existing:
            conn.execute(
                """
                UPDATE data_sources
                SET name = ?, dialect = ?, host = ?, port = ?, database_name = ?,
                    username = ?, secret_ref = ?, file_path = ?, max_rows = ?,
                    timeout_seconds = ?, status = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    values["name"],
                    values["dialect"],
                    values["host"],
                    values["port"],
                    values["database_name"],
                    values["username"],
                    values["secret_ref"],
                    values["file_path"],
                    values["max_rows"],
                    values["timeout_seconds"],
                    values["status"],
                    now,
                    source_id,
                ),
            )
        else:
            conn.execute(
                """
                INSERT INTO data_sources(
                    id, name, dialect, host, port, database_name, username, secret_ref,
                    file_path, status, readonly_verified_at, schema_version, schema_json,
                    max_rows, timeout_seconds, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, '[]', ?, ?, ?, ?)
                """,
                (
                    source_id,
                    values["name"],
                    values["dialect"],
                    values["host"],
                    values["port"],
                    values["database_name"],
                    values["username"],
                    values["secret_ref"],
                    values["file_path"],
                    values["status"],
                    values["max_rows"],
                    values["timeout_seconds"],
                    now,
                    now,
                ),
            )
            conn.execute(
                """
                INSERT INTO agent_profiles(
                    id, data_source_id, name, provider, model, base_url, api_key_ref,
                    prompt_version, mode, temperature, max_tokens, timeout_seconds,
                    status, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    _new_id("agent"),
                    source_id,
                    f"{name} Agent",
                    "internal",
                    "deterministic-demo",
                    "",
                    "",
                    "rule-v1",
                    "rule_based",
                    0,
                    1200,
                    20,
                    "active",
                    now,
                    now,
                ),
            )
        conn.execute(
            """
            INSERT INTO audit_events(
                trace_id, actor_id, action, resource_type, resource_id,
                result, risk_level, metadata_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                _new_id("trace"),
                "user_business",
                "data_source.saved",
                "data_source",
                source_id,
                "success",
                "medium",
                json_dumps({"dialect": values["dialect"]}),
                now,
            ),
        )
    return get_data_source(source_id)


def test_data_source_connection(data_source_id: str) -> dict[str, object]:
    source = get_data_source(data_source_id)
    try:
        result = test_connection(source)
        now = utc_now()
        with meta_connection() as conn:
            conn.execute(
                """
                UPDATE data_sources
                SET status = 'active', readonly_verified_at = ?, updated_at = ?
                WHERE id = ?
                """,
                (now, now, data_source_id),
            )
        return result
    except Exception as exc:
        with meta_connection() as conn:
            conn.execute(
                "UPDATE data_sources SET status = 'error', updated_at = ? WHERE id = ?",
                (utc_now(), data_source_id),
            )
        return {
            "ok": False,
            "readonly": False,
            "message": str(exc),
            "elapsed_ms": 0,
        }


def sync_data_source_schema(data_source_id: str) -> dict[str, object]:
    source = get_data_source(data_source_id)
    schema = introspect_schema(source)
    now = utc_now()
    with meta_connection() as conn:
        current = conn.execute(
            "SELECT schema_version FROM data_sources WHERE id = ?", (data_source_id,)
        ).fetchone()
        version = int(current["schema_version"] or 0) + 1
        conn.execute(
            """
            UPDATE data_sources
            SET schema_json = ?, schema_version = ?, status = 'active', updated_at = ?
            WHERE id = ?
            """,
            (json_dumps(schema), version, now, data_source_id),
        )
        conn.execute(
            """
            INSERT INTO audit_events(
                trace_id, actor_id, action, resource_type, resource_id,
                result, risk_level, metadata_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                _new_id("trace"),
                "user_business",
                "schema.synced",
                "data_source",
                data_source_id,
                "success",
                "low",
                json_dumps({"version": version, "tables": len(schema)}),
                now,
            ),
        )
    return {
        "data_source_id": data_source_id,
        "schema_version": version,
        "tables": schema,
    }


def list_agents(data_source_id: str | None = None) -> list[dict[str, object]]:
    with meta_connection() as conn:
        if data_source_id:
            rows = conn.execute(
                "SELECT * FROM agent_profiles WHERE data_source_id = ? ORDER BY updated_at DESC",
                (data_source_id,),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM agent_profiles ORDER BY updated_at DESC"
            ).fetchall()
        return [_agent_dict(row) for row in rows]


def get_agent_for_runtime(data_source_id: str) -> dict[str, object]:
    with meta_connection() as conn:
        row = conn.execute(
            """
            SELECT * FROM agent_profiles
            WHERE data_source_id = ? AND status = 'active'
            ORDER BY updated_at DESC
            LIMIT 1
            """,
            (data_source_id,),
        ).fetchone()
        if not row:
            raise ServiceError("AGENT_NOT_CONFIGURED", "该数据源尚未配置可用 Agent。", 409)
        return _agent_dict(row)


def save_agent(payload: dict[str, Any], agent_id: str | None = None) -> dict[str, object]:
    data_source_id = str(payload.get("data_source_id") or "")
    if not data_source_id:
        raise ServiceError("DATA_SOURCE_REQUIRED", "Agent 必须绑定数据源。", 422)
    get_data_source(data_source_id, include_schema=False)
    now = utc_now()
    with meta_connection() as conn:
        existing = None
        if agent_id:
            existing = conn.execute(
                "SELECT * FROM agent_profiles WHERE id = ?", (agent_id,)
            ).fetchone()
            if not existing:
                raise ServiceError("AGENT_NOT_FOUND", "Agent 不存在。", 404)
        target_id = agent_id or _new_id("agent")
        values = (
            data_source_id,
            payload.get("name") or "数据问答 Agent",
            payload.get("provider") or "internal",
            payload.get("model") or "deterministic-demo",
            payload.get("base_url") or "",
            payload.get("api_key_ref") or "",
            payload.get("prompt_version") or "rule-v1",
            payload.get("mode") or "rule_based",
            float(payload.get("temperature") or 0),
            int(payload.get("max_tokens") or 1200),
            int(payload.get("timeout_seconds") or 20),
            payload.get("status") or "active",
            now,
        )
        if existing:
            conn.execute(
                """
                UPDATE agent_profiles
                SET data_source_id = ?, name = ?, provider = ?, model = ?,
                    base_url = ?, api_key_ref = ?, prompt_version = ?, mode = ?,
                    temperature = ?, max_tokens = ?, timeout_seconds = ?, status = ?,
                    updated_at = ?
                WHERE id = ?
                """,
                (*values, target_id),
            )
        else:
            conn.execute(
                """
                INSERT INTO agent_profiles(
                    id, data_source_id, name, provider, model, base_url, api_key_ref,
                    prompt_version, mode, temperature, max_tokens, timeout_seconds,
                    status, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (target_id, *values[:-1], now, now),
            )
    return next(agent for agent in list_agents(data_source_id) if agent["id"] == target_id)


def list_metrics(
    data_source_id: str | None = None,
    include_drafts: bool = True,
) -> list[dict[str, object]]:
    with meta_connection() as conn:
        clauses = []
        params: list[object] = []
        if data_source_id:
            clauses.append("data_source_id = ?")
            params.append(data_source_id)
        if not include_drafts:
            clauses.append("status = 'published'")
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        rows = conn.execute(
            f"SELECT * FROM semantic_metrics {where} ORDER BY updated_at DESC",
            params,
        ).fetchall()
        return [_metric_dict(row) for row in rows]


def save_metric(payload: dict[str, Any], metric_id: str | None = None) -> dict[str, object]:
    data_source_id = str(payload.get("data_source_id") or "")
    if not data_source_id:
        raise ServiceError("DATA_SOURCE_REQUIRED", "指标必须绑定数据源。", 422)
    get_data_source(data_source_id, include_schema=False)
    code = str(payload.get("code") or "").strip()
    name = str(payload.get("name") or "").strip()
    sql_expression = str(payload.get("sql_expression") or "").strip()
    query_from = str(payload.get("query_from") or "").strip()
    if not code or not name or not sql_expression or not query_from:
        raise ServiceError(
            "METRIC_FIELDS_REQUIRED",
            "指标编码、名称、SQL 表达式和 FROM 子句不能为空。",
            422,
        )
    now = utc_now()
    aliases = payload.get("aliases") or []
    if isinstance(aliases, str):
        aliases = [item.strip() for item in aliases.split(",") if item.strip()]
    source_tables = payload.get("source_tables") or []
    if isinstance(source_tables, str):
        source_tables = [item.strip() for item in source_tables.split(",") if item.strip()]
    with meta_connection() as conn:
        existing = None
        if metric_id:
            existing = conn.execute(
                "SELECT * FROM semantic_metrics WHERE id = ?", (metric_id,)
            ).fetchone()
            if not existing:
                raise ServiceError("METRIC_NOT_FOUND", "指标不存在。", 404)
        target_id = metric_id or _new_id("metric")
        version = int(existing["version"] or 0) + 1 if existing else 1
        values = (
            data_source_id,
            code,
            name,
            json_dumps(aliases),
            payload.get("definition") or "",
            sql_expression,
            query_from,
            json_dumps(payload.get("joins") or []),
            json_dumps(payload.get("dimensions") or []),
            json_dumps(payload.get("default_filters") or []),
            payload.get("time_field") or None,
            json_dumps(source_tables),
            payload.get("owner") or "未指定",
            payload.get("status") or "draft",
            version,
            now,
        )
        if existing:
            conn.execute(
                """
                UPDATE semantic_metrics
                SET data_source_id = ?, code = ?, name = ?, aliases_json = ?,
                    definition = ?, sql_expression = ?, query_from = ?, joins_json = ?,
                    dimensions_json = ?, default_filters_json = ?, time_field = ?,
                    source_tables_json = ?, owner = ?, status = ?, version = ?,
                    updated_at = ?
                WHERE id = ?
                """,
                (*values, target_id),
            )
        else:
            conn.execute(
                """
                INSERT INTO semantic_metrics(
                    id, data_source_id, code, name, aliases_json, definition,
                    sql_expression, query_from, joins_json, dimensions_json,
                    default_filters_json, time_field, source_tables_json, owner,
                    status, version, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (target_id, *values[:-1], now, now),
            )
    return next(metric for metric in list_metrics(data_source_id) if metric["id"] == target_id)


def publish_metric(metric_id: str) -> dict[str, object]:
    with meta_connection() as conn:
        row = conn.execute(
            "SELECT * FROM semantic_metrics WHERE id = ?", (metric_id,)
        ).fetchone()
        if not row:
            raise ServiceError("METRIC_NOT_FOUND", "指标不存在。", 404)
        now = utc_now()
        conn.execute(
            """
            UPDATE semantic_metrics
            SET status = 'published', version = version + 1, updated_at = ?
            WHERE id = ?
            """,
            (now, metric_id),
        )
        conn.execute(
            """
            INSERT INTO audit_events(
                trace_id, actor_id, action, resource_type, resource_id,
                result, risk_level, metadata_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                _new_id("trace"),
                "user_business",
                "metric.published",
                "metric",
                metric_id,
                "success",
                "low",
                "{}",
                now,
            ),
        )
    return next(
        metric for metric in list_metrics(None) if metric["id"] == metric_id
    )


def list_permission_policies(data_source_id: str | None = None) -> list[dict[str, object]]:
    with meta_connection() as conn:
        if data_source_id:
            rows = conn.execute(
                "SELECT * FROM permission_policies WHERE data_source_id = ? ORDER BY role_id",
                (data_source_id,),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM permission_policies ORDER BY data_source_id, role_id"
            ).fetchall()
        return [_policy_dict(row) for row in rows]


def save_permission_policy(payload: dict[str, Any]) -> dict[str, object]:
    data_source_id = str(payload.get("data_source_id") or "")
    role_id = str(payload.get("role_id") or "")
    if not data_source_id or not role_id:
        raise ServiceError("POLICY_FIELDS_REQUIRED", "数据源和角色不能为空。", 422)
    get_data_source(data_source_id, include_schema=False)
    masked = payload.get("masked_columns") or []
    if isinstance(masked, str):
        masked = [item.strip() for item in masked.split(",") if item.strip()]
    now = utc_now()
    with meta_connection() as conn:
        row = conn.execute(
            """
            SELECT * FROM permission_policies
            WHERE data_source_id = ? AND role_id = ?
            """,
            (data_source_id, role_id),
        ).fetchone()
        policy_id = row["id"] if row else _new_id("policy")
        if row:
            conn.execute(
                """
                UPDATE permission_policies
                SET scope = ?, row_predicate = ?, masked_columns_json = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    payload.get("scope") or "department",
                    payload.get("row_predicate") or "",
                    json_dumps(masked),
                    now,
                    policy_id,
                ),
            )
        else:
            conn.execute(
                """
                INSERT INTO permission_policies(
                    id, data_source_id, role_id, scope, row_predicate,
                    masked_columns_json, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    policy_id,
                    data_source_id,
                    role_id,
                    payload.get("scope") or "department",
                    payload.get("row_predicate") or "",
                    json_dumps(masked),
                    now,
                ),
            )
    return next(
        policy
        for policy in list_permission_policies(data_source_id)
        if policy["id"] == policy_id
    )

