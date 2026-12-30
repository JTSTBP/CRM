const mongoose = require("mongoose");
const {
  Event,
  Target,
  BusinessEvent,
  ContactState,
} = require("../models/BDMonitoring");
const Lead = require("../models/Lead");
const User = require("../models/User");
const Task = require("../models/Task");
const Proposal = require("../models/CompanyProposal");
const service = require("./bdMonitoringService");
const { dayKey, dayStart, validDay } = require("./bdMonitoringRules");
const oid = mongoose.Schema.Types.ObjectId;
const Review = mongoose.model(
  "CoachingReview",
  new mongoose.Schema(
    {
      ownerId: { type: oid, required: true },
      coachId: { type: oid, required: true },
      goal: String,
      notes: String,
      due: String,
      completedAt: Date,
      outcome: String,
    },
    { timestamps: true },
  ),
);
const team = (a) => ({
  ...service.ownerQuery(a, "_id"),
  role: "BD Executive",
  status: "Active",
});
const str = (x) => String(x || "");
const active = {
  completed: false,
  monitoringDisposition: { $nin: ["Resolved", "Superseded"] },
};
async function summary(req, a) {
  const now = new Date(),
    today = dayKey(now),
    first = dayStart(today.slice(0, 7) + "-01");
  const users = await User.find(team(a))
    .select("name")
    .sort({ name: 1 })
    .lean();
  const ids = users.map((u) => u._id);
  const leads = await Lead.find(service.leadQuery(a))
    .select(
      "company_name status createdAt points_of_contact._id points_of_contact.name points_of_contact.approvalStatus points_of_contact.createdAt",
    )
    .lean();
  const companies = new Map(
    leads
      .filter((l) => l.status === "approved" || !l.status)
      .map((l) => [str(l._id), l]),
  );
  const keys = Array.from(companies.values(), (l) => l._id);
  const [config, targets, sales, tasks, states, proposals, reviews] =
    await Promise.all([
      service.settings(),
      Target.find({ userId: { $in: ids } })
        .sort({ effectiveDate: -1 })
        .lean(),
      BusinessEvent.aggregate([
        {
          $match: { ownerId: { $in: ids }, sentAt: { $gte: first, $lte: now } },
        },
        {
          $group: {
            _id: "$ownerId",
            clients: {
              $sum: { $cond: [{ $eq: ["$kind", "onboarding"] }, 1, 0] },
            },
            proposals: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$kind", "proposal"] },
                      { $gte: ["$sentAt", dayStart(today)] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]),
      Task.aggregate([
        {
          $match: {
            ...active,
            user_id: { $in: ids },
            lead_id: { $in: [null, ...keys] },
          },
        },
        {
          $group: {
            _id: "$user_id",
            open: { $sum: 1 },
            overdue: { $sum: { $cond: [{ $lt: ["$due_date", now] }, 1, 0] } },
          },
        },
      ]),
      ContactState.find({
        ownerId: { $in: ids },
        leadId: { $in: keys },
        resolvedAt: null,
      })
        .select("ownerId leadId pocId dueAt nextAction revision")
        .sort({ dueAt: 1 })
        .lean(),
      Proposal.find({
        leadId: { $in: keys },
        status: { $in: ["In Review", "Rejected"] },
        ...(a.role === "Admin" ? {} : { reviewerId: a.id }),
      })
        .select("title leadId status updatedAt")
        .lean(),
      Review.find(service.ownerQuery(a)).sort({ due: 1 }).lean(),
    ]);
  const contacts = [];
  for (const s of states) {
    const l = companies.get(str(s.leadId)),
      p = l?.points_of_contact.find((x) => str(x._id) === str(s.pocId));
    if (!p || ["pending", "rejected"].includes(p.approvalStatus)) continue;
    contacts.push({
      id: s._id,
      revision: s.revision || 0,
      owner: str(s.ownerId),
      lead: l._id,
      company: l.company_name,
      name: p.name || "Unnamed",
      due: s.dueAt,
      action: s.nextAction,
    });
  }
  const approvals = [];
  for (const l of leads) {
    if (["incomplete", "rejected"].includes(l.status))
      approvals.push({
        type: "Company",
        company: l.company_name,
        name: l.company_name,
        status: l.status === "incomplete" ? "Pending" : "Rejected",
        date: l.createdAt,
      });
    if (l.status === "rejected") continue;
    for (const p of l.points_of_contact)
      if (["pending", "rejected"].includes(p.approvalStatus))
        approvals.push({
          type: "Contact",
          company: l.company_name,
          name: p.name || "Unnamed",
          status: p.approvalStatus === "pending" ? "Pending" : "Rejected",
          date: p.createdAt,
        });
  }
  for (const p of proposals)
    approvals.push({
      type: "Proposal",
      lead: p.leadId,
      company: companies.get(str(p.leadId)).company_name,
      name: p.title,
      status: p.status === "In Review" ? "Pending" : "Rejected",
      date: p.updatedAt,
    });
  const roster = users.map((u) => {
    const own = (t) => str(t.userId || t._id) === str(u._id);
    const target =
      targets.find((t) => own(t) && t.effectiveDate <= today) || config;
    const next = targets
      .filter((t) => own(t) && t.effectiveDate > today)
      .at(-1);
    const work = tasks.find(own),
      actual = sales.find(own);
    return {
      id: u._id,
      name: u.name,
      open: work?.open || 0,
      overdue: work?.overdue || 0,
      contacts: contacts.filter((c) => c.owner === str(u._id)).length,
      proposals: actual?.proposals || 0,
      clients: actual?.clients || 0,
      proposalTarget: target.proposalTarget,
      onboardingTarget: target.onboardingTarget,
      next,
    };
  });
  return {
    today,
    roster,
    contacts,
    approvals: approvals.sort((a, b) => a.date - b.date),
    reviews,
  };
}
async function coaching(req, a) {
  const body = req.body,
    requestId = service.requestId(body),
    today = dayKey();
  const read = (key) => {
    const value = service.text(body[key]);
    if (!value || value.length > 1500)
      service.fail("Enter " + key + " (up to 1500 characters).");
    return value;
  };
  return mongoose.connection.transaction(async (session) => {
    const prior = await Event.findOne({ actorId: a.id, requestId }).session(
      session,
    );
    if (prior) service.fail("Request already processed.", 409);
    let review, kind;
    if (body.reviewId) {
      const outcome = read("outcome");
      review = await Review.findOneAndUpdate(
        { _id: body.reviewId, ...service.ownerQuery(a), completedAt: null },
        { $set: { outcome, completedAt: new Date() } },
        { returnDocument: "after", session },
      );
      if (!review) service.fail("Review unavailable or already closed.", 409);
      kind = "coaching-completed";
    } else {
      const user = await User.findOne({
        $and: [team(a), { _id: body.ownerId }],
      }).session(session);
      if (!user) service.fail("Select an active team member.", 403);
      if (!validDay(body.due) || body.due < today)
        service.fail("Choose today or a later date.");
      review = new Review({
        ownerId: user._id,
        coachId: a.id,
        goal: read("goal"),
        notes: read("notes"),
        due: body.due,
      });
      await review.save({ session });
      kind = "coaching-created";
    }
    await Event.create(
      [
        {
          requestId,
          kind,
          actorId: a.id,
          ownerId: review.ownerId,
          day: today,
          data: { reviewId: review._id, due: review.due },
        },
      ],
      { session },
    );
    return { id: review._id };
  });
}
async function audit(req, a) {
  const { from, to, kind } = req.query;
  const filter = { kind: /^(manager-|admin-|coaching-|target$|settings$)/ };
  if (a.role !== "Admin")
    filter.$or = [
      { actorId: a.id },
      { kind: "target", ...service.ownerQuery(a) },
    ];
  if (kind) {
    if (
      !["manager-", "admin-", "coaching-", "target", "settings"].includes(kind)
    )
      service.fail("Invalid action.");
    filter.kind = new RegExp("^" + kind);
  }
  if (from || to) {
    if (!validDay(from) || !validDay(to) || from > to)
      service.fail("Choose valid audit dates.");
    filter.day = { $gte: from, $lte: to };
  }
  const page = Number(req.query.page || 1);
  if (!Number.isInteger(page) || page < 1 || page > 100000)
    service.fail("Invalid page.");
  const [events, total] = await Promise.all([
    Event.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * 30)
      .limit(30)
      .populate("actorId ownerId", "name")
      .lean(),
    Event.countDocuments(filter),
  ]);
  return {
    total,
    items: events.map((e) => ({
      id: e._id,
      time: e.createdAt,
      actor: e.actorId?.name,
      owner: e.ownerId?.name,
      kind: e.kind,
      detail:
        e.kind === "target"
          ? e.data.proposalTarget +
            " proposals/day · " +
            e.data.onboardingTarget +
            " clients/month from " +
            e.data.effectiveDate
          : e.data.reason || e.data.title || e.data.due || "Settings changed",
      count: e.data.stateIds?.length,
    })),
  };
}
module.exports = { summary, coaching, audit };
