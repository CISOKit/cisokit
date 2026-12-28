import { idpReader } from "./idp-checks.mjs";
import { githubReader } from "./github-checks.mjs";
import { awsReader, awsAccounts } from "./aws-checks.mjs";
import { entraReader, googleReader } from "./collectors-adapters.mjs";
import { auditResults, checks, runChecks } from "./collectors.mjs";
import { permission, incomplete } from "./collectors-receipts.mjs";

export const providers = ["entra","google","github","idp","aws"];
export function providerReaders(env,request=fetch) {
  return {
    entra:entraReader(env,request), google:googleReader(env,request),
    github:githubReader(env,request), idp:idpReader(env,request),
    // A declared account list replaces the single deployment account scope entirely.
    aws:awsAccounts(env) ?? (env.AWS_REGION && env.KMS_KEY_ID ? awsReader(env.AWS_REGION) : null),
  };
}

// Deliberately bypass collect(), including the object canary and evidence writes.
export async function testConnection(name,env,db,request=fetch,actor="System") {
  const reader = providerReaders(env,request)[name];
  if (!providers.includes(name) || !reader || (name==="github" && !env.GITHUB_TOKEN))
    return {configured:false,reachable:null,permission:"Unknown",detail:"Connection not configured"};
  const rows = await runChecks({[name]:reader,now:Date.now(),list:k=>db.list(k)},checks.filter(c=>c.collector===name));
  if (db.policies) await auditResults(db,rows,await db.list("controls"),actor);
  const missing = rows.some(row=>row.detail===permission);
  const failed = rows.some(row=>row.result==="Error" || row.detail==="Directory larger than this check reads");
  return {configured:true,reachable:missing || rows.some(row=>row.result!=="Error"),
    permission:missing?"Denied":failed?"Unknown":"Granted",
    detail:missing?permission:failed?incomplete:"Read checks completed."};
}
