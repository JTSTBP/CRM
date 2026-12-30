const Lead = require("../models/Lead");
const Activity = require("../models/LeadActivity");
const Call = require("../models/CallActivity");
const User = require("../models/User");
const { BusinessEvent } = require("../models/BDMonitoring");
const { leadQuery, ownerQuery, fail } = require("./bdMonitoringService");
const { range } = require("./managerWorkspaceService");
const { dayStart, DAY } = require("./bdMonitoringRules");
const formatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const dayKey = (d) => formatter.format(d);
const label = (v) => v?.trim() || "Unspecified";
const metrics = () => ({
  calls: 0,
  connected: 0,
  proposals: 0,
  onboardings: 0,
});
const segments = () => ({ accounts: 0, proposed: 0, onboarded: 0, lost: 0 });
const byName = (map, key, create) => {
  if (!map.has(key)) map.set(key, create());
  return map.get(key);
};
async function intelligence(access, query, now = new Date()) {
  const period = range(query, now);
  const start = dayStart(period.from),
    end = new Date(+dayStart(period.to) + DAY),
    before = new Date(+start - period.days * DAY);
  const today = dayStart(dayKey(now));
  const [users, all] = await Promise.all([
    User.find({ ...ownerQuery(access, "_id"), role: "BD Executive" })
      .select("name status")
      .lean(),
    Lead.find({
      ...leadQuery(access),
      status: { $nin: ["rejected", "incomplete"] },
    })
      .select(
        "company_name lead_source industry_name stage assignedBy assignedTo createdAt bdPlanning.expectedOnboardingAt bdPlanning.probability",
      )
      .lean(),
  ]);
  const reps = new Map(users.map((u) => [String(u._id), u]));
  const owner = query.owner || "";
  if (owner && !reps.has(owner)) fail("Choose an executive in your team.", 403);
  const options = (field) =>
    [...new Set(all.map((l) => label(l[field])))].sort();
  const leads = all.filter(
    (l) =>
      (!query.industry || label(l.industry_name) === query.industry) &&
      (!query.source || label(l.lead_source) === query.source),
  );
  const ids = leads.map((l) => l._id);
  const accounts = leads.filter(
    (l) =>
      !owner ||
      [l.assignedBy, ...(l.assignedTo || [])].some((x) => String(x) === owner),
  );
  const accountIds = accounts.map((l) => l._id);
  const people = users
    .filter((u) => !owner || String(u._id) === owner)
    .map((u) => u._id);
  const dates = { $gte: before, $lt: end };
  function group(field, time) {
    return {
      _id: {
        owner: "$" + field,
        day: {
          $dateToString: {
            date: "$" + time,
            format: "%Y-%m-%d",
            timezone: "Asia/Kolkata",
          },
        },
      },
    };
  }
  const [calls, sales, history, milestones] = await Promise.all([
    Call.aggregate([
      {
        $match: {
          userId: { $in: people },
          leadId: { $in: ids },
          timestamp: dates,
        },
      },
      {
        $group: {
          ...group("userId", "timestamp"),
          calls: { $sum: 1 },
          connected: {
            $sum: {
              $cond: [{ $in: ["$stage", ["Connected", "Contacted"]] }, 1, 0],
            },
          },
        },
      },
    ]),
    BusinessEvent.aggregate([
      {
        $match: {
          ownerId: { $in: people },
          leadId: { $in: ids },
          sentAt: dates,
        },
      },
      {
        $group: {
          ...group("ownerId", "sentAt"),
          proposals: {
            $sum: { $cond: [{ $eq: ["$kind", "proposal"] }, 1, 0] },
          },
          onboardings: {
            $sum: { $cond: [{ $eq: ["$kind", "onboarding"] }, 1, 0] },
          },
        },
      },
    ]),
    Activity.aggregate([
      {
        $match: {
          leadId: { $in: accountIds },
          type: "Stage Changed",
          timestamp: { $lte: now },
        },
      },
      { $sort: { timestamp: -1, _id: -1 } },
      {
        $group: {
          _id: "$leadId",
          since: { $first: "$timestamp" },
          stage: { $first: "$metadata.to" },
          reached: {
            $addToSet: {
              $cond: [{ $lt: ["$timestamp", end] }, "$metadata.to", null],
            },
          },
        },
      },
    ]),
    BusinessEvent.aggregate([
      { $match: { leadId: { $in: accountIds }, sentAt: { $lt: end } } },
      { $group: { _id: "$leadId", events: { $addToSet: "$kind" } } },
    ]),
  ]);
  const stages = new Map(history.map((h) => [String(h._id), h])),
    events = new Map(milestones.map((h) => [String(h._id), h.events]));
  const trend = new Map(),
    ranking = new Map(),
    current = metrics(),
    previous = metrics();
  for (let i = 0; i < period.days; i++)
    trend.set(dayKey(new Date(+start + i * DAY)), metrics());
  for (const id of people)
    if (reps.get(String(id)).status === "Active")
      ranking.set(String(id), metrics());
  for (const row of [...calls, ...sales]) {
    const { day, owner } = row._id;
    const target =
      day < period.from
        ? [previous]
        : [current, trend.get(day), byName(ranking, String(owner), metrics)];
    for (const item of target)
      for (const k of Object.keys(current)) item[k] += row[k] || 0;
  }
  const industries = new Map(),
    sources = new Map(),
    pipeline = [],
    forecast = [],
    cohort = [];
  const funnel = {
    "New accounts": 0,
    Contacted: 0,
    "Proposal Sent": 0,
    Negotiation: 0,
    Won: 0,
    Onboarded: 0,
  };
  for (const l of accounts) {
    const id = String(l._id),
      h = stages.get(id),
      recorded = events.get(id) || [];
    const industry = label(l.industry_name),
      source = label(l.lead_source);
    const row = {
      id,
      company: l.company_name || "Unnamed",
      industry,
      source,
      stage: l.stage || "New",
      owner:
        [l.assignedBy, ...(l.assignedTo || [])]
          .map((i) => reps.get(String(i))?.name)
          .find(Boolean) || "Unassigned",
    };
    if (l.createdAt >= start && l.createdAt < end) {
      const reached = new Set(h?.reached || []);
      if (recorded.includes("proposal")) reached.add("Proposal Sent");
      if (recorded.includes("onboarding")) reached.add("Onboarded");
      if (end > now) reached.add(row.stage);
      const proposed = reached.has("Proposal Sent"),
        onboarded = reached.has("Onboarded");
      funnel["New accounts"]++;
      for (const k of Object.keys(funnel).slice(1))
        if (reached.has(k)) funnel[k]++;
      for (const segment of [
        byName(industries, industry, segments),
        byName(sources, source, segments),
      ]) {
        segment.accounts++;
        segment.proposed += Number(proposed);
        segment.onboarded += Number(onboarded);
        segment.lost += Number(reached.has("Lost"));
      }
      cohort.push({
        ...row,
        created: dayKey(l.createdAt),
        milestones: [...reached].filter(Boolean).join(", "),
      });
    }
    if (["Onboarded", "Lost", "No vendor"].includes(row.stage)) continue;
    const since =
      h?.stage === row.stage
        ? h.since
        : row.stage === "New" && !h
          ? l.createdAt
          : null;
    const age = since ? Math.max(0, Math.floor((now - since) / DAY)) : null;
    pipeline.push({ ...row, age, since: since ? dayKey(since) : null });
    const d = l.bdPlanning?.expectedOnboardingAt;
    if (d && row.stage !== "Future Reference") {
      const probability = l.bdPlanning.probability ?? null;
      forecast.push({
        ...row,
        date: dayKey(d),
        days: Math.round((dayStart(dayKey(d)) - today) / DAY),
        probability,
      });
    }
  }
  const breakdown = (map) =>
    Array.from(map, ([name, data]) => ({ name, ...data })).sort(
      (a, b) => b.accounts - a.accounts,
    );
  return {
    period,
    asOf: now,
    previousFrom: dayKey(before),
    previousTo: dayKey(new Date(+start - DAY)),
    current,
    previous,
    options: {
      owners: users.map((u) => ({ id: u._id, name: u.name })),
      industries: options("industry_name"),
      sources: options("lead_source"),
    },
    trend: Array.from(trend, ([day, m]) => ({ day, ...m })),
    ranking: Array.from(ranking, ([id, m]) => ({
      id,
      name: reps.get(id).name,
      ...m,
    })).sort(
      (a, b) =>
        b.onboardings - a.onboardings ||
        b.proposals - a.proposals ||
        b.connected - a.connected ||
        a.name.localeCompare(b.name),
    ),
    industries: breakdown(industries),
    sources: breakdown(sources),
    funnel,
    cohort,
    pipeline: pipeline.sort((a, b) => (b.age ?? -1) - (a.age ?? -1)),
    forecast: forecast.sort((a, b) => a.days - b.days),
  };
}
module.exports = { intelligence };
