export const hiringLabels = {
  active: "Actively Hiring",
  planned: "Planning to Hire",
  none: "Not Hiring",
  unknown: "Unknown",
  hold: "Hiring on Hold",
};
export type HiringStatus = keyof typeof hiringLabels;
export interface HiringReport {
  status: HiringStatus;
  role?: string;
  vacancies?: number;
  location?: string;
  source?: string;
  verifiedAt?: string;
}
export function hiringColor(status: HiringStatus) {
  return {active: "#047857", planned: "#996500", none: "#b91c1c", unknown: "#526685", hold: "#c2410c"}[status];
}
