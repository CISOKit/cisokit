/** Access review decisions and scoped audit discussion. */
import { createHash, randomUUID } from "node:crypto";
import { assignedAudit, assignedRequest } from "./workflows.mjs";
import { mountEvidenceReviews } from "./uplift/evidence-storage/review.mjs";
import { staff } from "./policy.mjs";

const normalize = value => (value || "").trim().toLowerCase();
const scope = row => JSON.stringify([row.System, row.campaignId || row.campaign || "", normalize(row.Reviewer)]);
const matches = (row, actor) => normalize(row.Account) === normalize(actor);
const eligible = (row, user, actor) => !matches(row,actor) &&
  (user.role === "admin" || (user.role === "editor" && normalize(row.Reviewer) === normalize(actor)));

export function accessEdit(data, previous) {
  delete data.attestation;
  delete data.reconciliation;
  // A label edit or repeated bulk decision leaves the signed facts intact.
  // Preserve missing legacy fields as well, since they participate in the hash.
  if (previous && scope(data) === scope(previous) && data.Account === previous.Account &&
      data.Decision === previous.Decision && (data.Exception || "") === (previous.Exception || "")) {
    data.Exception = previous.Exception;
    data.revision = previous.revision;
    if (previous.attestation) data.attestation = previous.attestation;
  } else {
    data.revision = randomUUID();
  }
  if (previous?.reconciliation && data.Decision === "Rejected" && previous.Decision === data.Decision &&
      data.System === previous.System && normalize(data.Account) === normalize(previous.Account))
    data.reconciliation = previous.reconciliation;
}

// Run under the collection lock. Retire signatures on other members too,
// so moving an account out and back cannot revive an earlier signature.
export async function invalidateReviews(store, changed, actor) {
  const scopes = new Set(changed.map(scope));
  if (!scopes.size) return;
  for (const row of await store.list("access")) {
    if (row.attestation && scopes.has(scope(row)))
      await save(store, "access", row, {attestation:undefined}, "invalidate", actor);
  }
}

// Bind the signature to every decision and the exact membership of this review.
function review(rows, user, actor) {
  const counts = {approved:0, revoked:0, exceptions:0, pending:0};
  const hash = createHash("sha256");
  for (const r of rows) {
    hash.update(JSON.stringify([r.id, r.revision, scope(r), r.Account, r.Decision, r.Exception]));
    if (r.Decision === "Rejected") counts.revoked++;
    else if (r.Decision !== "Approved") counts.pending++;
    else if (r.Exception) counts.exceptions++;
    else counts.approved++;
  }
  const revision = hash.digest("hex");
  const attestation = rows[0].attestation;
  return {revision, counts, members:rows.map(r => r.id), canAttest:!counts.pending && rows.every(r => r.Account && eligible(r,user,actor)),
    attestation:attestation?.revision === revision ? attestation : null};
}

export function accessRows(rows, user, actor) {
  const groups = new Map();
  for (const row of rows) {
    const key = scope(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const reviews = new Map();
  for (const group of groups.values()) {
    group.sort((a,b) => a.id.localeCompare(b.id));
    reviews.set(group[0].id, review(group,user,actor));
  }
  return rows.map(({attestation, ...r}) => ({...r, review:reviews.get(r.id),
    canVerify:r.Decision === "Rejected" && !!r.Account && eligible(r,user,actor)}));
}

async function save(store, kind, row, patch, action, actor) {
  const {id,updated,...data} = row;
  await store.put("history", {kind, previous:row});
  await store.put(kind, {...data,...patch}, id);
  await store.put("events", {title:action + " " + kind, action, kind, record:id, actor});
}

export function mountReviews(app, {db, actorOf, evidenceLocked, returned, readEvidence}) {
  mountEvidenceReviews(app,{db,actorOf,readEvidence});
  for (const action of ["attest","verify"]) {
    app.post("/api/access/:id/" + action, async (req,res) => {
      if (!["admin","editor"].includes(req.user.role)) return res.sendStatus(403);
      const actor = actorOf(req.user);
      const value = req.body?.[action === "attest" ? "statement" : "note"];
      if (typeof value !== "string" || !value.trim() || value.length > 4000) return res.sendStatus(400);
      const status = await db.withCollectionLock(async store => {
        const rows = await store.list("access");
        const row = rows.find(r => r.id === req.params.id);
        if (!row) return 404;
        if (!eligible(row,req.user,actor)) return 403;
        if (!row.Account) return 409;
        const at = new Date().toISOString();
        if (action === "verify") {
          if (row.Decision !== "Rejected" || row.reconciliation || req.body.revision !== (row.revision ?? null)) return 409;
          await save(store,"access",row,{reconciliation:{verifiedBy:actor,at,note:value.trim()}},action,actor);
        } else {
          const group = rows.filter(r => scope(r) === scope(row)).sort((a,b) => a.id.localeCompare(b.id));
          if (group.some(r => matches(r,actor))) return 403;
          const {revision,counts,canAttest,attestation} = review(group,req.user,actor);
          if (!canAttest || attestation || req.body.revision !== revision) return 409;
          await save(store,"access",group[0],{attestation:{reviewer:actor,statement:value.trim(),at,revision,counts}},action,actor);
        }
        return 200;
      });
      if (status !== 200) return res.sendStatus(status);
      res.json({ok:true});
    });
  }

  for (const action of ["comment","return"]) {
    app.post("/api/auditor/:id/" + action, async (req,res) => {
      const {role} = req.user;
      if (role !== "auditor" && !(action === "comment" ? staff(role) : role === "admin")) return res.sendStatus(403);
      let control, requester;
      const author = actorOf(req.user);
      const status = await db.transaction(async store => {
        const row = await store.lockRecord("auditor",req.params.id);
        if (!row || (role === "auditor" && !assignedRequest(req.user,row))) return 404;
        // Request before audit matches acceptance and serializes comments with closure.
        const audit = row.Audit && await store.lockRecord("audits",row.Audit);
        if (role === "auditor" && !assignedAudit(req.user,audit)) return 404;
        if (audit?.closedAt) return 409;
        const message = req.body?.[action === "return" ? "reason" : "message"];
        if (typeof message !== "string" || !message.trim() || message.length > 4000) return 400;
        const patch = {comments:[...(row.comments || []), {author,role,at:new Date().toISOString(),message:message.trim(),action}]};
        if (action === "return") {
          if (row.Status !== "Responded" || await evidenceLocked(store,"auditor",row)) return 409;
          control = audit?.Control;
          requester = row["Auditor email"];
          patch.Status = "Returned";
        }
        await save(store,"auditor",row,patch,action,author);
        return 200;
      });
      if (status !== 200) return res.sendStatus(status);
      const email = role === "admin" && action === "return" && req.body?.sendEmail === true
        ? await returned(control,requester).catch(()=>({attempted:0,sent:0})) : undefined;
      res.json({ok:true,email});
    });
  }
}
