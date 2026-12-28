/** Admin view of workspace accounts: directory role, assignments, suspensions and sessions. */
import { useCallback, useEffect, useRef, useState } from "react";
import { MetricDetails, MetricValue } from "../vendors/MetricDetails";
import Surface from "@/components/primitives/Surface";
import { api, RequestError } from "../../api";

type Account = {
  email: string; name: string; source: "Directory" | "Assignment"; groups: string[];
  assignedRole: string | null; directoryRole: string | null; effective: string | null;
  status: string; signedIn: boolean; revision: string | null;
  suspended: { at: string; reason: string } | null;
};
type Report = {
  rows: Account[]; total: number; page: number; pages: number; size: number; roles: string[]; self: string | null;
  elapsedMs: number;
  summary: { accounts: number; active: number; suspended: number; deactivated: number; signedIn: number; assigned: number;
    groups: number; mappedGroups: number; memberships: number; roles: Record<string, number> };
  provisioning: { provider: string | null; scim: boolean; jit: boolean; defaultRole: string | null;
    lastDirectoryChange: { at: string | null; action: string | null } | null };
};
const providers: Record<string, string> = { okta: "Okta", google_workspace: "Google Workspace", entra_id: "Microsoft Entra ID" };
const roleLabel = (role: string | null) => role ? role[0].toUpperCase() + role.slice(1) : "No access";
const statuses = ["Active", "Suspended", "Deactivated", "Not provisioned"];

function failure(e: unknown) {
  if (e instanceof RequestError && e.problem) return e.problem.message;
  if (e instanceof RequestError && e.status === 403) return "Only admins can change workspace access.";
  return "Could not save the change. Refresh and try again.";
}

