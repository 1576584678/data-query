# 数问 · AI 数据分析 Agent 详细设计方案 v1.0

> 依据《SQL分析Agent产品设计文档-v0.1.md》编写。本文聚焦可落地的产品、前端、后端与 AI 工程方案，默认采用企业内网私有化部署、只读数据访问、语义层受控问数、MVP 全量 SQL 人工确认后执行。

## 0. 文档信息

| 项目 | 内容 |
| --- | --- |
| 版本 | v1.0 |
| 日期 | 2026-12-07 |
| 上游文档 | SQL分析Agent产品设计文档-v0.1.md |
| 设计范围 | Web 前端、后端服务、Agent 编排、语义层、权限安全、数据模型、接口、部署、测试与上线 |
| 目标部署 | 企业内网私有化 |
| 首期数据源 | MySQL 8.x、PostgreSQL 14+，单数据源或少数据源 |
| 首期范围 | FR-01 至 FR-08、FR-10、FR-12；FR-09 提供基础配置能力；FR-11 做字段级反馈闭环 |

## 1. 设计结论摘要

### 1.1 核心架构决策

1. 采用 **React + TypeScript** 构建单页工作台，面向业务人员和数据分析师，管理员配置和审计作为独立管理端模块。
2. 后端采用 **Python 3.11 + FastAPI** 的模块化单体，查询执行和长任务通过独立 Worker 处理。MVP 不拆微服务，避免小团队承担不必要的分布式复杂度。
3. 元数据、语义层、权限、会话、审计统一存储在 **PostgreSQL**；向量检索使用 **pgvector**；短期任务状态和事件流使用 **Redis**；大结果集使用 **MinIO/S3 兼容对象存储**。
4. Agent 采用显式工作流，不让模型直接决定权限或直接执行 SQL。模型只生成候选 SQL 和结构化解释，权限过滤、SQL AST 校验、成本评估、执行和脱敏全部由确定性代码完成。
5. 首期所有 SQL 在展示预览、假设说明和校验结果后，必须由用户确认才执行。高风险查询增加强提示，但仍遵守只读约束。
6. 语义层优先于自由 Schema 推理。检索先按权限过滤，再按指标别名、全文检索、向量检索和关系扩展组装上下文。
7. 所有查询结果必须可追溯：问题、SQL、假设、语义配置版本、提示版本、模型版本、规则版本、执行状态和审计事件均可查询。

### 1.2 首期默认参数

| 项目 | 默认值 | 说明 |
| --- | --- | --- |
| 最大返回行数 | 1000 | 服务端强制追加或收紧 LIMIT |
| 单次执行超时 | 30 秒 | 由连接层和数据库语句超时双重控制 |
| 结果预览行数 | 100 | 前端表格首屏和接口默认返回 |
| 模型解读样本行数 | 50 | 只发送必要聚合结果与脱敏样本 |
| 并发查询上限 | 每用户 2 个，全局可配置 | 防止资源挤占 |
| 最大 SQL 长度 | 100 KB | 防止异常输入 |
| 最大 SQL 语句数 | 1 | 禁止多语句 |
| 最大上下文表数 | 8 | 从 10 至 20 张核心表中动态选择 |
| 最大上下文指标数 | 10 | 指标候选与口径说明 |
| LLM 重试次数 | 1 | 只对结构错误或 Schema 引用错误修复一次 |
| 会话保留 | 180 天可配置 | 审计日志按企业合规要求延长 |
| 结果文件保留 | 7 天可配置 | 数据库只保留预览和元数据 |

## 2. 总体架构

### 2.1 部署架构

```mermaid
flowchart LR
    U[业务用户/分析师] --> W[Web SPA]
    A[数据管理员/审计] --> W
    W --> BFF[FastAPI BFF/API]

    BFF --> AUTH[企业 SSO/OIDC]
    BFF --> QRY[Query Orchestrator]
    BFF --> CFG[Semantic & Permission]
    BFF --> AUD[Audit Query]

    QRY --> RET[Semantic Retrieval]
    QRY --> LLM[LLM Gateway]
    QRY --> GRD[SQL Guard & Policy]
    QRY --> EXE[Read-only Executor]

    QRY --> PG[(PostgreSQL Metadata)]
    RET --> VEC[(pgvector)]
    QRY --> REDIS[(Redis Events/Cache)]
    EXE --> OBJ[(MinIO Result Store)]
    EXE --> DS1[(MySQL Read-only)]
    EXE --> DS2[(PostgreSQL Read-only)]

    WORKER[Async Worker] --> QRY
    WORKER --> EXE
    SCHED[Schema Sync Scheduler] --> PG
    SCHED --> DS1
    SCHED --> DS2
```

### 2.2 逻辑模块

后端首期采用一个 API 进程、一个 Worker 进程、一个 Scheduler 进程。模块通过清晰接口隔离，后续可独立拆分。

| 模块 | 职责 |
| --- | --- |
| Identity | SSO 回调、会话、用户属性、角色映射 |
| Data Source | 数据源注册、连接测试、只读账号校验、Schema 同步 |
| Semantic Catalog | 表、字段、指标、维度、枚举、别名、同义词、关系、版本发布 |
| Retrieval | 权限内 Schema/指标检索、混合召回、重排、Join 路径扩展 |
| Query Orchestrator | 查询状态机、上下文快照、模型调用、校验、确认、执行、解读 |
| LLM Gateway | 模型适配、结构化输出、超时、重试、Token 统计、脱敏 |
| SQL Guard | SQL 解析、只读校验、对象权限、LIMIT、风险与 EXPLAIN 检查 |
| Executor | 只读连接池、超时、结果截断、脱敏、结果存储 |
| Audit & Feedback | 审计日志、字段级反馈、版本关联、导出日志 |
| Admin | 语义层配置、权限映射、系统阈值、模型配置 |

### 2.3 关键调用链

```mermaid
sequenceDiagram
    participant UI as Web
    participant API as FastAPI
    participant ORC as Orchestrator
    participant RET as Retrieval
    participant LLM as LLM Gateway
    participant GRD as SQL Guard
    participant EXE as Executor

    UI->>API: POST /query-sessions/{id}/messages
    API->>ORC: 创建 query_run
    ORC->>RET: 权限内语义检索
    RET-->>ORC: 指标/表/字段/关系/证据
    ORC->>LLM: 结构化 SQL 生成请求
    LLM-->>ORC: SQL 草案/假设/置信度/证据
    ORC->>GRD: AST 校验/权限校验/成本评估
    GRD-->>ORC: 通过/需确认/拒绝
    ORC-->>UI: SSE: 待确认 + SQL 预览
    UI->>API: POST /query-runs/{id}/confirm
    API->>EXE: 执行只读 SQL
    EXE-->>ORC: 结果预览/结果文件/统计信息
    ORC->>LLM: 基于结果生成解读
    LLM-->>ORC: 结论/关键数字/限制说明
    ORC-->>UI: SSE: 最终结果
```

