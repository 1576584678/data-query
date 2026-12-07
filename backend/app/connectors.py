from __future__ import annotations

import os
import sqlite3
import time
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

from .config import MAX_RESULT_ROWS, QUERY_TIMEOUT_SECONDS


def _secret_value(secret_ref: str | None) -> str:
    if not secret_ref:
        return ""
    return os.getenv(secret_ref, "")


def _to_jsonable(value: Any) -> Any:
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, bytes):
        return f"<binary:{len(value)} bytes>"
    return value


def _sqlite_uri(data_source: dict[str, Any], readonly: bool = True) -> str:
    file_path = Path(data_source.get("file_path") or "").expanduser().resolve()
    if not file_path.exists():
        raise ValueError(f"SQLite 文件不存在：{file_path}")
    return f"file:{file_path}?mode=ro" if readonly else str(file_path)


def connect_readonly(data_source: dict[str, Any]):
    dialect = (data_source.get("dialect") or "sqlite").lower()
    timeout = int(data_source.get("timeout_seconds") or QUERY_TIMEOUT_SECONDS)
    if dialect == "sqlite":
        conn = sqlite3.connect(
            _sqlite_uri(data_source),
            uri=True,
            timeout=min(timeout, 30),
            check_same_thread=False,
        )
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA query_only=ON")
        conn.execute("PRAGMA busy_timeout=5000")
        return conn

    username = data_source.get("username") or ""
    password = _secret_value(data_source.get("secret_ref"))
    if dialect == "mysql":
        try:
            import pymysql
            from pymysql.cursors import DictCursor
        except ImportError as exc:
            raise RuntimeError("MySQL 连接需要安装 PyMySQL。") from exc
        conn = pymysql.connect(
            host=data_source.get("host") or "127.0.0.1",
            port=int(data_source.get("port") or 3306),
            user=username,
            password=password,
            database=data_source.get("database_name"),
            cursorclass=DictCursor,
            charset="utf8mb4",
            connect_timeout=min(timeout, 10),
            read_timeout=timeout,
            autocommit=False,
        )
        with conn.cursor() as cursor:
            cursor.execute("SET SESSION TRANSACTION READ ONLY")
        return conn

    if dialect in {"postgres", "postgresql"}:
        try:
            import psycopg
            from psycopg.rows import dict_row
        except ImportError as exc:
            raise RuntimeError("PostgreSQL 连接需要安装 psycopg。") from exc
        conn = psycopg.connect(
            host=data_source.get("host") or "127.0.0.1",
            port=int(data_source.get("port") or 5432),
            dbname=data_source.get("database_name"),
            user=username,
            password=password,
            connect_timeout=min(timeout, 10),
            row_factory=dict_row,
            autocommit=False,
        )
        with conn.cursor() as cursor:
            cursor.execute("SET TRANSACTION READ ONLY")
        return conn

    raise ValueError(f"不支持的数据源类型：{dialect}")


def test_connection(data_source: dict[str, Any]) -> dict[str, Any]:
    started = time.perf_counter()
    conn = connect_readonly(data_source)
    try:
        if (data_source.get("dialect") or "").lower() == "sqlite":
            cursor = conn.execute("SELECT 1 AS ok")
            cursor.fetchone()
        else:
            with conn.cursor() as cursor:
                cursor.execute("SELECT 1 AS ok")
                cursor.fetchone()
        elapsed_ms = max(1, round((time.perf_counter() - started) * 1000))
        return {
            "ok": True,
            "readonly": True,
            "elapsed_ms": elapsed_ms,
            "message": "连接成功，只读会话已启用。",
        }
    finally:
        conn.close()


