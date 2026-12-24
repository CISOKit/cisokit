// Weekly Owner Digest: what each owner needs to do this week, grouped by owner.
// Export only. CISOKit never sends this digest by email; owners download or print it.
// Pure functions, so tests and the page share them.

import { csvDocument } from "./csv-cell";
import { actionUrgency, isClosed, recordHref } from "./remediation";

type Row = Record<string, string>;

const DAY = 86400000;
const addDays = (day: string, days: number) => new Date(Date.parse(day + "T00:00:00Z") + days * DAY).toISOString().slice(0, 10);

export const DIGEST_DISCLAIMER =
  "This digest lists open readiness work recorded in CISOKit. It is not legal advice, an accredited audit, or a formal certification. CISOKit does not send it by email; share it yourself.";

export const DIGEST_CATEGORIES = [
  "Controls to test",
  "Evidence to refresh",
  "Remediation actions",
  "Auditor requests",
  "Access decisions",
] as const;
export type DigestCategory = (typeof DIGEST_CATEGORIES)[number];

export interface DigestItem {
  category: DigestCategory;
  title: string;
  /** Plain status, for example "Overdue" or "Not tested". */
  status: string;
  /** YYYY-MM-DD or empty. */
  due: string;
  detail: string;
  href: string;
  urgent: boolean;
}

export interface OwnerDigest {
  owner: string;
  items: DigestItem[];
  counts: Record<DigestCategory, number>;
  urgent: number;
}

export interface DigestLists {
  controls?: Row[];
  "evidence-vault"?: Row[];
  actions?: Row[];
  auditor?: Row[];
  access?: Row[];
}

export const UNASSIGNED = "Unassigned";
const ownerOf = (value?: string) => (value || "").trim() || UNASSIGNED;

/** Next test date from the last test and cadence, or empty when either is missing. */
export function nextTestDue(control: Row): string {
  const last = Date.parse(control["Last tested"] || "");
  const days = Number(control["Cadence days"]);
  return Number.isFinite(last) && days > 0 ? new Date(last + days * DAY).toISOString().slice(0, 10) : "";
}

/** Every open item for the week, before grouping. */
export function digestItems(lists: DigestLists, today: string, href?: (key: string) => string): (DigestItem & { owner: string })[] {
  const week = addDays(today, 7);
  const items: (DigestItem & { owner: string })[] = [];
  const push = (owner: string, item: Omit<DigestItem, "href">, page: string, id: string) =>
    items.push({ owner: ownerOf(owner), ...item, href: recordHref(page, id, href) });

  for (const c of lists.controls || []) {
    const result = c["Test result"];
    const next = nextTestDue(c);
    const base = { category: "Controls to test" as const, title: c.title || "Control", due: next };
    if (result === "Failed" || result === "Error")
      push(c.Owner, { ...base, status: "Failed test", detail: "The last test did not pass. Fix the gap and test again.", urgent: true }, "controls", c.id);
    else if (!c["Last tested"] || result !== "Passed")
      push(c.Owner, { ...base, status: "Not tested", detail: "Run the test procedure and record the result.", urgent: false }, "controls", c.id);
    else if (next && next < today)
      push(c.Owner, { ...base, status: "Test overdue", detail: "The test cadence has passed. Test it again.", urgent: true }, "controls", c.id);
    else if (next && next <= week)
      push(c.Owner, { ...base, status: "Test due this week", detail: "Plan the next test.", urgent: false }, "controls", c.id);
  }
  for (const e of lists["evidence-vault"] || []) {
    const freshness = e.freshness || "";
    if (!["Stale", "Missing", "Due soon"].includes(freshness)) continue;
    push(e.Owner, {
      category: "Evidence to refresh", title: e.title || "Evidence", due: (e.expiresAt || "").slice(0, 10),
      status: freshness === "Due soon" ? "Expiring soon" : freshness,
      detail: freshness === "Missing" ? "Upload the first file or attestation." : freshness === "Stale"
        ? "Past the control cadence. Upload a new version." : "Upload a new version before it goes stale.",
      urgent: freshness !== "Due soon",
    }, "evidence-vault", e.id);
  }
  for (const a of lists.actions || []) {
    if (isClosed(a.Status)) continue;
    const urgency = actionUrgency(a, today);
    push(a.Owner, {
      category: "Remediation actions", title: a.title || "Action", due: a["Due date"] || "",
      status: urgency === "No owner" ? "Open" : urgency,
      detail: a.Status ? "Status " + a.Status + "." : "Remediation action.",
      urgent: urgency === "Overdue",
    }, "actions", a.id);
  }
  for (const q of lists.auditor || []) {
    const answered = ["Submitted", "Accepted"].includes(q.Status) || (!!q.Response && q.Status !== "Returned");
    if (answered || isClosed(q.Status)) continue;
    const due = q["Due date"] || "";
    push(q.Owner, {
      category: "Auditor requests", title: q.title || "Auditor request", due,
      status: due && due < today ? "Overdue" : q.Status === "Returned" ? "Returned" : "Open",
      detail: q["Evidence request"] || "Respond to the auditor.", urgent: (!!due && due < today) || q.Status === "Returned",
    }, "auditor", q.id);
  }
  for (const r of lists.access || []) {
    if (r.Decision && r.Decision !== "Pending") continue;
    push(r.Reviewer, {
      category: "Access decisions", title: r.title || "Access review", due: "", status: "Decision pending",
      detail: [r.Account, r.System].filter(Boolean).join(" on ") || "Approve or reject this account.", urgent: false,
    }, "access", r.id);
  }
  return items;
}

