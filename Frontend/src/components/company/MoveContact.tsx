import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { workspaceApi } from "../bd/workspaceApi";
import type { CompanyWorkspace } from "./companyTypes";

type Target = { _id: string; company_name: string; website_url?: string; industry_name?: string };

export default function MoveContact({ company, person, prefix, onClose }: {
  company: CompanyWorkspace["company"];
  person: CompanyWorkspace["contacts"][number];
  prefix: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const navigate = useNavigate();
  const path = "/company/" + company._id;
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Target[] | null>(null);
  const [selected, setSelected] = useState<Target>();
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [requestId] = useState(() => crypto.randomUUID());
  const searching = !creating && !selected;

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  useEffect(() => {
    if (!searching || !query.trim()) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const matches = await workspaceApi<Target[]>(
          path + "/move-targets?q=" + encodeURIComponent(query.trim()), "GET", undefined, controller.signal,
        );
        if (!controller.signal.aborted) setResults(matches);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Search failed.");
      }
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, searching, path]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (searching || saving) return;
    const newCompany = creating ? Object.fromEntries(new FormData(e.currentTarget)) : undefined;
    setSaving(true);
    setError("");
    try {
      const result = await workspaceApi<{ destinationId: string; name: string }>(
        path + "/move-contact", "POST",
        { requestId, pocId: person._id, destinationId: selected?._id, newCompany },
      );
      if (!result?.destinationId) throw new Error("Move could not be confirmed. Refresh the company.");
      toast.success("Contact moved to " + result.name);
      onClose();
      navigate(prefix + "/leads/" + result.destinationId + "?tab=contacts");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not move this contact.");
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} className="co-dialog" aria-labelledby="move-title"
      onCancel={e => { e.preventDefault(); if (!saving) onClose(); }}>
      <h2 id="move-title">{creating ? "Create company and move contact" : "Move to another company"}</h2>
      <p className="mt-2 text-sm"><strong>{person.name || person.email || person.phone}</strong> · From {company.company_name}</p>
      <form onSubmit={submit} className="co-form">
        {searching ? <>
          <label className="co-full">Find a company
            <input placeholder="Search by company name or domain" maxLength={150} value={query}
              onChange={e => { setQuery(e.target.value); setResults(null); setError(""); }} />
          </label>
          <div className="co-full grid gap-2 text-sm" aria-live="polite">
            {query.trim() && !results && !error && "Searching…"}
            {results?.length === 0 && "No matching company found in your accessible companies."}
            {results?.map(item => (
              <button type="button" key={item._id} className="rounded-lg border border-blue-100 p-3 text-left hover:bg-blue-50"
                onClick={() => setSelected(item)}>
                <strong>{item.company_name}</strong>
                <span className="block text-xs text-slate-500">{[item.website_url, item.industry_name].filter(Boolean).join(" · ")}</span>
              </button>
            ))}
            {results?.length === 25 && "Showing the first 25 matches. Type more to narrow the results."}
            {results && <button type="button" className="co-button" onClick={() => setCreating(true)}>+ Create new company</button>}
          </div>
        </> : <>
          {creating ? <>
            <label>Company name<input name="company_name" required maxLength={300} defaultValue={query.trim()} /></label>
            <label>Website<input name="website_url" placeholder="example.com" required maxLength={300} /></label>
            <label>Industry<input name="industry_name" maxLength={300} /></label>
            <label>Company size<input name="company_size" maxLength={300} /></label>
            <p className="co-full text-sm">The new company will be assigned to you.</p>
          </> : <p className="co-full rounded-lg bg-blue-50 p-3 text-sm">Move to <strong>{selected?.company_name}</strong> · {selected?.website_url}</p>}
          <p className="co-full text-sm text-slate-600">Contact details will move. The stakeholder role and contact stage will reset. Notes, previous activity and tasks stay with {company.company_name}. Open tasks will become company tasks.</p>
        </>}
        {error && <div className="co-full text-sm text-red-700" role="alert">{error}</div>}
        <div className="co-full co-actions">
          <button type="button" className="co-button" disabled={saving} onClick={onClose}>Cancel</button>
          {!searching && <>
            <button type="button" className="co-button" disabled={saving}
              onClick={() => { setSelected(undefined); setCreating(false); setError(""); setResults(null); }}>Back to search</button>
            <button className="co-button co-primary" disabled={saving}>
              {saving ? "Moving…" : creating ? "Create company and move" : "Confirm move"}
            </button>
          </>}
        </div>
      </form>
    </dialog>
  );
}
