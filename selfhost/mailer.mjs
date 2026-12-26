/**
 * Only explicitly configured transports may cross the network boundary.
 * Mailbox headers are untrusted. Transport details stay inside this module.
 * Callers receive delivery metadata even when the audit store fails.
 */
import net from "node:net";
import tls from "node:tls";
import { createHash, createHmac, randomUUID } from "node:crypto";

const control = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const host = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
export function mailbox(value) {
  if (typeof value !== "string" || value.length > 254 || control.test(value)) return false;
  const [local, domain, extra] = value.split("@");
  return extra === undefined && local.length <= 64 && /^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*$/i.test(local)
    && !!domain?.includes(".") && host.test(domain);
}
export function mailConfig(e = process.env) {
  const provider = ["smtp","ses","microsoft-graph"].includes(e.EMAIL_PROVIDER) ? e.EMAIL_PROVIDER : null;
  const missing = [];
  const need = (key, ok = e[key]?.trim()) => { if (!ok) missing.push(key); };
  need("EMAIL_PROVIDER",provider);
  need("EMAIL_FROM",mailbox(e.EMAIL_FROM));
  if (e.EMAIL_REPLY_TO) need("EMAIL_REPLY_TO",mailbox(e.EMAIL_REPLY_TO));
  const port = Number(e.SMTP_PORT || 587);
  const region = e.AWS_SES_REGION || e.AWS_REGION;
  if (provider === "smtp") {
    need("SMTP_HOST",!!e.SMTP_HOST && host.test(e.SMTP_HOST));
    need("SMTP_PORT",Number.isInteger(port) && port > 0 && port <= 65535);
    need("SMTP_SECURE",["","true","false","auto"].includes(e.SMTP_SECURE || ""));
    if (e.SMTP_USER || e.SMTP_PASS) { need("SMTP_USER"); need("SMTP_PASS"); }
  } else if (provider === "microsoft-graph") {
    need("MS_GRAPH_TENANT_ID",!!e.MS_GRAPH_TENANT_ID && host.test(e.MS_GRAPH_TENANT_ID));
    need("MS_GRAPH_CLIENT_ID");
    need("MS_GRAPH_CLIENT_SECRET");
  } else if (provider === "ses") {
    need("AWS_SES_REGION",/^[a-z]{2}(?:-[a-z0-9]+)+-\d+$/.test(region));
    if (e.AWS_ACCESS_KEY_ID || e.AWS_SECRET_ACCESS_KEY || e.AWS_SESSION_TOKEN) {
      need("AWS_ACCESS_KEY_ID"); need("AWS_SECRET_ACCESS_KEY");
    }
  }
  return {provider, configured:!missing.length, missing, fromDomain:mailbox(e.EMAIL_FROM) ? e.EMAIL_FROM.split("@")[1] : null,
    region, port, implicit:e.SMTP_SECURE === "true" || (e.SMTP_SECURE !== "false" && port === 465)};
}
export const isMailConfigured = env => mailConfig(env).configured;
export function mailStatus(env) {
  const {provider,configured,missing,fromDomain} = mailConfig(env);
  return {provider,configured,missing,fromDomain};
}

const b64 = value => Buffer.from(value).toString("base64");
export const dotStuff = value => value.replace(/^\./gm,"..");
function subjectLine(value) {
  if (/^[ -~]{1,68}$/.test(value)) return value;
  const chunks = [""];
  for (const char of value) {
    if (Buffer.byteLength(chunks.at(-1) + char) > 42) chunks.push("");
    chunks[chunks.length-1] += char;
  }
  return chunks.map(s => "=?UTF-8?B?" + b64(s) + "?=").join("\r\n ");
}
export function mime({to,subject,text,html}, e) {
  if (![to,e.EMAIL_FROM,e.EMAIL_REPLY_TO || to].every(mailbox) || typeof subject !== "string" || control.test(subject))
    throw Error("Invalid mail header");
  const boundary = randomUUID();
  const part = (type,body) => ["Content-Type: text/"+type+"; charset=UTF-8","Content-Transfer-Encoding: base64","",
    b64(body).match(/.{1,76}/g)?.join("\r\n") || ""];
  return ["From: "+e.EMAIL_FROM,"To: "+to,...(e.EMAIL_REPLY_TO ? ["Reply-To: "+e.EMAIL_REPLY_TO] : []),
    "Date: "+new Date().toUTCString(),"Message-ID: <"+randomUUID()+"@"+e.EMAIL_FROM.split("@")[1]+">",
    "Subject: "+subjectLine(subject),"MIME-Version: 1.0",
    ...(html ? ['Content-Type: multipart/alternative; boundary="'+boundary+'"',"","--"+boundary,
      ...part("plain",text),"--"+boundary,...part("html",html),"--"+boundary+"--"] : part("plain",text))].join("\r\n");
}

