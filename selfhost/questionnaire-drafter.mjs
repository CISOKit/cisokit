/**
 * Draft from local records and export only human-approved replies.
 * Optional model wording must preserve the original references and statuses.
 */
import { aiStatus, askAI } from "./ai-advisor.mjs";
import { fileDeadlines } from "./coverage.mjs";
import { formulaPrefix } from "./inventory-import.mjs";
import { packs } from "./questionnaire-templates.mjs";

const ignored = new Set("the and for from with our your you how does are who can what where when which about have this that into use customer security checks check records data systems show before after require required requires enforce enforced using used ensure implemented place please describe provide organization company all any users user admin authentication".split(" "));
function words(text) {
  return new Set((text.normalize("NFKC").toLowerCase().replace(/\b(?:multi[\W_]*factor|second[\W_]+factor|2fa|m[\W_]*f[\W_]*a)\b/g, "mfa")
    .replace(/\bpolicies\b/g, "policy").replace(/\bencrypt(?:ed|ion|ing|s)?\b/g, "encrypt").match(/[\p{L}\p{N}]{3,}/gu) || [])
    .filter(word => !ignored.has(word)).map(word => word.length > 3 && word !== "https" ? word.replace(/([^s])s$/, "$1") : word));
}

function index(rows) {
  return rows.map(row => ({
    row, domain: (row.Domain || row.domain || "").toLowerCase(),
    terms: words([row.title, row.tags, row.controlTags, row["Test procedure"],
      row.Description, row["Policy text"]].join(" ")),
  }));
}

function rank(records, {terms, domain, alternatives}, links = new Set()) {
  return records.map(({row, terms: found, domain: category}) => {
    let score = links.has(row.id) ? 100 : 0;
    // A direct evidence link can support a control even if the file has a generic title.
    if (!score && !alternatives.some(group => group.length && group.every(word => found.has(word)))) return {row, score:0};
    for (const word of terms) if (found.has(word)) score += 2;
    // A broad domain can break a tie, but cannot by itself support an answer.
    if (score && domain && (domain === category || found.has(domain))) score++;
    return {row, score};
  }).filter(hit => hit.score).sort((a,b) => b.score - a.score || a.row.id.localeCompare(b.row.id))
    .slice(0, 2).map(({row}) => row);
}

// Bound quoted titles so the full reply fits the editor.
const real = row => typeof row.id === "string" && row.id && typeof row.title === "string" &&
  row.title.trim() && row.title.length <= 2048 && !row.practice && row.source !== "replay" && !row.archived;
const reference = ({id, title}) => ({id, title});
const eligible = /^(active|approved|implemented)$/i;
const gapText = "Gap: no matching control or evidence found";

function deterministicReply({gap, controls, policies, evidence}) {
  return gap ? gapText : [
    ...controls.map(c => 'Our control register lists "' + c.title + '" as ' + c.status +
      (c.test ? " (test result: " + c.test + ")" : "") + "."),
    ...policies.map(p => 'Our approved policy is "' + p.title + '".'),
    ...evidence.map(e => 'The Evidence Vault lists "' + e.title + '".'),
  ].join(" ");
}

export function draftQuestions(questions, {controls = [], policies = [], evidence = [], mappings = []}, now) {
  const today = Date.parse(new Date(now).toISOString().slice(0,10));
  const current = row => real(row) && (!row.expiresAt || Date.parse(row.expiresAt) > now);
  const available = controls.filter(row => current(row) && eligible.test(row.Status));
  const controlIndex = index(available);
  const policyIndex = index(policies.filter(row => current(row) && row["Review state"] === "Approved" &&
    (!row["Review date"] || Date.parse(row["Review date"]) >= today)));
  const files = fileDeadlines(evidence.filter(row => current(row) && !row.archivedAt && !row.supersededBy && row.object),
    controls, mappings, now).filter(file => Date.parse(file.expiresAt) > now && Date.parse(file.uploadedAt || file.updated) <= now);
  const fileIndex = index(files);
  const links = new Map();
  function link(control, file) {
    if (!links.has(control)) links.set(control, []);
    links.get(control).push(file);
  }
  for (const file of files) link(file.Control, file.id);
  for (const row of mappings) link(row.Control, row.Evidence);

  return questions.map(q => {
    // Pack keywords are curated alternatives. For customer questions require the
    // specific topics together so a partial match cannot answer a different question.
    const alternatives = q.keywords?.length
      ? q.keywords.map(phrase => [...words(phrase)])
      : [[...words(q.question)]];
    const query = {terms:new Set(alternatives.flat()), alternatives, domain:q.domain?.toLowerCase()};
    const controls = rank(controlIndex, query).map(row => ({...reference(row), status: row.Status, test: row["Test result"]}));
    const linked = new Set(controls.flatMap(c => links.get(c.id) || []));
    const evidence = rank(fileIndex, query, linked).map(reference);
    const policies = rank(policyIndex, query).map(reference);
    // A policy alone cannot establish implementation. Never fill a gap with a claim.
    const gap = !controls.length && !evidence.length;
    const reply = deterministicReply({gap, controls, policies, evidence});
    const {code, domain, question, expectedEvidence} = q;
    return {code, domain, question, expectedEvidence, controls, policies, evidence, gap, reply, state:"Drafted",
      ...(q.assignee && {assignee:q.assignee,due:q.due})};
  });
}

