// Every operation uses the repository's tenant transaction, including nested collection runs.
import { randomUUID } from "node:crypto";
import { policyFields } from "./policy-fields.mjs";

const day = 86400000;
const bad = message => ({message});
const clean = value => typeof value === "string" ? value.trim() : "";
const instant = value => typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === (value.includes(".") ? value : value.slice(0,-1)+".000Z")
  ? Date.parse(value) : NaN;

export function validateWindow(start, end, now, previous) {
  if (!Number.isFinite(start)) return "Enter a valid start date and time.";
  if (!Number.isFinite(end)) return "Enter a valid expiry date and time.";
  if (end <= now || end <= start) return "Expiry must be in the future and after the start.";
  if (end - start > 365 * day) return "An exception can last at most 365 days.";
  if (previous && end <= previous) return "Choose an expiry later than the current expiry.";
}

export function targets(checks, controls) {
  return checks.flatMap(check => {
    const bound = controls.filter(c => c.check === check.id);
    return (bound.length ? bound : [null]).map(control => ({
      policy_key:check.id, control_id:control?.id ?? null, subject:check.scope || check.collector,
      label:check.label + (control ? " / " + control.title : ""),
    }));
  });
}

// Date-only control approvals include the full selected UTC day.
export const endOfTerm = date => new Date(Date.parse(date)+day).toISOString();
export function grantControl(store, checks, control, record, actor, rationale, expires, safeguards) {
  const rule = checks.find(check => check.id === control.check);
  const target = rule ? targets([rule],[control])[0]
    : {policy_key:"manual-control",control_id:control.id,subject:"control"};
  return store.policies.change("grant",{
    owner:control.Owner || actor, rationale, compensating_controls:safeguards, expires_at:endOfTerm(expires),
  },actor,target,record);
}

export async function manualDecision(store,control,result,actor) {
  const [decision] = await store.policies.evaluate([{
    policy_key:"manual-control",control_id:control.id,subject:"control",result:result === "Exception" ? "Failed" : result,
  }],actor);
  return decision;
}

