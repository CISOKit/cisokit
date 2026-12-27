/**
 * Versioned tabletop scenario library. All narrative text is original synthetic
 * CISOKit material written for practice; no organization, person or event is real.
 *
 * A scenario is identified by key and version. Publishing a change means adding a
 * new entry with a higher version and leaving the earlier entry in place, so a run
 * started on version 1 can still be resumed, scored and reported exactly as it was
 * presented. Each run also stores a frozen copy and its digest (see engine.mjs).
 *
 * Step fields:
 *   seconds      decision time limit shown as a countdown
 *   facilitator  prompts shown only to the facilitator while the step is open
 *   choices      quality is best, acceptable or poor; action is the follow up the
 *                after-action report proposes when that choice is made
 */

const step = (key, title, category, seconds, narrative, question, facilitator, choices) =>
  ({ key, title, category, seconds, narrative, question, facilitator, choices });
const choice = (key, label, quality, feedback, action = "") => ({ key, label, quality, feedback, action });

const ransomware = {
  key: "ransomware",
  version: 2,
  title: "Encrypted file shares",
  summary: "Ransomware spreads across shared drives on a Monday morning. Contain it, decide how to talk about it and restore service.",
  difficulty: "Intermediate",
  minutes: 30,
  steps: [
    step("detect", "First reports", "Detection", 180,
      "At 08:40 the service desk receives four calls in ten minutes. Staff in finance and operations see files renamed with an unfamiliar extension and a text note in every folder. The endpoint console shows a burst of alerts from one file server.",
      "What do you do in the first fifteen minutes?",
      ["Ask who owns the decision to declare an incident and how quickly they can be reached.",
        "Inject: a manager asks whether everyone should restart their laptops."],
      [choice("declare", "Declare an incident, open the response channel and isolate the affected file server from the network", "best",
        "Declaring early gives one person authority to act and stops the spread before it reaches more systems."),
      choice("investigate", "Ask the desk to collect more reports before deciding whether this is an incident", "acceptable",
        "More facts help, but every minute of waiting lets encryption continue. Set a short time box for triage.",
        "Write a triage time box into the incident response plan so the on call lead declares within fifteen minutes of a credible report."),
      choice("restart", "Tell staff to restart their machines and see whether the problem clears", "poor",
        "Restarting destroys memory evidence and can trigger further encryption on reconnect.",
        "Publish a first response card for the service desk that says isolate, do not restart, and escalate.")]),
    step("scope", "Scope the spread", "Containment", 240,
      "Isolation of the first server slows the alerts, but two more servers and a backup appliance now show the same rename pattern. A domain administrator account logged in to all three overnight.",
      "How do you contain the spread without losing the evidence you need?",
      ["Probe whether the team knows where offline or immutable backups live and who can reach them.",
        "Inject: the compromised administrator account belongs to someone on leave."],
      [choice("segment", "Disable the administrator account, block lateral traffic between server segments and preserve images of the affected hosts", "best",
        "Removing the attacker's access path and segmenting the network contains the incident while keeping evidence intact."),
      choice("shutdown", "Power off every server in the data center until the cause is known", "acceptable",
        "A full shutdown stops the spread but takes down unaffected services and erases volatile evidence.",
        "Document a tiered containment plan that names which segments to isolate before a full shutdown is considered."),
      choice("wipe", "Start reimaging the affected servers immediately to get people working", "poor",
        "Reimaging before scoping removes evidence and risks restoring onto systems the attacker still controls.",
        "Require evidence preservation and root cause confirmation before any rebuild of an affected host.")]),
    step("demand", "The demand", "Communication", 240,
      "A message on the encrypted servers demands payment within 72 hours and claims a copy of customer records was taken. A reporter emails the press inbox asking for comment.",
      "Who do you bring in and what do you say?",
      ["Ask who is allowed to speak to the press and whether a holding statement exists.",
        "Discuss who decides on payment and what information that person needs."],
      [choice("counsel", "Engage legal counsel and the insurer, send a short holding statement and validate the data theft claim before any payment discussion", "best",
        "Counsel and the insurer shape notification duties and negotiation, and a holding statement buys time without speculation."),
      choice("silent", "Decline all comment until the investigation finishes", "acceptable",
        "Silence avoids errors but can damage trust if the story runs without your context.",
        "Prepare an approved holding statement template and name the spokesperson in the communication plan."),
      choice("pay", "Pay quickly to make the problem go away before word spreads", "poor",
        "Paying without validation or advice can breach sanctions rules, does not guarantee recovery and does not remove a notification duty.",
        "Write a ransom decision procedure that requires counsel, insurer and executive sign off.")]),
    step("recover", "Restore and learn", "Recovery", 300,
      "Offline backups from Saturday are intact. The investigation confirms the entry point was a remote access account without multifactor sign in. Leadership wants the business running by tomorrow.",
      "How do you restore and make sure this does not recur?",
      ["Ask how long a full restore takes in practice and when it was last tested.",
        "Capture which improvements need an owner and a date before the session ends."],
      [choice("staged", "Restore in priority order onto rebuilt hosts, reset privileged credentials, enforce multifactor sign in on remote access and schedule a review", "best",
        "A staged restore onto clean systems with the entry point closed prevents reinfection and gives the review clear inputs."),
      choice("fast", "Restore everything at once from backup tonight and fix the remote access gap next quarter", "acceptable",
        "Speed matters, but leaving the entry point open invites a second incident.",
        "Close the remote access multifactor gap within thirty days and verify it with a control test."),
      choice("same", "Bring the original servers back online once the files are decrypted", "poor",
        "The original hosts may still carry the attacker's tools and the same weakness remains open.",
        "Adopt a rebuild rather than recover rule for any host confirmed as compromised.")]),
  ],
};

