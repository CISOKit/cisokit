import { withPopulation } from "./collectors-receipts.mjs";

// One bounded snapshot per collection. Never persist provider identities or raw errors.
export function idpReader(env, request = fetch) {
  if (env.SSO_PROVIDER !== "okta" || !env.OKTA_CHECKS_TOKEN) return null;
  return async ({list, now}) => {
    const issuer = new URL(env.OKTA_ISSUER);
    const domain = env.SSO_DOMAIN?.toLowerCase();
    const max = Number(env.IDP_MAX_ADMINS || 5);
    if (issuer.protocol !== "https:" || issuer.username || issuer.password || issuer.port || issuer.search || issuer.hash ||
        !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(issuer.hostname) ||
        !domain || !Number.isSafeInteger(max) || max < 1) throw Error("Configuration");
    const signal = AbortSignal.timeout(15000);
    async function pages(path) {
      let url = new URL(path, issuer.origin);
      const pathname = url.pathname, rows = [], seen = new Set();
      while (url) {
        if (url.origin !== issuer.origin || url.pathname !== pathname || url.username || url.password ||
            seen.has(url.href) || seen.size >= 30) throw Error("Paging");
        seen.add(url.href);
        const res = await request(url.href, {method:"GET", redirect:"error", signal,
          headers:{Authorization:"SSWS "+env.OKTA_CHECKS_TOKEN, Accept:"application/json"}});
        if ([401,403].includes(res.status)) throw Error("Permission");
        if (!res.ok || res.status!==200 || res.redirected) throw Error("Unavailable");
        const page = await res.json();
        if (!Array.isArray(page)) throw Error("Response");
        if (rows.length + page.length > 2000) throw Error("Limit");
        rows.push(...page);
        const link = res.headers.get("link") || "";
        const next = link.match(/<([^>]+)>\s*;\s*rel="?next"?/i);
        if (!next && /\bnext\b/i.test(link)) throw Error("Paging");
        url = next ? new URL(next[1], issuer.origin) : null;
      }
      return rows;
    }
    const users = await pages('/api/v1/users?limit=200&filter=status%20eq%20%22ACTIVE%22');
    const inDomain = value => typeof value === "string" && value.toLowerCase().endsWith("@"+domain);
    // Population items use the provider's opaque user ID, never an email address.
    const accounts = new Map(), active = [], staleItems = [];
    let stale = 0;
    for (const u of users) {
      if (!/^[a-zA-Z0-9_-]+$/.test(u.id || "") || u.status !== "ACTIVE" || !u.profile?.email)
        throw Error("Response");
      if (!inDomain(u.profile.email)) continue;
      active.push(u);
      accounts.set(u.profile.email.toLowerCase(), u.id);
      const last = Date.parse(u.lastLogin ?? u.created);
      if (!Number.isFinite(last)) throw Error("Response");
      const old = now - last >= 90*86400000;
      if (old) stale++;
      staleItems.push({id:"user/"+u.id, result:old ? "Fail" : "Pass"});
    }
    if (accounts.size !== active.length) throw Error("Duplicate");
    const local = new Map((await list("Users")).filter(u=>u.active && inDomain(u.userName))
      .map(u=>[u.userName.toLowerCase(), u.id]));
    const drift = [...accounts.keys()].filter(a=>!local.has(a)).length + [...local.keys()].filter(a=>!accounts.has(a)).length;
    const driftItems = [...new Set([...accounts.keys(),...local.keys()])].map(email => ({
      id:accounts.has(email) ? "user/"+accounts.get(email) : "provisioned/"+local.get(email),
      result:accounts.has(email) && local.has(email) ? "Pass" : "Fail"}));
    const total = active.length;
    const result = {
      drift:[drift === 0, drift+" unmatched accounts",driftItems.length,drift,driftItems],
      stale:[stale === 0, stale+" of "+total+" inactive for at least 90 days",total,stale,staleItems],
    };
    // Keep activity and reconciliation available if factor or role permissions are narrower.
    for (const kind of ["factors","roles"]) {
      const matched = [];
      try {
        for (let i=0; i<total; i+=4) {
          const slice = active.slice(i,i+4);
          const batch = await Promise.all(slice.map(u=>pages("/api/v1/users/"+u.id+"/"+kind)));
          batch.forEach((rows,n)=>matched.push([slice[n].id, rows.some(r=>r.status === "ACTIVE" && (kind==="roles" ||
            ["push","sms","call","webauthn","u2f","token","token:software:totp","token:hardware"].includes(r.factorType)))]));
        }
        const count = matched.filter(([,ok])=>ok).length;
        const pass = count >= 1 && count <= max;
        result[kind] = kind === "roles" ? [pass, count+" administrators, limit "+max,1,Number(!pass),
          [{id:"admin-policy", result:pass ? "Pass" : "Fail", members:matched.filter(([,ok])=>ok).map(([id])=>"user/"+id)}]] :
          [count === total, count+" of "+total+" with an enrolled second factor",total,total-count,
            matched.map(([id,ok])=>({id:"user/"+id, result:ok ? "Pass" : "Fail"}))];
      } catch (error) { result[kind] = error; }
    }
    return {total, result};
  };
}

