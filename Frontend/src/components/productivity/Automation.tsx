import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { workspaceApi } from "../bd/workspaceApi";
type Policy = { enabled: boolean; hours: number; days: Record<string, number> };
type Alert = {
  _id: string;
  title: string;
  key: string;
  readAt?: string;
  leadId?: string;
};
export default function Automation({
  base,
  rows,
  version,
}: {
  base: string;
  rows: { date: string; automatic?: boolean }[];
  version: number;
}) {
  const [policy, setPolicy] = useState<Policy>(),
    [alerts, setAlerts] = useState<Alert[]>([]),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  useEffect(() => {
    const c = new AbortController();
    workspaceApi<Policy>("/automation", "GET", undefined, c.signal)
      .then(setPolicy)
      .catch((e) => {
        if (!c.signal.aborted) setMessage(String(e));
      });
    return () => c.abort();
  }, []);
  useEffect(() => {
    const c = new AbortController();
    workspaceApi<{ items: Alert[] }>(
      "/notifications",
      "GET",
      undefined,
      c.signal,
    )
      .then((data) =>
        setAlerts(
          data.items.filter(
            (a) => !a.readAt && /^task-(due|escalation):/.test(a.key),
          ),
        ),
      )
      .catch((e) => {
        if (!c.signal.aborted) setMessage(String(e));
      });
    return () => c.abort();
  }, [version]);
  const overdue = rows.filter((r) => Date.parse(r.date) < Date.now()).length;
  async function mark(id: string) {
    try {
      await workspaceApi("/notifications/" + id, "PATCH", {});
      setAlerts((previous) => previous.filter((a) => a._id !== id));
    } catch (e) {
      setMessage(String(e));
    }
  }
  return (
    <section className="pd-automation">
      <div className="pd">
        <b>Daily work queue</b>
        <strong>{overdue} overdue</strong>
        <span>{rows.length - overdue} due today</span>
        <span>{rows.filter((r) => r.automatic).length} automatic</span>
      </div>
      {policy && base === "/admin" && (
        <details>
          <summary>
            BD automation · {policy.enabled ? "Enabled" : "Paused"}
          </summary>
          <form
            key={JSON.stringify(policy)}
            onSubmit={async (e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              setBusy(true);
              setMessage("");
              try {
                const result = await workspaceApi<Policy>(
                  "/automation",
                  "PUT",
                  {
                    enabled: data.has("enabled"),
                    hours: Number(data.get("hours")),
                    days: Object.fromEntries(
                      Object.keys(policy.days).map((k) => [
                        k,
                        Number(data.get(k)),
                      ]),
                    ),
                  },
                );
                setPolicy(result);
                setMessage("Automation settings saved.");
              } catch (error) {
                setMessage(String(error));
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              <input
                type="checkbox"
                name="enabled"
                defaultChecked={policy.enabled}
              />{" "}
              Enable follow-up tasks and in-app reminders
            </label>
            <p>
              New stage changes schedule a task at 10 am IST after the selected
              business days. Enter 0 to skip a stage. Existing tasks keep their
              dates.
            </p>
            <div className="pd">
              {Object.entries(policy.days).map(([key, value]) => (
                <label key={key}>
                  {key}
                  <input
                    name={key}
                    type="number"
                    required
                    min={0}
                    max={90}
                    defaultValue={value}
                  />
                </label>
              ))}
            </div>
            <div className="pd">
              <label>
                Escalate new company tasks to the reporting manager after{" "}
                <input
                  name="hours"
                  type="number"
                  min={1}
                  max={168}
                  required
                  defaultValue={policy.hours}
                />{" "}
                hours overdue
              </label>
              <button disabled={busy}>Save automation</button>
            </div>
          </form>
        </details>
      )}
      {message && <p role="status">{message}</p>}
      {alerts.length > 0 && (
        <details open>
          <summary>Unread reminders and escalations ({alerts.length})</summary>
          {alerts.map((a) => (
            <div key={a._id} className="pd">
              <Link to={base + "/leads/" + a.leadId}>{a.title}</Link>
              <button onClick={() => mark(a._id)}>Mark read</button>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}
