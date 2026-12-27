import { createHash } from "node:crypto";

export const normalize = value => (value || "").trim().toLowerCase();
const email = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
const aliases = {
  account:["email","emailaddress","useremail","account","username","userprincipalname","upn"],
  name:["displayname","name","fullname"], role:["role","permission","accesslevel"],
  department:["department","dept"], login:["lastlogin","lastlogindate","lastsignin","lastsignindatetime"],
  mfa:["mfa","mfaenabled","2fa","multifactorauthentication"]
};

// Parse logical records while keeping source line numbers for multiline fields.
function records(csv) {
  const result = [];
  let row = [], value = "", quoted = false, closed = false, line = 1, start = 1;
  for (let i=0; i<=csv.length; i++) {
    const c = csv[i];
    if (quoted) {
      if (c === '"') {
        if (csv[i+1] === '"') { value += '"'; i++; }
        else { quoted = false; closed = true; }
      } else if (c === undefined) throw Error("Unclosed quote on line " + start);
      else {
        if (c === "\n" || (c === "\r" && csv[i+1] !== "\n")) line++;
        value += c;
      }
    } else if (c === "," || c === "\n" || c === "\r" || c === undefined) {
      row.push(value.trim());
      if (row.length > 80) throw Error("Use at most 80 columns.");
      value = ""; closed = false;
      if (c === ",") continue;
      if (row.length > 1 || row[0]) result.push({line:start,row});
      if (result.length > 501) throw Error("Import up to 500 accounts at a time.");
      if (c === "\r" && csv[i+1] === "\n") i++;
      row = []; start = ++line;
    } else if (c === '"' && !value && !closed) quoted = true;
    else if (closed || c === '"') throw Error("Unexpected character near a quote on line " + line);
    else value += c;
  }
  return result;
}

export function preview(body, existing, now = new Date()) {
  const {csv, System, Reviewer, campaign, days, requireMfa} = body ?? {};
  const errors = [], rows = [];
  const invalid = message => ({errors:[message],rows:[]});
  if (typeof csv !== "string" || Buffer.byteLength(csv)>1048576 || /[\0\ufffd]/.test(csv))
    return invalid("Choose a UTF-8 CSV up to 1 MiB.");
  if (![System,Reviewer,campaign].every(s=>typeof s==="string" && s.trim() && s.length<=200 && !/[\r\n\0]/.test(s))
      || !email.test(Reviewer.trim()) || !Number.isInteger(days) || days<1 || days>3650 || typeof requireMfa!=="boolean")
    return invalid("Check the system, campaign, reviewer email and inactivity threshold.");
  let parsed;
  try { parsed = records(csv.replace(/^\uFEFF/,"")); }
  catch (error) { return invalid(error.message); }
  const header = parsed.shift()?.row.map(h=>normalize(h).replace(/[ _-]/g,""));
  if (!header || !parsed.length) return invalid("Include a header and at least one account.");
  const columns = {};
  for (const [key,names] of Object.entries(aliases)) {
    const indices = header.flatMap((h,i)=>names.includes(h)?[i]:[]);
    if (indices.length>1) return invalid("Ambiguous " + key + " columns. Keep one.");
    columns[key]=indices[0];
  }
  if (columns.account===undefined) return invalid("Include an Email or Account column.");
  const scope = {System:System.trim(),Reviewer:normalize(Reviewer),campaign:campaign.trim(),days,requireMfa};
  const same = existing.filter(r=>normalize(r.System)===normalize(System));
  if (same.some(r=>normalize(r.campaign)===normalize(campaign))) errors.push("This campaign already exists for this system.");
  const pending = new Set(same.filter(r=>!r.Decision || r.Decision==="Pending" || (r.Decision==="Rejected" && !r.reconciliation)).map(r=>normalize(r.Account)));
  const seen = new Set();
  for (const {row,line} of parsed) {
    const problem = msg => errors.push("Line "+line+" — "+msg);
    if (row.length!==header.length) { problem("Column count differs from the header."); continue; }
    const get = key => row[columns[key]] || "";
    const account = normalize(get("account")), login = get("login"), mfa = normalize(get("mfa"));
    if (!email.test(account) || account.length>254) problem("Invalid account email.");
    if (account===scope.Reviewer) problem("Choose a reviewer outside this roster.");
    if (seen.has(account)) problem("Duplicate account.");
    if (pending.has(account)) problem("An earlier decision or removal is still open.");
    seen.add(account);
    if (Object.keys(columns).some(key=>get(key).length>300 || /^[=+\-@]/.test(get(key)))) problem("Check long fields or formula prefixes.");
    const flags = [];
    if (login) {
      const time = Date.parse(login);
      if (!/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?Z)?$/.test(login) ||
          !Number.isFinite(time) || new Date(time).toISOString().slice(0,10)!==login.slice(0,10) || time>now.getTime())
        problem("Use a valid past login date (YYYY-MM-DD or UTC timestamp).");
      else if (now-time>days*86400000) flags.push("Inactive over "+days+" days");
    } else flags.push("Login unknown");
    const enabled = ["yes","true","enabled","1"].includes(mfa);
    if (mfa && !enabled && !["no","false","disabled","0"].includes(mfa)) problem("Unrecognized MFA value.");
    if (requireMfa && !enabled) flags.push(mfa?"MFA disabled":"MFA unknown");
    if (/\b(admin(?:istrator)?|owner|root)\b/i.test(get("role"))) flags.push("Privileged role");
    rows.push({line,account,name:get("name"),department:get("department"),role:get("role"),login,mfa,flags});
  }
  const revision = errors.length ? undefined : createHash("sha256").update(JSON.stringify([scope,rows,csv])).digest("hex");
  return {errors,rows,scope,revision};
}