def introspect_schema(data_source: dict[str, Any]) -> list[dict[str, Any]]:
    dialect = (data_source.get("dialect") or "sqlite").lower()
    conn = connect_readonly(data_source)
    try:
        tables: list[dict[str, Any]] = []
        if dialect == "sqlite":
            table_rows = conn.execute(
                """
                SELECT name
                FROM sqlite_master
                WHERE type = 'table'
                  AND name NOT LIKE 'sqlite_%'
                ORDER BY name
                """
            ).fetchall()
            for table_row in table_rows:
                table_name = table_row["name"]
                columns = []
                for column in conn.execute(f'PRAGMA table_info("{table_name}")').fetchall():
                    columns.append(
                        {
                            "name": column["name"],
                            "type": column["type"] or "unknown",
                            "nullable": not bool(column["notnull"]),
                            "primary_key": bool(column["pk"]),
                        }
                    )
                tables.append({"table": table_name, "columns": columns})
            return tables

        if dialect == "mysql":
            with conn.cursor() as cursor:
                cursor.execute(
                    """
                    SELECT table_name, column_name, data_type, is_nullable, column_key,
                           ordinal_position
                    FROM information_schema.columns
                    WHERE table_schema = %s
                    ORDER BY table_name, ordinal_position
                    """,
                    (data_source.get("database_name"),),
                )
                rows = cursor.fetchall()
            grouped: dict[str, list[dict[str, Any]]] = {}
            for row in rows:
                grouped.setdefault(row["table_name"], []).append(
                    {
                        "name": row["column_name"],
                        "type": row["data_type"],
                        "nullable": row["is_nullable"] == "YES",
                        "primary_key": row["column_key"] == "PRI",
                    }
                )
            return [{"table": table, "columns": columns} for table, columns in grouped.items()]

        if dialect in {"postgres", "postgresql"}:
            with conn.cursor() as cursor:
                cursor.execute(
                    """
                    SELECT c.table_name, c.column_name, c.data_type, c.is_nullable,
                           c.ordinal_position,
                           EXISTS (
                               SELECT 1
                               FROM information_schema.table_constraints tc
                               JOIN information_schema.key_column_usage kcu
                                 ON tc.constraint_name = kcu.constraint_name
                                AND tc.table_schema = kcu.table_schema
                               WHERE tc.constraint_type = 'PRIMARY KEY'
                                 AND tc.table_schema = c.table_schema
                                 AND tc.table_name = c.table_name
                                 AND kcu.column_name = c.column_name
                           ) AS primary_key
                    FROM information_schema.columns c
                    WHERE c.table_schema NOT IN ('pg_catalog', 'information_schema')
                    ORDER BY c.table_name, c.ordinal_position
                    """
                )
                rows = cursor.fetchall()
            grouped = {}
            for row in rows:
                grouped.setdefault(row["table_name"], []).append(
                    {
                        "name": row["column_name"],
                        "type": row["data_type"],
                        "nullable": row["is_nullable"] == "YES",
                        "primary_key": bool(row["primary_key"]),
                    }
                )
            return [{"table": table, "columns": columns} for table, columns in grouped.items()]
    finally:
        conn.close()
    return []


def execute_query(data_source: dict[str, Any], sql: str) -> dict[str, Any]:
    max_rows = int(data_source.get("max_rows") or MAX_RESULT_ROWS)
    timeout = int(data_source.get("timeout_seconds") or QUERY_TIMEOUT_SECONDS)
    dialect = (data_source.get("dialect") or "sqlite").lower()
    start = time.perf_counter()
    deadline = start + timeout
    conn = connect_readonly(data_source)
    try:
        if dialect in {"mysql", "postgres", "postgresql"}:
            if dialect == "mysql":
                conn.ping(reconnect=False)
            else:
                conn.execute("SET statement_timeout = %s", (timeout * 1000,))
        if dialect == "sqlite":
            conn.set_progress_handler(lambda: 1 if time.perf_counter() > deadline else 0, 20_000)
            cursor = conn.execute(sql)
            columns = [item[0] for item in cursor.description or []]
            raw_rows = cursor.fetchmany(max_rows + 1)
            rows = [{key: _to_jsonable(row[key]) for key in row.keys()} for row in raw_rows[:max_rows]]
        else:
            with conn.cursor() as cursor:
                cursor.execute(sql)
                columns = [item[0] for item in cursor.description or []]
                raw_rows = cursor.fetchmany(max_rows + 1)
                rows = [
                    {key: _to_jsonable(value) for key, value in dict(row).items()}
                    for row in raw_rows[:max_rows]
                ]
        elapsed_ms = max(1, round((time.perf_counter() - start) * 1000))
        return {
            "columns": columns,
            "rows": rows,
            "row_count": len(rows),
            "truncated": len(raw_rows) > max_rows,
            "elapsed_ms": elapsed_ms,
        }
    finally:
        conn.close()

