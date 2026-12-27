/** Staff navigation and Trust Center access decisions. The API checks permissions. */
import { TrustCenterAccessAdmin } from "@/components/trust-center/TrustCenterAccessAdmin";
import { TrustAllowlist } from "@/components/trust-center/TrustAllowlist";
import { TrustDecision, type TrustAccessQueue } from "@/components/trust-center/TrustAccessQueue";
import type { SaveRecord } from "@/components/ui/sheet";

type Row = Record<string,string>;

export function trustAudience(row: Row) {
  if (row.Audience === "Public" && (!row.title?.trim() || !row.Statement?.trim())) return "Incomplete";
  return row.Audience || "Private";
}

export function QuestionnaireLink() {
  return <a href="/vendors#security-questionnaires">Security Questionnaires</a>;
}
type Action = (path:string,body:unknown,done:string,reload?:boolean)=>void;

function ruleActions(action: Action): Pick<React.ComponentProps<typeof TrustAllowlist>, "onAdd" | "onRevoke"> {
  return {
    onAdd: rule => action("trust/rules", rule, "Rule saved.", true),
    onRevoke: id => action("trust/rules/" + id + "/revoke", {}, "Rule revoked.", true),
  };
}

function decisions(action: Action): Pick<React.ComponentProps<typeof TrustAccessQueue>, "onDecide" | "onRevokeRequest"> {
  return {
    onDecide: (id, decision, options) => action("trust-requests/" + id + "/" + decision, options ?? {},
      decision === "approve" ? "Request approved. Share the link only with the verified recipient." : "Request declined.",
      decision === "decline"),
    onRevokeRequest: id => action("trust-requests/" + id + "/revoke", {}, "Access revoked.", true),
  };
}

export function TrustInbox({ action, onCreate, ...data }: {
  action: Action; onCreate?: SaveRecord; requests: Row[]; statements: Row[]; rules: Row[]; invites?: Row[]; events?: Row[];
  createOpen?: boolean; onCreateOpenChange?: (open: boolean) => void;
}) {
  const rules = ruleActions(action);
  return <TrustCenterAccessAdmin {...data} {...decisions(action)} onCreate={onCreate}
    onAddRule={rules.onAdd} onRevokeRule={rules.onRevoke}
    onRevokeAccess={id => action("invite/" + id + "/revoke", {}, "Access revoked.", true)}/>;
}

export function TrustRules({rules,action}:{rules:Row[];action:Action}) {
  return <details><summary>Customer and prospect allowlist</summary>
    <TrustAllowlist rules={rules} {...ruleActions(action)}/>
  </details>;
}

export function TrustManage({ r, action, statements }: { r: Row; statements: Row[]; action: Action }) {
  return <section aria-label="Access decision">
    {r.requester && <p>Requested by {r.requester}</p>}
    {r.match && <p>Allowlist match: {r.match}</p>}
    {r.crm && <p>CRM check: {r.crm}</p>}
    <TrustDecision request={r} statements={statements} {...decisions(action)}/>
  </section>;
}
