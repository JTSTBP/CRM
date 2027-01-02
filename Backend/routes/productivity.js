const mongoose = require("mongoose");
const Lead = require("../models/Lead");
const Task = require("../models/Task");
const User = require("../models/User");
const Proposal = require("../models/CompanyProposal");
const Mandate = require("../models/Mandate");
const Activity = require("../models/LeadActivity");
const {
  fail,
  leadQuery,
  ownerQuery,
} = require("../services/bdMonitoringService");
const { validDay, dayStart, dayKey } = require("../services/bdMonitoringRules");
const Views = mongoose.model(
  "DirectoryViews",
  new mongoose.Schema({
    _id: String,
    revision: Number,
    items: [mongoose.Schema.Types.Mixed],
  }),
);
const allowed = (a) => ({
  ...leadQuery(a),
  status: { $nin: ["incomplete", "rejected"] },
});
const approved = { $nin: ["pending", "rejected"] };
const open = {
  completed: false,
  monitoringDisposition: { $nin: ["Resolved", "Superseded"] },
};
const id = (value) => {
  if (typeof value !== "string" || !mongoose.isObjectIdOrHexString(value))
    fail("Invalid record.");
  return new mongoose.Types.ObjectId(value);
};
const viewKey = (a, scope) => {
  if (!["companies", "contacts"].includes(scope)) fail("Invalid directory.");
  return a.id + "-" + scope;
};
async function saveViews(req, a) {
  const key = viewKey(a, req.params.scope);
  const { items, revision } = req.body;
  if (
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !Array.isArray(items) ||
    items.length > 30 ||
    JSON.stringify(items).length > 32000
  )
    fail("Invalid views or too many saved filters.");
  const names = new Set();
  let defaults = 0;
  const clean = items.map((item) => {
    const name = typeof item?.name === "string" && item.name.trim();
    if (!name || name.length > 50 || names.has(name.toLowerCase()))
      fail("Use distinct view names up to 50 characters.");
    names.add(name.toLowerCase());
    if (item.default && ++defaults > 1) fail("Choose one default view.");
    if (
      !item.settings ||
      Object.getPrototypeOf(item.settings) !== Object.prototype ||
      Object.entries(item.settings).some(
        ([k, v]) =>
          !/^[a-z][a-zA-Z]{0,30}$/.test(k) ||
          typeof v !== "string" ||
          v.length > (k === "industries" ? 6000 : 500),
      )
    )
      fail("Invalid view settings.");
    return { name, default: !!item.default, settings: item.settings };
  });
  const result = await Views.findOneAndUpdate(
    { _id: key, revision },
    { $set: { items: clean }, $inc: { revision: 1 } },
    { upsert: revision === 0, returnDocument: "after" },
  ).lean();
  if (!result) fail("Views changed. Refresh this page.", 409);
  return result;
}
async function tag(req, a) {
  const { pocId, tag, remove } = req.body;
  if (
    typeof tag !== "string" ||
    !tag.trim() ||
    tag.trim().length > 40 ||
    /[,\r\n]/.test(tag)
  )
    fail("Enter a tag of 1–40 characters without commas.");
  const value = tag.trim().replace(/\s+/g, " ").toLowerCase();
  const filter = { ...allowed(a), _id: id(req.params.id) };
  let path = "tags";
  if (pocId !== undefined) {
    filter.points_of_contact = {
      $elemMatch: { _id: id(pocId), approvalStatus: approved },
    };
    path = "points_of_contact.$.tags";
  }
  const updated = await Lead.findOneAndUpdate(
    filter,
    { [remove === true ? "$pull" : "$addToSet"]: { [path]: value } },
    { returnDocument: "after" },
  )
    .select("tags points_of_contact.tags points_of_contact._id")
    .lean();
  if (!updated) fail("Record unavailable.", 404);
  return {
    tags:
      (pocId
        ? updated.points_of_contact.find((p) => String(p._id) === pocId)
        : updated
      ).tags || [],
  };
}
async function search(req, a) {
  const q = typeof req.query.q === "string" && req.query.q.trim();
  if (!q || q.length < 2 || q.length > 100) fail("Enter 2–100 characters.");
  const match = new RegExp(q.replace(/[.*+?^$()|[\]{}\\]/g, "\\$&"), "i");
  const any = (...keys) => ({ $or: keys.map((key) => ({ [key]: match })) });
  const scope = allowed(a);
  const ids = await Lead.distinct("_id", scope);
  const byLead = { leadId: { $in: ids }, ...ownerQuery(a) };
  const [
    companies,
    people,
    notes,
    tasks,
    proposals,
    discussions,
    users,
    activities,
    views,
  ] = await Promise.all([
    Lead.find({
      $and: [
        scope,
        any(
          "company_name",
          "company_email",
          "website_url",
          "industry_name",
          "tags",
          "companyProfile.headquarters",
        ),
      ],
    })
      .select("company_name website_url")
      .limit(8)
      .lean(),
    Lead.aggregate([
      { $match: scope },
      { $unwind: "$points_of_contact" },
      {
        $match: {
          "points_of_contact.approvalStatus": approved,
          ...any(
            ...[
              "name",
              "email",
              "phone",
              "alternate_phone",
              "designation",
              "tags",
              "stakeholderNote",
            ].map((k) => "points_of_contact." + k),
          ),
        },
      },
      { $limit: 8 },
      { $project: { company_name: 1, p: "$points_of_contact" } },
    ]),
    Lead.aggregate([
      { $match: { ...scope, "remarks.content": match } },
      { $unwind: "$remarks" },
      { $match: { "remarks.content": match } },
      { $limit: 6 },
      { $project: { company_name: 1, note: "$remarks.content" } },
    ]),
    Task.find({
      lead_id: { $in: [null, ...ids] },
      ...ownerQuery(a, "user_id"),
      ...any("title", "description"),
    })
      .select("lead_id title due_date")
      .sort({ due_date: -1 })
      .limit(8)
      .lean(),
    Proposal.find({ ...byLead, ...any("title", "reference", "scope") })
      .select("title leadId reference")
      .limit(6)
      .lean(),
    Mandate.find({
      ...byLead,
      ...any(
        "title",
        "note",
        "conversations.response",
        "conversations.contactName",
      ),
    })
      .select("title leadId status")
      .limit(6)
      .lean(),
    User.find({
      ...ownerQuery(a, "_id"),
      status: "Active",
      role: "BD Executive",
      ...any("name", "email"),
    })
      .select("name role")
      .limit(6)
      .lean(),
    Activity.find({ leadId: { $in: ids }, description: match })
      .select("leadId description type")
      .sort({ timestamp: -1 })
      .limit(6)
      .lean(),
    Views.find({
      _id: { $in: ["contacts", "companies"].map((k) => viewKey(a, k)) },
    }).lean(),
  ]);
  const rows = [];
  const add = (group, label, detail, path) =>
    rows.push({
      group,
      label: String(label || group).slice(0, 140),
      detail: String(detail || "").slice(0, 140),
      path,
    });
  for (const c of companies)
    add("Companies", c.company_name, c.website_url, "/leads/" + c._id);
  for (const c of people)
    add(
      "Contacts",
      c.p.name || c.p.email,
      c.company_name,
      "/contacts/" + c.p._id,
    );
  for (const t of tasks)
    add(
      "Tasks",
      t.title,
      dayKey(t.due_date),
      "/calendar?task=" + t._id + "&date=" + dayKey(t.due_date),
    );
  for (const p of proposals)
    add(
      "Proposals",
      p.title,
      p.reference,
      "/leads/" + p.leadId + "?tab=proposals",
    );
  for (const d of discussions)
    add(
      "Hiring discussions",
      d.title,
      d.status,
      "/leads/" + d.leadId + "?tab=hiring",
    );
  for (const n of notes)
    add("Notes", n.note, n.company_name, "/leads/" + n._id + "?tab=notes");
  for (const u of users)
    add("Executives", u.name, u.role, "/leads?owner=" + u._id);
  for (const e of activities)
    add(
      "Activity",
      e.description,
      e.type,
      "/leads/" + e.leadId + "?tab=timeline",
    );
  for (const v of views)
    for (const item of v.items)
      if (match.test(item.name))
        add(
          "Saved views",
          item.name,
          v._id.split("-").pop(),
          (v._id.endsWith("contacts") ? "/contacts" : "/leads") +
            "?view=" +
            encodeURIComponent(item.name),
        );
  return rows;
}

