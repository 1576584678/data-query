from __future__ import annotations

import asyncio
import json
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import catalog, service
from .config import FRONTEND_DIST
from .errors import ServiceError
from .store import initialize_databases


class CreateSessionRequest(BaseModel):
    title: str = Field(default="新会话", max_length=80)
    data_source_id: str | None = Field(default=None, max_length=80)


class SubmitQuestionRequest(BaseModel):
    content: str = Field(min_length=1, max_length=2000)
    data_source_id: str | None = Field(default=None, max_length=80)


class ClarifyRequest(BaseModel):
    option_id: str = Field(min_length=1, max_length=80)


class UpdateSqlRequest(BaseModel):
    sql: str = Field(min_length=1, max_length=100_000)


class ConfirmRequest(BaseModel):
    token: str = Field(min_length=8)
    sql_hash: str = Field(min_length=8)


class FeedbackRequest(BaseModel):
    field_name: str = Field(min_length=1, max_length=120)
    feedback_type: str = Field(min_length=1, max_length=40)
    comment: str = Field(min_length=1, max_length=2000)


class DataSourceRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    dialect: str = Field(default="sqlite", max_length=20)
    host: str | None = Field(default=None, max_length=255)
    port: int | None = Field(default=None, ge=1, le=65535)
    database_name: str | None = Field(default=None, max_length=120)
    username: str | None = Field(default=None, max_length=120)
    secret_ref: str | None = Field(default=None, max_length=160)
    file_path: str | None = Field(default=None, max_length=1000)
    max_rows: int = Field(default=1000, ge=10, le=5000)
    timeout_seconds: int = Field(default=30, ge=5, le=120)
    status: str = Field(default="active", max_length=20)


class AgentRequest(BaseModel):
    data_source_id: str = Field(min_length=1, max_length=80)
    name: str = Field(min_length=1, max_length=120)
    provider: str = Field(default="internal", max_length=80)
    model: str = Field(default="deterministic-demo", max_length=120)
    base_url: str | None = Field(default=None, max_length=500)
    api_key_ref: str | None = Field(default=None, max_length=160)
    prompt_version: str = Field(default="rule-v1", max_length=80)
    mode: str = Field(default="rule_based", max_length=80)
    temperature: float = Field(default=0, ge=0, le=2)
    max_tokens: int = Field(default=1200, ge=128, le=32000)
    timeout_seconds: int = Field(default=20, ge=1, le=120)
    status: str = Field(default="active", max_length=20)


class MetricRequest(BaseModel):
    data_source_id: str = Field(min_length=1, max_length=80)
    code: str = Field(min_length=1, max_length=80)
    name: str = Field(min_length=1, max_length=120)
    aliases: list[str] = Field(default_factory=list)
    definition: str = Field(default="", max_length=2000)
    sql_expression: str = Field(min_length=1, max_length=20000)
    query_from: str = Field(min_length=1, max_length=2000)
    joins: list[dict[str, str]] = Field(default_factory=list)
    dimensions: list[dict[str, str]] = Field(default_factory=list)
    default_filters: list[str] = Field(default_factory=list)
    time_field: str | None = Field(default=None, max_length=120)
    source_tables: list[str] = Field(default_factory=list)
    owner: str = Field(default="未指定", max_length=120)
    status: str = Field(default="draft", max_length=20)


class PermissionPolicyRequest(BaseModel):
    data_source_id: str = Field(min_length=1, max_length=80)
    role_id: str = Field(min_length=1, max_length=80)
    scope: str = Field(default="department", max_length=80)
    row_predicate: str = Field(default="", max_length=2000)
    masked_columns: list[str] = Field(default_factory=list)


@asynccontextmanager
async def lifespan(_: FastAPI):
    initialize_databases()
    yield


app = FastAPI(
    title="DataQuery Agent API",
    version="1.0.0",
    docs_url="/api/docs",
    openapi_url="/api/openapi.json",
    lifespan=lifespan,
)
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def request_context(request: Request, call_next):
    request_id = request.headers.get("X-Request-Id", uuid.uuid4().hex)
    started = time.perf_counter()
    response = await call_next(request)
    elapsed_ms = (time.perf_counter() - started) * 1000
    response.headers["X-Request-Id"] = request_id
    response.headers["Server-Timing"] = f"app;dur={elapsed_ms:.2f}"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(ServiceError)
async def service_error_handler(_: Request, exc: ServiceError):
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": {"code": exc.code, "message": exc.message, "retryable": False}},
    )


@app.get("/api/v1/health")
async def health():
    return {"status": "ok", "version": "1.0.0", "service": "dataquery-agent"}


@app.get("/api/v1/bootstrap")
async def bootstrap():
    return service.bootstrap()


@app.get("/api/v1/sessions")
async def sessions(limit: int = Query(default=50, ge=1, le=100)):
    return {"items": service.list_sessions(limit)}


@app.post("/api/v1/sessions", status_code=201)
async def create_session(payload: CreateSessionRequest):
    return service.create_session(payload.title, payload.data_source_id)


@app.get("/api/v1/sessions/{session_id}")
async def get_session(session_id: str):
    return service.get_session(session_id)


