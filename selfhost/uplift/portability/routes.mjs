import express from "express";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { open } from "../../crypto.mjs";
import { upload, download, remove } from "../../storage.mjs";
import { sections } from "../../model.mjs";
import { validPhrase } from "../cloud-export/envelope.mjs";
import { packageSource, readSource, supported, uuid } from "./source.mjs";
import { apply, preview, undo, undoPlan } from "./import.mjs";

// A SQL cursor holds one snapshot. A slow browser cannot queue the rest of the
// report in Node, and disconnecting releases the cursor with its transaction.
export async function* scan(client,tenant,ring,kind=null) {
  await client.query("DECLARE portable_rows NO SCROLL CURSOR FOR SELECT kind,id,updated,version,ciphertext FROM records WHERE tenant=$1 AND ($2::text IS NULL OR kind=$2) ORDER BY kind,id",[tenant,kind]);
  for (;;) {
    const {rows} = await client.query("FETCH FORWARD 16 FROM portable_rows");
    if (!rows.length) break;
    for (const row of rows) {
      const data = JSON.parse(open(ring.keys.get(row.version),[tenant,row.kind,row.id,row.version],row.ciphertext));
      yield {kind:row.kind,id:row.id,updated:row.updated,data};
    }
  }
  await client.query("CLOSE portable_rows");
}

function csv(value) {
  const text = String(value ?? "");
  return '"' + (/^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" : "") + text.replaceAll('"','""') + '"';
}

export async function streamReport(res,kind,rows) {
  const fields = ["title",...sections[kind].slice(1)];
  async function line(values) {
    if (res.destroyed) throw Error("Disconnected");
    if (!res.write(values.map(csv).join(",")+"\r\n")) {
      const controller = new AbortController();
      const close = () => controller.abort();
      res.once("close",close);
      try { await once(res,"drain",{signal:controller.signal}); }
      finally { res.off("close",close); }
    }
  }
  await line(["ID","Updated",...fields]);
  for await (const {id,updated,data} of rows)
    await line([id,updated.toISOString(),...fields.map(field=>data[field])]);
}

export function mountPortability(app,{db,adminOnly,actorOf,rateLimit,tx,repository,ring,getTenant,event}) {
  const router = express.Router();
  app.use("/api/portability",adminOnly,rateLimit({windowMs:60000,limit:20}),router);
  router.use((req,res,next)=>{ res.set("Cache-Control","no-store"); next(); });
  router.post("/report",async(req,res)=>{
    const {kind,confirm} = req.body ?? {};
    if (!supported.includes(kind) || confirm!=="yes") return res.sendStatus(400);
    await event(req.user,"report-export-started",kind,"00000000-0000-4000-8000-000000000001");
    res.attachment("cisokit-"+kind+"-unencrypted.csv").type("text/csv");
    try {
      await tx(c=>streamReport(res,kind,scan(c,getTenant(),ring,kind)));
      res.end();
    } catch { res.destroy(); }
  });
  router.get("/runs",async(req,res)=>{
    const tenant = getTenant();
    const before = req.query.before;
    if (before !== undefined && (typeof before !== "string" || !uuid.test(before))) return res.sendStatus(400);
    const {rows:runs} = await tx(c=>c.query(`
      SELECT r.id,r.updated,r.version,r.ciphertext,u.id IS NOT NULL AS undone
      FROM records r LEFT JOIN records u ON u.tenant=r.tenant AND u.kind='cloud-undo' AND u.id=r.id
      WHERE r.tenant=$1 AND r.kind='cloud-import' AND ($2::uuid IS NULL OR (r.updated,r.id) <
        (SELECT updated,id FROM records WHERE tenant=$1 AND kind='cloud-import' AND id=$2))
      ORDER BY r.updated DESC,r.id DESC LIMIT 21`,[tenant,before ?? null]));
    const result = [];
    for (const {id,updated,version,ciphertext,undone} of runs.slice(0,20)) {
      const {summary} = JSON.parse(open(ring.keys.get(version),[tenant,"cloud-import",id,version],ciphertext));
      result.push({id,updated,count:summary.create,organization:summary.organization,undone});
    }
    res.json({runs:result,more:runs.length>20});
  });

  const raw = express.raw({type:"application/octet-stream",limit:"96mb",inflate:false});
  router.post("/:operation",raw,async(req,res)=>{
    const operation = req.params.operation;
    const actor = actorOf(req.user);
    if (operation==="package" || operation==="preview") {
      try {
        const body = req.body;
        if (!Buffer.isBuffer(body)) return res.sendStatus(400);
        const split = body.indexOf(10);
        if (split<1 || split>8192) return res.sendStatus(400);
        const {phrase,organization} = JSON.parse(body.toString("utf8",0,split));
        if (!validPhrase(phrase)) return res.sendStatus(400);
        const text = new TextDecoder("utf-8",{fatal:true}).decode(body.subarray(split+1));
        if (operation==="package") {
          if (body.length>48*1024*1024) return res.sendStatus(413);
          const bundle = packageSource(text,organization,phrase);
          await event(req.user,"package-cloud","instance",organization);
          return res.attachment("cisokit-cloud.cskx").send(bundle);
        }
        const source = readSource(text,phrase);
        const plan = await db.transaction(store=>preview(store,source,id=>download(ring,id)));
        const token = randomUUID();
        if (plan.items.length) await db.remember("cloud-preview",token,{actor,plan},600);
        return res.json({token,summary:plan.summary});
      } catch { return res.sendStatus(422); }
    }

    const {token,run} = req.body ?? {};
    if (!["commit","check-undo","undo"].includes(operation)) return res.sendStatus(404);
    const written = [];
    let committing = false;
    try {
      const result = await tx(async c=>{
        const store = repository(ring,fn=>fn(c));
        if (operation!=="check-undo") {
          // Serialize inserts into missing keys and protect the dependency scan
          // against ordinary edits which do not take an advisory import lock.
          await c.query("LOCK TABLE records IN SHARE ROW EXCLUSIVE MODE");
        }
        if (operation==="commit") {
          const pending = await store.recall("cloud-preview",token,true);
          if (!pending || pending.actor!==actor) throw Error("Expired");
          const id = await apply(store,pending.plan,actor,{
            async put(id,bytes) { await upload(ring,id,bytes); written.push(id); },
            get:id=>download(ring,id),
          });
          committing = true;
          return {id,summary:pending.plan.summary};
        }
        if (typeof run!=="string" || !uuid.test(run)) throw Error("Invalid run");
        const tenant = getTenant();
        const plan = await undoPlan(store,run,()=>scan(c,tenant,ring));
        if (operation==="check-undo") {
          const key = randomUUID();
          if (plan.summary.ready) await store.remember("cloud-reversal",key,{actor,run},600);
          return {...plan.summary,token:key};
        }
        const pending = await store.recall("cloud-reversal",token,true);
        if (!pending || pending.actor!==actor || pending.run!==run) throw Error("Expired");
        await undo(store,plan,actor,async(kind,id)=>{
          const result = await c.query("DELETE FROM records WHERE tenant=$1 AND kind=$2 AND id=$3",[tenant,kind,id]);
          if (result.rowCount!==1) throw Error("Concurrent edit");
        });
        return plan.summary;
      });
      res.json(result);
    } catch {
      // On an ambiguous COMMIT failure retain objects that may now be live.
      if (!committing) for (const id of written) await remove(id).catch(()=>{});
      res.sendStatus(409);
    }
  });
}
