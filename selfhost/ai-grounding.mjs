/**
 * Harness validator for advisor replies. Runs on the server before any answer leaves the API.
 * The model is never trusted to police itself:
 * - a citation is valid only if it names a record that was actually supplied in the redacted payload
 * - unlabeled statements without a valid citation are stripped
 * - judgment, gaps and recommendations are labeled Inference and kept apart from cited facts
 * - workspace gaps and role next steps are derived deterministically from the supplied records
 */

export const recordIdPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const kinds = new Map([["control","Control"],["evidence","Evidence"],["policy","Policy"],
  ["risk/exception","Risk/Exception"],["risk","Risk/Exception"],["exception","Risk/Exception"],["workspace","Workspace"]]);
const labelPattern = /^\[(Control|Evidence|Policy|Risk\/Exception|Workspace): (.+)\]$/;
// Any bracketed "Kind: value" token is treated as an attempted citation, known kind or not.
const citationToken = /\[([^\[\]:\n]{1,40}):([^\[\]\n]{0,400})\]/g;
const inferenceMark = /\[\s*inference\s*\]|^\s*inference\s*[:\-]\s*/i;
const judgment = /\b(?:should|recommend(?:ed|s)?|consider|likely|unlikely|probably|suggests?|appears?|seems?|may|might|could|adequate|inadequate|sufficient|insufficient|compliant|compliance|non-compliant|effective|ineffective|weak|strong|best practice|risky|i think|we think)\b/i;
const imperative = /^(?:add|assign|attach|check|collect|complete|confirm|create|document|draft|enable|ensure|establish|link|map|obtain|record|re-?run|re-?test|remediate|replace|request|review|run|schedule|update|upload|verify|approve|implement|define|test|investigate|prioriti[sz]e|start|begin|work through)\b/i;
const MAX_ITEMS = 12;

