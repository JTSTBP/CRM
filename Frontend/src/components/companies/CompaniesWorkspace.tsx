import { SavedViews } from "../productivity/Tools"
import { hiringLabels, hiringColor } from "../company/hiring";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import {
  ArrowDownUp,
  ArrowUpRight,
  Bell,
  BriefcaseBusiness,
  Building2,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Download,
  Filter,
  Hourglass,
  LayoutGrid,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Table2,
  Upload,
  X,
} from "lucide-react";
import toast from "react-hot-toast";
import { API_BASE_URL } from "../../config";
import { workspaceApi, displayTime } from "../bd/workspaceApi";
import { TerritoryModal } from "../bd/TerritoryDialog";
import { initials, webLink } from "../contacts/contactTypes";
import { exportCsv } from "../manager/managerTypes";
import LeadModal from "../modals/LeadModal";
import BulkUploadLeadModal from "../modals/BulkUploadLeadModal";
import PipelineModal from "../modals/PipelineModal";
import CompanyPreview from "./CompanyPreview";
import {
  columns,
  defaultColumns,
  directoryTabs,
  emptyFilters,
  filterLabels,
  stages,
  type Column,
  type CompanyRow,
  type DirectoryData,
} from "./directoryTypes";
import "../bd/territory.css";
import "./companies.css";

function readIndustries(raw?: string): string[] {
  if (!raw) return [];
  try {
    const values: unknown = JSON.parse(raw);
    return Array.isArray(values) && values.every(v => typeof v === "string" && v.trim())
      ? [...new Set<string>(values)] : [];
  } catch {
    return [];
  }
}

