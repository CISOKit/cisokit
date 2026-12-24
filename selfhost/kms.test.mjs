import {createServer} from "node:http";
import {randomBytes,randomUUID} from "node:crypto";
import {KMSClient} from "@aws-sdk/client-kms";
import {it,beforeAll,afterAll,expect} from "vitest";
import {reencrypt} from "./keyring.mjs";
import {seal,open,index,wrapper,rotationEnabled} from "./crypto.mjs";

const data = randomBytes(32), blob = randomBytes(48).toString("base64");
const requests = [];
let client, key;
const server = createServer(async(req,res)=>{
  let body="";
  for await (const chunk of req) body+=chunk;
  const input=JSON.parse(body), op=req.headers["x-amz-target"];
  requests.push({op,input});
  res.setHeader("Content-Type","application/x-amz-json-1.1");
  if(input.KeyId==="offline") res.writeHead(503).end("{}");
  else if(op==="TrentService.Encrypt") res.end(JSON.stringify({CiphertextBlob:blob}));
  else if(op==="TrentService.GetKeyRotationStatus") res.end(JSON.stringify({KeyRotationEnabled:true}));
  else if(op==="TrentService.Decrypt" && input.CiphertextBlob===blob && input.EncryptionContext.tenant==="review" && input.EncryptionContext.version==="3")
    res.end(JSON.stringify({Plaintext:data.toString("base64")}));
  else res.writeHead(400).end("{}");
});
beforeAll(async()=>{
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  client=new KMSClient({endpoint:"http://127.0.0.1:"+server.address().port,region:"us-east-1",maxAttempts:1,
    credentials:{accessKeyId:randomUUID(),secretAccessKey:randomUUID()}});
  key=wrapper("review",3,null,"test",client);
});
afterAll(()=>{client.destroy();server.close()});
it("sends tenant and key version as encryption context",async()=>{
  await key.wrap(data);
  expect(requests.at(-1).input.EncryptionContext).toEqual({tenant:"review",version:"3",purpose:"cisokit-data"});
});
it("rejects mismatched context",async()=>{
  await expect(wrapper("other",3,null,"test",client).unwrap(await key.wrap(data))).rejects.toThrow();
});
it("reads rotation status",async()=>expect(await rotationEnabled("test",client)).toBe(true));
it("sends plaintext only to Encrypt",async()=>{
  expect((await key.unwrap(await key.wrap(data))).equals(data)).toBe(true);
  expect(requests.filter(r=>r.op!=="TrentService.Encrypt").every(r=>!JSON.stringify(r).includes(data.toString("base64")))).toBe(true);
});
it("fails closed on service errors without returning key material",async()=>{
  const error=await wrapper("review",3,null,"offline",client).wrap(data).catch(e=>e);
  expect(error.$metadata.httpStatusCode).toBe(503);
  expect(error.message.includes(data.toString("base64"))).toBe(false);
});

it("keeps old rows readable during transition and rebuilds lookups under the new version",()=>{
  const tenant=randomUUID(), id=randomUUID(), kind="people";
  const previous=randomBytes(32), nextKey=randomBytes(32);
  const contact=randomUUID(), plain=JSON.stringify({Email:contact});
  const ciphertext=seal(previous,[tenant,kind,id,1],plain);
  const rows=[{id,kind,version:1,ciphertext}];
  const [updated]=reencrypt({tenant,rows,keys:new Map([[1,previous]]),nextVersion:2,nextKey});
  expect(open(previous,[tenant,kind,id,1],ciphertext).toString()===plain).toBe(true);
  expect(open(nextKey,[tenant,kind,id,2],updated.ciphertext).toString()===plain).toBe(true);
  expect(updated.lookup===index(nextKey,contact)).toBe(true);
  expect(updated.lookup===index(previous,contact)).toBe(false);
  expect(()=>open(nextKey,[tenant,kind,id,1],updated.ciphertext)).toThrow();
});
