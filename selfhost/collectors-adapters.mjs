import { permission, incomplete, withPopulation } from "./collectors-receipts.mjs";

const graph = "https://graph.microsoft.com/v1.0/";
const workspace = "https://admin.googleapis.com/admin/directory/v1/";
const denied = Symbol("denied");
function requireValue(condition) {
  if (!condition) throw Error("Incomplete response");
}
function flag(value) {
  requireValue(typeof value === "boolean");
  return value;
}

// Only static paths are accepted. Never send a credential to a continuation
// unless both the origin and resource match the initial request.
async function read(request, token, path, field) {
  const initial = new URL(path);
  const signal = AbortSignal.timeout(15000);
  const seen = new Set(), rows = [];
  let url = initial, expected;
  do {
    requireValue(url.origin===initial.origin && url.pathname===initial.pathname &&
      !url.username && !url.password && !url.hash && !seen.has(url.href) && seen.size<30);
    seen.add(url.href);
    const response = await request(url.href,{method:"GET",redirect:"error",signal,
      headers:{Authorization:"Bearer "+token,Accept:"application/json"}});
    if ([401,403].includes(response.status)) throw denied;
    requireValue(response.status===200 && !response.redirected);
    const page = await response.json();
    requireValue(page && !page.error && !page.errors);
    const next = page[field==="value" ? "@odata.nextLink" : "nextPageToken"];
    if (!field) {
      requireValue(next===undefined && page["@odata.nextLink"]===undefined);
      return page;
    }
    if (page["@odata.count"]!==undefined) {
      const count=page["@odata.count"];
      requireValue(Number.isSafeInteger(count) && count>=0 && (expected===undefined || expected===count));
      expected=count;
    }
    const batch = page[field];
    requireValue(Array.isArray(batch) && rows.length+batch.length<=15000 &&
      batch.every(row=>row && typeof row==="object" && !Array.isArray(row)));
    rows.push(...batch);
    if (next===undefined) break;
    requireValue(typeof next==="string" && next.length>0 && next.length<=8192 && batch.length);
    if (field==="value") url = new URL(next);
    else {
      url = new URL(initial);
      url.searchParams.set("pageToken",next);
    }
  } while (true);
  requireValue(expected===undefined || rows.length===expected);
  return rows;
}

// Population items carry the provider's opaque object ID only, never a name or address.
const opaque = value => {
  requireValue(typeof value==="string" && /^[A-Za-z0-9._:-]{1,128}$/.test(value));
  return value;
};
const policy = (pass,detail,key,members) => ({total:1,failures:Number(!pass),detail,
  items:[{id:key,result:pass?"Pass":"Fail",...(members ? {members} : {})}]});
const items = rows => ({total:rows.length,failures:rows.filter(([,v])=>!flag(v)).length,
  items:rows.map(([id,v])=>({id:opaque(id),result:v?"Pass":"Fail"}))});
function admins(ids,env) {
  const max = Number(env.IDP_MAX_ADMINS || 5);
  requireValue(Number.isSafeInteger(max) && max>0);
  const count = ids.length;
  return policy(count>0 && count<=max,count+" administrators, limit "+max,"admin-policy",ids.map(opaque));
}

