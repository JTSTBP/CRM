import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { workspaceApi } from "../bd/workspaceApi";
import "../intelligence/intelligence.css";
import "./management.css";
type Target = {
  proposalTarget: number;
  onboardingTarget: number;
  effectiveDate: string;
};
type Rep = Target & {
  id: string;
  name: string;
  contacts: number;
  open: number;
  overdue: number;
  clients: number;
  proposals: number;
  next?: Target;
};
type Data = {
  today: string;
  roster: Rep[];
  contacts: {
    id: string;
    name: string;
    company: string;
    owner: string;
    revision: number;
    lead: string;
    due?: string;
    action?: string;
  }[];
  approvals: {
    type: string;
    lead?: string;
    company: string;
    name: string;
    status: string;
    date?: string;
  }[];
  reviews: {
    _id: string;
    ownerId: string;
    due: string;
    goal: string;
    notes: string;
    completedAt?: string;
    outcome?: string;
  }[];
};
type Log = {
  total: number;
  items: {
    id: string;
    time: string;
    actor: string;
    owner: string;
    kind: string;
    detail: string;
    count?: number;
  }[];
};
const time = (s?: string) =>
  s
    ? new Date(s).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "—";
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
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((v, j) => (
                <td key={j}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p>No matching records.</p>}
    </div>
  );
}
function Audit() {
  const [kind, K] = useState(""),
    [page, P] = useState(1),
    [dates, D] = useState(""),
    [response, setResponse] = useState<{url:string;log?:Log;error?:string}>();
  const url="/management/audit?kind=" + kind + "&page=" + page + dates;
  const {log,error}=response?.url===url?response:{};
  useEffect(() => {
    const c = new AbortController();
    workspaceApi<Log>(
      url,
      "GET",
      undefined,
      c.signal,
    )
      .then((r) => {
        if (!c.signal.aborted) setResponse({url,log:r});
      })
      .catch((e) => {
        if (!c.signal.aborted) setResponse({url,error:String(e)});
      });
    return () => c.abort();
  }, [url]);
  return (
    <>
      <h2>Management audit history</h2>
      <p>
        Recorded interventions, directives, coaching events, target changes and
        monitoring settings. Coaching notes are excluded.
      </p>
      <form
        className="ins-filters"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          D("&from=" + f.get("from") + "&to=" + f.get("to"));
          P(1);
        }}
      >
        <select
          aria-label="Audit action"
          value={kind}
          onChange={(e) => {
            K(e.target.value);
            P(1);
          }}
        >
          <option value="">All actions</option>
          {["manager-", "admin-", "coaching-", "target", "settings"].map(
            (k) => (
              <option key={k} value={k}>
                {k.replace("-", "")}
              </option>
            ),
          )}
        </select>
        <label>
          From
          <input required name="from" type="date" />
        </label>
        <label>
          To
          <input required name="to" type="date" />
        </label>
        <button>Apply dates</button>
        <button
          type="reset"
          onClick={() => {
            P(1);
            D("");
            K("");
          }}
        >
          Reset
        </button>
      </form>
      {error ||
        (!log ? (
          "Loading history…"
        ) : (
          <>
            <Table
              head={["Time (IST)", "Actor", "Action", "Owner", "Details"]}
              rows={log.items.map((x) => [
                time(x.time),
                x.actor,
                x.kind,
                x.owner,
                <span className="mg-wrap">
                  {x.detail} {x.count ? " · " + x.count + " contacts" : ""}
                </span>,
              ])}
            />
            <div className="ins-filters">
              <button disabled={page === 1} onClick={() => P(page - 1)}>
                Previous
              </button>
              Page {page} · {log.total} entries
              <button
                disabled={page * 30 >= log.total}
                onClick={() => P(page + 1)}
              >
                Next
              </button>
            </div>
          </>
        ))}
    </>
  );
}
const tabs = ["Workload", "Approvals", "Targets", "Coaching", "Audit history"];
export default function Management() {
  const base = "/" + useLocation().pathname.split("/")[1];
  const [tab, T] = useState(0),
    [data, D] = useState<Data>(),
    [version, V] = useState(0),
    [busy, B] = useState(false),
    [message, M] = useState(""),
    [error, E] = useState("");
  const [owner, O] = useState(""),
    [to, A] = useState(""),
    [chosen, C] = useState<string[]>([]),
    [search, Q] = useState(""),
    [status, S] = useState("Pending"),
    [type, Y] = useState(""),
    [limit, N] = useState(50);
  useEffect(() => {
    const c = new AbortController();
    E("");
    workspaceApi<Data>("/management", "GET", undefined, c.signal)
      .then((r) => {
        if (!c.signal.aborted) {
          D(r);
          C([]);
          A("");
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) E(String(e));
      });
    return () => c.abort();
  }, [version]);
  async function submit(path: string, body: object) {
    if (busy) return;
    B(true);
    E("");
    M("");
    try {
      await workspaceApi(path, path === "/targets" ? "PUT" : "POST", {
        ...body,
        requestId: crypto.randomUUID(),
      });
      M("Changes saved.");
      V((v) => v + 1);
      C([]);
    } catch (e) {
      E(String(e));
    } finally {
      B(false);
    }
  }
  const reps = data?.roster || [];
  const options = reps.map((r) => (
    <option key={r.id} value={r.id}>
      {r.name}
    </option>
  ));
  const name = (id: string) =>
    reps.find((x) => x.id === id)?.name || "Former team member";
  const match = (s: string) =>
    s.toLowerCase().includes(search.trim().toLowerCase());
  const contacts =
    data?.contacts.filter(
      (c) => c.owner === owner && match(c.company + " " + c.name),
    ) || [];
  const approvals =
    data?.approvals.filter(
      (r) =>
        r.status === status &&
        (!type || r.type === type) &&
        match(r.company + " " + r.name),
    ) || [];
  const current = reps.find((r) => r.id === owner);
  const sum = (
    field:
      | "open"
      | "overdue"
      | "proposals"
      | "clients"
      | "proposalTarget"
      | "onboardingTarget",
  ) => reps.reduce((s, u) => s + u[field], 0);
  const find = (
    <input
      type="search"
      aria-label="Search records"
      placeholder="Company or name"
      value={search}
      onChange={(e) => {
        Q(e.target.value);
        N(50);
      }}
    />
  );
  const more = (n: number) =>
    n > limit && (
      <button onClick={() => N(limit + 50)}>
        Show more · {limit} of {n}
      </button>
    );
  function choose(id: string) {
    O(id);
    C([]);
    A("");
    N(50);
    Q("");
  }
  return (
    <div className="ins mg">
      <Link to={base + "/dashboard"}>← Dashboard</Link>
      <header>
        <div>
          <h1>Team management</h1>
          <p>
            {reps.length} active executives · {data?.today} IST
          </p>
        </div>
        <button
          disabled={busy}
          onClick={() => {
            M("");
            V((v) => v + 1);
          }}
        >
          Refresh
        </button>
      </header>
      {data && (
        <div className="ins-kpis">
          {[
            ["Open tasks", sum("open")],
            ["Overdue", sum("overdue")],
            [
              "Pending approvals",
              data.approvals.filter((r) => r.status === "Pending").length,
            ],
            ["Open reviews", data.reviews.filter((r) => !r.completedAt).length],
          ].map(([label, n]) => (
            <section key={label}>
              <h3>{label}</h3>
              <b>{n}</b>
            </section>
          ))}
        </div>
      )}
      <div className="ins-filters">
        {tabs.map((t, i) => (
          <button
            key={t}
            disabled={busy}
            aria-pressed={tab === i}
            onClick={() => {
              T(i);
              choose("");
              M("");
              if (data) E("");
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {!data && !error && <p>Loading team…</p>}
      {data && (
        <section key={tab + "-" + version}>
          {tab === 0 && (
            <>
              <h2>Balance monitored contacts</h2>
              <p>
                Executives with the most overdue tasks appear first. Select an
                executive to transfer contact follow-ups.
              </p>
              <Table
                head={[
                  "Executive",
                  "Monitored contacts",
                  "Open tasks",
                  "Overdue",
                  "",
                ]}
                rows={[...reps]
                  .sort(
                    (a, b) => b.overdue - a.overdue || b.contacts - a.contacts,
                  )
                  .map((r) => [
                    r.name,
                    r.contacts,
                    r.open,
                    r.overdue,
                    <button
                      aria-pressed={owner === r.id}
                      disabled={!r.contacts}
                      onClick={() => choose(r.id)}
                    >
                      Review workload
                    </button>,
                  ])}
              />
              {current && (
                <>
                  <h2>Transfer from {current.name}</h2>
                  <div className="ins-filters">
                    {find}
                    <button
                      onClick={() =>
                        C(
                          contacts
                            .slice(0, Math.min(limit, 100))
                            .map((c) => c.id),
                        )
                      }
                    >
                      Select first {Math.min(100, limit, contacts.length)}
                    </button>
                    <button onClick={() => C([])}>Clear selection</button>
                  </div>
                  <Table
                    head={[
                      "Select",
                      "Company",
                      "Contact",
                      "Next action",
                      "Due (IST)",
                    ]}
                    rows={contacts
                      .slice(0, limit)
                      .map((c) => [
                        <input
                          type="checkbox"
                          aria-label={"Select " + c.name}
                          checked={chosen.includes(c.id)}
                          disabled={
                            busy ||
                            (!chosen.includes(c.id) && chosen.length >= 100)
                          }
                          onChange={(e) =>
                            C(
                              e.target.checked
                                ? [...chosen, c.id]
                                : chosen.filter((id) => id !== c.id),
                            )
                          }
                        />,
                        <Link to={base + "/leads/" + c.lead}>{c.company}</Link>,
                        c.name,
                        c.action,
                        time(c.due),
                      ])}
                  />
                  {more(contacts.length)}
                  <p>
                    Moves the selected contacts and their open monitoring tasks.
                    The new executive gains company access. Primary company
                    ownership stays unchanged.
                  </p>
                  <form
                    className="ins-filters"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (
                        !confirm(
                          "Transfer " +
                            chosen.length +
                            " contacts to " +
                            name(to) +
                            "?",
                        )
                      )
                        return;
                      submit("/manager/action", {
                        kind: "reassign",
                        expectedOwner: owner,
                        ownerId: to,
                        stateIds: chosen,
                        reason: new FormData(e.currentTarget).get("reason"),
                        revisions: Object.fromEntries(
                          data.contacts
                            .filter((c) => chosen.includes(c.id))
                            .map((c) => [c.id, c.revision]),
                        ),
                      });
                    }}
                  >
                    <label>
                      Destination
                      <select
                        required
                        value={to}
                        onChange={(e) => A(e.target.value)}
                      >
                        <option value="">Choose executive</option>
                        {reps
                          .filter((r) => r.id !== owner)
                          .sort((a, b) => a.contacts - b.contacts)
                          .map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name} · {r.contacts} contacts
                            </option>
                          ))}
                      </select>
                    </label>
                    <label>
                      Reason
                      <input required name="reason" maxLength={500} />
                    </label>
                    <button className="solid" disabled={busy || !chosen.length}>
                      Transfer {chosen.length} contacts
                    </button>
                  </form>
                </>
              )}
            </>
          )}
          {tab === 1 && (
            <>
              <h2>Approval tracking</h2>
              <p>
                Oldest submissions first. Open the existing review page to make
                a decision.
              </p>
              <div className="ins-filters">
                {["Pending", "Rejected"].map((s) => (
                  <button
                    key={s}
                    aria-pressed={status === s}
                    onClick={() => S(s)}
                  >
                    {s}
                  </button>
                ))}
                <select
                  aria-label="Approval type"
                  value={type}
                  onChange={(e) => Y(e.target.value)}
                >
                  <option value="">All types</option>
                  {["Company", "Contact", "Proposal"].map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
                {find}
                {approvals.length} records
              </div>
              <Table
                head={[
                  "Type",
                  "Company",
                  "Record",
                  "Recorded (IST)",
                  "Status",
                  "",
                ]}
                rows={approvals
                  .slice(0, limit)
                  .map((r) => [
                    r.type,
                    r.company,
                    r.name,
                    time(r.date),
                    r.status,
                    <Link
                      to={
                        base +
                        (r.lead
                          ? "/leads/" + r.lead + "?tab=proposals"
                          : "/add-lead?" + new URLSearchParams({
                              tab:r.type==="Contact"?"pocs":"leads",
                              company:r.company||"",
                              status:r.status
                            }).toString())
                      }
                    >
                      Review →
                    </Link>,
                  ])}
              />
              {more(approvals.length)}
            </>
          )}

          {tab === 2 && (
            <>
              <h2>Team targets</h2>
              <p>
                {sum("proposals")} / {sum("proposalTarget")} proposals today ·{" "}
                {sum("clients")} / {sum("onboardingTarget")} onboardings this
                month
              </p>
              <Table
                head={[
                  "Executive",
                  "Daily proposals",
                  "Monthly onboardings",
                  "Next change",
                ]}
                rows={reps.map((r) => [
                  r.name,
                  r.proposals + " / " + r.proposalTarget,
                  r.clients + " / " + r.onboardingTarget,
                  r.next
                    ? r.next.effectiveDate +
                      " · " +
                      r.next.proposalTarget +
                      " daily · " +
                      r.next.onboardingTarget +
                      " monthly"
                    : "—",
                ])}
              />
              {base === "/admin" ? (
                <form
                  className="ins-filters"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    if (
                      confirm(
                        "Save targets for " +
                          name(owner) +
                          " starting " +
                          f.get("effectiveDate") +
                          "? This replaces any targets on that date.",
                      )
                    )
                      submit("/targets", {
                        userId: owner,
                        effectiveDate: f.get("effectiveDate"),
                        proposalTarget: Number(f.get("proposalTarget")),
                        onboardingTarget: Number(f.get("onboardingTarget")),
                      });
                  }}
                >
                  <label>
                    Executive
                    <select
                      required
                      value={owner}
                      onChange={(e) => choose(e.target.value)}
                    >
                      <option value="">Select executive</option>
                      {options}
                    </select>
                  </label>
                  {current && (
                    <>
                      <label>
                        Daily proposals
                        <input
                          key={owner + "p"}
                          name="proposalTarget"
                          required
                          type="number"
                          min="1"
                          max="1000"
                          defaultValue={current.proposalTarget}
                        />
                      </label>
                      <label>
                        Monthly onboardings
                        <input
                          key={owner + "o"}
                          name="onboardingTarget"
                          required
                          type="number"
                          min="1"
                          max="1000"
                          defaultValue={current.onboardingTarget}
                        />
                      </label>
                      <label>
                        Effective date
                        <input
                          name="effectiveDate"
                          required
                          type="date"
                          min={data.today}
                          defaultValue={data.today}
                        />
                      </label>
                      <button className="solid" disabled={busy}>
                        Save targets
                      </button>
                    </>
                  )}
                </form>
              ) : (
                <p>Admins can schedule target changes.</p>
              )}
            </>
          )}
          {tab === 3 && (
            <>
              <h2>Coaching reviews</h2>
              <p>
                Private to management. Record the agreed goal, schedule a
                check-in and capture the outcome.
              </p>
              <div className="ins-filters">
                <label>
                  Executive
                  <select
                    value={owner}
                    onChange={(e) => choose(e.target.value)}
                  >
                    <option value="">All executives</option>
                    {options}
                  </select>
                </label>
              </div>
              {current && (
                <form
                  key={owner}
                  className="ins-filters"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    submit("/management/coaching", {
                      ownerId: owner,
                      goal: f.get("goal"),
                      notes: f.get("notes"),
                      due: f.get("due"),
                    });
                  }}
                >
                  <label>
                    Goal
                    <input required name="goal" maxLength={200} />
                  </label>
                  <label>
                    Coaching notes
                    <textarea required name="notes" maxLength={1500} />
                  </label>
                  <label>
                    Review date
                    <input type="date" name="due" required min={data.today} />
                  </label>
                  <button className="solid" disabled={busy}>
                    Schedule review
                  </button>
                </form>
              )}
              {!current && <p>Select an executive to schedule a review.</p>}
              {["Open", "Completed"].map((label) => {
                const list = data.reviews.filter(
                  (r) =>
                    (!owner || owner === r.ownerId) &&
                    Boolean(r.completedAt) === (label === "Completed"),
                );
                return (
                  <div key={label}>
                    <h2>
                      {label} · {list.length}
                    </h2>
                    {list.map((r) => (
                      <section key={r._id}>
                        <b>
                          {name(r.ownerId)} · {r.due}{" "}
                          {!r.completedAt && r.due < data.today
                            ? " · Overdue"
                            : ""}
                        </b>
                        <h3>{r.goal}</h3>
                        <p>{r.notes}</p>
                        {r.completedAt ? (
                          <p>
                            Completed {time(r.completedAt)} IST · {r.outcome}
                          </p>
                        ) : (
                          <form
                            className="ins-filters"
                            onSubmit={(e) => {
                              e.preventDefault();
                              submit("/management/coaching", {
                                reviewId: r._id,
                                outcome: new FormData(e.currentTarget).get(
                                  "outcome",
                                ),
                              });
                            }}
                          >
                            <label>
                              Outcome
                              <textarea
                                required
                                name="outcome"
                                maxLength={1500}
                              />
                            </label>
                            <button disabled={busy}>Complete review</button>
                          </form>
                        )}
                      </section>
                    ))}
                  </div>
                );
              })}
            </>
          )}
          {tab === 4 && <Audit />}
        </section>
      )}
    </div>
  );
}
