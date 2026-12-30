const mongoose = require("mongoose");
const Task = require("../models/Task");
const Lead = require("../models/Lead");
const Activity = require("../models/LeadActivity");
const User = require("../models/User");
const Proposal = require("../models/CompanyProposal");
const service = require("./bdMonitoringService");
const rules = require("./bdMonitoringRules");
const Policy = mongoose.model(
  "BDAutomation",
  new mongoose.Schema(
    {
      _id: String,
      enabled: Boolean,
      since: Date,
      cursor: Date,
      hours: Number,
      days: mongoose.Schema.Types.Mixed,
      updatedBy: mongoose.Schema.Types.ObjectId,
    },
    { timestamps: true },
  ),
);
const actions = {
  Contacted: "Confirm interest and next steps",
  "Proposal Sent": "Follow up on proposal feedback",
  Negotiation: "Review terms and blockers",
  Won: "Confirm onboarding plan",
  "Future Reference": "Reconnect about hiring needs",
};
const defaults = {
  enabled: false,
  hours: 24,
  days: {
    Contacted: 1,
    "Proposal Sent": 2,
    Negotiation: 1,
    Won: 1,
    "Future Reference": 20,
  },
};
async function policy() {
  return (await Policy.findById("bd").lean()) || defaults;
}
async function configure(req, a) {
  if (a.role !== "Admin") service.fail("Admin access required.", 403);
  const { enabled, hours, days } = req.body;
  if (
    typeof enabled !== "boolean" ||
    !Number.isInteger(hours) ||
    hours < 1 ||
    hours > 168
  )
    service.fail("Choose an escalation delay of 1–168 hours.");
  const clean = {};
  for (const stage of Object.keys(actions)) {
    const value = days?.[stage];
    if (!Number.isInteger(value) || value < 0 || value > 90)
      service.fail("Choose 0–90 business days.");
    clean[stage] = value;
  }
  const old = await policy();
  const now = new Date();
  const start = enabled && !old.enabled ? { since: now, cursor: now } : {};
  return Policy.findByIdAndUpdate(
    "bd",
    { $set: { enabled, hours, days: clean, updatedBy: a.id, ...start } },
    { upsert: true, returnDocument: "after" },
  ).lean();
}
const active = {
  completed: false,
  monitoringDisposition: { $nin: ["Resolved", "Superseded"] },
};
const visible = { status: { $nin: ["incomplete", "rejected"] } };
const prefix = /^auto-stage:/;
async function runAutomation(now = new Date()) {
  const config = await policy();
  if (!config.enabled) return;
  const calendar = await service.settings();
  const owners = await User.find({ role: "BD Executive", status: "Active" })
    .select("name reporter")
    .lean();
  const reps = new Map(owners.map((u) => [String(u._id), u]));
  const managers = new Set(
    (
      await User.find({ role: "Manager", status: "Active" }).distinct("_id")
    ).map(String),
  );
  // Re-read a short overlap for transactions that committed during the previous pass.
  const start = new Date(Math.max(+config.since, +config.cursor - 120000));
  const changes = await Activity.find({
    type: "Stage Changed",
    timestamp: { $gte: start, $lt: now },
  })
    .sort({ timestamp: 1, _id: 1 })
    .select("leadId timestamp metadata performedBy")
    .lean();
  const latest = new Map(changes.map((e) => [String(e.leadId), e]));
  const existing = await Task.find({ ...active, monitoringKey: prefix })
    .select("lead_id monitoringKey user_id type")
    .lean();
  const ids = [
    ...new Set([...latest.keys(), ...existing.map((t) => String(t.lead_id))]),
  ];
  const leads = await Lead.find({ ...visible, _id: { $in: ids } })
    .select(
      "stage company_name assignedBy assignedTo bdPlanning.expectedOnboardingAt",
    )
    .lean();
  const companies = new Map(leads.map((l) => [String(l._id), l]));
  const ownerOf = (l) =>
    [l.assignedBy, ...(l.assignedTo || [])].find((id) => reps.has(String(id)));
  const key = (e) => "auto-stage:" + e._id;
  for (const t of existing) {
    const lead = companies.get(String(t.lead_id)),
      event = latest.get(String(t.lead_id));
    const owner = lead && ownerOf(lead);
    if (
      !owner ||
      lead.stage !== t.type ||
      (event &&
        event.metadata?.to === lead.stage &&
        key(event) !== t.monitoringKey)
    ) {
      await Task.updateOne(
        { _id: t._id, ...active },
        {
          $set: {
            completed: true,
            monitoringDisposition: "Superseded",
            completedAt: now,
          },
        },
      );
    } else if (String(owner) !== String(t.user_id)) {
      await Task.updateOne(
        { _id: t._id, ...active },
        { $set: { user_id: owner, pushNotificationSent: false } },
      );
    }
  }
  for (const [id, event] of latest) {
    const lead = companies.get(id),
      stage = lead?.stage;
    if (!lead || !config.days[stage] || event.metadata?.to !== stage) continue;
    const owner = ownerOf(lead);
    if (!owner || (await Task.exists({ monitoringKey: key(event) }))) continue;
    if (
      await Task.exists({
        ...active,
        lead_id: id,
        user_id: owner,
        type: { $nin: ["LinkedIn review", "Research"] },
      })
    )
      continue;
    if (
      stage === "Proposal Sent" &&
      (await Proposal.exists({
        leadId: id,
        ownerId: owner,
        status: { $ne: "Rejected" },
        followupAt: { $type: "date" },
      }))
    )
      continue;
    if (stage === "Won" && lead.bdPlanning?.expectedOnboardingAt) continue;
    let due = event.timestamp;
    for (let n = 0; n < config.days[stage]; n++)
      due = rules.nextBusinessDay(due, calendar);
    await Task.updateOne(
      { monitoringKey: key(event) },
      {
        $setOnInsert: {
          lead_id: lead._id,
          user_id: owner,
          createdBy: event.performedBy || owner,
          type: stage,
          title: actions[stage] + " · " + lead.company_name,
          due_date: due,
          completed: false,
        },
      },
      { upsert: true },
    );
  }
  await Policy.updateOne(
    { _id: "bd", since: config.since },
    { $max: { cursor: now } },
  );
  const tasks = await Task.find({
    ...active,
    user_id: { $in: owners.map((u) => u._id) },
    lead_id: { $ne: null },
    created_at: { $gte: config.since },
    due_date: { $lte: new Date(+now + calendar.callbackNoticeMinutes * 60000) },
  })
    .select("title lead_id user_id poc_id due_date monitoringKey")
    .lean();
  const eligible = await Lead.find({
    ...visible,
    _id: { $in: tasks.map((t) => t.lead_id) },
    stage: { $nin: ["Lost", "Onboarded", "No vendor"] },
  })
    .select("company_name assignedTo assignedBy createdBy")
    .lean();
  const available = new Map(eligible.map((l) => [String(l._id), l]));
  for (const t of tasks) {
    const lead = available.get(String(t.lead_id)),
      rep = reps.get(String(t.user_id));
    if (
      !lead ||
      ![lead.assignedBy, lead.createdBy, ...(lead.assignedTo || [])].some(
        (i) => String(i) === String(rep._id),
      )
    )
      continue;
    const state = { leadId: t.lead_id, pocId: t.poc_id };
    const suffix = t._id + ":" + t.due_date.toISOString();
    if (!t.monitoringKey?.startsWith("bd:"))
      await service.notify(
        rep._id,
        "task-due:" + suffix,
        "Follow-up due · " + lead.company_name + " · " + t.title,
        state,
      );
    if (
      managers.has(String(rep.reporter)) &&
      +now - t.due_date >= config.hours * 3600000
    )
      await service.notify(
        rep.reporter,
        "task-escalation:" + suffix,
        "Overdue · " + rep.name + " · " + lead.company_name + " · " + t.title,
        state,
        "urgent",
      );
  }
}
module.exports = { policy, configure, runAutomation };