async function smtp(m, e, config, deps, signal) {
  const options = {host:e.SMTP_HOST,port:config.port,servername:e.SMTP_HOST,rejectUnauthorized:true};
  const connect = deps.smtpConnect || ((opts,secure) => secure ? tls.connect(opts) : net.connect(opts));
  let socket, buffer = "", pending;
  const fail = () => pending?.reject(Error("SMTP unavailable"));
  const read = chunk => {
    buffer += chunk.toString();
    if (buffer.length > 65536 || !pending) return fail();
    const lines = buffer.split("\r\n");
    if (lines.at(-1) !== "" || /^\d{3}-/.test(lines.at(-2))) return;
    const code = Number(buffer.slice(0,3));
    if (!pending.codes.includes(code) || lines.slice(0,-1).some((line,i) =>
      !line.startsWith(code + (i === lines.length-2 ? " " : "-")))) return fail();
    pending.resolve(buffer);
    pending = null;
    buffer = "";
  };
  function attach(secure, existing) {
    socket = connect(existing ? {...options,socket:existing} : options, secure);
    socket.on("error",fail).on("close",fail).on("data",read);
  }
  const command = (line,...codes) => new Promise((resolve,reject) => {
    if (signal.aborted || socket.destroyed) return reject(Error("SMTP closed"));
    pending = {resolve,reject,codes};
    if (line !== null) socket.write(line+"\r\n");
  });
  const stop = () => socket?.destroy();
  signal.addEventListener("abort",stop,{once:true});
  try {
    attach(config.implicit);
    await command(null,220);
    let hello = await command("EHLO localhost",250);
    if (!config.implicit) {
      if (!/^250[ -]STARTTLS\b/im.test(hello)) throw Error("TLS required");
      await command("STARTTLS",220);
      socket.off("data",read);
      attach(true,socket);
      hello = await command("EHLO localhost",250);
    }
    if (e.SMTP_USER) {
      const auth = hello.match(/^250[ -]AUTH[ =](.*)/im)?.[1] || "";
      if (/\bPLAIN\b/i.test(auth)) await command("AUTH PLAIN "+b64("\0"+e.SMTP_USER+"\0"+e.SMTP_PASS),235);
      else if (/\bLOGIN\b/i.test(auth)) {
        await command("AUTH LOGIN",334);
        await command(b64(e.SMTP_USER),334);
        await command(b64(e.SMTP_PASS),235);
      } else throw Error("Authentication unavailable");
    }
    await command("MAIL FROM:<"+e.EMAIL_FROM+">",250);
    await command("RCPT TO:<"+m.to+">",250,251);
    await command("DATA",354);
    await command(dotStuff(mime(m,e))+"\r\n.",250);
    await command("QUIT",221).catch(()=>{});
  } finally { stop(); }
}

