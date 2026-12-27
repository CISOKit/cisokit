import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { overviewFor } from "../executive-overview/routes.mjs";

const kind = "insurer-links";
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const hash = token => createHash("sha256").update(token).digest();
const keys = ["readiness", "operations", "coverage"];
const disclaimer = "This snapshot reflects workspace records at the time shown. It has not been independently verified. It cannot predict incidents or guarantee insurance eligibility, coverage or pricing.";

// Only percentages cross the disclosure boundary, including on reads of older snapshots.
function project(values) {
  return Object.fromEntries(keys.filter(key => Number.isInteger(values?.[key]) &&
    values[key] >= 0 && values[key] <= 100).map(key => [key, values[key]]));
}

async function preview(db, at) {
  const { overview } = await overviewFor(db, at);
  return project({ readiness: overview.readiness.value, operations: overview.operations.value,
    coverage: overview.evidence.coverage.value });
}

function report(row) {
  return { createdAt: row.createdAt, expiresAt: row.expiresAt, summaries: project(row.summaries), disclaimer };
}

function metadata(row, at) {
  return { ...report(row), id: row.id, views: row.views, lastViewed: row.lastViewed,
    status: row.revokedAt ? "Revoked" : row.expiresAt > at ? "Active" : "Expired" };
}

function audit(store, record, action, actor, at) {
  return store.put("events", { kind, record, action, actor, title: "Insurer readiness link · " + action,
    at: new Date(at).toISOString() });
}

export function mountInsurerAdmin(app, { db, adminOnly, actorOf, origin, linkOriginReady, now = Date.now }) {
  app.get("/api/insurer-links", adminOnly, async (_req, res) => {
    const rows = await db.list(kind);
    const at = now();
    res.json({ links: rows.map(row => metadata(row, at)), enabled: linkOriginReady() });
  });

  app.get("/api/insurer-links/preview", adminOnly, async (_req, res) => {
    res.json({ summaries: await preview(db, now()), disclaimer });
  });

  app.post("/api/insurer-links", adminOnly, async (req, res) => {
    if (!linkOriginReady()) return res.sendStatus(503);
    const { days, summaries } = req.body ?? {};
    const selected = Object.keys(project(summaries));
    if (![1, 7, 30].includes(days) || !selected.length || selected.length !== Object.keys(summaries).length)
      return res.sendStatus(400);
    const createdAt = now();
    const current = await preview(db, createdAt);
    if (selected.some(key => current[key] !== summaries[key])) return res.sendStatus(409);
    const id = randomUUID();
    const token = id + "." + randomBytes(32).toString("base64url");
    const row = { createdAt, expiresAt: createdAt + days * 86400000, views: 0,
      summaries: Object.fromEntries(selected.map(key => [key, current[key]])),
      digest: hash(token).toString("hex") };
    await db.transaction(async store => {
      await store.put(kind, row, id);
      await audit(store, id, "create", actorOf(req.user), createdAt);
    });
    res.status(201).json({ link: metadata({ ...row, id }, createdAt), url: origin + "/insurer-readiness#" + token });
  });

  app.post("/api/insurer-links/:id/revoke", adminOnly, async (req, res) => {
    const { id } = req.params;
    if (!idPattern.test(id)) return res.sendStatus(404);
    const link = await db.transaction(async store => {
      const row = await store.lockRecord(kind, id);
      if (!row) return null;
      const at = now();
      if (!row.revokedAt) {
        row.revokedAt = at;
        delete row.digest;
        await store.put(kind, row, id);
        await audit(store, id, "revoke", actorOf(req.user), at);
      }
      return metadata(row, at);
    });
    return link ? res.json(link) : res.sendStatus(404);
  });
}

export function mountInsurerReader(app, { db, now = Date.now }) {
  app.post("/api/public/insurer-readiness", async (req, res) => {
    const token = req.body?.token;
    if (typeof token !== "string" || token.length !== 80 || !idPattern.test(token.slice(0, 36)) ||
        !/^\.[A-Za-z0-9_-]{43}$/.test(token.slice(36))) return res.sendStatus(404);
    const id = token.slice(0, 36);
    const snapshot = await db.transaction(async store => {
      const row = await store.lockRecord(kind, id);
      const at = now();
      if (!row || row.revokedAt || !Number.isSafeInteger(row.expiresAt) || row.expiresAt <= at ||
          !/^[a-f0-9]{64}$/.test(row.digest) || !timingSafeEqual(hash(token), Buffer.from(row.digest, "hex"))) return null;
      row.views++;
      row.lastViewed = at;
      await store.put(kind, row, id);
      await audit(store, id, "view", "Insurer link visitor", at);
      return report(row);
    });
    return snapshot ? res.json(snapshot) : res.sendStatus(404);
  });
}
