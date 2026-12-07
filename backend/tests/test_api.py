import os
import tempfile
from pathlib import Path

os.environ["DATAQUERY_DATA_DIR"] = tempfile.mkdtemp(prefix="dataquery-test-")

from fastapi.testclient import TestClient

from app.main import app
from app.config import DEMO_DB


def test_query_confirmation_flow():
    with TestClient(app) as client:
        bootstrap = client.get("/api/v1/bootstrap")
        assert bootstrap.status_code == 200
        assert bootstrap.json()["capabilities"]["confirmation_policy"] == "all_queries"

        session = client.post("/api/v1/sessions", json={"title": "API test"}).json()
        run = client.post(
            f"/api/v1/sessions/{session['id']}/messages",
            json={"content": "上周各渠道 GMV"},
        ).json()
        assert run["status"] == "awaiting_confirmation"
        assert run["confirmation"]["token"]

        confirmed = client.post(
            f"/api/v1/runs/{run['id']}/confirm",
            json={
                "token": run["confirmation"]["token"],
                "sql_hash": run["sql"]["hash"],
            },
        )
        assert confirmed.status_code == 200
        body = confirmed.json()
        assert body["status"] == "completed"
        assert body["result"]["row_count"] > 0
        assert len(body["result"]["rows"]) <= 25

        results = client.get(
            f"/api/v1/executions/{body['result']['execution_id']}/results",
            params={"page": 1, "page_size": 10},
        )
        assert results.status_code == 200
        assert results.json()["total"] == body["result"]["row_count"]
        assert len(results.json()["rows"]) <= 10

        feedback = client.post(
            f"/api/v1/runs/{run['id']}/feedback",
            json={
                "field_name": "gmv",
                "feedback_type": "wrong_definition",
                "comment": "口径需要复核",
            },
        )
        assert feedback.status_code == 201


def test_clarification_flow():
    with TestClient(app) as client:
        session = client.post("/api/v1/sessions", json={"title": "Clarify"}).json()
        run = client.post(
            f"/api/v1/sessions/{session['id']}/messages",
            json={"content": "最近 7 天客单价，按地区"},
        ).json()
        assert run["status"] == "clarifying"
        option_id = run["clarification"]["options"][1]["id"]
        clarified = client.post(
            f"/api/v1/runs/{run['id']}/clarify",
            json={"option_id": option_id},
        ).json()
        assert clarified["status"] == "awaiting_confirmation"
        assert "AVG" in clarified["sql"]["normalized"].upper()


def test_rejects_unsafe_sql_edit():
    with TestClient(app) as client:
        session = client.post("/api/v1/sessions", json={"title": "Unsafe"}).json()
        run = client.post(
            f"/api/v1/sessions/{session['id']}/messages",
            json={"content": "上周 GMV"},
        ).json()
        edited = client.put(
            f"/api/v1/runs/{run['id']}/sql",
            json={"sql": "DELETE FROM orders"},
        ).json()
        assert edited["status"] == "rejected"
        assert edited["error"]["code"] == "READ_ONLY_REQUIRED"


def test_data_source_agent_metric_and_policy_configuration():
    with TestClient(app) as client:
        source = client.post(
            "/api/v1/admin/data-sources",
            json={
                "name": "配置测试库",
                "dialect": "sqlite",
                "file_path": str(DEMO_DB),
                "max_rows": 200,
                "timeout_seconds": 10,
                "status": "active",
            },
        ).json()
        assert client.post(
            f"/api/v1/admin/data-sources/{source['id']}/test"
        ).json()["ok"]
        schema = client.post(
            f"/api/v1/admin/data-sources/{source['id']}/sync-schema"
        ).json()
        assert len(schema["tables"]) >= 2

        agent = client.post(
            "/api/v1/admin/agents",
            json={
                "data_source_id": source["id"],
                "name": "配置测试 Agent",
                "provider": "internal",
                "model": "deterministic-demo",
                "base_url": "",
                "api_key_ref": "",
                "prompt_version": "rule-v1",
                "mode": "rule_based",
                "temperature": 0,
                "max_tokens": 1200,
                "timeout_seconds": 20,
                "status": "active",
            },
        )
        assert agent.status_code == 201

        metric = client.post(
            "/api/v1/admin/metrics",
            json={
                "data_source_id": source["id"],
                "code": "test_config_gmv",
                "name": "配置测试成交额",
                "aliases": ["配置测试成交额"],
                "definition": "配置测试 GMV",
                "sql_expression": "ROUND(SUM(o.gmv), 2) AS gmv",
                "query_from": "orders AS o",
                "joins": [],
                "dimensions": [],
                "default_filters": ["o.status = 'paid'"],
                "time_field": "paid_at",
                "source_tables": ["orders"],
                "owner": "QA",
                "status": "draft",
            },
        )
        assert metric.status_code == 201
        published = client.post(
            f"/api/v1/admin/metrics/{metric.json()['id']}/publish"
        )
        assert published.json()["status"] == "published"

        policy = client.put(
            "/api/v1/admin/permission-policies",
            json={
                "data_source_id": source["id"],
                "role_id": "analyst",
                "scope": "department",
                "row_predicate": "o.department_id = :user.department_id",
                "masked_columns": ["customer_id"],
            },
        )
        assert policy.status_code == 200

        session = client.post(
            "/api/v1/sessions",
            json={"title": "配置测试会话", "data_source_id": source["id"]},
        ).json()
        run = client.post(
            f"/api/v1/sessions/{session['id']}/messages",
            json={"content": "配置测试成交额", "data_source_id": source["id"]},
        )
        assert run.status_code == 201
        assert run.json()["data_source_id"] == source["id"]
        assert run.json()["status"] == "awaiting_confirmation"

