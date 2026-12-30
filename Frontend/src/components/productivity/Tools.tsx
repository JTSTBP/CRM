import { useState, useEffect, useRef } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { CalendarDays, Search } from "lucide-react";
import { workspaceApi } from "../bd/workspaceApi";
import "./tools.css";
type Result = { group: string; label: string; detail: string; path: string };
export function WorkspaceTools() {
  const dialog = useRef<HTMLDialogElement>(null),
    navigate = useNavigate(),
    base = "/" + useLocation().pathname.split("/")[1];
  const [q, Q] = useState(""),
    [rows, R] = useState<Result[]>([]),
    [index, I] = useState(0),
    [message, M] = useState("");
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        dialog.current?.showModal();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    if (q.trim().length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const results = await workspaceApi<Result[]>(
          "/search?q=" + encodeURIComponent(q.trim()),
          "GET",
          undefined,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        R(results);
        M(results.length ? "" : "No matching records");
      } catch (e) {
        if (!controller.signal.aborted) M(String(e));
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q]);
  function change(v: string) {
    Q(v);
    R([]);
    I(0);
    M(v.trim().length < 2 ? "" : "Searching…");
  }
  function go(path: string) {
    dialog.current?.close();
    navigate(base + path);
  }
  return (
    <div className="pd tools">
      <button
        onClick={() => dialog.current?.showModal()}
        aria-label="Search workspace"
      >
        <Search size={16} />
        <span>Search workspace  Ctrl K</span>
      </button>
      <Link title="BD calendar" to={base + "/calendar"}>
        <CalendarDays size={17} />
        <span>Calendar</span>
      </Link>
      <dialog
        ref={dialog}
        onClose={() => change("")}
        aria-label="Workspace search"
      >
        <div className="pd">
          <input
            autoFocus
            maxLength={100}
            placeholder="Search names, phone, email, tags, tasks or notes"
            value={q}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && rows[index]) go(rows[index].path);
              if (rows.length && ["ArrowUp", "ArrowDown"].includes(e.key)) {
                e.preventDefault();
                const i =
                  (index + (e.key === "ArrowDown" ? 1 : -1) + rows.length) %
                  rows.length;
                I(i);
                dialog.current
                  ?.querySelectorAll(".result")
                  .item(i)?.scrollIntoView({ block: "nearest" });
              }
            }}
          />
          <button onClick={() => dialog.current?.close()}>Close</button>
        </div>
        <p role="status">
          {q.trim().length < 2 ? "Type at least two characters" : message}
        </p>
        {base === "/bd" && q.trim() && (
          <button
            onClick={() =>
              go(
                "/dashboard?search=" +
                  encodeURIComponent(q) +
                  "#bd-action-queue",
              )
            }
          >
            Search follow-up queue
          </button>
        )}
        {rows.map((r, i) => (
          <button
            className={"result " + (index === i ? "chosen" : "")}
            key={i}
            onClick={() => go(r.path)}
          >
            <b>{r.group}</b> {r.label} <small>{r.detail}</small>
          </button>
        ))}
      </dialog>
    </div>
  );
}
type Settings = Record<string, string>;
type View = { name: string; default: boolean; settings: Settings };
type List = { revision: number; items: View[] };
export function SavedViews({
  scope,
  settings,
  onApply,
}: {
  scope: string;
  settings: Settings;
  onApply: (s: Settings) => void;
}) {
  const [list, L] = useState<List>(),
    [selected, S] = useState(""),
    [busy, B] = useState(false),
    [error, E] = useState("");
  const location = useLocation(),
    path = "/views/" + scope;
  const action = useRef(onApply);
  useEffect(() => {
    action.current = onApply;
  });
  useEffect(() => {
    const c = new AbortController();
    workspaceApi<List>(path, "GET", undefined, c.signal)
      .then((data) => {
        if (c.signal.aborted) return;
        L(data);
        const name = new URLSearchParams(location.search).get("view");
        const v = data.items.find((x) =>
          name ? x.name === name : !location.search && x.default,
        );
        if (v) {
          S(v.name);
          action.current(v.settings);
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) E(String(e));
      });
    return () => c.abort();
  }, [path, location.search]);
  const items = list?.items || [],
    current = items.find((v) => v.name === selected);
  async function save(next: View[], name: string) {
    B(true);
    E("");
    try {
      L(
        await workspaceApi<List>(path, "PUT", {
          revision: list?.revision,
          items: next,
        }),
      );
      S(name);
    } catch (e) {
      E(String(e));
    } finally {
      B(false);
    }
  }
  return (
    <div className="pd">
      <select
        aria-label="My saved views"
        value={selected}
        onChange={(e) => {
          S(e.target.value);
          const v = items.find((x) => x.name === e.target.value);
          if (v) onApply(v.settings);
        }}
      >
        <option value="">My saved views</option>
        {items.map((v) => (
          <option key={v.name} value={v.name}>
            {v.default ? "★ " : ""}
            {v.name}
          </option>
        ))}
      </select>
      <button
        disabled={busy || !list}
        onClick={() => {
          const name = prompt("Name this view")?.trim();
          if (name) save([...items, { name, default: false, settings }], name);
        }}
      >
        + Save view
      </button>
      {current && (
        <>
          <button onClick={() => onApply(current.settings)}>Apply</button>
          <button
            disabled={busy}
            onClick={() =>
              save(
                items.map((v) => (v === current ? { ...v, settings } : v)),
                selected,
              )
            }
          >
            Update view
          </button>
          <button
            disabled={busy}
            onClick={() =>
              save(
                items.map((v) => ({
                  ...v,
                  default: v === current && !v.default,
                })),
                selected,
              )
            }
          >
            {current.default ? "Clear default" : "Set default"}
          </button>
          <button
            disabled={busy || items[0] === current}
            onClick={() =>
              save([current, ...items.filter((v) => v !== current)], selected)
            }
          >
            Move to top
          </button>
          <button
            disabled={busy}
            onClick={() => {
              const name = prompt("Rename view", selected)?.trim();
              if (name)
                save(
                  items.map((v) => (v === current ? { ...v, name } : v)),
                  name,
                );
            }}
          >
            Rename
          </button>
          <button
            disabled={busy}
            onClick={() => {
              if (confirm("Delete " + selected + "?"))
                save(
                  items.filter((v) => v !== current),
                  "",
                );
            }}
          >
            Delete view
          </button>
        </>
      )}
      {error && <strong role="alert">{error}</strong>}
    </div>
  );
}
export function Tags({
  id,
  pocId,
  initial,
}: {
  id: string;
  pocId?: string;
  initial?: string[];
}) {
  const [tags, T] = useState(initial || []),
    [value, V] = useState(""),
    [busy, B] = useState(false),
    [error, E] = useState("");
  async function edit(tag: string, remove = false) {
    B(true);
    E("");
    try {
      const r = await workspaceApi<{ tags: string[] }>("/tags/" + id, "PATCH", {
        pocId,
        tag,
        remove,
      });
      T(r.tags);
      if (!remove) V("");
    } catch (e) {
      E(String(e));
    } finally {
      B(false);
    }
  }
  return (
    <form
      className="pd"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim() && !busy) edit(value);
      }}
    >
      {tags.map((t) => (
        <button
          type="button"
          disabled={busy}
          key={t}
          title="Remove tag"
          onClick={() => edit(t, true)}
        >
          #{t} ×
        </button>
      ))}
      <input
        aria-label="New tag"
        placeholder="New tag"
        size={10}
        maxLength={40}
        value={value}
        onChange={(e) => V(e.target.value)}
      />
      <button disabled={busy || !value.trim()}>+ Tag</button>
      {error && <strong role="alert">{error}</strong>}
    </form>
  );
}
