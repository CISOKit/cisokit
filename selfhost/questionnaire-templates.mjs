/** Original workspace questionnaires and bounded customer CSV intake. */
import { parseInventoryCsv } from "./inventory-import.mjs";

function pack(id, title, description, prefix, rows) {
  const questions = rows.map(([domain, question, terms, expectedEvidence], index) => ({
    code: prefix + "-" + String(index + 1).padStart(2, "0"),
    domain, question, keywords: terms.split(" "), expectedEvidence,
  }));
  return { id, title, description, questions };
}

export const packs = [
  pack("core-saas", "Core SaaS", "A first review of a hosted service and its operating practices.", "CS", [
    ["Governance", "Who checks that security policies still fit the service?", "governance policy review", "Policy review log"],
    ["Assets", "Where do you track the systems that handle our data?", "asset inventory systems", "Asset register"],
    ["Identity", "What extra sign-in check protects the admin console?", "mfa multifactor authentication", "Sign-in settings"],
    ["Access", "How does a new hire get permission to use production tools?", "onboarding provisioning permissions", "Access ticket"],
    ["Access", "How do you find accounts left open after someone leaves?", "offboarding termination deprovisioning", "Departure checklist"],
    ["Devices", "How can you tell which laptops have disk protection turned on?", "device disk encryption endpoint", "Device report"],
    ["Data", "What protects stored customer records from being read directly?", "encryption rest storage", "Storage settings"],
    ["Network", "What keeps requests private on the way to your service?", "tls https transit", "Listener configuration"],
    ["Data", "When do you remove our data after we close an account?", "retention deletion erasure", "Deletion log"],
    ["Development", "Who checks a code change before it ships?", "code pull merge review", "Reviewed change"],
    ["Operations", "How do you track urgent patches through installation?", "patch vulnerability remediation", "Patch report"],
    ["Operations", "Where would an operator look for unusual activity?", "logging monitoring alerts", "Alert history"],
    ["Incidents", "How does an urgent report reach the person on call?", "incident escalation paging", "Escalation log"],
    ["Continuity", "What did the last attempt to restore a backup show?", "backup restore recovery", "Restore report"],
    ["Continuity", "How do you rehearse a service outage?", "continuity outage exercise", "Exercise notes"],
    ["Suppliers", "How do you check a supplier before sharing customer data?", "vendor supplier diligence", "Supplier review"],
    ["People", "How do staff practice spotting suspicious messages?", "phishing awareness training", "Training report"],
    ["Cloud", "How do you spot unintended public storage?", "bucket public exposure", "Exposure scan"],
    ["Testing", "How are findings from independent security testing tracked?", "penetration findings testing", "Findings register"],
    ["Risk", "Who follows up on a risk that missed its target date?", "risk treatment overdue", "Risk register"],
  ]),
  pack("access-identity", "Access and identity", "Trace account decisions from first sign-in through removal.", "AI", [
    ["Identity", "Which applications use a shared sign-in provider?", "sso federation saml", "Application list"],
    ["Identity", "When must a user supply a second factor?", "mfa multifactor authentication", "Factor settings"],
    ["Identity", "How do you check who is asking for a password reset?", "password reset verification", "Reset procedure"],
    ["Access", "Who can grant a new teammate access to billing?", "provisioning onboarding approval", "Grant ticket"],
    ["Access", "How do you trim permissions when a teammate changes jobs?", "transfer permissions role", "Transfer record"],
    ["Access", "What starts account removal on a person's last day?", "offboarding termination removal", "Revocation log"],
    ["Access", "What limits the lifetime of elevated privileges?", "privileged temporary elevation", "Privilege report"],
    ["Identity", "How do you identify the owner of a service account?", "service machine identity", "Account register"],
    ["Identity", "How do you replace keys used by automated jobs?", "key rotation credentials", "Rotation log"],
    ["Access", "What happens to permissions that a reviewer rejects?", "recertification entitlement revocation", "Review decisions"],
    ["Access", "How do you trace use of an emergency login?", "emergency breakglass audit", "Login history"],
    ["Identity", "What ends a session on an unattended device?", "session idle timeout", "Session settings"],
  ]),
  pack("data-cloud-security", "Data and cloud security", "Follow customer data across storage, networks and cloud services.", "DC", [
    ["Data", "Where do you record which fields need special handling?", "classification inventory sensitive", "Data dictionary"],
    ["Cloud", "How do you check where customer workloads run?", "region residency location", "Region inventory"],
    ["Data", "Which storage layers encrypt customer files?", "encryption rest storage", "Encryption settings"],
    ["Network", "How do you block obsolete protocols on public endpoints?", "tls https protocol", "Endpoint scan"],
    ["Cloud", "Who can change the keys that protect stored data?", "kms key permissions", "Key policy"],
    ["Cloud", "How do you test the boundary between customer accounts?", "tenant isolation segregation", "Isolation test"],
    ["Network", "What restricts inbound traffic to private services?", "firewall ingress network", "Firewall rules"],
    ["Cloud", "How do you find differences from approved cloud settings?", "drift configuration baseline", "Drift report"],
    ["Data", "What keeps live records out of development datasets?", "masking anonymization production", "Masking test"],
    ["Data", "How do you confirm that a deletion job finished?", "deletion erasure purge", "Job history"],
    ["Cloud", "Where are changes to cloud permissions recorded?", "cloudtrail logging permissions", "Audit log"],
    ["Data", "What limits how long a download link works?", "expiry signed download", "Link settings"],
  ]),
  pack("incident-continuity", "Incident response and continuity", "Review response decisions, recovery tests and follow-up work.", "IC", [
    ["Incidents", "How does a new alert get assigned to a responder?", "triage alert paging", "Triage ticket"],
    ["Incidents", "What makes a responder raise the severity level?", "severity escalation incident", "Severity guide"],
    ["Incidents", "Who decides when to disconnect an affected system?", "containment isolation incident", "Response log"],
    ["Incidents", "How do you preserve logs needed for an investigation?", "forensic preservation logs", "Custody record"],
    ["Incidents", "How do affected customers receive progress updates?", "notification communication breach", "Notification log"],
    ["Continuity", "Where are recovery targets recorded for each service?", "rto rpo recovery", "Recovery plan"],
    ["Continuity", "How do you detect a missed backup?", "backup failure monitoring", "Backup history"],
    ["Continuity", "What confirms that restored data is usable?", "restore validation backup", "Restore test"],
    ["Continuity", "When did you last practice switching to a standby system?", "failover disaster exercise", "Exercise report"],
    ["Incidents", "How do you check that lessons from an outage led to changes?", "postmortem corrective retrospective", "Action log"],
  ]),
];

export const packMetadata = packs.map(({questions, ...info}) => ({...info, count: questions.length}));

export function importQuestions(text) {
  if (typeof text !== "string" || !text.trim()) throw Error("Choose a nonempty CSV file.");
  if (Buffer.byteLength(text) > 1048576) throw RangeError("CSV exceeds 1 MiB.");
  let parsed;
  try {
    parsed = parseInventoryCsv(text, {neutralize: true});
  } catch {
    throw Error("Invalid CSV. Check headers, quotes, row lengths and cell sizes.");
  }
  const {headers, rows} = parsed;
  const question = headers.indexOf("question");
  if (question < 0) throw Error("CSV needs a Question column.");
  return rows.map((row, i) => {
    if (!row[question]) throw Error("Missing question in record " + (i + 1) + ".");
    return {
      code: row[headers.indexOf("code")] || "Q-" + (i + 1),
      domain: row[headers.indexOf("domain")] || "",
      question: row[question], keywords: [], expectedEvidence: "",
    };
  });
}