// Redact by inclusion. Only public topic words and enumerated statuses can leave the workspace.
const vocabulary = new Set(packs.flatMap(p => p.questions.flatMap(q => q.keywords.flatMap(phrase => phrase.split(" ")))));
function redact(text) {
  // Drop the entire suffix after a credential marker, including quoted passphrases.
  return text.normalize("NFKC").replace(/\p{Cf}/gu, "").toLowerCase()
    .split(/authorization|password|passphrase|passcode|passwd|pwd|token|secret|key|bearer|credential|session|cookie|signature|https?:\/\//, 1)[0]
    .split(/\s+/).filter(word => vocabulary.has(word)).slice(0, 24).join(" ");
}

export function polishStatus(env) {
  return aiStatus(env, true);
}

/**
 * The model can select wording for a draft. It cannot add sources or approve a reply.
 * Skip ineligible rows unchanged. On inference failure, rebuild the template locally.
 */
export async function polishDraft(row, env, onAccepted = () => {}) {
  // Zero egress by default. Only the unapproved control summary is eligible.
  if (!polishStatus(env).enabled || row.edited || row.state !== "Drafted" || !row.controls.length || row.gap) return row.reply;
  const fallback = deterministicReply(row);
  try {
    if (row.controls.some(c => !eligible.test(c.status))) return fallback;
    const summary = row.controls.map(c => ({topic: redact(c.title), status: c.status}));
    const instruction = "Use the four layers only as context. Choose the clearest wording for each control in order. Return only sentences in one of these forms: The register shows {0} as Active. We record {0} as Active. The recorded status of {0} is Active. Keep the numbered placeholders {0}, {1} and use the exact supplied status instead of Active.";
    // Project the draft into the same four grounded layers. Only recognized topic
    // words and enumerated statuses leave the workspace, so titles stay local.
    const topics = rows => (rows || []).slice(0, 4).map(item => redact(item.title)).filter(Boolean);
    const policies = topics(row.policies), evidence = topics(row.evidence);
    const facts = {question:redact(row.question), controls:summary, layers:{
      "Layer 1 - Policy":policies.map(topic => ({cite:"[Policy: " + topic + "]", topic, "Review state":"Approved"})),
      "Layer 2 - Control and Procedure":summary.map((c, i) => ({cite:"[Control: {" + i + "}]", ...c})),
      "Layer 3 - Evidence":evidence.map(topic => ({cite:"[Evidence: " + topic + "]", topic})),
      // Compensating records are not part of a draft row. The reply is rebuilt locally.
      "Layer 4 - Compensating or Mitigating Controls":[],
    }};
    const text = await askAI(env, instruction, facts, {polish:true});
    // Accept wording changes only. Restore private titles locally and preserve source facts.
    if (!text || text.length > 1500) return fallback;
    const sentences = text.split(/\s+(?=The |We )/);
    if (sentences.length !== summary.length) return fallback;
    const polished = [];
    for (const [i, c] of row.controls.entries()) {
      const slot = "{" + i + "}";
      const allowed = ["The register shows " + slot + " as ", "We record " + slot + " as ",
        "The recorded status of " + slot + " is "];
      if (!allowed.some(prefix => sentences[i] === prefix + c.status + ".")) return fallback;
      polished.push(sentences[i].replace(slot, () => '"' + c.title + '"'));
      if (c.test) polished.push("Recorded test result: " + c.test + ".");
    }
    onAccepted();
    return [...polished,
      ...row.policies.map(p => "Approved policy: " + p.title + "."),
      ...row.evidence.map(e => "Evidence Vault: " + e.title + ".")].join(" ");
  } catch {
    return fallback;
  }
}

// Guard every cell, including human edits and the session reviewer.
function csvCell(value) {
  const text = String(value).replace(/\r\n?/g, "\n");
  const prefix = formulaPrefix(text) ? "'" : "";
  return '"' + prefix + text.replaceAll('"', '""') + '"';
}

export function exportApproved(rows, format) {
  const table = [["Code","Domain","Question","Approved reply","Reviewer","Approved at"],
    ...rows.filter(r => r.state === "Approved" && r.reviewer && r.approvedAt)
      .map(r => [r.code,r.domain,r.question,r.reply,r.reviewer,r.approvedAt])];
  if (format === "csv") return "\ufeff" + table.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
  const line = row => "| " + row.map(s => s.replace(/[\\|<>\x60*_[\]~&]/g, c => "&#" + c.charCodeAt(0) + ";")
    .replace(/[\r\n]+/g, " ")).join(" | ") + " |";
  return [line(table[0]), line(table[0].map(() => "---")), ...table.slice(1).map(line)].join("\n") + "\n";
}
