/**
 * Evidence preview and lineage routes.
 *
 * Staff only, like file downloads. Preview bytes are decrypted, checked
 * against the sealed fingerprint and screened by inspectPreview before they
 * leave the API. The SPA must ask with X-CISOKit-Preview, so an image tag or
 * frame on another page cannot pull preview bytes with the session cookie.
 */
import { createHash } from "node:crypto";
import { can, staff } from "../../policy.mjs";
import { versionsFor } from "../../audit-period.mjs";
import { fileDeadlines } from "../../coverage.mjs";
import { attachment } from "../evidence-storage/transport.mjs";
import { inspectPreview, previewHeaders } from "./preview.mjs";
import { freshnessBasis, lineageIds, previewKindFor } from "./inventory.mjs";

const vault = "evidence-vault";
const validId = id => typeof id === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
// new Date keeps milliseconds for Date values, which Date.parse would drop.
const iso = value => { const at = value ? new Date(value).getTime() : NaN; return Number.isFinite(at) ? new Date(at).toISOString() : null; };
const reader = (req, res, next) =>
  staff(req.user?.role) && can(req.user.role, "read", vault) ? next() : res.sendStatus(403);

// Matches the binding used by the durable review route.
const currentReview = (row, review) => !!review && review.revision === (row.revision || "") &&
  review.digest === (row.digest || "") && review.atVersion === iso(row.updated);

/** Source row for each sealed object of a record, newest metadata first. */
function sources(row, history) {
  const rows = [row, ...history.filter(h => h.kind === vault && h.previous?.id === row.id).map(h => h.previous).reverse()];
  return object => rows.find(r => r.object === object) ?? {};
}

export function buildLineage({ row, all, history, events, reviews, controls, mapping }) {
  const versions = versionsFor(row, history);
  const sourceOf = sources(row, history);
  const chain = lineageIds(all, row.id);
  const records = new Set(chain);
  const stored = reviews.find(r => r.id === row.id);
  const active = currentReview(row, stored) ? stored.reviewId : null;
  const versionOf = digest => versions.filter(v => v.Digest && v.Digest === digest).at(-1)?.Version ?? null;
  const decisions = events
    .filter(e => e.kind === vault && e.action === "review" && records.has(e.record))
    .map(e => ({
      decision: e.decision, reviewer: e.reviewer || e.actor || "", reviewedAt: iso(e.reviewedAt || e.updated),
      note: typeof e.note === "string" ? e.note : "", digest: e.digest || "", version: versionOf(e.digest),
      reviewId: e.reviewId || "", current: !!active && e.reviewId === active,
    }))
    .sort((a, b) => String(a.reviewedAt).localeCompare(String(b.reviewedAt)));
  const [dated] = fileDeadlines([row], controls, mapping);
  const basis = freshnessBasis(row, controls, mapping);
  const latest = versions.at(-1)?.Version;
  return {
    id: row.id,
    current: !row.supersededBy && !row.archivedAt,
    supersededBy: row.supersededBy || null,
    records: chain,
    freshness: {
      state: dated.freshness, expiresAt: dated.expiresAt, startedAt: iso(basis.startedAt),
      cadenceDays: basis.cadenceDays, basis: basis.basis,
      control: basis.control ? { id: basis.control, title: controls.find(c => c.id === basis.control)?.title ?? "" } : null,
    },
    versions: versions.map(v => {
      const source = sourceOf(v.Object);
      return {
        version: v.Version, digest: v.Digest, uploadedAt: iso(v.Uploaded), form: v.Form,
        uploadedBy: source.uploadedBy || "", filename: source.filename || "",
        current: v.Version === latest,
        previewKind: previewKindFor({ ...source, object: v.Object, form: v.Form }),
        reviews: decisions.filter(d => d.version === v.Version).map(d => d.reviewId),
      };
    }),
    reviews: decisions,
  };
}

export function mountEvidencePreview(app, { db, readObject }) {
  app.get("/api/evidence/:id/lineage", reader, async (req, res) => {
    if (!validId(req.params.id)) return res.sendStatus(400);
    const all = await db.list(vault);
    const row = all.find(r => r.id === req.params.id);
    if (!row) return res.sendStatus(404);
    const [history, events, reviews, controls, mapping] = await Promise.all(
      ["history", "events", "evidence-reviews", "controls", "evidence-mapping"].map(kind => db.list(kind)));
    res.set("Cache-Control", "private, no-store").json(buildLineage({ row, all, history, events, reviews, controls, mapping }));
  });

  app.get("/api/evidence/:id/preview", reader, async (req, res) => {
    if (!validId(req.params.id)) return res.sendStatus(400);
    if (req.get("x-cisokit-preview") !== "1") return res.sendStatus(400);
    const { version } = req.query;
    if (version !== undefined && !(typeof version === "string" && /^[1-9]\d{0,3}$/.test(version))) return res.sendStatus(400);
    const row = (await db.list(vault)).find(r => r.id === req.params.id);
    if (!row || row.form === "attestation") return res.sendStatus(404);
    let object = row.object, digest = row.digest;
    if (version !== undefined) {
      const selected = versionsFor(row, await db.list("history")).find(v => v.Version === Number(version));
      if (!selected || selected.Form === "attestation") return res.sendStatus(404);
      ({ Object: object, Digest: digest } = selected);
    }
    let bytes = null;
    try {
      bytes = object ? await readObject(object) : version === undefined && typeof row.file === "string" ? attachment(row) : null;
    } catch {
      return res.sendStatus(404);
    }
    if (!bytes) return res.sendStatus(404);
    // A preview must show exactly the sealed version an auditor would receive.
    if (digest && sha256(bytes) !== digest) return res.sendStatus(409);
    const info = inspectPreview(Buffer.from(bytes));
    if (!info.ok) return res.status(415).set("Cache-Control", "private, no-store")
      .json({ code: "preview-unavailable", reason: info.reason });
    previewHeaders(res, info);
    res.send(Buffer.from(bytes));
  });
}
