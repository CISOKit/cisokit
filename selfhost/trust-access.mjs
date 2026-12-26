/**
 * Evaluate Trust Center requests and constrain guest approval to eligible documents.
 * Manual matches take precedence over automatic rules. A rule match alone
 * neither verifies a mailbox nor grants access to a document.
 */
import { eligibleStatement } from "./workflows.mjs";

// An approval never exposes an invite to an anonymous requester. The operator
// hands the scoped link to the verified mailbox through a separate channel.
export function trustRule(input) {
  const {type,value,mode}=input ?? {};
  if (!["company","domain","email"].includes(type) || !["manual","auto"].includes(mode) ||
      typeof value!=="string" || !value.trim() || value.length>254) return null;
  const normalized=value.trim().toLowerCase();
  const domain=/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$/;
  if (type==="email" && (!/^[^@\s]+@[^@\s]+$/.test(normalized) || !domain.test(normalized.split("@")[1]))) return null;
  if (type==="domain" && !domain.test(normalized)) return null;
  // A company name is self-asserted. It can help triage but cannot authorize.
  if (type==="company" && mode==="auto") return null;
  return {type,value:normalized,mode,active:true};
}

export function matchRule(rules,request) {
  const email=trustRule({type:"email",value:request?.Email,mode:"manual"})?.value;
  const company=trustRule({type:"company",value:request?.title,mode:"manual"})?.value;
  if (!email || !company || !Array.isArray(rules)) return;
  const fields={email,domain:email.split("@")[1],company};
  const matches=rules.filter(r=>r?.active===true && trustRule(r) && fields[r.type]===r.value);
  return matches.find(r=>r.mode==="manual") || matches.find(r=>r.type==="email") || matches[0];
}

export function approvalScope(request, rows, input) {
  const days=input?.days ?? 30;
  const eligible=rows.filter(row=>eligibleStatement(request.Email,row)).map(row=>row.id);
  // No default scope: the administrator must name every document the guest may open.
  const documents=input?.documents;
  if (![30,90].includes(days) || !Array.isArray(documents) || !documents.length ||
      documents.length>eligible.length || new Set(documents).size!==documents.length ||
      documents.some(id=>!eligible.includes(id))) return null;
  return {days,documents};
}

// Call inside a transaction. Both the invite list and the original request
// must reflect the same decision, even when two reviewers click together.
export async function revokeInvite(store, id, actor) {
  const invite=await store.lockRecord("invites",id);
  if (!invite) return {status:404};
  if (invite.revoked) return {status:409};
  const revokedAt=new Date().toISOString();
  const {id:record,...data}=invite;
  await store.put("invites",{...data,revoked:true,revokedAt},id);
  await store.put("events",{title:"Revoke invite",action:"revoke",kind:"invites",record,actor});
  if (invite.role==="guest" && invite.request) {
    const request=await store.lockRecord("trust-requests",invite.request);
    if (request?.Status==="Approved") {
      const {id:requestId,...fields}=request;
      await store.put("trust-requests",{...fields,Status:"Revoked",revokedAt},requestId);
      await store.put("events",{title:"Revoke access",action:"revoke",kind:"trust-requests",record:requestId,actor});
    }
  }
  return {ok:true};
}

// Optional read-only enrichment. Only the email domain leaves the instance.
// A CRM result is an advisory label, never proof of mailbox ownership.
export async function crmMatch(env,email,send=fetch) {
  if (!env.TRUST_CRM_URL) return null;
  const domain=trustRule({type:"email",value:email,mode:"manual"})?.value.split("@")[1];
  if (!domain || !env.TRUST_CRM_TOKEN) return "Unavailable";
  try {
    const url=new URL(env.TRUST_CRM_URL);
    if (url.protocol!=="https:" || url.username || url.password || url.search || url.hash) return "Unavailable";
    const options={headers:{Authorization:"Bearer "+env.TRUST_CRM_TOKEN},redirect:"error",signal:AbortSignal.timeout(3000)};
    const salesforce=env.TRUST_CRM_PROVIDER==="salesforce";
    if (salesforce) {
      if (!url.hostname.endsWith(".my.salesforce.com") || url.pathname!=="/") return "Unavailable";
      url.pathname="/services/data/v61.0/query";
      url.searchParams.set("q","SELECT StageName,IsWon FROM Opportunity WHERE Account.Website IN ('"+domain+"','https://"+domain+"','https://www."+domain+"') AND (IsWon=true OR IsClosed=false) ORDER BY IsWon DESC, LastModifiedDate DESC LIMIT 100");
    } else if (env.TRUST_CRM_PROVIDER==="webhook") {
      options.headers["Content-Type"]="application/json";
      options.method="POST";
      options.body=JSON.stringify({domain});
    } else return "Unavailable";
    const response=await send(url,options);
    if (!response.ok) return "Unavailable";
    const data=await response.json();
    if (salesforce) {
      if (!Array.isArray(data?.records)) return "Unavailable";
      if (data.records.some(deal=>deal?.IsWon===true)) return "Customer";
      if (env.TRUST_QUALIFIED_STAGE && data.records.some(deal=>deal?.IsWon===false &&
          deal.StageName===env.TRUST_QUALIFIED_STAGE)) return "Qualified prospect";
      return data.done===false ? "Unavailable" : "No match";
    }
    return ["Customer","Qualified prospect"].includes(data.match) ? data.match : "No match";
  } catch { return "Unavailable"; }
}
