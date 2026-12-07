from __future__ import annotations

import hashlib
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from .catalog import (
    get_agent_for_runtime,
    get_data_source_for_runtime,
    list_agents,
    list_data_sources,
    list_metrics as catalog_list_metrics,
    list_permission_policies,
)
from .config import CONFIRMATION_TTL_SECONDS
from .errors import ServiceError
from .executor import execute_readonly
from .generator import EXAMPLES, clarification_for_question, propose
from .guard import validate_sql
from .store import json_dumps, json_loads, meta_connection, utc_now


CURRENT_USER = {
    "id": "user_business",
    "name": "林晓",
    "title": "经营分析师",
    "department": "增长运营部",
    "roles": ["business_user", "analyst"],
    "data_scope": "本部门",
}

def _schema_guard_context(
    data_source: dict[str, object],
    metrics: list[dict[str, object]],
) -> dict[str, object]:
    schema = data_source.get("schema") or []
    allowed_tables = {str(table["table"]) for table in schema}
    allowed_columns = {
        str(column["name"])
        for table in schema
        for column in table.get("columns", [])
    }
    time_fields = [metric.get("time_field") for metric in metrics if metric.get("time_field")]
    return {
        "allowed_tables": allowed_tables,
        "allowed_columns": allowed_columns,
        "dialect": str(data_source.get("dialect") or "sqlite"),
        "time_field": str(time_fields[0]) if time_fields else None,
    }


def _validate_for_source(
    sql: str,
    data_source: dict[str, object],
    metrics: list[dict[str, object]],
):
    context = _schema_guard_context(data_source, metrics)
    return validate_sql(
        sql,
        allowed_tables=context["allowed_tables"],
        allowed_columns=context["allowed_columns"],
        dialect=str(context["dialect"]),
        time_field=context["time_field"],
    )


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:16]}"


