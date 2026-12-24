import { testAddress } from "./test-address.mjs";
import { describe, expect, it } from "vitest";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { SignedXml } from "xml-crypto";
import { SAML } from "@node-saml/node-saml";
import { adapter, presets } from "./auth.mjs";

// Ephemeral mock IdP. Replace only certificate lookup, keeping the library's XML and signature verification.
const {privateKey, publicKey} = generateKeyPairSync("rsa", {modulusLength:2048});
class TestService extends SAML {
  async getKeyInfosAsPem() { return [publicKey.export({type:"spki",format:"pem"})]; }
}
const canonical = "http://www.w3.org/2001/10/xml-exc-c14n#";
function sign(xml, element) {
  const signer = new SignedXml({
    privateKey, canonicalizationAlgorithm:canonical,
    signatureAlgorithm:"http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
  });
  const xpath = "/*[local-name(.)='" + element + "']";
  signer.addReference({xpath, transforms:["http://www.w3.org/2000/09/xmldsig#enveloped-signature",canonical],
    digestAlgorithm:"http://www.w3.org/2001/04/xmlenc#sha256"});
  signer.computeSignature(xml,{location:{reference:xpath+"/*[local-name(.)='Issuer']",action:"after"}});
  return signer.getSignedXml();
}
const origin = "https://review.example.test";
const issuer = "https://id.example.test";
const ns = "urn:oasis:names:tc:SAML:2.0:assertion";
const callback = origin+"/sso/callback";
async function exchange(provider, mode) {
  const auth = await adapter({SSO_PROVIDER:provider, SSO_PROTOCOL:"saml", SSO_DOMAIN:"example.test",
    PUBLIC_ORIGIN:origin, SAML_ENTRY_POINT:issuer, SAML_ISSUER:issuer, SAML_CERT:"ephemeral"},null,TestService);
  const flow = {state:randomUUID()};
  await auth.start(flow);
  const at = new Date().toISOString(), until = new Date(Date.now()+120000).toISOString();
  // Comment injection: a parser that stops at the first text node would read only the first identity.
  const who = mode==="comment" ? ""+testAddress("user","example.test")+"<!---->.attacker.test" : testAddress("user");
  const assertion = `<s:Assertion xmlns:s="${ns}" ID="_${randomUUID()}" Version="2.0" IssueInstant="${at}">
    <s:Issuer>${issuer}</s:Issuer>
    <s:Subject><s:NameID>${who}</s:NameID>
      <s:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">
        <s:SubjectConfirmationData InResponseTo="${flow.requestId}" Recipient="${callback}" NotOnOrAfter="${until}"/>
      </s:SubjectConfirmation>
    </s:Subject>
    <s:Conditions NotOnOrAfter="${until}"><s:AudienceRestriction>
      <s:Audience>${origin}/${mode==="wrong-audience"?"other":"sso"}</s:Audience>
    </s:AudienceRestriction></s:Conditions>
    <s:AttributeStatement><s:Attribute Name="email"><s:AttributeValue>${who}</s:AttributeValue></s:Attribute></s:AttributeStatement>
  </s:Assertion>`;
  const response = `<p:Response xmlns:p="urn:oasis:names:tc:SAML:2.0:protocol" ID="_${randomUUID()}" Version="2.0"
    Destination="${callback}" InResponseTo="${flow.requestId}" IssueInstant="${at}">
    <s:Issuer xmlns:s="${ns}">${issuer}</s:Issuer>
    <p:Status><p:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></p:Status>
    ${mode==="unsigned-assertion"?assertion:sign(assertion,"Assertion")}
  </p:Response>`;
  let xml = mode==="unsigned-response"?response:sign(response,"Response");
  // Signature wrapping: an unsigned assertion for another user sits beside the signed one.
  if (mode==="wrapped") {
    const forged = assertion.replaceAll(testAddress("user"),testAddress("attacker"))
      .replace(/ID="_[^"]+"/,`ID="_${randomUUID()}"`);
    xml = xml.replace("</p:Status>","</p:Status>"+forged);
  }
  if (mode==="reference") xml = xml.replace(/Reference URI="#[^"]+"/, 'Reference URI="#missing"');
  if (mode==="duplicate") xml = xml.replace(/<s:Assertion ([^>]*?)ID="[^"]+"/, '<s:Assertion $1ID="'+xml.match(/<p:Response [^>]*?ID="([^"]+)"/)[1]+'"');
  if (mode==="transform") xml = xml.replace(/<Transform Algorithm="[^"]+"/, '<Transform Algorithm="urn:example:unsupported"');
  return auth.finish(flow,{body:{RelayState:flow.state,SAMLResponse:Buffer.from(xml).toString("base64")}});
}
for (const provider of Object.keys(presets)) describe(provider+" SAML verification", () => {
  it("accepts a signed response and signed assertion",async () => {
    expect(await exchange(provider,"valid")).toBe(testAddress("user"));
  });
  const cases = {
    "unsigned-assertion": "rejects an unsigned assertion",
    "unsigned-response": "rejects an unsigned response",
    "wrong-audience": "rejects a wrong audience",
    wrapped: "rejects XML signature wrapping with an unsigned assertion beside the signed one",
    comment: "rejects an out-of-domain NameID split by a comment under exclusive canonicalization",
    reference: "rejects a Reference URI pointing at a different ID",
    duplicate: "rejects duplicate element IDs",
    transform: "rejects an unsupported transform"
  };
  for (const [mode, title] of Object.entries(cases))
    it(title+" ["+mode+"]",async () => { await expect(exchange(provider,mode)).rejects.toThrow(); });
});
