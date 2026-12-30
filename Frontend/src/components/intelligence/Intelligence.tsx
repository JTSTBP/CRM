import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  LineChart,
  ResponsiveContainer,
  Line,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
} from "recharts";
import { Download, RefreshCw, ArrowLeft } from "lucide-react";
import { workspaceApi } from "../bd/workspaceApi";
import "./intelligence.css";

const labels = {
  calls: "Calls",
  connected: "Connected calls",
  proposals: "Proposals sent",
  onboardings: "Onboardings",
};
const keys = Object.keys(labels) as (keyof typeof labels)[];
const colors = ["#245fe8", "#089888", "#8144da", "#e58515"];
type Metrics = Record<keyof typeof labels, number>;
type Account = {
  id: string;
  company: string;
  owner: string;
  stage: string;
  industry: string;
  source: string;
};
type Segment = {
  name: string;
  accounts: number;
  proposed: number;
  onboarded: number;
  lost: number;
};
type Data = {
  period: { from: string; to: string };
  asOf: string;
  previousFrom: string;
  previousTo: string;
  current: Metrics;
  previous: Metrics;
  options: {
    owners: { id: string; name: string }[];
    industries: string[];
    sources: string[];
  };
  trend: (Metrics & { day: string })[];
  ranking: (Metrics & { id: string; name: string })[];
  industries: Segment[];
  sources: Segment[];
  funnel: Record<string, number>;
  cohort: (Account & { created: string; milestones: string })[];
  pipeline: (Account & { age: number | null; since: string | null })[];
  forecast: (Account & {
    date: string;
    days: number;
    probability: number | null;
  })[];
};
const pct = (n: number, d: number) =>
  d ? ((100 * n) / d).toFixed(1) + "%" : "—";
const date = (offset = 0) =>
  new Date(Date.now() + 19800000 + offset * 86400000)
    .toISOString()
    .slice(0, 10);
