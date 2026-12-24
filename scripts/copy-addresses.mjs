import { readFileSync } from "node:fs";
const {exact, suffix} = JSON.parse(readFileSync(new URL("../tooling/reserved-domains.json", import.meta.url)));
export function classify(file, line) {
  const totals = {reserved:0, locator:0, other:0};
  for (const match of line.matchAll(/[\w.+-]+@([\w.-]+\.[a-z]{2,})\b/gi)) {
    const host = match[1].toLowerCase();
    const locator = /(?:^|\/)(?:package-lock|sbom\.cdx)\.json$/.test(file) &&
      match[0].startsWith("git@") && line[match.index + match[0].length] === ":";
    if (locator) totals.locator++;
    else if (exact.includes(host) || suffix.some(s => host.endsWith(s))) totals.reserved++;
    else totals.other++;
  }
  return totals;
}

// Keep dependency identities and hashes intact while omitting author contacts.
export function releaseInventory(sbom) {
  let rewritten = 0, contactsStripped = 0;
  const normalize = (value) => {
    if (typeof value === "string") {
      const next = value.replace(/^git@([\w.-]+)[:/]/, "https://$1/").replace(/^git\+ssh:\/\/git@([\w.-]+)\//, "git+https://$1/");
      if (next !== value) rewritten++;
      return next;
    }
    if (Array.isArray(value)) return value.filter(entry=>{
      if (!/^mailto:/i.test(entry?.url || "")) return true;
      contactsStripped++;
      return false;
    }).map(normalize);
    if (value && typeof value === "object")
      return Object.fromEntries(Object.entries(value).filter(([key])=>{
        if (!["author","authors","email"].includes(key)) return true;
        contactsStripped++;
        return false;
      }).map(([k, v]) => [k, normalize(v)]));
    return value;
  };
  return { inventory: normalize(sbom), rewritten, contactsStripped };
}
