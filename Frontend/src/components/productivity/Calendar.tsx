import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { workspaceApi } from "../bd/workspaceApi";
import Automation from "./Automation";
import TaskModal from "../modals/TaskModal";
type EventRow = {
  id: string;
  kind: string;
  title: string;
  type: string;
  company?: string;
  leadId?: string;
  owner?: string;
  date: string;
  done: boolean;
  automatic?: boolean;
  pocId?: string;
};
const local = (d: string | number) =>
  new Date(+new Date(d) + 19800000).toISOString().slice(0, 16);
const shift = (day: string, n: number) =>
  new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
const today = () => local(Date.now()).slice(0, 10);
export default function Calendar() {
  const { pathname, search } = useLocation(),
    base = "/" + pathname.split("/")[1],
    params = new URLSearchParams(search);
  const [day, D] = useState(today),
    [mode, V] = useState("Daily queue"),
    [rows, R] = useState<EventRow[]>([]),
    [error, E] = useState(""),
    [loading, L] = useState(true),
    [busy, B] = useState(false),
    [version, U] = useState(0),
    [type, T] = useState(""),
    [owner, O] = useState(""),
    [add, A] = useState(false);
  useEffect(() => {
    const date = new URLSearchParams(search).get("date");
    if (
      date &&
      /^\d{4}-\d\d-\d\d$/.test(date) &&
      Number.isFinite(Date.parse(date))
    ) {
      D(date);
      V("Day");
      T("");
      O("");
    }
  }, [search]);
  useEffect(() => {
    if (mode !== "Daily queue") return;
    const refresh = () => {
      if (
        !document.hidden &&
        !document.querySelector(".pd-calendar input:focus") &&
        !add &&
        !busy
      )
        U((v) => v + 1);
    };
    const timer = setInterval(refresh, 60000);
    return () => clearInterval(timer);
  }, [mode, add, busy]);
  const anchor = mode === "Month" ? day.slice(0, 7) + "-01" : day;
  const from =
    mode === "Week" || mode === "Month"
      ? shift(anchor, -((new Date(anchor).getUTCDay() + 6) % 7))
      : anchor;
  const days = mode === "Month" ? 42 : mode === "Week" ? 7 : 1,
    to = shift(from, days);
  const url =
    "/calendar?from=" +
    from +
    "&to=" +
    to +
    (mode === "Daily queue"
      ? "&queue=1"
      : mode === "Overdue"
        ? "&overdue=1"
        : "");
  useEffect(() => {
    const c = new AbortController();
    L(true);
    E("");
    if (mode !== "Daily queue") R([]);
    workspaceApi<EventRow[]>(url, "GET", undefined, c.signal)
      .then((data) => {
        if (!c.signal.aborted) R(data);
      })
      .catch((e) => {
        if (!c.signal.aborted) E(String(e));
      })
      .finally(() => {
        if (!c.signal.aborted) L(false);
      });
    return () => c.abort();
  }, [url, version, mode]);
  function jump(n: number) {
    if (mode === "Month") {
      const d = new Date(anchor);
      d.setUTCMonth(d.getUTCMonth() + n);
      D(d.toISOString().slice(0, 10));
    } else D(shift(day, n * days));
  }
  async function update(r: EventRow, time?: string) {
    B(true);
    E("");
    try {
      if (time) {
        const date = new Date(time + ":00+05:30").toISOString();
        await workspaceApi("/calendar/" + r.id, "PATCH", {
          kind: r.kind,
          previous: r.date,
          date,
        });
        D(time.slice(0, 10));
        V("Day");
      } else
        await workspaceApi("/task/" + r.id + "/complete", "PATCH", {
          requestId: crypto.randomUUID(),
        });
      U((v) => v + 1);
    } catch (e) {
      E(String(e));
    } finally {
      B(false);
    }
  }
  const filtered = rows.filter(
    (r) => (!type || r.type === type) && (!owner || r.owner === owner),
  );
  const agenda = filtered
    .filter(
      (r) =>
        mode === "Daily queue" ||
        mode === "Overdue" ||
        (r.date && local(r.date).startsWith(day)),
    )
    .sort(
      (a, b) =>
        Number(b.id === params.get("task")) -
        Number(a.id === params.get("task")),
    );
  return (
    <main className="pd-calendar">
      <h1>BD calendar</h1>
      {mode === "Daily queue" && (
        <Automation base={base} rows={agenda} version={version} />
      )}
      <div className="pd">
        <button
          onClick={() => {
            D(today());
            V("Day");
          }}
        >
          Today
        </button>
        {["Daily queue", "Day", "Week", "Month", "Overdue"].map((m) => (
          <button
            key={m}
            className={m === mode ? "chosen" : ""}
            onClick={() => V(m)}
          >
            {m}
          </button>
        ))}
        {mode !== "Daily queue" && mode !== "Overdue" && (
          <>
            <button onClick={() => jump(-1)}>Previous</button>
            <input
              type="date"
              aria-label="Selected day"
              value={day}
              onChange={(e) => e.target.value && D(e.target.value)}
            />
            <button onClick={() => jump(1)}>Next</button>
          </>
        )}
        <select
          aria-label="Event type"
          value={type}
          onChange={(e) => T(e.target.value)}
        >
          <option value="">All activities</option>
          {Array.from(new Set([type, ...rows.map((r) => r.type)]))
            .filter(Boolean)
            .map((x) => (
              <option key={x}>{x}</option>
            ))}
        </select>
        <select
          aria-label="Task or proposal owner"
          value={owner}
          onChange={(e) => O(e.target.value)}
        >
          <option value="">All owners</option>
          {Array.from(new Set([owner, ...rows.map((r) => r.owner)]))
            .filter(Boolean)
            .map((x) => (
              <option key={x}>{x}</option>
            ))}
        </select>
        <button onClick={() => A(true)}>+ Add task</button>
        <button onClick={() => U((v) => v + 1)}>Refresh</button>
      </div>
      {error && <strong role="alert">{error}</strong>}
      {days > 1 && (
        <div className="pd-grid">
          {Array.from({ length: days }, (_, i) => {
            const key = shift(from, i),
              events = filtered.filter((r) => local(r.date).startsWith(key));
            return (
              <button
                key={key}
                aria-pressed={key === day}
                onClick={() => D(key)}
              >
                <b>
                  {new Date(key).toLocaleDateString("en-GB", {
                    weekday: "short",
                    day: "numeric",
                    month: "short",
                    timeZone: "UTC",
                  })}
                </b>
                {events.slice(0, 3).map((r) => (
                  <small key={r.id}>
                    {local(r.date).slice(11)} {r.title}
                  </small>
                ))}
                {events.length > 3 && "+" + (events.length - 3)}
              </button>
            );
          })}
        </div>
      )}
      <h2>
        {mode === "Daily queue"
          ? "Open through today"
          : mode === "Overdue"
            ? "Overdue"
            : day}{" "}
        · IST · {agenda.length} activities
      </h2>
      {loading
        ? "Loading…"
        : !agenda.length && !error
          ? "No matching activities"
          : null}
      {agenda.map((r) => (
        <article key={r.id + r.date} className="pd">
          <div>
            <small>
              {local(r.date).replace("T", " ")} · {r.type}{" "}
              {r.owner && " · " + r.owner}
              {r.automatic && " · Automatic"}
            </small>
            <h3>{r.title}</h3>
            {r.leadId && (
              <Link
                to={
                  base +
                  "/leads/" +
                  r.leadId +
                  (r.kind === "proposal" ? "?tab=proposals" : "")
                }
              >
                {r.company}
              </Link>
            )}{" "}
            {r.pocId && (
              <Link to={base + "/contacts/" + r.pocId}>Open contact</Link>
            )}
          </div>
          {r.done ? (
            "Closed"
          ) : (
            <>
              {Date.parse(r.date) < Date.now() && <strong>Overdue</strong>}
              <form
                className="pd"
                onSubmit={(e) => {
                  e.preventDefault();
                  update(r, String(new FormData(e.currentTarget).get("time")));
                }}
              >
                <input
                  required
                  type="datetime-local"
                  aria-label="New date and time in IST"
                  name="time"
                  defaultValue={local(r.date)}
                />
                <button disabled={busy}>Reschedule</button>
              </form>
              {r.kind === "task" && (
                <button disabled={busy} onClick={() => update(r)}>
                  Complete
                </button>
              )}
            </>
          )}
        </article>
      ))}
      {add && (
        <TaskModal
          isOpen
          onClose={() => A(false)}
          leadId={null}
          onSuccess={() => {
            A(false);
            U((v) => v + 1);
          }}
        />
      )}
    </main>
  );
}
