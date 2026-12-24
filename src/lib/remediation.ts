// Remediation helpers: what an action is linked to, which open work comes first,
// and the cross-module "My open items" queue. Pure functions, so tests and SSR share them.

type Row = Record<string, string>;

const DAY = 86400000;

export type LinkKind = "control" | "evidence" | "risk" | "access";

export interface ActionLink {
  kind: LinkKind;
  /** Linked record ID. */
  id: string;
  /** Kind label, for example "Control". */
  label: string;
  /** Linked record title, or the kind label when the record cannot be read. */
  title: string;
  /** Route link. Controls open the Control Compliance Playbook. */
  href: string;
}

export interface LinkSources {
  controls?: Row[];
  evidence?: Row[];
  risks?: Row[];
  access?: Row[];
}

const LINKS: { kind: LinkKind; label: string; page: string; source: keyof LinkSources }[] = [
  { kind: "control", label: "Control", page: "controls", source: "controls" },
  { kind: "evidence", label: "Evidence", page: "evidence-vault", source: "evidence" },
  { kind: "risk", label: "Risk", page: "risks", source: "risks" },
  { kind: "access", label: "Access decision", page: "access", source: "access" },
];

/** Plain route links. Hash links keep every href a known route for the link checks. */
export function recordHref(page: string, id: string, href: (key: string) => string = key => "/" + key): string {
  return page === "controls"
    ? href(page) + "#control=" + encodeURIComponent(id)
    : href(page) + "#" + encodeURIComponent(id);
}

/** The record a remediation action was raised from, or null for a standalone action. */
export function linkedTo(row: Row, sources: LinkSources = {}, href?: (key: string) => string): ActionLink | null {
  for (const { kind, label, page, source } of LINKS) {
    const id = row[kind];
    if (!id) continue;
    const record = sources[source]?.find(item => item.id === id);
    return { kind, id, label, title: record?.title || label, href: recordHref(page, id, href) };
  }
  return null;
}

export const isClosed = (status?: string) => /^(done|closed|complete|completed|resolved)$/i.test(status || "");

export type ActionUrgency = "Overdue" | "No owner" | "Due soon" | "Open" | "Closed";

const addDays = (day: string, days: number) => new Date(Date.parse(day + "T00:00:00Z") + days * DAY).toISOString().slice(0, 10);

/** Overdue first, then unowned, then due within a week. */
export function actionUrgency(row: Row, today: string): ActionUrgency {
  if (isClosed(row.Status)) return "Closed";
  const due = row["Due date"] || "";
  if (due && due < today) return "Overdue";
  if (!(row.Owner || "").trim()) return "No owner";
  if (due && due <= addDays(today, 7)) return "Due soon";
  return "Open";
}

const URGENCY: ActionUrgency[] = ["Overdue", "No owner", "Due soon", "Open", "Closed"];

/** Stable order for the Remediation list: urgency, then earliest due date, then title. */
export function actionSort<T extends Row>(rows: T[], today: string): T[] {
  return rows
    .map((row, index) => ({ row, index, rank: URGENCY.indexOf(actionUrgency(row, today)) }))
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      const left = a.row["Due date"] || "", right = b.row["Due date"] || "";
      if (left !== right) return !left ? 1 : !right ? -1 : left.localeCompare(right);
      return a.index - b.index;
    })
    .map(item => item.row);
}

/* -------------------------------------------------------------------------- */
/* My open items: one queue across modules.                                   */
/* -------------------------------------------------------------------------- */

export type OpenItemType = "Action" | "Control" | "Evidence" | "Risk" | "Access review" | "Auditor request";

export interface OpenItem extends Row {
  id: string;
  title: string;
  Owner: string;
  "Due date": string;
  type: OpenItemType;
  /** Status label, for example "Failed test". */
  reason: string;
  detail: string;
  href: string;
}

export interface OpenItemLists {
  controls?: Row[];
  actions?: Row[];
  "evidence-vault"?: Row[];
  risks?: Row[];
  access?: Row[];
  auditor?: Row[];
}

/** Lower comes first. Anything a reviewer would flag leads. */
const REASON_RANK: Record<string, number> = {
  Overdue: 0, "Failed test": 1, "Review overdue": 1, "Acceptance expired": 1, Missing: 2, Stale: 2,
  "No owner": 3, "Auditor request": 3, "Due soon": 4, "Review due": 4, "Not tested": 5, "Decision pending": 5, Open: 6,
};

export function openItems(lists: OpenItemLists, today: string, href?: (key: string) => string): OpenItem[] {
  const items: OpenItem[] = [];
  const soon = addDays(today, 30);
  const push = (type: OpenItemType, page: string, row: Row, reason: string, detail: string, owner = row.Owner || "", due = "") =>
    items.push({ id: page + ":" + row.id, title: row.title || type, Owner: owner, "Due date": due, type, reason, detail,
      href: recordHref(page, row.id, href) });
  for (const a of lists.actions || []) {
    const urgency = actionUrgency(a, today);
    if (urgency === "Closed") continue;
    push("Action", "actions", a, urgency, a.Status ? "Status " + a.Status + "." : "Remediation action.", a.Owner, a["Due date"] || "");
  }
  for (const c of lists.controls || []) {
    const result = c["Test result"];
    if (result === "Failed" || result === "Error") push("Control", "controls", c, "Failed test", "The last test did not pass. Open the playbook to fix it.");
    else if (!c.Owner) push("Control", "controls", c, "No owner", "Assign an owner so someone is accountable for the test.");
    else if (result !== "Passed") push("Control", "controls", c, "Not tested", "Run the test procedure and record the result.");
  }
  for (const e of lists["evidence-vault"] || [])
    if (["Stale", "Missing", "Due soon"].includes(e.freshness))
      push("Evidence", "evidence-vault", e, e.freshness,
        e.freshness === "Missing" ? "Upload the first file." : e.freshness === "Stale" ? "Past the control cadence. Upload a new version." : "Plan the next upload.");
  for (const r of lists.risks || []) {
    const review = r["Review date"] || "";
    if (r.acceptance === "Expired") push("Risk", "risks", r, "Acceptance expired", "Reassess the risk before renewing.", r.Owner, review);
    else if (review && review < today) push("Risk", "risks", r, "Review overdue", "Review likelihood, impact and treatment.", r.Owner, review);
    else if (review && review <= soon) push("Risk", "risks", r, "Review due", "Review within 30 days.", r.Owner, review);
  }
  for (const a of lists.access || [])
    if (!a.Decision || a.Decision === "Pending")
      push("Access review", "access", a, "Decision pending", [a.Account, a.System].filter(Boolean).join(" on ") || "Approve or reject this account.", a.Reviewer || "");
  for (const q of lists.auditor || []) {
    const answered = ["Submitted", "Accepted"].includes(q.Status) || (!!q.Response && q.Status !== "Returned");
    if (answered) continue;
    const due = q["Due date"] || "";
    push("Auditor request", "auditor", q, due && due < today ? "Overdue" : "Auditor request",
      q["Evidence request"] || "Respond to the auditor.", q.Owner || "", due);
  }
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => (REASON_RANK[a.item.reason] ?? 9) - (REASON_RANK[b.item.reason] ?? 9) ||
      (a.item["Due date"] || "9999").localeCompare(b.item["Due date"] || "9999") || a.index - b.index)
    .map(({ item }) => item);
}