def _audit(
    conn: Any,
    *,
    action: str,
    resource_type: str,
    resource_id: str,
    result: str = "success",
    risk_level: str = "low",
    metadata: dict[str, object] | None = None,
    trace_id: str | None = None,
) -> None:
    conn.execute(
        """
        INSERT INTO audit_events(
            trace_id, actor_id, action, resource_type, resource_id,
            result, risk_level, metadata_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            trace_id or _new_id("trace"),
            CURRENT_USER["id"],
            action,
            resource_type,
            resource_id,
            result,
            risk_level,
            json_dumps(metadata or {}),
            utc_now(),
        ),
    )


def _issue_confirmation(conn: Any, run_id: str, sql_hash: str, risk_level: str) -> dict[str, str]:
    token = secrets.token_urlsafe(32)
    expires_at = (
        datetime.now(timezone.utc) + timedelta(seconds=CONFIRMATION_TTL_SECONDS)
    ).isoformat(timespec="seconds")
    conn.execute(
        """
        UPDATE runs
        SET status = 'awaiting_confirmation',
            confirmation_token = ?,
            confirmation_token_hash = ?,
            confirmation_expires_at = ?,
            risk_level = ?,
            updated_at = ?
        WHERE id = ?
        """,
        (token, _token_hash(token), expires_at, risk_level, utc_now(), run_id),
    )
    return {"token": token, "expires_at": expires_at}


def _run_to_dict(row: Any, include_token: bool = True) -> dict[str, object]:
    clarification = json_loads(row["clarification_json"], None)
    validation = json_loads(row["validation_json"], {})
    result = None
    if row["execution_id"]:
        all_rows = json_loads(row["result_preview_json"], [])
        result = {
            "execution_id": row["execution_id"],
            "columns": json_loads(row["columns_json"], []),
            "rows": all_rows[:25],
            "row_count": row["row_count"],
            "truncated": bool(row["truncated"]),
            "elapsed_ms": row["elapsed_ms"],
            "narrative": row["narrative"],
        }
    confirmation = None
    if row["confirmation_token"] and row["status"] == "awaiting_confirmation":
        confirmation = {
            "expires_at": row["confirmation_expires_at"],
        }
        if include_token:
            confirmation["token"] = row["confirmation_token"]
    return {
        "id": row["id"],
        "session_id": row["session_id"],
        "question": row["question"],
        "status": row["status"],
        "data_source": row["data_source"],
        "data_source_id": row["data_source_id"],
        "agent_profile_id": row["agent_profile_id"],
        "confidence": row["confidence"],
        "risk_level": row["risk_level"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "sql": {
            "text": row["sql_text"],
            "normalized": row["normalized_sql"],
            "hash": row["sql_hash"],
            "assumptions": json_loads(row["assumptions_json"], []),
            "evidence": json_loads(row["evidence_json"], []),
        },
        "validation": validation,
        "confirmation": confirmation,
        "clarification": clarification,
        "result": result,
        "error": (
            {"code": row["error_code"], "message": row["error_message"]}
            if row["error_code"]
            else None
        ),
    }


def get_run(run_id: str) -> dict[str, object]:
    with meta_connection() as conn:
        row = conn.execute("SELECT * FROM runs WHERE id = ?", (run_id,)).fetchone()
        if not row:
            raise ServiceError("RUN_NOT_FOUND", "查询运行不存在。", 404)
        return _run_to_dict(row)


def list_sessions(limit: int = 50) -> list[dict[str, object]]:
    with meta_connection() as conn:
        rows = conn.execute(
            """
            SELECT s.*, r.status AS last_status, r.risk_level AS last_risk,
                   r.question AS last_question
            FROM sessions AS s
            LEFT JOIN runs AS r ON r.id = (
                SELECT id FROM runs
                WHERE session_id = s.id
                ORDER BY created_at DESC
                LIMIT 1
            )
            WHERE s.archived_at IS NULL
            ORDER BY s.updated_at DESC
            LIMIT ?
            """,
            (min(max(limit, 1), 100),),
        ).fetchall()
        return [
            {
                "id": row["id"],
                "title": row["title"],
                "data_source": row["data_source"],
                "data_source_id": row["data_source_id"],
                "updated_at": row["updated_at"],
                "last_status": row["last_status"],
                "risk_level": row["last_risk"],
                "last_question": row["last_question"],
            }
            for row in rows
        ]


def create_session(
    title: str = "新会话",
    data_source_id: str | None = None,
) -> dict[str, object]:
    data_source = get_data_source_for_runtime(data_source_id)
    session_id = _new_id("sess")
    now = utc_now()
    with meta_connection() as conn:
        conn.execute(
            """
            INSERT INTO sessions(
                id, title, data_source, data_source_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                session_id,
                title.strip() or "新会话",
                data_source["name"],
                data_source["id"],
                now,
                now,
            ),
        )
        _audit(
            conn,
            action="session.created",
            resource_type="session",
            resource_id=session_id,
        )
    return get_session(session_id)


def get_session(session_id: str) -> dict[str, object]:
    with meta_connection() as conn:
        session = conn.execute(
            "SELECT * FROM sessions WHERE id = ? AND archived_at IS NULL",
            (session_id,),
        ).fetchone()
        if not session:
            raise ServiceError("SESSION_NOT_FOUND", "会话不存在。", 404)
        messages = conn.execute(
            """
            SELECT id, role, content, run_id, created_at
            FROM messages
            WHERE session_id = ?
            ORDER BY created_at ASC
            LIMIT 200
            """,
            (session_id,),
        ).fetchall()
        run_rows = conn.execute(
            """
            SELECT * FROM runs
            WHERE session_id = ?
            ORDER BY created_at DESC
            LIMIT 20
            """,
            (session_id,),
        ).fetchall()
        runs = [_run_to_dict(row) for row in run_rows]
        return {
            "id": session["id"],
            "title": session["title"],
            "data_source": session["data_source"],
            "data_source_id": session["data_source_id"],
            "created_at": session["created_at"],
            "updated_at": session["updated_at"],
            "messages": [dict(row) for row in messages],
            "runs": runs,
            "current_run": runs[0] if runs else None,
        }