function IndustryFilter({ options, values, text, onText, onSelect }: {
  options: string[] | null;
  values: string[];
  text: string;
  onText: (value: string) => void;
  onSelect: (values: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const term = values.length ? find : text;
  const needle = term.trim().toLowerCase();
  const choices = (options ?? []).filter(v => v.toLowerCase().includes(needle));
  const [visibleCount, setVisibleCount] = useState(50);
  function toggle(value: string) {
    onSelect(values.includes(value) ? values.filter(v => v !== value) : [...values, value]);
    setFind("");
    input.current?.focus();
  }
  return (
    <div className="cw-industries"
      onBlur={e => {
        if (!e.currentTarget.contains(e.relatedTarget)) { setOpen(false); setFind(""); }
      }}
      onKeyDown={e => {
        if (e.key === "Escape") { input.current?.focus(); setOpen(false); setFind(""); }
      }}>
      <label>Industry
        <input ref={input} type="search" autoComplete="off"
          placeholder={values.length ? values.length + " selected - add more" : "Type or select industries"}
          value={term} aria-expanded={open} role="combobox" aria-haspopup="dialog"
          aria-controls={open ? "industry-options" : undefined}
          onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
          onChange={e => { setOpen(true); setVisibleCount(50); (values.length ? setFind : onText)(e.target.value); }}
          onKeyDown={e => {
            if (e.key === "Enter" && open && choices.length === 1) {
              e.preventDefault(); toggle(choices[0]);
            }
          }}
        />
      </label>
      {open && <div className="cw-industry-options" key={needle}
        onScroll={e => {
          const list = e.currentTarget;
          if (list.scrollTop + list.clientHeight >= list.scrollHeight - 80 && visibleCount < choices.length)
            setVisibleCount(count => count + 50);
        }} id="industry-options" role="dialog" aria-label="Choose industries">
        <div>
          <button type="button" onClick={() => { onSelect([]); setFind(""); }}>Clear all</button>
          <button type="button" onClick={() => { setOpen(false); setFind(""); }}>Done</button>
        </div>
        {!options ? <p role="status">Loading industries�</p> : choices.length === 0 && <p>No matching industries</p>}
        {choices.slice(0, visibleCount).map(value => <label key={value} onMouseDown={e => e.preventDefault()}>
          <input type="checkbox" checked={values.includes(value)} onChange={() => toggle(value)} />
          {value}
        </label>)}
      </div>}
    </div>
  );
}

export default function CompaniesWorkspace() {
  const location = useLocation(),
    navigate = useNavigate(),
    [searchParams] = useSearchParams();
  const prefix = location.pathname.startsWith("/admin")
    ? "/admin"
    : location.pathname.startsWith("/manager")
      ? "/manager"
      : "/bd";
  const canManage = prefix !== "/bd";
  const [firstRows, setFirstRows] = useState<CompanyRow[]>([]);
  const [data, setData] = useState<DirectoryData | null>(null),
    [error, setError] = useState(""),
    [settled, setSettled] = useState("");
  const [search, setSearch] = useState(""),
    [filters, setFilters] = useState(emptyFilters),
    [showFilters, setShowFilters] = useState(false);
  const [tab, setTab] = useState("all"),
    [page, setPage] = useState(1),
    [limit, setLimit] = useState(10),
    [sort, setSort] = useState("createdDesc"),
    [revision, setRevision] = useState(() => crypto.randomUUID());
  const [selected, setSelected] = useState<string[]>([]),
    [preview, setPreview] = useState<CompanyRow | null>(null),
    [view, setView] = useState<"table" | "cards">("table");
  const [visible, setVisible] = useState<Column[]>(defaultColumns),
    [columnDialog, setColumnDialog] = useState(false);
  const [modal, setModal] = useState<"add" | "import" | "pipeline" | null>(
      null,
    ),
    [bulk, setBulk] = useState<
      "assign" | "priority" | "stage" | "delete" | null
    >(null),
    [bulkValue, setBulkValue] = useState(""),
    [saving, setSaving] = useState(false),
    [exporting, setExporting] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null),
    selectRef = useRef<HTMLInputElement>(null);
  const [industries, setIndustries] = useState<string[]>([]);
  const [industryOptions, setIndustryOptions] = useState<string[] | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    workspaceApi<string[]>("/companies/industries", "GET", undefined, controller.signal)
      .then(names => { if (!controller.signal.aborted) setIndustryOptions(names); })
      .catch(() => { /* The directory response also supplies industry names. */ });
    return () => controller.abort();
  }, []);
  const [owners, setOwners] = useState<DirectoryData["assignees"] | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    workspaceApi<DirectoryData["assignees"]>("/companies/assignees", "GET", undefined, controller.signal)
      .then(users => { if (!controller.signal.aborted) setOwners(users); })
      .catch(() => { /* Directory results also include team members. */ });
    return () => controller.abort();
  }, []);
  const assignees = data?.assignees ?? owners ?? [];
  const typed = JSON.stringify([search, filters.tag, filters.location, filters.industry]);
  const lastTyped = useRef(typed);
  const query = new URLSearchParams({
    workspace: revision,
    search,
    tab,
    page: String(page),
    limit: String(limit),
    sort,
    ...filters,
  });
  industries.forEach(value => query.append("industryExact", value));
  const queryString = query.toString(),
    requestKey = queryString + ":" + revision,
    loading = settled !== requestKey;
  const showFirst = !data && !error && !search && tab === "all" && page === 1 &&
    limit === 10 && sort === "createdDesc" && !industries.length && !Object.values(filters).some(Boolean);
  const [searchFocused, setSearchFocused] = useState(false);
  const [suggestions, setSuggestions] = useState<{
    term: string;
    rows: Pick<CompanyRow, "_id" | "name" | "website">[];
  } | null>(null);
  const nameTerm = searchFocused && tab === "all" && !industries.length &&
    !Object.values(filters).some(Boolean) ? search.trim() : "";
  useEffect(() => {
    if (nameTerm.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      workspaceApi<Pick<CompanyRow, "_id" | "name" | "website">[]>(
        "/companies/names?search=" + encodeURIComponent(nameTerm), "GET", undefined, controller.signal,
      ).then(rows => {
        if (!controller.signal.aborted) setSuggestions({ term: nameTerm, rows });
      }).catch(() => { /* The full search still runs independently. */ });
    }, 120);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [nameTerm, revision]);
  const quickNames = suggestions?.term === nameTerm ? suggestions.rows : [];
  const displayedRows = loading && search.trim() ? [] : data?.items ?? (showFirst ? firstRows : []);
  useEffect(() => {
    if (!showFirst) return;
    const controller = new AbortController();
    workspaceApi<CompanyRow[]>("/companies/first-page", "GET", undefined, controller.signal)
      .then(rows => { if (!controller.signal.aborted) setFirstRows(rows); })
      .catch(() => { /* The complete directory request handles errors. */ });
    return () => controller.abort();
  }, [showFirst]);
  const refresh = () => setRevision(crypto.randomUUID());
  const clearSelection = () => {
    setPage(1);
    setSelected([]);
    setPreview(null);
  };
  const changeFilter = (key: keyof typeof emptyFilters, value: string) => {
    setFilters((old) => ({ ...old, [key]: value }));
    clearSelection();
  };
  const selectIndustries = (values: string[]) => {
    setIndustries(values);
    changeFilter("industry", "");
  };
  const changeTab = (value: string) => {
    setTab(value);
    clearSelection();
  };
  const reset = () => {
    setSearch("");
    setFilters(emptyFilters);
    setIndustries([]);
    setTab("all");
    setSort("createdDesc");
    clearSelection();
  };
  useEffect(() => {
    const owner=searchParams.get("owner")
    if(owner){reset();setFilters({...emptyFilters,assignedBy:owner})}
    const value = searchParams.get("openLead");
    if (value)
      navigate(
        `${prefix}/leads/${encodeURIComponent(value)}${searchParams.get("tab") ? `?tab=${encodeURIComponent(searchParams.get("tab")!)}` : ""}`,
        { replace: true },
      );
  }, [searchParams, prefix, navigate]);
  useEffect(() => {
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      lastTyped.current = typed;
      workspaceApi<DirectoryData>(
        `/companies?${queryString}`,
        "GET",
        undefined,
        abort.signal,
      )
        .then((value) => {
          if (abort.signal.aborted) return;
          setData(value);
          setError("");
          setSettled(requestKey);
        })
        .catch((e) => {
          if (!abort.signal.aborted) {
            setError(e.message);
            setSettled(requestKey);
          }
        });
    }, typed !== lastTyped.current ? 220 : 0);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [queryString, requestKey, typed]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (
        event.key === "/" &&
        !["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) &&
        !target.isContentEditable
      ) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    if (selectRef.current)
      selectRef.current.indeterminate =
        !!data?.items.some((row) => selected.includes(row._id)) &&
        !data?.items.every((row) => selected.includes(row._id));
  }, [selected, data]);
  const counts = data?.counts || {},
    activeFilters = [...Object.entries(filters).filter(([, value]) => value), ...industries.map(value => ["industry", value])],
    pageSelected =
      !!data?.items.length &&
      data.items.every((row) => selected.includes(row._id));
  const toggle = (id: string) =>
    setSelected((old) =>
      old.includes(id)
        ? old.filter((value) => value !== id)
        : old.length < 200
          ? [...old, id]
          : old,
    );
  const togglePage = () =>
    setSelected((old) =>
      pageSelected
        ? old.filter((id) => !data?.items.some((row) => row._id === id))
        : [
            ...new Set([...old, ...(data?.items.map((row) => row._id) || [])]),
          ].slice(0, 200),
    );
  async function exportRows(selectedOnly = false, excel = false) {
    setExporting(true);
    try {
      const params = new URLSearchParams(queryString);
      params.set("export", "true");
      if (selectedOnly) params.set("ids", selected.join(","));
      const result = await workspaceApi<{
        exportRows: Record<string, string | number>[];
      }>(`/companies?${params}`);
      if (!result.exportRows.length) {
        toast("No companies to export.");
        return;
      }
      if (excel) {
        const xlsx = await import("xlsx");
        const sheet = xlsx.utils.json_to_sheet(result.exportRows);
        const workbook = xlsx.utils.book_new();
        xlsx.utils.book_append_sheet(workbook, sheet, "Companies");
        xlsx.writeFile(workbook, "companies.xlsx");
      } else {
        exportCsv("companies", [
          Object.keys(result.exportRows[0]),
          ...result.exportRows.map((row) => Object.values(row)),
        ]);
      }
      toast.success(`Exported ${result.exportRows.length} companies.`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  }
  async function saveBulk() {
    if (!selected.length || (!bulkValue && bulk !== "delete")) return;
    setSaving(true);
    try {
      const updates =
        bulk === "assign"
          ? { assignedBy: bulkValue }
          : bulk === "priority"
            ? { "companyProfile.priority": bulkValue }
            : { stage: bulkValue };
      const response = await fetch(
        `${API_BASE_URL}/api/leads/bulk/${bulk === "delete" ? "delete" : "update"}`,
        {
          method: bulk === "delete" ? "POST" : "PATCH",
          headers: {
            "Content-Type": "application/json",
            "x-auth-token": localStorage.getItem("token") || "",
          },
          body: JSON.stringify({
            ids: selected,
            ...(bulk === "delete" ? {} : { updates }),
          }),
        },
      );
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.message || "Could not update companies.");
      toast.success(result.message);
      setBulk(null);
      setSelected([]);
      setPreview(null);
      refresh();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  const checkbox = (row: CompanyRow) => (
    <input
      type="checkbox"
      aria-label={`Select ${row.name}`}
      disabled={loading}
      checked={selected.includes(row._id)}
      onChange={() => toggle(row._id)}
    />
  );
  const nameCell = (row: CompanyRow) => {
    const url = webLink(row.website);
    return (
      <div className="cw-company">
        <button
          className="cw-avatar"
          onClick={() => setPreview(row)}
          aria-label={`Preview ${row.name}`}
        >
          {initials(row.name)}
        </button>
        <div>
          <button className="cw-name" onClick={() => setPreview(row)}>
            {row.name}
            {row.tags?.map(t=><small key={t}> #{t}</small>)}
          </button>
          {url && (
            <a
              className="cw-domain"
              href={url}
              target="_blank"
              rel="noreferrer"
            >
              {row.website}
              <ArrowUpRight size={12} />
            </a>
          )}
        </div>
        <Link
          className="cw-open"
          to={`${prefix}/leads/${row._id}`}
          aria-label={`Open ${row.name} workspace`}
        >
          <ArrowUpRight size={15} />
        </Link>
      </div>
    );
  };
  function cell(row: CompanyRow, key: Column): ReactNode {
    switch (key) {
      case "company":
        return nameCell(row);
      case "industry":
        return row.industry || "Not recorded";
      case "hiring":
        return (
          <Link className="cw-badge" to={`${prefix}/leads/${row._id}`} state={{ editHiring: true }}
            title="Edit hiring status" aria-label={`Edit hiring status for ${row.name}: ${hiringLabels[row.hiring]}`}
            style={{color: hiringColor(row.hiring), background: hiringColor(row.hiring) + "0e"}}>
            {hiringLabels[row.hiring]}{row.hiring === "active" ? ` (${row.openPositions})` : ""}
            <Pencil size={11} className="inline ml-1" />
          </Link>
        );
      case "stage":
        return (
          <span
            className={`cw-badge ${row.stalled ? "cw-amber" : row.stage === "Onboarded" ? "cw-green" : ""}`}
          >
            {row.stalled ? "Stalled · " : ""}
            {row.stage}
          </span>
        );
      case "contact":
        return row.primary ? (
          <div>
            <Link
              className="cw-contact-name"
              to={`${prefix}/contacts/${row.primary._id}`}
            >
              {row.primary.name}
            </Link>
            <small>
              {row.primary.designation || "Designation not recorded"}
            </small>
          </div>
        ) : (
          "No approved contact"
        );
      case "owner":
        return row.owner;
      case "followup":
        return row.nextDue ? (
          <span className={row.overdue ? "cw-danger" : ""}>
            {displayTime(row.nextDue)}
            <small>{row.nextAction}</small>
          </span>
        ) : (
          "Not scheduled"
        );
      case "location":
        return row.location || "Not recorded";
      case "priority":
        return (
          <span
            className={`cw-badge ${row.priority === "High" ? "cw-red" : ""}`}
          >
            {row.priority}
          </span>
        );
      case "activity":
        return row.lastActivity
          ? displayTime(row.lastActivity)
          : "Not recorded";
      case "contacts":
        return row.contactCount;
      case "created":
        return row.createdAt ? displayTime(row.createdAt) : "Not recorded";
    }
  }
  const selectFilter = (
    key: keyof typeof emptyFilters,
    options: (string | { value: string; label: string })[],
  ) => (
    <label>
      {filterLabels[key]}
      <select
        value={filters[key]}
        onChange={(e) => changeFilter(key, e.target.value)}
      >
        <option value="">All {filterLabels[key].toLowerCase()}</option>
        {options.map((option) =>
          typeof option === "string" ? (
            <option key={option}>{option}</option>
          ) : (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ),
        )}
      </select>
    </label>
  );
  const openBulk = (kind: typeof bulk) => {
    setBulkValue("");
    setBulk(kind);
  };
  return (
    <div className="cw-workspace">
      <header className="cw-header">
        <div>
          <div className="cw-heading">
            <h1>Companies Workspace</h1>
            <span className="cw-badge">
              {data?.scopeTotal ?? "—"} Companies
            </span>
          </div>
          <p>
            Manage company relationships, hiring opportunities, follow-ups, and
            client acquisition.
          </p>
        </div>
        <div className="cw-actions">
          <button className="cw-primary" onClick={() => setModal("add")}>
            <Plus size={18} /> Add Company
          </button>
          <button onClick={() => setModal("import")}>
            <Upload size={17} /> Import
          </button>
          <details className="cw-menu">
            <summary>
              <Download size={17} /> {exporting ? "Exporting…" : "Export"}
            </summary>
            <div>
              <button disabled={exporting || loading} onClick={() => void exportRows()}>
                Export filtered CSV
              </button>
              <button
                disabled={exporting || loading}
                onClick={() => void exportRows(false, true)}
              >
                Export filtered Excel
              </button>
              <button
                disabled={!selected.length || exporting}
                onClick={() => void exportRows(true)}
              >
                Export selected
              </button>
            </div>
          </details>
          <details className="cw-menu">
            <summary>More Actions</summary>
            <div>
              <button onClick={() => setModal("pipeline")}>
                Open pipeline
              </button>
              <button onClick={refresh}>
                <RefreshCw size={14} /> Refresh records
              </button>
              {canManage && (
                <button
                  disabled={!selected.length}
                  onClick={() => openBulk("delete")}
                >
                  Delete selected
                </button>
              )}
            </div>
          </details>
        </div>
      </header>
      <section className="cw-kpis" aria-label="Company overview">
        {[
          [
            "total",
            "TOTAL COMPANIES",
            Building2,
            "Companies in current filters",
            "all",
          ],
          ["new", "NEW PROSPECTS", Building2, "Requires qualification", "new"],
          [
            "hiring",
            "ACTIVE HIRING",
            BriefcaseBusiness,
            `${counts.openPositions || 0} open positions`,
            "hiring",
          ],
          [
            "due",
            "FOLLOW-UPS DUE",
            Bell,
            `${counts.overdueTasks || 0} overdue · ${counts.dueTodayTasks || 0} due today`,
            "due",
          ],
          [
            "stalled",
            "STALLED STATUS",
            Hourglass,
            "Contacted for over 48 hours",
            "stalled",
          ],
          [
            "onboarded",
            "ONBOARDED CLIENTS",
            CheckCheck,
            "Accounts marked onboarded",
            "onboarded",
          ],
        ].map(([key, label, Icon, description, target]) => {
          const Symbol = Icon as typeof Building2;
          return (
            <button
              className="cw-kpi"
              key={String(key)}
              onClick={() => changeTab(String(target))}
            >
              <span>
                {String(label)}
                <Symbol size={18} />
              </span>
              <strong>{data ? counts[String(key)] || 0 : "—"}</strong>
              <small>{String(description)}</small>
            </button>
          );
        })}
      </section>
      <section className="cw-toolbar">
        <SavedViews scope="companies" settings={{...filters,industries:JSON.stringify(industries),search,tab,sort,limit:String(limit),view,columns:visible.join(",")}} onApply={v=>{
          const next={...emptyFilters}
          for(const k of Object.keys(next) as (keyof typeof next)[])next[k]=v[k]||""
          setIndustries(readIndustries(v.industries));
          setFilters(next);setSearch(v.search||"");setTab(v.tab||"all");setSort(v.sort||"createdDesc")
          setLimit(Number(v.limit)||10);setView(v.view==="cards"?"cards":"table")
          const cols=(v.columns||"").split(",").filter((c):c is Column=>Object.hasOwn(columns,c))
          setVisible(cols.length?cols:defaultColumns);clearSelection()
        }}/>
        <div className="cw-tools">
          <button onClick={() => setColumnDialog(true)}>
            <Columns3 size={16} /> Columns ({visible.length}/
            {Object.keys(columns).length})
          </button>
          <div className="cw-search"
            onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setSearchFocused(false); }}
            onKeyDown={e => {
              if (e.key === "Escape") { searchRef.current?.focus(); setSearchFocused(false); }
            }}>
            <Search size={18} />
            <input
              ref={searchRef}
              aria-label="Search companies"
              autoComplete="off"
              onFocus={() => setSearchFocused(true)}
              onClick={() => setSearchFocused(true)}
              onKeyDown={e => {
                if (e.key === "Enter") setSearchFocused(false);
              }}
              placeholder="Search companies, industry, location, or contact… (Press / to search)"
              value={search}
              onChange={(e) => {
                setSearchFocused(true);
                setSearch(e.target.value);
                clearSelection();
              }}
            />
            {search && (
              <button
                aria-label="Clear search"
                onClick={() => {
                  setSearch("");
                  clearSelection();
                }}
              >
                <X size={15} />
              </button>
            )}
            {quickNames.length > 0 && (
              <div className="cw-name-links">
                <strong>Open company</strong>
                {quickNames.map(row => (
                  <Link key={row._id} to={prefix + "/leads/" + row._id}>
                    <span>{row.name}</span><small>{row.website}</small><ArrowUpRight size={15} />
                  </Link>
                ))}
              </div>
            )}
          </div>
          <button
            className={showFilters ? "cw-selected" : ""}
            aria-expanded={showFilters}
            onClick={() => setShowFilters((v) => !v)}
          >
            <Filter size={17} /> Filters{" "}
            {activeFilters.length > 0 && <b>{activeFilters.length}</b>}
          </button>
          <div className="cw-view" aria-label="Display mode">
            <button
              aria-pressed={view === "table"}
              onClick={() => setView("table")}
            >
              <Table2 size={16} /> Table
            </button>
            <button
              aria-pressed={view === "cards"}
              onClick={() => setView("cards")}
            >
              <LayoutGrid size={16} /> Cards
            </button>
          </div>
          <button onClick={reset}>Reset</button>
        </div>
        <div className="cw-dock">
          <span>ACTIVE DOCK:</span>
          {activeFilters.length ? (
            activeFilters.map(([key, value]) => (
              <button
                key={key + ":" + value}
                onClick={() => key === "industry" && industries.length
                  ? selectIndustries(industries.filter(v => v !== value))
                  : changeFilter(key as keyof typeof filters, "")}
              >
                {filterLabels[key as keyof typeof filters]}:{" "}
                {key === "assignedBy"
                  ? assignees.find((u) => u._id === value)?.name || value
                  : value}
                <X size={13} />
              </button>
            ))
          ) : (
            <small>All industries and locations</small>
          )}
          <button className="cw-dashed" onClick={() => setShowFilters(true)}>
            <Plus size={14} /> Add Filter
          </button>
        </div>
        {showFilters && (
          <div className="cw-filters">
            <label>Tag<input value={filters.tag} onChange={e=>changeFilter("tag",e.target.value)}/></label>
            <label>Contacts<select value={filters.contacts} onChange={e=>changeFilter("contacts",e.target.value)}><option value="">All</option><option value="none">No contacts</option><option value="some">Has contacts</option></select></label>
            <IndustryFilter options={data?.industries ?? industryOptions} values={industries}
              text={filters.industry} onText={value => changeFilter("industry", value)}
              onSelect={selectIndustries} />
            <label>
              Location
              <input
                placeholder="Mumbai, Bengaluru"
                value={filters.location}
                onChange={(e) => changeFilter("location", e.target.value)}
              />
            </label>
            <label>
              Assigned to
              <select disabled={!assignees.length} value={filters.assignedBy} onChange={e => changeFilter("assignedBy", e.target.value)}>
                <option value="">{assignees.length ? "All assignees" : data || owners ? "No assignees available" : error ? "Could not load assignees" : "Loading assignees�"}</option>
                {assignees.length > 0 && ["Active", "Inactive"].map(status => (
                  <optgroup key={status} label={status}>
                    {assignees.filter(user => (user.status ?? "Active") === status).map(user => (
                      <option key={user._id} value={user._id}>{user.name}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            {selectFilter("stage", stages)}
            {selectFilter("pocStage", [
              "New",
              "Contacted",
              "Busy",
              "No Answer",
              "Wrong Number",
            ])}
            {selectFilter("priority", ["High", "Normal", "Low"])}
            {selectFilter("hiring", Object.entries(hiringLabels).map(([value, label]) => ({value, label})))}
            {selectFilter("followup", [
              { value: "due", label: "Due today" },
              { value: "overdue", label: "Overdue" },
              { value: "upcoming", label: "Upcoming" },
              { value: "none", label: "No open follow-up" },
            ])}
            <label>
              Added from
              <input
                type="date"
                value={filters.from}
                max={filters.to || undefined}
                onChange={(e) => changeFilter("from", e.target.value)}
              />
            </label>
            <label>
              Added to
              <input
                type="date"
                value={filters.to}
                min={filters.from || undefined}
                onChange={(e) => changeFilter("to", e.target.value)}
              />
            </label>
          </div>
        )}
      </section>
      <nav className="cw-tabs" aria-label="Company categories">
        {directoryTabs.map(([key, label]) => (
          <button
            aria-current={tab === key ? "page" : undefined}
            className={tab === key ? "cw-active" : ""}
            key={key}
            onClick={() => changeTab(key)}
          >
            {label}
            <span>{counts[key === "all" ? "total" : key] || 0}</span>
          </button>
        ))}
      </nav>
      {error && (
        <div className="cw-error" role="alert">
          {error} <button onClick={refresh}>Retry directory</button>
        </div>
      )}
      <div className={`cw-content ${preview ? "cw-has-preview" : ""}`}>
        <section
          className="cw-results"
          aria-label="Company results"
          aria-busy={loading}
        >
          {selected.length > 0 && (
            <div className="cw-selection">
              <strong>
                {selected.length} compan{selected.length === 1 ? "y" : "ies"}{" "}
                selected
              </strong>
              {canManage && (
                <>
                  <button onClick={() => openBulk("assign")}>
                    Assign Executive
                  </button>
                  <button onClick={() => openBulk("priority")}>
                    Change Priority
                  </button>
                  <button onClick={() => openBulk("stage")}>
                    Change Stage
                  </button>
                </>
              )}
              <button
                disabled={exporting}
                onClick={() => void exportRows(true)}
              >
                Export Selected
              </button>
              <button className="cw-clear" onClick={() => setSelected([])}>
                Deselect all
              </button>
              <small>Maximum 200</small>
            </div>
          )}
          {loading && (
            <div className="cw-loading" role="status">
              Updating companies…
            </div>
          )}
          {view === "table" ? (
            <div className="cw-table-scroll">
              <table>
                <thead>
                  <tr>
                    <th className="cw-check">
                      <input
                        ref={selectRef}
                        type="checkbox"
                        aria-label="Select companies on this page"
                        disabled={loading}
                        checked={pageSelected}
                        onChange={togglePage}
                      />
                    </th>
                    {visible.map((key) => (
                      <th key={key}>
                        {key === "company" ? (
                          <button
                            onClick={() =>
                              setSort((v) =>
                                v === "nameAsc" ? "nameDesc" : "nameAsc",
                              )
                            }
                          >
                            {columns[key]} <ArrowDownUp size={13} />
                          </button>
                        ) : (
                          columns[key]
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {displayedRows.map((row) => (
                    <tr
                      key={row._id}
                      className={
                        preview?._id === row._id || selected.includes(row._id)
                          ? "cw-row-selected"
                          : ""
                      }
                    >
                      <td>{checkbox(row)}</td>
                      {visible.map((key) => (
                        <td key={key}>{cell(row, key)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="cw-cards">
              {displayedRows.map((row) => (
                <article
                  key={row._id}
                  className={
                    selected.includes(row._id) ? "cw-row-selected" : ""
                  }
                >
                  <div className="cw-card-heading">
                    {checkbox(row)}
                    {nameCell(row)}
                  </div>
                  {visible
                    .filter((key) => key !== "company")
                    .map((key) => (
                      <div className="cw-card-field" key={key}>
                        <span>{columns[key]}</span>
                        {cell(row, key)}
                      </div>
                    ))}
                  <button onClick={() => setPreview(row)}>
                    Quick preview <ArrowUpRight size={14} />
                  </button>
                </article>
              ))}
            </div>
          )}
          {!loading && !error && data?.total === 0 && (
            <div className="cw-empty">
              <Building2 size={30} />
              <h2>No companies found</h2>
              <p>Try a different search or clear the filters.</p>
              <button onClick={reset}>Reset filters</button>
            </div>
          )}
          <footer className="cw-pagination">
            <span>
              Showing {data?.total ? (data.page - 1) * data.limit + 1 : 0}–
              {data ? Math.min(data.page * data.limit, data.total) : 0} of{" "}
              {data?.total || 0} Companies{" "}
              <small>({data?.scopeTotal || 0} accounts in your scope)</small>
            </span>
            <label>
              Rows
              <select
                value={limit}
                onChange={(e) => {
                  setLimit(Number(e.target.value));
                  setPage(1);
                }}
              >
                {[10, 25, 50, 100].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label className="cw-sort">
              Sort
              <select
                value={sort}
                onChange={(e) => {
                  setSort(e.target.value);
                  setPage(1);
                }}
              >
                <option value="createdDesc">Recently added</option>
                <option value="nameAsc">Company A–Z</option>
                <option value="nameDesc">Company Z–A</option>
                <option value="activityDesc">Last activity</option>
                <option value="followupAsc">Next follow-up</option>
                <option value="priority">Priority</option>
              </select>
            </label>
            <div>
              <button
                aria-label="Previous page"
                disabled={loading || !data || data.page <= 1}
                onClick={() => setPage((data?.page || 1) - 1)}
              >
                <ChevronLeft size={16} />
              </button>
              <form
                className="cw-page-jump"
                key={`${data?.page}-${data?.totalPages}-${loading}`}
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!loading && data?.total) {
                    setPage(Number(new FormData(event.currentTarget).get("page")));
                  }
                }}
              >
                <label>
                  Page
                  <input
                    name="page"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={data?.totalPages || 1}
                    step={1}
                    required
                    defaultValue={data?.page || 1}
                    disabled={loading || !data?.total}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                  of {data?.totalPages || 1}
                </label>
                <button type="submit" disabled={loading || !data?.total}>Go</button>
              </form>
              <button
                aria-label="Next page"
                disabled={loading || !data || data.page >= data.totalPages}
                onClick={() => setPage((data?.page || 1) + 1)}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </footer>
        </section>
        {preview && (
          <CompanyPreview
            key={preview._id}
            row={data?.items.find((row) => row._id === preview._id) || preview}
            prefix={prefix}
            canManage={canManage}
            employees={data?.employees || []}
            onClose={() => setPreview(null)}
            onSaved={refresh}
          />
        )}
      </div>
      <div className="cw-footnote">
        <span>Jobs Territory CRM · Company relationships workspace</span>
        <span>
          {data
            ? `Updated ${displayTime(data.generatedAt)}`
            : "Loading records"}
        </span>
      </div>
      {columnDialog && (
        <TerritoryModal
          title="Visible company columns"
          onClose={() => setColumnDialog(false)}
        >
          <div className="cw-column-options">
            {(Object.entries(columns) as [Column, string][]).map(
              ([key, label]) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={visible.includes(key)}
                    disabled={key === "company"}
                    onChange={() =>
                      setVisible((old) =>
                        old.includes(key)
                          ? old.filter((value) => value !== key)
                          : [...old, key],
                      )
                    }
                  />
                  {label}
                </label>
              ),
            )}
          </div>
          <button className="cw-primary" onClick={() => setColumnDialog(false)}>
            Done
          </button>
        </TerritoryModal>
      )}
      {bulk && (
        <TerritoryModal
          title={
            bulk === "delete"
              ? "Delete selected companies"
              : bulk === "assign"
                ? "Assign an executive"
                : bulk === "priority"
                  ? "Change company priority"
                  : "Change company stage"
          }
          onClose={() => {
            if (!saving) setBulk(null);
          }}
        >
          <p>
            {selected.length} selected compan
            {selected.length === 1 ? "y" : "ies"} will be updated.
          </p>
          {bulk === "delete" ? (
            <p className="cw-danger">
              This permanently deletes the selected company records. This action
              cannot be undone.
            </p>
          ) : (
            <label className="cw-bulk-field">
              {bulk === "assign"
                ? "Active executive"
                : bulk === "priority"
                  ? "Priority"
                  : "Stage"}
              <select
                value={bulkValue}
                onChange={(e) => setBulkValue(e.target.value)}
              >
                <option value="">Select an option</option>
                {bulk === "assign"
                  ? (data?.employees || []).map((u) => (
                      <option key={u._id} value={u._id}>
                        {u.name}
                      </option>
                    ))
                  : (bulk === "priority"
                      ? ["High", "Normal", "Low"]
                      : stages
                    ).map((value) => <option key={value}>{value}</option>)}
              </select>
            </label>
          )}
          <button
            className="cw-primary"
            disabled={saving || (!bulkValue && bulk !== "delete")}
            onClick={() => void saveBulk()}
          >
            {saving
              ? "Saving…"
              : bulk === "delete"
                ? "Delete companies"
                : "Save changes"}
          </button>
        </TerritoryModal>
      )}
      {modal === "add" && (
        <LeadModal
          isOpen
          leadId={null}
          initialMode="create"
          onClose={() => setModal(null)}
          onUpdate={refresh}
        />
      )}
      {modal === "import" && (
        <BulkUploadLeadModal
          isOpen
          onClose={() => setModal(null)}
          onUploadSuccess={refresh}
        />
      )}
      {modal === "pipeline" && (
        <PipelineModal
          isOpen
          onClose={() => setModal(null)}
          onUpdate={refresh}
        />
      )}
    </div>
  );
}