export function IdentityAdmin() {
  const [report, setReport] = useState<Report>();
  const [query, setQuery] = useState({ q: "", role: "", status: "", page: 1 });
  const [selected, setSelected] = useState<Account | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const request = useRef(0);
  const load = useCallback(async (next = query) => {
    const sequence = ++request.current;
    const params = new URLSearchParams({ q: next.q, role: next.role, status: next.status, page: String(next.page), size: "50" });
    const value = await api<Report>("identity/accounts?" + params.toString());
    if (sequence !== request.current) return value;
    setReport(value);
    setSelected(current => current ? value.rows.find(r => r.email === current.email) ?? null : null);
    return value;
  }, [query]);

  useEffect(() => {
    let live = true;
    // Typing in search waits briefly so large directories are not re-read on every keystroke.
    const timer = setTimeout(() => load().catch(() => { if (live) setError("Could not load workspace accounts."); }), 250);
    return () => { live = false; clearTimeout(timer); };
  }, [load]);

  async function perform(path: string, body: Record<string, unknown>, done: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      await api("identity/accounts/" + path, body);
      setNotice(done);
      await load();
    } catch (e) {
      setError(failure(e));
      await load().catch(() => undefined);
    } finally { setBusy(false); }
  }
  const update = (patch: Partial<typeof query>) => setQuery(q => ({ ...q, ...patch, page: patch.page ?? 1 }));

  if (!report) return error ? <p role="alert">{error}</p> : null;
  const { summary, provisioning } = report;
  if (!provisioning.provider) return <Surface as="section" id="identity-admin" className="grid gap-2">
    <h2>Workspace accounts</h2>
    <p>Local mode has one operator. Connect an identity provider in Setup to administer team access here.</p>
  </Surface>;
  const self = report.self;
  return <Surface as="section" id="identity-admin" aria-labelledby="identity-admin-title" className="grid min-w-0 gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="identity-admin-title">Workspace accounts</h2>
      <button type="button" disabled={busy} onClick={() => { setError(""); load().catch(() => setError("Could not load workspace accounts.")); }}>Refresh</button>
    </div>
    <p className="text-sm">
      {providers[provisioning.provider] ?? provisioning.provider} sign-in. {provisioning.scim ? "Directory provisioning adds and deactivates accounts." :
        "Directory provisioning is not configured."} {provisioning.jit ? "First sign-in creates access for assigned people." : "Just-in-time sign-in is off."}
      {" "}Default role: {roleLabel(provisioning.defaultRole === "none" ? null : provisioning.defaultRole)}.
      {provisioning.lastDirectoryChange?.at && <> Last directory change {new Date(provisioning.lastDirectoryChange.at).toLocaleString()}.</>}
    </p>
    <div className="admin-metrics" data-identity-summary="">
      {([["Accounts", summary.accounts], ["Active", summary.active], ["Suspended", summary.suspended], ["Deactivated", summary.deactivated],
        ["Admins", summary.roles.admin ?? 0]] as const).map(([label, value]) =>
        <button type="button" className="admin-tile" key={label} disabled={busy} onClick={() => {
          update({ q: "", role: label === "Admins" ? "admin" : "", status: statuses.includes(label) ? label : "" });
          document.getElementById("identity-results")?.focus();
        }}><MetricValue label={label} value={value}/></button>)}
      {([["Signed in", summary.signedIn, "Accounts with a session. Check the Session column for each account.", (r: Account) => r.signedIn],
        ["Assignments", summary.assigned, "Accounts with an explicitly assigned role, including people awaiting first sign-in.", (r: Account) => r.assignedRole],
        ["Mapped groups", summary.mappedGroups, "Active groups with a role mapping. Accounts can belong to multiple groups.", (r: Account) => r.groups.length]] as const)
        .map(([label, value, help, matches]) => <MetricDetails key={label} tile title={label + " · " + value}
          trigger={<MetricValue label={label} value={value}/>}>
          <p>{help}</p>
          <h4>Matching accounts on this page</h4>
          {report.rows.some(matches) ? <ul>{report.rows.filter(matches).map(r => <li key={r.email}>
            {r.email} {label === "Mapped groups" ? r.groups.join(", ") : label === "Assignments" ? roleLabel(r.assignedRole) : ""}
          </li>)}</ul> : <p>No matches on this page.</p>}
        </MetricDetails>)}
    </div>
    {!summary.roles.admin && <p role="alert">No identity-provider account resolves to admin. Assign one before turning off operator sign-in.</p>}
    <div className="flex flex-wrap items-end gap-2">
      <label className="grow">Search accounts<input type="search" value={query.q} maxLength={120} onChange={e => update({ q: e.target.value })}/></label>
      <label>Role<select value={query.role} onChange={e => update({ role: e.target.value })}>
        <option value="">All roles</option>{report.roles.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}<option value="none">No access</option>
      </select></label>
      <label>Status<select value={query.status} onChange={e => update({ status: e.target.value })}>
        <option value="">All statuses</option>{statuses.map(s => <option key={s}>{s}</option>)}
      </select></label>
    </div>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <div id="identity-results" role="region" aria-label="Workspace accounts" tabIndex={0} className="relative overflow-x-auto rounded-xl border border-border">
      <table aria-label="Workspace accounts" className="w-full text-left text-sm [&_td]:p-2 [&_th]:p-2">
        <thead className="bg-surface"><tr><th>Account</th><th>Status</th><th>Workspace role</th><th>Directory role</th><th>Mapped groups</th><th>Session</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>
          {report.rows.map(r => <tr key={r.email} className="border-t border-border" aria-selected={selected?.email === r.email}>
            <td><strong>{r.name}</strong><br/><span className="text-muted-foreground">{r.email}</span></td>
            <td>{r.status}</td>
            <td>{roleLabel(r.effective)}{r.assignedRole && <span className="text-muted-foreground"> (assigned)</span>}</td>
            <td>{r.source === "Directory" ? roleLabel(r.directoryRole) : <span className="text-muted-foreground">Awaiting first sign-in</span>}</td>
            <td>{r.groups.length ? r.groups.join(", ") : <span className="text-muted-foreground">None</span>}</td>
            <td>{r.signedIn ? "Signed in" : <span className="text-muted-foreground">None</span>}</td>
            <td>{r.email === self ? <span className="text-muted-foreground">You</span> :
              <button type="button" className="btn-secondary" onClick={() => { setNotice(""); setError(""); setSelected(r); }}>Manage</button>}</td>
          </tr>)}
          {!report.rows.length && <tr><td colSpan={7}>No accounts match these filters.</td></tr>}
        </tbody>
      </table>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span role="status">{report.total} accounts. Page {report.page} of {report.pages}. Loaded in {report.elapsedMs} ms.</span>
      <span className="flex gap-2">
        <button type="button" disabled={busy || report.page <= 1} onClick={() => update({ page: report.page - 1 })}>Previous</button>
        <button type="button" disabled={busy || report.page >= report.pages} onClick={() => update({ page: report.page + 1 })}>Next</button>
      </span>
    </div>
    {selected && <ManageAccount key={selected.email + (selected.revision ?? "")} account={selected} roles={report.roles} busy={busy}
      onClose={() => setSelected(null)} perform={perform}/>}
    {provisioning.jit && <PreAssign roles={report.roles} busy={busy} perform={perform}/>}
  </Surface>;
}