// Version 1 is kept so runs started before the scope step was revised still resume as presented.
const ransomwareV1 = {
  ...ransomware,
  version: 1,
  steps: [ransomware.steps[0], {
    ...ransomware.steps[1],
    narrative: "Isolation of the first server slows the alerts, but two more servers now show the same rename pattern.",
  }, ransomware.steps[2], ransomware.steps[3]],
};

const mailbox = {
  key: "mailbox",
  version: 1,
  title: "Compromised finance mailbox",
  summary: "A supplier is told to send future invoices to a new bank account. The request came from your own mailbox.",
  difficulty: "Beginner",
  minutes: 20,
  steps: [
    step("notice", "A puzzled supplier", "Detection", 150,
      "A long standing supplier calls accounts payable to confirm a change of bank details. The request came from the finance lead's real mailbox, and a forwarding rule nobody recognizes copies every message to an outside address.",
      "What is your first move?",
      ["Ask who can revoke sessions and remove mailbox rules today.",
        "Inject: two payments are scheduled to leave this afternoon."],
      [choice("revoke", "Revoke the account's sessions, reset its credentials, remove the rule and hold scheduled payments", "best",
        "Cutting off access and pausing money movement stops the loss before investigating."),
      choice("rule", "Delete the forwarding rule and keep watching the mailbox", "acceptable",
        "Removing the rule helps but the attacker may still hold a valid session.",
        "Add session revocation and credential reset to the mailbox compromise checklist."),
      choice("reply", "Reply to the supplier that everything is fine", "poor",
        "The reply confirms nothing and leaves the account in the attacker's hands.",
        "Train accounts payable to treat every bank detail change as a possible fraud signal.")]),
    step("money", "Follow the money", "Containment", 240,
      "The audit log shows the attacker sent three payment change requests last week. One supplier already updated its records and you paid one invoice to the new account two days ago.",
      "How do you limit the financial loss?",
      ["Ask whether there is a documented call back procedure and who owns it.",
        "Discuss who contacts the bank and how quickly a recall must be requested."],
      [choice("recall", "Ask the bank to recall the payment, contact each affected supplier through a known phone number and file a report with law enforcement", "best",
        "Fast recall requests and verified supplier contact give the best chance of recovering funds."),
      choice("wait", "Wait for the monthly reconciliation to see the full picture", "poor",
        "Recall windows close within days. Waiting usually makes the loss permanent.",
        "Write a payment fraud playbook with bank recall contacts and a same day deadline."),
      choice("email", "Email the suppliers asking them to confirm their details", "acceptable",
        "Contact is right, but email is the channel the attacker controlled. Use a known phone number.",
        "Require call back verification on a known number for every payment detail change.")]),
    step("prevent", "Close the gap", "Governance", 240,
      "The investigation finds the finance lead entered credentials on a convincing sign in page. The account had no multifactor sign in and forwarding to outside addresses is allowed for everyone.",
      "Which improvements do you commit to?",
      ["Make sure every improvement leaves the room with an owner and a date.",
        "Ask how you would know if a forwarding rule appeared again."],
      [choice("layers", "Require multifactor sign in for all staff, block external forwarding by default and alert on new mailbox rules", "best",
        "Layered controls stop the same attack at several points and raise an alert if one fails."),
      choice("training", "Run a phishing awareness session for the finance team", "acceptable",
        "Awareness helps, but people will still click eventually. Technical controls carry most of the load.",
        "Pair awareness training with enforced multifactor sign in and a forwarding block."),
      choice("blame", "Remove payment duties from the finance lead", "poor",
        "Blame discourages reporting and leaves the technical gap for the next person.",
        "Adopt a blameless review practice and track technical fixes as remediation actions.")]),
  ],
};

