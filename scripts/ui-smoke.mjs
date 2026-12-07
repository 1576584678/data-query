import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import path from "node:path";

const outputDir = path.resolve(".artifacts");
await mkdir(outputDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  headless: true,
});

const consoleErrors = [];
const pageErrors = [];

async function runViewport(name, viewport) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(`${name}: ${message.text()}`);
    }
  });
  page.on("pageerror", (error) => {
    pageErrors.push(`${name}: ${error.message}`);
  });

  await page.goto("http://127.0.0.1:8000/", { waitUntil: "networkidle" });
  if (viewport.width > 820) {
    await page
      .locator(".session-item")
      .filter({ hasText: "上周各渠道 GMV" })
      .first()
      .click();
  } else {
    await page
      .locator(".mobile-session-select")
      .selectOption({ label: "上周各渠道 GMV" });
  }
  await page.getByRole("heading", { name: "上周各渠道 GMV" }).waitFor();
  await page.screenshot({
    path: path.join(outputDir, `${name}-workbench.png`),
    fullPage: true,
  });

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  if (overflow) {
    throw new Error(`${name}: horizontal overflow detected`);
  }

  if (name === "desktop") {
    const input = page.getByLabel("描述你要分析的问题");
    await input.fill("近 30 天订单趋势");
    await page.getByRole("button", { name: "提交问题" }).click();
    await page.getByText("SQL 审核与执行确认").waitFor();
    await page.screenshot({
      path: path.join(outputDir, "desktop-sql-review.png"),
      fullPage: true,
    });
    await page.getByRole("button", { name: "确认并执行" }).click();
    await page.getByText("查询结果", { exact: true }).waitFor();
    await page.getByRole("button", { name: "柱状图" }).click();
    await page.locator('.chart-figure svg[role="application"]').waitFor();
    await page.screenshot({
      path: path.join(outputDir, "desktop-result-chart-bar.png"),
      fullPage: true,
    });
    await page.getByRole("button", { name: "折线图" }).click();
    await page.locator('.chart-figure svg[role="application"]').waitFor();
    await page.getByRole("button", { name: "饼图" }).click();
    await page.locator('.chart-figure svg[role="application"]').waitFor();
    await page.screenshot({
      path: path.join(outputDir, "desktop-result.png"),
      fullPage: true,
    });

    await page.getByRole("link", { name: "数据源与 Agent" }).click();
    await page.getByRole("heading", { name: "数据源与 Agent" }).waitFor();
    await page.getByText("已配置数据源", { exact: true }).waitFor();
    await page.screenshot({
      path: path.join(outputDir, "desktop-admin.png"),
      fullPage: true,
    });

    await page.getByRole("link", { name: "语义中心" }).click();
    await page.getByRole("heading", { name: "语义中心" }).waitFor();
    await page.getByRole("button", { name: "新增指标" }).click();
    await page.getByRole("heading", { name: "新增指标" }).waitFor();
    await page.screenshot({
      path: path.join(outputDir, "desktop-semantic.png"),
      fullPage: true,
    });

    await page.getByRole("link", { name: "权限中心" }).click();
    await page.getByRole("heading", { name: "权限中心" }).waitFor();
    await page.getByText("数据权限策略", { exact: true }).waitFor();
    await page.getByRole("link", { name: "审计中心" }).click();
    await page.getByRole("heading", { name: "审计中心" }).waitFor();
    await page.getByText("query.executed", { exact: false }).first().waitFor();
    await page.screenshot({
      path: path.join(outputDir, "desktop-audit.png"),
      fullPage: true,
    });

    await page.getByRole("button", { name: "切换到深色模式" }).click();
    await page.screenshot({
      path: path.join(outputDir, "desktop-dark-audit.png"),
      fullPage: true,
    });
  }

  await page.close();
}

await runViewport("desktop", { width: 1440, height: 960 });
await runViewport("mobile", { width: 375, height: 812 });

await browser.close();

if (consoleErrors.length || pageErrors.length) {
  console.error(JSON.stringify({ consoleErrors, pageErrors }, null, 2));
  process.exit(1);
}

console.log(
  JSON.stringify(
    {
      status: "ok",
      artifacts: [
        "desktop-workbench.png",
        "desktop-sql-review.png",
        "desktop-result-chart-bar.png",
        "desktop-result.png",
        "desktop-admin.png",
        "desktop-semantic.png",
        "desktop-audit.png",
        "desktop-dark-audit.png",
        "mobile-workbench.png",
      ],
    },
    null,
    2,
  ),
);

