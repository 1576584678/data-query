import { performance } from "node:perf_hooks";

const base = "http://127.0.0.1:8000/api/v1";

function percentile(values, ratio) {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1);
  return sorted[index];
}

async function json(path, init) {
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const body = await response.json();
  if (!response.ok) {
    throw new Error(`${path}: ${body?.error?.message ?? response.status}`);
  }
  return body;
}

const bootstrapTimes = [];
for (let index = 0; index < 20; index += 1) {
  const started = performance.now();
  await json("/bootstrap");
  bootstrapTimes.push(performance.now() - started);
}

const queryTimes = [];
for (let index = 0; index < 8; index += 1) {
  const started = performance.now();
  const session = await json("/sessions", {
    method: "POST",
    body: JSON.stringify({ title: `perf-${index}` }),
  });
  const run = await json(`/sessions/${session.id}/messages`, {
    method: "POST",
    body: JSON.stringify({ content: "上周各渠道 GMV" }),
  });
  const completed = await json(`/runs/${run.id}/confirm`, {
    method: "POST",
    body: JSON.stringify({
      token: run.confirmation.token,
      sql_hash: run.sql.hash,
    }),
  });
  if (completed.status !== "completed") {
    throw new Error(`query ${index} did not complete`);
  }
  queryTimes.push(performance.now() - started);
}

const report = {
  bootstrap_ms: {
    p50: Number(percentile(bootstrapTimes, 0.5).toFixed(2)),
    p95: Number(percentile(bootstrapTimes, 0.95).toFixed(2)),
    max: Number(Math.max(...bootstrapTimes).toFixed(2)),
  },
  query_end_to_end_ms: {
    p50: Number(percentile(queryTimes, 0.5).toFixed(2)),
    p95: Number(percentile(queryTimes, 0.95).toFixed(2)),
    max: Number(Math.max(...queryTimes).toFixed(2)),
  },
};

console.log(JSON.stringify(report, null, 2));

if (report.bootstrap_ms.p95 > 300 || report.query_end_to_end_ms.p95 > 2000) {
  process.exit(1);
}

