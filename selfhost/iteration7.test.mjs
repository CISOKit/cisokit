import { it, expect } from "vitest";
import { generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import * as oidc from "openid-client";
import { adapter, presets } from "./auth.mjs";
import { testAddress } from "./test-address.mjs";
import { seal, redact } from "./crypto.mjs";
import { reencryptAllPending } from "./keyring.mjs";
import { riskScore, riskLevel } from "../src/lib/risk-register/scoring";

it("scores inherent and residual risks across every illustrative matrix cell",()=>{
  const levels=["Very Low","Low","Medium","High","Very High"];
  levels.forEach((l,i)=>levels.forEach((impact,j)=>expect(riskScore(l,impact)).toBe((i+1)*(j+1))));
  expect([4,6,16,25].map(riskLevel)).toEqual(["Low","Medium","High","Critical"]);
});

it("rejects a lost update or invalid envelope before maintenance can commit",async()=>{
  const tenant=randomUUID(),id=randomUUID(),key=randomBytes(32);
  const opts={tenant,keys:new Map([[1,key]]),nextVersion:2,nextKey:randomBytes(32)};
  const row={id,kind:"risks",version:1,ciphertext:seal(key,[tenant,"risks",id,1],"{}")};
  let count=0;
  const c={query:async sql=>sql.startsWith("SELECT")?{rows:[row]}:{rowCount:count}};
  await expect(reencryptAllPending(c,opts)).rejects.toThrow("Incomplete");
  count=1;
  expect(await reencryptAllPending(c,opts)).toBe(1);
  await expect(reencryptAllPending(c,{...opts,tenant:randomUUID()})).rejects.toThrow();
});

it("redacts nested callback and database fields even for short strings",()=>{
  expect(redact([{RelayState:"short",signature:"short",databaseUrl:"short"}]))
    .toEqual([{RelayState:"[redacted]",signature:"[redacted]",databaseUrl:"[redacted]"}]);
});

const pair=generateKeyPairSync("rsa",{modulusLength:2048});
const encode=value=>Buffer.from(JSON.stringify(value)).toString("base64url");
for(const provider of Object.keys(presets)) {
  it(provider+" verifies signed grants with the real OIDC client and an offline issuer",async()=>{
    const env={SSO_PROVIDER:provider,SSO_PROTOCOL:"oidc",PUBLIC_ORIGIN:"https://app.example.test",
      SSO_DOMAIN:"example.test",OKTA_ISSUER:"https://id.example.test",ENTRA_TENANT_ID:randomUUID(),
      OIDC_CLIENT_ID:randomUUID(),OIDC_CLIENT_SECRET:randomUUID()};
    const email=testAddress("review");
    let claims,invalid=false;
    const auth=await adapter(env,{...oidc,discovery:async(url,id,secret,method)=>{
      const issuer=url.href.replace(/\/$/,"");
      const config=new oidc.Configuration({issuer,authorization_endpoint:issuer+"/authorize",
        token_endpoint:issuer+"/token",jwks_uri:issuer+"/keys"},id,secret,method);
      config[oidc.customFetch]=async target=>{
        if(String(target).endsWith("/keys")) return Response.json({keys:[{...pair.publicKey.export({format:"jwk"}),kid:"test",use:"sig"}]});
        const input=encode({alg:"RS256",kid:"test"})+"."+encode({...claims,iss:issuer});
        const signature=sign("sha256",Buffer.from(input),pair.privateKey);
        if(invalid) signature[0]^=1;
        return Response.json({token_type:"Bearer",access_token:randomUUID(),id_token:input+"."+signature.toString("base64url")});
      };
      return config;
    }});
    for(const mode of ["valid","signature","state","nonce","audience"]) {
      const flow={state:randomUUID()};
      await auth.start(flow);
      const now=Math.floor(Date.now()/1000);
      claims={email,email_verified:true,sub:randomUUID(),hd:env.SSO_DOMAIN,tid:env.ENTRA_TENANT_ID,
        iat:now,exp:now+300,nonce:mode==="nonce"?randomUUID():flow.nonce,
        aud:mode==="audience"?randomUUID():env.OIDC_CLIENT_ID};
      invalid=mode==="signature";
      const result=auth.finish(flow,{originalUrl:"/sso/callback?code="+randomUUID()+"&state="+(mode==="state"?randomUUID():flow.state)});
      if(mode==="valid") await expect(result).resolves.toBe(email);
      else await expect(result).rejects.toThrow();
    }
  });
}