export function entraReader(env,request=fetch) {
  if (!env.ENTRA_CHECKS_TOKEN) return null;
  const get = (path,field="value")=>read(request,env.ENTRA_CHECKS_TOKEN,graph+path,field);
  return async key=>{
    switch (key) {
      case "conditional-access": {
        const rows = await get("identity/conditionalAccess/policies?$select=state");
        requireValue(rows.every(r=>["enabled","disabled","enabledForReportingButNotEnforced"].includes(r.state)));
        return policy(rows.some(r=>r.state==="enabled"),undefined,"tenant/conditional-access");
      }
      case "mfa-registration":
        return items((await get("reports/authenticationMethods/userRegistrationDetails?$select=id,isMfaRegistered")).map(r=>[r.id,r.isMfaRegistered]));
      case "privileged-roles": {
        const rows = await get("roleManagement/directory/roleAssignments?$select=roleDefinitionId,principalId");
        const global = new Set();
        for (const r of rows) {
          requireValue(typeof r.roleDefinitionId==="string" && r.roleDefinitionId && typeof r.principalId==="string" && r.principalId);
          if (r.roleDefinitionId.toLowerCase()==="62e90394-69f5-4237-9190-012177145e10") global.add(r.principalId);
        }
        return admins([...global].sort(),env);
      }
      case "security-defaults":
        return policy(flag((await get("policies/identitySecurityDefaultsEnforcementPolicy",null)).isEnabled),undefined,"tenant/security-defaults");
      case "guest-access": {
        const role = (await get("policies/authorizationPolicy",null)).guestUserRoleId?.toLowerCase();
        requireValue(["a0b1b346-4d3e-4e8b-98f8-753987be4970","10dae51f-b6af-4016-8d66-8c2a99b929b3","2af84b1e-32c8-42b7-82bc-daa82404023b"].includes(role));
        return policy(role==="2af84b1e-32c8-42b7-82bc-daa82404023b",undefined,"tenant/guest-access");
      }
      default: throw Error("Unknown check");
    }
  };
}

// Evidence has its own opt-in token and never calls session reconciliation.
export function googleReader(env,request=fetch) {
  if (!env.GOOGLE_CHECKS_TOKEN) return null;
  const get = (path,field)=>read(request,env.GOOGLE_CHECKS_TOKEN,workspace+path,field);
  return async (key,now)=>{
    if (key==="devices") {
      const rows = await get("customer/my_customer/devices/mobile?fields=nextPageToken,mobiledevices(resourceId,lastSync)","mobiledevices");
      return items(rows.map(row=>{
        const sync = Date.parse(row.lastSync);
        requireValue(typeof row.lastSync==="string" && Number.isFinite(sync) && sync<=now);
        return [row.resourceId,now-sync<=30*86400000];
      }));
    }
    requireValue(["2sv","admin-roles"].includes(key));
    const fields = key==="2sv" ? "isEnrolledIn2Sv" : "isAdmin,isDelegatedAdmin";
    const rows = await get("users?customer=my_customer&maxResults=500&fields=nextPageToken,users(id,suspended,"+fields+")","users");
    const active = rows.filter(row=>!flag(row.suspended));
    if (key==="2sv" || !active.length) return items(active.map(row=>[row.id,row.isEnrolledIn2Sv]));
    return admins(active.filter(row=>flag(row.isAdmin) || flag(row.isDelegatedAdmin)).map(row=>row.id).sort(),env);
  };
}

function check(collector,key,label,scope) {
  return {collector,id:collector+"-"+key,label,scope,async run(ctx) {
    if (!ctx[collector]) return {result:"Not run",detail:"Connection not configured"};
    try {
      const {total,failures,detail,items} = await ctx[collector](key,ctx.now ?? Date.now());
      requireValue([total,failures].every(n=>Number.isSafeInteger(n) && n>=0) && failures<=total);
      if (!total) return {result:"Not run",detail:"No records reported"};
      return withPopulation({result:failures?"Failed":"Passed",total,failures,
        detail:typeof detail==="string" && /^\d+ administrators, limit \d+$/.test(detail) ? detail : failures+" of "+total+" need review"}, items);
    } catch (error) {
      return {result:"Error",detail:error===denied ? permission : incomplete};
    }
  }};
}

export const directoryChecks = [
  check("entra","conditional-access","At least one conditional access policy is enabled","Tenant policy set, excluding report-only policies from enforcement"),
  check("entra","mfa-registration","Users have registered for multifactor authentication","All users in the registration report"),
  check("entra","privileged-roles","Global administrator count is within the configured limit","Tenant policy for distinct principals with direct global administrator assignments"),
  check("entra","security-defaults","Security defaults are enabled","Tenant security defaults"),
  check("entra","guest-access","Guests have the restricted guest role","Tenant guest access policy"),
  check("google","2sv","Active users have enrolled in 2-Step Verification","All customer users except suspended accounts"),
  check("google","admin-roles","Administrator count is within the configured limit","Customer policy for active super and delegated administrators"),
  check("google","devices","Managed mobile devices synced in the last 30 days","All mobile devices in the customer directory"),
];
