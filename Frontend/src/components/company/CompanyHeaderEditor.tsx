import { useEffect, useState, type FormEvent } from "react";
import { hiringLabels, type HiringStatus, type HiringReport } from "./hiring";
import toast from "react-hot-toast";
import { displayTime, workspaceApi } from "../bd/workspaceApi";
import type { CompanyUser, CompanyWorkspace } from "./companyTypes";

export default function CompanyHeaderEditor({
  company, owners, managers, canAssign, onCancel, onSaved, hasMandate, focusHiring,
}: {
  company: CompanyWorkspace["company"];
  owners: CompanyUser[];
  managers: string;
  canAssign: boolean;
  hasMandate: boolean;
  focusHiring: boolean;
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const report = company.hiringReport;
  const [status, setStatus] = useState<HiringStatus | "">(report?.status ?? "");
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(new Date());
  const [options, setOptions] = useState<CompanyUser[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const path = "/company/" + company._id;
  const assign = canAssign && owners.length <= 1;
  useEffect(() => {
    if (!assign) return;
    const controller = new AbortController();
    workspaceApi<CompanyUser[]>(path + "/assignees", "GET", undefined, controller.signal)
      .then(setOptions).catch(() => {
        if (!controller.signal.aborted) toast.error("Could not load assignees.");
      });
    return () => controller.abort();
  }, [assign, path]);

  const [initial] = useState(() => ({
    company_name: company.company_name || "",
    website_url: company.website_url || "",
    linkedin_link: company.linkedin_link || "",
    industry_name: company.industry_name || "",
    company_size: company.company_size || "",
    headquarters: company.companyProfile?.headquarters || "",
    company_email: company.company_email || "",
    lead_source: company.lead_source || "",
    priority: company.companyProfile?.priority || "Normal",
    assignee: owners[0]?._id || "",
  }));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    const changes: Record<string, unknown> = {};
    if (status) {
      const update = status === "active" ? {
        status,
        role: String(values.get("role")).trim(),
        vacancies: Number(values.get("vacancies")),
        location: String(values.get("location")).trim(),
        source: String(values.get("source")).trim(),
        verifiedAt: String(values.get("verifiedAt")),
      } : { status };
      if (Object.entries(update).some(([key, value]) => report?.[key as keyof HiringReport] !== value))
        changes.hiringReport = update;
    }
    for (const [key, value] of Object.entries(initial)) {
      if (values.has(key) && values.get(key) !== value)
        changes[key] = String(values.get(key)).trim();
    }
    if (!Object.keys(changes).length) return onCancel();
    setBusy(true);
    setError("");
    try {
      const result = await workspaceApi<{ message: string }>(path + "/details", "POST", {
        ...changes, requestId: crypto.randomUUID(),
      });
      if (!result?.message) throw new Error("Save could not be confirmed. Refresh the company.");
      toast.success(result.message);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save company.");
      setBusy(false);
    }
  }
  return (
    <form className="co-hero-main co-inline-editor" onSubmit={submit}>
      <fieldset disabled={busy}>
        {([
          ["company_name", "Company name"], ["website_url", "Website"], ["linkedin_link", "LinkedIn"],
          ["industry_name", "Industry"], ["company_size", "Company size"], ["headquarters", "Headquarters"],
          ["company_email", "Company email"], ["lead_source", "Lead source"],
        ] as const).map(([name, label]) => (
          <label key={name}>{label}
            <input name={name} defaultValue={initial[name]} required={name === "company_name"} />
          </label>
        ))}
        <label>Priority
          <select name="priority" defaultValue={initial.priority}>
            {["Low", "Normal", "High"].map(level => <option key={level}>{level}</option>)}
          </select>
        </label>
        <label>Hiring status
          <select autoFocus={focusHiring} value={status} onChange={event => setStatus(event.target.value as HiringStatus)}>
            {!report && <option value="">Automatic</option>}
            {Object.entries(hiringLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>Assigned to
          {assign && options.length ? (
            <select name="assignee" defaultValue={initial.assignee}>
              {!options.some(o => o._id === initial.assignee) &&
                <option disabled value={initial.assignee}>{owners[0]?.name || "Unassigned"}</option>}
              {options.map(o => <option key={o._id} value={o._id}>{o.name}</option>)}
            </select>
          ) : <strong>{owners.map(o => o.name).join(", ") || "Unassigned"}</strong>}
        </label>
      </fieldset>
      {status === "active" && (
        <fieldset disabled={busy} className="co-hiring-fields">
          <legend>Active hiring details</legend>
          <label>Role<input name="role" required maxLength={300} defaultValue={report?.role} /></label>
          <label>Vacancies<input name="vacancies" type="number" required min={1} max={1000000} defaultValue={report?.vacancies} /></label>
          <label>Hiring location<input name="location" required maxLength={300} defaultValue={report?.location} /></label>
          <label>Information source<input name="source" required maxLength={300} placeholder="HR call, LinkedIn, careers page" defaultValue={report?.source} /></label>
          <label>Last verified (IST)<input name="verifiedAt" type="date" required max={today} defaultValue={report?.verifiedAt ?? today} /></label>
        </fieldset>
      )}
      {hasMandate && <p>Open or sourcing mandates keep this company in Active Hiring and determine the vacancy count.</p>}
      {report?.status === "active" && status !== "active" && <p>Saving this status will clear the reported hiring details.</p>}
      <p>Current manager: {managers || "Not recorded"} · Created: {displayTime(company.createdAt)} · Last updated: {displayTime(company.updatedAt)}</p>
      {error && <div role="alert">{error}</div>}
      <div className="co-actions">
        <button type="submit" className="co-button co-primary" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
        <button type="button" className="co-button" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
