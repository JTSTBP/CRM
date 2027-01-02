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
function approvedContacts(lead) {
  return lead.points_of_contact.filter(
    person => !["pending", "rejected"].includes(person.approvalStatus),
  );
}
function primaryContact(pocs) {
  const person = pocs.find(p => p.primaryContact) || pocs.find(p => p.decisionMaker) || pocs[0];
  return person
        ? {
            _id: id(person),
            name: person.name || "Unnamed contact",
            designation: person.designation || "",
            phone: String(person.phone || ""),
            email: person.email || "",
            linkedin: person.linkedin_url || "",
          }
        : null;
}
function escapeSearch(search) {
  return search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function companyNames(access, query) {
  const term = service.text(query.search);
  if (term.length < 2) return [];
  const pattern = escapeSearch(term);
  const rows = await Lead.aggregate([
    { $match: {
      ...service.leadQuery(access),
      status: { $nin: ["incomplete", "rejected"] },
      company_name: { $regex: pattern, $options: "i" },
    } },
    { $project: {
      name: "$company_name", website: "$website_url",
      rank: { $switch: { branches: [
        { case: { $eq: [{ $strcasecmp: ["$company_name", { $literal: term }] }, 0] }, then: 0 },
        { case: { $regexMatch: { input: "$company_name", regex: "^" + pattern, options: "i" } }, then: 1 },
      ], default: 2 } },
    } },
    { $sort: { rank: 1, name: 1, _id: 1 } },
    { $limit: 6 },
    { $unset: "rank" },
  ]);
  return rows;
}

// Match the export search fields without sending every contact to Node.
async function searchIds(scope, search) {
  const list = field => ({ $cond: [
    { $isArray: field }, field, { $cond: [field, [field], []] },
  ] });
  const contacts = { $reduce: {
    input: list("$points_of_contact"), initialValue: [],
    in: { $cond: [
      { $in: ["$$this.approvalStatus", ["pending", "rejected"]] },
      "$$value",
      { $concatArrays: ["$$value", ["$$this.name", "$$this.email", "$$this.phone"]] },
    ] },
  } };
  const fields = { $concatArrays: [
    list("$tags"), ["$company_name", "$website_url", "$company_email",
      "$industry_name", "$companyProfile.headquarters"], contacts,
  ] };
  const joined = { $reduce: {
    input: fields, initialValue: "",
    in: { $cond: ["$$this", { $concat: ["$$value", " ",
      { $convert: { input: "$$this", to: "string", onError: "", onNull: "" } },
    ] }, "$$value"] },
  } };
  const literal = escapeSearch(search);
  const rows = await Lead.aggregate([
    { $match: { ...scope, status: { $nin: ["incomplete", "rejected"] } } },
    { $match: { $expr: { $regexMatch: {
      input: joined, regex: { $literal: literal }, options: "i",
    } } } },
    { $project: { _id: 1 } },
  ]);
  return new Set(rows.map(id));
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
  const compact = query.export !== "true";
  const search = service.text(query.search).toLowerCase();
  const matchesSearch = compact && search ? await searchIds(scope, search) : null;
  const cached = matchesSearch && snapshots.get(snapshotKey(access, query, now));
  let result;
  if (matchesSearch && matchesSearch.size <= 500 && !(cached?.ready && cached.until > +now)) {
    // Never wait for an in-flight full directory read to open a small result set.
    const subset = { ...scope, _id: { $in: [...matchesSearch] } };
    const [matched, scopeTotal, industries] = await Promise.all([
      buildRows(access, now, start, end, subset, false, true),
      Lead.countDocuments({ ...scope, status: { $nin: ["incomplete", "rejected"] } }),
      industryOptions(access),
    ]);
    result = { ...matched, scopeTotal, industries };
  } else {
    result = await snapshot(access, query, now,
      () => buildRows(access, now, start, end, scope, false, compact));
  }
  const { allRows, assignees, generatedAt, industries } = result;
  if (
    query.assignedBy &&
    !assignees.some((person) => id(person) === query.assignedBy)
  )
    service.fail("Assignee is outside your team.", 403);
  const industry = service.text(query.industry).toLowerCase(),
    locations = service
      .text(query.location)
      .toLowerCase()
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
  const exactIndustries = new Set([].concat(query.industryExact || [])
    .map(value => service.text(value).toLowerCase()).filter(Boolean));
  const from = query.from && +rules.dayStart(query.from);
  const until = query.to && +rules.dayStart(query.to) + rules.DAY;
  const tag = String(query.tag || "").trim().toLowerCase();
  const filtered = allRows.filter(
    (row) =>
      (!search || (matchesSearch ? matchesSearch.has(row._id) : row._search.includes(search))) &&
      (!query.contacts || (query.contacts==="none" ? !row.contactCount : row.contactCount>0)) &&
      (!query.tag || row.tags.includes(tag)) &&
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
        (row.createdAt && +row.createdAt >= from)) &&
      (!query.to ||
        (row.createdAt &&
          +row.createdAt < until)),
  );
  const categories = (row) =>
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
    });
  const counts = Object.fromEntries(tabs.map(tab => [tab === "all" ? "total" : tab, 0]));
  counts.openPositions = counts.overdueTasks = counts.dueTodayTasks = 0;
  let rows = [];
  for (const row of filtered) {
    const flags = categories(row);
    for (const tab of tabs) {
      if (flags[tab]) counts[tab === "all" ? "total" : tab]++;
    }
    if (row.hiring === "active") counts.openPositions += row.openPositions;
    counts.overdueTasks += row.overdue;
    counts.dueTodayTasks += row.dueToday;
    if (flags[query.tab || "all"]) rows.push(row);
  }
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
  const items = safe(rows.slice((page - 1) * limit, page * limit));
  if (compact && items.length) {
    // Fetch personal details only for the current page, checking access again.
    const details = await Lead.find({
      ...scope, _id: { $in: items.map(row => row._id) },
      status: { $nin: ["incomplete", "rejected"] },
    }).select("website_url company_size hiringReport points_of_contact").lean();
    const byId = new Map(details.map(lead => [id(lead), normalize(lead)]));
    for (const row of items) {
      const lead = byId.get(row._id);
      if (!lead) service.fail("Company access changed. Refresh the directory.", 409);
      row.primary = primaryContact(approvedContacts(lead));
      row.website = lead.website_url || "";
      row.size = lead.company_size || "";
      row.hiringReport = lead.hiringReport;
    }
  }
  return {
    items,
    total: rows.length,
    scopeTotal: result.scopeTotal ?? allRows.length,
    page,
    totalPages,
    limit,
    counts,
    industries,
    assignees: assignees.map((person) => ({
      _id: id(person),
      name: person.name,
      role: person.role,
      status: person.status,
    })),
    employees: assignees
      .filter((person) => person.role === "BD Executive" && person.status === "Active")
      .map((person) => ({ _id: id(person), name: person.name })),
    generatedAt,
  };
}
// Only the same open workspace can reuse a snapshot. Refresh, edits and
// reopening the directory rotate the key. Exports always get fresh data.
const snapshots = new Map();
const ttl = 30000;
function snapshotKey(access, query, now) {
  return JSON.stringify([access.id, access.role, access.ids.map(String).sort(), query.workspace, rules.dayKey(now)]);
}
function snapshot(access, query, now, load) {
  if (query.export === "true" || typeof query.workspace !== "string" ||
      !/^[a-zA-Z0-9_-]{10,80}$/.test(query.workspace)) return load();
  const key = snapshotKey(access, query, now);
  const existing = snapshots.get(key);
  if (existing && existing.until > +now) return existing.promise;
  if (snapshots.size >= 6) snapshots.delete(snapshots.keys().next().value);
  const entry = {until: Infinity};
  const expire = () => {
    if (snapshots.get(key) === entry) snapshots.delete(key);
  };
  entry.promise = load().then(result => {
    entry.ready = true;
    entry.until = Date.now() + ttl;
    setTimeout(expire, ttl).unref();
    return result;
  }).catch(error => { expire(); throw error; });
  snapshots.set(key, entry);
  return entry.promise;
}

