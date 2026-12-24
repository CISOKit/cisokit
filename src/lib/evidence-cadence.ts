/**
 * evidence-cadence.ts: expected refresh cadence per control.
 *
 * Cadence values are in months, derived from typical SOC 2 / ISO auditor
 * expectations. Anything past cadence → stale. Anything > 75% of cadence →
 * refresh. Otherwise reusable.
 */

export type CadenceStatus = "reusable" | "refresh" | "stale" | "unknown";

// Framework-agnostic keyword → cadence (fallback layer)
const TOPIC_CADENCE: Array<{ re: RegExp; months: number; note: string }> = [
  { re: /access[-_ ]?review|uar/i, months: 3, note: "Quarterly access review" },
  { re: /pentest|penetration/i, months: 12, note: "Annual pentest" },
  { re: /vuln|vulnerability[-_ ]?scan/i, months: 1, note: "Monthly vuln scan" },
  { re: /risk[-_ ]?assessment/i, months: 12, note: "Annual risk assessment" },
  { re: /vendor[-_ ]?review|tprm|third[-_ ]?party/i, months: 12, note: "Annual vendor review" },
  { re: /security[-_ ]?awareness|sat[-_ ]?training/i, months: 12, note: "Annual training" },
  { re: /policy[-_ ]?acknowledg/i, months: 12, note: "Annual policy attestation" },
  {
    re: /backup[-_ ]?test|restore[-_ ]?test|dr[-_ ]?test/i,
    months: 12,
    note: "Annual restore test",
  },
  { re: /tabletop|ir[-_ ]?exercise/i, months: 12, note: "Annual IR tabletop" },
  { re: /background[-_ ]?check|bgc/i, months: 24, note: "At hire (2yr shelf life)" },
  { re: /performance[-_ ]?review/i, months: 12, note: "Annual review" },
  {
    re: /change[-_ ]?management|pull[-_ ]?request|code[-_ ]?review/i,
    months: 3,
    note: "Sampled quarterly",
  },
  { re: /incident/i, months: 12, note: "As-they-occur; refreshed annually" },
];

// SOC 2 CC control → cadence (in months). Uses auditor-typical sampling windows.
const SOC2_CADENCE: Record<string, { months: number; note: string }> = {
  "CC1.1": { months: 12, note: "Annual:reissue with updated org signatures" },
  "CC1.3": { months: 12, note: "Refresh org chart annually" },
  "CC1.4": { months: 24, note: "At-hire; 2yr shelf life" },
  "CC1.5": { months: 12, note: "Annual performance cycle" },
  "CC2.2": { months: 12, note: "Annual training + policy attestation" },
  "CC3.2": { months: 12, note: "Annual risk assessment refresh" },
  "CC3.3": { months: 12, note: "Annual fraud risk refresh" },
  "CC3.4": { months: 12, note: "Annual vendor risk refresh" },
  "CC4.1": { months: 12, note: "Annual internal audit / CSA" },
  "CC5.3": { months: 12, note: "Annual policy reissue" },
  "CC6.1": { months: 3, note: "Quarterly access reviews expected" },
  "CC6.2": { months: 3, note: "Quarterly sample of onboarding/offboarding" },
  "CC6.3": { months: 3, note: "Quarterly privileged access review" },
  "CC6.4": { months: 12, note: "Annual physical access review" },
  "CC6.6": { months: 12, note: "Annual firewall / boundary review" },
  "CC6.7": { months: 12, note: "Annual encryption config attestation" },
  "CC6.8": { months: 6, note: "Semi-annual MDM / endpoint inventory" },
  "CC7.1": { months: 1, note: "Monthly vuln scan; annual pentest" },
  "CC7.2": { months: 6, note: "Semi-annual monitoring config review" },
  "CC7.3": { months: 12, note: "Annual anomaly review" },
  "CC7.4": { months: 12, note: "Annual IR tabletop + as-occurring reports" },
  "CC7.5": { months: 12, note: "Annual DR / restore test" },
  "CC8.1": { months: 3, note: "Quarterly change-mgmt sample" },
  "CC9.1": { months: 12, note: "Annual insurance renewal" },
  "CC9.2": { months: 12, note: "Annual subservice review" },
  "A1.1": { months: 6, note: "Semi-annual capacity review" },
  "A1.2": { months: 12, note: "Annual restore test" },
  "A1.3": { months: 12, note: "Annual DR plan review" },
  "C1.1": { months: 12, note: "Annual data classification review" },
  "C1.2": { months: 12, note: "Annual retention/disposal review" },
  "P1.1": { months: 12, note: "Annual privacy notice review" },
};

export function cadenceForControl(
  framework: string | null | undefined,
  controlId: string | null | undefined,
  pathHint?: string,
): { months: number; note: string } {
  const fw = (framework ?? "").toLowerCase();
  const cid = (controlId ?? "").toUpperCase();

  if (fw === "soc2" && SOC2_CADENCE[cid]) return SOC2_CADENCE[cid];

  if (pathHint) {
    for (const t of TOPIC_CADENCE) {
      if (t.re.test(pathHint)) return { months: t.months, note: t.note };
    }
  }
  // Sensible framework defaults
  if (fw === "pci") return { months: 3, note: "PCI typically quarterly evidence" };
  if (fw === "iso27001") return { months: 12, note: "ISO annual with sampled ops evidence" };
  if (fw === "hipaa") return { months: 12, note: "Annual HIPAA review" };
  return { months: 12, note: "Annual refresh (default)" };
}

/** Compute status given latest evidence date + cadence expectation. */
export function statusForAge(
  latestEvidenceDate: string | null | undefined,
  cadenceMonths: number,
): { status: CadenceStatus; ageMonths: number | null } {
  if (!latestEvidenceDate) return { status: "unknown", ageMonths: null };
  const then = new Date(latestEvidenceDate).getTime();
  if (Number.isNaN(then)) return { status: "unknown", ageMonths: null };
  const ageMonths = (Date.now() - then) / (1000 * 60 * 60 * 24 * 30.44);
  if (ageMonths > cadenceMonths) return { status: "stale", ageMonths };
  if (ageMonths > cadenceMonths * 0.75) return { status: "refresh", ageMonths };
  return { status: "reusable", ageMonths };
}

export function formatAge(months: number | null): string {
  if (months == null) return "Not set";
  if (months < 1) return "< 1 mo";
  if (months < 12) return `${Math.round(months)} mo`;
  const yrs = months / 12;
  return `${yrs.toFixed(yrs >= 10 ? 0 : 1)} yr`;
}
