import { createHash, randomBytes, randomUUID } from "node:crypto";
import { vendorStatus } from "../../workflows.mjs";
import { validAssignment } from "./assignment.mjs";

const links = "supplier-links";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const digest = value => createHash("sha256").update(value).digest("hex");
const valid = (value, limit) => typeof value === "string" && value.length <= limit &&
  !/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]/u.test(value);
const pending = round => round.items.filter(item => item.status !== "Accepted");
const stamp = vendor => vendor.updated.toISOString();
const activeLink = (link,vendor) => !!link?.digest && link.version === stamp(vendor) &&
  link.revision === vendor.vendorRevision && Date.parse(link.expires) > Date.now();
const log = (store, record, action, actor, kind = "vendors", index) =>
  store.put("events", { title:action, action, kind, record, actor, index });
function send(res, result) {
  return typeof result === "number" ? res.sendStatus(result) : res.json(result);
}

export function summarizeRun({id,title,createdAt,rows}) {
  const approved = rows.filter(r => r.state === "Approved").length;
  const open = rows.filter(r => r.state !== "Approved" && r.assignee);
  return {id,title,createdAt,approved,total:rows.length,owners:[...new Set(open.map(r => r.assignee))],
    due:open.map(r => r.due).filter(Boolean).sort()[0]};
}

export function mountCollaboration(app, {db, staffOnly, vendorWriter, actorOf, origin, linkOriginReady}) {
  const guards = [staffOnly, vendorWriter];
  app.get("/api/vendors/reassessment-versions", staffOnly, async (_req,res) => {
    const vendors = await db.list("vendors");
    res.json(vendors.map(({id,updated}) => ({id,updated})));
  });
  app.get("/api/answer-library", ...guards, async (req,res) => {
    const search = req.query.q ?? "";
    const offset = req.query.offset ?? "0";
    if (!valid(search,160) || typeof offset !== "string" || !/^\d{1,9}$/.test(offset)) return res.sendStatus(400);
    let skip = Number(offset);
    const matches = [];
    for (const run of await db.list("questionnaire-runs")) {
      for (const [index,row] of run.rows.entries()) {
        if (!row.library || row.state !== "Approved") continue;
        const {question,reply,domain,reviewer,approvedAt} = row;
        if (![question,reply,domain,run.title].some(s => s?.toLowerCase().includes(search.trim().toLowerCase()))) continue;
        if (skip > 0) { skip--; continue; }
        matches.push({id:run.id,title:run.title,index,question,reply,domain,reviewer,approvedAt});
        if (matches.length === 51) return res.json(matches);
      }
    }
    res.json(matches);
  });

  app.post("/api/questionnaires/:id/collaborate", ...guards, async (req,res) => {
    const {index,revision,action,assignee,due,note,library} = req.body ?? {};
    if (!uuid.test(req.params.id) || !Number.isSafeInteger(index) || index < 0) return res.sendStatus(400);
    const actor = actorOf(req.user);
    send(res, await db.transaction(async store => {
      const run = await store.lockRecord("questionnaire-runs",req.params.id);
      const row = run?.rows[index];
      if (!row) return 404;
      if (revision !== run.revision) return 409;
      if (action === "assign") {
        if (!validAssignment(assignee,due)) return 400;
        Object.assign(row,{assignee:assignee.trim(),due});
      } else if (action === "comment") {
        if (!valid(note,2000) || !note.trim() || (row.notes?.length ?? 0) >= 100) return 400;
        (row.notes ??= []).push({actor,at:new Date().toISOString(),note:note.trim()});
      } else if (action === "library") {
        if (row.state !== "Approved" || typeof library !== "boolean") return 400;
        row.library = library;
      } else return 400;
      run.revision++;
      const {id,updated,...data} = run;
      await store.put("questionnaire-runs",data,id);
      await log(store,id,action+" questionnaire reply",actor,"questionnaire-runs",index);
      return run;
    }));
  });

  app.post("/api/vendors/:id/supplier-link", ...guards, async (req,res) => {
    const {id} = req.params;
    const {action,updated,message} = req.body ?? {};
    if (!uuid.test(id)) return res.sendStatus(400);
    send(res, await db.transaction(async store => {
      const vendor = await store.lockRecord("vendors",id,true);
      if (!vendor) return 404;
      if (updated !== stamp(vendor)) return 409;
      const current = await store.lockRecord(links,id);
      const active = activeLink(current,vendor);
      if (action === "status") return {expires:active ? current.expires : null};
      const actor = actorOf(req.user);
      if (action === "revoke") {
        if (!active) return 409;
        await store.put(links,{revokedAt:new Date().toISOString()},id);
        await log(store,id,"Revoked supplier link",actor);
        return {expires:null};
      }
      const round = vendor.rounds?.at(-1);
      if (action !== "issue" || !round || !pending(round).length || !valid(message,2000)) return 400;
      if (!linkOriginReady()) return 503;
      const token = id+"."+randomBytes(32).toString("hex");
      const expires = new Date(Date.now()+7*86400000).toISOString();
      await store.put(links,{digest:digest(token),version:updated,revision:vendor.vendorRevision,expires,message:message.trim()},id);
      await log(store,id,"Issued supplier link",actor);
      return {url:origin+"/supplier-response#"+token,expires};
    }));
  });
}

// A link is valid only against the exact vendor snapshot its issuer saw.
// Serialize submission, rotation and revocation by locking the vendor first.
export function mountSupplierResponse(app, {db,limit}) {
  app.post("/api/public/supplier-response",limit,async (req,res) => {
    const {token,answers,action} = req.body ?? {};
    if (typeof token !== "string" || token.length !== 101 || !uuid.test(token.slice(0,36)) ||
        !/^\.[a-f0-9]{64}$/.test(token.slice(36))) return res.sendStatus(404);
    const id = token.slice(0,36);
    send(res,await db.transaction(async store => {
      const vendor = await store.lockRecord("vendors",id,true);
      const link = await store.lockRecord(links,id);
      const round = vendor?.rounds?.at(-1);
      if (!round || link?.digest !== digest(token) || !activeLink(link,vendor)) return 404;
      const items = pending(round);
      if (action === "read") return {message:link.message,expires:link.expires,questions:items.map(i => i.question)};
      if (action !== "submit" || !Array.isArray(answers) || answers.length !== items.length ||
          !answers.every(a => valid(a,16000) && a.trim())) return 400;
      const at = new Date().toISOString();
      await store.put("history",{kind:"vendors",previous:structuredClone(vendor)});
      const responses = items.map((item,i) => ({question:item.question,answer:answers[i].trim()}));
      (round.submissions ??= []).push({at,message:link.message,responses});
      items.forEach((item,i) => {
        Object.assign(item,{answer:responses[i].answer,status:"Answered",evidence:"",at});
        delete item.reviewer;
      });
      const {updated,id:record,...data} = vendor;
      data.vendorRevision = randomUUID();
      data["Questionnaire status"] = vendorStatus(round.items,data.Decision);
      await store.put("vendors",data,id);
      await store.put(links,{submittedAt:at},id);
      await log(store,id,"Submitted round "+round.number,"Supplier link");
      return {submittedAt:at};
    }));
  });
}