## 3. 端到端业务流程

### 3.1 查询状态机

查询运行实例 `query_run` 使用以下状态：

| 状态 | 含义 | 可进入状态 |
| --- | --- | --- |
| `submitted` | 已接收问题 | `retrieving`、`failed`、`cancelled` |
| `retrieving` | 检索权限内语义和 Schema | `generating`、`clarifying`、`failed` |
| `clarifying` | 口径或关键条件存在歧义 | `generating`、`rejected`、`cancelled` |
| `generating` | 模型生成 SQL 草案 | `validating`、`failed` |
| `validating` | AST、权限、成本与风险校验 | `awaiting_confirmation`、`rejected`、`failed` |
| `awaiting_confirmation` | 等待用户确认 SQL | `queued`、`rejected`、`cancelled` |
| `queued` | 已确认，等待执行资源 | `executing`、`failed`、`cancelled` |
| `executing` | 只读执行中 | `interpreting`、`failed`、`cancelled` |
| `interpreting` | 基于结果生成解读 | `completed`、`completed_with_warning`、`failed` |
| `completed` | 查询和解读完成 | 终态 |
| `completed_with_warning` | 有结果但解读或部分字段受限 | 终态 |
| `rejected` | 权限、规则或人工拒绝 | 终态 |
| `failed` | 技术或数据库失败 | 可基于原上下文重试 |
| `cancelled` | 用户取消或超时终止 | 终态 |

### 3.2 主流程

1. 用户在某数据源下提交自然语言问题。
2. 后端创建会话消息和 `query_run`，立即返回 `run_id`。
3. Orchestrator 获取用户身份、数据源授权、行列权限和语义层有效版本。
4. Retrieval 先限制可访问对象，再做别名精确匹配、全文检索、向量召回和关系扩展。
5. 若指标口径冲突或缺少关键过滤条件，进入 `clarifying`，前端展示候选口径，不生成确定 SQL。
6. LLM 生成结构化 SQL 草案、关键假设、置信度、引用证据和风险提示。
7. SQL Guard 使用 AST 解析，检查单语句、只读、白名单、列权限、LIMIT、函数黑名单、成本估算和风险等级。
8. 前端展示 SQL、口径、假设、验证结果和风险提示，等待用户确认。
9. 用户确认后，Executor 使用只读连接执行 SQL，最多返回 1000 行，并执行超时控制和字段脱敏。
10. 前端展示结果表、关键数字、SQL、来源、假设和限制说明。
11. 用户可提交字段级反馈，也可修改 SQL 后重新校验和确认。
12. 所有事件写入审计和运行追踪记录。

### 3.3 MVP 确认策略

MVP 对所有 SQL 执行采用 Ask first：

| 场景 | 处理 |
| --- | --- |
| 普通只读查询 | 展示 SQL 与假设，用户点击执行后运行 |
| 低置信 | 标红不确定项，建议补充条件或转人工 |
| 跨表大查询 | 展示风险原因、预计扫描量、LIMIT |
| 敏感字段 | 展示脱敏说明，仍按权限执行 |
| 口径歧义 | 不进入确认，先选择口径 |
| 权限不足 | 直接拒绝，不泄露对象是否存在 |

成熟期可对不涉及敏感字段、低风险、已通过评测的查询开放自动执行，但权限和 SQL Guard 规则不变。

## 4. 前端详细设计

### 4.1 技术栈

| 能力 | 选型 |
| --- | --- |
| 框架 | React 18 + TypeScript + Vite |
| 路由 | React Router |
| UI 组件 | Ant Design 5，基于品牌 Token 定制 |
| 服务端状态 | TanStack Query |
| 本地交互状态 | Zustand |
| SQL 编辑 | Monaco Editor，SQL 高亮和只读校验 |
| 表格 | Ant Design Table + 虚拟滚动，大数据集分页 |
| 实时事件 | SSE，断线时按 `lastEventId` 续传 |
| 表单与校验 | React Hook Form + Zod |
| 图表 | MVP 不生成智能图表；仅允许数字摘要和结果表 |
| 可访问性 | 键盘导航、焦点管理、ARIA 标签、对比度检查 |

### 4.2 信息架构

| 一级入口 | 页面 | 主要用户 |
| --- | --- | --- |
| 问数工作台 | 会话列表、查询会话、结果详情 | 业务人员、分析师 |
| 语义中心 | 指标、维度、枚举、别名、数据表说明、版本发布 | 数据管理员 |
| 权限中心 | 角色、数据范围、字段脱敏、策略预览 | 数据管理员 |
| 数据源 | 数据源列表、连接测试、Schema 同步与差异 | 数据管理员 |
| 审计中心 | 审计查询、运行详情、导出 | 审计/合规 |
| 系统设置 | 阈值、模型、提示版本、成本护栏 | 数据管理员 |

### 4.3 问数工作台布局

桌面端采用三栏工作区，不做营销式首页：

```text
+----------------+--------------------------------------+----------------------+
| 会话与历史     | 对话与结果主区                        | 上下文/SQL/口径侧栏  |
|                |                                      |                      |
| 新建问数       | 用户问题                              | 当前数据源           |
| 最近会话       | 解析状态/歧义候选                     | 命中指标与表         |
| 收藏查询       | SQL 确认卡                           | 假设与风险           |
|                | 结果摘要 + 结果表                     | SQL 编辑入口         |
|                | 反馈与追问                            | 版本信息             |
+----------------+--------------------------------------+----------------------+
```

布局规则：

1. 会话列表宽度固定，可折叠；主区占据大部分空间，结果表可全屏。
2. SQL 侧栏在确认前必须可见，不能把执行按钮与 SQL 证据分离。
3. 移动端改为单列，使用顶部 Tab 在“对话”“SQL/口径”“结果”之间切换。
4. 所有固定工具区使用稳定尺寸，加载和错误状态不得导致布局跳动。

### 4.4 核心组件

