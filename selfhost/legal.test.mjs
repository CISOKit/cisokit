import { it, expect } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { componentLines, recordedLines } from "../scripts/third-party-notices.mjs";
import { log } from "./crypto.mjs";
import { pack, unpack, archiveNotice } from "./archive.mjs";
import { GUEST_AGREEMENT_VERSION, guestAgreement, guestAgreementText } from "./guest-agreement.mjs";
import { packageFiles } from "../scripts/source-digest.mjs";

const read = (path) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
const dashes = new RegExp("[" + String.fromCharCode(0x2013) + String.fromCharCode(0x2014) + "]");

it("keeps the verbatim PolyForm Shield License 1.0.0 text", () => {
  expect(createHash("sha256").update(read("LICENSE")).digest("hex"))
    .toBe("67530f8e9adfcc5d2e9d72b804500cebb7472ff84c34a6729a80a2a9be901ee6");
});

it("preserves the exact legal entity and attribution line in the Required Notice", () => {
  const notice = read("NOTICE");
  expect(createHash("sha256").update(notice.split("\n")[0]).digest("hex")).toBe("056d9f802bdfaec41e0870d60297586c4bf690fa231f2b0bd5bc2487f94d46e3");
  expect(notice).toContain("THIRD_PARTY_NOTICES.txt");
  expect(notice).toContain("CC-BY-4.0");
});

it("never summarizes the license as internal use only", () => {
  for (const file of ["README.md", "LICENSE.md", "NOTICE", "CONTRIBUTING.md", "LICENSE_FAQ.md",
    "src/lib/hosting-copy.ts", "src/selfhost/components/HostingPrompt.tsx"]) {
    const body = read(file);
    expect(body, file).not.toMatch(/free to self-host for internal use|internal use only/i);
    expect(body, file).not.toMatch(dashes);
  }
  expect(read("CONTRIBUTING.md")).toContain("not accepting outside code contributions yet");
  expect(read("CONTRIBUTING.md")).toContain("Developer Certificate of Origin 1.1");
});

it("lists every shipped third-party component and ships the notices", () => {
  expect(recordedLines()).toEqual(componentLines());
  expect(read("THIRD_PARTY_NOTICES.txt")).not.toMatch(dashes);
  for (const file of ["THIRD_PARTY_NOTICES.txt", "LICENSE_FAQ.md", "LICENSE.md", "scripts/third-party-notices.mjs"])
    expect(packageFiles).toContain(file);
  expect(read("Dockerfile")).toContain("COPY LICENSE NOTICE THIRD_PARTY_NOTICES.txt ./");
  expect(read(".dockerignore")).toContain("!THIRD_PARTY_NOTICES.txt");
});

it("never writes the archive passphrase to logs", () => {
  const passphrase = "synthetic passphrase for redaction 0123";
  const lines = [];
  log("export", (line) => lines.push(line), { passphrase, archive: { passphrase } });
  expect(lines.join("\n")).not.toContain(passphrase);
});

it("carries a versioned notice inside new archives and still opens older ones", () => {
  const passphrase = "synthetic passphrase for archive 0123456";
  const opened = unpack(passphrase, pack(passphrase, { company: [] }, {}));
  expect(opened.notice).toEqual(archiveNotice);
  expect(archiveNotice.version).toBe(1);
  expect(archiveNotice.text).toContain("not legal advice, an accredited audit or a formal certification");
});

it("uses one versioned guest agreement that names the operator, not CISOKit", () => {
  const agreement = guestAgreement("Example Co");
  expect(agreement.version).toBe(GUEST_AGREEMENT_VERSION);
  expect(agreement.title).toBe("Confidentiality agreement (version " + GUEST_AGREEMENT_VERSION + ")");
  expect(agreement.paragraphs[0]).toContain("Example Co. CISOKit, the software provider, is not a party.");
  expect(guestAgreementText()).toContain("This organization shares these documents");
  expect(guestAgreementText("Example Co")).not.toEqual(guestAgreementText("Other Co"));
  expect(agreement.paragraphs.join(" ")).not.toMatch(dashes);
});
