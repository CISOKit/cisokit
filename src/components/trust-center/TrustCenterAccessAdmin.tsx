import Surface from "@/components/primitives/Surface";
import { TrustAccessLog } from "@/components/trust-center/TrustAccessLog";
import { TrustAccessQueue, type TrustAccessQueueProps } from "@/components/trust-center/TrustAccessQueue";
import { TrustAllowlist, type TrustAllowlistProps } from "@/components/trust-center/TrustAllowlist";
import { accessLog, type TrustRow } from "@/lib/trust-center/access";
import { activeRules } from "@/lib/trust-center/allowlist";
import { ChevronRight } from "lucide-react";

export interface TrustCenterAccessAdminProps {
  requests: TrustRow[];
  onCreate?: TrustAccessQueueProps["onCreate"];
  onRevokeRequest?: TrustAccessQueueProps["onRevokeRequest"];
  statements: TrustRow[];
  invites?: TrustRow[];
  rules: TrustRow[];
  events?: TrustRow[];
  onDecide: TrustAccessQueueProps["onDecide"];
  onRevokeAccess: (inviteId: string) => void;
  onAddRule: TrustAllowlistProps["onAdd"];
  onRevokeRule: (ruleId: string) => void;
  busy?: string;
  now?: number;
  createOpen?: boolean;
  onCreateOpenChange?: (open: boolean) => void;
}

/**
 * Administrator view of Trust Center access in one panel: the request queue
 * with one click approve, deny and revoke, the customer and prospect
 * allowlist, and the audit log of views, downloads and decisions.
 *
 * API mapping for the self hosted SPA:
 * - onDecide(id, "approve", {days, documents}) posts /api/trust-requests/:id/approve
 * - onDecide(id, "decline") posts /api/trust-requests/:id/decline
 * - onRevokeAccess(id) revokes the guest invite created by an approval
 * - onAddRule(rule) posts /api/trust/rules; onRevokeRule(id) posts /api/trust/rules/:id/revoke
 */
export function TrustCenterAccessAdmin({
  requests,
  onCreate,
  onRevokeRequest,
  statements,
  invites = [],
  rules,
  events = [],
  onDecide,
  onRevokeAccess,
  onAddRule,
  onRevokeRule,
  busy,
  now,
  createOpen,
  onCreateOpenChange,
}: TrustCenterAccessAdminProps) {
  const titles: Record<string, string> = {};
  for (const row of [...statements, ...requests]) {
    if (typeof row.id === "string" && typeof row.title === "string") titles[row.id] = row.title;
  }
  const logged = accessLog(events, titles).length;
  return (
    <div data-trust-admin="" className="grid min-w-0 grid-cols-1 gap-6">
      {/* Page tabs above this panel are the only Trust Center navigation. */}
      <TrustAccessQueue
        onCreate={onCreate}
        onRevokeRequest={onRevokeRequest}
        requests={requests}
        statements={statements}
        invites={invites}
        onDecide={onDecide}
        onRevoke={onRevokeAccess}
        busy={busy}
        now={now}
        createOpen={createOpen}
        onCreateOpenChange={onCreateOpenChange}
      />
      <Surface as="section" aria-labelledby="trust-activity-title" className="grid gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="trust-activity-title" className="!m-0">Recent activity</h3>
          <span className="text-xs text-muted-foreground tabular-nums" data-trust-log-total={logged}>
            {logged} logged {logged === 1 ? "event" : "events"}
          </span>
        </div>
        <TrustAccessLog events={events} titles={titles} />
      </Surface>
      {/* Reader rules are configuration, so they sit in a compact collapsible section under the inbox. */}
      <details className="trust-rules group rounded-xl border border-border bg-card" open={activeRules(rules).length > 0 || undefined}>
        <summary className="flex flex-wrap cursor-pointer list-none items-center gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
          <ChevronRight size={16} aria-hidden="true" className="text-muted-foreground transition-transform group-open:rotate-90" />
          <span className="min-w-0 flex-1 basis-40 font-semibold">Customer and prospect allowlist</span>
          <span className="shrink-0 whitespace-nowrap rounded-full border border-border bg-muted px-2 py-0.5 text-xs text-muted-foreground tabular-nums">
            {activeRules(rules).length} {activeRules(rules).length === 1 ? "rule" : "rules"}
          </span>
          <span className="ml-auto text-xs text-muted-foreground">Preapprove known customers by domain or email</span>
        </summary>
        <div className="border-t border-border px-5 py-4">
          <TrustAllowlist rules={rules} onAdd={onAddRule} onRevoke={onRevokeRule} busy={busy} heading={false} />
        </div>
      </details>
    </div>
  );
}

export default TrustCenterAccessAdmin;