type Perform = (path: string, body: Record<string, unknown>, done: string) => Promise<void>;

function ManageAccount({ account, roles, busy, onClose, perform }: { account: Account; roles: string[]; busy: boolean; onClose: () => void; perform: Perform }) {
  const [role, setRole] = useState(account.assignedRole ?? "");
  const [reason, setReason] = useState("");
  const base = { email: account.email, revision: account.revision };
  return <section aria-labelledby="manage-account-title" className="grid gap-3 border-t pt-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id="manage-account-title" className="font-semibold">Manage {account.email}</h3>
      <button type="button" onClick={onClose}>Close</button>
    </div>
    {account.status === "Deactivated" && <p>The directory deactivated this account. Reactivate it in the identity provider to restore access.</p>}
    <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault();
      void perform("role", { ...base, role }, role ? "Workspace role set to " + roleLabel(role) + "." : "Directory role restored."); }}>
      <label>Workspace role<select value={role} onChange={e => setRole(e.target.value)}>
        <option value="">Use directory role ({roleLabel(account.directoryRole)})</option>
        {roles.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
      </select></label>
      <button disabled={busy || role === (account.assignedRole ?? "")}>Save role</button>
    </form>
    {account.suspended ? <div className="flex flex-wrap items-center gap-2">
      <p>Suspended {new Date(account.suspended.at).toLocaleString()}{account.suspended.reason && <>: {account.suspended.reason}</>}</p>
      <button type="button" disabled={busy} onClick={() => void perform("restore", base, "Workspace access restored.")}>Restore access</button>
    </div> : <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault();
      void perform("suspend", { ...base, reason }, "Access suspended and sessions ended."); }}>
      <label className="grow">Suspension reason<input value={reason} maxLength={500} onChange={e => setReason(e.target.value)}/></label>
      <button disabled={busy || account.status === "Deactivated"}>Suspend access</button>
    </form>}
    <p className="text-sm">Suspension blocks sign-in at once and ends open sessions. It does not change the directory, so also remove the person in your identity provider when they leave.</p>
    {account.signedIn && <button type="button" className="justify-self-start" disabled={busy}
      onClick={() => void perform("sessions", { email: account.email }, "Sessions ended.")}>End sessions</button>}
  </section>;
}

function PreAssign({ roles, busy, perform }: { roles: string[]; busy: boolean; perform: Perform }) {
  return <form className="flex flex-wrap items-end gap-2 border-t pt-3" onSubmit={e => {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    void perform("role", { email: String(data.get("email") || ""), role: String(data.get("role") || ""), revision: null },
      "Role assigned. It applies at first sign-in.").then(() => form.reset());
  }}>
    <h3 className="w-full font-semibold">Assign a role before first sign-in</h3>
    <label className="grow">Work email<input name="email" type="email" required maxLength={320}/></label>
    <label>Role<select name="role" required defaultValue="viewer">{roles.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}</select></label>
    <button disabled={busy}>Assign role</button>
  </form>;
}
