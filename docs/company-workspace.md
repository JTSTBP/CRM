# Company 360 workspace

## Companies directory

The Company Details list at `/:role/leads` uses the supplied Companies Workspace design while retaining the existing sidebar and navigation. `GET /api/bd-workspace/companies` checks the current active user's role and limits records, aggregates and exports to their company scope. Search includes approved contacts only. The response contains a paginated table/card dataset, filter options and counts before the category tab is applied.

The directory supports industry, comma-separated location, active assignee, lifecycle/contact stage, priority, hiring, follow-up and inclusive IST added-date filters; category tabs; sorting; column selection; up to 200 selected records; and filtered/selected CSV or Excel exports. CSV formula prefixes are escaped; Excel values remain text. Exports require narrowing filters above 10,000 rows.

Active hiring uses recorded Open/Sourcing mandates and subtracts filled positions. Legacy hiring information without a mandate is labelled planned. Stalled accounts require a recorded Contacted transition older than 48 hours. Unknown dates and activity remain unrecorded. The quick preview shows approved contacts, hiring mandates, proposal scope, recorded last touch and the next open task, with existing task and requisition forms. Contact names open that person's contact workspace. Phone dialing retains the mobile-only logging policy.

Admin/Manager bulk actions support one active team executive, priority and stage changes. Stage updates create transition history; Proposal Sent retains the automatic, deduplicated proposal-counting transaction. BD executives can select/export their scoped companies but cannot use managerial bulk updates. Existing create, import and pipeline dialogs remain available.

Verification: `companyDirectory.integration.test.js` covers role scope, pending-contact exclusion, combined filters, summaries, pagination, exports, active team assignment, scoped priority changes and stage audit history. Browser checks use an isolated disposable database.

The company detail screen follows the supplied company reference with Hanken Grotesk typography, blue actions, pale account panels, journey stages, six account metrics, and a main/account-intelligence layout. Existing navigation and sidebars are unchanged. List view actions and legacy `?openLead=` links open `/:role/leads/:id`. Create and edit company forms retain their existing behavior.

## Functional sections

- Overview uses recorded stage changes, tasks, communication, business events and mandate counts. Unknown stage dates, location, SLAs and verification details remain unknown. No benchmark, delivery/read receipt, or outreach deadline is inferred from the sample design.
- Contacts supports contact creation, existing approval/rejection workflows, primary-contact selection, decision-maker flags, and links to the contact communication workspace. Only one primary contact is saved per company.
- Hiring keeps legacy company hiring summaries and adds structured mandates with owner, location, priority, status, positions, submissions, interviews, placements, target date and optional sourcing SLA. Counts are manually entered from confirmed recruitment activity. Remaining openings exclude filled positions. Revisions prevent stale overwrites.
- Proposal scopes support draft creation/editing, recipient selection, internal review submission, approval/rejection reasons, and confirmed dispatch linking. Drafts and internal approvals never count toward sent-proposal targets. Only the assigned manager or an admin can review. Dispatch must match a confirmed business event with the same company, owner and reference. Existing email composition and business-outcome confirmation remain separate explicit actions. Review requests and decisions create in-app notifications.
- Follow-ups use scoped company tasks and the existing completion endpoint. Client activation uses the existing agreement/handover-confirmed business workflow.
- Notes and documents save company notes and HTTP(S) links to existing documents. Binary file storage and external document-sharing permissions are not managed by this feature.
- The activity timeline combines company changes, approved scope history, communication, calls, business outcomes and notes, with search, type filters and pagination. Company-level governance events are shared with users authorized for the company. Individual communication retains its owner/team scope.

## Persistence and deployment

Optional `Lead.companyProfile` fields hold company intelligence and account governance. Optional contact flags identify decision makers and the primary contact. New `Mandate` and `CompanyProposal` collections use indexed company IDs. Startup initializes their indexes. Existing company records require no backfill. Legacy requirement descriptions are not automatically converted into detailed mandates.

Company endpoints are mounted under `/api/bd-workspace`:

- `GET /company/:leadId` and `/company/:leadId/timeline`
- `POST /company/:leadId/profile`, `/stage`, `/note`, `/mandates`, `/proposals`
- `PATCH /company/:leadId/contact/:pocId`, `/mandates/:id`, `/proposals/:id`

Writes validate the current database role/status, company access, request identifier, field ranges and workflow state. Retried requests are idempotent and audited. Mandates and proposals use revisions. Company task creation validates parent-company access.

## Verification

`Backend/tests/companyWorkspace.integration.test.js` uses a random isolated `crm_company_test_*` database. It covers isolation, field validation, mandate progress/replay/stale writes, stakeholder roles, company tasks, stage evidence, note links, draft targets, review permissions, notifications, confirmed dispatch and timeline scope/filtering. Cleanup is guarded to that test database. Frontend verification uses the production TypeScript/Vite build and browser checks against isolated preview records.


## Contacts and decision makers

The Contacts tab follows the stakeholder reference without changing app sidebars. Explicit stakeholder tiers (Executive Sponsor, Primary Buyer, Hiring & Operations, Unmapped), account-role labels and relationship notes persist on company contacts through the scoped role endpoint. Existing contacts stay unmapped until a user assigns a tier. Primary-contact and decision-maker flags keep their existing meaning.

Cards and table views share name/role/email/phone search, tier and decision-maker filters, sorting, and filtered CSV export. CSV values are quoted and leading formula characters escaped. Per-contact call, email, WhatsApp, workspace and scheduling actions retain the contact ID. Contact-linked tasks appear in the scheduled touchpoints panel and contact history. Pending and rejected alternatives remain available below the workspace.

Penetration counts a connected call or accepted LinkedIn connection and states that rule on screen. Email availability means an address is recorded, not verified. Scheduled-call counts cover the next seven days. Delivery/read receipts, email opens, response times and benchmarks are not invented.
