const Lead = require("../models/Lead");
const Task = require("../models/Task");
const Activity = require("../models/LeadActivity");
const service = require("./bdMonitoringService");

const escape = value => value.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
const active = { $nin: ["incomplete", "rejected"] };

async function search(access, sourceId, query) {
  await service.accessibleLead(access, sourceId);
  if (typeof query !== "string" || !query.trim() || query.length > 150)
    service.fail("Search by company name or domain.");
  const match = new RegExp(escape(query.trim()), "i");
  return Lead.find({
    $and: [service.leadQuery(access), {
      _id: { $ne: sourceId }, status: active,
      $or: [{ company_name: match }, { website_url: match }],
    }],
  }).select("company_name website_url industry_name").sort({ company_name: 1, _id: 1 }).limit(25).lean();
}

async function createDestination(access, fields, session) {
  const read = key => {
    const value = fields[key] ?? "";
    if (typeof value !== "string" || value.length > 300) service.fail("Invalid company details.");
    return value.trim();
  };
  const name = read("company_name");
  const site = read("website_url").toLowerCase();
  if (!name || !site) service.fail("Enter the company name and website.");
  let domain;
  try {
    const url = new URL(/^https?:\/\//.test(site) ? site : "https://" + site);
    if (url.username || url.password || !url.hostname.includes(".")) throw new Error();
    domain = url.hostname.replace(/^www\./, "");
  } catch { service.fail("Enter a valid company website."); }
  if (await Lead.exists({ $or: [
    { company_name: new RegExp("^\\s*" + escape(name) + "\\s*$", "i") },
    { website_url: new RegExp("^(https?://)?(www\\.)?" + escape(domain) + "([/?#:]|$)", "i") },
  ] }).session(session)) service.fail("Company already exists. Search for it or ask an admin for access.", 409);
  return new Lead({
    company_name: name, website_url: site, industry_name: read("industry_name"),
    company_size: read("company_size"), assignedBy: access.id, assignedTo: [access.id],
    createdBy: access.id, status: "approved", stage: "New",
  });
}

function overlaps(a, b) {
  const phones = p => [p.phone, p.alternate_phone].map(n => (n || "").replace(/\D/g, "")).filter(Boolean);
  const norm = s => (s || "").trim().toLowerCase();
  const linkedin = p => norm(p.linkedin_url).replace(/^(https?:\/\/)?(www\.)?/, "").split(/[?#]/)[0].replace(/\/$/, "");
  return String(a._id) === String(b._id) || phones(a).some(n => phones(b).includes(n)) ||
    (norm(a.email) && norm(a.email) === norm(b.email)) ||
    (linkedin(a) && linkedin(a) === linkedin(b));
}

async function move(access, source, body, session) {
  const person = source.points_of_contact.find(p => String(p._id) === body.pocId);
  if (!person || ["pending", "rejected"].includes(person.approvalStatus))
    service.fail("Approved contact not found. Refresh the company.", 404);
  if (Boolean(body.destinationId) === Boolean(body.newCompany) || body.destinationId === String(source._id))
    service.fail("Choose a different company.");
  const target = body.newCompany
    ? await createDestination(access, body.newCompany, session)
    : await service.accessibleLead(access, body.destinationId, session);
  if (target._id.equals(source._id) || ["incomplete", "rejected"].includes(target.status))
    service.fail("Choose a different approved company.");
  if (target.points_of_contact.some(p => overlaps(person, p)))
    service.fail("This contact already matches a contact at the destination. Review it before moving.", 409);

  const label = person.name || "Contact";
  target.points_of_contact.push({
    _id: person._id, tags: person.tags, name: person.name, designation: person.designation,
    phone: person.phone, alternate_phone: person.alternate_phone, email: person.email,
    linkedin_url: person.linkedin_url, createdBy: person.createdBy, createdAt: person.createdAt,
    approvalStatus: "approved", stage: "New",
  });
  if (person.stakeholderNote) source.remarks.push({
    content: label + " · " + person.stakeholderNote, profile: {id: access.id, name: access.name},
  });
  source.points_of_contact.pull(person._id);
  await source.save({ session });
  await target.save({ session });
  await Task.updateMany({lead_id: source._id, poc_id: body.pocId, completed: false},
    { $set: { poc_id: null } }, {session});
  await Activity.create([
    {leadId: source._id, type: "POC Removed", description: label + " moved to " + target.company_name},
    {leadId: target._id, type: "POC Added", description: label + " moved from " + source.company_name},
  ].map(entry => ({...entry, performedBy: access.id, performedByName: access.name,
    metadata: {pocId: body.pocId}})), {session, ordered: true});
  return { destinationId: String(target._id), name: target.company_name };
}
module.exports = {search, move};
