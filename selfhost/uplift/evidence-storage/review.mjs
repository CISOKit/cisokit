import { createHash, randomUUID } from "node:crypto";
import { can } from "../../policy.mjs";

const kind = "evidence-reviews";
const vault = "evidence-vault";
const same = (a,b) => a?.trim().toLowerCase() === b?.trim().toLowerCase();
function current(row, review) {
  return review && review.revision === (row.revision || "") &&
    review.digest === (row.digest || "") && review.atVersion === new Date(row.updated).toISOString();
}

export async function reviewFields(db, actor, admin) {
  const reviews = new Map((await db.list(kind)).map(r => [r.id,r]));
  return row => {
    const review = reviews.get(row.id);
    const independent = !!row.object && !!row.digest && !!row.uploadedBy && !same(row.uploadedBy,actor);
    if (!current(row,review)) return {independent,decision:undefined,reviewer:undefined,reviewId:undefined,reviewedAt:undefined,note:undefined};
    const {decision, note, reviewer, reviewedAt, reviewId} = review;
    return {decision, note, reviewer, reviewedAt, reviewId, independent, reviewLocked:!admin && !same(actor,reviewer)};
  };
}

export function mountEvidenceReviews(app, {db, actorOf, readEvidence}) {
  app.post("/api/evidence/:id/review", async (req,res) => {
    if (!can(req.user.role,"write",vault)) return res.sendStatus(403);
    const {decision, note = "", revision, updated, reviewId} = req.body ?? {};
    const {id} = req.params;
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) ||
        !["Reviewed","Adequate","Needs changes","Clear"].includes(decision) ||
        typeof note !== "string" || note.length > 2000 ||
        (["Adequate","Needs changes"].includes(decision) && !note.trim())) return res.sendStatus(400);
    const reviewer = actorOf(req.user);
    const status = await db.transaction(async store => {
      const row = await store.lockRecord(vault,id,true);
      if (!row) return 404;
      const atVersion = new Date(row.updated).toISOString();
      if (row.supersededBy || row.archivedAt || revision !== (row.revision || "") || updated !== atVersion) return 409;
      const prior = await store.lockRecord(kind,id);
      const active = current(row,prior) ? prior : null;
      if ((active?.reviewId || "") !== reviewId || (!active && decision === "Clear")) return 409;
      if (active && !same(active.reviewer,reviewer) && !req.user.admin) return 403;
      if (decision === "Adequate") {
        if (!row.object || !row.uploadedBy || same(row.uploadedBy,reviewer)) return 403;
        const bytes = await readEvidence(row.object);
        if (!bytes || !row.digest || createHash("sha256").update(bytes).digest("hex") !== row.digest) return 409;
      }
      const review = {revision, atVersion, digest:row.digest || "", reviewer, decision,
        note:note.trim(), reviewedAt:new Date().toISOString(), reviewId:randomUUID()};
      if (decision === "Clear") await store.removeRecord(kind,id);
      else await store.put(kind,review,id);
      await store.put("events",{title:"Evidence review",kind:vault,record:id,actor:reviewer,
        action:"review",...review,previousReview:active?.reviewId});
      return 200;
    });
    if (status !== 200) return res.sendStatus(status);
    res.json({ok:true});
  });
}
