export interface CompanyRow {
  _id: string;
    tags?: string[];
  name: string;
  website: string;
  industry: string;
  location: string;
  size: string;
  stage: string;
  priority: string;
  ownerIds: string[];
  owner: string;
  assignedBy: string;
  hiring: import("../company/hiring").HiringStatus;
  hiringReport?: import("../company/hiring").HiringReport;
  openPositions: number;
  contactCount: number;
  primary: null | {
    _id: string;
    name: string;
    designation: string;
    phone: string;
    email: string;
    linkedin: string;
  };
  pending: number;
  overdue: number;
  dueToday: number;
  nextDue: string | null;
  nextAction: string;
  lastActivity: string | null;
  createdAt: string | null;
  stageSince: string | null;
  stalled: boolean;
}
export interface DirectoryData {
  items: CompanyRow[];
  total: number;
  scopeTotal: number;
  page: number;
  totalPages: number;
  limit: number;
  counts: Record<string, number>;
  industries: string[];
  assignees: { _id: string; name: string; role: string; status: "Active" | "Inactive" }[];
  employees: { _id: string; name: string }[];
  generatedAt: string;
}
export const stages = [
  "New",
  "Contacted",
  "Proposal Sent",
  "Negotiation",
  "Won",
  "Lost",
  "Onboarded",
  "No vendor",
  "Future Reference",
];
export const directoryTabs = [
  ["all", "All Companies"],
  ["mine", "My Companies"],
  ["new", "New Prospects"],
  ["contacted", "Contacted"],
  ["hiring", "Active Hiring"],
  ["due", "Follow-up Due"],
  ["overdue", "Overdue"],
  ["proposal", "Proposal Sent"],
  ["negotiation", "Negotiation"],
  ["onboarded", "Onboarded"],
  ["stalled", "Stalled"],
] as const;
export const columns = {
  company: "Company & domain",
  industry: "Industry",
  hiring: "Hiring status",
  stage: "Lifecycle stage",
  contact: "Decision-maker / contact",
  owner: "Assigned owner",
  followup: "Next follow-up",
  location: "Location",
  priority: "Priority",
  activity: "Last activity",
  contacts: "Contacts",
  created: "Added date",
};
export type Column = keyof typeof columns;
export const defaultColumns: Column[] = [
  "company",
  "industry",
  "hiring",
  "stage",
  "contact",
];
export const emptyFilters = {
  tag: "", contacts: "",
  industry: "",
  location: "",
  assignedBy: "",
  stage: "",
  pocStage: "",
  priority: "",
  hiring: "",
  followup: "",
  from: "",
  to: "",
};
export const filterLabels: Record<keyof typeof emptyFilters, string> = {
  industry: "Industry",
  location: "Location",
  assignedBy: "Assigned to", tag:"Tag",contacts:"Contacts",
  stage: "Stage",
  pocStage: "Contact stage",
  priority: "Priority",
  hiring: "Hiring",
  followup: "Follow-up",
  from: "Added from",
  to: "Added to",
};