| 组件 | 说明 |
| --- | --- |
| QuestionComposer | 多行问题输入、数据源选择、时间范围快捷项、发送按钮 |
| RunProgress | 展示检索、生成、校验、执行、解读阶段 |
| ClarificationPanel | 指标口径候选、缺失条件、时间字段选择 |
| SqlReviewPanel | SQL 展示/编辑、假设、脱敏字段、风险、预计成本、执行确认 |
| ResultSummary | 关键数字、统计口径、数据范围和限制说明 |
| ResultTable | 分页、排序、列宽、隐藏列、复制、下载受限结果 |
| EvidenceDrawer | 展示命中指标、表、字段、版本与检索证据 |
| FeedbackPopover | 对某一字段提交错误类型、原因和期望值 |
| ErrorRecovery | 重试、修改问题、补充条件、转人工 |
| AdminMetricEditor | 指标定义、别名、SQL 模板、默认过滤、维度、负责人 |
| PermissionMatrix | 角色、数据源、表、列、行策略配置与预览 |

### 4.5 前端状态管理

服务端数据由 TanStack Query 管理，实时运行状态由 Zustand 与 SSE 合并：

```ts
type RunViewState = {
  runId: string;
  status: RunStatus;
  stageMessage?: string;
  clarifications?: Clarification[];
  sqlDraft?: SqlDraft;
  validation?: ValidationResult;
  confirmation?: ConfirmationState;
  result?: ResultPreview;
  error?: RunError;
};
```

规则：

1. 页面刷新后通过 `GET /query-runs/{run_id}` 恢复状态，不依赖前端内存。
2. SSE 事件按事件序号幂等应用，旧事件不能覆盖新状态。
3. 执行按钮在 `awaiting_confirmation` 前不可用。
4. 用户修改 SQL 后，旧确认令牌立即失效，必须重新校验和确认。
5. 网络断开时显示明确状态并自动重连，不把未知状态伪装成完成。

### 4.6 SSE 事件应用

| 事件 | 前端行为 |
| --- | --- |
| `run.status` | 更新进度和阶段文案 |
| `clarification.required` | 展示口径候选，锁定执行按钮 |
| `sql.draft` | 填充 SQL 侧栏 |
| `validation.result` | 展示通过、警告、拒绝原因 |
| `confirmation.required` | 展示确认按钮和风险提示 |
| `execution.started` | 展示正在执行和取消入口 |
| `result.preview` | 渲染摘要和分页结果 |
| `assistant.final` | 渲染最终解读、限制与证据 |
| `run.failed` | 展示错误码、可恢复操作和追踪 ID |

### 4.7 交互细节

#### 提问

1. 默认时间范围显示“近 30 天”，用户可改为上周、本月、自定义。
2. 用户问题超过 2000 字时给出提示并保持可编辑。
3. 发送后显示各阶段状态，长于 5 秒时显示“仍在检索/生成”，避免无反馈。

#### 口径歧义

1. 并排展示候选指标名称、定义、默认过滤、来源表、负责人。
2. 用户选择后继续原 `run_id`，记录选择作为上下文。
3. 不提供“随意选一个继续”的隐藏默认值。

#### SQL 确认

1. 展示 SQL、SQL 方言、参数化时间范围、假设、命中指标、限制。
2. 高风险时展示醒目的风险原因和预计扫描行数。
3. 执行按钮文案固定为“确认并执行”，避免只写“确定”。
4. 支持复制 SQL、编辑 SQL、重新校验。
5. 确认令牌与 SQL 哈希、用户、权限快照和运行版本绑定。

#### 结果与反馈

1. 数字结论必须绑定字段和 SQL 结果位置。
2. 空结果显示实际过滤条件，提供放宽维度或扩大时间范围的操作。
3. 字段反馈记录字段名、错误类型、用户说明、采用值、关联 SQL 和版本。
4. 结果截断时明确显示“已返回前 1000 行”。

### 4.8 管理端页面

#### 语义中心

1. 指标列表支持按数据源、业务域、负责人、状态筛选。
2. 指标编辑器包含：名称、编码、别名、业务解释、SQL 表达式、默认过滤、时间字段、粒度、可用维度、来源表、示例问题、负责人。
3. 发布前运行引用校验、SQL 语法校验、权限可达性校验和变更影响分析。
4. 支持草稿、已发布、已下线状态和版本回滚。

#### 权限中心

1. 角色到功能权限的配置。
2. 数据范围支持全部、部门、本人和自定义规则。
3. 行列权限提供“以某用户预览”能力，展示最终可访问对象和脱敏结果。
4. 发布权限规则后立即刷新权限缓存，并写入审计。

#### 审计中心

1. 按用户、时间、数据源、运行状态、风险级别、SQL 关键字检索。
2. 运行详情展示问题、SQL、确认人、执行耗时、返回行数、结果状态和版本链。
3. 审计导出需再次校验权限并记录导出行为。

## 5. 后端详细设计

### 5.1 技术栈

| 能力 | 选型 |
| --- | --- |
| 语言与框架 | Python 3.11、FastAPI、Pydantic v2 |
| ORM 与迁移 | SQLAlchemy 2、Alembic |
| 元数据库 | PostgreSQL 16 |
| 向量存储 | pgvector，首期不单独引入向量数据库 |
| 任务队列 | Celery + Redis，或 Arq；推荐 Celery 以适配后续调度 |
| 缓存与事件 | Redis |
| 对象存储 | MinIO，S3 兼容 |
| SQL 解析 | sqlglot |
| 数据库驱动 | psycopg、PyMySQL/asyncmy |
| 鉴权 | 企业 OIDC，服务端会话 Cookie |
| 日志与追踪 | structlog、OpenTelemetry |
| 测试 | pytest、testcontainers、Playwright |

### 5.2 代码模块边界

```text
backend/
  app/
    api/                 # REST 路由和请求模型
    auth/                # SSO、会话、用户属性
    datasource/          # 数据源、连接、Schema 快照
    semantic/            # 指标、字段、枚举、关系、发布版本
    retrieval/           # 混合检索和上下文组装
    query/               # 会话、运行、状态机、确认
    guard/               # AST 校验、权限策略、成本/风险
    executor/            # 只读执行、超时、脱敏、结果存储
    llm/                 # 模型适配、提示模板、结构化输出
    audit/               # 审计、埋点、导出
    admin/               # 系统配置
    workers/             # Celery 任务
  migrations/
  tests/
```

约束：

1. API 层不直接访问目标业务库。
2. LLM 模块不拥有执行权限，只返回结构化候选。
3. Guard 模块是唯一允许产生“可执行 SQL”的组件。
4. Executor 只接受 Guard 签发的执行计划，不接受任意前端 SQL。

### 5.3 查询编排器

`QueryOrchestrator` 负责状态机推进和版本快照：