const tokens = new WeakMap(), roles = new WeakMap();
const sha = value => createHash("sha256").update(value).digest("hex");
const mac = (key,value) => createHmac("sha256",key).update(value).digest();
async function graph(m,e,request,now) {
  const key = sha(JSON.stringify([e.MS_GRAPH_TENANT_ID,e.MS_GRAPH_CLIENT_ID,e.MS_GRAPH_CLIENT_SECRET]));
  let token = tokens.get(e);
  if (token?.key !== key || !(token.until > now + 60000)) {
    const response = await request("https://login.microsoftonline.com/"+e.MS_GRAPH_TENANT_ID+"/oauth2/v2.0/token",{
      method:"POST",body:new URLSearchParams({client_id:e.MS_GRAPH_CLIENT_ID,client_secret:e.MS_GRAPH_CLIENT_SECRET,
        grant_type:"client_credentials",scope:"https://graph.microsoft.com/.default"})});
    const {access_token,expires_in} = await response.json();
    if (!access_token) throw Error("Authorization failed");
    token = {key,value:access_token,until:now + Number(expires_in)*1000};
    tokens.set(e,token);
  }
  const recipient = address => [{emailAddress:{address}}];
  await request("https://graph.microsoft.com/v1.0/users/"+encodeURIComponent(e.EMAIL_FROM)+"/sendMail",{
    method:"POST",headers:{Authorization:"Bearer "+token.value,"Content-Type":"application/json"},
    body:JSON.stringify({saveToSentItems:false,message:{subject:m.subject,toRecipients:recipient(m.to),
      replyTo:e.EMAIL_REPLY_TO ? recipient(e.EMAIL_REPLY_TO) : undefined,
      body:{contentType:m.html ? "HTML" : "Text",content:m.html || m.text}}})});
}

async function credentials(e,request,now) {
  if (e.AWS_ACCESS_KEY_ID) return {AccessKeyId:e.AWS_ACCESS_KEY_ID,SecretAccessKey:e.AWS_SECRET_ACCESS_KEY,Token:e.AWS_SESSION_TOKEN};
  const relative = e.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI;
  const endpoint = relative ? "http://169.254.170.2"+relative : e.AWS_CONTAINER_CREDENTIALS_FULL_URI;
  const cached = roles.get(e);
  if (cached?.endpoint === endpoint && cached?.until > now + 60000) return cached.value;
  let response;
  if (endpoint) {
    const url = new URL(endpoint);
    if (url.username || url.password || (relative && url.origin !== "http://169.254.170.2") ||
      !(url.protocol === "https:" || (url.protocol === "http:" &&
        ["169.254.170.2","169.254.170.23","127.0.0.1","[::1]","[fd00:ec2::23]","localhost"].includes(url.hostname))))
      throw Error("Invalid credential endpoint");
    response = await request(url.href);
  } else {
    const base = "http://169.254.169.254/latest/";
    const token = await (await request(base+"api/token",{method:"PUT",headers:{"X-aws-ec2-metadata-token-ttl-seconds":"60"}})).text();
    if (!token) throw Error("Missing metadata token");
    const options = {headers:{"X-aws-ec2-metadata-token":token}};
    const path = base+"meta-data/iam/security-credentials/";
    const name = (await (await request(path,options)).text()).trim();
    if (!/^[\w+=,.@-]+$/.test(name)) throw Error("Invalid role");
    response = await request(path+encodeURIComponent(name),options);
  }
  const value = await response.json();
  if (!value.AccessKeyId || !value.SecretAccessKey || !value.Token || !(Date.parse(value.Expiration)>now))
    throw Error("Missing credentials");
  roles.set(e,{endpoint,value,until:Date.parse(value.Expiration)});
  return value;
}