export const idpChecks = [
  ["mfa-enrolled","factors","Active accounts have a second factor"],
  ["admin-count","roles","Administrator count is within the configured limit"],
  ["stale-accounts","stale","Active accounts have recent sign-in activity"],
  ["directory-drift","drift","Active directory accounts match provisioned users"],
].map(([id,key,label])=>({
  id:"idp-"+id, collector:"idp", label,
  scope:key==="drift" ? "Active local and provider accounts in the configured domain" :
    key==="roles" ? "Administrator policy for active domain accounts" : "Active accounts in the configured domain",
  async run({idp}) {
    if (!idp) return {result:"Not run",detail:"Add a read-only directory connection to run this check"};
    try {
      const {total,result} = await idp();
      if (!total && (key !== "drift" || result.drift[0])) return {result:"Not run",detail:"No active accounts in domain"};
      if (result[key] instanceof Error) throw result[key];
      const [pass,detail,size,failures,items] = result[key];
      if (typeof pass!=="boolean" || typeof detail!=="string" ||
          !/^(?:\d+ administrators, limit \d+|\d+ unmatched accounts|\d+ of \d+ (?:with an enrolled second factor|inactive for at least 90 days))$/.test(detail))
        throw Error("Response");
      return withPopulation({result:pass?"Passed":"Failed",detail,...(size ? {total:size,failures} : {})}, size ? items : null);
    } catch (error) {
      if (error.message === "Limit") return {result:"Not run",detail:"Directory larger than this check reads"};
      return {result:"Error",detail:error.message === "Permission"?"Permission missing for this check":"Check could not complete"};
    }
  },
}));
export const idpControls = idpChecks.map(c=>({
  key:c.id,title:c.label,requirements:["Privileged access"],cadenceDays:1,check:c.id,
  procedure:"Compare active accounts in the configured domain with the directory and access policy.",
}));

// Only the worker's separate reconciliation step may act on this read-only snapshot.
export function googleDirectoryReader(env, request = fetch) {
  if (env.SSO_PROVIDER !== "google_workspace" || !env.GOOGLE_DIRECTORY_TOKEN) return null;
  const domain = env.SSO_DOMAIN?.toLowerCase();
  return async () => {
    if (!domain || !/^[a-z0-9-]+(?:[.][a-z0-9-]+)+$/.test(domain)) throw Error("Configuration");
    const accounts = new Map(), seen = new Set();
    const signal = AbortSignal.timeout(15000);
    let token;
    do {
      const url = new URL("https://admin.googleapis.com/admin/directory/v1/users");
      url.searchParams.set("domain",domain);
      url.searchParams.set("maxResults","500");
      url.searchParams.set("fields","nextPageToken,users(primaryEmail,suspended,aliases)");
      if (token) url.searchParams.set("pageToken",token);
      const response = await request(url.href,{signal,redirect:"error",
        headers:{Authorization:"Bearer "+env.GOOGLE_DIRECTORY_TOKEN}});
      if (!response.ok) throw Error("Directory unavailable");
      const page = await response.json();
      if (!Array.isArray(page.users) || !page.users.length) throw Error("Incomplete directory");
      for (const user of page.users) {
        if (typeof user.suspended !== "boolean" || typeof user.primaryEmail !== "string" ||
            !user.primaryEmail.toLowerCase().endsWith("@"+domain) ||
            (user.aliases != null && !Array.isArray(user.aliases))) throw Error("Directory response");
        for (const address of [user.primaryEmail,...(user.aliases || [])]) {
          if (typeof address !== "string" || accounts.has(address.toLowerCase())) throw Error("Directory address");
          accounts.set(address.toLowerCase(),user.suspended);
        }
      }
      token = page.nextPageToken;
      if (token != null && (typeof token !== "string" || !token || seen.has(token) || seen.size>=29)) throw Error("Paging");
      seen.add(token);
    } while (token);
    return email => email.endsWith("@"+domain) && accounts.get(email)!==false;
  };
}
