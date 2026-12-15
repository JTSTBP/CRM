import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  Building2,
  CalendarClock,
  FileText,
  PanelRight,
  Plus,
  X,
} from "lucide-react";
import { workspaceApi, displayTime } from "../bd/workspaceApi";
import { initials, webLink } from "../contacts/contactTypes";
import type { CompanyWorkspace } from "../company/companyTypes";
import CompanyDialog, { type CompanyAction } from "../company/CompanyDialog";
import TaskModal from "../modals/TaskModal";
import ManagerActionDialog from "../manager/ManagerActionDialog";
import MobileCallLink from "../phone/MobileCallLink";
import LogContactActivity from "../company/LogContactActivity";
import type { CompanyRow, DirectoryData } from "./directoryTypes";

export default function CompanyPreview({
  row,
  prefix,
  canManage,
  employees,
  onClose,
  onSaved,
}: {
  row: CompanyRow;
  prefix: string;
  canManage: boolean;
  employees: DirectoryData["employees"];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [result, setResult] = useState<CompanyWorkspace | null>(null),
    [error, setError] = useState(""),
    [revision, setRevision] = useState(0);
  const [action, setAction] = useState<CompanyAction | null>(null),
    [task, setTask] = useState(false),
    [call, setCall] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    workspaceApi<CompanyWorkspace>(
      `/company/${row._id}`,
      "GET",
      undefined,
      abort.signal,
    )
      .then(setResult)
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message);
      });
    return () => abort.abort();
  }, [row._id, revision]);
  const refresh = async () => {
    setAction(null);
    setTask(false);
    setResult(null);
    setError("");
    setRevision((v) => v + 1);
    onSaved();
  };
  const person = row.primary,
    active =
      result?.mandates.filter((m) => ["Open", "Sourcing"].includes(m.status)) ||
      [];
  const proposal = result?.drafts[0],
    url = webLink(row.website);
  return (
    <aside className="cw-preview" aria-label="Company quick preview">
      <div className="cw-preview-title">
        <h2>
          <PanelRight size={19} /> Company Quick Preview
        </h2>
        <button onClick={onClose} aria-label="Close company preview">
          <X size={19} />
        </button>
      </div>
      <div className="cw-preview-body">
        <div className="cw-preview-identity">
          <span className="cw-avatar">{initials(row.name)}</span>
          <div>
            <h3>{row.name}</h3>
            {url && (
              <a href={url} target="_blank" rel="noreferrer">
                {row.website} <ArrowUpRight size={12} />
              </a>
            )}
            <p>{row.location || "Location not recorded"}</p>
          </div>
          <span
            className={`cw-badge ${row.priority === "High" ? "cw-red" : ""}`}
          >
            {row.priority}
          </span>
        </div>
        <div className="cw-stage-summary">
          <span>
            Current stage<strong>{row.stage}</strong>
          </span>
          <span>
            Account owner<strong>{row.owner}</strong>
          </span>
        </div>
        <section>
          <div className="cw-section-label">
            KEY CONTACT{" "}
            <Link to={`${prefix}/leads/${row._id}?tab=contacts`}>
              View all {row.contactCount} contacts
            </Link>
          </div>
          <div className="cw-preview-box">
            {person ? (
              <>
                <Link
                  className="cw-contact-name"
                  to={`${prefix}/contacts/${person._id}`}
                >
                  {person.name}
                </Link>
                <p>{person.designation || "Designation not recorded"}</p>
                <div className="cw-contact-links">
                  {person.email && (
                    <a href={`mailto:${person.email}`}>{person.email}</a>
                  )}
                  {person.phone && (
                    <MobileCallLink
                      leadId={row._id}
                      pocId={person._id}
                      phone={person.phone}
                      onDial={() => setCall(true)}
                    />
                  )}
                </div>
              </>
            ) : (
              <p>No approved contacts yet.</p>
            )}
            <div className="cw-divider">
              Last touchpoint{" "}
              <strong>
                {result?.stats.lastTouch
                  ? `${result.stats.lastTouch.label} · ${displayTime(result.stats.lastTouch.at)}`
                  : "Not recorded"}
              </strong>
            </div>
          </div>
        </section>
        {error ? (
          <div className="cw-error" role="alert">
            {error}
            <button
              onClick={() => {
                setError("");
                setRevision((v) => v + 1);
              }}
            >
              Retry preview
            </button>
          </div>
        ) : !result ? (
          <p role="status">Loading company records…</p>
        ) : (
          <>
            <section>
              <div className="cw-section-label">
                HIRING NEEDS & MANDATES{" "}
                <Link to={`${prefix}/leads/${row._id}?tab=hiring`}>
                  {row.openPositions} OPEN ROLES
                </Link>
              </div>
              <div className="cw-preview-box">
                {row.hiringReport?.status === "active" && (
                  <div className="cw-mandate">
                    <span>{row.hiringReport.role} · {row.hiringReport.location}
                      <small>{row.hiringReport.source} · Verified {row.hiringReport.verifiedAt}</small>
                    </span>
                    <span className="cw-badge">{row.hiringReport.vacancies} reported</span>
                  </div>
                )}
                {active.length ? (
                  active.map((m) => (
                    <div className="cw-mandate" key={m._id}>
                      <span>
                        {m.title}
                        <small>
                          {m.sourcingSlaDays
                            ? `${m.sourcingSlaDays} working days SLA`
                            : m.status}
                        </small>
                      </span>
                      <span className="cw-badge">
                        {Math.max(0, m.positions - m.filled)} vacancies
                      </span>
                    </div>
                  ))
                ) : (
                  <p>No active mandates recorded.</p>
                )}
              </div>
            </section>
            <section>
              <div className="cw-section-label">COMMERCIAL FRAMEWORK</div>
              <Link
                className="cw-preview-box cw-proposal"
                to={`${prefix}/leads/${row._id}?tab=proposals`}
              >
                <FileText size={20} />
                <span>
                  {proposal?.title || "No proposal recorded"}
                  <small>
                    {proposal
                      ? `${proposal.status} · ${proposal.reference || "Reference not recorded"}`
                      : "Open proposals & scope"}
                  </small>
                </span>
                <ArrowUpRight size={17} />
              </Link>
            </section>
          </>
        )}
        <section className={`cw-next ${row.overdue ? "cw-next-overdue" : ""}`}>
          <h4>
            <CalendarClock size={16} /> NEXT SCHEDULED ACTION
          </h4>
          <strong>{row.nextAction || "No follow-up scheduled"}</strong>
          <p>
            {row.nextDue
              ? displayTime(row.nextDue)
              : "Add a task to plan the next touchpoint."}
          </p>
          {row.overdue > 0 && (
            <small>
              {row.overdue} overdue follow-up{row.overdue > 1 ? "s" : ""}
            </small>
          )}
        </section>
      </div>
      <footer>
        <Link className="cw-primary cw-full" to={`${prefix}/leads/${row._id}`}>
          <Building2 size={17} /> Open Full 360° Workspace
        </Link>
        <div className="cw-actions">
          <button onClick={() => setTask(true)}>
            <Plus size={15} /> Add Task
          </button>
          <button
            disabled={!result}
            onClick={() => setAction({ kind: "mandate" })}
          >
            <FileText size={15} /> Add Requisition
          </button>
        </div>
      </footer>
      {action && result && (
        <CompanyDialog
          data={result}
          action={action}
          onClose={() => setAction(null)}
          onSaved={refresh}
        />
      )}
      {task &&
        (canManage ? (
          <ManagerActionDialog
            action={{ kind: "task", leadId: row._id }}
            data={{
              employees,
              companies: [
                { _id: row._id, name: row.name, ownerIds: row.ownerIds },
              ],
            }}
            onClose={() => setTask(false)}
            onSaved={() => void refresh()}
          />
        ) : (
          <TaskModal
            isOpen
            leadId={row._id}
            onClose={() => setTask(false)}
            onSuccess={() => void refresh()}
          />
        ))}
      {call && person && (
        <LogContactActivity
          leadId={row._id}
          pocId={person._id}
          onClose={() => setCall(false)}
          onSaved={() => {
            setCall(false);
            void refresh();
          }}
        />
      )}
    </aside>
  );
}
