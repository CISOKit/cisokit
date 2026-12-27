import { createHash, randomUUID } from "node:crypto";
import { singleton } from "../../model.mjs";
import { staff } from "../../policy.mjs";
import { approvalScope, publication, publicStatus, publishable } from "../../trust-access.mjs";
import { eligibleStatement, emailPattern } from "../../workflows.mjs";

const kind = "trust-publication";
const digest = values => createHash("sha256").update(JSON.stringify(values)).digest("hex");
export const documentVersion = row => digest([row.id, row.revision, row.title, row.Statement,
  row.Audience, row.Readers, row["Approved email"], row.Control]);

export function validDocument(row) {
  if (row.Audience === "Private") return true;
  if (row.Audience === "Public") return publishable(row);
  return row.Audience === "NDA approved" &&
    (row.Readers === "Every approved reader" || emailPattern.test(row["Approved email"] || ""));
}

export async function review(db, settings = db.list(kind)) {
  const [pages, statements, vendors] = await Promise.all([settings, db.list("trust"), db.list("vendors")]);
  const page = pages.find(r => r.id === singleton);
  const items = [];
  for (const row of statements) {
    if (!row.title?.trim() || row.Audience === "Private" || !validDocument(row)) continue;
    const full = publishable(row);
    items.push({ id: row.id, key: documentVersion(row), title: row.title,
      type: full ? "Statement" : "Restricted title only",
      ...(full && { text: row.Statement, linked: !!row.Control }) });
  }
  for (const row of vendors) {
    if (row["Public subprocessor"] === "Yes" && row.title?.trim())
      items.push({ id: row.id, key: digest(["vendor", row.id, row.title]), title: row.title, type: "Subprocessor" });
  }
  return { page, items, statements, vendors };
}

export function selection({page, items}) {
  return { revision: page?.revision ?? null, published: page?.published === true, requestsOnly: !page,
    status: page?.status === true, updated: page?.updated, actor: page?.actor,
    items: items.map(item => ({...item, selected: page?.keys?.includes(item.key) === true})) };
}

export async function setPublication(db, body, actor) {
  if (typeof body?.published !== "boolean") return 400;
  return db.withCollectionLock(async store => {
    const {page, items} = await review(store);
    if (body.revision !== (page?.revision ?? null)) return 409;
    const {published} = body;
    const keys = published ? body.keys : page?.keys ?? [];
    if (published) {
      if (!Array.isArray(keys) || typeof body.status !== "boolean" || (!keys.length && !body.status)
          || new Set(keys).size !== keys.length) return 400;
      const available = new Set(items.map(i => i.key));
      if (keys.some(key => !available.has(key))) return 409;
    }
    const revision = randomUUID();
    const status = published ? body.status : page?.status === true;
    await store.put(kind, {revision, published, keys, status, actor}, singleton);
    const action = published ? "publish" : "unpublish";
    await store.put("events", {kind:"trust", action, title:action + " Trust Center", actor, record:singleton,
      revision, keys, status});
    return 200;
  });
}

export async function publicPage(db, catalog, probe, include = true) {
  const page = (await db.list(kind)).find(r => r.id === singleton);
  const empty = {statements:[], components:[], areas:[], counts:{}, subprocessors:[], updated:null};
  if (page?.published !== true) return {...empty, published:false, requestsOnly:!page};
  const {items, statements, vendors} = await review(db, [page]);
  const selected = new Set(page.keys);
  const rows = statements.filter(row => publishable(row) && selected.has(documentVersion(row)));
  const visible = items.filter(item => selected.has(item.key));
  const ids = new Set(visible.filter(i => i.type === "Subprocessor").map(i => i.id));
  const approved = vendors.filter(row => ids.has(row.id));
  const restrictedTitles = visible.filter(i => i.type === "Restricted title only").map(i => i.title);
  const scoped = {list: k => k === "trust" ? rows : db.list(k)};
  const monitoring = await publication(scoped, true);
  const snapshot = page.status && (await db.list("snapshot")).find(s => s.id === singleton);
  const reachable = page.status && await probe().then(() => true, () => false);
  const result = publicStatus({...monitoring, now:Date.now()}, snapshot, approved, catalog, reachable, include);
  if (!page.status) {
    result.components = [];
    delete result.snapshotState;
  }
  return {...result, published:true, restrictedTitles};
}

export async function versionedScope(store, request, body) {
  const statements = (await store.list("trust")).filter(validDocument);
  const scope = approvalScope(request, statements, body);
  if (!scope) return {status:400};
  const versions = {};
  // A stable lock order also handles overlapping selections from different requests.
  for (const id of [...scope.documents].sort()) {
    const row = await store.lockRecord("trust", id);
    if (!row || !validDocument(row) || !eligibleStatement(request.Email,row) ||
        (body.revisions && (row.revision ?? null) !== (body.revisions[id] ?? null)))
      return {status:409, stale:true};
    versions[id] = documentVersion(row);
  }
  return {...scope, versions};
}

// Legacy grants cover only unedited legacy rows.
function granted(invite, row) {
  if (!row || !invite.documents?.includes(row.id) || !validDocument(row) || !eligibleStatement(invite.email,row)) return false;
  return invite.versions ? invite.versions[row.id] === documentVersion(row) : !row.revision;
}

export function grantSummary(invites, statements) {
  const rows = new Map(statements.map(row => [row.id,row]));
  return invites.map(invite => {
    if (invite.role !== "guest" || !Array.isArray(invite.documents)) return invite;
    const current = invite.documents.map(id => rows.get(id)).filter(row => granted(invite,row));
    return {...invite, currentTitles:current.map(row => row.title)};
  });
}

export async function readerRows(db, user, rows) {
  const page = (await db.list(kind)).find(r => r.id === singleton);
  const approved = new Set(page?.published === true ? page.keys : []);
  if (staff(user.role)) {
    return rows.map(row => ({...row, publication:approved.has(documentVersion(row))
      ? publishable(row) ? "Published" : "Title only" : "Unpublished"}));
  }
  const invite = user.role === "guest" && user.nda && user.invite &&
    (await db.list("invites")).find(i => i.id === user.invite && i.role === "guest" &&
      i.email === user.email && !i.revoked && Date.parse(i.expires) > Date.now());
  return rows.filter(row => {
    if (publishable(row)) return approved.has(documentVersion(row));
    return !!invite && granted(invite,row);
  });
}

export function mountPublication(app, {db, adminOnly, actorOf}) {
  app.get("/api/trust/publication", adminOnly, async (_req,res) => res.json(selection(await review(db))));
  app.post("/api/trust/publication", adminOnly, async (req,res) => {
    const code = await setPublication(db, req.body, actorOf(req.user));
    if (code !== 200) return res.sendStatus(code);
    res.json({ok:true});
  });
}
