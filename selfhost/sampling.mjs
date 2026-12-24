import { createHash, createHmac, randomBytes } from "node:crypto";

// Illustrative sample sizes by how often a control operates. Operators can change this table.
export const sampleTable = {
  Annual: 1,
  Quarterly: 2,
  Monthly: 2,
  Weekly: 5,
  Daily: 25,
  "Many per day": 40,
};
export const method =
  "Each population id is ranked by HMAC-SHA256 with the recorded seed. The lowest ranked ids form the sample. Anyone with the seed and the population list can repeat the selection.";

export function sampleSize(frequency, population) {
  const wanted = sampleTable[frequency] ?? sampleTable.Quarterly;
  return Math.max(0, Math.min(wanted, population));
}

export function populationDigest(ids) {
  return createHash("sha256").update([...ids].sort().join("\n")).digest("hex");
}

// Deterministic for a given seed and population, independent of input order.
export function drawSample(seed, ids, size) {
  if (!/^[a-f0-9]{32,}$/.test(seed)) throw Error("Invalid seed");
  const unique = [...new Set(ids)];
  return unique
    .map((id) => ({ id, rank: createHmac("sha256", Buffer.from(seed, "hex")).update(id).digest("hex") }))
    .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0))
    .slice(0, Math.max(0, size))
    .map((r) => r.id);
}

export function plan(frequency, ids, seed = randomBytes(16).toString("hex")) {
  const size = sampleSize(frequency, new Set(ids).size);
  return {
    seed,
    size,
    population: new Set(ids).size,
    populationSha256: populationDigest([...new Set(ids)]),
    selected: drawSample(seed, ids, size),
    method,
  };
}