def submit_question(
    session_id: str,
    question: str,
    data_source_id: str | None = None,
) -> dict[str, object]:
    question = question.strip()
    if not question:
        raise ServiceError("EMPTY_QUESTION", "问题不能为空。", 422)
    if len(question) > 2000:
        raise ServiceError("QUESTION_TOO_LONG", "问题不能超过 2000 个字符。", 422)

    now = utc_now()
    run_id = _new_id("run")
    message_id = _new_id("msg")
    with meta_connection() as conn:
        session = conn.execute(
            "SELECT * FROM sessions WHERE id = ? AND archived_at IS NULL",
            (session_id,),
        ).fetchone()
        if not session:
            raise ServiceError("SESSION_NOT_FOUND", "会话不存在。", 404)

        source_id = data_source_id or session["data_source_id"] or "ds_sales"
        data_source = get_data_source_for_runtime(str(source_id))
        metrics = catalog_list_metrics(str(source_id), include_drafts=False)
        agent = get_agent_for_runtime(str(source_id))

        conn.execute(
            """
            INSERT INTO messages(id, session_id, role, content, run_id, created_at)
            VALUES (?, ?, 'user', ?, ?, ?)
            """,
            (message_id, session_id, question, run_id, now),
        )
        title = session["title"]
        if title == "新会话":
            title = question if len(question) <= 28 else question[:28] + "..."
        conn.execute(
            """
            UPDATE sessions
            SET title = ?, data_source = ?, data_source_id = ?, updated_at = ?
            WHERE id = ?
            """,
            (title, data_source["name"], source_id, now, session_id),
        )

        clarification = clarification_for_question(question, metrics)
        if clarification:
            conn.execute(
                """
                INSERT INTO runs(
                    id, session_id, question, status, data_source, data_source_id,
                    agent_profile_id, clarification_json, confidence, risk_level,
                    created_at, updated_at
                ) VALUES (?, ?, ?, 'clarifying', ?, ?, ?, ?, 0.52, 'medium', ?, ?)
                """,
                (
                    run_id,
                    session_id,
                    question,
                    data_source["name"],
                    source_id,
                    agent["id"],
                    json_dumps(
                        {
                            "kind": clarification.kind,
                            "title": clarification.title,
                            "message": clarification.message,
                            "options": clarification.options,
                        }
                    ),
                    now,
                    now,
                ),
            )
            _audit(
                conn,
                action="query.clarification_required",
                resource_type="run",
                resource_id=run_id,
                metadata={"question": question, "data_source_id": source_id},
            )
            return _run_to_dict(
                conn.execute("SELECT * FROM runs WHERE id = ?", (run_id,)).fetchone()
            )

        try:
            draft = propose(question, metrics, data_source)
        except ValueError as exc:
            conn.execute(
                """
                INSERT INTO runs(
                    id, session_id, question, status, data_source, data_source_id,
                    agent_profile_id, confidence, risk_level, error_code, error_message,
                    created_at, updated_at
                ) VALUES (?, ?, ?, 'failed', ?, ?, ?, 0, 'low', 'NO_SAFE_METRIC', ?, ?, ?)
                """,
                (
                    run_id,
                    session_id,
                    question,
                    data_source["name"],
                    source_id,
                    agent["id"],
                    str(exc),
                    now,
                    now,
                ),
            )
            _audit(
                conn,
                action="query.rejected",
                resource_type="run",
                resource_id=run_id,
                result="denied",
                metadata={"reason": "NO_SAFE_METRIC"},
            )
            return _run_to_dict(
                conn.execute("SELECT * FROM runs WHERE id = ?", (run_id,)).fetchone()
            )

        validation = _validate_for_source(draft.sql, data_source, metrics)
        status = "awaiting_confirmation" if validation.ok else "rejected"
        conn.execute(
            """
            INSERT INTO runs(
                id, session_id, question, status, data_source, data_source_id,
                agent_profile_id, sql_text, normalized_sql, sql_hash,
                assumptions_json, evidence_json, validation_json, confidence,
                risk_level, error_code, error_message, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                run_id,
                session_id,
                question,
                status,
                data_source["name"],
                source_id,
                agent["id"],
                draft.sql,
                validation.normalized_sql,
                validation.sql_hash,
                json_dumps(draft.assumptions),
                json_dumps(draft.evidence),
                json_dumps(
                    {
                        "decision": "pass" if validation.ok else "reject",
                        "rules": validation.rules,
                        "estimated_rows": validation.estimated_rows,
                        "message": validation.message,
                    }
                ),
                draft.confidence,
                validation.risk_level,
                validation.error_code,
                validation.message,
                now,
                now,
            ),
        )
        if validation.ok:
            _issue_confirmation(conn, run_id, validation.sql_hash, validation.risk_level)
        _audit(
            conn,
            action="sql.validated",
            resource_type="run",
            resource_id=run_id,
            result="success" if validation.ok else "denied",
            risk_level=validation.risk_level,
            metadata={
                "rules": validation.rules,
                "estimated_rows": validation.estimated_rows,
                "agent_profile_id": agent["id"],
            },
        )
        return _run_to_dict(
            conn.execute("SELECT * FROM runs WHERE id = ?", (run_id,)).fetchone()
        )


def clarify(run_id: str, option_id: str) -> dict[str, object]:
    with meta_connection() as conn:
        row = conn.execute("SELECT * FROM runs WHERE id = ?", (run_id,)).fetchone()
        if not row:
            raise ServiceError("RUN_NOT_FOUND", "查询运行不存在。", 404)
        if row["status"] != "clarifying":
            raise ServiceError("RUN_NOT_CLARIFYING", "当前运行不在口径澄清状态。", 409)
        clarification = json_loads(row["clarification_json"], {})
        valid_ids = {item["id"] for item in clarification.get("options", [])}
        if option_id not in valid_ids:
            raise ServiceError("INVALID_CLARIFICATION", "所选口径无效。", 422)
        data_source = get_data_source_for_runtime(row["data_source_id"])
        metrics = catalog_list_metrics(str(data_source["id"]), include_drafts=False)
        draft = propose(
            row["question"],
            metrics,
            data_source,
            selected_metric=option_id,
        )
        validation = _validate_for_source(draft.sql, data_source, metrics)
        now = utc_now()
        conn.execute(
            """
            UPDATE runs
            SET status = ?, sql_text = ?, normalized_sql = ?, sql_hash = ?,
                assumptions_json = ?, evidence_json = ?, validation_json = ?,
                clarification_json = NULL, confidence = ?, risk_level = ?,
                error_code = NULL, error_message = NULL, updated_at = ?
            WHERE id = ?
            """,
            (
                "awaiting_confirmation" if validation.ok else "rejected",
                draft.sql,
                validation.normalized_sql,
                validation.sql_hash,
                json_dumps(draft.assumptions),
                json_dumps(draft.evidence),
                json_dumps(
                    {
                        "decision": "pass" if validation.ok else "reject",
                        "rules": validation.rules,
                        "estimated_rows": validation.estimated_rows,
                        "message": validation.message,
                    }
                ),
                draft.confidence,
                validation.risk_level,
                now,
                run_id,
            ),
        )
        if validation.ok:
            _issue_confirmation(conn, run_id, validation.sql_hash, validation.risk_level)
        _audit(
            conn,
            action="query.clarified",
            resource_type="run",
            resource_id=run_id,
            metadata={"option_id": option_id},
        )
        return _run_to_dict(conn.execute("SELECT * FROM runs WHERE id = ?", (run_id,)).fetchone())


def update_sql(run_id: str, sql: str) -> dict[str, object]:
    if not sql.strip():
        raise ServiceError("EMPTY_SQL", "SQL 不能为空。", 422)
    with meta_connection() as conn:
        row = conn.execute("SELECT * FROM runs WHERE id = ?", (run_id,)).fetchone()
        if not row:
            raise ServiceError("RUN_NOT_FOUND", "查询运行不存在。", 404)
        if row["status"] not in {"awaiting_confirmation", "rejected"}:
            raise ServiceError("RUN_NOT_EDITABLE", "当前运行不能修改 SQL。", 409)
        data_source = get_data_source_for_runtime(row["data_source_id"])
        metrics = catalog_list_metrics(str(data_source["id"]), include_drafts=False)
        validation = _validate_for_source(sql, data_source, metrics)
        now = utc_now()
        conn.execute(
            """
            UPDATE runs
            SET status = ?, sql_text = ?, normalized_sql = ?, sql_hash = ?,
                validation_json = ?, risk_level = ?, error_code = ?, error_message = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (
                "awaiting_confirmation" if validation.ok else "rejected",
                sql,
                validation.normalized_sql,
                validation.sql_hash,
                json_dumps(
                    {
                        "decision": "pass" if validation.ok else "reject",
                        "rules": validation.rules,
                        "estimated_rows": validation.estimated_rows,
                        "message": validation.message,
                    }
                ),
                validation.risk_level,
                validation.error_code,
                validation.message,
                now,
                run_id,
            ),
        )
        if validation.ok:
            _issue_confirmation(conn, run_id, validation.sql_hash, validation.risk_level)
        _audit(
            conn,
            action="sql.user_edited",
            resource_type="run",
            resource_id=run_id,
            result="success" if validation.ok else "denied",
            risk_level=validation.risk_level,
        )
        return _run_to_dict(conn.execute("SELECT * FROM runs WHERE id = ?", (run_id,)).fetchone())


