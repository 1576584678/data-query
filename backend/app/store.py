from __future__ import annotations

import json
import random
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Iterator

from .config import DATA_DIR, DEMO_DB, META_DB


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def json_dumps(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def json_loads(value: str | None, default: object) -> object:
    if not value:
        return default
    try:
        return json.loads(value)
    except (TypeError, json.JSONDecodeError):
        return default


def connect_meta() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(META_DB, timeout=10, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA busy_timeout=5000")
    return conn


@contextmanager
def meta_connection() -> Iterator[sqlite3.Connection]:
    conn = connect_meta()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _seed_metadata(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS sessions (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            data_source TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            archived_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_updated ON sessions(updated_at DESC);

        CREATE TABLE IF NOT EXISTS messages (
            id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            run_id TEXT,
            created_at TEXT NOT NULL,
            FOREIGN KEY(session_id) REFERENCES sessions(id)
        );
        CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at);

        CREATE TABLE IF NOT EXISTS runs (
            id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL,
            question TEXT NOT NULL,
            status TEXT NOT NULL,
            data_source TEXT NOT NULL,
            sql_text TEXT,
            normalized_sql TEXT,
            sql_hash TEXT,
            assumptions_json TEXT NOT NULL DEFAULT '[]',
            evidence_json TEXT NOT NULL DEFAULT '[]',
            validation_json TEXT NOT NULL DEFAULT '{}',
            clarification_json TEXT,
            confidence REAL NOT NULL DEFAULT 0,
            risk_level TEXT NOT NULL DEFAULT 'low',
            confirmation_token TEXT,
            confirmation_token_hash TEXT,
            confirmation_expires_at TEXT,
            execution_id TEXT,
            columns_json TEXT NOT NULL DEFAULT '[]',
            result_preview_json TEXT NOT NULL DEFAULT '[]',
            narrative TEXT,
            row_count INTEGER NOT NULL DEFAULT 0,
            truncated INTEGER NOT NULL DEFAULT 0,
            elapsed_ms INTEGER,
            error_code TEXT,
            error_message TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(session_id) REFERENCES sessions(id)
        );
        CREATE INDEX IF NOT EXISTS idx_runs_session ON runs(session_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_runs_status ON runs(status);

        CREATE TABLE IF NOT EXISTS feedback (
            id TEXT PRIMARY KEY,
            run_id TEXT NOT NULL,
            execution_id TEXT NOT NULL,
            field_name TEXT NOT NULL,
            feedback_type TEXT NOT NULL,
            comment TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY(run_id) REFERENCES runs(id)
        );
        CREATE INDEX IF NOT EXISTS idx_feedback_run ON feedback(run_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS audit_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            trace_id TEXT NOT NULL,
            actor_id TEXT NOT NULL,
            action TEXT NOT NULL,
            resource_type TEXT NOT NULL,
            resource_id TEXT NOT NULL,
            result TEXT NOT NULL,
            risk_level TEXT NOT NULL,
            metadata_json TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_events(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_events(action, created_at DESC);

        CREATE TABLE IF NOT EXISTS data_sources (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            dialect TEXT NOT NULL,
            host TEXT,
            port INTEGER,
            database_name TEXT,
            username TEXT,
            secret_ref TEXT,
            file_path TEXT,
            status TEXT NOT NULL DEFAULT 'active',
            readonly_verified_at TEXT,
            schema_version INTEGER NOT NULL DEFAULT 0,
            schema_json TEXT NOT NULL DEFAULT '[]',
            max_rows INTEGER NOT NULL DEFAULT 1000,
            timeout_seconds INTEGER NOT NULL DEFAULT 30,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS agent_profiles (
            id TEXT PRIMARY KEY,
            data_source_id TEXT NOT NULL,
            name TEXT NOT NULL,
            provider TEXT NOT NULL,
            model TEXT NOT NULL,
            base_url TEXT,
            api_key_ref TEXT,
            prompt_version TEXT NOT NULL,
            mode TEXT NOT NULL DEFAULT 'rule_based',
            temperature REAL NOT NULL DEFAULT 0,
            max_tokens INTEGER NOT NULL DEFAULT 1200,
            timeout_seconds INTEGER NOT NULL DEFAULT 20,
            status TEXT NOT NULL DEFAULT 'active',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(data_source_id) REFERENCES data_sources(id)
        );
        CREATE INDEX IF NOT EXISTS idx_agent_data_source
            ON agent_profiles(data_source_id, status);

        CREATE TABLE IF NOT EXISTS semantic_metrics (
            id TEXT PRIMARY KEY,
            data_source_id TEXT NOT NULL,
            code TEXT NOT NULL,
            name TEXT NOT NULL,
            aliases_json TEXT NOT NULL DEFAULT '[]',
            definition TEXT NOT NULL,
            sql_expression TEXT NOT NULL,
            query_from TEXT NOT NULL,
            joins_json TEXT NOT NULL DEFAULT '[]',
            dimensions_json TEXT NOT NULL DEFAULT '[]',
            default_filters_json TEXT NOT NULL DEFAULT '[]',
            time_field TEXT,
            source_tables_json TEXT NOT NULL DEFAULT '[]',
            owner TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'draft',
            version INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(data_source_id, code),
            FOREIGN KEY(data_source_id) REFERENCES data_sources(id)
        );
        CREATE INDEX IF NOT EXISTS idx_metrics_data_source
            ON semantic_metrics(data_source_id, status);

        CREATE TABLE IF NOT EXISTS permission_policies (
            id TEXT PRIMARY KEY,
            data_source_id TEXT NOT NULL,
            role_id TEXT NOT NULL,
            scope TEXT NOT NULL DEFAULT 'department',
            row_predicate TEXT,
            masked_columns_json TEXT NOT NULL DEFAULT '[]',
            updated_at TEXT NOT NULL,
            UNIQUE(data_source_id, role_id),
            FOREIGN KEY(data_source_id) REFERENCES data_sources(id)
        );
        """
    )
    _ensure_column(conn, "sessions", "data_source_id", "TEXT")
    _ensure_column(conn, "runs", "data_source_id", "TEXT")
    _ensure_column(conn, "runs", "agent_profile_id", "TEXT")


def _ensure_column(conn: sqlite3.Connection, table: str, column: str, column_type: str) -> None:
    existing = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if column not in existing:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {column_type}")


def _seed_catalog(conn: sqlite3.Connection) -> None:
    now = utc_now()
    existing = conn.execute("SELECT COUNT(*) FROM data_sources").fetchone()[0]
    if existing:
        conn.execute(
            "UPDATE sessions SET data_source_id = 'ds_sales' WHERE data_source_id IS NULL"
        )
        conn.execute("UPDATE runs SET data_source_id = 'ds_sales' WHERE data_source_id IS NULL")
        conn.execute(
            "UPDATE runs SET agent_profile_id = 'agent_sales_rule' WHERE agent_profile_id IS NULL"
        )
        return

    from .connectors import introspect_schema

    data_source = {
        "id": "ds_sales",
        "name": "销售分析库",
        "dialect": "sqlite",
        "file_path": str(DEMO_DB),
        "max_rows": 1000,
        "timeout_seconds": 30,
    }
    schema = introspect_schema(data_source)
    conn.execute(
        """
        INSERT INTO data_sources(
            id, name, dialect, host, port, database_name, username, secret_ref,
            file_path, status, readonly_verified_at, schema_version, schema_json,
            max_rows, timeout_seconds, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            "ds_sales",
            "销售分析库",
            "sqlite",
            None,
            None,
            None,
            None,
            None,
            str(DEMO_DB),
            "active",
            now,
            1,
            json_dumps(schema),
            1000,
            30,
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
            "agent_sales_rule",
            "ds_sales",
            "销售分析 Agent",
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
    dimensions = [
        {
            "key": "channel",
            "aliases": ["渠道"],
            "select": "c.name AS channel",
            "group": "c.name",
            "join": "JOIN channels AS c ON c.id = o.channel_id",
        },
        {
            "key": "region",
            "aliases": ["地区", "区域"],
            "select": "o.region AS region",
            "group": "o.region",
            "join": "",
        },
        {
            "key": "date",
            "aliases": ["趋势", "每天", "按日"],
            "select": "date(o.paid_at) AS trade_date",
            "group": "date(o.paid_at)",
            "join": "",
        },
    ]
    metrics = [
        (
            "metric_gmv",
            "gmv",
            "GMV",
            ["gmv", "成交额", "销售额", "商品交易总额"],
            "支付成功订单的商品金额，按支付时间统计。",
            "ROUND(SUM(o.gmv), 2) AS gmv",
            "orders AS o",
            ["o.status = 'paid'"],
            "paid_at",
            ["orders", "channels"],
            "销售数据组",
            "published",
            12,
        ),
        (
            "metric_orders",
            "order_count",
            "订单量",
            ["订单量", "订单数", "单量"],
            "支付成功订单数量。",
            "COUNT(*) AS order_count",
            "orders AS o",
            ["o.status = 'paid'"],
            "paid_at",
            ["orders"],
            "销售数据组",
            "published",
            8,
        ),
        (
            "metric_aov_orders",
            "aov_gmv_orders",
            "客单价（GMV / 订单量）",
            ["客单价", "平均订单金额"],
            "GMV 除以支付成功订单量。",
            "ROUND(SUM(o.gmv) / NULLIF(COUNT(*), 0), 2) AS avg_order_value",
            "orders AS o",
            ["o.status = 'paid'"],
            "paid_at",
            ["orders"],
            "经营分析组",
            "published",
            5,
        ),
        (
            "metric_aov_avg",
            "aov_order_average",
            "客单价（订单平均金额）",
            ["客单价", "订单均价"],
            "支付成功订单金额的算术平均值。",
            "ROUND(AVG(o.gmv), 2) AS avg_order_value",
            "orders AS o",
            ["o.status = 'paid'"],
            "paid_at",
            ["orders"],
            "经营分析组",
            "published",
            3,
        ),
    ]
    for (
        metric_id,
        code,
        name,
        aliases,
        definition,
        sql_expression,
        query_from,
        filters,
        time_field,
        source_tables,
        owner,
        status,
        version,
    ) in metrics:
        conn.execute(
            """
            INSERT INTO semantic_metrics(
                id, data_source_id, code, name, aliases_json, definition,
                sql_expression, query_from, joins_json, dimensions_json,
                default_filters_json, time_field, source_tables_json, owner,
                status, version, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                metric_id,
                "ds_sales",
                code,
                name,
                json_dumps(aliases),
                definition,
                sql_expression,
                query_from,
                json_dumps([]),
                json_dumps(dimensions),
                json_dumps(filters),
                time_field,
                json_dumps(source_tables),
                owner,
                status,
                version,
                now,
                now,
            ),
        )
    conn.execute(
        """
        INSERT INTO permission_policies(
            id, data_source_id, role_id, scope, row_predicate,
            masked_columns_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            "policy_sales_business",
            "ds_sales",
            "business_user",
            "department",
            "o.department_id = :user.department_id",
            json_dumps(["customer_id"]),
            now,
        ),
    )
    conn.execute("UPDATE sessions SET data_source_id = 'ds_sales' WHERE data_source_id IS NULL")
    conn.execute("UPDATE runs SET data_source_id = 'ds_sales' WHERE data_source_id IS NULL")
    conn.execute(
        "UPDATE runs SET agent_profile_id = 'agent_sales_rule' WHERE agent_profile_id IS NULL"
    )


def _seed_demo_business_db() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DEMO_DB)
    try:
        count = conn.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='orders'").fetchone()[0]
        if count:
            existing = conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0]
            if existing:
                return

        conn.executescript(
            """
            DROP TABLE IF EXISTS orders;
            DROP TABLE IF EXISTS channels;
            CREATE TABLE channels (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL
            );
            CREATE TABLE orders (
                id INTEGER PRIMARY KEY,
                order_no TEXT NOT NULL,
                channel_id INTEGER NOT NULL,
                region TEXT NOT NULL,
                department_id INTEGER NOT NULL,
                status TEXT NOT NULL,
                paid_at TEXT NOT NULL,
                quantity INTEGER NOT NULL,
                unit_price REAL NOT NULL,
                discount REAL NOT NULL,
                gmv REAL NOT NULL,
                customer_id INTEGER NOT NULL
            );
            """
        )
        channels = [
            (1, "天猫"),
            (2, "京东"),
            (3, "抖音"),
            (4, "小程序"),
            (5, "线下门店"),
        ]
        conn.executemany("INSERT INTO channels(id, name) VALUES (?, ?)", channels)

        rng = random.Random(20261207)
        regions = ["华东", "华南", "华北", "西南", "华中"]
        now = datetime.now().replace(microsecond=0)
        rows: list[tuple[object, ...]] = []
        for idx in range(1, 9001):
            channel_id = rng.choices([1, 2, 3, 4, 5], weights=[27, 24, 21, 18, 10], k=1)[0]
            region = rng.choices(regions, weights=[34, 23, 19, 13, 11], k=1)[0]
            status = rng.choices(["paid", "refunded", "cancelled"], weights=[85, 8, 7], k=1)[0]
            paid = now - timedelta(
                days=rng.randint(0, 120),
                hours=rng.randint(0, 23),
                minutes=rng.randint(0, 59),
            )
            quantity = rng.randint(1, 5)
            unit_price = round(rng.uniform(28, 2200), 2)
            discount = round(rng.uniform(0, 0.28), 3)
            gmv = round(quantity * unit_price * (1 - discount), 2)
            rows.append(
                (
                    idx,
                    f"SO{paid:%Y%m%d}{idx:06d}",
                    channel_id,
                    region,
                    rng.randint(1, 4),
                    status,
                    paid.strftime("%Y-%m-%d %H:%M:%S"),
                    quantity,
                    unit_price,
                    discount,
                    gmv,
                    rng.randint(1000, 4800),
                )
            )
        conn.executemany(
            """
            INSERT INTO orders(
                id, order_no, channel_id, region, department_id, status,
                paid_at, quantity, unit_price, discount, gmv, customer_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            rows,
        )
        conn.executescript(
            """
            CREATE INDEX idx_orders_paid_at ON orders(paid_at);
            CREATE INDEX idx_orders_channel_paid ON orders(channel_id, paid_at);
            CREATE INDEX idx_orders_region_paid ON orders(region, paid_at);
            CREATE INDEX idx_orders_status_paid ON orders(status, paid_at);
            CREATE INDEX idx_orders_department ON orders(department_id);
            ANALYZE;
            """
        )
        conn.commit()
    finally:
        conn.close()


def _seed_example_run(conn: sqlite3.Connection) -> None:
    existing = conn.execute("SELECT COUNT(*) FROM sessions").fetchone()[0]
    if existing:
        return

    now = datetime.now(timezone.utc)
    today = date.today()
    start = today - timedelta(days=today.weekday() + 7)
    end = start + timedelta(days=7)
    sql = f"""
SELECT c.name AS channel, ROUND(SUM(o.gmv), 2) AS gmv
FROM orders AS o
JOIN channels AS c ON c.id = o.channel_id
WHERE o.status = 'paid'
  AND o.paid_at >= '{start:%Y-%m-%d}'
  AND o.paid_at < '{end:%Y-%m-%d}'
GROUP BY c.name
ORDER BY gmv DESC
LIMIT 1000
""".strip()
    business = sqlite3.connect(DEMO_DB)
    business.row_factory = sqlite3.Row
    try:
        rows = [dict(row) for row in business.execute(sql).fetchall()]
    finally:
        business.close()

    top = rows[0] if rows else None
    narrative = (
        f"上周各渠道中，{top['channel']} GMV 最高，为 {top['gmv']:,.2f} 元。"
        if top
        else "上周没有符合条件的支付订单。"
    )
    session_id = "sess_demo_gmv"
    run_id = "run_demo_gmv"
    created = (now - timedelta(hours=2)).isoformat(timespec="seconds")
    updated = (now - timedelta(hours=1, minutes=56)).isoformat(timespec="seconds")
    conn.execute(
        """
        INSERT INTO sessions(
            id, title, data_source, data_source_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        """,
        (session_id, "上周各渠道 GMV", "销售分析库", "ds_sales", created, updated),
    )
    conn.execute(
        "INSERT INTO messages(id, session_id, role, content, run_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        ("msg_demo_user", session_id, "user", "上周各渠道 GMV", run_id, created),
    )
    conn.execute(
        "INSERT INTO messages(id, session_id, role, content, run_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        ("msg_demo_assistant", session_id, "assistant", narrative, run_id, updated),
    )
    conn.execute(
        """
        INSERT INTO runs(
            id, session_id, question, status, data_source, data_source_id,
            agent_profile_id, sql_text, normalized_sql, sql_hash, assumptions_json,
            evidence_json, validation_json, confidence, risk_level, execution_id,
            columns_json, result_preview_json, narrative, row_count, truncated,
            elapsed_ms, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            run_id,
            session_id,
            "上周各渠道 GMV",
            "completed",
            "销售分析库",
            "ds_sales",
            "agent_sales_rule",
            sql,
            sql,
            f"demo-{len(sql)}",
            json_dumps(["GMV 按支付成功订单统计", "渠道按下单渠道归属"]),
            json_dumps([{"type": "metric", "id": "metric_gmv", "label": "GMV"}]),
            json_dumps({"decision": "pass", "rules": ["single_statement", "read_only", "limit_enforced"]}),
            0.91,
            "low",
            "exec_demo_gmv",
            json_dumps(["channel", "gmv"]),
            json_dumps(rows),
            narrative,
            len(rows),
            0,
            84,
            created,
            updated,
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
            "trace_demo",
            "user_business",
            "query.executed",
            "run",
            run_id,
            "success",
            "low",
            json_dumps({"row_count": len(rows), "elapsed_ms": 84}),
            updated,
        ),
    )


def initialize_databases() -> None:
    _seed_demo_business_db()
    with meta_connection() as conn:
        _seed_metadata(conn)
        _seed_catalog(conn)
        _seed_example_run(conn)


def reset_data_files() -> None:
    for path in (META_DB, DEMO_DB):
        Path(path).unlink(missing_ok=True)

