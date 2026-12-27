import { createHash, randomUUID } from "node:crypto";
import { validDate } from "../../audit-period.mjs";
import { emailPattern } from "../../workflows.mjs";
import { addDays, engagementOf, LIMITS, scopeControls } from "../audits/engagement.mjs";
import { fields, parseCsv, validMapping } from "./csv.mjs";

const normalize = value => String(value || "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
const limits = [LIMITS.title, LIMITS.request, 10, LIMITS.assignee, 300, 16000, 16000];
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function prepare({ headers, records }, mapping, audit, controls, existing) {
  const scope = new Set(scopeControls(audit));
  const byId = new Map(), byTitle = new Map();
  for (const control of controls) {
    if (!scope.has(control.id)) continue;
    byId.set(control.id, control);
    const name = normalize(control.title);
    byTitle.set(name, byTitle.has(name) ? null : control);
  }
  const titles = new Set(existing.filter(r => r.Audit === audit.id).map(r => normalize(r.title)));
  const seen = new Map();
  const deadline = addDays(new Date().toISOString().slice(0, 10), engagementOf(audit).responseDays);
  return records.map(({ line, cells }) => {
    const errors = [];
    if (cells.length !== headers.length) errors.push("Expected " + headers.length + " columns, found " + cells.length + ".");
    const values = mapping.map((index, i) => {
      const value = cells[index] || "";
      if (value.length > limits[i]) errors.push(fields[i] + " exceeds " + limits[i] + " characters.");
      return value;
    });
    const [title, request, due, assignee, control, sample, method] = values;
    if (!title) errors.push("Enter a title.");
    if (!request) errors.push("Describe the evidence needed.");
    if (due && !validDate(due)) errors.push("Use a valid due date in YYYY-MM-DD format.");
    const key = normalize(title);
    if (key && titles.has(key)) errors.push("This title already exists in this engagement.");
    if (key && seen.has(key)) errors.push("Duplicate title from line " + seen.get(key) + ".");
    else if (key) seen.set(key, line);

    const match = control ? byId.get(control) ?? byTitle.get(normalize(control)) : byId.get(audit.Control);
    if (!match) errors.push(match === null ? "Ambiguous control. Use its ID." : "Choose a control in this engagement.");
    const data = {
      title, "Evidence request": request, "Due date": due || deadline, assignee,
      Control: match?.id || "", Sample: sample, Method: method || "Requested by the audit lead",
      Audit: audit.id, "Auditor email": audit["Auditor email"], Status: "Open", Response: "",
    };
    return { line, data, errors, controlTitle: match?.title || control };
  });
}

export function mountBulkPbc(app, { db, actorOf, adminOnly }) {
  app.post("/api/audits/:id/pbc/:operation", adminOnly, async (req, res) => {
    const { id, operation } = req.params;
    if (!uuid.test(id) || !["preview", "commit"].includes(operation)) return res.sendStatus(404);
    const { csv, mapping, revision } = req.body ?? {};
    let file;
    try { file = parseCsv(csv); }
    catch { return res.sendStatus(400); }
    if (!validMapping(mapping, file.headers.length)) return res.sendStatus(400);
    const actor = actorOf(req.user);
    const result = await db.transaction(async store => {
      // Serialize with closure, request creation and other imports before checking duplicates.
      const audit = await store.lockRecord("audits", id, true);
      if (!audit) return null;
      if (audit.closedAt) return { problem: "This engagement is closed." };
      if (!emailPattern.test(audit["Auditor email"] || ""))
        return { problem: "Assign a valid auditor email in Audit Manager first." };
      const rows = prepare(file, mapping, audit, await store.list("controls"), await store.list("auditor"));
      const invalid = rows.some(row => row.errors.length);
      const current = createHash("sha256").update(JSON.stringify([actor, audit.updated, audit.title, rows])).digest("hex");
      if (operation === "preview" || invalid || revision !== current) {
        return {
          rows, revision: invalid ? null : current, auditor: audit["Auditor email"], title: audit.title,
          ...(operation === "commit" && { problem: "Nothing was imported. Review the updated preview." }),
        };
      }
      const batch = randomUUID();
      for (const { data, line } of rows) {
        const record = await store.put("auditor", data);
        await store.put("events", {
          title: "Import audit request", action: "create", kind: "auditor", record, actor, batch, line, audit: id,
        });
      }
      return { created: rows.length, batch };
    });
    if (!result) return res.sendStatus(404);
    return res.json(result);
  });
}