def confirm_run(run_id: str, token: str, sql_hash: str) -> dict[str, object]:
    with meta_connection() as conn:
        row = conn.execute("SELECT * FROM runs WHERE id = ?", (run_id,)).fetchone()
        if not row:
            raise ServiceError("RUN_NOT_FOUND", "查询运行不存在。", 404)
        if row["status"] != "awaiting_confirmation":
            raise ServiceError("RUN_NOT_CONFIRMABLE", "当前运行不在待确认状态。", 409)
        if row["confirmation_token_hash"] != _token_hash(token):
            raise ServiceError("CONFIRMATION_INVALID", "确认令牌无效，请重新生成 SQL。", 403)
        if row["sql_hash"] != sql_hash:
            raise ServiceError("SQL_HASH_CHANGED", "SQL 已发生变化，请重新校验。", 409)
        expires_at = row["confirmation_expires_at"]
        if expires_at and datetime.fromisoformat(expires_at) < datetime.now(timezone.utc):
            raise ServiceError("CONFIRMATION_EXPIRED", "确认已过期，请重新校验。", 409)

        conn.execute(
            "UPDATE runs SET status = 'executing', updated_at = ? WHERE id = ?",
            (utc_now(), run_id),
        )

    data_source = get_data_source_for_runtime(row["data_source_id"])
    try:
        result = execute_readonly(row["normalized_sql"], data_source)
    except Exception as exc:
        failed_at = utc_now()
        with meta_connection() as conn:
            conn.execute(
                """
                UPDATE runs
                SET status = 'failed', error_code = 'EXECUTION_FAILED',
                    error_message = ?, confirmation_token = NULL,
                    confirmation_token_hash = NULL, updated_at = ?
                WHERE id = ?
                """,
                (str(exc), failed_at, run_id),
            )
            _audit(
                conn,
                action="query.execution_failed",
                resource_type="run",
                resource_id=run_id,
                result="failed",
                risk_level=row["risk_level"],
                metadata={"data_source_id": data_source["id"], "error": str(exc)},
            )
        raise ServiceError("EXECUTION_FAILED", f"查询执行失败：{exc}", 422) from exc

    execution_id = _new_id("exec")
    now = utc_now()
    with meta_connection() as conn:
        conn.execute(
            """
            UPDATE runs
            SET status = 'completed', execution_id = ?, columns_json = ?,
                result_preview_json = ?, narrative = ?, row_count = ?,
                truncated = ?, elapsed_ms = ?, confirmation_token = NULL,
                confirmation_token_hash = NULL, updated_at = ?
            WHERE id = ?
            """,
            (
                execution_id,
                json_dumps(result.columns),
                json_dumps(result.rows),
                result.narrative,
                result.row_count,
                int(result.truncated),
                result.elapsed_ms,
                now,
                run_id,
            ),
        )
        conn.execute(
            """
            INSERT INTO messages(id, session_id, role, content, run_id, created_at)
            VALUES (?, ?, 'assistant', ?, ?, ?)
            """,
            (_new_id("msg"), row["session_id"], result.narrative, run_id, now),
        )
        conn.execute(
            "UPDATE sessions SET updated_at = ? WHERE id = ?",
            (now, row["session_id"]),
        )
        _audit(
            conn,
            action="query.executed",
            resource_type="run",
            resource_id=run_id,
            risk_level=row["risk_level"],
            metadata={
                "execution_id": execution_id,
                "row_count": result.row_count,
                "truncated": result.truncated,
                "elapsed_ms": result.elapsed_ms,
            },
        )
        return _run_to_dict(conn.execute("SELECT * FROM runs WHERE id = ?", (run_id,)).fetchone())