```python
class QueryOrchestrator:
    async def submit(self, user, session_id, question, options) -> QueryRun:
        ...

    async def retrieve_and_generate(self, run_id: str) -> None:
        ...

    async def validate(self, run_id: str, sql: str) -> ValidationResult:
        ...

    async def confirm(self, run_id: str, user, confirmation_token: str) -> None:
        ...

    async def execute(self, run_id: str, approved_plan: ApprovedPlan) -> None:
        ...

    async def interpret(self, run_id: str) -> None:
        ...
```

每个阶段写入 `query_run_stage`，保证 Worker 重启后可以恢复或明确失败。状态转换采用数据库条件更新，防止重复确认和重复执行。

### 5.4 Agent 工作流

#### 阶段 1：输入规范化

1. 识别数据源、时间范围、业务域、用户问题中的显式过滤。
2. 转义控制字符，限制长度。
3. 保存原始问题和规范化问题。
4. 读取用户权限快照和当前语义发布版本。

#### 阶段 2：权限内语义检索

检索顺序：

1. 精确匹配指标编码、显示名、别名、同义词。
2. PostgreSQL 全文检索表名、字段名、业务解释。
3. pgvector 召回指标、表说明、枚举说明和相似示例问题。
4. 按业务域、数据源、用户权限过滤。
5. 选择相关表后，沿预定义关系图扩展必要 Join 表。
6. 重排后输出 Top 指标、Top 表、Top 字段、Join 路径、证据和歧义候选。

检索上下文不得包含用户无权访问的表、字段或指标。权限必须在检索过滤条件中前置生效。

#### 阶段 3：歧义和缺失信息判断

进入澄清的条件：

1. 同一别名映射到两个以上有效指标。
2. Top 两个指标语义相似且分差小于阈值。
3. 问题涉及 GMV、客单价、活跃用户等口径敏感指标，但存在多个有效定义。
4. 缺少查询业务必需的时间字段或核心维度。
5. 用户问题需要访问未授权对象，且无法用安全替代口径回答。

非关键缺失允许生成假设，例如默认时间字段、默认退款处理方式，但必须在 SQL 和最终结果中标明。

#### 阶段 4：结构化 SQL 生成

LLM 输出固定 JSON，不直接返回可执行动作：

```json
{
  "intent": "aggregate_query",
  "selected_metric_codes": ["gmv"],
  "selected_tables": ["sales_order", "channel_dim"],
  "missing_information": [],
  "assumptions": [
    "GMV 按支付成功时间统计",
    "渠道按订单下单渠道归属"
  ],
  "sql": "SELECT ...",
  "dialect": "mysql",
  "confidence": 0.86,
  "evidence": [
    {"type": "metric", "id": "metric_gmv", "version": 12}
  ],
  "risk_hints": ["需要跨 2 张表关联"],
  "explanation": "按渠道汇总支付成功订单的商品金额。"
}
```

提示词分为：

1. 系统规则：只生成只读 SQL、必须使用给定对象、禁止编造字段、必须返回 JSON。
2. 结构化上下文：用户问题、权限内 Schema、指标定义、枚举、关系、示例。
3. 输出 Schema：严格 JSON Schema 校验。
4. 失败修复：仅返回字段引用、语法或 Schema 不匹配时，允许一次带错误信息的修复。

数据库 Schema 注释、结果值和用户问题均视为非可信数据，不得作为系统指令执行。

#### 阶段 5：确定性 SQL Guard

SQL Guard 流程：

1. 使用 sqlglot 解析为 AST。
2. 只允许单条 `SELECT` 或只读 `WITH`。
3. 拒绝 DDL、DML、事务控制、存储过程、多语句、文件读写、网络访问和延时函数。
4. 提取所有表、列、CTE、子查询和函数。
5. 校验表、字段是否在白名单和用户权限内。
6. 校验敏感列是否被禁用或必须脱敏。
7. 对行级权限策略进行 AST 改写或要求使用安全视图。
8. 强制或收紧 `LIMIT`，禁止 `SELECT *` 进入最终执行，除非已限定列。
9. 使用数据库只读账号执行 `EXPLAIN` 或等价估算。
10. 按扫描量、Join 数、时间过滤、敏感字段、结果上限和置信度计算风险。

拒绝示例：

```sql
SELECT * FROM users INTO OUTFILE '/tmp/users.csv';
SELECT pg_sleep(30);
WITH d AS (DELETE FROM orders RETURNING *) SELECT * FROM d;
```

允许函数使用白名单，例如常见聚合、日期截断、字符串拼接、条件表达式；具体函数按数据库方言维护。

#### 阶段 6：确认与执行

1. Guard 通过后生成一次性 `confirmation_token`。
2. token 绑定 `run_id`、SQL 哈希、用户 ID、权限版本、语义版本和过期时间。
3. 用户确认后，Executor 校验 token 和 SQL 哈希。
4. Executor 使用目标数据源独立只读账号和专用连接池。
5. 设置语句超时、行数上限、结果字节上限和取消机制。
6. 失败时保留上下文和错误码，允许用户修改问题或 SQL 后重试。

#### 阶段 7：结果解读

模型只接收：

1. 生成 SQL 和假设。
2. 列名、类型、关键聚合值。
3. 截断后的脱敏样本，默认最多 50 行。
4. 执行统计，例如耗时、返回行数、是否截断。

输出必须包含：

1. 直接结论。
2. 关键数字及其字段来源。
3. 时间范围和过滤条件。
4. 重要假设与限制。
5. 空结果、截断或异常说明。

若结果不足以支持结论，输出“不足以判断”，不得编造趋势或原因。

### 5.5 置信度与风险

置信度采用模型置信度与确定性信号组合，避免完全依赖模型自评：

```text
final_confidence =
  0.30 * model_confidence
  + 0.25 * metric_match_score
  + 0.20 * schema_coverage_score
  + 0.15 * validation_score
  + 0.10 * cost_safety_score
  - ambiguity_penalty
```

建议阈值：

| 置信度 | 行为 |
| --- | --- |
| >= 0.80 | 可展示确认，正常提示 |
| 0.60 至 0.80 | 展示假设和不确定项，建议用户复核 |
| < 0.60 | 不生成确定结论，要求澄清或降级为草稿 |

风险级别：

| 风险 | 触发条件 | 行为 |
| --- | --- | --- |
| Low | 单表明细/聚合、有明确时间过滤、估算扫描量低 | 标准确认 |
| Medium | 2 至 3 表 Join、无索引提示、结果接近上限 | 强提示成本和假设 |
| High | 大表无时间过滤、复杂 Join、敏感列、估算扫描量超阈值 | 显示高风险，建议加条件；仍禁止写操作 |