const emptyCounts = () => Object.fromEntries(DIGEST_CATEGORIES.map(c => [c, 0])) as Record<DigestCategory, number>;

/** One digest per owner. Owners with urgent work lead, then by item count; Unassigned comes last. */
export function ownerDigest(lists: DigestLists, today: string, href?: (key: string) => string): OwnerDigest[] {
  const groups = new Map<string, OwnerDigest>();
  for (const { owner, ...item } of digestItems(lists, today, href)) {
    const group = groups.get(owner) ?? { owner, items: [], counts: emptyCounts(), urgent: 0 };
    group.items.push(item);
    group.counts[item.category] += 1;
    if (item.urgent) group.urgent += 1;
    groups.set(owner, group);
  }
  const order = (i: DigestItem) => DIGEST_CATEGORIES.indexOf(i.category);
  for (const group of groups.values())
    group.items.sort((a, b) => Number(b.urgent) - Number(a.urgent) || order(a) - order(b) ||
      (a.due || "9999").localeCompare(b.due || "9999") || a.title.localeCompare(b.title));
  return [...groups.values()].sort((a, b) =>
    Number(a.owner === UNASSIGNED) - Number(b.owner === UNASSIGNED) ||
    b.urgent - a.urgent || b.items.length - a.items.length || a.owner.localeCompare(b.owner));
}

/** Plain English lead line for one owner. */
export function digestSummary(digest: OwnerDigest): string {
  const parts = DIGEST_CATEGORIES.filter(c => digest.counts[c] > 0)
    .map(c => digest.counts[c] + " " + c.toLowerCase());
  const total = digest.items.length;
  return (digest.owner === UNASSIGNED ? "No owner yet: " : digest.owner + " has ") +
    total + (total === 1 ? " open item" : " open items") +
    (digest.urgent ? ", " + digest.urgent + " urgent" : "") + ". " + parts.join(", ") + ".";
}

export const DIGEST_COLUMNS = ["Owner", "Category", "Item", "Status", "Due", "What to do", "Link"];

/** CSV with one row per item, grouped by owner, ending with the notice. */
export function digestCsv(digests: OwnerDigest[], today: string, origin = ""): string {
  return csvDocument([
    ["Weekly Owner Digest", "Week of " + today],
    DIGEST_COLUMNS,
    ...digests.flatMap(d => d.items.map(i => [d.owner, i.category, i.title, i.status, i.due, i.detail, origin + i.href])),
    [],
    ["Owner", "Open items", "Urgent", ...DIGEST_CATEGORIES],
    ...digests.map(d => [d.owner, d.items.length, d.urgent, ...DIGEST_CATEGORIES.map(c => d.counts[c])]),
    [],
    ["Notice", DIGEST_DISCLAIMER],
  ]);
}

function escapeHtml(value: unknown) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

/** Standalone print friendly HTML. No scripts, no external assets, colors follow the reader's theme. */
export function digestHtml(digests: OwnerDigest[], today: string, origin = ""): string {
  const total = digests.reduce((n, d) => n + d.items.length, 0);
  const urgent = digests.reduce((n, d) => n + d.urgent, 0);
  const sections = digests.map(d => `<section><h2>${escapeHtml(d.owner)}</h2><p>${escapeHtml(digestSummary(d))}</p>
    <table><thead><tr><th>Category</th><th>Item</th><th>Status</th><th>Due</th><th>What to do</th></tr></thead><tbody>${
      d.items.map(i => `<tr${i.urgent ? ' class="urgent"' : ""}><td>${escapeHtml(i.category)}</td><td><a href="${escapeHtml(origin + i.href)}">${
        escapeHtml(i.title)}</a></td><td>${escapeHtml(i.status)}</td><td>${escapeHtml(i.due || "Not set")}</td><td>${escapeHtml(i.detail)}</td></tr>`).join("")
    }</tbody></table></section>`).join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Weekly Owner Digest, week of ${escapeHtml(today)}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;margin:2rem;max-width:60rem}h1{margin:0 0 .25rem}h2{margin:1.75rem 0 .25rem;font-size:1.1rem}
table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border:1px solid;padding:.4rem .5rem;text-align:left;vertical-align:top;overflow-wrap:anywhere}
tr{break-inside:avoid}tr.urgent td:nth-child(3){font-weight:700}section{break-inside:avoid-page}.notice{margin-top:2rem;font-size:12px}</style>
<h1>Weekly Owner Digest</h1><p>Week of ${escapeHtml(today)}. ${total} open ${total === 1 ? "item" : "items"} across ${digests.length} ${digests.length === 1 ? "owner" : "owners"}, ${urgent} urgent.</p>
${sections || "<p>Nothing is waiting this week.</p>"}<p class="notice">${escapeHtml(DIGEST_DISCLAIMER)}</p></html>`;
}
