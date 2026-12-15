const rules = require("./bdMonitoringRules");
const { fail } = require("./bdMonitoringService");

const labels = {
  active: "Actively Hiring",
  planned: "Planning to Hire",
  none: "Not Hiring",
  unknown: "Unknown",
  hold: "Hiring on Hold",
};

function parseHiring(value) {
  if (!value || typeof value.status !== "string" || !Object.hasOwn(labels, value.status))
    fail("Choose a valid hiring status.");
  const { status, vacancies, verifiedAt } = value;
  if (status !== "active") return { status };
  if (!Number.isSafeInteger(vacancies) || vacancies < 1 || vacancies > 1000000)
    fail("Enter a whole number of vacancies between 1 and 1,000,000.");
  if (!rules.validDay(verifiedAt) || verifiedAt > rules.dayKey())
    fail("Select a valid verification date up to today.");
  const result = { status, vacancies, verifiedAt };
  for (const key of ["role", "location", "source"]) {
    if (typeof value[key] !== "string" || !value[key].trim() || value[key].trim().length > 300)
      fail("Enter the hiring " + key + " (up to 300 characters).");
    result[key] = value[key].trim();
  }
  return result;
}

// Mandates represent confirmed openings. Never add reported vacancies to them.
function summarize(lead, mandates) {
  if (mandates?.active) return { hiring: "active", openPositions: mandates.positions };
  const report = lead.hiringReport;
  if (report?.status) return {
    hiring: report.status, openPositions: report.status === "active" ? report.vacancies : 0,
  };
  if (!mandates?.count && (lead.no_of_positions > 0 || lead.hiring_needs?.length))
    return { hiring: "planned", openPositions: Number(lead.no_of_positions) || 0 };
  return { hiring: "unknown", openPositions: 0 };
}

module.exports = { labels, parseHiring, summarize };