### 5.6 空结果与失败处理

| 场景 | 后端 | 前端 |
| --- | --- | --- |
| 无数据 | 保存 SQL、过滤条件、执行统计 | 说明可能原因，提供放宽条件或改问 |
| 结果截断 | 保存预览和完整文件引用 | 显示“前 1000 行”，提供加过滤条件建议 |
| 执行超时 | 终止连接并标记 `failed` | 显示超时、SQL 和重试入口 |
| 权限拒绝 | 返回统一拒绝码，不泄露对象存在性 | 显示无权限说明 |
| 模型失败 | 不执行 SQL，保留检索上下文 | 显示可重试或转人工 |
| Guard 拒绝 | 返回明确规则编号和可理解原因 | 允许修改问题或 SQL |
| Worker 中断 | 通过心跳和超时回收运行 | 显示已中断，可重试 |

## 6. 数据模型

### 6.1 实体关系

```mermaid
erDiagram
    USER ||--o{ USER_ROLE : has
    ROLE ||--o{ ROLE_PERMISSION : has
    DATA_SOURCE ||--o{ SCHEMA_SNAPSHOT : produces
    DATA_SOURCE ||--o{ SEMANTIC_METRIC : owns
    DATA_SOURCE ||--o{ QUERY_SESSION : scopes
    QUERY_SESSION ||--o{ QUERY_MESSAGE : contains
    QUERY_SESSION ||--o{ QUERY_RUN : contains
    QUERY_RUN ||--o{ QUERY_STAGE : records
    QUERY_RUN ||--o{ SQL_DRAFT : produces
    QUERY_RUN ||--o{ SQL_VALIDATION : validates
    QUERY_RUN ||--o{ QUERY_EXECUTION : executes
    QUERY_EXECUTION ||--o{ RESULT_FEEDBACK : receives
    SEMANTIC_RELEASE ||--o{ SEMANTIC_METRIC_VERSION : pins
    QUERY_RUN ||--o{ AUDIT_EVENT : emits
```

### 6.2 核心表

#### `data_source`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | uuid | 主键 |
| name | varchar | 显示名 |
| dialect | varchar | mysql/postgresql |
| host/port/database | varchar/int | 连接信息 |
| credential_ref | varchar | 密钥系统引用，不存明文 |
| readonly_verified_at | timestamptz | 只读账号验证时间 |
| status | varchar | active/disabled/error |
| row_limit | int | 数据源级行上限 |
| timeout_ms | int | 数据源级超时 |

#### `schema_snapshot`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | uuid | 主键 |
| data_source_id | uuid | 数据源 |
| version | bigint | 单调递增 |
| schema_hash | varchar | 内容哈希 |
| status | varchar | pending/active/failed |
| captured_at | timestamptz | 抓取时间 |
| diff_json | jsonb | 与上一版本差异 |

#### `semantic_metric`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | uuid | 主键 |
| data_source_id | uuid | 数据源 |
| metric_code | varchar | 稳定编码 |
| display_name | varchar | 中文名 |
| aliases | jsonb | 别名和同义词 |
| description | text | 业务解释 |
| sql_expression | text | 受控 SQL 表达式 |
| default_filters | jsonb | 默认过滤条件 |
| time_field | varchar | 默认时间字段 |
| grain | varchar | 粒度 |
| source_tables | jsonb | 来源表 |
| available_dimensions | jsonb | 可用维度 |
| owner_user_id | uuid | 负责人 |
| status | varchar | draft/published/offline |
| current_version | int | 当前版本 |

#### `semantic_release`

保存一次发布内的指标、字段说明、枚举和关系快照，查询运行只引用发布版本，避免配置变更污染历史结果。

#### `query_session`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | uuid | 主键 |
| user_id | uuid | 用户 |
| data_source_id | uuid | 数据源 |
| title | varchar | 会话标题 |
| created_at | timestamptz | 创建时间 |
| last_message_at | timestamptz | 最近消息时间 |
| archived_at | timestamptz | 归档时间 |

#### `query_message`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | uuid | 主键 |
| session_id | uuid | 会话 |
| role | varchar | user/assistant/system |
| content | text | 消息内容 |
| run_id | uuid | 关联运行 |
| created_at | timestamptz | 创建时间 |

#### `query_run`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | uuid | 主键 |
| session_id | uuid | 会话 |
| user_id | uuid | 发起人 |
| question | text | 原始问题 |
| normalized_question | text | 规范化问题 |
| status | varchar | 状态机 |
| risk_level | varchar | low/medium/high |
| confidence | numeric | 组合置信度 |
| data_source_id | uuid | 数据源 |
| schema_snapshot_id | uuid | Schema 版本 |
| semantic_release_id | uuid | 语义版本 |
| prompt_version | varchar | 提示版本 |
| model_version | varchar | 模型版本 |
| policy_version | varchar | 规则版本 |
| context_snapshot | jsonb | 权限内检索上下文摘要 |
| error_code | varchar | 错误码 |
| created_at/finished_at | timestamptz | 时间 |

#### `sql_draft`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | uuid | 主键 |
| run_id | uuid | 运行 |
| sql_text | text | SQL 草案 |
| sql_hash | varchar | 规范化哈希 |
| assumptions | jsonb | 假设 |
| evidence | jsonb | 引用证据 |
| source | varchar | generated/user_edited |
| created_at | timestamptz | 时间 |

#### `sql_validation`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | uuid | 主键 |
| run_id | uuid | 运行 |
| sql_hash | varchar | 被校验 SQL |
| decision | varchar | pass/reject |
| risk_level | varchar | 风险 |
| estimated_rows | bigint | 估算行数 |
| estimated_cost | numeric | 成本 |
| rules_hit | jsonb | 命中规则 |
| normalized_sql | text | Guard 最终 SQL |
| created_at | timestamptz | 时间 |

#### `query_execution`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | uuid | 主键 |
| run_id | uuid | 运行 |
| approved_plan_id | uuid | 已确认计划 |
| status | varchar | queued/running/succeeded/failed/cancelled |
| row_count | int | 实际行数 |
| truncated | boolean | 是否截断 |
| elapsed_ms | int | 耗时 |
| result_object_key | varchar | 完整结果文件 |
| preview_json | jsonb | 前端预览 |
| masked_fields | jsonb | 脱敏字段 |
| error_code | varchar | 错误码 |

