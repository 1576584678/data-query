import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

type ChartMode = "bar" | "line" | "pie";

type ChartViewProps = {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  mode: ChartMode;
};

const palette = [
  "#2166ac",
  "#d6604d",
  "#2f8f5b",
  "#e09f3e",
  "#6f5aa8",
  "#4b8b8b",
];

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function formatCompact(value: number): string {
  if (Math.abs(value) >= 100_000_000) return `${(value / 100_000_000).toFixed(1)}亿`;
  if (Math.abs(value) >= 10_000) return `${(value / 10_000).toFixed(1)}万`;
  return value.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
}

export default function ChartView({ columns, rows, mode }: ChartViewProps) {
  const numericColumns = columns.filter((column) =>
    rows.some((row) => toNumber(row[column]) !== null),
  );
  const dimension =
    columns.find((column) => !numericColumns.includes(column)) ?? columns[0];
  const metrics = numericColumns.slice(0, mode === "pie" ? 1 : 3);

  if (!dimension || !metrics.length || !rows.length) {
    return (
      <div className="chart-empty">
        当前结果需要至少一个分类列和一个数值列才能生成图表。
      </div>
    );
  }

  if (mode === "pie") {
    const metric = metrics[0];
    const values = rows
      .map((row) => ({
        name: String(row[dimension] ?? "空值"),
        value: toNumber(row[metric]) ?? 0,
      }))
      .filter((item) => item.value > 0)
      .sort((a, b) => b.value - a.value);
    const top = values.slice(0, 5);
    const rest = values.slice(5).reduce((sum, item) => sum + item.value, 0);
    const data = rest > 0 ? [...top, { name: "其他", value: rest }] : top;

    return (
      <figure className="chart-figure" aria-label={`${metric} 占比饼图`}>
        <ResponsiveContainer width="100%" height={310}>
          <PieChart margin={{ top: 8, right: 20, bottom: 8, left: 20 }}>
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="48%"
              innerRadius={58}
              outerRadius={105}
              paddingAngle={2}
              isAnimationActive={false}
              label={({ percent }) => `${Math.round((percent ?? 0) * 100)}%`}
            >
              {data.map((item, index) => (
                <Cell
                  key={item.name}
                  fill={palette[index % palette.length]}
                  stroke="var(--surface)"
                  strokeWidth={2}
                />
              ))}
            </Pie>
            <Tooltip
              formatter={(value) => formatCompact(Number(value))}
              contentStyle={{
                background: "var(--surface)",
                border: "1px solid var(--border)",
                borderRadius: 6,
                color: "var(--ink)",
                fontSize: 12,
              }}
            />
            <Legend verticalAlign="bottom" height={34} />
          </PieChart>
        </ResponsiveContainer>
        <figcaption>
          {metric} 按 {dimension} 的占比。最多展示前 5 项，其余合并为“其他”。
        </figcaption>
      </figure>
    );
  }

  const data = rows.slice(0, 30).map((row) => {
    const item: Record<string, string | number> = {
      label: String(row[dimension] ?? "空值"),
    };
    for (const metric of metrics) {
      item[metric] = toNumber(row[metric]) ?? 0;
    }
    return item;
  });
  if (mode === "line") {
    data.sort((left, right) => String(left.label).localeCompare(String(right.label)));
  }

  const common = {
    data,
    margin: { top: 12, right: 20, bottom: 18, left: 8 },
  };

  return (
    <figure className="chart-figure" aria-label={`${metrics.join("、")} 图表`}>
      <ResponsiveContainer width="100%" height={330}>
        {mode === "line" ? (
          <LineChart {...common}>
            <CartesianGrid stroke="var(--border)" strokeDasharray="3 4" vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fill: "var(--ink-muted)", fontSize: 11 }}
              tickLine={false}
              axisLine={{ stroke: "var(--border)" }}
              minTickGap={24}
            />
            <YAxis
              tickFormatter={formatCompact}
              tick={{ fill: "var(--ink-muted)", fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              width={64}
            />
            <Tooltip
              formatter={(value) => formatCompact(Number(value))}
              contentStyle={{
                background: "var(--surface)",
                border: "1px solid var(--border)",
                borderRadius: 6,
                color: "var(--ink)",
                fontSize: 12,
              }}
            />
            <Legend verticalAlign="top" height={28} />
            {metrics.map((metric, index) => (
              <Line
                key={metric}
                type="monotone"
                dataKey={metric}
                name={metric}
                stroke={palette[index % palette.length]}
                strokeWidth={2.4}
                dot={{ r: 2.8 }}
                activeDot={{ r: 5 }}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        ) : (
          <BarChart {...common}>
            <CartesianGrid stroke="var(--border)" strokeDasharray="3 4" vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fill: "var(--ink-muted)", fontSize: 11 }}
              tickLine={false}
              axisLine={{ stroke: "var(--border)" }}
              minTickGap={18}
            />
            <YAxis
              tickFormatter={formatCompact}
              tick={{ fill: "var(--ink-muted)", fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              width={64}
            />
            <Tooltip
              formatter={(value) => formatCompact(Number(value))}
              contentStyle={{
                background: "var(--surface)",
                border: "1px solid var(--border)",
                borderRadius: 6,
                color: "var(--ink)",
                fontSize: 12,
              }}
            />
            <Legend verticalAlign="top" height={28} />
            {metrics.map((metric, index) => (
              <Bar
                key={metric}
                dataKey={metric}
                name={metric}
                fill={palette[index % palette.length]}
                radius={[3, 3, 0, 0]}
                maxBarSize={46}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        )}
      </ResponsiveContainer>
      <figcaption>
        {metrics.join("、")} 按 {dimension} 展示，图表使用当前结果的前 {data.length} 行。
      </figcaption>
    </figure>
  );
}