const initial = {
  from: date(-29),
  to: date(),
  owner: "",
  industry: "",
  source: "",
};
function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="ins-scroll">
      <table>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((value, j) => (
                <td key={j}>{value}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p>No matching records.</p>}
    </div>
  );
}
function Breakdown({
  rows,
  select,
}: {
  rows: Segment[];
  select: (name: string) => void;
}) {
  return (
    <Table
      head={["Segment", "Added", "Proposed", "Onboarded", "Lost", "Conversion"]}
      rows={rows.map((r) => [
        <button className="ins-link" onClick={() => select(r.name)}>
          {r.name}
        </button>,
        r.accounts,
        r.proposed,
        r.onboarded,
        r.lost,
        pct(r.onboarded, r.accounts),
      ])}
    />
  );
}
async function download(d: Data, filters: typeof initial) {
  const x = await import("xlsx"),
    book = x.utils.book_new();
  function sheet(name: string, rows: object[]) {
    x.utils.book_append_sheet(
      book,
      x.utils.json_to_sheet(
        rows.length ? rows : [{ Result: "No matching records" }],
      ),
      name,
    );
  }
  sheet("Filters", [
    {
      ...filters,
      owner:
        d.options.owners.find((r) => r.id === filters.owner)?.name || "All",
      snapshot: d.asOf,
      timezone: "Asia/Kolkata",
    },
  ]);
  sheet("Comparison", [
    { ...d.period, ...d.current },
    { from: d.previousFrom, to: d.previousTo, ...d.previous },
  ]);
  sheet("Daily trends", d.trend);
  sheet(
    "Rankings",
    d.ranking.map((r) => ({ ...r, connectRate: pct(r.connected, r.calls) })),
  );
  sheet(
    "Funnel",
    Object.entries(d.funnel).map(([stage, count]) => ({
      stage,
      count,
      share: pct(count, d.cohort.length),
    })),
  );
  sheet("New accounts", d.cohort);
  for (const key of ["industries", "sources"] as const)
    sheet(
      key,
      d[key].map((r) => ({ ...r, conversion: pct(r.onboarded, r.accounts) })),
    );
  sheet("Current pipeline", d.pipeline);
  sheet(
    "Expected onboardings",
    d.forecast.map((r) => ({
      ...r,
      weightedClients: r.probability === null ? null : r.probability / 100,
    })),
  );
  x.writeFile(book, "BD-insights-" + filters.from + "-" + filters.to + ".xlsx");
}
export default function Intelligence() {
  const base = "/" + useLocation().pathname.split("/")[1];
  const [filters, F] = useState(initial),
    [version, V] = useState(0),
    [data, D] = useState<Data>(),
    [loading, L] = useState(true),
    [error, E] = useState(""),
    [saving, S] = useState(false);
  const [stage, G] = useState(""),
    [bucket, B] = useState(""),
    [horizon, H] = useState(30),
    [milestone, M] = useState(""),
    [metric, K] = useState<keyof Metrics>("onboardings");
  const valid =
    filters.from &&
    filters.to &&
    filters.from <= filters.to &&
    filters.to <= date() &&
    Date.parse(filters.to) - Date.parse(filters.from) <= 92 * 86400000;
  useEffect(() => {
    if (!valid) return;
    const c = new AbortController();
    L(true);
    E("");
    workspaceApi<Data>(
      "/intelligence?" + new URLSearchParams({ ...filters, period: "custom" }),
      "GET",
      undefined,
      c.signal,
    )
      .then((r) => {
        if (!c.signal.aborted) {
          D(r);
          G("");
          B("");
          M("");
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) E(String(e));
      })
      .finally(() => {
        if (!c.signal.aborted) L(false);
      });
    return () => c.abort();
  }, [filters, version, valid]);
  const d = valid && !loading && !error ? data : undefined;
  const forecast =
    d?.forecast.filter((r) => r.days >= 0 && r.days < horizon) || [];
  const scored = forecast.filter((r) => r.probability !== null);
  const late = d?.forecast.filter((r) => r.days < 0) || [];
  const aging = (age: number | null) =>
    age === null
      ? "Unknown"
      : age < 3
        ? "0–2 days"
        : age < 8
          ? "3–7 days"
          : age < 15
            ? "8–14 days"
            : "15+ days";
  const pipeline = d?.pipeline.filter((r) => !stage || r.stage === stage) || [];
  const rows = pipeline.filter((r) => !bucket || aging(r.age) === bucket);
  const company = (r: Account) => (
    <Link to={base + "/leads/" + r.id}>{r.company}</Link>
  );
  const picked =
    d?.cohort.filter(
      (r) =>
        milestone === "New accounts" ||
        r.milestones.split(", ").includes(milestone),
    ) || [];
  const forecastRows = (list: Data["forecast"]) =>
    list.map((r) => [
      company(r),
      r.owner,
      r.stage,
      r.date,
      r.probability === null ? "Unscored" : r.probability + "%",
    ]);
  return (
    <div className="ins">
      <Link to={base + "/reports"}>
        <ArrowLeft size={15} /> Reports
      </Link>
      <header>
        <div>
          <h1>Business intelligence</h1>
          <p>
            {base === "/bd"
              ? "My performance"
              : base === "/manager"
                ? "Team performance"
                : "Company performance"}{" "}
            · India Standard Time
          </p>
        </div>
        <button onClick={() => V((v) => v + 1)}>
          <RefreshCw size={15} /> Refresh
        </button>
        <button
          className="solid"
          disabled={!d || saving}
          onClick={async () => {
            if (!d) return;
            S(true);
            try {
              await download(d, filters);
            } catch {
              alert("Workbook export failed. Please try again.");
            } finally {
              S(false);
            }
          }}
        >
          <Download size={16} /> {saving ? "Exporting…" : "Export Excel"}
        </button>
      </header>
      <section className="ins-filters">
        {[
          [1, "Today"],
          [7, "7 days"],
          [30, "30 days"],
          [90, "90 days"],
        ].map(([n, text]) => (
          <button
            key={n}
            onClick={() =>
              F({ ...filters, from: date(1 - Number(n)), to: date() })
            }
          >
            {text}
          </button>
        ))}
        {(["from", "to"] as const).map((k) => (
          <label key={k}>
            {k}
            <input
              type="date"
              max={date()}
              value={filters[k]}
              onChange={(e) => F({ ...filters, [k]: e.target.value })}
            />
          </label>
        ))}
        {base !== "/bd" && (
          <label>
            Executive
            <select
              value={filters.owner}
              onChange={(e) => F({ ...filters, owner: e.target.value })}
            >
              <option value="">All executives</option>
              {data?.options.owners.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {(["industry", "source"] as const).map((k) => (
          <label key={k}>
            {k}
            <select
              value={filters[k]}
              onChange={(e) => F({ ...filters, [k]: e.target.value })}
            >
              <option value="">All</option>
              {data?.options[k === "industry" ? "industries" : "sources"].map(
                (o) => (
                  <option key={o}>{o}</option>
                ),
              )}
            </select>
          </label>
        ))}
        <button onClick={() => F({ ...initial })}>Reset</button>
      </section>
      {!valid ? (
        <p role="alert">Choose 1–93 days through today.</p>
      ) : loading ? (
        <p role="status">Calculating performance…</p>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : null}
      {d && (
        <>
          <p>
            Compared with {d.previousFrom} – {d.previousTo} · Activity credited
            to the recorded executive on accessible companies.
          </p>
          <div className="ins-kpis">
            {keys.map((k, i) => {
              const delta = d.current[k] - d.previous[k];
              return (
                <section
                  key={k}
                  style={{ borderTop: "3px solid " + colors[i] }}
                >
                  <h3>{labels[k]}</h3>
                  <b>{d.current[k].toLocaleString()}</b>
                  <p>
                    {delta > 0 ? "+" : ""}
                    {delta} vs previous{" "}
                    {k === "connected" &&
                      " · " +
                        pct(d.current.connected, d.current.calls) +
                        " connected"}
                  </p>
                </section>
              );
            })}
          </div>
          <section>
            <h2>Daily activity</h2>
            <ResponsiveContainer width="100%" height={260}>
              <LineChart
                data={d.trend}
                margin={{ top: 16, right: 18, left: -22 }}
              >
                <CartesianGrid vertical={false} stroke="#e8eef7" />
                <XAxis
                  dataKey="day"
                  tickFormatter={(x) => x.slice(5)}
                  minTickGap={22}
                />
                <YAxis allowDecimals={false} />
                <Tooltip />
                <Legend />
                {keys.map((k, i) => (
                  <Line
                    key={k}
                    name={labels[k]}
                    dataKey={k}
                    stroke={colors[i]}
                    strokeWidth={2.5}
                    dot={d.trend.length < 10}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </section>
          <section>
            <header>
              <h2>Executive rankings</h2>
              <label>
                Rank by{" "}
                <select
                  value={metric}
                  onChange={(e) => K(e.target.value as keyof Metrics)}
                >
                  {keys.map((k) => (
                    <option key={k} value={k}>
                      {labels[k]}
                    </option>
                  ))}
                </select>
              </label>
            </header>
            <Table
              head={[
                "Rank",
                "Executive",
                "Calls",
                "Connected",
                "Connect rate",
                "Proposals",
                "Onboardings",
              ]}
              rows={[...d.ranking]
                .sort((a, b) => b[metric] - a[metric])
                .map((r, i) => [
                  i + 1,
                  r.name,
                  r.calls,
                  r.connected,
                  pct(r.connected, r.calls),
                  r.proposals,
                  r.onboardings,
                ])}
            />
          </section>
          <section>
            <h2>Conversion funnel</h2>
            <p>
              Companies added during the period that reached each recorded
              milestone by {filters.to}. Skipped or missing stages are not
              inferred. Select a milestone to inspect companies.
            </p>
            {Object.entries(d.funnel).map(([key, n]) => (
              <button
                key={key}
                className="ins-bar"
                aria-pressed={key === milestone}
                onClick={() => M(key === milestone ? "" : key)}
              >
                <span>{key}</span>
                <i>
                  <i
                    style={{
                      width:
                        pct(n, d.cohort.length) === "—"
                          ? "0%"
                          : pct(n, d.cohort.length),
                    }}
                  />
                </i>
                <span>
                  {n} · {pct(n, d.cohort.length)}
                </span>
              </button>
            ))}
            {milestone && (
              <Table
                head={[
                  "Company",
                  "Current owner",
                  "Created",
                  "Recorded stages",
                ]}
                rows={picked.map((r) => [
                  company(r),
                  r.owner,
                  r.created,
                  r.milestones || "—",
                ])}
              />
            )}
          </section>
          <section>
            <h2>Industry performance</h2>
            <p>
              Conversion is onboarded companies divided by companies added.
              Select an industry or source to filter the report.
            </p>
            <Breakdown
              rows={d.industries}
              select={(industry) => F({ ...filters, industry })}
            />
          </section>
          <section>
            <h2>Lead source performance</h2>
            <Breakdown
              rows={d.sources}
              select={(source) => F({ ...filters, source })}
            />
          </section>

          <header>
            <div>
              <h1>Current pipeline</h1>
              <p>
                Snapshot at{" "}
                {new Date(d.asOf).toLocaleString("en-IN", {
                  timeZone: "Asia/Kolkata",
                })}{" "}
                IST · Uses current assignments, industry and source, independent
                of report dates.
              </p>
            </div>
          </header>
          <section>
            <header>
              <h2>Time in stage · {rows.length} companies</h2>
              <select
                aria-label="Pipeline stage"
                value={stage}
                onChange={(e) => G(e.target.value)}
              >
                <option value="">All open stages</option>
                {Array.from(new Set(d.pipeline.map((r) => r.stage))).map(
                  (v) => (
                    <option key={v}>{v}</option>
                  ),
                )}
              </select>
            </header>
            <div className="ins-filters">
              {[
                "",
                "0–2 days",
                "3–7 days",
                "8–14 days",
                "15+ days",
                "Unknown",
              ].map((k) => (
                <button
                  key={k}
                  aria-pressed={bucket === k}
                  onClick={() => B(k)}
                >
                  {k || "All"} ·{" "}
                  {pipeline.filter((r) => !k || aging(r.age) === k).length}
                </button>
              ))}
            </div>
            <p>
              Oldest 100 matching records shown. The workbook includes all open
              companies. Unknown means no reliable stage entry date.
            </p>
            <Table
              head={["Company", "Owner", "Stage", "Since", "Full days"]}
              rows={rows
                .slice(0, 100)
                .map((r) => [
                  company(r),
                  r.owner,
                  r.stage,
                  r.since || "—",
                  r.age ?? "Unknown",
                ])}
            />
          </section>
          <section>
            <header>
              <h2>Onboarding forecast</h2>
              {[30, 60, 90].map((n) => (
                <button
                  key={n}
                  aria-pressed={n === horizon}
                  onClick={() => H(n)}
                >
                  {n} days
                </button>
              ))}
            </header>
            <div className="ins-kpis">
              {[
                ["Expected", forecast.length],
                ["Scored", scored.length],
                [
                  "Weighted clients",
                  scored.length
                    ? (
                        scored.reduce((s, r) => s + (r.probability ?? 0), 0) /
                        100
                      ).toFixed(2)
                    : "—",
                ],
                ["Past due", late.length],
              ].map(([name, val]) => (
                <section key={name}>
                  <h3>{name}</h3>
                  <b>{val}</b>
                </section>
              ))}
            </div>
            <p>
              Weighted clients sum recorded probabilities for the next {horizon}{" "}
              days including today. Undated accounts and future references are
              excluded. Past due dates are listed separately.
            </p>
            <Table
              head={["Company", "Owner", "Stage", "Expected", "Probability"]}
              rows={forecastRows(forecast)}
            />
            {late.length > 0 && (
              <details>
                <summary>Review {late.length} past due dates</summary>
                <Table
                  head={[
                    "Company",
                    "Owner",
                    "Stage",
                    "Expected",
                    "Probability",
                  ]}
                  rows={forecastRows(late)}
                />
              </details>
            )}
          </section>
        </>
      )}
    </div>
  );
}