const bucket = {
  key: "storage-exposure",
  version: 1,
  title: "Public storage bucket",
  summary: "A researcher reports that a storage bucket holding customer exports is readable by anyone. Decide, notify and fix.",
  difficulty: "Intermediate",
  minutes: 25,
  steps: [
    step("report", "An outside report", "Detection", 180,
      "The security inbox receives a polite message from an independent researcher with a link to a cloud storage bucket that lists files named customer export. The researcher asks whether you run a disclosure program.",
      "How do you respond in the first hour?",
      ["Ask who monitors the security inbox and how quickly it is read.",
        "Inject: the bucket belongs to a team that left the company last year."],
      [choice("lock", "Confirm the finding, block public access, preserve the access logs and thank the researcher with a point of contact", "best",
        "Closing access fast while keeping the logs lets you learn who else read the files."),
      choice("delete", "Delete the bucket to remove the exposure", "poor",
        "Deleting destroys the evidence you need to judge whether notification is required.",
        "Add a preserve before delete rule to the cloud exposure procedure."),
      choice("ignore", "Lock the bucket but do not reply to the researcher", "acceptable",
        "Access is closed, but silence can push a researcher to publish.",
        "Publish a vulnerability disclosure contact and a response time commitment.")]),
    step("assess", "Who saw what", "Legal and notification", 300,
      "Logs show the bucket was public for nine weeks. Besides the researcher, two unfamiliar addresses downloaded every file. The files contain names, email addresses and partial payment details for about 4,000 synthetic customer accounts.",
      "How do you decide on notification?",
      ["Discuss who decides whether notification is required and on what evidence.",
        "Ask which customer contracts include a breach notice clause."],
      [choice("counsel", "Bring in counsel, map affected records to their regions and contracts and prepare notices against the earliest deadline", "best",
        "Counsel and a records map turn an uncertain situation into dated obligations."),
      choice("minimal", "Notify only the customers named in the researcher's message", "poor",
        "The logs show wider access. Partial notice can breach obligations and trust.",
        "Keep a data inventory that maps each store to the people and contracts it affects."),
      choice("defer", "Wait until the investigation is fully complete before deciding", "acceptable",
        "Thoroughness helps, but some notice deadlines run from discovery, not from the final report.",
        "Track notification deadlines from the moment of discovery in the incident record.")]),
    step("fix", "Make it hard to repeat", "Governance", 240,
      "The bucket was created by hand for a one time migration. There is no inventory of storage buckets and no automated check for public access.",
      "What changes do you make?",
      ["Ask how a forgotten resource would be found next time.",
        "Capture an owner and a target date for each change."],
      [choice("guard", "Block public access at the account level, inventory every bucket with an owner and add an automated public access check", "best",
        "Preventive defaults, ownership and continuous checks remove the conditions that led here."),
      choice("review", "Ask each team to review its buckets once", "acceptable",
        "A one time review finds today's gaps but not next quarter's.",
        "Turn the bucket review into a recurring automated check bound to a control."),
      choice("policy", "Write a policy saying buckets must not be public", "poor",
        "A policy without enforcement or monitoring changes little.",
        "Back the storage policy with an enforced default and a monitored control.")]),
  ],
};