const normalize = value => String(value ?? "").normalize("NFKC").toLowerCase()
  .replace(/^[\s"'`]+|[\s"'`.]+$/g, "").replace(/\s+/g, " ");

/** Collect every citable record from the payload exactly as it was sent to the provider. */
export function citationCatalog(payload) {
  const entries = [];
  const seen = new WeakSet();
  (function walk(node) {
    if (!node || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const match = typeof node.cite === "string" && node.cite.match(labelPattern);
    if (match) entries.push({kind:match[1], title:match[2], key:normalize(match[2]),
      id:typeof node.id === "string" && recordIdPattern.test(node.id) ? node.id : null, record:node});
    Object.values(node).forEach(walk);
  })(payload);
  return entries;
}

function parseCitation(raw, body) {
  const kind = kinds.get(normalize(raw).replace(/\s*\/\s*/g, "/"));
  const [titlePart, ...rest] = body.split(/\|\s*id\s*:?/i);
  const idPart = rest.join("").trim().toLowerCase();
  return {kind, title:titlePart.trim(), id:idPart || null};
}

/** Resolve one citation against the catalog. Returns the supplied entry or undefined. */
export function resolveCitation(citation, catalog) {
  if (!citation.kind) return;
  const sameKind = catalog.filter(entry => entry.kind === citation.kind);
  if (citation.id) {
    const entry = sameKind.find(row => row.id && row.id === citation.id);
    // An id citation must name a supplied record, and any title given with it must agree.
    if (!entry || (citation.title && normalize(citation.title) !== entry.key)) return;
    return entry;
  }
  const key = normalize(citation.title);
  return key ? sameKind.find(row => row.key === key) : undefined;
}

const label = entry => "[" + entry.kind + ": " + entry.title + (entry.id ? " | id: " + entry.id : "") + "]";
const publicCite = entry => ({kind:entry.kind, title:entry.title, ...(entry.id && {id:entry.id})});

/** Replace each citation with its canonical label, or remove it if it was not supplied. */
function checkCitations(text, catalog) {
  const valid = [], invalid = [];
  const cleaned = text.replace(citationToken, (token, kind, body) => {
    if (/^\s*inference\s*$/i.test(kind)) return token;
    const entry = resolveCitation(parseCitation(kind, body), catalog);
    if (!entry) { invalid.push(token); return ""; }
    if (!valid.includes(entry)) valid.push(entry);
    return label(entry);
  }).replace(/[ \t]{2,}/g, " ").replace(/\s+([.,;:])/g, "$1").trim();
  return {text:cleaned, valid, invalid};
}

const stripMarks = text => text.replace(inferenceMark, "").replace(/\[\s*inference\s*\]/gi, "").replace(/\s{2,}/g, " ").trim();
const withoutCitations = text => text.replace(citationToken, "").replace(/[^\p{L}\p{N}]+/gu, "");

function splitSentences(text) {
  const parts = [];
  let depth = 0, start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "[") depth++;
    else if (ch === "]") depth = Math.max(0, depth - 1);
    else if (depth === 0 && /[.!?]/.test(ch) && /\s/.test(text[i + 1] ?? "")) {
      parts.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  // A fragment that is only citations belongs to the sentence before it.
  const merged = [];
  for (const part of parts.map(part => part.trim()).filter(Boolean)) {
    if (merged.length && !withoutCitations(part)) merged[merged.length - 1] += " " + part;
    else merged.push(part);
  }
  return merged;
}

const outcomeOf = entry => String(entry.record["Latest test outcome"] ?? entry.record["Test result"] ?? "");
function contradicts(text, valid) {
  const controls = valid.filter(entry => entry.kind === "Control");
  if (controls.length !== 1) return false;
  const outcome = outcomeOf(controls[0]);
  const plain = text.replace(citationToken, " ");
  if (/\bpass(?:ed|es|ing)?\b/i.test(plain) && !/\bfail|\berror/i.test(plain)) return /^(failed|error)$/i.test(outcome);
  if (/\bfail(?:ed|s|ing|ure)?\b/i.test(plain) && !/\bpass/i.test(plain)) return /^passed$/i.test(outcome);
  return false;
}

/** A next step counts as quoted only if a quoted span appears verbatim in a validly cited record. */
function quotedFrom(text, valid) {
  const quotes = [...text.matchAll(/"([^"]{8,})"/g)].map(match => normalize(match[1]));
  if (!quotes.length || !valid.length) return false;
  const fields = valid.flatMap(entry => Object.values(entry.record).filter(value => typeof value === "string").map(normalize));
  return quotes.every(quote => fields.some(field => field.includes(quote)));
}

const headings = [
  [/^(?:cited\s+)?(?:facts?|evidence(?: that exists)?|what exists|findings?)$/i, "facts"],
  [/^(?:gaps?|missing(?: evidence)?|what is missing)$/i, "gaps"],
  [/^(?:inferences?|analysis|judg(?:e)?ments?)$/i, "inference"],
  [/^(?:next steps?|recommendations?|actions?|recommended actions?)$/i, "steps"],
];
function heading(line) {
  const bare = line.replace(/^#+\s*|\*\*/g, "").replace(/[:\s]+$/, "").trim();
  return headings.find(([pattern]) => pattern.test(bare))?.[1];
}

/**
 * Validate a model reply against the supplied payload.
 * Returns only content that passed validation, plus counts of what was removed or relabeled.
 */
export function validateAdvice(text, payload, {role = "editor", mode = "advisor"} = {}) {
  const catalog = citationCatalog(payload);
  const facts = [], inferences = [], modelGaps = [], modelSteps = [];
  const issues = [];
  let stripped = 0, flagged = 0;
  const flag = reason => { flagged++; issues.push({action:"flagged", reason}); };
  const strip = reason => { stripped++; issues.push({action:"stripped", reason}); };

  function labeled(raw, bucket) {
    const {text:cleaned, valid, invalid} = checkCitations(stripMarks(raw), catalog);
    if (invalid.length) flag("unverified citation removed");
    if (!withoutCitations(cleaned)) { if (invalid.length || raw.trim()) strip("empty after validation"); return; }
    const item = {text:cleaned, citations:valid.map(publicCite), label:"Inference", source:"model"};
    if (bucket === "steps") {
      if (quotedFrom(cleaned, valid)) item.label = "Quoted from record";
      modelSteps.push(item);
    } else (bucket === "gaps" ? modelGaps : inferences).push(item);
  }

  function factual(sentence) {
    const {text:cleaned, valid, invalid} = checkCitations(sentence, catalog);
    if (!withoutCitations(cleaned)) { strip(invalid.length ? "unverified citation" : "empty"); return; }
    if (!valid.length) {
      if (invalid.length) return strip("unverified citation");
      // Unlabeled recommendations are relabeled, never shown as facts.
      if (imperative.test(cleaned)) { flag("unlabeled recommendation relabeled as Inference"); return labeled(cleaned, "steps"); }
      return strip("uncited factual assertion");
    }
    if (invalid.length) flag("unverified citation removed");
    if (contradicts(cleaned, valid)) return strip("contradicts cited record");
    if (judgment.test(cleaned.replace(citationToken, " "))) {
      flag("unlabeled judgment relabeled as Inference");
      inferences.push({text:cleaned, citations:valid.map(publicCite), label:"Inference", source:"model"});
      return;
    }
    facts.push({text:cleaned, citations:valid.map(publicCite)});
  }

  let section = "facts";
  for (const rawLine of String(text ?? "").split(/\r?\n/)) {
    const line = rawLine.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim();
    if (!line) continue;
    const next = heading(line);
    if (next) { section = next; continue; }
    if (/^advisory only/i.test(line)) continue;
    if (/^gap\s*:/i.test(line)) { labeled(line.replace(/^gap\s*:\s*/i, ""), "gaps"); continue; }
    if (/^(?:next step|recommendation)\s*:/i.test(line)) { labeled(line.replace(/^[^:]+:\s*/, ""), "steps"); continue; }
    if (section === "gaps" || section === "steps") { labeled(line, section); continue; }
    const mark = line.search(/\[\s*inference\s*\]|^\s*inference\s*[:\-]/i);
    if (section === "inference" || mark === 0) { labeled(line, "inference"); continue; }
    const head = mark > 0 ? line.slice(0, mark) : line;
    for (const sentence of splitSentences(head)) factual(sentence);
    if (mark > 0) labeled(line.slice(mark), "inference");
  }

  const derived = workspaceGaps(payload, catalog, mode);
  const gaps = [...derived.map(({text, citations}) => ({text, citations, label:"Workspace record", source:"workspace"})),
    ...modelGaps].slice(0, MAX_ITEMS);
  const nextSteps = dedupe([...roleSteps(derived, role), ...modelSteps]).slice(0, MAX_ITEMS);
  const result = {facts:facts.slice(0, MAX_ITEMS), inferences:inferences.slice(0, MAX_ITEMS), gaps, nextSteps,
    validation:{stripped, flagged, issues:issues.slice(0, 50)}};
  return {answer:render(result), ...result};
}

function dedupe(items) {
  const seen = new Set();
  return items.filter(item => !seen.has(normalize(item.text)) && seen.add(normalize(item.text)));
}

const layer = (payload, name) => {
  const layers = payload?.layers ?? payload?.facts?.layers ?? {};
  return Array.isArray(layers[name]) ? layers[name] : [];
};
const entryFor = (catalog, record) => catalog.find(entry => entry.record === record);

/** Gaps the server can prove from the supplied records. Each one cites the record it is about. */
export function workspaceGaps(payload, catalog = citationCatalog(payload), mode = "advisor") {
  const gaps = [];
  const add = (type, text, entries = [], extra = {}) =>
    gaps.push({type, text, citations:entries.filter(Boolean).map(publicCite), entries:entries.filter(Boolean), ...extra});
  const policies = layer(payload, "Layer 1 - Policy");
  const controls = layer(payload, "Layer 2 - Control and Procedure");
  const compensating = layer(payload, "Layer 4 - Compensating or Mitigating Controls");
  if (mode === "review") {
    const focus = entryFor(catalog, controls[0]);
    const evidence = Array.isArray(payload?.evidence) ? payload.evidence : [];
    if (focus) {
      const outcome = outcomeOf(focus);
      if (payload.linkedCount === 0) add("no-evidence", "No current evidence is linked to " + label(focus) + ".", [focus]);
      if (/^(failed|error)$/i.test(outcome)) add("failing", label(focus) + " has a latest test outcome of " + outcome + ".", [focus]);
      else if (!/^passed$/i.test(outcome)) add("untested", label(focus) + " has no recorded passing or failing test outcome.", [focus]);
      if (!policies.length) add("no-policy", "No approved policy in the workspace matched " + label(focus) + ".", [focus]);
      if (!compensating.length) add("no-compensating", "No related control, risk treatment or approved exception was found for " + label(focus) + ".", [focus]);
    }
    for (const row of evidence) {
      const entry = entryFor(catalog, row);
      if (!entry) continue;
      if (row.freshness === "Stale") add("stale", label(entry) + " is past its review cadence.", [entry]);
      else if (row.freshness === "Missing") add("missing-file", label(entry) + " has no stored file.", [entry]);
      if (row.locked === false) add("unaccepted", label(entry) + " has not been accepted by an auditor request.", [entry]);
    }
  } else {
    const summary = catalog.find(entry => entry.kind === "Workspace");
    const facts = payload?.facts ?? {};
    const count = (key, text, type) => {
      if (typeof facts[key] === "number" && facts[key] > 0)
        add(type, facts[key] + " " + text + (summary ? " " + label(summary) : "") + ".", [summary]);
    };
    count("failing", "controls have a failing or error test result", "failing-count");
    count("untested", "controls have no recorded test outcome", "untested-count");
    count("staleEvidence", "evidence records are past their review cadence", "stale-count");
    count("overdueReminders", "reminders are overdue", "overdue-count");
    if (!policies.length) add("no-policy", "No approved policy in the workspace matched this question.");
    for (const row of controls) {
      const entry = entryFor(catalog, row);
      if (entry && /^(failed|error)$/i.test(outcomeOf(entry))) add("failing", label(entry) + " has a latest test outcome of " + outcomeOf(entry) + ".", [entry]);
    }
  }
  for (const row of compensating) {
    const entry = entryFor(catalog, row);
    const expires = Date.parse(row.Expires);
    if (entry && row.State === "Approved" && Number.isFinite(expires) && expires < Date.now())
      add("expired-exception", label(entry) + " expired on " + row.Expires + ".", [entry]);
  }
  return gaps.map(gap => ({...gap, text:gap.text.replace(/\s+\./g, ".").replace(/\s{2,}/g, " ").trim()}));
}

/** Concrete next steps for the requester role. These are always labeled Inference. */
export function roleSteps(gaps, role = "editor") {
  const admin = role === "admin";
  const step = (gap, text) => ({text, citations:gap.citations, label:"Inference", source:"workspace", role});
  const target = gap => gap.entries?.[0] ? label(gap.entries[0]) : "this objective";
  const steps = gaps.map(gap => {
    switch (gap.type) {
      case "no-evidence": return step(gap, "Link or upload current evidence for " + target(gap) + " in Evidence Vault.");
      case "failing": return step(gap, admin
        ? "Assign an owner and due date to remediate " + target(gap) + ", then confirm the retest result."
        : "Record the remediation and rerun the test procedure for " + target(gap) + ".");
      case "untested": return step(gap, "Run the test procedure for " + target(gap) + " and record the result.");
      case "no-policy": return step(gap, admin
        ? "Approve a policy that states the objective for " + target(gap) + "."
        : "Draft a policy covering " + target(gap) + " and submit it for admin approval.");
      case "no-compensating": return step(gap, admin
        ? "Decide whether a risk treatment or time-bound exception is needed for " + target(gap) + "."
        : "Map any related control that meets the same objective as " + target(gap) + ".");
      case "stale": return step(gap, "Collect a fresh copy of " + target(gap) + " and update its upload date.");
      case "missing-file": return step(gap, "Attach the file for " + target(gap) + " or archive the placeholder.");
      case "unaccepted": return step(gap, admin
        ? "Send " + target(gap) + " to the auditor portal for acceptance."
        : "Confirm " + target(gap) + " is complete before an admin shares it with auditors.");
      case "expired-exception": return step(gap, admin
        ? "Renew or close " + target(gap) + " and record the decision."
        : "Flag " + target(gap) + " to an admin for renewal or closure.");
      case "failing-count": return step(gap, admin
        ? "Assign owners for the failing controls listed in the program summary."
        : "Start with the failing controls in the program summary and record retest results.");
      case "untested-count": return step(gap, "Schedule tests for the untested controls in the program summary.");
      case "stale-count": return step(gap, "Refresh the stale evidence records listed in Evidence Vault.");
      case "overdue-count": return step(gap, "Work through the overdue reminders, oldest first.");
      default: return undefined;
    }
  }).filter(Boolean);
  return dedupe(steps).slice(0, 6);
}

/** Safe plain text for clients that only read answer. */
export function render({facts, inferences, gaps, nextSteps, validation}) {
  const lines = ["Facts (cited workspace records)"];
  lines.push(...(facts.length ? facts.map(item => "- " + item.text) : ["- No cited workspace facts were returned."]));
  lines.push("", "Gaps");
  lines.push(...(gaps.length ? gaps.map(item => "- " + (item.source === "model" ? "[Inference] " : "") + item.text)
    : ["- No gaps were identified from the supplied records."]));
  if (inferences.length) lines.push("", "Inference (model judgment, verify before acting)", ...inferences.map(item => "- [Inference] " + item.text));
  if (nextSteps.length) lines.push("", "Next steps", ...nextSteps.map(item =>
    "- [" + (item.label === "Quoted from record" ? "Quoted" : "Inference") + "] " + item.text));
  if (validation.stripped) lines.push("", validation.stripped + " uncited or unverified statement" +
    (validation.stripped === 1 ? " was" : "s were") + " removed.");
  return lines.join("\n");
}
