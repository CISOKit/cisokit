import { sections, singleton } from "../../model.mjs";
import { can, staff } from "../../policy.mjs";

const receipts = "activity-receipts";
const identity = user => user.local ? "local" : "member:" + user.email.toLowerCase();
const modules = { "control-tests":"controls", "policy-versions":"policies", "policy-campaigns":"policies",
  "trust-rules":"trust-requests", "acknowledgements":"policies" };

export function projectEvent(event, user) {
  if (!staff(user.role)) return null;
  const {kind, record, action, id, updated} = event;
  const target = Object.hasOwn(modules, kind) ? modules[kind] : kind;
  const linked = Object.hasOwn(sections, target) && can(user.role,"read",target);
  const admin = user.role === "admin";
  if (!admin && (!linked || target === "trust-requests" || kind === "trust" &&
      ["download","view","acknowledge"].includes(action))) return null;
  const actor = String(event.actor || "System");
  const mine = actor.toLowerCase() === (user.local ? "operator" : user.email?.toLowerCase());
  const section = linked ? sections[target][0] : String(kind || "Workspace").replaceAll("-", " ");
  const href = linked ? "/" + target + (record && target === kind && record !== singleton
    ? "#" + encodeURIComponent(record) : "") : undefined;
  return {id, updated, section, href, action:String(action || "change").replaceAll("-", " "),
    actor: mine ? "You" : admin ? actor : actor === "System" ? actor : "Workspace member",
    notification: !mine && linked && !["view","download"].includes(action)};
}

export async function activity(db, user, history = false) {
  const account = identity(user);
  const [events, states] = await Promise.all([
    history ? db.list("events") : db.listRecent("events", 200), db.list(receipts)
  ]);
  const read = new Set(states.find(r => r.account === account)?.read);
  return events.map(e => projectEvent(e,user)).filter(Boolean).map(e => ({...e, read:read.has(e.id)}));
}

export async function markRead(db, user, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 200 || ids.some(id => typeof id !== "string")) return 400;
  return db.withCollectionLock(async store => {
    const account = identity(user);
    const allowed = new Set((await store.listRecent("events",200))
      .filter(e => projectEvent(e,user)?.notification).map(e => e.id));
    if (ids.some(id => !allowed.has(id))) return 409;
    const state = (await store.list(receipts)).find(r => r.account === account);
    const read = [...new Set([...(state?.read || []), ...ids])].filter(id => allowed.has(id));
    await store.put(receipts,{account,read},state?.id);
    return 200;
  });
}

export function mountActivity(app,{db,staffOnly}) {
  app.get("/api/activity",staffOnly,async (req,res) => {
    const history = req.query.history === "1";
    const rows = await activity(db,req.user,history);
    const notifications = rows.filter(r => r.notification);
    const unread = notifications.filter(r => !r.read).length;
    if (req.query.count === "1") return res.json({unread});
    const q = String(req.query.q || "").trim().toLowerCase().slice(0,100);
    const filtered = (history ? rows : notifications).filter(r =>
      [r.section,r.action,r.actor,r.href].join(" ").toLowerCase().includes(q));
    const offset = Math.max(0, Number.parseInt(req.query.offset,10) || 0);
    res.json({unread, total:filtered.length, items:filtered.slice(offset,offset+25)});
  });
  app.post("/api/activity/read",staffOnly,async (req,res) => {
    const status = await markRead(db,req.user,req.body?.ids);
    if (status !== 200) return res.sendStatus(status);
    res.json({ok:true});
  });
}