const supplier = {
  key: "supplier-breach",
  version: 1,
  title: "Critical supplier breach",
  summary: "Your payroll provider announces a breach and an outage two days before payday.",
  difficulty: "Advanced",
  minutes: 30,
  steps: [
    step("notice", "The announcement", "Third party", 180,
      "Your payroll provider posts a short notice: an intrusion affected some customer environments and the service is offline while they investigate. Payday is in two days and the provider holds bank details for every employee.",
      "What do you do first?",
      ["Ask where the supplier's contacts and contract live and who owns the relationship.",
        "Inject: staff start forwarding the notice to each other asking if they will be paid."],
      [choice("engage", "Open an incident, contact the supplier through the contract channel, rotate any shared credentials and brief staff with known facts", "best",
        "Treating a supplier breach as your incident gives it an owner, closes shared access and gets ahead of rumor."),
      choice("wait", "Wait for the supplier to send more detail", "poor",
        "Waiting leaves shared credentials live and staff without answers.",
        "Add supplier breach triggers to the incident response plan with an internal owner."),
      choice("email", "Email the supplier's general support address for an update", "acceptable",
        "Contact is right but general support is slow during a crisis. Use the escalation contact.",
        "Record an escalation contact for every critical supplier and review it each year.")]),
    step("continuity", "Pay people on time", "Recovery", 300,
      "The supplier says restoration may take a week. Finance can run a manual payment file through the bank if it has last month's figures, which were exported to a shared drive.",
      "How do you keep payroll running?",
      ["Ask who can approve an emergency manual payroll and what controls apply.",
        "Discuss whether the exported file itself is sensitive and who can see it."],
      [choice("manual", "Run a manual payroll from the last verified export with two person approval and restrict access to the file", "best",
        "A controlled manual run pays people on time without creating a new exposure."),
      choice("delay", "Announce that pay will be late until the supplier recovers", "acceptable",
        "Honest, but avoidable hardship for staff when a fallback exists.",
        "Document and test a manual payroll fallback each year."),
      choice("share", "Email the export to the bank relationship manager to process", "poor",
        "Sending bulk bank details by email creates a second exposure during a breach.",
        "Define secure channels for bulk sensitive transfers in the supplier contingency plan.")]),
    step("review", "Supplier lessons", "Third party", 240,
      "The supplier later confirms that employee names and bank details were copied. Your contract has a breach notice clause but no deadline, and you never reviewed their security posture after onboarding.",
      "What changes do you make to supplier oversight?",
      ["Ask how often critical suppliers are reassessed.",
        "Capture contract changes as owned actions."],
      [choice("tier", "Tier suppliers by impact, reassess critical ones each year and add a firm breach notice deadline to contracts", "best",
        "Risk based tiering and enforceable terms make the next supplier incident shorter and clearer."),
      choice("switch", "Replace the supplier as soon as possible", "acceptable",
        "A change may be right, but without better oversight the next supplier carries the same blind spot.",
        "Add security reassessment to the supplier selection and renewal process."),
      choice("nothing", "Accept that supplier incidents are outside your control", "poor",
        "Oversight and contract terms are within your control and reduce impact.",
        "Assign an owner for critical supplier risk and review the register quarterly.")]),
  ],
};

/** Every published version, oldest first per key. */
export const LIBRARY = Object.freeze([ransomwareV1, ransomware, mailbox, bucket, supplier]);

/** The scenario at an exact version, or null. */
export function scenarioAt(key, version) {
  return LIBRARY.find(s => s.key === key && s.version === version) ?? null;
}

/** The newest version of each scenario, in library order. */
export function currentScenarios() {
  const latest = new Map();
  for (const s of LIBRARY) if ((latest.get(s.key)?.version ?? 0) < s.version) latest.set(s.key, s);
  return [...latest.values()];
}
