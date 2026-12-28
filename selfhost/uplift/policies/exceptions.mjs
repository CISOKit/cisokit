import { checks } from "../../collectors.mjs";
import { targets } from "../../policy-exceptions.mjs";

const uuid = value => typeof value === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
export function mountExceptions(app,{db,staffOnly,adminOnly,actorOf}) {
  const options = async () => {
    const controls = await db.list("controls");
    return [...targets(checks,controls),...controls.map(c => ({
      policy_key:"manual-control", control_id:c.id, subject:"control", label:c.title,
    }))];
  };
  app.get("/api/policy-exceptions",staffOnly,async (_req,res) => {
    res.json({exceptions:await db.policies.list(),targets:await options()});
  });
  app.get("/api/policy-audit",staffOnly,async (req,res) => {
    const cursor = req.query.before;
    if (cursor !== undefined && !uuid(cursor)) return res.sendStatus(400);
    const {event,decision,policy} = req.query;
    if ([event,decision,policy].some(v => v !== undefined && (typeof v !== "string" || v.length > 128)))
      return res.sendStatus(400);
    res.json(await db.policies.history(cursor ?? null,{event,decision,policy}));
  });
  for (const action of ["grant","renew","revoke"]) {
    app.post("/api/policy-exceptions/"+action,adminOnly,async (req,res) => {
      const input = req.body ?? {};
      if (action !== "grant" && !uuid(input.id)) return res.sendStatus(400);
      const target = action === "grant" && (await options()).find(t => t.policy_key === input.policy_key &&
        t.control_id === input.control_id && t.subject === input.subject);
      const actor = actorOf(req.user);
      const result = await db.transaction(async store => {
        // Older control and connector approvals share the grant ID. Keep their coverage display in sync.
        // The policy lock comes before any record lock, matching every other lifecycle path.
        await store.policies.lock();
        const legacy = action !== "grant" && await store.lockRecord("exceptions",input.id);
        const saved = await store.policies.change(action,input,actor,target);
        if (saved.ok && legacy) {
          const {id,updated,...data} = legacy;
          if (action === "revoke") data.State = "Revoked";
          else {
            data.Expires = new Date(Date.parse(input.expires_at)-1).toISOString().slice(0,10);
            data.expires_at = input.expires_at;
            data.Approver = actor;
          }
          await store.put("exceptions",data,id);
        }
        return saved;
      });
      res.status(result.ok ? 200 : 400).json(result);
    });
  }
}
