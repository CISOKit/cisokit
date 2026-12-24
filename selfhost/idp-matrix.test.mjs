import { testAddress } from "./test-address.mjs";
import {client} from "./scim-fixture.mjs";
import {it,expect,vi} from "vitest";
import {randomUUID} from "node:crypto";
import {GroupOverage,adapter,finishSignIn,presets,roleFor} from "./auth.mjs";

const providers = {okta:"Okta", google_workspace:"Google Workspace", entra_id:"Microsoft Entra ID"};
it("exercises every configured provider", () => expect(presets).toEqual(providers));
const cells = [
  ["okta","oidc"], ["okta","saml"],
  ["google_workspace","oidc"], ["google_workspace","saml"],
  ["entra_id","oidc"], ["entra_id","saml"],
];
for (const [provider,protocol] of cells) {
  it(provider+" "+protocol+" signs in end to end",async()=>{
    const email=testAddress("person"), issuer="https://id.example.test", tenant=randomUUID();
    const env={SSO_PROVIDER:provider,SSO_PROTOCOL:protocol,SSO_DOMAIN:"example.test",
      PUBLIC_ORIGIN:"https://app.example.test",SSO_GROUPS_CLAIM:"groups",SSO_JIT:"true",
      SSO_GROUP_ROLES:JSON.stringify({Staff:"editor"}),OKTA_ISSUER:issuer,ENTRA_TENANT_ID:tenant,
      OIDC_CLIENT_ID:"fixture",OIDC_CLIENT_SECRET:randomUUID(),SAML_ENTRY_POINT:issuer,SAML_ISSUER:issuer,SAML_CERT:"fixture"};
    const claims={email,sub:"1",email_verified:true,hd:env.SSO_DOMAIN,tid:tenant,groups:["Staff"],issuer,nameID:email};
    const oidc={discovery:vi.fn(),enableNonRepudiationChecks:vi.fn(),ClientSecretPost:vi.fn(),
      randomPKCECodeVerifier:randomUUID,randomNonce:randomUUID,calculatePKCECodeChallenge:vi.fn(),
      buildAuthorizationUrl:()=>new URL(issuer),authorizationCodeGrant:async()=>({claims:()=>claims})};
    const flow={state:randomUUID()};
    class Service {
      getAuthorizeUrlAsync(){return issuer}
      async validatePostResponseAsync(){return {profile:{...claims,inResponseTo:flow.requestId}}}
    }
    const auth=await adapter(env,oidc,Service);
    const {db,call}=client(provider);
    const save=vi.fn();
    const login=async()=>{
      await auth.start(flow);
      return finishSignIn(env,db,auth,flow,{originalUrl:"/sso/callback",body:{RelayState:flow.state}},save);
    };
    flow.test=true;
    expect((await login()).resolved).toBe("editor");
    expect(save).not.toHaveBeenCalled();
    flow.test=false;
    expect((await login()).resolved).toBe("editor");
    expect(save).toHaveBeenCalledWith({email,groups:["Staff"]});
    if (provider === "entra_id" && protocol === "oidc") {
      claims._claim_names = {groups:"directory"};
      await expect(login()).rejects.toThrow(GroupOverage);
      delete claims._claim_names;
      claims.hasgroups = true;
      await expect(login()).rejects.toThrow(GroupOverage);
      delete claims.hasgroups;
    }
    claims.groups = Array(201).fill("Staff");
    await expect(login()).rejects.toThrow(GroupOverage);
    claims.groups = ["Staff"];
    expect(save).toHaveBeenCalledOnce();
    const created=await call("POST","Users",{userName:email,active:true});
    {
      expect(created.status).toBe(201);
      const member={value:created.body.id};
      // The provisioned directory supersedes even a valid group claim.
      expect(await roleFor(env,db,email,flow.groups)).toBe("guest");
      expect((await call("POST","Groups",{displayName:"Staff",members:[member]})).status).toBe(201);
      flow.test=true;
      expect((await login()).resolved).toBe("editor");
      flow.test=false;
      const disabled=await call("PATCH","Users/"+member.value,{
        Operations:[{op:"replace",path:"active",value:false}]
      });
      expect(disabled.status).toBe(200);
    }
    expect(await roleFor(env,db,email,flow.groups)).toBeNull();
    expect((await login()).resolved).toBeNull();
    expect(save).toHaveBeenCalledOnce();
  });
}

for (const provider of Object.keys(providers)) {
  for (const mode of ["bad-iss","bad-aud","reused-nonce","wrong-hd-or-tid","unverified-email"]) {
    it(provider+" oidc rejects "+mode, async()=>{
      const tenant=randomUUID(), issuer="https://id.example.test";
      const env={SSO_PROVIDER:provider,SSO_PROTOCOL:"oidc",SSO_DOMAIN:"example.test",PUBLIC_ORIGIN:"https://app.example.test",
        OKTA_ISSUER:issuer,ENTRA_TENANT_ID:tenant,OIDC_CLIENT_ID:"fixture",OIDC_CLIENT_SECRET:randomUUID(),SSO_JIT:"true"};
      const claims={email:testAddress("review"),sub:"1",email_verified:mode!=="unverified-email",hd:env.SSO_DOMAIN,tid:tenant};
      if(mode==="wrong-hd-or-tid") {
        claims.tid=randomUUID(); claims.hd="other.test";
        if(provider==="okta") claims.email=testAddress("review","other.test");
      }
      // Simulate the library rejecting invalid issuer, audience or nonce at the grant boundary.
      const oidc={discovery:vi.fn(),enableNonRepudiationChecks:vi.fn(),ClientSecretPost:vi.fn(),
        randomPKCECodeVerifier:randomUUID,randomNonce:randomUUID,calculatePKCECodeChallenge:vi.fn(),
        buildAuthorizationUrl:()=>new URL(issuer),authorizationCodeGrant:vi.fn(async()=>{
          if(["bad-iss","bad-aud","reused-nonce"].includes(mode)) throw Error("Invalid grant");
          return {claims:()=>claims};
        })};
      const auth=await adapter(env,oidc), flow={state:randomUUID()},save=vi.fn();
      await auth.start(flow);
      await expect(finishSignIn(env,client(provider).db,auth,flow,{originalUrl:"/sso/callback"},save)).rejects.toThrow();
      expect(oidc.authorizationCodeGrant.mock.calls[0][2]).toEqual({expectedNonce:flow.nonce,expectedState:flow.state,pkceCodeVerifier:flow.verifier,idTokenExpected:true});
      expect(save).not.toHaveBeenCalled();
    });
  }
}
