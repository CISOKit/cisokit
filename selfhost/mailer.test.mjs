/**
 * In-memory relays and HTTP responses isolate mail tests from external services.
 * Fixtures exercise the transport boundary and inspect only synthetic data.
 * Provider errors must remain private even when the audit sink fails.
 */
import { expect,it,vi } from "vitest";
import { readFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import { dotStuff, mailStatus, notification, mime, sendMail } from "./mailer.mjs";
import { testAddress } from "./test-address.mjs";

const to = testAddress("reader"), from = testAddress("sender");
const message = notification("test",to);
const smtp = {EMAIL_PROVIDER:"smtp",EMAIL_FROM:from,SMTP_HOST:"relay.example.test",SMTP_USER:"relay",SMTP_PASS:"private-password"};
const graph = {EMAIL_PROVIDER:"microsoft-graph",EMAIL_FROM:from,MS_GRAPH_TENANT_ID:"tenant",MS_GRAPH_CLIENT_ID:"client",MS_GRAPH_CLIENT_SECRET:"private-client"};
const ses = {EMAIL_PROVIDER:"ses",EMAIL_FROM:from,AWS_REGION:"us-west-2"};
const ok = value => ({ok:true,json:async()=>value,text:async()=>value});

it("keeps deployment settings empty until configured",()=>{
  const read = name=>readFileSync(new URL("../"+name,import.meta.url),"utf8").split(/\r?\n/).map(line=>line.trim());
  const example = read(".env.example"), compose = read("docker-compose.yml"), production = read("docker-compose.prod.yml");
  for (const name of ["EMAIL_PROVIDER","EMAIL_FROM","EMAIL_REPLY_TO","LOCAL_OPERATOR_EMAIL","SMTP_HOST","SMTP_PORT",
    "SMTP_USER","SMTP_PASS","SMTP_SECURE","MS_GRAPH_TENANT_ID","MS_GRAPH_CLIENT_ID","MS_GRAPH_CLIENT_SECRET",
    "AWS_SES_REGION","AWS_REGION","AWS_ACCESS_KEY_ID","AWS_SECRET_ACCESS_KEY","AWS_SESSION_TOKEN",
    "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI","AWS_CONTAINER_CREDENTIALS_FULL_URI"]) {
    expect(example).toContain(name+"=");
    expect(compose).toContain("- "+name+"=${"+name+":-}");
    expect(production).toContain(name+": ${"+name+":-}");
  }
});

it("never resolves or connects with absent, invalid or incomplete settings",async()=>{
  const network = vi.fn(), put = vi.fn();
  for (const env of [{},{EMAIL_PROVIDER:""},{...smtp,EMAIL_PROVIDER:"unknown"},{...smtp,SMTP_HOST:""},
    {...graph,MS_GRAPH_CLIENT_SECRET:""},{...ses,AWS_ACCESS_KEY_ID:"partial"}]) {
    expect(mailStatus(env).configured).toBe(false);
    expect(await sendMail(message,{env,smtpConnect:network,fetch:network,lookup:network,store:{put}})).toMatchObject({outcome:"skipped"});
  }
  expect(network).not.toHaveBeenCalled();
  expect(put).toHaveBeenCalledTimes(6);
  expect(mailStatus({...graph,MS_GRAPH_CLIENT_SECRET:""}).missing).toEqual(["MS_GRAPH_CLIENT_SECRET"]);
});

it("rejects mailbox, subject and display name injection before transport",async()=>{
  const network = vi.fn();
  for (const bad of ["\r","\n","\0","\t","\x7f","\u0085","\u2028"]) {
    for (const key of ["to","subject","displayName"]) {
      expect((await sendMail({...message,[key]:to+bad},{env:smtp,smtpConnect:network})).outcome).toBe("rejected");
    }
    for (const key of ["EMAIL_FROM","EMAIL_REPLY_TO"])
      await sendMail(message,{env:{...graph,[key]:from+bad},fetch:network});
  }
  for (const address of [to+","+from,"a".repeat(256)+to,"."+to,"a.."+to,"Name <"+to+">"])
    expect((await sendMail({...message,to:address},{env:graph,fetch:network})).sent).toBe(false);
  expect(network).not.toHaveBeenCalled();
});

it("encodes UTF-8 alternatives, escapes template content and stuffs leading dots",()=>{
  const m = notification("invite",to,'https://example.test/?a="&',"<private>");
  expect(m.html).toContain("&lt;private&gt;");
  expect(m.html).toContain("&quot;&amp;");
  const raw = mime({...m,subject:"Ol\u00e1"},smtp);
  expect(raw).toContain("Subject: =?UTF-8?B?T2zDoQ==?=");
  expect(raw).toContain("multipart/alternative");
  expect(raw).toContain(Buffer.from(m.text).toString("base64").slice(0,72));
  expect(raw.match(/Content-Transfer-Encoding: base64/g)).toHaveLength(2);
  expect(dotStuff(".a\r\n..b\r\nx")).toBe("..a\r\n...b\r\nx");
});

it.each([false,true])("negotiates a verified SMTP channel before authentication, implicit %s",async implicit=>{
  const writes = [], connections = [];
  const replies = implicit ? ["250-A\r\n250 AUTH PLAIN","235 ok"] :
    ["250-relay\r\n250-STARTTLS\r\n250 SIZE 100000","220 ready","250-A\r\n250 AUTH LOGIN","334 user","334 password","235 ok"];
  replies.push("250 ok","250 ok","354 go","250 queued","221 bye");
  const smtpConnect = (opts,secure)=>{
    connections.push({opts,secure});
    const socket = new EventEmitter();
    socket.destroy = vi.fn();
    socket.write = line=>{
      writes.push(line.trimEnd());
      const reply = replies.shift()+"\r\n";
      queueMicrotask(()=>{ socket.emit("data",reply.slice(0,4)); socket.emit("data",reply.slice(4)); });
    };
    if (!opts.socket) queueMicrotask(()=>socket.emit("data","220 relay\r\n"));
    return socket;
  };
  const env = {...smtp,SMTP_PORT:implicit ? "465" : ""};
  expect((await sendMail(message,{env,smtpConnect})).sent).toBe(true);
  expect(connections.at(-1)).toMatchObject({secure:true,opts:{rejectUnauthorized:true,servername:smtp.SMTP_HOST,port:implicit?465:587}});
  if (!implicit) expect(writes.slice(0,4)).toEqual(["EHLO localhost","STARTTLS","EHLO localhost","AUTH LOGIN"]);
  else expect(writes[1]).toMatch(/^AUTH PLAIN /);
  expect(writes.slice(-5,-2)).toEqual(["MAIL FROM:<"+from+">","RCPT TO:<"+to+">","DATA"]);
  expect(writes.at(-2)).toMatch(/\r\n\.$/);
  expect(writes.at(-1)).toBe("QUIT");
});

it("stops before authentication when the relay omits STARTTLS",async()=>{
  const socket = new EventEmitter();
  socket.destroy = vi.fn();
  socket.write = vi.fn(()=>queueMicrotask(()=>socket.emit("data","250 AUTH PLAIN LOGIN\r\n")));
  const smtpConnect = ()=>{
    queueMicrotask(()=>socket.emit("data","220 ready\r\n"));
    return socket;
  };
  expect((await sendMail(message,{env:smtp,smtpConnect})).outcome).toBe("failed");
  expect(socket.write.mock.calls).toEqual([["EHLO localhost\r\n"]]);
  expect(socket.destroy).toHaveBeenCalled();
});

it("uses client credentials, a cached Graph token and a sender-scoped URL",async()=>{
  const fetch = vi.fn(async()=>ok({access_token:"opaque",expires_in:3600}));
  const env = {...graph,EMAIL_REPLY_TO:from};
  for (const time of [0,100,3599000]) await sendMail(message,{env,fetch,now:()=>time});
  expect(fetch).toHaveBeenCalledTimes(5);
  const [[url,auth],[send,options]] = fetch.mock.calls;
  expect(url).toBe("https://login.microsoftonline.com/tenant/oauth2/v2.0/token");
  expect(auth.body.get("scope")).toBe("https://graph.microsoft.com/.default");
  expect(auth.body.get("grant_type")).toBe("client_credentials");
  expect(send).toBe("https://graph.microsoft.com/v1.0/users/"+encodeURIComponent(from)+"/sendMail");
  expect(options.headers.Authorization).toBe("Bearer opaque");
  expect(JSON.parse(options.body)).toMatchObject({saveToSentItems:false,message:{toRecipients:[{emailAddress:{address:to}}]}});
});

it("signs the SES JSON payload, region, date and temporary security token",async()=>{
  const fetch = vi.fn(async()=>ok());
  const env = {...ses,AWS_ACCESS_KEY_ID:"access",AWS_SECRET_ACCESS_KEY:"private-key",AWS_SESSION_TOKEN:"opaque"};
  expect((await sendMail(message,{env,fetch,now:()=>0})).sent).toBe(true);
  const [[url,{body,headers,method}]] = fetch.mock.calls;
  expect(url).toBe("https://email.us-west-2.amazonaws.com/v2/email/outbound-emails");
  expect(method).toBe("POST");
  expect(JSON.parse(body).Destination.ToAddresses).toEqual([to]);
  expect(headers["x-amz-content-sha256"]).toBe(createHash("sha256").update(body).digest("hex"));
  expect(headers["x-amz-security-token"]).toBe("opaque");
  expect(headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=access\/19700101\/us-west-2\/ses\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date;x-amz-security-token, Signature=[a-f0-9]{64}$/);
});

it.each([false,true])("caches role credentials from IMDSv2 or container %s",async container=>{
  const env = {...ses,...(container && {AWS_CONTAINER_CREDENTIALS_RELATIVE_URI:"/creds"})};
  const fetch = vi.fn(async url=>ok(url.endsWith("/token") ? "metadata" : url.endsWith("/") ? "task" :
    {AccessKeyId:"role",SecretAccessKey:"secret",Token:"session",Expiration:"2099-01-01T00:00:00Z"}));
  for (let i=0;i<2;i++) expect((await sendMail(message,{env,fetch})).sent).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(container ? 3 : 5);
  if (container) expect(fetch.mock.calls[0][0]).toBe("http://169.254.170.2/creds");
  else {
    expect(fetch.mock.calls[0][1].method).toBe("PUT");
    expect(fetch.mock.calls[1][1].headers["X-aws-ec2-metadata-token"]).toBe("metadata");
  }
});

it("destroys stalled sockets and aborts stalled HTTPS calls",async()=>{
  const socket = Object.assign(new EventEmitter(),{destroy:vi.fn()});
  const fetch = vi.fn(()=>new Promise(()=>{}));
  for (const env of [smtp,graph])
    expect((await sendMail(message,{env,timeoutMs:10,fetch,smtpConnect:()=>socket})).outcome).toBe("failed");
  expect(socket.destroy).toHaveBeenCalled();
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
});

it("limits outcomes and events to safe metadata even on nested failures",async()=>{
  const put = vi.fn(async()=>{throw Error("sink");});
  const secrets = [smtp.SMTP_PASS,graph.MS_GRAPH_CLIENT_SECRET,"private-key","session-token","oauth-token",to,from];
  const fail = ()=>{throw Error(secrets.join(" "));};
  for (const env of [smtp,graph,{...ses,AWS_ACCESS_KEY_ID:"key",AWS_SECRET_ACCESS_KEY:"private-key",AWS_SESSION_TOKEN:"session-token"}]) {
    const result = await sendMail({...message,text:"oauth-token"},{env,actor:to,store:{put},fetch:fail,smtpConnect:fail});
    expect(result.outcome).toBe("failed");
    const data = JSON.stringify([result,mailStatus(env),put.mock.calls]);
    for (const secret of secrets) expect(data).not.toContain(secret);
  }
  expect(put.mock.calls[0][1]).toMatchObject({recipientDomain:"example.test",outcome:"failed",kind:"email"});
});
