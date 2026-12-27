/** Original workspace questionnaires and bounded customer CSV intake. */
import { parseInventoryCsv } from "./inventory-import.mjs";
import { validAssignment } from "./uplift/supplier-questionnaires/assignment.mjs";

function pack(id, title, description, prefix, rows) {
  const questions = rows.map(([domain, question, terms, expectedEvidence], index) => ({
    code: prefix + "-" + String(index + 1).padStart(2, "0"),
    domain, question, keywords: terms.split("|"), expectedEvidence,
  }));
  return { id, title, description, questions };
}

export const packs = [
  pack("core-saas", "Core SaaS", "A first review of a hosted service and its operating practices.", "CS", [
    ["Governance", "Who checks that security policies still fit the service?", "policy governance|policy review", "Policy review log"],
    ["Assets", "Where do you track the systems that handle our data?", "asset inventory|asset register", "Asset register"],
    ["Identity", "What extra sign-in check protects the admin console?", "mfa", "Sign-in settings"],
    ["Access", "How does a new hire get permission to use production tools?", "onboarding|provisioning", "Access ticket"],
    ["Access", "How do you find accounts left open after someone leaves?", "offboarding|deprovisioning|termination", "Departure checklist"],
    ["Devices", "How can you tell which laptops have disk protection turned on?", "disk encryption|device encryption|endpoint encryption", "Device report"],
    ["Data", "What protects stored customer records from being read directly?", "encryption rest|storage encryption", "Storage settings"],
    ["Network", "What keeps requests private on the way to your service?", "tls|https|encryption transit", "Listener configuration"],
    ["Data", "When do you remove our data after we close an account?", "retention|deletion|erasure", "Deletion log"],
    ["Development", "Who checks a code change before it ships?", "code review|pull request|merge request", "Reviewed change"],
    ["Operations", "How do you track urgent patches through installation?", "patch|patching|vulnerability remediation", "Patch report"],
    ["Operations", "Where would an operator look for unusual activity?", "logging|monitoring|alerting", "Alert history"],
    ["Incidents", "How does an urgent report reach the person on call?", "incident escalation|paging", "Escalation log"],
    ["Continuity", "What did the last attempt to restore a backup show?", "backup restore|backup recovery|restore test", "Restore report"],
    ["Continuity", "How do you rehearse a service outage?", "continuity exercise|outage exercise", "Exercise notes"],
    ["Suppliers", "How do you check a supplier before sharing customer data?", "vendor assessment|supplier review|vendor review|supplier diligence", "Supplier review"],
    ["People", "How do staff practice spotting suspicious messages?", "phishing|awareness training", "Training report"],
    ["Cloud", "How do you spot unintended public storage?", "public bucket|public storage|bucket exposure", "Exposure scan"],
    ["Testing", "How are findings from independent security testing tracked?", "penetration|pentest", "Findings register"],
    ["Risk", "Who follows up on a risk that missed its target date?", "risk treatment|overdue risk", "Risk register"],
  ]),
  pack("access-identity", "Access and identity", "Trace account decisions from first sign-in through removal.", "AI", [
    ["Identity", "Which applications use a shared sign-in provider?", "sso|federation|saml", "Application list"],
    ["Identity", "When must a user supply a second factor?", "mfa", "Factor settings"],
    ["Identity", "How do you check who is asking for a password reset?", "password reset", "Reset procedure"],
    ["Access", "Who can grant a new teammate access to billing?", "provisioning|onboarding", "Grant ticket"],
    ["Access", "How do you trim permissions when a teammate changes jobs?", "role transfer|role change", "Transfer record"],
    ["Access", "What starts account removal on a person's last day?", "offboarding|termination|deprovisioning", "Revocation log"],
    ["Access", "What limits the lifetime of elevated privileges?", "privileged access|elevation", "Privilege report"],
    ["Identity", "How do you identify the owner of a service account?", "service account|machine identity", "Account register"],
    ["Identity", "How do you replace keys used by automated jobs?", "key rotation|credential rotation", "Rotation log"],
    ["Access", "What happens to permissions that a reviewer rejects?", "recertification|entitlement review|revocation", "Review decisions"],
    ["Access", "How do you trace use of an emergency login?", "emergency access|breakglass", "Login history"],
    ["Identity", "What ends a session on an unattended device?", "idle timeout|session timeout", "Session settings"],
  ]),
  pack("data-cloud-security", "Data and cloud security", "Follow customer data across storage, networks and cloud services.", "DC", [
    ["Data", "Where do you record which fields need special handling?", "classification|sensitive inventory", "Data dictionary"],
    ["Cloud", "How do you check where customer workloads run?", "residency|workload region", "Region inventory"],
    ["Data", "Which storage layers encrypt customer files?", "encryption rest|storage encryption", "Encryption settings"],
    ["Network", "How do you block obsolete protocols on public endpoints?", "tls|https", "Endpoint scan"],
    ["Cloud", "Who can change the keys that protect stored data?", "kms|key permissions", "Key policy"],
    ["Cloud", "How do you test the boundary between customer accounts?", "tenant isolation|tenant segregation", "Isolation test"],
    ["Network", "What restricts inbound traffic to private services?", "firewall|ingress", "Firewall rules"],
    ["Cloud", "How do you find differences from approved cloud settings?", "drift|configuration baseline", "Drift report"],
    ["Data", "What keeps live records out of development datasets?", "masking|anonymization", "Masking test"],
    ["Data", "How do you confirm that a deletion job finished?", "deletion|erasure|purge", "Job history"],
    ["Cloud", "Where are changes to cloud permissions recorded?", "cloudtrail|permission logging", "Audit log"],
    ["Data", "What limits how long a download link works?", "signed link|signed download|link expiry", "Link settings"],
  ]),
  pack("incident-continuity", "Incident response and continuity", "Review response decisions, recovery tests and follow-up work.", "IC", [
    ["Incidents", "How does a new alert get assigned to a responder?", "alert triage|incident triage|paging", "Triage ticket"],
    ["Incidents", "What makes a responder raise the severity level?", "incident severity|incident escalation", "Severity guide"],
    ["Incidents", "Who decides when to disconnect an affected system?", "containment|incident isolation", "Response log"],
    ["Incidents", "How do you preserve logs needed for an investigation?", "forensic|log preservation", "Custody record"],
    ["Incidents", "How do affected customers receive progress updates?", "breach notification|incident communication", "Notification log"],
    ["Continuity", "Where are recovery targets recorded for each service?", "rto|rpo|recovery target", "Recovery plan"],
    ["Continuity", "How do you detect a missed backup?", "backup monitoring|backup failure", "Backup history"],
    ["Continuity", "What confirms that restored data is usable?", "restore validation|backup restore|restore test", "Restore test"],
    ["Continuity", "When did you last practice switching to a standby system?", "failover|disaster exercise", "Exercise report"],
    ["Incidents", "How do you check that lessons from an outage led to changes?", "postmortem|incident retrospective|corrective action", "Action log"],
  ]),
];

export const packMetadata = packs.map(({questions, ...info}) => ({...info, count: questions.length}));

export function importQuestions(text) {
  if (typeof text !== "string" || !text.length) throw Error("Choose a nonempty CSV file.");
  if (Buffer.byteLength(text) > 1048576) throw RangeError("CSV exceeds 1 MiB.");
  if (!text.trim()) throw Error("Choose a nonempty CSV file.");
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
    const assignee = (row[headers.indexOf("owner")] || "").trim();
    const due = (row[headers.indexOf("due")] || "").trim();
    if (!validAssignment(assignee,due)) throw Error("Check Owner and Due in record " + (i + 1) + ". Use an owner up to 160 characters and a date in YYYY-MM-DD format.");
    return {
      ...(assignee && {assignee,due}),
      code: row[headers.indexOf("code")] || "Q-" + (i + 1),
      domain: row[headers.indexOf("domain")] || "",
      question: row[question], keywords: [], expectedEvidence: "",
    };
  });
}