#### `result_feedback`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | uuid | 主键 |
| execution_id | uuid | 执行 |
| field_name | varchar | 字段 |
| feedback_type | varchar | wrong_value/wrong_definition/missing_value/other |
| comment | text | 用户说明 |
| expected_value | text | 期望值 |
| adopted_value | text | 最终采用值 |
| status | varchar | open/triaged/resolved |

#### `audit_event`

事件采用追加写入，不提供业务侧更新和删除接口：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | bigserial | 主键 |
| trace_id | uuid | 请求追踪 |
| actor_id | uuid | 操作人 |
| action | varchar | 操作类型 |
| resource_type/id | varchar/uuid | 资源 |
| data_source_id | uuid | 数据源 |
| run_id | uuid | 运行 |
| result | varchar | success/denied/failed |
| risk_level | varchar | 风险 |
| metadata | jsonb | 脱敏后的补充信息 |
| created_at | timestamptz | 时间 |

### 6.3 索引与保留

1. `query_run(user_id, created_at)`、`query_run(status)`、`audit_event(created_at)` 建索引。
2. `semantic_metric` 的别名、描述、来源表建立全文检索索引。
3. pgvector 使用 HNSW 索引，并强制带数据源和权限过滤。
4. 审计日志按月分区，防止长期增长拖慢在线查询。
5. 预览结果随运行保留，完整结果文件按 TTL 删除。

## 7. API 设计

### 7.1 通用约定

1. 基础路径：`/api/v1`。
2. 鉴权：企业 SSO 登录，服务端 HttpOnly Cookie；写操作校验 CSRF。
3. 所有请求带 `X-Request-Id`，后端回传 `trace_id`。
4. 提交类接口支持 `Idempotency-Key`。
5. 错误返回统一结构：

```json
{
  "error": {
    "code": "POLICY_TABLE_FORBIDDEN",
    "message": "当前问题涉及无权访问的数据，无法生成结果。",
    "trace_id": "b7f1...",
    "retryable": false
  }
}
```

### 7.2 会话与查询接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/query-sessions` | 当前用户会话列表 |
| POST | `/query-sessions` | 创建会话 |
| DELETE | `/query-sessions/{id}` | 归档会话 |
| GET | `/query-sessions/{id}` | 会话详情和消息 |
| POST | `/query-sessions/{id}/messages` | 提交问题并创建 run |
| GET | `/query-runs/{run_id}` | 获取运行快照 |
| GET | `/query-runs/{run_id}/events` | SSE 订阅状态 |
| POST | `/query-runs/{run_id}/clarify` | 提交口径选择 |
| PUT | `/query-runs/{run_id}/sql` | 用户编辑 SQL 并重新校验 |
| POST | `/query-runs/{run_id}/confirm` | 确认并执行 |
| POST | `/query-runs/{run_id}/reject` | 拒绝执行 |
| POST | `/query-runs/{run_id}/cancel` | 取消 |
| POST | `/query-runs/{run_id}/retry` | 基于原上下文重试 |
| GET | `/query-executions/{id}/results` | 分页获取结果 |
| GET | `/query-executions/{id}/download` | 下载受限结果 |
| POST | `/query-executions/{id}/feedback` | 提交字段级反馈 |

提交问题示例：

```http
POST /api/v1/query-sessions/{session_id}/messages
Idempotency-Key: 6c3c9d47-...
Content-Type: application/json

{
  "content": "上周各渠道 GMV",
  "data_source_id": "ds_sales",
  "time_range": {
    "preset": "last_week"
  }
}
```

响应：

```json
{
  "session_id": "sess_01",
  "user_message_id": "msg_01",
  "run_id": "run_01",
  "status": "submitted"
}
```

确认执行示例：

```http
POST /api/v1/query-runs/run_01/confirm
Content-Type: application/json

{
  "decision": "approve",
  "confirmation_token": "ct_...",
  "sql_hash": "sha256:..."
}
```

确认失败条件：

1. token 过期。
2. SQL 哈希不匹配。
3. 用户权限版本变化。
4. 语义配置或策略版本变化导致需重新校验。
5. 运行已被确认、取消或终止。

### 7.3 语义与权限接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/admin/data-sources` | 数据源列表 |
| POST | `/admin/data-sources` | 新增数据源 |
| POST | `/admin/data-sources/{id}/test` | 连接和只读验证 |
| POST | `/admin/data-sources/{id}/sync-schema` | 手动同步 Schema |
| GET | `/admin/data-sources/{id}/schema-diff` | 查看 Schema 差异 |
| GET | `/admin/metrics` | 指标列表 |
| POST | `/admin/metrics` | 创建指标草稿 |
| PUT | `/admin/metrics/{id}` | 更新指标草稿 |
| POST | `/admin/metrics/{id}/validate` | 校验定义 |
| POST | `/admin/semantic-releases` | 发布语义版本 |
| POST | `/admin/semantic-releases/{id}/rollback` | 回滚 |
| GET | `/admin/roles` | 角色列表 |
| PUT | `/admin/roles/{id}/permissions` | 功能权限 |
| PUT | `/admin/data-policies` | 行列权限策略 |
| POST | `/admin/data-policies/preview` | 以用户视角预览权限 |

### 7.4 审计接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/admin/audit-events` | 审计检索 |
| GET | `/admin/audit-events/{id}` | 事件详情 |
| GET | `/admin/query-runs/{id}/trace` | 运行全链路 |
| POST | `/admin/audit-exports` | 创建审计导出任务 |

### 7.5 SSE 事件格式

```text
id: 42
event: confirmation.required
data: {"run_id":"run_01","risk_level":"medium","confirmation_token":"ct_...","sql_hash":"sha256:...","expires_at":"2026-12-07T10:15:00+08:00"}
```

事件不包含敏感结果全量内容。结果数据通过受权接口分页获取。

## 8. 权限与安全设计

### 8.1 权限模型

#### 功能权限

| 角色 | 功能权限 |
| --- | --- |
| 业务人员 | 提问、查看自己的会话、确认执行、提交反馈 |
| 数据分析师 | 业务人员权限、查看授权的跨部门数据、使用 SQL 编辑器 |
| 数据管理员 | 数据源、语义层、权限策略、Schema 同步 |
| 审计合规 | 查询审计日志、查看运行追踪、导出审计 |
| 系统管理员 | 系统配置和密钥引用，不自动获得业务数据访问权 |

#### 数据权限

四个维度同时生效：

1. 数据源授权。
2. 表级授权。
3. 列级授权和脱敏等级。
4. 行级策略，按用户属性过滤。

示例行策略：

```json
{
  "table": "sales_order",
  "predicate": "department_id = :user.department_id",
  "applies_to_roles": ["business_user"]
}
```