async function ses(m,e,region,request,now) {
  const {AccessKeyId,SecretAccessKey,Token} = await credentials(e,request,now);
  const host = "email."+region+".amazonaws.com", path = "/v2/email/outbound-emails";
  const content = Data => ({Data,Charset:"UTF-8"});
  const body = JSON.stringify({FromEmailAddress:e.EMAIL_FROM,Destination:{ToAddresses:[m.to]},
    ReplyToAddresses:e.EMAIL_REPLY_TO ? [e.EMAIL_REPLY_TO] : undefined,
    Content:{Simple:{Subject:content(m.subject),Body:{Text:content(m.text),Html:m.html ? content(m.html) : undefined}}}});
  const date = new Date(now).toISOString().replace(/[:-]|\.\d{3}/g,""), day = date.slice(0,8);
  const hash = sha(body);
  const headers = {"content-type":"application/json",host,"x-amz-content-sha256":hash,"x-amz-date":date};
  if (Token) headers["x-amz-security-token"] = Token;
  const names = Object.keys(headers).sort(), signed = names.join(";");
  const canonical = ["POST",path,"",names.map(k=>k+":"+headers[k]+"\n").join(""),signed,hash].join("\n");
  const scope = [day,region,"ses","aws4_request"];
  const key = scope.reduce(mac,"AWS4"+SecretAccessKey);
  const signature = mac(key,["AWS4-HMAC-SHA256",date,scope.join("/"),sha(canonical)].join("\n")).toString("hex");
  headers.authorization = "AWS4-HMAC-SHA256 Credential="+AccessKeyId+"/"+scope.join("/")+", SignedHeaders="+signed+", Signature="+signature;
  await request("https://"+host+path,{method:"POST",headers,body});
}

const messages = {
  test:["CISOKit test email","Your outbound email connection is working."],
  invite:["Auditor invitation","Use your private link to open the audit. Do not forward it."],
  trust:["Trust Center access approved","Use your private link to view the approved documents. Do not forward it."],
  returned:["Audit request returned","A response needs revision. Sign in to review the request."],
  access:["Access review pending","Sign in to review your assigned accounts."],
  reminders:["Overdue work","Sign in to review your overdue items."],
  "password-reset":["Reset your operator passphrase","This private link expires in 15 minutes. If you did not request it, ignore this email."]
};
const escape = s => s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
export function notification(template,to,link,detail="") {
  const [subject,intro] = messages[template];
  const body = [intro,detail].filter(Boolean).join("\n");
  return {template,to,subject,text:[body,link].filter(Boolean).join("\n\n"),
    html:'<div style="font:16px/1.5 sans-serif;color:#183246"><h2>'+escape(subject)+'</h2><p>'+
      escape(body).replaceAll("\n","<br>")+'</p>'+(link ? '<a style="color:#165aad" href="'+escape(link)+'">Open CISOKit</a>' : "")+'</div>'};
}

export async function sendMail(m,deps={}) {
  const e = deps.env || process.env, config = mailConfig(e);
  const valid = mailbox(m.to);
  let outcome = "skipped", timer;
  if (config.configured) {
    outcome = "rejected";
    if (valid && typeof m.subject === "string" && m.subject.length > 0 && m.subject.length <= 512 &&
        !control.test(m.subject) && [m.displayName,m.fromName,m.toName].every(v=>v === undefined || (typeof v==="string" && !control.test(v)))) {
      const controller = new AbortController(), signal = controller.signal;
      try {
        const request = async (url,options) => {
          signal.throwIfAborted();
          const response = await (deps.fetch || fetch)(url,{...options,redirect:"error",signal});
          if (!response.ok) throw Error("Delivery failed");
          return response;
        };
        const now = (deps.now || Date.now)();
        await Promise.race([new Promise((_,reject)=>{
          timer = setTimeout(()=>{ controller.abort(); reject(Error("Delivery timed out")); },deps.timeoutMs ?? 15000);
        }), config.provider === "smtp" ? smtp(m,e,config,deps,signal) :
          config.provider === "ses" ? ses(m,e,config.region,request,now) : graph(m,e,request,now)]);
        outcome = "sent";
      } catch { outcome = "failed"; }
      finally { clearTimeout(timer); }
    }
  }
  try {
    await deps.store?.put("events",{title:"Outbound email",kind:"email",action:"send",
      actor:["Operator","Admin","System"].includes(deps.actor) ? deps.actor : "System",
      template:typeof m.template==="string" && Object.hasOwn(messages,m.template) ? m.template : "custom",
      recipientDomain:valid ? m.to.split("@")[1].toLowerCase() : null,provider:config.provider,outcome});
  } catch { /* Audit availability must not change the delivery result. */ }
  return {attempted:["sent","failed"].includes(outcome),sent:outcome==="sent",outcome};
}
