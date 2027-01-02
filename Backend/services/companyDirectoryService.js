const mongoose = require("mongoose"),
  Lead = require("../models/Lead"),
  User = require("../models/User"),
  Task = require("../models/Task"),
  Mandate = require("../models/Mandate"),
  Call = require("../models/CallActivity"),
  Activity = require("../models/LeadActivity"),
  { ContactState, Event, BusinessEvent } = require("../models/BDMonitoring");
const service = require("./bdMonitoringService"),
  rules = require("./bdMonitoringRules"),
  normalize = require("./normalizeCompanyArrays");
const { labels, summarize } = require("./companyHiring");
const stages = [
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
const tabs = [
  "all",
  "mine",
  "new",
  "contacted",
  "hiring",
  "due",
  "overdue",
  "proposal",
  "negotiation",
  "onboarded",
  "stalled",
  "won",
  "lost",
];
const id = (value) => (value ? String(value._id || value) : "");
const stamp = (value) =>
  Number.isFinite(+new Date(value)) ? +new Date(value) : 0;
function check(value, choices, label) {
  if (value && !choices.includes(value))
    service.fail(`Choose a valid ${label}.`);
}
async function directory(access, query) {
  check(query.tab, tabs, "company tab");
  check(
    query.sort,
    [
      "nameAsc",
      "nameDesc",
      "createdDesc",
      "activityDesc",
      "followupAsc",
      "priority",
    ],
    "sort order",
  );
  check(query.stage, stages, "company stage");
  check(query.hiring, Object.keys(labels), "hiring status");
  check(query.priority, ["High", "Normal", "Low"], "priority");
  check(
    query.followup,
    ["due", "overdue", "upcoming", "none"],
    "follow-up filter",
  );
  for (const key of ["from", "to"])
    if (query[key] && !rules.validDay(query[key]))
      service.fail("Choose valid added dates.");
  if (query.from && query.to && query.from > query.to)
    service.fail("Added From must be before Added To.");
  const now = new Date(),
    start = rules.dayStart(rules.dayKey(now)),
    end = new Date(+start + rules.DAY),
    scope = service.leadQuery(access);
  const leads = (
    await Lead.find({ ...scope, status: { $nin: ["incomplete", "rejected"] } })
      .select(
        "tags company_name company_email website_url industry_name company_size stage hiringReport companyProfile assignedBy assignedTo createdBy points_of_contact createdAt created_at no_of_positions hiring_needs bdPlanning",
      )
      .lean()
  ).map(normalize);
  const leadIds = leads.map((lead) => lead._id),
    ownerIds = [
      ...new Set(
        leads
          .flatMap((lead) =>
            [lead.assignedBy, lead.createdBy, ...lead.assignedTo].map(id),
          )
          .filter(Boolean),
      ),
    ];
  const [
    users,
    tasks,
    mandates,
    calls,
    states,
    transitions,
    activities,
    events,
    business,
  ] = await Promise.all([
    User.find({
      $or: [
        { _id: { $in: ownerIds } },
        {
          ...service.ownerQuery(access, "_id"),
          status: "Active",
          role: { $in: ["Manager", "BD Executive"] },
        },
      ],
    })
      .select("name status role")
      .sort({ name: 1 })
      .lean(),
    Task.aggregate([
      {
        $match: {
          ...service.ownerQuery(access, "user_id"),
          lead_id: { $in: leadIds },
          completed: false,
          monitoringDisposition: { $nin: ["Superseded", "Resolved"] },
        },
      },
      { $sort: { due_date: 1, _id: 1 } },
      {
        $group: {
          _id: "$lead_id",
          pending: { $sum: 1 },
          overdue: { $sum: { $cond: [{ $lt: ["$due_date", now] }, 1, 0] } },
          dueToday: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $gte: ["$due_date", start] },
                    { $lt: ["$due_date", end] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          upcoming: { $sum: { $cond: [{ $gte: ["$due_date", now] }, 1, 0] } },
          dueAt: { $first: "$due_date" },
          title: { $first: "$title" },
        },
      },
    ]),
    Mandate.aggregate([
      { $match: { ...service.ownerQuery(access), leadId: { $in: leadIds } } },
      {
        $group: {
          _id: "$leadId",
          count: { $sum: { $cond: [{ $eq: ["$status", "Discussion"] }, 0, 1] } },
          active: {
            $sum: {
              $cond: [{ $in: ["$status", ["Open", "Sourcing"]] }, 1, 0],
            },
          },
          positions: {
            $sum: {
              $cond: [
                { $in: ["$status", ["Open", "Sourcing"]] },
                {
                  $max: [
                    0,
                    {
                      $subtract: ["$positions", { $ifNull: ["$filled", 0] }],
                    },
                  ],
                },
                0,
              ],
            },
          },
        },
      },
    ]),
    Call.aggregate([
      {
        $match: {
          ...service.ownerQuery(access, "userId"),
          leadId: { $in: leadIds },
        },
      },
      { $group: { _id: "$leadId", at: { $max: "$timestamp" } } },
    ]),
    ContactState.aggregate([
      { $match: { ...service.ownerQuery(access), leadId: { $in: leadIds } } },
      { $group: { _id: "$leadId", at: { $max: "$lastActivityAt" } } },
    ]),
    Activity.aggregate([
      { $match: { leadId: { $in: leadIds }, type: "Stage Changed" } },
      { $sort: { timestamp: -1, _id: -1 } },
      {
        $group: {
          _id: "$leadId",
          at: { $first: "$timestamp" },
          stage: { $first: "$metadata.to" },
        },
      },
    ]),
    Activity.aggregate([
      { $match: { leadId: { $in: leadIds } } },
      { $group: { _id: "$leadId", at: { $max: "$timestamp" } } },
    ]),
    Event.aggregate([
      {
        $match: {
          ...service.ownerQuery(access),
          leadId: { $in: leadIds },
          kind: { $ne: "submission" },
        },
      },
      { $group: { _id: "$leadId", at: { $max: "$createdAt" } } },
    ]),
    BusinessEvent.aggregate([
      { $match: { ...service.ownerQuery(access), leadId: { $in: leadIds } } },
      { $group: { _id: "$leadId", at: { $max: "$sentAt" } } },
    ]),
  ]);
  const people = new Map(users.map((user) => [id(user), user])),
    map = (rows) => new Map(rows.map((row) => [id(row), row])),
    taskMap = map(tasks),
    mandateMap = map(mandates),
    callMap = map(calls),
    stateMap = map(states),
    stageMap = map(transitions),
    activityMap = map(activities),
    eventMap = map(events),
    businessMap = map(business);
  const assignees = users.filter(
    (user) =>
      user.status === "Active" &&
      ["Manager", "BD Executive"].includes(user.role) &&
      (access.role === "Admin" ||
        access.ids.some((value) => id(value) === id(user))),
  );
  if (
    query.assignedBy &&
    !assignees.some((person) => id(person) === query.assignedBy)
  )
    service.fail("Assignee is outside your active team.", 403);
  const allRows = leads.map((lead) => {
    const key = id(lead),
      pocs = lead.points_of_contact.filter(
        (person) => !["pending", "rejected"].includes(person.approvalStatus),
      ),
      person =
        pocs.find((person) => person.primaryContact) ||
        pocs.find((person) => person.decisionMaker) ||
        pocs[0],
      hiring = mandateMap.get(key),
      followup = taskMap.get(key),
      transition = stageMap.get(key),
      last = Math.max(
        stamp(callMap.get(key)?.at),
        stamp(stateMap.get(key)?.at),
        stamp(activityMap.get(key)?.at),
        stamp(eventMap.get(key)?.at),
        stamp(businessMap.get(key)?.at),
      ),
      created = stamp(lead.createdAt || lead.created_at),
      since =
        transition?.stage === lead.stage
          ? stamp(transition.at)
          : lead.stage === "New"
            ? created
            : 0,
      owners = [
        ...new Set(
          [lead.assignedBy, ...lead.assignedTo, lead.createdBy]
            .map(id)
            .filter(Boolean),
        ),
      ];
    return {
      _id: key, tags: lead.tags || [],
      name: lead.company_name || "Unnamed company",
      website: lead.website_url || "",
      industry: lead.industry_name || "",
      location: lead.companyProfile?.headquarters || "",
      size: lead.company_size || "",
      stage: lead.stage || "New",
      priority: lead.companyProfile?.priority || "Normal",
      ownerIds: owners,
      owner:
        people.get(id(lead.assignedBy))?.name ||
        lead.assignedTo
          .map((value) => people.get(id(value))?.name)
          .filter(Boolean)
          .join(", ") ||
        "Unassigned",
      assignedBy: id(lead.assignedBy),
      ...summarize(lead, hiring),
      hiringReport: lead.hiringReport,
      contactCount: pocs.length,
      primary: person
        ? {
            _id: id(person),
            name: person.name || "Unnamed contact",
            designation: person.designation || "",
            phone: String(person.phone || ""),
            email: person.email || "",
            linkedin: person.linkedin_url || "",
          }
        : null,
      pending: followup?.pending || 0,
      overdue: followup?.overdue || 0,
      dueToday: followup?.dueToday || 0,
      upcoming: followup?.upcoming || 0,
      nextDue: followup?.dueAt || null,
      nextAction: followup?.title || "",
      lastActivity: last ? new Date(last) : null,
      createdAt: created ? new Date(created) : null,
      stageSince: since ? new Date(since) : null,
      stalled:
        lead.stage === "Contacted" && since > 0 && +now - since > 48 * 3600000,
      mine: owners.includes(access.id),
      _search: [ ...(lead.tags || []),
        lead.company_name,
        lead.website_url,
        lead.company_email,
        lead.industry_name,
        lead.companyProfile?.headquarters,
        ...pocs.flatMap((person) => [person.name, person.email, person.phone]),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase(),
      _pocStages: pocs.map((person) => person.stage || "New"),
    };
  });
  const search = service.text(query.search).toLowerCase(),
    industry = service.text(query.industry).toLowerCase(),
    locations = service
      .text(query.location)
      .toLowerCase()
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
  const exactIndustries = new Set([].concat(query.industryExact || [])
    .map(value => service.text(value).toLowerCase()).filter(Boolean));
  const filtered = allRows.filter(
    (row) =>
      (!search || row._search.includes(search)) &&
      (!query.contacts || (query.contacts==="none" ? !row.contactCount : row.contactCount>0)) &&
      (!query.tag || row.tags.includes(String(query.tag).trim().toLowerCase())) &&
      (!exactIndustries.size || exactIndustries.has(row.industry.trim().toLowerCase())) &&
      (!industry || row.industry.toLowerCase().includes(industry)) &&
      (!locations.length ||
        locations.some((value) =>
          row.location.toLowerCase().includes(value),
        )) &&
      (!query.assignedBy || row.ownerIds.includes(query.assignedBy)) &&
      (!query.stage || row.stage === query.stage) &&
      (!query.pocStage || row._pocStages.includes(query.pocStage)) &&
      (!query.priority || row.priority === query.priority) &&
      (!query.hiring || row.hiring === query.hiring) &&
      (!query.followup ||
        (query.followup === "due"
          ? row.dueToday > 0
          : query.followup === "overdue"
            ? row.overdue > 0
            : query.followup === "upcoming"
              ? row.upcoming > 0
              : row.pending === 0)) &&
      (!query.from ||
        (row.createdAt && +row.createdAt >= +rules.dayStart(query.from))) &&
      (!query.to ||
        (row.createdAt &&
          +row.createdAt < +rules.dayStart(query.to) + rules.DAY)),
  );
  const matches = (row, tab) =>
    ({
      all: true,
      mine: row.mine,
      new: row.stage === "New",
      contacted: row.stage === "Contacted",
      hiring: row.hiring === "active",
      due: row.dueToday > 0 || row.overdue > 0,
      overdue: row.overdue > 0,
      proposal: row.stage === "Proposal Sent",
      negotiation: row.stage === "Negotiation",
      onboarded: row.stage === "Onboarded",
      stalled: row.stalled,
      won: row.stage === "Won",
      lost: row.stage === "Lost",
    })[tab];
  const counts = Object.fromEntries(
    tabs.map((tab) => [
      tab === "all" ? "total" : tab,
      filtered.filter((row) => matches(row, tab)).length,
    ]),
  );
  counts.openPositions = filtered.reduce(
    (sum, row) => sum + (row.hiring === "active" ? row.openPositions : 0),
    0,
  );
  counts.overdueTasks = filtered.reduce((sum, row) => sum + row.overdue, 0);
  counts.dueTodayTasks = filtered.reduce((sum, row) => sum + row.dueToday, 0);
  let rows = filtered.filter((row) => matches(row, query.tab || "all"));
  if (query.ids) {
    const selected = String(query.ids).split(",");
    if (
      selected.length > 200 ||
      selected.some((value) => !mongoose.isValidObjectId(value))
    )
      service.fail("Select up to 200 valid companies.");
    rows = rows.filter((row) => selected.includes(row._id));
  }
  const priority = { High: 0, Normal: 1, Low: 2 },
    sort = query.sort || "createdDesc";
  rows.sort((a, b) => {
    const result =
      sort === "nameAsc"
        ? a.name.localeCompare(b.name)
        : sort === "nameDesc"
          ? b.name.localeCompare(a.name)
          : sort === "activityDesc"
            ? stamp(b.lastActivity) - stamp(a.lastActivity)
            : sort === "followupAsc"
              ? (a.nextDue ? stamp(a.nextDue) : Infinity) -
                (b.nextDue ? stamp(b.nextDue) : Infinity)
              : sort === "priority"
                ? (priority[a.priority] ?? 1) - (priority[b.priority] ?? 1)
                : stamp(b.createdAt) - stamp(a.createdAt);
    return result || a.name.localeCompare(b.name) || a._id.localeCompare(b._id);
  });
  const safe = (rows) => rows.map(({ _search, _pocStages, ...row }) => row);
  if (query.export === "true") {
    if (rows.length > 10000)
      service.fail(
        "Narrow the filters to 10,000 companies or fewer before exporting.",
      );
    return {
      exportRows: rows.map((row) => ({
        Company: row.name,
        Website: row.website,
        Industry: row.industry,
        Location: row.location,
        Stage: row.stage,
        Priority: row.priority,
        Tags: row.tags.join(", "), Hiring: labels[row.hiring],
        "Reported role": row.hiringReport?.role || "",
        "Reported vacancies": row.hiringReport?.vacancies ?? "",
        "Hiring location": row.hiringReport?.location || "",
        "Hiring source": row.hiringReport?.source || "",
        "Last verified": row.hiringReport?.verifiedAt || "",
        "Open positions": row.openPositions,
        "Assigned owner": row.owner,
        "Primary contact": row.primary?.name || "",
        Email: row.primary?.email || "",
        Phone: row.primary?.phone || "",
        "Open follow-ups": row.pending,
        "Overdue tasks": row.overdue,
        "Next follow-up": row.nextDue
          ? new Date(row.nextDue).toISOString()
          : "",
        "Last activity": row.lastActivity ? row.lastActivity.toISOString() : "",
        Created: row.createdAt ? row.createdAt.toISOString() : "",
      })),
      total: rows.length,
    };
  }
  const limit = [10, 25, 50, 100].includes(Number(query.limit))
      ? Number(query.limit)
      : 25,
    totalPages = Math.max(1, Math.ceil(rows.length / limit)),
    page = Math.min(
      totalPages,
      Math.max(1, Number.parseInt(query.page, 10) || 1),
    );
  return {
    items: safe(rows.slice((page - 1) * limit, page * limit)),
    total: rows.length,
    scopeTotal: allRows.length,
    page,
    totalPages,
    limit,
    counts,
    industries: [
      ...new Set(allRows.map((row) => row.industry).filter(Boolean)),
    ].sort(),
    assignees: assignees.map((person) => ({
      _id: id(person),
      name: person.name,
      role: person.role,
    })),
    employees: assignees
      .filter((person) => person.role === "BD Executive")
      .map((person) => ({ _id: id(person), name: person.name })),
    generatedAt: now,
  };
}
module.exports = { directory };