async function calendar(req, a) {
  const { from, to, overdue } = req.query;
  if (
    !validDay(from) ||
    !validDay(to) ||
    from >= to ||
    dayStart(to) - dayStart(from) > 43 * 86400000
  )
    fail("Invalid date range.");
  const queue = req.query.queue === "1";
  const range = queue
    ? { $lt: new Date(+dayStart(dayKey()) + 86400000) }
    : overdue === "1"
      ? { $lt: new Date() }
      : { $gte: dayStart(from), $lt: dayStart(to) };
  const leads = await Lead.find(allowed(a))
    .select("company_name stage bdPlanning.expectedOnboardingAt assignedBy")
    .lean();
  const ids = leads.map((l) => l._id),
    lookup = new Map(leads.map((l) => [String(l._id), l]));
  const [tasks, proposals] = await Promise.all([
    Task.find({
      lead_id: { $in: [null, ...ids] },
      ...ownerQuery(a, "user_id"),
      ...(queue || overdue === "1" ? open : {}),
      due_date: range,
    })
      .select(
        "title type monitoringKey due_date completed monitoringDisposition lead_id user_id poc_id",
      )
      .populate("user_id", "name")
      .lean(),
    Proposal.find({
      leadId: { $in: ids },
      ...ownerQuery(a),
      followupAt: range,
      status: { $ne: "Rejected" },
    })
      .select("leadId title followupAt ownerId")
      .populate("ownerId", "name")
      .lean(),
  ]);
  const rows = [];
  function add(kind, record, leadId, title, date, type, owner, done = false) {
    const lead = lookup.get(String(leadId));
    rows.push({
      kind,
      id: record._id,
      leadId,
      company: lead?.company_name,
      title,
      date,
      type,
      owner: owner?.name,
      done,
      automatic: !!record.monitoringKey,
      pocId: record.poc_id,
    });
  }
  for (const t of tasks)
    add(
      "task",
      t,
      t.lead_id,
      t.title,
      t.due_date,
      lookup.get(String(t.lead_id))?.stage === "Future Reference"
        ? "Future Reference"
        : t.type || "Follow-up",
      t.user_id,
      !!(t.completed || t.monitoringDisposition),
    );
  for (const p of proposals)
    add("proposal", p, p.leadId, p.title, p.followupAt, "Proposal", p.ownerId);
  for (const l of leads) {
    const d = l.bdPlanning?.expectedOnboardingAt;
    if (
      d &&
      d < range.$lt &&
      (!range.$gte || d >= range.$gte) &&
      !["Onboarded", "Lost"].includes(l.stage)
    )
      add("onboarding", l, l._id, "Expected onboarding", d, "Onboarding");
  }
  return rows.sort((a, b) => a.date - b.date);
}
async function move(req, a) {
  const { kind, date, previous } = req.body;
  const next = new Date(date),
    old = new Date(previous),
    _id = id(req.params.id);
  if (
    typeof date !== "string" ||
    typeof previous !== "string" ||
    !Number.isFinite(+old) ||
    !Number.isFinite(+next) ||
    next <= new Date()
  )
    fail("Choose a future time.");
  return mongoose.connection.transaction(async (session) => {
    let record;
    if (kind === "onboarding") {
      record = await Lead.findOneAndUpdate(
        {
          ...allowed(a),
          _id,
          stage: { $nin: ["Onboarded", "Lost"] },
          "bdPlanning.expectedOnboardingAt": old,
        },
        {
          $set: {
            "bdPlanning.expectedOnboardingAt": next,
            "bdPlanning.updatedBy": a.id,
            "bdPlanning.updatedAt": new Date(),
          },
        },
        { session },
      );
    } else {
      const ids = await Lead.distinct("_id", allowed(a));
      if (kind === "task")
        record = await Task.findOneAndUpdate(
          {
            _id,
            ...open,
            ...ownerQuery(a, "user_id"),
            lead_id: { $in: [null, ...ids] },
            due_date: old,
          },
          { $set: { due_date: next, pushNotificationSent: false } },
          { session },
        );
      else if (kind === "proposal")
        record = await Proposal.findOneAndUpdate(
          {
            _id,
            ...ownerQuery(a),
            leadId: { $in: ids },
            status: { $ne: "Rejected" },
            followupAt: old,
          },
          { $set: { followupAt: next }, $inc: { revision: 1 } },
          { session },
        );
      else fail("Unknown event.");
    }
    if (!record)
      fail("Event changed or unavailable. Refresh the calendar.", 409);
    const leadId =
      kind === "onboarding" ? _id : record.lead_id || record.leadId;
    if (leadId)
      await Activity.create(
        [
          {
            leadId,
            performedBy: a.id,
            performedByName: a.name,
            type: kind === "task" ? "Task Updated" : "Lead Updated",
            description:
              "Rescheduled " +
              kind +
              " from " +
              old.toISOString() +
              " to " +
              next.toISOString(),
          },
        ],
        { session },
      );
    return { date: next };
  });
}
module.exports = (router, handle) => {
  const automation = require("../services/bdAutomation");
  router.get(
    "/automation",
    handle(async (req, a) => {
      const { enabled, hours, days } = await automation.policy();
      return { enabled, hours, days };
    }),
  );
  router.put("/automation", handle(automation.configure));
  router.get("/intelligence", handle((req,a)=>require("../services/businessIntelligence").intelligence(a,req.query)));
  router.get("/search", handle(search));
  router.get(
    "/views/:scope",
    handle(
      async (req, a) =>
        (await Views.findById(viewKey(a, req.params.scope)).lean()) || {
          items: [],
          revision: 0,
        },
    ),
  );
  router.put("/views/:scope", handle(saveViews));
  router.patch("/tags/:id", handle(tag));
  router.get("/calendar", handle(calendar));
  router.patch("/calendar/:id", handle(move));
};