export function policyStore(tx, tenant, ring) {
  const fields = policyFields(tenant,ring);
  // Lifecycle changes hold the tenant lock exclusively and decisions share it, so a decision never
  // interleaves with a renewal or revocation, even across worker replicas. Concurrent shared sweeps
  // stay exactly once because each row transition re-checks its status under the row lock.
  // Callers that also lock records take the exclusive lock first (see lock()) to keep one lock order.
  const lock = (c, exclusive) => c.query(exclusive ? "SELECT pg_advisory_xact_lock(hashtextextended($1, 2))"
    : "SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 2))", [tenant]);
  const run = (work, exclusive = false) => tx(async c => {
    await lock(c, exclusive);
    await c.query("SELECT sweep_policy_exceptions()");
    return work(c);
  });
  return {
    lock: () => tx(c => lock(c, true)),
    sweep: () => run(() => undefined),
    list: () => run(async c => (await c.query(`
      SELECT e.*, CASE WHEN revoked_at IS NOT NULL THEN 'revoked'
        WHEN expires_at<=statement_timestamp() THEN 'expired' WHEN starts_at>statement_timestamp() THEN 'pending'
        ELSE 'active' END AS effective_status
      FROM policy_exceptions e ORDER BY expires_at,id`)).rows.map(({effective_status,...row}) => fields.exception({...row,status:effective_status}))),
    history: (cursor, {event=null,decision=null,policy=null} = {}) => run(async c => (await c.query(`
      SELECT a.* FROM policy_check_audit_log a
      WHERE ($1::uuid IS NULL OR (created_at,id) < (SELECT created_at,id FROM policy_check_audit_log WHERE id=$1))
        AND ($2::text IS NULL OR event_type=$2) AND ($3::text IS NULL OR decision=$3) AND ($4::text IS NULL OR policy_key=$4)
      ORDER BY created_at DESC,id DESC LIMIT 500`,[cursor,event,decision,policy])).rows.map(fields.event)),
    change: (action, input, actor, target, record = null) => run(async c => {
      const {rows:[{now}]} = await c.query("SELECT clock_timestamp() AS now");
      if (action === "grant") {
        if (!target) return bad("Choose a listed rule, control and subject.");
        const names = ["rationale","compensating_controls","owner"];
        const values = names.map(key => clean(input[key]));
        if (values.some(v => !v || v.length > 2000)) return bad("Enter an owner, rationale and compensating controls of up to 2,000 characters each.");
        const start = input.starts_at === undefined ? +now : instant(input.starts_at);
        const end = instant(input.expires_at);
        const error = validateWindow(start,end,+now);
        if (error) return bad(error);
        const id = record ?? randomUUID();
        const sealed = values.map((value,i) => fields.encode(id,names[i],value));
        await c.query(`INSERT INTO policy_exceptions
          (tenant,policy_key,control_id,subject,rationale,compensating_controls,owner,approver,starts_at,expires_at,status,id)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [tenant,target.policy_key,target.control_id,target.subject,...sealed,fields.encode(id,"actor",actor),
            new Date(start),new Date(end),start > +now ? "pending" : "active",id]);
      } else {
        const {rows:[old]} = await c.query("SELECT * FROM policy_exceptions WHERE id=$1 FOR UPDATE",[input.id]);
        if (!old || old.revoked_at) return bad("Choose an existing, unrevoked exception.");
        if (action === "revoke") {
          const reason = clean(input.revocation_reason);
          if (!reason || reason.length > 2000) return bad("Enter a revocation reason of up to 2,000 characters.");
          const result = await c.query(`UPDATE policy_exceptions SET status='revoked',revoked_at=statement_timestamp(),
            revoked_by=$2,revocation_reason=$3 WHERE id=$1 AND status IN ('active','pending') AND expires_at>statement_timestamp()
            RETURNING id`,[old.id,fields.encode(old.id,"actor",actor),fields.encode(old.id,"revocation_reason",reason)]);
          if (!result.rows.length) return bad("This exception has expired.");
        } else {
          const start = Math.max(+now,+old.starts_at);
          const end = instant(input.expires_at);
          const error = validateWindow(start,end,+now,+old.expires_at);
          if (error) return bad(error);
          const result = await c.query(`UPDATE policy_exceptions SET previous_expiry=expires_at,renewals=renewals+1,
            starts_at=$2,expires_at=$3,approver=$4,status=$5 WHERE id=$1 AND (status='expired' OR expires_at>statement_timestamp())
            RETURNING id`,[old.id,new Date(start),new Date(end),fields.encode(old.id,"actor",actor),start > +now ? "pending" : "active"]);
          if (!result.rows.length) return bad("Expiry just passed. Refresh and renew again.");
        }
      }
      return {ok:true};
    }, true),
    evaluate: (checks, actor) => run(async c => {
      // Recheck the time window in the INSERT itself. Never treat an error or missing evidence as a bypass.
      const {rows} = await c.query(`
        INSERT INTO policy_check_audit_log(tenant,policy_key,control_id,subject,exception_id,event_type,decision,actor_label,reason,metadata)
        SELECT $1,r.policy_key,r.control_id,r.subject,e.id,
          CASE WHEN e.id IS NOT NULL THEN 'check_bypassed_via_exception' WHEN r.result='Passed' THEN 'check_passed' ELSE 'check_failed' END,
          CASE WHEN e.id IS NOT NULL THEN 'excepted' WHEN r.result='Passed' THEN 'pass' ELSE 'fail' END,
          $2,coalesce(e.rationale,r.result),jsonb_build_object('result',r.result)
        FROM jsonb_to_recordset($3::jsonb) r(policy_key text,control_id uuid,subject text,result text)
        LEFT JOIN LATERAL (
          SELECT id,rationale FROM policy_exceptions
          WHERE r.result='Failed' AND policy_key=r.policy_key AND control_id IS NOT DISTINCT FROM r.control_id
            AND subject=r.subject AND status IN ('active','pending') AND revoked_at IS NULL
            AND starts_at<=statement_timestamp() AND expires_at>statement_timestamp()
          ORDER BY expires_at,id LIMIT 1
        ) e ON true RETURNING policy_key,control_id,decision,exception_id`,[tenant,fields.encode(null,"actor",actor),JSON.stringify(checks)]);
      if (rows.length !== checks.length) throw Error("Incomplete policy audit");
      return rows;
    }),
  };
}