// Fetch the first ten rows separately so company links work while counts load.
async function firstPage(access) {
  const now = new Date();
  const start = rules.dayStart(rules.dayKey(now));
  const result = await buildRows(access, now, start, new Date(+start + rules.DAY), service.leadQuery(access), true);
  return result.allRows.map(({_search, _pocStages, ...row}) => row);
}
async function buildRows(access, now, start, end, scope, first = false, compact = false) {
  const leads = (
    await Lead.find({ ...scope, status: { $nin: ["incomplete", "rejected"] } })
      .select(
        compact
          ? "tags company_name industry_name stage hiringReport.status hiringReport.vacancies companyProfile.headquarters companyProfile.priority assignedBy assignedTo createdBy points_of_contact.approvalStatus points_of_contact.stage createdAt created_at no_of_positions hiring_needs"
          : "tags company_name company_email website_url industry_name company_size stage hiringReport companyProfile.headquarters companyProfile.priority assignedBy assignedTo createdBy points_of_contact._id points_of_contact.approvalStatus points_of_contact.primaryContact points_of_contact.decisionMaker points_of_contact.name points_of_contact.designation points_of_contact.phone points_of_contact.email points_of_contact.linkedin_url points_of_contact.stage createdAt created_at no_of_positions hiring_needs",
      )
      .sort(first ? {createdAt:-1, company_name:1, _id:1} : {})
      .limit(first ? 10 : 0)
      .batchSize(2000)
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
  // Admin results are joined back only to visible companies. Avoid sending
  // thousands of redundant ids with each aggregation.
  const leadFilter = !first && !scope._id && access.role === "Admin" ? {} : { leadId: { $in: leadIds } };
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
          status: { $in: ["Active", "Inactive"] },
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
          ...(!first && !scope._id && access.role === "Admin" ? {} : {lead_id: { $in: leadIds }}),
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
      { $match: { ...service.ownerQuery(access), ...leadFilter } },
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
          ...leadFilter,
        },
      },
      { $group: { _id: "$leadId", at: { $max: "$timestamp" } } },
    ]),
    ContactState.aggregate([
      { $match: { ...service.ownerQuery(access), ...leadFilter } },
      { $group: { _id: "$leadId", at: { $max: "$lastActivityAt" } } },
    ]),
    Activity.aggregate([
      { $match: { ...leadFilter, type: "Stage Changed" } },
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
      { $match: { ...leadFilter } },
      { $group: { _id: "$leadId", at: { $max: "$timestamp" } } },
    ]),
    Event.aggregate([
      {
        $match: {
          ...service.ownerQuery(access),
          ...leadFilter,
          kind: { $ne: "submission" },
        },
      },
      { $group: { _id: "$leadId", at: { $max: "$createdAt" } } },
    ]),
    BusinessEvent.aggregate([
      { $match: { ...service.ownerQuery(access), ...leadFilter } },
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
      ["Active", "Inactive"].includes(user.status) &&
      (access.role === "Admin" ||
        access.ids.some((value) => id(value) === id(user))),
  );
  const allRows = leads.map((lead) => {
    const key = id(lead),
      pocs = approvedContacts(lead),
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
      primary: compact ? null : primaryContact(pocs),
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
      _search: compact ? "" : [ ...(lead.tags || []),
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
  return {allRows, assignees, generatedAt: now,
    industries: [...new Set(allRows.map(row=>row.industry).filter(Boolean))].sort()};
}
async function industryOptions(access) {
  const names = await Lead.distinct("industry_name", {
    ...service.leadQuery(access),
    status: { $nin: ["incomplete", "rejected"] },
  });
  return names.filter(name => typeof name === "string" && name.trim()).sort();
}

function assigneeOptions(access) {
  return User.find({
    ...service.ownerQuery(access, "_id"),
    status: { $in: ["Active", "Inactive"] },
  }).select("name role status").sort({ name: 1 }).lean();
}

module.exports = { companyNames, directory, firstPage, industryOptions, assigneeOptions };
