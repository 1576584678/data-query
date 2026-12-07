# 数问 · DataQuery Agent

按《SQL分析Agent详细设计方案-v1.0.md》实现的受控问数 MVP。当前版本可直接运行，包含真实查询状态机、SQL AST 安全校验、人工确认、只读执行、服务端分页、语义中心、权限概览和审计日志。

## 已实现

- 企业问数工作台：会话、数据源选择、提问、阶段状态、口径澄清、SQL 审核、人工确认、结果表、字段反馈和追溯侧栏。
- 结果表达：柱状图、折线图、饼图和数据表切换；图表组件按需加载，饼图自动限制为前 5 项加“其他”。
- 数据源与 Agent 配置：SQLite/MySQL/PostgreSQL 只读连接、连接测试、Schema 同步、查询行数/超时限制和 Agent 模型绑定。
- 语义中心：按数据源新增、编辑、发布指标，维护 SQL 表达式、维度、别名、默认过滤和时间字段。
- 权限中心：按数据源维护角色级行过滤条件和脱敏字段。
- FastAPI 后端：会话、运行、确认令牌、SQL Guard、只读执行、结果分页、反馈、审计与系统概览 API。
- SQL 安全：`sqlglot` AST 解析、单语句、只读、对象/字段白名单、函数拦截、强制 LIMIT 和 SQL 哈希。
- 语义层演示：GMV、订单量、两种客单价口径、别名、版本、来源表和证据。
- 数据与性能：SQLite 元数据与只读演示销售库；业务表建立时间/渠道/区域索引；MySQL/PostgreSQL 连接器与只读事务已接入。
- 响应式界面：桌面三栏、窄屏侧栏折叠、375px 单列、浅色/深色主题、键盘焦点和 reduced-motion 支持。

## 本地运行

```powershell
py -3 -m venv .venv
.\.venv\Scripts\pip.exe install -r requirements.txt
npm install
npm run build
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

访问 `http://127.0.0.1:8000/`，API 文档位于 `http://127.0.0.1:8000/api/docs`。

开发模式需要两个终端：

```powershell
npm run dev:api
```

```powershell
npm run dev:web
```

前端开发地址为 `http://127.0.0.1:5173/`。

## 验证

```powershell
npm test
npm run smoke:ui
npm run perf:api
```

- `npm test`：API/安全测试与生产构建。
- `smoke:ui`：使用本机 Edge 验证问数、确认执行、语义、权限、审计、深色模式及 375px 响应式页面；截图输出到 `.artifacts/`。
- `perf:api`：本地性能冒烟，默认门槛为 `bootstrap P95 <= 300 ms`、查询确认链路 `P95 <= 2000 ms`。

最近一次本机结果：

```json
{
  "bootstrap_ms": { "p50": 59.14, "p95": 71.72, "max": 100.09 },
  "query_end_to_end_ms": { "p50": 149.81, "p95": 204.61, "max": 204.61 }
}
```

## 目录

```text
backend/app/
  generator.py     # 受控语义到 SQL 草案，后续替换为 LLM Gateway
  guard.py         # AST 安全校验与风险分级
  executor.py      # 只读执行、超时、结果截断
  service.py       # 会话、状态机、确认、反馈和审计
  connectors.py    # SQLite/MySQL/PostgreSQL 只读连接与 Schema 探查
  catalog.py       # 数据源、Agent、指标和权限策略配置
  main.py          # FastAPI 路由和前端静态托管
src/
  pages/           # 工作台、语义、权限、审计页面
  api.ts           # REST 客户端
  styles.css       # 设计令牌和响应式样式
scripts/
  ui-smoke.mjs     # Playwright 浏览器验收
  perf-smoke.mjs   # API 性能冒烟
```

## 生产接入点

本地演示以确定性规则生成 SQL，便于在无模型网关时稳定验证完整产品流程。接入生产时保留现有边界：

1. 将 `generator.py` 替换或包装为企业 LLM Gateway，输出仍通过固定 JSON 结构和 SQL Guard。
2. 将 SQLite 元数据存储替换为 PostgreSQL，并将检索索引接入 pgvector。
3. 将演示执行器替换为 PostgreSQL/MySQL 只读连接池，继续坚持 AST 校验后再执行。
4. 将静态用户替换为 OIDC/SAML 会话，并接入数据库 RLS、安全视图和脱敏服务。