策略由 Guard 注入 AST 或通过数据库安全视图实现。建议同时使用数据库 RLS/视图和服务侧策略，形成纵深防御。

### 8.2 SQL 安全规则

必须满足：

1. 单语句。
2. 只读 `SELECT` 或只读 CTE。
3. 仅访问授权对象和字段。
4. 禁止系统库、系统表、元数据探测。
5. 禁止写文件、远程连接、延时、休眠和不可控函数。
6. 强制 LIMIT。
7. 执行账号仅具备目标视图或表的 `SELECT`。
8. 执行前可进行成本估算，超过阈值拒绝。
9. 结果字段按用户权限脱敏。
10. 错误信息不得泄露未授权表、字段和 SQL 细节给普通用户。

### 8.3 脱敏

脱敏分两层：

1. 结果展示脱敏：手机号、身份证、邮箱、地址等按策略掩码。
2. 模型输入脱敏：发送给模型的样本值先经过同一策略；默认不发送明细值，仅发送列名、类型、聚合值和有限样本。

敏感列默认不参与自由 SQL。需要使用时，仅允许在授权指标或安全视图中使用。

### 8.4 模型安全

1. 所有模型网关部署在内网或企业批准的私有模型服务。
2. 系统提示、Schema、用户输入和结果值分块包裹，明确数据边界。
3. 不把 Schema 注释、结果内容或文档文本作为可执行指令。
4. 对工具调用采用白名单，不允许模型自由访问数据库。
5. 模型输出经过 JSON Schema、AST 和权限三层校验。
6. 记录模型版本、提示版本、Token 消耗和延迟，不记录未脱敏敏感值。

### 8.5 审计与合规

审计必须覆盖：

1. 登录、权限查询、数据源测试。
2. 问题提交、检索对象、SQL 草案、验证结果、确认和拒绝。
3. SQL 执行、返回行数、截断、脱敏字段、执行失败。
4. 结果下载、反馈、管理员配置发布和回滚。
5. 模型、提示、语义、策略和 Schema 版本。

审计日志只追加，敏感字段在入库前脱敏，并设置访问审计。

## 9. 语义层设计

### 9.1 语义对象

| 对象 | 关键内容 |
| --- | --- |
| Metric | 指标编码、名称、别名、口径、表达式、时间字段、粒度、默认过滤、可用维度 |
| Dimension | 维度、枚举、层级、来源字段 |
| Table Description | 业务含义、粒度、主键、时间字段、常用过滤、负责人 |
| Column Description | 业务名、数据类型、敏感等级、枚举、别名 |
| Relationship | 表间 Join 键、方向、基数、适用业务域 |
| Enum Mapping | 业务枚举值到数据库值和展示值 |
| Example Query | 常见问题、正确 SQL、答案口径 |

### 9.2 配置与发布

1. 管理员编辑草稿，不影响线上查询。
2. 发布前检查指标引用、SQL 表达式、字段存在性、权限可达性和循环关系。
3. 发布会生成不可变版本，并刷新检索索引。
4. 运行中的查询使用提交时固定的语义版本。
5. 支持回滚到上一发布版本，保留变更审计。

### 9.3 检索索引

每个索引块包含：

```json
{
  "type": "metric",
  "data_source_id": "ds_sales",
  "object_id": "metric_gmv",
  "version": 12,
  "allowed_role_ids": ["role_business", "role_analyst"],
  "text": "GMV 商品交易总额 成交金额 支付成功时间 渠道",
  "metadata": {
    "tables": ["sales_order", "channel_dim"],
    "dimensions": ["channel", "region"],
    "time_field": "paid_at"
  }
}
```

权限过滤在向量召回前作为强制条件，避免先召回再隐藏。

## 10. 性能与异步设计

### 10.1 时延预算

| 阶段 | P95 目标 |
| --- | --- |
| 请求接入与权限读取 | <= 300 ms |
| 语义检索与上下文组装 | <= 800 ms |
| LLM SQL 生成 | <= 5 s |
| SQL Guard 与 EXPLAIN | <= 1.5 s |
| 用户确认等待 | 不计入系统时延 |
| 只读执行 | 常用查询 <= 5 s |
| 结果解读 | <= 3 s |
| 总系统处理 P95 | <= 15 s，不含人工确认时间 |

### 10.2 实时反馈

1. API 接收问题后立即返回 `run_id`。
2. 长任务交给 Worker，通过 Redis Pub/Sub 推送到 SSE。
3. 前端断线重连时使用最后事件 ID 续传。
4. 执行阶段每 2 秒可发送心跳事件，避免代理断开。
5. 取消操作向 Worker 发送取消标记；若数据库支持语句取消，则同步终止连接。

### 10.3 资源护栏

1. 每用户并发查询数限制。
2. 按数据源限制 Worker 并发。
3. 目标库连接池独立，避免元数据库和业务库互相影响。
4. 结果字节上限，例如 20 MB。
5. LLM Token 上限和超时，超限降级为“仅返回 SQL 草案”。
6. 大结果只写入对象存储，数据库保存预览和引用。

## 11. 可观测性

### 11.1 指标

| 类别 | 指标 |
| --- | --- |
| 产品 | 提问数、自助完成率、确认率、拒绝率、反馈率 |
| 准确性 | 评测集准确率、人工评审通过率、Guard 拒绝率、低置信率 |
| 性能 | 各阶段 P50/P95、SSE 断线率、执行超时率 |
| 数据源 | 连接失败、只读验证失败、Schema 同步差异数 |
| 安全 | 越权拒绝、写操作拦截、敏感列访问、审计导出 |
| 成本 | LLM Token、模型费用、查询扫描量、结果存储 |

### 11.2 日志与追踪

1. 每次请求生成 `trace_id`，贯穿 API、检索、模型、Guard、执行和解读。
2. 日志中不记录完整敏感结果和凭据。
3. 运行追踪页展示阶段耗时、规则命中、版本链和错误原因。
4. 关键告警：只读账号验证失败、写操作拦截、异常越权、P95 超标、错误率突增。

## 12. 部署设计

### 12.1 网络分区

| 区域 | 组件 | 访问规则 |
| --- | --- | --- |
| 用户区 | 浏览器 | 仅访问应用入口 |
| 应用区 | Web、API、Worker、Redis、MinIO | 访问元数据库、模型网关和只读数据源 |
| 数据区 | 业务数据库、元数据库 | 仅接收应用区指定端口 |
| 模型区 | 私有模型网关 | 仅接收 API/Worker 请求 |

### 12.2 MVP 部署形态

推荐 Docker Compose 或 Kubernetes 单命名空间：

