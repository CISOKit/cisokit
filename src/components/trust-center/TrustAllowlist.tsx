import { useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import type { TrustRow } from "@/lib/trust-center/access";
import {
  RULE_MODE_LABELS,
  RULE_TYPE_LABELS,
  RULE_MODES,
  RULE_TYPES,
  activeRules,
  checkRule,
  type AllowlistRule,
} from "@/lib/trust-center/allowlist";

export interface TrustAllowlistProps {
  /** Rows from `GET /api/trust/rules`. */
  rules: TrustRow[];
  /** Sends `POST /api/trust/rules`. Resolve to clear the form. */
  onAdd: (rule: AllowlistRule) => void | Promise<void>;
  /** Sends `POST /api/trust/rules/:id/revoke`, which also revokes access granted through the rule. */
  onRevoke: (id: string) => void;
  busy?: string;
  /** Hide the heading when a parent, such as a collapsible section, already names the list. */
  heading?: boolean;
}

/**
 * Customer and prospect allowlist. Each rule matches an administrator-approved domain, an
 * exact email or a company name, and either routes the request to manual
 * review or preapproves it. Company names never preapprove.
 */
export function TrustAllowlist({ rules, onAdd, onRevoke, busy, heading = true }: TrustAllowlistProps) {
  const [error, setError] = useState("");
  const list = activeRules(rules);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const checked = checkRule({ type: data.get("type"), value: data.get("value"), mode: data.get("mode") });
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setError("");
    await onAdd(checked.rule);
    form.reset();
  }

  return (
    <section aria-label="Customer and prospect allowlist" data-trust-allowlist="" className="grid gap-3">
      {heading && <h3 className="!m-0">Customer and prospect allowlist</h3>}
      <p className="!m-0 text-sm text-muted-foreground">
        Match an administrator-approved domain or exact email address. Confirm who the requester is before granting
        access. Company names route to manual review. An administrator still sends the private link.
      </p>
      <form onSubmit={submit} noValidate
        className="grid items-end gap-3 text-sm sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_minmax(0,11rem)_auto] [&_label]:grid [&_label]:gap-1 [&_label]:text-xs [&_label]:font-semibold [&_label]:text-muted-foreground [&_input]:!py-2 [&_select]:!py-2 [&_input]:text-sm [&_select]:text-sm [&_input]:w-full [&_select]:w-full">
        <label>
          Match by
          <select name="type" defaultValue="domain">
            {RULE_TYPES.map((t) => (
              <option key={t} value={t}>
                {RULE_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Exact match
          <input name="value" maxLength={254} required aria-invalid={!!error || undefined} />
        </label>
        <label>
          Decision
          <select name="mode" defaultValue="manual">
            {RULE_MODES.map((m) => (
              <option key={m} value={m}>
                {RULE_MODE_LABELS[m]}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={busy === "new-rule"} className="!py-2 !text-sm">
          Add rule
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {list.length === 0 ? (
        <p className="!m-0 text-sm text-muted-foreground">No rules yet. Every request waits for manual review.</p>
      ) : (
        <ul className="!m-0 list-none divide-y divide-border rounded-lg border border-border !p-0">
          {list.map((rule) => (
            <li key={rule.id} data-rule={rule.type} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span>
                <span className="text-muted-foreground">{RULE_TYPE_LABELS[rule.type]}</span> <span className="font-medium">{rule.value}</span>
              </span>
              <Badge size="sm" variant={rule.mode === "auto" ? "success" : "secondary"}>
                {RULE_MODE_LABELS[rule.mode]}
              </Badge>
              <button type="button" disabled={busy === rule.id} onClick={() => onRevoke(rule.id)}
                className="btn-secondary ml-auto !py-1 !text-xs">
                Revoke rule and linked access
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default TrustAllowlist;