def get_results(execution_id: str, page: int, page_size: int) -> dict[str, object]:
    safe_page = max(1, page)
    safe_size = min(max(page_size, 10), 100)
    with meta_connection() as conn:
        row = conn.execute(
            "SELECT * FROM runs WHERE execution_id = ? AND status = 'completed'",
            (execution_id,),
        ).fetchone()
        if not row:
            raise ServiceError("RESULT_NOT_FOUND", "查询结果不存在。", 404)
        all_rows = json_loads(row["result_preview_json"], [])
        start = (safe_page - 1) * safe_size
        return {
            "columns": json_loads(row["columns_json"], []),
            "rows": all_rows[start : start + safe_size],
            "page": safe_page,
            "page_size": safe_size,
            "total": len(all_rows),
            "truncated": bool(row["truncated"]),
        }


def submit_feedback(
    run_id: str,
    field_name: str,
    feedback_type: str,
    comment: str,
) -> dict[str, object]:
    with meta_connection() as conn:
        run = conn.execute(
            "SELECT * FROM runs WHERE id = ? AND status = 'completed'",
            (run_id,),
        ).fetchone()
        if not run:
            raise ServiceError("RUN_NOT_COMPLETED", "只能对已完成的结果提交反馈。", 409)
        feedback_id = _new_id("fb")
        now = utc_now()
        conn.execute(
            """
            INSERT INTO feedback(
                id, run_id, execution_id, field_name, feedback_type, comment, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                feedback_id,
                run_id,
                run["execution_id"],
                field_name,
                feedback_type,
                comment.strip(),
                now,
            ),
        )
        _audit(
            conn,
            action="result.feedback_submitted",
            resource_type="run",
            resource_id=run_id,
            metadata={"feedback_id": feedback_id, "field": field_name},
        )
        return {
            "id": feedback_id,
            "run_id": run_id,
            "field_name": field_name,
            "feedback_type": feedback_type,
            "comment": comment.strip(),
            "created_at": now,
        }


def bootstrap() -> dict[str, object]:
    with meta_connection() as conn:
        stats = conn.execute(
            """
            SELECT
                COUNT(*) AS total_runs,
                SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_runs,
                SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) AS rejected_runs,
                ROUND(AVG(CASE WHEN elapsed_ms IS NOT NULL THEN elapsed_ms END), 1) AS avg_elapsed_ms
            FROM runs
            """
        ).fetchone()
        feedback_count = conn.execute("SELECT COUNT(*) FROM feedback").fetchone()[0]
        audit_count = conn.execute("SELECT COUNT(*) FROM audit_events").fetchone()[0]
    data_sources = list_data_sources()
    active_source = next(
        (source for source in data_sources if source["status"] == "active"),
        data_sources[0] if data_sources else None,
    )
    if not active_source:
        raise ServiceError("NO_ACTIVE_DATA_SOURCE", "没有可用的数据源，请先配置并启用。", 409)
    active_data_source = get_data_source_for_runtime(str(active_source["id"]))
    return {
        "user": CURRENT_USER,
        "data_source": active_data_source,
        "data_sources": data_sources,
        "active_data_source_id": active_data_source["id"],
        "agents": list_agents(),
        "examples": EXAMPLES,
        "metrics": catalog_list_metrics(str(active_data_source["id"])),
        "sessions": list_sessions(20),
        "stats": {
            "total_runs": stats["total_runs"] or 0,
            "completed_runs": stats["completed_runs"] or 0,
            "rejected_runs": stats["rejected_runs"] or 0,
            "avg_elapsed_ms": stats["avg_elapsed_ms"] or 0,
            "feedback_count": feedback_count,
            "audit_events": audit_count,
        },
        "capabilities": {
            "query_mode": "controlled",
            "llm_provider": "deterministic-demo",
            "confirmation_policy": "all_queries",
            "dialect": active_data_source["dialect"],
            "production_adapters": ["postgresql", "mysql"],
        },
    }


def list_metrics(data_source_id: str | None = None) -> list[dict[str, object]]:
    return catalog_list_metrics(data_source_id)


def list_audit_events(limit: int = 100) -> list[dict[str, object]]:
    with meta_connection() as conn:
        rows = conn.execute(
            """
            SELECT id, trace_id, actor_id, action, resource_type, resource_id,
                   result, risk_level, metadata_json, created_at
            FROM audit_events
            ORDER BY created_at DESC
            LIMIT ?
            """,
            (min(max(limit, 1), 200),),
        ).fetchall()
        return [
            {
                **{key: row[key] for key in row.keys() if key != "metadata_json"},
                "metadata": json_loads(row["metadata_json"], {}),
            }
            for row in rows
        ]