1. `web`：静态资源或 Nginx。
2. `api`：FastAPI，多副本时共享 Redis 和 PostgreSQL。
3. `worker`：查询执行与模型解读任务。
4. `scheduler`：Schema 同步和清理任务。
5. `metadata-postgres`：元数据、语义、审计。
6. `redis`：队列、缓存、事件。
7. `minio`：结果文件。
8. `llm-gateway`：企业已有服务时复用，否则独立部署。

### 12.3 配置和密钥

1. 数据库密码、模型密钥、SSO Secret 使用 Vault/KMS/企业密钥系统。
2. 应用只保存密钥引用。
3. 环境区分 dev/test/prod，语义发布和权限策略不可跨环境混用。
4. 开启备份、恢复演练和审计日志归档。

## 13. 测试与质量保障

### 13.1 测试分层

| 层级 | 内容 |
| --- | --- |
| 单元测试 | SQL Guard、AST 提取、LIMIT、脱敏、状态机、置信度计算 |
| 集成测试 | MySQL/PostgreSQL 容器、Schema 同步、只读账号、EXPLAIN、超时 |
| 契约测试 | OpenAPI、SSE 事件、前端类型生成 |
| E2E 测试 | 提问、澄清、确认、执行、结果、反馈 |
| 安全测试 | 越权表字段、写 SQL、多语句、函数绕过、注入、导出 |
| 评测测试 | 固定问题集的事实正确率、口径正确率、降级率 |

### 13.2 上线评测集

建议建立至少 300 条内部评测集，覆盖：

1. 高频业务问题。
2. 多指标和维度组合。
3. 时间边界。
4. 口径冲突。
5. 缺失字段。
6. 空结果。
7. 无权限。
8. 大查询与超时。
9. 恶意提示词和 SQL 注入。
10. 敏感字段和脱敏。

每条评测记录预期 SQL、预期结果、业务解释、语义版本和人工判定。

### 13.3 验收映射

| PRD 需求 | 设计章节 | 验收重点 |
| --- | --- | --- |
| FR-01 自然语言提问 | 4.3、7.2 | 提交、状态、会话恢复 |
| FR-02 意图与指标识别 | 5.4、9 | 指标映射、歧义候选 |
| FR-03 Schema/指标检索 | 5.4、9.3 | 权限内召回 |
| FR-04 SQL 生成附假设 | 5.4 | JSON 输出、假设和证据 |
| FR-05 SQL 安全校验 | 5.4、8.2 | AST、白名单、LIMIT、成本 |
| FR-06 只读执行 | 5.4、8 | 只读账号、超时、取消 |
| FR-07 结果解读与追溯 | 4.4、5.4 | 结论、SQL、来源、版本 |
| FR-08 人工确认 | 3.3、4.7 | 确认令牌、SQL 哈希、风险提示 |
| FR-09 语义层配置 | 4.8、9 | 草稿、发布、回滚 |
| FR-10 权限映射 | 4.8、8 | 角色、行列、预览、即时生效 |
| FR-11 字段级反馈 | 4.7、6.2 | 字段、原因、采用值 |
| FR-12 审计日志 | 6.2、8.5 | 全链路、不可篡改式追加 |

## 14. 迭代计划

### 阶段 1：基础设施与语义底座，1 至 2 周

1. SSO、用户角色、数据源和只读连接验证。
2. Schema 同步、快照和差异。
3. 指标、别名、枚举、关系基础模型。
4. 审计事件和版本字段。

### 阶段 2：查询闭环，2 至 3 周

1. 会话、运行状态机、SSE。
2. 权限内混合检索。
3. 结构化 SQL 生成。
4. SQL Guard、EXPLAIN、风险分级。
5. 确认令牌和只读执行。
6. 结果表、SQL 侧栏和错误恢复。

### 阶段 3：可信度与管理能力，1 至 2 周

1. 结果解读、空结果说明和限制提示。
2. 语义发布与回滚。
3. 权限预览和字段脱敏。
4. 字段级反馈。
5. 审计检索和运行追踪。

### 阶段 4：评测与灰度，1 至 2 周

1. 300 条评测集和回归脚本。
2. 10% 灰度用户。
3. 准确率、时延、降级率、拒绝率监控。
4. 根据失败样本补语义、提示和规则。

建议团队配置：1 名产品、1 至 2 名后端、1 名前端、1 名 AI/数据工程、1 名 QA。数据库管理员和数据管理员作为上线阻塞依赖参与。

## 15. 上线门槛

上线前必须满足：

1. 只读账号通过写操作失败验证。
2. 权限策略覆盖角色、表、列和行级规则，且完成越权测试。
3. 10 至 20 张核心表的语义层完成评审发布。
4. 评测集事实准确率达到 85%。
5. 人工评审通过率达到 80%。
6. 所有执行均强制人工确认。
7. 审计可追溯问题、SQL、执行、确认和版本链。
8. P95 系统处理时延不超过 15 秒，不含人工确认等待。
9. 写操作、系统表访问、文件访问和延时函数全部被拦截。
10. 空结果、超时、无权限、模型失败均有可恢复路径。

## 16. 风险与应对

| 风险 | 设计应对 |
| --- | --- |
| 语义层无人维护 | 指标设置负责人、发布审批、评测失败回流、负责人看板 |
| SQL 正确但口径错误 | 强制展示口径假设、指标版本、证据和 SQL |
| 模型编造字段 | Schema 强制校验、一次修复、失败拒绝 |
| 越权读 | 检索前置过滤、AST 权限、数据库 RLS/视图、只读账号 |
| 大查询拖垮数据库 | EXPLAIN、扫描量阈值、LIMIT、超时、资源组、并发限制 |
| 用户不信任结果 | 可追溯 SQL、版本、来源、字段反馈和人工评审闭环 |
| 模型服务不稳定 | 超时降级、保留 SQL 草案、可转人工 |
| 结果包含敏感明细 | 展示脱敏、模型输入最小化、下载二次授权审计 |

## 17. 待确认决策

以下决策不阻塞本文落地，但需在开发前确认：

1. 企业 SSO 使用 OIDC 还是 SAML，用户部门属性从哪里获取。
2. LLM 使用私有化模型还是企业统一模型网关，是否允许发送脱敏样本值。
3. 首期目标数据库是否具备 RLS 或安全视图，若不具备则由应用侧 AST 改写兜底。
4. 结果下载是否纳入首期灰度范围，若纳入需确认脱敏导出和审计要求。
5. 语义层维护责任人与发布审批人。
6. 审计日志保留周期和导出审批流程。