@app.post("/api/v1/sessions/{session_id}/messages", status_code=201)
async def submit_question(session_id: str, payload: SubmitQuestionRequest):
    return service.submit_question(session_id, payload.content, payload.data_source_id)


@app.get("/api/v1/runs/{run_id}")
async def get_run(run_id: str):
    return service.get_run(run_id)


@app.get("/api/v1/runs/{run_id}/events")
async def run_events(run_id: str):
    run = service.get_run(run_id)

    async def event_stream():
        events = [
            ("run.status", {"run_id": run_id, "status": run["status"]}),
            (
                "validation.result",
                {"run_id": run_id, "validation": run["validation"]},
            ),
        ]
        if run["status"] == "awaiting_confirmation":
            events.append(
                (
                    "confirmation.required",
                    {
                        "run_id": run_id,
                        "risk_level": run["risk_level"],
                        "sql_hash": run["sql"]["hash"],
                    },
                )
            )
        elif run["status"] == "completed":
            events.append(
                (
                    "assistant.final",
                    {
                        "run_id": run_id,
                        "narrative": run["result"]["narrative"],
                    },
                )
            )
        for index, (event_name, data) in enumerate(events, start=1):
            yield f"id: {index}\nevent: {event_name}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"
            await asyncio.sleep(0.01)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/api/v1/runs/{run_id}/clarify")
async def clarify(run_id: str, payload: ClarifyRequest):
    return service.clarify(run_id, payload.option_id)


@app.put("/api/v1/runs/{run_id}/sql")
async def update_sql(run_id: str, payload: UpdateSqlRequest):
    return service.update_sql(run_id, payload.sql)


@app.post("/api/v1/runs/{run_id}/confirm")
async def confirm(run_id: str, payload: ConfirmRequest):
    return service.confirm_run(run_id, payload.token, payload.sql_hash)


@app.get("/api/v1/executions/{execution_id}/results")
async def results(
    execution_id: str,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=10, le=100),
):
    return service.get_results(execution_id, page, page_size)


@app.post("/api/v1/runs/{run_id}/feedback", status_code=201)
async def feedback(run_id: str, payload: FeedbackRequest):
    return service.submit_feedback(
        run_id,
        payload.field_name,
        payload.feedback_type,
        payload.comment,
    )


@app.get("/api/v1/admin/data-sources")
async def data_sources():
    return {"items": catalog.list_data_sources()}


@app.get("/api/v1/admin/data-sources/{data_source_id}")
async def data_source_detail(data_source_id: str):
    return catalog.get_data_source(data_source_id)


@app.post("/api/v1/admin/data-sources", status_code=201)
async def create_data_source(payload: DataSourceRequest):
    return catalog.save_data_source(payload.model_dump())


@app.put("/api/v1/admin/data-sources/{data_source_id}")
async def update_data_source(data_source_id: str, payload: DataSourceRequest):
    return catalog.save_data_source(payload.model_dump(), data_source_id)


@app.post("/api/v1/admin/data-sources/{data_source_id}/test")
async def test_data_source(data_source_id: str):
    return catalog.test_data_source_connection(data_source_id)


@app.post("/api/v1/admin/data-sources/{data_source_id}/sync-schema")
async def sync_data_source_schema(data_source_id: str):
    return catalog.sync_data_source_schema(data_source_id)


@app.get("/api/v1/admin/agents")
async def agents(data_source_id: str | None = Query(default=None, max_length=80)):
    return {"items": catalog.list_agents(data_source_id)}


@app.post("/api/v1/admin/agents", status_code=201)
async def create_agent(payload: AgentRequest):
    return catalog.save_agent(payload.model_dump())


@app.put("/api/v1/admin/agents/{agent_id}")
async def update_agent(agent_id: str, payload: AgentRequest):
    return catalog.save_agent(payload.model_dump(), agent_id)


@app.get("/api/v1/admin/metrics")
async def metrics(
    data_source_id: str | None = Query(default=None, max_length=80),
    include_drafts: bool = Query(default=True),
):
    return {
        "items": catalog.list_metrics(
            data_source_id,
            include_drafts=include_drafts,
        )
    }


@app.post("/api/v1/admin/metrics", status_code=201)
async def create_metric(payload: MetricRequest):
    return catalog.save_metric(payload.model_dump())


@app.put("/api/v1/admin/metrics/{metric_id}")
async def update_metric(metric_id: str, payload: MetricRequest):
    return catalog.save_metric(payload.model_dump(), metric_id)


@app.post("/api/v1/admin/metrics/{metric_id}/publish")
async def publish_metric(metric_id: str):
    return catalog.publish_metric(metric_id)


@app.get("/api/v1/admin/permission-policies")
async def permission_policies(
    data_source_id: str | None = Query(default=None, max_length=80),
):
    return {"items": catalog.list_permission_policies(data_source_id)}


@app.put("/api/v1/admin/permission-policies")
async def save_permission_policy(payload: PermissionPolicyRequest):
    return catalog.save_permission_policy(payload.model_dump())


@app.get("/api/v1/admin/audit-events")
async def audit_events(limit: int = Query(default=100, ge=1, le=200)):
    return {"items": service.list_audit_events(limit)}


if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_frontend(full_path: str):
        candidate = FRONTEND_DIST / full_path
        if candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")

