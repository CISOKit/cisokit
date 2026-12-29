/**
 * Render workspace routes, sample views and navigation in the browser.
 * Route and role checks here guide the user. The API must independently
 * check access to records, including those reached through a direct URL.
 */
import { Appearance, createTheme } from "./uplift/theme-navigation/Appearance";
import { CollectionReceipts } from "./uplift/collection-receipts/CollectionReceipts";
import { useNavigation } from "./uplift/theme-navigation/navigation";
import { RecordLinks } from "./uplift/theme-navigation/records";
import { groupNavigation } from "./uplift/theme-navigation/nav-groups";
import { ArchiveCheck } from "./uplift/importer/ArchiveCheck";
import { CloudExport } from "./uplift/cloud-export/CloudExport";
import { Portability } from "./uplift/portability/Portability";
import { trapDialogFocus } from "@/components/ui/drawer";
import { controlDisplay, dashboardLists } from "./uplift/readiness-integrity/dashboard";
import { AssignedRuns, Libraries, SignedDocuments } from "./pages/Inventory";
import { IdentityAdmin } from "./uplift/identity-performance/IdentityAdmin";
import { AccessReview, type AccessEntry } from "./pages/AccessReview";
import { InstanceLogs } from "./components/InstanceLogs";
import { InstancePosture } from "./components/InstancePosture";
import { StatusBreakdown } from "./uplift/interactions/SimpleDashboardCharts";
import { Checks, Invitations, SampleTimeline } from "./uplift/interactions/Operations";
import { DataTable } from "@/components/ui/DataTable";
import { TrustPublic, type Status } from "./pages/TrustPublic";
import { MAX_FILE_BYTES } from "../../selfhost/attachment.mjs";
import { EvidenceVault } from "./pages/Evidence";
import { frameworkReadiness } from "@/components/overview/FrameworkReadiness";
import { type WorkspaceStep } from "@/components/overview/WorkspaceProgress";
import { Overview, OVERVIEW_ACTIONS, type OverviewLists } from "./pages/Overview";
import { AuditorShell, reviewPeriod } from "@/components/auditor-portal/AuditorShell";
import { AuditorRequestList } from "@/components/auditor/AuditorRequestList";
import { AIAdvice } from "./components/AIAdvice";
import { AISettings } from "./uplift/evidence-verdict/AISettings";
import { CustomerKeys } from "./uplift/customer-keys/CustomerKeys";
import { MyItems } from "./pages/MyItems";
import { BoardReports } from "./uplift/reports/BoardReports";
import { actionSort, linkedTo } from "@/lib/remediation";
import { EmptyState, RecordTable, RowButton, type RecordColumn } from "@/components/ui/empty-state";
import { FormValidationError, RecordSheet } from "@/components/ui/sheet";
import type { BulkAction } from "@/components/ui/BulkBar";
import { OnboardingStepper } from "@/components/onboarding/OnboardingStepper";
import {
  Building2, ClipboardCheck, FileText, Globe, Link2, ListChecks, Network, Plug, Plus, Server, ShieldAlert,
  ShieldCheck, UserCheck, Users, X, type LucideIcon,
} from "lucide-react";
import { ControlChip } from "./pages/Evidence";
import { Controls, ControlPlaybookHost, RECORDS_CHANGED_EVENT, playbookRoutes } from "./pages/Controls";
import { Audits } from "./pages/Audits";
import { BulkPbc } from "./uplift/bulk-pbc/BulkPbc";
import { frictionFor } from "./friction";
import { Guides, SHORTCUTS_EVENT, WorkspaceSearch, helpFor, type QuickAction } from "./Guides";
import { csvDocument } from "@/lib/csv-cell";
import React, { Fragment, useState, useEffect, useRef } from "react";
import { KeyLockedBanner } from "./uplift/customer-keys/KeyLockedBanner";
import { createRoot } from "react-dom/client";
import { InsurerLinks, InsurerReport } from "./uplift/insurer-link/InsurerLinks";
import Surface from "@/components/primitives/Surface";
import Stack from "@/components/primitives/Stack";
import { RiskRegister, RiskTreatment, openRiskDrawer, riskColumns, riskFilters, riskStatusLabel } from "./pages/RiskRegister";
import { RiskFormDialog } from "@/components/risk-register/RiskFormDialog";
import { formatDay, isoDay } from "@/lib/format";
import {
  sampleRoutes, providers,
  requiredConfig,
  levels,
  sections,
  choices as fieldChoices,
  optionalChoices,
  adminKinds,
} from "../../selfhost/model.mjs";
import { CoverageTable } from "./pages/Crosswalk";
import { controlOrder, controlReadiness } from "./components/control-order";
import { ControlsFrameworkBar, FrameworkCrosswalk, FrameworkNameBadges, LoadedFrameworkReadiness } from "./components/FrameworkViews";
import { ManageFrameworks } from "./components/FrameworkPicker";
import { type FrameworkState, formalFrameworks, frameworksByControl, useFrameworkState } from "./components/framework-state";
import { needsReviewDate, snapshotResults, summarizeChecks, type CoverageRow } from "../../selfhost/coverage.mjs";
import "../index.css";
import "./style.css";

import { SupplierResponse } from "./uplift/supplier-questionnaires/Supplier";
import { ReassessmentQueue } from "./uplift/supplier-questionnaires/Reassessment";
import { Vendors, vendorStatus } from "./pages/Vendors";
import { VendorPortfolio } from "./uplift/vendors/VendorPortfolio";
import { PublicationPanel } from "./uplift/trust-activity/PublicationPanel";
import { ActivityInbox } from "./uplift/trust-activity/ActivityInbox";
import { TrustInbox, QuestionnaireLink, trustAudience } from "./pages/TrustManage";
import { SecurityQuestionnaires } from "./pages/SecurityQuestionnaires";
import { GuestAgreement } from "@/components/trust-center/GuestAgreement";
import { GUEST_AGREEMENT_VERSION } from "../../selfhost/guest-agreement.mjs";
import { Access } from "./pages/Access";
import { StatusChip } from "./components/StatusChip";
import { ActionError, type Problem } from "./components/ActionError";
type Row = Record<string, string>;
type Check = { id: string; label: string; collector: string; result: string; detail: string };
type Config = {
  email?: string;
  sampleWorkspace?: boolean;
  tourOnly?: boolean;
  emailConfigured?: boolean;
  operatorMailbox?: boolean;
  localLogin?: boolean;
  passwordReset?: boolean;
  publicGuides?: boolean;
  keyVersion?: number | null;
  keyCreated?: string | null;
  keyProvider?: string | null;
  missing?: string[];
  approvalCount?: string;
  company?: string | null;
  provider?: string | null;
  protocol?: string | null;
  scim?: boolean;
  mapping?: Record<string,string> | null;
  defaultRole?: string;
  role?: string | null;
  ndaRequired?: boolean;
  version?: string;
  lastExport?: string | null;
  setup?: boolean | null;
  starter?: boolean;
  callback?: string | null;
  scimBase?: string | null;
  hosting: string;
  links?: Record<string, string>;
};
type Catalog = { questionnaire: string[]; requirements: { id: string; title: string; domain: string; text: string }[] };

type Snapshot = {
  title?: string;
  updated?: string;
  controls?: number;
  untested?: number;
  failed?: number;
  missingFiles?: number;
  staleFiles?: number;
  checks?: Record<string, { result: string; detail: string; at: string }>;
};
const sampleSlug = location.pathname.split("/")[2] || "";
const route = sample ? (Object.hasOwn(sampleRoutes,sampleSlug) ? sampleRoutes[sampleSlug] : "sample") : location.pathname.startsWith("/help/") ? "help" : location.pathname.slice(1) || "overview";
// Overview deep links use plain names such as ?result=Failed. Map them onto the table URL state
// once, before any table reads it, so a KPI tile opens an already filtered list.
if (typeof location !== "undefined" && !["overview", "control-crosswalk"].includes(route)) {
  const params = new URLSearchParams(location.search);
  let changed = false;
  for (const [from, to] of [["result", "status"], ["freshness", "status"], ["acceptance", "status"], ["due", "f.Due"], ["review", "f.Review"]]) {
    const value = params.get(from);
    if (!value) continue;
    if (!params.get(to)) params.set(to, value);
    params.delete(from);
    changed = true;
  }
  if (changed) history.replaceState(history.state, "", location.pathname + (params.toString() ? "?" + params : "") + location.hash);
}
const archivedVault = !sample && route === "evidence-vault" && new URLSearchParams(location.search).get("archived") === "1";
const vaultKind = (kind:string) => archivedVault && ["evidence-vault","evidence-mapping"].includes(kind) ? kind + "?archived=1" : kind;
const pageKind = vaultKind(route);
const pages: Record<string, string> = {
  ...(sample ? {sample:"Sample workspace"} : {}),
  overview: "Overview",
  ...(sample ? {} : { "my-items": "My open items", "board-reports": "Board reports", tabletop: "Tabletop exercises", "owner-evidence": "Owner evidence" }),
  ...(sample ? {} : { "policy-monitoring": "Policy monitoring" }),
  setup: "Set up your workspace",
  ...Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, v[0]])),
  public: "Public Trust Center",
  system: "System health",
  hosting: "Hosting and support",
  help: "Help",
  invite: "Open your invite",
};
import { lastRequestId, api, RequestError, sample } from "./api";
import { ConnectorReviews } from "./uplift/connectors/ConnectorReviews";
import { PolicyMonitoring } from "./uplift/policy-monitoring/PolicyMonitoring";
import { TabletopHub } from "./uplift/tabletop/TabletopHub";
import { OwnerEvidence } from "./uplift/owner-evidence/OwnerEvidence";
const referenceKinds: Record<string, string> = {
  Audit: "audits",
  Control: "controls",
  Evidence: "evidence-vault",
};
const longText = ["Statement", "Policy text", "Description", "Questionnaire", "Questionnaire response", "Reason", "Response"];
const fields = Object.prototype.hasOwnProperty.call(sections, route)
  ? sections[route].slice(1)
  : [];
const day = (value?: string | null) => (value ? formatDay(value) : "Not yet");
type Summary = {rows:CoverageRow[];totals:Record<string,number>;freshness:Record<string,number>};
import { openActions, risksToReview } from "@/components/overview/KpiStrip";
import { EmailBatch, EmailEnabled, EmailPanel, ResetPassword } from "./components/Email";
import { HostingPrompt, LICENSE_NOTE, DISCLAIMER } from "./components/HostingPrompt";

// Sidebar sections live in uplift/theme-navigation/nav-groups.ts. A section renders only when one of its routes is visible.
const navLabels: Record<string, string> = { trust: "Trust Center", public: "Trust Center", "my-items": "My open items" };
// File names for the visible CSV and JSON exports on each module table.
const exportNames: Record<string, string> = {
  controls: "controls", policies: "policies", vendors: "vendors", risks: "risks", actions: "remediation",
  audits: "audits", access: "access-reviews", assets: "assets", people: "people", trust: "trust-statements",
  integrations: "integrations", "evidence-mapping": "evidence-mapping", "control-crosswalk": "control-links",
};
// Kinds the bulk API accepts. Server code decides access; the bar only appears for writers.
const bulkRoutes = ["controls", "actions", "access", "evidence-mapping"];
const trustRoutes = ["trust", "trust-requests", "public"];
const subtitles: Record<string, string> = {
  sample: "A read-only workspace with synthetic records and replayed checks.",
  overview: "Program status, automated checks and your next steps.",
  "my-items": "Open actions, failed tests, stale evidence and due reviews in one queue.",
  "board-reports": "Sealed period snapshots, movement since the last one and the decisions leadership needs to make.",
  tabletop: "Rehearse incident decisions against the clock, then assign and track what the team learned.",
  "owner-evidence": "Last year's evidence beside this year's for each control owner, with guides to produce it again.",
  setup: "Connect sign-in, storage and keys, then add the starter program.",
  controls: "Owners, test procedures and the latest result for each control.",
  "control-crosswalk": "Map each control to the requirements it satisfies.",
  "evidence-vault": "Sealed files and written attestations, with freshness.",
  "evidence-mapping": "Link evidence to the controls it supports.",
  policies: "Drafts, approvals and staff acknowledgements.",
  vendors: "Review supplier risk, questionnaires and decisions.",
  risks: "Likelihood, impact, treatment and review dates.",
  actions: "Remediation work with owners and due dates.",
  audits: "Scopes, periods, samples and auditor invites.",
  auditor: "Evidence requests and responses for your audit.",
  access: "Periodic account reviews and their decisions.",
  assets: "Systems and devices in scope.",
  people: "Staff records and their current status.",
  integrations: "Connected systems and their review dates.",
  trust: "Statements you publish and who can read them.",
  "trust-requests": "Requests for restricted documents and reader rules.",
  public: "What visitors see on your public Trust Center.",
  system: "Storage, keys, automated checks and backups for this instance.",
  hosting: "Compare running CISOKit yourself with CISOKit Cloud.",
  help: "Guides for every part of the workspace.",
  invite: "Redeem an invite link from your workspace contact.",
};
const roleLabels: Record<string, string> = {
  admin: "Administrator", editor: "Editor", viewer: "Viewer", auditor: "Auditor", guest: "Trust Center reader",
};
const listFirst = ["evidence-vault", "trust-requests", "auditor"];
// Specific labels for the page header create action. Never a generic "New record".
const createLabels: Record<string, string> = {
  controls: "New control", "evidence-vault": "New evidence", "evidence-mapping": "New mapping",
  "control-crosswalk": "Link a control", policies: "New policy", vendors: "New vendor", risks: "New risk",
  actions: "New action", audits: "New audit", auditor: "New request", access: "New review", assets: "New asset",
  people: "New person", trust: "New statement", integrations: "New integration",
};
const nouns: Record<string, string> = {
  controls: "control", "evidence-mapping": "mapping", "control-crosswalk": "control link", policies: "policy",
  vendors: "vendor", risks: "risk", actions: "action", audits: "audit", access: "review", assets: "asset",
  people: "person", trust: "statement", integrations: "integration",
};
const moduleIcons: Record<string, LucideIcon> = {
  controls: ShieldCheck, "evidence-mapping": Link2, "control-crosswalk": Network, policies: FileText,
  vendors: Building2, risks: ShieldAlert, actions: ListChecks, audits: ClipboardCheck, access: UserCheck,
  assets: Server, people: Users, trust: Globe, integrations: Plug,
};
const emptyMessages: Record<string, string> = {
  controls: "Add a control with an owner and a test procedure to start tracking results.",
  "evidence-mapping": "Link evidence to the controls it supports so audits can sample it.",
  "control-crosswalk": "Link a control to a requirement to start measuring coverage.",
  policies: "Draft your first policy, then send it for review and acknowledgement.",
  vendors: "Add a supplier to assess its risk and prepare a questionnaire for that supplier.",
  risks: "Record a risk with likelihood and impact to see it on the matrix.",
  actions: "Assign a follow-up action and due date to track a fix.",
  audits: "Define a scope and review period to prepare your first audit.",
  access: "Add an account to record who reviewed its access and what they decided.",
  assets: "Add the systems and devices that are in scope.",
  people: "Add a staff record for access reviews. This does not grant sign-in access.",
  trust: "Create a security statement and choose who can read it.",
  integrations: "Add a connected system and the date it was last reviewed.",
};
const today = isoDay();
const overdue = (date?: string) => !!date && date < today;
const referencePrompt: Record<string, string> = {
  Audit: "Select an audit", Control: "Select a control", Evidence: "Select evidence",
};
const readyKey = "cisokit.workspace-ready";
const onboardingKey = "cisokit.selfhost.onboarding-hidden";
const readinessKey = "cisokit.readiness";
/** Browser-local readiness history must be cleared on sign out. */
function readinessTrend(current: Record<string, number>) {
  try {
    const saved = JSON.parse(localStorage.getItem(readinessKey) || "null") as { at: string; values: Record<string, number> } | null;
    const age = saved ? Date.now() - Date.parse(saved.at) : Infinity;
    if (!saved || !(age < 30 * 86400000)) localStorage.setItem(readinessKey, JSON.stringify({ at: new Date().toISOString(), values: current }));
    return saved && age >= 3600000 && age < 30 * 86400000 ? saved : null;
  } catch { return null; }
}

/** Closes a popover when focus or a pointer leaves it, or on Escape. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => { if (!ref.current?.contains(event.target as Node)) close(); };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      close();
      ref.current?.querySelector("button")?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open, close]);
  return ref;
}

function AccountMenu({ role, company, onSignOut }: { role: string; company?: string | null; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const close = React.useCallback(() => setOpen(false), []);
  const ref = useDismiss(open, close);
  const label = roleLabels[role] ?? role;
  return (
    <div className="account-menu" ref={ref}>
      <button type="button" className="account-trigger" aria-expanded={open} aria-controls={open ? "account-panel" : undefined}
        aria-label={"Account: " + label} onClick={() => setOpen(!open)}>
        <span className="avatar" aria-hidden="true">{label.slice(0, 1)}</span>
        <span>{label}</span>
      </button>
      {open && (
        <div className="account-panel" id="account-panel">
          <p>Signed in as {label}</p>
          {company && <p className="muted">{company}</p>}
          <button type="button" className="account-signout" onClick={onSignOut}>Sign out</button>
        </div>
      )}
    </div>
  );
}

/** Shortcuts that work today. Add a row only when the key is wired. */
const SHORTCUTS: [string[], string][] = [
  [["Ctrl+K", "Cmd+K"], "Search pages, records, guides and quick actions"],
  [["/"], "Open search"],
  [["?"], "Open help and this list"],
  [["Up", "Down"], "Move between search results"],
  [["Enter"], "Open the selected result"],
  [["Esc"], "Close search, a drawer or a dialog"],
];

/** Contextual help slide-over, opened from the ? button in the top bar or the ? key. */
function HelpPanel({ route, title, subtitle }: { route: string; title: string; subtitle?: string }) {
  const panel = useRef<HTMLDialogElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLElement | null>(null);
  const show = () => {
    if (panel.current?.open) return;
    const active = document.activeElement;
    trigger.current = active instanceof HTMLElement && active !== document.body ? active : button.current;
    setOpen(true);
  };
  // Wait for the heading and Close button to mount before the browser moves focus.
  useEffect(() => {
    if (open && !panel.current?.open) panel.current?.showModal();
  }, [open]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "?" && !event.ctrlKey && !event.metaKey && !event.altKey &&
          !(event.target as HTMLElement).closest("input,textarea,select,[contenteditable],dialog")) {
        event.preventDefault();
        show();
      }
    };
    window.addEventListener("keydown", key);
    window.addEventListener(SHORTCUTS_EVENT, show);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener(SHORTCUTS_EVENT, show);
    };
  }, []);
  return (
    <>
      <button ref={button} type="button" className="icon-button" aria-label="Help for this page"
        aria-haspopup="dialog" aria-expanded={open} onClick={show}>?</button>
      <dialog ref={panel} onKeyDown={trapDialogFocus} className="help-panel" aria-labelledby="help-panel-title"
        onClose={() => { setOpen(false); (trigger.current?.isConnected ? trigger.current : button.current)?.focus({ preventScroll: true }); }}
        onClick={(event) => {
          // A click on the backdrop lands on the dialog element outside its box.
          const box = panel.current?.getBoundingClientRect();
          if (event.target === panel.current && box && (event.clientX < box.left || event.clientY < box.top ||
              event.clientX > box.right || event.clientY > box.bottom)) panel.current?.close();
        }}>
        {open && (
          <>
            <header>
              <h2 id="help-panel-title">Help: {title}</h2>
              <button type="button" onClick={() => panel.current?.close()}>Close</button>
            </header>
            {subtitle && <p>{subtitle}</p>}
            <ul>
              <li><a href={helpFor(route)}>Read the guide for this page</a></li>
              <li><a href="/help">Browse all guides</a></li>
            </ul>
            <p>Press Ctrl+K, or Cmd+K on macOS, to search pages, records and guides. Press ? to reopen this panel.</p>
            <section aria-labelledby="keyboard-shortcuts-title" id="keyboard-shortcuts" data-shortcuts="">
              <h3 id="keyboard-shortcuts-title">Keyboard shortcuts</h3>
              <dl className="shortcut-list">
                {SHORTCUTS.map(([keys, action]) => (
                  <div key={action}>
                    <dt>{keys.map((k, i) => <React.Fragment key={k}>{i > 0 && " or "}<kbd>{k}</kbd></React.Fragment>)}</dt>
                    <dd>{action}</dd>
                  </div>
                ))}
              </dl>
            </section>
          </>
        )}
      </dialog>
    </>
  );
}

function LoadingSkeleton() {
  return (
    <div role="status" className="skeleton" data-skeleton="">
      <span className="sr-only">Loading page...</span>
      <div className="skeleton-line" />
      <div className="skeleton-row">
        <div className="skeleton-block" />
        <div className="skeleton-block" />
        <div className="skeleton-block" />
        <div className="skeleton-block" />
      </div>
      <div className="skeleton-block tall" />
    </div>
  );
}

function download(name: string, type: string, text: string) {
  const href = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 30000);
}
type Monitor = { state: string; checked: string | null };
function Monitoring({ value }: { value: Monitor }) {
  return <p>Monitoring: {value.state}{value.checked && ". Last checked " + value.checked}</p>;
}
import { AcknowledgedCount, PolicyHistory, PolicyAcknowledgements, PolicyWorkspace } from "./pages/Policies";
function ExportForm({onSubmit}: {onSubmit: React.FormEventHandler<HTMLFormElement>}) {
  return (
    <form id="export" tabIndex={-1} onSubmit={onSubmit} className="export-form">
      <p className="text-sm text-muted-foreground">A CSK1 archive is an encrypted copy of your workspace, including evidence history, allowlist rules and exceptions. It may contain personal and confidential information. It proves nothing about the accuracy of its contents. Only someone with the passphrase can open it, so keep the passphrase separate from the file. The limit is 64 MiB for records and raw attachments combined, with up to 25 MiB per file, and only administrators can create them. Your self-hosted server uses the passphrase to encrypt the archive and does not save it. Use an HTTPS connection.</p>
      <label>
        Separate archive passphrase, at least 24 characters
        <input
          required
          type="password"
          name="passphrase"
          minLength={24}
          maxLength={512}
          autoComplete="new-password"
        />
      </label>
      <button data-action="export">Download encrypted migration file</button>
    </form>
  );
}

export function App() {
  const [protocol, setProtocol] = useState("oidc");
  const [references, setReferences] = useState<Record<string, Row[]>>({});
  const [config, setConfig] = useState<Config>();
  const [allRows, setRows] = useState<Row[]>([]);
  type Draw = {id:string;mode:string;size:number;population:number;seed:string;populationSha256:string;headers?:string[];drawnRows?:string[][]};
  type Engagement = {id:string;title:string;closed:boolean;samples:Draw[];"Period start"?:string;"Period end"?:string};
  const [reviewRefreshFailed, setReviewRefreshFailed] = useState(false);
  const [portal, setPortal] = useState<Engagement[]>([]);
  const [selectedEngagement, selectEngagement] = useState(new URLSearchParams(location.search).get("engagement") || location.hash.slice(1));
  // The portal list is scoped on the server, including for invitations sharing an email.
  const choicesForAudit: Engagement[] = route === "audits" && !sample ? allRows.map(a => ({
    id:a.id, title:a.title, closed:!!a.closedAt, samples:(references["audit-samples"] || []).filter(s => s.audit === a.id) as unknown as Draw[],
  })) : portal;
  // Search links use request IDs. Resolve them inside the server-authorized list.
  const requestedAudit = route === "auditor" && allRows.find(r => r.id === selectedEngagement)?.Audit;
  const engagement = choicesForAudit.find(a => a.id === (requestedAudit || selectedEngagement)) || choicesForAudit[0];
  const rows = engagement ? allRows.filter(r => (route === "audits" ? r.id : r.Audit) === engagement.id) : allRows;
  const switcher = engagement && <Surface as="section" className="grid min-w-0 gap-2">
    <label>Engagement<select value={engagement.id} onChange={e => {
      setLink(""); setNotice(""); setSheet(null); setCreating(false);
      selectEngagement(e.target.value);
      history.replaceState(null,"","?engagement="+encodeURIComponent(e.target.value));
    }}>{choicesForAudit.map(a => <option key={a.id} value={a.id}>{a.title}</option>)}</select></label>
    {["admin","editor","viewer"].includes(config?.role || "") && <a href={(route === "audits" ? "/auditor?engagement=" : "/audits#")+encodeURIComponent(engagement.id)}>
      {route === "audits" ? "Open requests in Auditor Portal" : "Open engagement in Audit Manager"}
    </a>}
    {config?.role !== "auditor" && !!engagement.samples.length && <details><summary>Recorded samples ({engagement.samples.length})</summary>
      <SampleTimeline samples={engagement.samples}/>
    </details>}
  </Surface>;
  const [edit, setEdit] = useState<Row>({});
  const [problem,setProblem] = useState<Problem>();
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [partial, setPartial] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready && location.hash) {
      const target = document.getElementById(location.hash.slice(1));
      target?.scrollIntoView();
      if (target?.id === "export") target.focus({preventScroll:true});
    }
  }, [ready]);
  const [identityCheck, setIdentityCheck] = useState<{valid:boolean; discovery?:string; signingKeys?:number; certificateExpires?:string}>();
  const [selected, select] = useState("local");
  const [online, setOnline] = useState(navigator.onLine);
  const [checks, setChecks] = useState<Check[]>([]);
  const [available, setAvailable] = useState<Pick<Check,"id"|"collector"|"label">[]>([]);
  const [catalog, setCatalog] = useState<Catalog>();
  const [status, setStatus] = useState<Status>();
  const [summary, setSummary] = useState<Summary>();
  const [acks, setAcks] = useState<Row[]>([]);
  const [invites, setInvites] = useState<Row[]>([]);
  const [link, setLink] = useState("");
  const [notice, setNotice] = useState("");
  // Generic record sheet: null is closed, {} is a new record, a row is an edit.
  const [sheet, setSheet] = useState<Row | null>(null);
  // Create sheets owned by the list-first modules, opened from the page header.
  const [creating, setCreating] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  useNavigation(menuButton, ready, menuOpen, setMenuOpen);
  const [starterSelected, setStarterSelected] = useState(true);
  const [campaign, setCampaign] = useState(false);
  // Overview queue inputs. Each list loads on its own so one denied read never blanks the page.
  const [attention, setAttention] = useState<OverviewLists>({});
  const [myLists, setMyLists] = useState<Record<string, Row[]>>({});
  const [workspaceReady, setWorkspaceReady] = useState(() => {
    try { return route === "overview" && sessionStorage.getItem(readyKey) === "1"; } catch { return false; }
  });
  // The Overview framework setup card can be hidden. The choice stays in this browser only.
  const [onboardingHidden, setOnboardingHidden] = useState(() => {
    try { return localStorage.getItem(onboardingKey) === "1"; } catch { return false; }
  });
  const setOnboarding = (hidden: boolean) => {
    setOnboardingHidden(hidden);
    try { if (hidden) localStorage.setItem(onboardingKey, "1"); else localStorage.removeItem(onboardingKey); } catch { /* Storage disabled. */ }
  };
  const role = config?.role ?? null;
  useEffect(() => {
    if (!role || sample) return;
    const onError = (event: ErrorEvent) => reportClientError(event.message, event.error?.stack);
    const onRejection = (event: PromiseRejectionEvent) => reportClientError("Unhandled promise rejection", event.reason instanceof Error ? event.reason.stack : "");
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => { window.removeEventListener("error", onError); window.removeEventListener("unhandledrejection", onRejection); };
  }, [role]);
  const admin = role === "admin";
  const staff = !!role && ["admin", "editor", "viewer"].includes(role);
  const outsider = role === "auditor" || role === "guest";
  const writable = admin || (role === "editor" && !adminKinds.includes(route));
  // Loaded framework packs drive the picker, the Controls framework filter and the Crosswalk views.
  const frameworkRoutes = ["overview", "controls", "control-crosswalk", "setup"];
  const frameworkEnabled = (staff || sample) && frameworkRoutes.includes(route);
  const { state: frameworkData, error: frameworkError } = useFrameworkState(frameworkEnabled);
  const activePacks = formalFrameworks(frameworkData).length ? frameworkData?.loadedFrameworks : undefined;
  const frameworkNames = frameworksByControl(frameworkData);
  const controlIndex = new Map(route === "controls" ? frameworkData?.controls.map(c => [c.id, c]) : []);
  const controlFrameworks = (r: Row) => frameworkNames.get(r.id) ?? [];
  const fail = (message: string) => (e: unknown) =>
    setError(
      e instanceof RequestError && e.status === 429
        ? "Too many attempts. Wait 15 minutes and try again."
        : e instanceof RequestError && e.status === 403
          ? "Your role cannot do this. Ask an administrator."
          : message,
    );
  async function probe(path: string) {
    setNotice("Checking connection...");
    try {
      if (path === "identity") {
        const result = await api<{identity:NonNullable<typeof identityCheck>}>("identity/check",{});
        setIdentityCheck(result.identity);
        setNotice(result.identity.valid ? "Settings checked. Test sign-in to verify the callback." : "Review your identity settings.");
        return;
      }
      const { checks: bucket } = await api<{ checks?: Record<string, boolean> }>(path + "/check", {});
      if (bucket) {
        const missing = [
          !bucket.encrypted && "encryption key",
          !bucket.versioned && "versioning",
          !bucket.privateAccess && "public access block",
        ].filter(Boolean);
        setNotice(
          missing.length
            ? "Review bucket settings: " + missing.join(", ")
            : "Bucket encryption, versioning and public access checks passed.",
        );
        return;
      }
      setNotice("Evidence bucket reachable.");
    } catch {
      setNotice("Check failed. Review your server settings.");
    }
  }
  async function runChecks() {
    setNotice("Running checks...");
    try {
      const result = await api<{ title: string; checks: Check[] }>("cloud/check", {});
      setChecks(result.checks);
      setNotice(result.title + ".");
    } catch (e) {
      fail("Checks could not run. Review the API logs for the failed event.")(e);
    }
  }
  const visible = (k: string) => sample ? !!config?.sampleWorkspace && (k==="sample" || Object.values(sampleRoutes).includes(k)) :
    admin ||
    (staff && !["setup", "system"].includes(k)) ||
    (k === "help" && (outsider || (!role && !!config?.publicGuides))) ||
    ["public", "hosting", "invite"].includes(k) ||
    (outsider && k === "trust") || (role === "auditor" && k === "auditor");
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    if (route === "invite") {
      const token = location.hash.slice(1);
      if (!token || token === "workspace-content") {
        setConfig({ hosting: "/hosting" });
        setReady(true);
        return;
      }
      history.replaceState(null, "", "/invite");
      api<{ role: string }>("invite/accept", { token })
        .then((r) => location.assign(r.role === "auditor" ? "/auditor" : "/trust"))
        .catch(() => {
          setError("This invite link is not valid. Ask the sender for a new one.");
          setConfig({ hosting: "/hosting" });
          setReady(true);
        });
      return;
    }
    // Optional lists may be outside this role's scope. Flag other failures so
    // missing records are not mistaken for a complete picture of the workspace.
    // Share identical initial reads only within this page load. Refreshes always read new data.
    const initial = new Map<string,Promise<Row[]>>();
    function readOnce(kind:string) {
      const result = initial.get(kind) ?? api<Row[]>("data/" + vaultKind(kind));
      initial.set(kind,result);
      return result;
    }
    const optionalRows = async (kind: string) => {
      try { return await readOnce(kind); }
      catch (cause) {
        if (!(cause instanceof RequestError && cause.status === 403)) setPartial(true);
        return undefined;
      }
    };
    api<Config>("config")
      .then(async (c) => {
        if (sample) {
          if (!c.sampleWorkspace) { location.replace("/"); return; }
          c = {role:"sample",hosting:"/hosting",sampleWorkspace:true,publicGuides:c.publicGuides};
        }
        setStarterSelected(c.starter ?? !c.setup);
        if (c.provider === "local") c.provider = null;
        setConfig(c);
        select(c.provider || "local");
        const isStaff = !!c.role && ["admin", "editor", "viewer"].includes(c.role);
        if (c.role === "admin" && ["audits","trust-requests"].includes(route))
          setInvites(await api<Row[]>("data/invites"));
        if (route === "auditor" && (isStaff || c.role === "auditor")) setPortal(await api<Engagement[]>("engagements"));
        if (isStaff || sample) {
          const dashboard = ["overview", "control-crosswalk"].includes(route);
          if (dashboard) setSummary(await api<Summary>("coverage"));
          if (!dashboard || route === "control-crosswalk") {
            const entries = await Promise.all(
              fields
                .filter((f) => referenceKinds[f])
                .map(async (f) => [f, await readOnce(referenceKinds[f])] as const),
            );
            setReferences((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
          }
          if (c.role==="admin" && ["setup","overview"].includes(route)) {
            const details = await Promise.all(["controls","policies","evidence-mapping","audits"].map(async k=>[k,await readOnce(k)]));
            setReferences(Object.fromEntries(details));
          }
          if (route === "vendors") setCatalog(await api<Catalog>("catalog"));
          if (!sample && ["overview","system"].includes(route)) setAvailable(await api("checks/catalog"));
          if (route === "overview") {
            // A list the role cannot read is left out, so its measures hide instead of showing zero.
            const kinds = ["controls", "control-tests", "risks", "actions", "evidence-vault", ...(sample ? [] : ["auditor", "trust-requests"])];
            const lists = await Promise.all(kinds.map(k =>
              optionalRows(k).then(list => [k, list] as const)));
            setAttention(Object.fromEntries(lists.filter(([, list]) => Array.isArray(list))) as OverviewLists);
          }
          if (route === "my-items" || route === "actions") {
            // My open items reads every queue. Remediation reads titles for its "Linked to" column.
            // A list the role cannot read is left out.
            const kinds = route === "my-items" ? ["controls", "actions", "evidence-vault", "risks", "access", "auditor", "people"]
              : ["controls", "evidence-vault", "risks", "access"];
            const lists = await Promise.all(kinds.map(k =>
              optionalRows(k).then(list => [k, list] as const)));
            const readable = Object.fromEntries(lists.filter(([, list]) => Array.isArray(list))) as Record<string, Row[]>;
            if (route === "my-items") setMyLists(readable);
            else setReferences(prev => ({ ...prev, ...Object.fromEntries(Object.entries(readable).map(([k, v]) => ["link:" + k, v])) }));
          }
          if (["controls","audits","evidence-vault"].includes(route)) {
            const kinds = route==="evidence-vault" ? ["evidence-versions","control-crosswalk","evidence-mapping",...(sample?[]:["audits"])] :
              ["evidence-vault","evidence-mapping",...(route==="controls"?["control-tests","control-crosswalk"]:sample?["controls"]:["controls","auditor","audit-samples"]),
                ...(c.role==="admin"||sample?["exceptions"]:[])];
            // Framework filter inputs on Evidence Vault are optional, so a denied read leaves the filter empty.
            const optional = route==="evidence-vault" ? ["control-crosswalk","evidence-mapping"] : [];
            const details = await Promise.all(kinds.map(async k=>[k,await (optional.includes(k)
              ? optionalRows(k).then(rows => rows ?? []) : k==="exceptions" ? api<Row[]>(k) : readOnce(k))]));
            setReferences(prev=>({...prev,...Object.fromEntries(details)}));
          }
          if (route === "vendors") setReferences({ Evidence: await api<Row[]>("data/evidence-vault") });
          if (isStaff && !sample && route === "trust") {
            const [requests,files] = await Promise.all(["trust-requests","evidence-vault"].map(k => api<Row[]>("data/"+k)));
            setReferences(prev => ({...prev,"trust-requests":requests,"evidence-vault":files}));
          }
          if (route==="trust-requests" && c.role==="admin") {
            const [trust,rules,events] = await Promise.all([readOnce("trust"),api<Row[]>("trust/rules"),readOnce("events")]);
            setReferences({trust,rules,events:events.filter(e => String(e.kind || "").startsWith("trust") || e.kind === "invites")});
          }
          if (route === "risks") {
            // Mitigating control chips read control titles and results. A denied read leaves them as not found.
            const [actions, controls, evidence] = await Promise.all(["actions", "controls", "evidence-vault"].map(async k => (await optionalRows(k)) ?? []));
            setReferences({ actions: sample ? [] : actions, controls, "evidence-vault": evidence });
          }
          if (route === "policies") {
            setAcks(await api<Row[]>("data/acknowledgements"));
            if (!sample) setReferences({people:await api<Row[]>("data/people")});
          }
        }
        if (route === "public") {
          const publicStatus = await api<Status & { statements?: Row[] }>(sample ? "public/status" : "public/status?include=statements");
          setRows(publicStatus.statements ?? await api<Row[]>("public"));
          setStatus(publicStatus);
        } else if (
          c.role &&
          (fields.length || route === "overview" || route === "system") &&
          (sample || isStaff || route === "trust" || (c.role === "auditor" && route === "auditor"))
        )
          setRows(await api<Row[]>("data/" + (["overview", "system"].includes(route) ? "snapshot" : pageKind)));
        setReady(true);
      })
      .catch(() => setError("Could not load this workspace. Check the API and reload."));
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  // The playbook drawer records tests, evidence and tasks. Reload what this page already shows,
  // in place, instead of reloading the page. A list that fails to load keeps its last copy.
  const loaded = useRef({ references, attention, myLists, summary });
  loaded.current = { references, attention, myLists, summary };
  useEffect(() => {
    const refresh = async () => {
      if (sample) return;
      const read = (kind: string) => api<Row[]>("data/" + vaultKind(kind)).then(list => Array.isArray(list) ? list : null, () => {
        setPartial(true);
        return null;
      });
      const pick = async (keys: string[], kindOf: (key: string) => string | null) => {
        const entries = await Promise.all(keys.map(async key => {
          const kind = kindOf(key);
          return [key, kind ? await read(kind) : null] as const;
        }));
        return Object.fromEntries(entries.filter((entry): entry is readonly [string, Row[]] => !!entry[1]));
      };
      const now = loaded.current;
      const listKinds = /^[a-z][a-z-]*$/;
      const references = await pick(Object.keys(now.references), key =>
        referenceKinds[key] ?? (key.startsWith("link:") ? key.slice(5) : ["exceptions", "trust", "rules", "events"].includes(key) ? null : listKinds.test(key) ? key : null));
      setReferences(prev => ({ ...prev, ...references }));
      if (route === "overview") {
        const attention = await pick(Object.keys(now.attention), key => key);
        setAttention(prev => ({ ...prev, ...attention }));
      }
      if (route === "my-items") {
        const lists = await pick(Object.keys(now.myLists), key => key);
        setMyLists(prev => ({ ...prev, ...lists }));
      }
      if (now.summary) await api<Summary>("coverage").then(setSummary, () => setPartial(true));
      if (fields.length || route === "overview" || route === "system") {
        const list = await read(["overview", "system"].includes(route) ? "snapshot" : pageKind);
        if (list) setRows(list);
      }
    };
    const run = () => {
      setRefreshing(true);
      void refresh().finally(() => setRefreshing(false));
    };
    window.addEventListener(RECORDS_CHANGED_EVENT, run);
    return () => window.removeEventListener(RECORDS_CHANGED_EVENT, run);
  }, []);
  function saveFile(file: Blob, name: string) {
    const url = URL.createObjectURL(file);
    const anchor = document.createElement("a");
    anchor.download = name;
    anchor.href = url;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  async function downloadPack(event: React.MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    try {
      const response = await fetch(event.currentTarget.href, {redirect:"error"});
      if (response.status === 413) {
        setError("The pack exceeds 32 MB. Split the audit into smaller scopes.");
        return;
      }
      if (!response.ok || !response.headers.get("content-type")?.includes("application/zip")) throw Error();
      const pack = await response.blob();
      saveFile(pack, "audit-pack.zip");
      setNotice(`Audit pack downloaded (${pack.size} bytes). Pack SHA-256: ${response.headers.get("X-Pack-SHA256") || "unavailable"}`);
    } catch {
      setError("Could not download the audit pack. Check your session and try again.");
    }
  }
  async function exportInstance(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      const response = await fetch("/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(form))),
      });
      if (!response.ok) throw Error();
      const file = await response.blob();
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const checksum = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
      saveFile(file, "cisokit.cskx");
      form.reset();
      setNotice("cisokit.cskx, " + file.size + " bytes. SHA-256 " + checksum + ". Keep the passphrase separately. Verify the checksum before handing over the file.");
    } catch {
      setError("Export failed. Check the 64 MiB archive limit and try again.");
    }
  }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const body: Record<string, unknown> = Object.fromEntries(data);
    try {
      if (!config?.role) {
        await api("login", body);
        const signedIn = await api<Config>("config");
        location.assign(!signedIn.setup ? "/setup" : !known || route === "overview" ? "/overview" : location.pathname + location.search + location.hash);
        return;
      }
      if (route === "setup") {
        await api("setup", body);
        try { sessionStorage.setItem(readyKey, "1"); } catch { /* The payoff screen is optional. */ }
        location.assign("/");
        return;
      }
      const file = data.get("file");
      delete body.file;
      if (file instanceof File && file.size) {
        if (file.size > MAX_FILE_BYTES) {
          setError("Select a file up to 25 MiB.");
          return;
        }
        if (route === "evidence-vault") Object.assign(body,{filename:file.name,mimeType:file.type,size:file.size});
        body.file = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",")[1]);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
      }
      if ((route==="risks" || route==="access") && edit.id) body.expectedRevision = edit.revision ?? null;
      await api("data/" + route, { ...body, id: edit.id });
      location.reload();
    } catch (e) {
      if (e instanceof RequestError && e.problem) { setProblem(e.problem); return; }
      if (!config?.role && e instanceof RequestError && e.status === 403)
        setError("Sign-in failed. Check the operator passphrase and open the exact address in PUBLIC_ORIGIN, including the port.");
      else fail("Check your connection and try again.")(e);
    }
  }
  /** Saves a record from a side sheet. Throws so the sheet keeps the form open with an error. */
  async function saveRecord(kind: string, data: FormData) {
    const body: Record<string, unknown> = Object.fromEntries(data);
    const file = data.get("file");
    delete body.file;
    if (file instanceof File && file.size) {
      if (file.size > MAX_FILE_BYTES) {
        setError("Select a file up to 25 MiB.");
        throw new Error("File too large");
      }
      if (kind === "evidence-vault") Object.assign(body,{filename:file.name,mimeType:file.type,size:file.size});
      body.file = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
    }
    try {
      await api("data/" + kind, body);
    } catch (e) {
      if (e instanceof RequestError && e.problem) setProblem(e.problem);
      throw e;
    }
    location.reload();
  }
  /** Saves the generic record sheet. Throws so the sheet stays open with its error. */
  async function saveSheet(data: FormData) {
    const body: Record<string, unknown> = Object.fromEntries(data);
    if (route === "audits") {
      const start = String(body["Period start"] || ""), end = String(body["Period end"] || "");
      if (!!start !== !!end || start > end) throw new FormValidationError("Enter both period dates in order or leave both blank.");
    }
    if (route === "trust" && body.Audience === "Public" && !String(body.Statement ?? "").trim())
      throw new FormValidationError("Enter a statement before making it public.");
    if (route === "trust" && body.Audience === "NDA approved" && (!String(body.Statement ?? "").trim() ||
      (body.Readers !== "Every approved reader" && !String(body["Approved email"] ?? "").trim())))
      throw new FormValidationError("Enter a statement and assign a reader or choose every approved reader.");
    if ((route === "risks" || route === "access" || route === "trust") && sheet?.id) body.expectedRevision = sheet.revision ?? null;
    try {
      setProblem(undefined);
      await api("data/" + route, { ...body, id: sheet?.id });
    } catch (e) {
      if (e instanceof RequestError && e.problem) setProblem(e.problem);
      else fail("Could not save the record. Check the fields and try again.")(e);
      throw e;
    }
    location.reload();
  }
  /** Setup is already saved if a follow-up count fails. Do not repeat the write. */
  async function finishSetup(data: FormData) {
    try {
      await api("setup", Object.fromEntries(data));
    } catch (e) {
      fail("Setup could not be saved. Check your settings and try again.")(e);
      throw e;
    }
    const [controls, policies, frameworks] = await Promise.all([
      api<Row[]>("data/controls").catch(() => [] as Row[]),
      api<Row[]>("data/policies").catch(() => [] as Row[]),
      api<FrameworkState>("frameworks/state").catch(() => undefined),
    ]);
    return {
      controls: controls.length,
      draftPolicies: policies.filter(r => r["Review state"] !== "Approved").length,
      frameworks: frameworks?.loadedFrameworks.filter(f => f.mappedRequirements > 0).length,
    };
  }
  async function reviewRequest(id:string, operation:string, body:Record<string,string|boolean>) {
    const response = await fetch("/api/auditor/" + encodeURIComponent(id) + "/" + operation, {
      method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body),
    });
    if (!response.ok) {
      const problem = await response.json().catch(() => null);
      throw Error(problem?.message || (response.status === 409 ? "The request changed or closed. Reload before reviewing it."
        : [401,403,404].includes(response.status) ? "Review unavailable. Reload to check your access."
        : "Could not save the review. Reload and try again."));
    }
    if (body.sendEmail === true) {
      const result = await response.json();
      setNotice(result.email?.sent ? "Return email accepted for delivery." : "Request returned. Email was not sent. Check the owner or requester and mail settings.");
    }
    try {
      setRows(await api<Row[]>("data/auditor"));
    } catch {
      if (role === "auditor") setReviewRefreshFailed(true);
      throw Error("Saved, but the list could not refresh. Reload before continuing.");
    }
  }
  async function respond(id: string, response: string) {
    await api("auditor/" + id + "/respond", { Response: response });
    setRows(await api<Row[]>("data/auditor"));
    setNotice("Response saved.");
  }
  async function action(path: string, body: unknown, done: string, reload = false) {
    try {
      setProblem(undefined);
      const result = await api<{ link?: string; created?: number; email?: {sent:boolean} }>(path, body);
      if (result.link) {
        setLink(result.link);
        setInvites(await api<Row[]>("data/invites"));
      }
      if (path.endsWith("/sample")) window.dispatchEvent(new Event(RECORDS_CHANGED_EVENT));
      if (path.startsWith("trust-requests/")) setRows(await api<Row[]>("data/trust-requests"));
      setNotice(done.replace("{n}", String(result.created ?? "")) + (result.email ? result.email.sent ? " Email sent." : " Email was not sent." : ""));
      if (reload) location.reload();
    } catch (e) {
      if (e instanceof RequestError && e.problem) { setProblem(e.problem); return; }
      fail("That did not work. Check the record and try again.")(e);
    }
  }
  const snapshot = rows[0] as unknown as Snapshot | undefined;
  const snapshotChecks = snapshotResults(snapshot?.checks, available);
  const failing = (checks.length ? checks : snapshotChecks).some((c) => c.result === "Failed" || c.result === "Error");
  const exportAge = config?.lastExport ? (Date.now() - Date.parse(config.lastExport)) / 86400000 : Infinity;
  const { controls: ownedControls, policies: policyRows, audits: auditRows } = references;
  const mappings = references["evidence-mapping"];
  const evidence = attention["evidence-vault"]?.filter(file => !file.practice && (file.object || file.form === "attestation"));
  const workspaceSteps: WorkspaceStep[] = admin && ownedControls && policyRows && auditRows && mappings ? [
    { id: "setup", label: "Finish workspace setup", href: "/setup", done: !!config?.setup },
    { id: "owners", label: ownedControls.length ? "Assign an owner to each control" : "Add your first control", href: "/controls",
      done: ownedControls.length > 0 && ownedControls.every(r => r.Owner?.trim()) },
    ...(evidence ? [{ id: "evidence", label: "Save a file or written attestation", href: "/evidence-vault", done: evidence.length > 0 }] : []),
    { id: "mapping", label: "Link evidence to a control", href: "/evidence-mapping",
      done: !!evidence?.some(file => file.Control || mappings.some(m => m.Evidence === file.id)) },
    { id: "policy", label: "Approve a policy", href: "/policies", done: policyRows.some(r => r["Review state"] === "Approved") },
    { id: "audit", label: "Prepare an audit for sampling", href: "/audits",
      done: auditRows.some(r => !r.practice && Number(r.eligible) > 0 && !r.blocked) },
    { id: "export", label: "Save an encrypted export within the last day", href: "/system#export", done: exportAge <= 1 },
  ] : [];
  const readyFrameworks = frameworkData?.loadedFrameworks.filter(f => f.mappedRequirements > 0).length;
  // Setup offers identity support only after the initial configuration.
  const friction = frictionFor({
    route: route==="hosting" && location.hash==="#support" ? "hosting#support" : location.pathname.slice(1) || route,
    signInFailed: admin && new URLSearchParams(location.search).get("test")==="failed",
    staff: staff && (route!=="setup" || !!config?.setup), failing, exportAgeDays: exportAge, keyProvider: config?.keyProvider,
  });
  const pageHref = (key:string) => sample ? (key==="sample"?"/sample":"/sample/"+Object.keys(sampleRoutes).find(slug=>sampleRoutes[slug]===key)) : "/"+key;
  // Before the config loads, keep the page title so the first paint is never "Sign in".
  const login = !!config && !config.role && !visible(route);
  const known = Object.prototype.hasOwnProperty.call(pages, route);
  const title = login ? (config.tourOnly ? "Explore CISOKit Self-Hosted" : "Sign in") : known ? pages[route] : config ? "Page unavailable" : "Loading workspace";
  const subtitle = login ? (config.tourOnly ? "This instance is ready for a read-only tour." : config.provider ? "Use your operator passphrase or sign in through your organization." : "Use the operator passphrase for your live workspace.") : known ? subtitles[route] : undefined;
  const trustNav = visible("trust") ? "trust" : visible("public") ? "public" : null;
  // Help and System health have no sample page, so the read-only sample workspace leaves them out.
  const navKey = (k: string): string[] => k === "policies" && staff && !sample ? [k, "policy-monitoring"] : k === "trust" ? (trustNav ? [trustNav] : []) :
    ["help", "system"].includes(k) && sample ? [] : k in pages && visible(k) ? [k] : [];
  const navSections = groupNavigation(navKey);
  const trustTabs = ([["trust", admin ? "Settings" : "Statements"], ["trust-requests", "Requests"], ["public", "Public preview"]] as const)
    .filter(([k]) => visible(k));
  const showTrustTabs = ready && !login && trustRoutes.includes(route) && trustTabs.length > 1;
  const canCreate = !(route === "auditor" && engagement?.closed) && ready && !login && visible(route) && !!fields.length && writable && !!createLabels[route] &&
    (!["auditor","access"].includes(route) || admin);
  // An empty module already shows its create action in the designed empty state, so the header stays clear.
  const emptyOwnsCreate = rows.length === 0;
  const openCreate = () => listFirst.includes(route) ? setCreating(true) : setSheet({});
  const signOut = () =>
    api("logout", {})
      .then(() => {
        // Do not leave workspace readings behind on a shared device.
        try { localStorage.removeItem(readinessKey); } catch { /* storage unavailable */ }
        location.assign("/");
      })
      .catch(() => setError("Sign out failed."));
  // Ctrl+K quick actions for staff. Overview actions run from a hash so they work from any page.
  const canDraft = admin || role === "editor";
  const quickActions: QuickAction[] = [
    ...(canDraft ? [{ title: "Security Questionnaires", detail: "Draft and review customer replies", href: "/vendors#security-questionnaires" }] : []),
    { title: "Customize dashboard", detail: "Show, hide and reorder Overview widgets", href: "/overview#" + OVERVIEW_ACTIONS.customize },
    { title: "Open My open items", detail: "Open work across every module, most urgent first", href: "/my-items" },
    { title: "Export executive summary", detail: "Download the Overview summary as Markdown", href: "/overview#" + OVERVIEW_ACTIONS.summary },
    { title: "Go to Controls", detail: "Owners, tests and compliance playbooks", href: "/controls" },
    { title: "Go to Control Crosswalk", detail: "Requirement coverage by framework", href: "/control-crosswalk" },
    { title: "Go to Risk register", detail: "Risk register and heatmap", href: "/risks" },
    ...(visible("auditor") ? [{ title: "Go to Auditor Portal", detail: "Evidence requests and responses", href: "/auditor" }] : []),
    { title: "Keyboard shortcuts", detail: "Press ? on any page", href: "#keyboard-shortcuts", event: SHORTCUTS_EVENT },
  ];
  const search =
    sample ? (config?.publicGuides ? <WorkspaceSearch pages={[]} guidesOnly /> : null)
    : ready && !role && route === "help" && config?.publicGuides ? <WorkspaceSearch pages={[]} guidesOnly samplePages={config.sampleWorkspace ? Object.entries(sampleRoutes).map(([slug,key])=>[slug,pages[key]]) : []} />
    : ready && outsider && route !== "public" ? <WorkspaceSearch pages={[]} guidesOnly={role === "guest"} />
    : ready && staff && route !== "public" ? <WorkspaceSearch pages={Object.entries(pages).filter(([k]) => k !== "invite" && visible(k))} actions={quickActions} />
    : null;
  const helpAvailable = ready && !login && route !== "invite" && (sample ? !!config?.publicGuides : visible("help"));
  const footer = (
    <footer className="app-footer" data-compliance-footer="">
      <p>{DISCLAIMER}</p>
      <p>{LICENSE_NOTE}</p>
    </footer>
  );
  // Overview trend: change in readiness against the last reading saved in this browser.
  const trendRef = useRef<{ at: string; values: Record<string, number> } | null | undefined>(undefined);
  if (summary && route === "overview" && !sample && trendRef.current === undefined)
    trendRef.current = readinessTrend(Object.fromEntries(frameworkReadiness(summary.rows).map(f => [f.id, f.percent])));
  const trend = trendRef.current ?? undefined;

  /* ---------------------------------------------------------------- */
  /* Generic module records: one table template for every module.     */
  /* ---------------------------------------------------------------- */
  const refLink = (f: string, r: Row) => r[f]
    ? f === "Control" ? <ControlChip control={references[f]?.find(item => item.id === r[f]) ?? { id: r[f], title: "Missing record" }}/>
      : <a href={pageHref(referenceKinds[f]) + "#" + r[f]}>{references[f]?.find(item => item.id === r[f])?.title || "Missing record"}</a>
    : <span className="text-muted-foreground">Not set</span>;
  const plain = (f: string) => (r: Row) => r[f] || <span className="text-muted-foreground">Not set</span>;
  const ackCount = (r: Row) => acks.filter(a => a.policy === r.id && String(a.version) === String(r.version)).length;
  // A control result only counts once a test is on record, so the pill never says Passed next to "Never".
  const displayTest = controlDisplay(references["control-tests"]);
  const lastTest = (r: Row) => displayTest(r).date;
  const statusFor = (r: Row): string => {
    switch (route) {
      case "controls": return displayTest(r).status;
      case "policies": return r["Review state"] || "Draft";
      case "vendors": return vendorStatus(r, today);
      case "risks": return riskStatusLabel(r, today);
      case "actions": return r.Status || "Open";
      case "audits": return r.closedAt ? "Closed" : r.draw ? "Sample drawn" : (r.preview as unknown as { ready?: boolean })?.ready ? "Ready to sample" : "In preparation";
      case "access": return r.Decision || "Pending";
      case "trust": return trustAudience(r);
      case "integrations": return overdue(r["Review date"]) ? "Review overdue" : r["Review date"] ? "Current" : "Not reviewed";
      case "evidence-mapping": return "Mapped";
      case "control-crosswalk": return "Linked";
      default: return r.Status || "Active";
    }
  };
  const orderControl = (r: Row) => controlIndex.get(r.id) ?? {
    id: r.id, key: r.key, title: r.title, domain: r.Domain || r.domain || r.Category || r.category, testResult: statusFor(r),
  };
  const muted = (text: string) => <span className="text-muted-foreground">{text}</span>;
  const linkSources = {
    controls: references["link:controls"], evidence: references["link:evidence-vault"],
    risks: references["link:risks"], access: references["link:access"],
  };
  const moduleColumns: Record<string, RecordColumn<Row>[]> = {
    controls: [
      { label: "Cadence", className: "w-px whitespace-nowrap", render: r => r["Cadence days"] ? (Number(r["Cadence days"]) === 1 ? "Every day" : "Every " + r["Cadence days"] + " days") : muted("Not set") },
      { label: "Last tested", className: "w-px whitespace-nowrap tabular-nums", render: r => lastTest(r) ? formatDay(lastTest(r)) : muted("Never") },
      ...(frameworkData?.loadedFrameworks.length ? [{
        label: "Frameworks", className: "fw-frameworks-cell", sortValue: (r: Row) => controlFrameworks(r).length,
        filter: { label: "Framework", plural: "frameworks", values: (r: Row) => controlFrameworks(r) },
        render: (r: Row) => <FrameworkNameBadges names={controlFrameworks(r)} />,
      }] : []),
    ],
    policies: [
      { label: "Version", className: "tabular-nums", render: r => "v" + (r.version || 1) },
      { label: "Acknowledged", className: "tabular-nums", sortValue: r => r["Review state"] === "Approved" ? ackCount(r) : -1,
        render: r => r["Review state"] === "Approved" ? <AcknowledgedCount policy={r} rows={acks} people={references.people}/> : muted("After approval") },
    ],
    vendors: [
      { label: "Tier", render: plain("Tier"), sortValue: r => ["Low", "Medium", "High", "Critical"].indexOf(r.Tier),
        filter: { label: "Tier", plural: "tiers", values: r => [r.Tier || "Not set"] } },
      { label: "Questionnaire", filter:r => r["Questionnaire status"] || "Not started", render: r => r["Questionnaire status"] || muted("Not started") },
    ],
    risks: riskColumns(),
    actions: [{
      label: "Linked to",
      sortValue: r => linkedTo(r, linkSources)?.label ?? "",
      filter: { label: "Linked to", plural: "link types", values: r => [linkedTo(r, linkSources)?.label ?? "Standalone"] },
      render: r => {
        const target = linkedTo(r, linkSources);
        if (!target) return muted("Standalone");
        // Sample paths must match exactly, so the read-only sample shows the link as text.
        const text = <><span className="text-muted-foreground">{target.label}:</span> {target.title === target.label ? "Open record" : target.title}</>;
        return sample ? <span data-linked-to={target.kind}>{text}</span>
          : <a href={target.href} data-linked-to={target.kind}>{text}</a>;
      },
    }],
    audits: [
      { label: "Review period", className: "whitespace-nowrap", render: r => reviewPeriod(r["Period start"], r["Period end"]) },
      { label: "Auditor", render: r => r["Auditor email"] || muted("Not invited") },
    ],
    access: [{ label: "Account", render: plain("Account") }, { label: "System", render: plain("System") }, { label: "Reviewer", render: plain("Reviewer"), filter:r => r.Reviewer || "Unassigned" }],
    assets: [{ label: "Location", render: plain("Location"), filter:r => r.Location || "Unassigned" }],
    people: [{ label: "Email", render: plain("Email") }, { label: "Team", render: plain("Team"), filter:r => r.Team || "Unassigned" }],
    trust: [
      { label: "Readers", render: r => r.Audience === "Public" ? (trustAudience(r) === "Public" ? (outsider || sample || r.publication === "Published" ? "Everyone" : "Awaiting publication") : "Missing public content") : r.Readers || r["Approved email"] || muted("No reader assigned") },
      ...(staff && !sample ? [{ label: "Public page", render: (r: Row) => r.publication }] : []),
      { label: "Control", render: r => refLink("Control", r) },
    ],
    integrations: [{ label: "System", render: plain("System"), filter:r => r.System || "Unassigned" }],
    "evidence-mapping": [{ label: "Evidence", render: r => refLink("Evidence", r) }, { label: "Control", render: r => refLink("Control", r),
      filter:r => references.Control?.find(c => c.id === r.Control)?.title || "Unassigned" }],
    "control-crosswalk": [{ label: "Control", render: r => refLink("Control", r) }, { label: "Requirement", render: plain("Requirement") }],
  };
  const dueLabels: Record<string, string | null> = {
    controls: "Next test", policies: null, vendors: "Next review", risks: "Review date", actions: "Due date", audits: "Due date",
    access: null, assets: null, people: null, trust: null, integrations: "Next review", "evidence-mapping": null, "control-crosswalk": null,
  };
  const dueFor = (r: Row) => {
    if (route === "controls") {
      const last = Date.parse(lastTest(r));
      const days = Number(r["Cadence days"]);
      return Number.isFinite(last) && days > 0 ? new Date(last + days * 86400000).toISOString() : undefined;
    }
    return r["Due date"] || r["Review date"];
  };
  const subtitles2: Record<string, string> = {
    controls: "Test procedure", policies: "Policy text", vendors: "Contact email", risks: "Treatment",
    audits: "Scope", trust: "Statement", "evidence-mapping": "Rationale", "control-crosswalk": "Rationale",
  };
  const subtitleFor = (r: Row) => subtitles2[route] ? r[subtitles2[route]] : undefined;
  const ownerless = ["access", "people", "trust", "evidence-mapping", "control-crosswalk"];
  const recordDetail = (r: Row) => <>
    {route === "controls" && <Controls frameworkCount={frameworkData?.loadedFrameworks.length ? controlFrameworks(r).length : undefined} control={r} data={references} approve={admin ? body=>void action("data/exceptions",body,"Exception approved.",true) : undefined}/>}
    {route === "audits" && <Audits key={r.id} audit={r} data={references} action={admin?action:undefined} downloadPack={downloadPack}/>}
    {route === "vendors" && <Vendors r={r} evidence={references.Evidence || []} writable={writable}/>}
    {route === "trust" && admin && r.Audience === "NDA approved" && !r["Approved email"] && r.Readers !== "Every approved reader" && <p>No reader assigned. Choose a named reader or every approved reader.</p>}
    {route === "trust" && role === "guest" && r.download && <a href={r.download}>Download statement</a>}
    {route === "policies" && (
      <>
        <PolicyAcknowledgements policy={r} rows={acks} people={references.people} />
        <PolicyHistory id={r.id} />
        {!sample && staff && <a href={"/policies?policy=" + encodeURIComponent(r.id)}>Open in the policy lifecycle</a>}
        {sample && Number(r.version)===2 && <p>Version 1 was approved with {acks.filter(a=>a.policy===r.id && Number(a.version)===1).length} of 9 acknowledgements. Version 2 is awaiting review.</p>}
        {!sample && r["Review state"] === "Approved" && (
          <RowButton primary onClick={() =>
            void api("acknowledge", { id: r.id, version: r.version })
              .then(() => api<Row[]>("data/acknowledgements"))
              .then(list => {
                setAcks(list);
                setNotice("Acknowledgement saved.");
              })
              .catch(() => setError("Reload the current version."))
          }>Acknowledge this version</RowButton>
        )}
      </>
    )}
    <div className="record-fields grid gap-1">
      {(fields.length ? fields : ["Statement"]).map(
        (f) =>
          r[f] && (
            <p key={f} className="record-field">
              <b>{f.startsWith("Answer ") ? catalog?.questionnaire[Number(f.slice(7)) - 1] || f : f}</b>{" "}
              {references[f] ? (
                <a href={pageHref(referenceKinds[f]) + "#" + r[f]}>
                  {references[f].find((item) => item.id === r[f])?.title ||
                    "Missing record"}
                </a>
              ) : (
                r[f]
              )}
            </p>
          ),
      )}
    </div>
    {route === "risks" && (
      <RiskTreatment risk={r} actions={references.actions || []} approve={admin?()=>void action("risks/"+r.id+"/accept",{revision:r.revision},"Risk acceptance approved.",true):undefined}/>
    )}
    {route === "controls" && !lastTest(r) && r["Test result"] && r["Test result"] !== "Not run" &&
      <p>A result of {r["Test result"]} was entered without a test date. Run the linked check or select Record test to log a dated result.</p>}
  </>;
  const generic = ready && !login && visible(route) && fields.length > 0 && !listFirst.includes(route) && route !== "public";
  // Bulk edits go through /api/bulk/:kind, which locks every record and writes history.
  const bulkSet = (set: Record<string, string>) => async (ids: string[]) => {
    const revisions = route==="access" ? Object.fromEntries(rows.map(r=>[r.id,r.revision ?? null])) : undefined;
    await api("bulk/" + route, { ids, set, revisions });
    location.reload();
  };
  const bulkInput = (field: string): BulkAction["run"] => (ids, _clear, value) => bulkSet({ [field]: value })(ids);
  const bulkByRoute: Record<string, BulkAction[]> = {
    controls: [
      { label: "Assign owner", edit: "Owner", run: bulkInput("Owner") },
      { label: "Set test cadence", edit: "Cadence days", run: bulkInput("Cadence days") },
    ],
    actions: [
      { label: "Mark done", edit: "Done", run: bulkSet({ Status: "Done" }) },
      { label: "Assign owner", edit: "Owner", run: bulkInput("Owner") },
    ],
    access: [
      { label: "Approve access", edit: "Approved", run: bulkSet({ Decision: "Approved" }) },
      { label: "Reject access", edit: "Rejected", run: bulkSet({ Decision: "Rejected" }) },
    ],
  };
  const bulk = !sample && writable && bulkRoutes.includes(route) ? bulkByRoute[route] ?? [] : [];
  const Icon = moduleIcons[route] ?? ListChecks;
  const noun = nouns[route] ?? "record";
  const prerequisite = ["control-crosswalk", "evidence-mapping", "audits"].includes(route) && !references.Control?.length
    ? { label: "Open Controls", href: "/controls", message: "Add a control first so you can " + (route === "audits" ? "choose what to audit." : route === "evidence-mapping" ? "link evidence to it." : "link it to a requirement.") }
    : route === "evidence-mapping" && !references.Evidence?.length
      ? { label: "Open Evidence Vault", href: "/evidence-vault", message: "Save evidence in the vault before linking it to a control." }
      : null;
  const records = generic ? (
    <Surface as="section" aria-label={(navLabels[route] ?? pages[route]) + " records"} className="grid gap-3" data-list-first={route}>
      {["evidence-mapping","actions","audits","assets","integrations"].includes(route) &&
        <h2 className="!m-0 text-base font-semibold">{({ "evidence-mapping":"Evidence links",actions:"Remediation tasks",audits:"Audit engagements",assets:"Asset inventory",integrations:"Integration inventory" } as Record<string,string>)[route]}</h2>}
      <RecordTable rows={route === "actions" ? actionSort(rows, today) : rows} label={noun[0].toUpperCase() + noun.slice(1)}
        order={route === "controls" ? controlOrder(orderControl) : undefined}
        urlKey={route} exportName={exportNames[route]} savedViews
        selectable={bulk.length > 0} bulkActions={bulk}
        filters={route === "controls" && (rows.some(row => statusFor(row) === "Error") || new URLSearchParams(location.search).has("f.Outcome"))
          ? [{label:"Outcome", plural:"outcomes", values:r => [["Failed","Error"].includes(statusFor(r)) ? "Failed or in error" : "Other"]}]
          : route === "risks" ? [{label:"Review", plural:"review dates", values:r =>
          needsReviewDate(r, today) || risksToReview([r], today).length ? ["due"] :
          r.acceptance === "Approved" && Date.parse(r["Acceptance expiry"] || r["Review date"]) <= Date.now() + 30 * 86400000 ? ["expiring"] : ["current"]}, ...riskFilters] : route === "actions" ?
          [{label:"Work",plural:"work states",values:r => [openActions([r],today).open ? "Open" : "Closed"]}] : []}
        status={statusFor} columns={moduleColumns[route]} owner={!ownerless.includes(route)}
        due={dueFor} dueLabel={route in dueLabels ? dueLabels[route] : "Due date"}
        searchText={r => [route === "controls" ? r.key : "", subtitleFor(r), ...fields.map(f => r[f])].join(" ")}
        toolbar={route === "audits" && !sample && rows.length > 0 ? <RowButton onClick={() =>
          download("audits.csv", "text/csv", csvDocument([
            ["Title", ...fields],
            ...rows.map((r) => [r.title, ...fields.map((f) => r[f])]),
            [],
            ["Notice", DISCLAIMER],
          ]))}>Download audit CSV</RowButton> : undefined}
        empty={writable && prerequisite ? <EmptyState icon={Icon} message={prerequisite.message}
          action={prerequisite.label} onAction={() => location.assign(prerequisite.href)}/> :
          <EmptyState icon={Icon} message={writable ? emptyMessages[route] : subtitles[route] + " Ask your workspace administrator to add the first record."}
          action={writable && (route !== "access" || admin) ? createLabels[route] : undefined} onAction={() => setSheet({})}/>}
        renderTitle={r => <article id={r.id} className="record-title grid gap-1">
          <h3 className="!m-0 !text-sm !font-semibold">{r.title}</h3>
          {route === "controls" && <span className="text-xs text-muted-foreground">{[r.key, controlReadiness(orderControl(r))].filter(Boolean).join(" | ")}</span>}
          {subtitleFor(r) && <span className="line-clamp-1 text-xs text-muted-foreground">{subtitleFor(r)}</span>}
          {(r.practice || (sample && r.source === "replay")) && <span className="flex flex-wrap gap-1">
            {sample && r.source==="replay" && <StatusChip label="Recorded sample"/>}
            {r.practice && <StatusChip label="Practice only"/>}
          </span>}
        </article>}
        detail={recordDetail}
        actions={route === "risks" ? r => <>
          <RowButton onClick={() => openRiskDrawer(r.id)}>Details</RowButton>
          {writable && !r.closedAt && <RowButton onClick={() => setSheet(r)}>Edit</RowButton>}
        </> : writable ? r => (route === "audits" && r.closedAt) || (route === "access" && !r.canDecide) ? null : <RowButton onClick={() => setSheet(r)}>Edit</RowButton> : undefined}/>
    </Surface>
  ) : null;
  // The status breakdown sits under the list, and only once a chart has enough data to mean something.
  const chartField = ({controls:"Test result",access:"Decision",policies:"Review state","evidence-vault":"freshness"} as Record<string,string>)[route];
  const statusChart = ready && (sample || staff) && chartField && rows.length >= 5 ? (() => {
    const counts: Record<string, number> = Object.create(null);
    for (const row of rows) {
      const label = route === "evidence-vault" ? row.freshness || "Missing" : statusFor(row);
      counts[label] = (counts[label] || 0) + 1;
    }
    return <StatusBreakdown title={pages[route] + " by " + chartField.toLowerCase()} counts={counts}
      hrefFor={name => pageHref(route) + "?" + (archivedVault ? "archived=1&" : "") + "status=" + encodeURIComponent(name) + "#records"}/>;
  })() : null;
  const sheetNote = route === "risks" ? <p>Mitigate opens a remediation action. To accept a risk, enter an owner, rationale in Treatment and a review date. Saving changes resets approval.</p>
    : route === "trust" ? <p>Choose Public to submit a statement for publication review. Saving changes withdraws the previous version and requires new reader approvals.</p>
    : route === "evidence-mapping" ? <p>Add a file or written attestation in <a href="/evidence-vault">Evidence Vault</a> before sampling. Mapping a record without either seals a receipt for follow-up requests only.</p>
    : route === "audits" ? <p>Choose a control. Enter both period dates or leave both blank. Select a prior audit to compare results and reuse collection playbooks.</p>
    : route === "vendors" ? <p>Save a vendor to start a questionnaire. Review each answer and choose a decision to finish.</p>
    : undefined;
  const recordFields = (edit: Row) => ["title", ...fields].map((f) => {
    if (route === "audits" && f === "prior_audit_id") return <label key={f}>Prior audit
      <select name={f} defaultValue={edit[f] || ""}>
        <option value="">No prior audit</option>
        {allRows.filter(a => a.id !== edit.id).map(a => <option key={a.id} value={a.id}>{a.title}</option>)}
      </select>
    </label>;
    if (route === "access" && edit.id && (!admin || edit.roster) && ["Reviewer","Account","System"].includes(f))
      return <label key={f}>{f} {edit.roster ? "(imported)" : "(admin only)"}<input name={f} readOnly value={edit[f] || ""}/></label>;
    if (route === "vendors" && (f.startsWith("Answer ") || f === "Questionnaire status")) return null;
    if (f==="Public subprocessor" && !admin)
      return <input key={f} type="hidden" name={f} value={edit[f] || ""}/>;
    const base = ["Likelihood", "Impact"].includes(f)
      ? levels
      : ["Residual likelihood", "Residual impact"].includes(f)
        ? levels
        : f === "Audience"
          ? ["Private", "Public", "NDA approved"]
          : (fieldChoices[f] ?? null);
    const choices = base && optionalChoices.includes(f) ? ["", ...base] : base;
    const initial =
      edit[f] ??
      (f === "Questionnaire" && !edit.id && catalog ? catalog.questionnaire.join("\n") : undefined);
    return (
      <label key={f}>
        {f === "title" ? "Title" : f.startsWith("Answer ") ? catalog?.questionnaire[Number(f.slice(7)) - 1] || f : f}
        {references[f] ? (
          <select name={f} defaultValue={edit[f]} required={route !== "trust"}>
            <option value="">{referencePrompt[f] ?? "Select a record"}</option>
            {references[f].map((row) => (
              <option key={row.id} value={row.id}>
                {row.title}
              </option>
            ))}
          </select>
        ) : choices ? (
          <select name={f} defaultValue={edit[f]}>
            {choices.map((c) => (
              <option key={c} value={c}>
                {c || "Not set"}
              </option>
            ))}
          </select>
        ) : longText.includes(f) || f.startsWith("Answer ") ? (
          <textarea name={f} defaultValue={initial} />
        ) : (
          <input type={f.startsWith("Period ") || f==="Review date" || f==="Due date"?"date":"text"} name={f} required={f === "title"} defaultValue={initial} />
        )}
      </label>
    );
  });
  // Public Trust Center: a standalone guest page with no workspace navigation.
  if (route === "public" && !sample) return (
    <div className="guest-layout" data-guest-layout="">
      {staff && <div className="guest-bar">
        <a href="/trust">Back to workspace</a>
      </div>}
      <main className="guest-main" data-testid={ready ? "page-ready" : undefined} aria-busy={!ready && !error}>
        {!ready && !error && <LoadingSkeleton />}
        {error && <p role="alert">{error}{!ready && <> <button type="button" onClick={() => location.reload()}>Retry</button></>}</p>}
        {ready && <TrustPublic status={status} company={config?.company || undefined}
          documents={rows as unknown as React.ComponentProps<typeof TrustPublic>["documents"]} />}
      </main>
      <footer className="app-footer"><Appearance theme={theme}/><p>{LICENSE_NOTE}</p></footer>
    </div>
  );
  if (role === "auditor" && route === "auditor" && (!ready || reviewRefreshFailed)) return (
    <div className="auditor-layout">
      <main className="mx-auto grid w-full max-w-7xl justify-items-start gap-4 p-5">
        <h1 className="text-xl font-semibold">Auditor Portal</h1>
        {error || reviewRefreshFailed ? <>
          <p role="alert">{reviewRefreshFailed ? "Review saved. Reload to see the updated requests before continuing." : "Could not load your engagement. Reload or ask the audit lead to check your access."}</p>
          <button onClick={() => location.reload()}>Reload</button>
        </> : <p role="status">Loading your engagement and requests...</p>}
        <button onClick={signOut}>Sign out</button>
      </main>
    </div>
  );
  if (ready && role === "auditor" && route === "auditor") return (
    <div className="auditor-layout" data-testid="page-ready">
      {choicesForAudit.length > 1 && <div className="mx-auto w-full max-w-7xl px-3 pt-3 print:hidden">{switcher}</div>}
      <AuditorShell key={engagement?.id} audit={engagement || {id:"", title:"No assigned engagement"}} initialId={selectedEngagement}
        rows={rows} role="auditor" onReview={reviewRequest} onSignOut={signOut} />
      <div className="auditor-tools">
        {engagement?.id && <CollectionReceipts auditId={engagement.id}/>}
        <Appearance theme={theme}/>
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
      {footer}
    </div>
  );
  return (
    <EmailEnabled.Provider value={config?.emailConfigured}>
    <div className="review">
      <a className="skip-link" href="#workspace-content">Skip to main content</a>
      <aside className="sidebar" onKeyDown={event => {
        if (menuOpen && event.key === "Escape") {
          setMenuOpen(false);
          menuButton.current?.focus();
        }
      }}>
        <div className="brand">
          <strong className="brand-wordmark">
            <svg className="brand-mark" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
              <path d="M12 2.25 4.5 5.1v6.15c0 4.7 3.1 8.9 7.5 10.5 4.4-1.6 7.5-5.8 7.5-10.5V5.1L12 2.25Z" fill="currentColor"/>
              <path d="m8.6 12.1 2.4 2.4 4.6-4.7" fill="none" stroke="rgb(var(--primary-foreground))" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
            CISOKit
          </strong>
          <small>{sample ? "Sample workspace" : config?.company || "Self-Hosted"}</small>
        </div>
        <button type="button" className="workspace-menu" ref={menuButton} aria-controls="workspace-nav"
          aria-expanded={menuOpen} onClick={() => setMenuOpen(open => !open)}>
          {menuOpen ? "Close menu" : "Menu"}
        </button>
        <nav id="workspace-nav" data-open={menuOpen} aria-label="Workspace">
          {navSections.map(({ group: { label, id }, items }) => (
            <div key={id} className="nav-group" role="group" aria-labelledby={id} data-nav-group={id}>
              <span className="nav-heading" id={id}>{label}</span>
              {items.map(k => (
                <Fragment key={k}>
                  <a href={pageHref(k)}
                    aria-current={route === k || (k === trustNav && trustRoutes.includes(route)) ? "page" : undefined}>
                    {navLabels[k] ?? pages[k]}
                  </a>
                  {k === "vendors" && canDraft && !sample && <a href="/vendors#security-questionnaires">Questionnaires</a>}
                </Fragment>
              ))}
            </div>
          ))}
          <div className="sidebar-foot">
            <Appearance theme={theme}/>
          </div>
        </nav>
      </aside>
      <div className="shell">
        <header className="topbar">
          {search}
          <div className="topbar-end">
            {staff && !sample && <ActivityInbox />}
            {helpAvailable && <HelpPanel route={route} title={title} subtitle={subtitle} />}
            {sample ? <a href="/">Leave sample</a> : role ? (
              <AccountMenu role={role} company={config?.company} onSignOut={signOut} />
            ) : (
              !login && route !== "overview" && <a href="/">Sign in</a>
            )}
          </div>
        </header>
      <main id="workspace-content" tabIndex={-1} data-testid={ready ? "page-ready" : undefined} aria-busy={!ready && !error}>
        <Stack gap="lg">
          <RecordLinks ready={ready}/>
          {sample && <p data-sample="" className="sample-banner">Sample workspace. Read only. These examples stay separate from your own records. Choose Leave sample to return.</p>}
          {/* The sample Trust Center renders its own public heading. */}
          {!(ready && route === "public") && <div className="page-header">
            <div>
              <h1 data-page-header>{title}</h1>
              {subtitle && <p className="page-subtitle">{subtitle}
                {route === "vendors" && canDraft && <> Answer customers in <a href="/vendors#security-questionnaires">Security Questionnaires</a>.</>}
              </p>}
            </div>
            <div className="page-actions">
              {route === "access" && admin && ready && !login && (
                <button type="button" className="btn-secondary" onClick={() => setCampaign(true)}>Start a review campaign</button>
              )}
              {canCreate && !archivedVault && route !== "control-crosswalk" && !emptyOwnsCreate && (
                <button type="button" data-create="" className="inline-flex items-center gap-2" onClick={openCreate}>
                  <Plus size={16} aria-hidden="true"/>{createLabels[route]}
                </button>
              )}

            </div>
          </div>}
          {showTrustTabs && (
            <nav className="tabs" aria-label="Trust Center views">
              {trustTabs.map(([k, label]) => (
                <a key={k} href={pageHref(k)} aria-current={route === k ? "page" : undefined}>{label}</a>
              ))}
            </nav>
          )}
          {!ready && !error && <LoadingSkeleton />}
          {refreshing && <p role="status">Refreshing records...</p>}
          {ready && partial && <p role="alert">Some records could not be loaded. Reload before relying on totals or missing links.</p>}
          {friction==="sso" && <p role="alert">Sign-in test failed. Check the provider assignment, callback and group mapping.</p>}
          {notice && <p role="status">{notice}</p>}
          {problem && <ActionError problem={problem}/>}
          {error && <p role="alert">{error}{!ready && <> <button type="button" onClick={() => location.reload()}>Retry</button></>}</p>}
          {link && (
            <Surface>
              <h2>Invite link</h2>
              <p>This link is shown once. Send it to the invited person over a channel you trust.</p>
              <input readOnly aria-label="Invite link" value={link} />
              <button type="button" onClick={() => navigator.clipboard?.writeText(link)}>
                Copy link
              </button>
            </Surface>
          )}
          {ready &&
            (login ? (
              <Surface>
                {config?.sampleWorkspace && <p>Open <a href="/sample">Sample workspace</a> to explore fictional records without signing in.</p>}
                {config?.tourOnly ? <p>To save your own work, stop the tour and run cisokit-setup from the repository root.
                  {config.publicGuides && <> <a href="/help/self-hosting">Read the setup guide</a>.</>}</p> :
                <form onSubmit={submit}>
                  {config?.localLogin === false && !config.provider &&
                    <p>Sign-in is unavailable. Ask your administrator to check local login or single sign-on settings.</p>}
                  {config?.localLogin !== false && <><label>
                    Operator passphrase
                    <input
                      required
                      name="password"
                      type="password"
                      autoComplete="current-password"
                    />
                  </label>
                  <button>Sign in</button>
                  {config?.passwordReset && <a href="/reset-password">Forgot password?</a>}</>}
                  {config?.provider && (
                    <a href="/sso/start">Continue with {providers[config.provider]}</a>
                  )}
                </form>}
                <ul className="link-row !mt-4 text-sm" aria-label="Explore without signing in">
                  <li><a href="/public">Trust Center</a></li>
                  {config?.publicGuides && <><li><a href="/help">Guides</a></li><li><a href="/help/getting-started">Getting started</a></li></>}
                </ul>
              </Surface>
            ) : !known || !visible(route) ? (
              role === "guest" ? <a href="/trust">Open the Trust Center</a> : <a href={outsider ? "/auditor" : "/"}>{outsider ? "Open your Auditor Portal" : "Return to the overview"}</a>
            ) : route === "invite" ? (
              <p>Ask the person who invited you for a new link.</p>
            ) : (
              <>
                {sample && route==="sample" && <>
                  <h2>Explore a quarterly review</h2>
                  <p>Open Overview to start the tour. The records are fictional and checks use recorded results. Return here to restart the tour.</p>
                  <div className="sample-grid">{Object.values(sampleRoutes).map(k=><a key={k} href={pageHref(k)}>{pages[k]}</a>)}</div>
                </>}
                {sample && route==="audits" && config?.publicGuides && <a href="/help/audits-and-auditors">How auditors see a workspace</a>}
                {admin && !sample && route === "hosting" && <details open={!!config?.emailConfigured}>
                  <summary>Optional email settings</summary>
                  <EmailPanel operatorMailbox={!!config?.operatorMailbox}/>
                </details>}
                {route === "setup" && (
                  <OnboardingStepper className="setup-stepper" finishLabel="Check and finish" onFinish={finishSetup}
                    next={[{ label: "Review controls", href: "/controls" }, { label: "Open policies", href: "/policies" }]}
                    steps={[
                    { title: "Company", summary: config?.company || undefined, done: !!config?.company, content: <>
                      <p className="muted">Complete the steps to save your workspace. You can return later.</p>
                      <label>
                        Company name
                        <input required name="title" maxLength={200} defaultValue={config?.company ?? undefined} />
                      </label>
                    </> },
                    { title: "Sign-in", summary: providers[selected] || "Local operator", done: !!config?.setup && !config?.missing?.length, content: <>
                      <label>
                        Sign-in provider
                        <select
                          name="provider"
                          value={selected}
                          onChange={(e) => select(e.target.value)}
                        >
                          <option value="local">Local operator</option>
                          {Object.entries(providers).map(([k, v]) => (
                            <option value={k} key={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </label>
                      {!!config?.missing?.length && <p role="alert">Server configuration is incomplete: {config.missing.join(", ")}</p>}
                      {selected !== (config?.provider || "local") ? (
                        <div>
                          {selected !== "local" && <label>Protocol
                            <select name="protocol" aria-label="Protocol" value={protocol} onChange={event => setProtocol(event.target.value)}>
                              <option value="oidc">OIDC</option><option value="saml">SAML</option>
                            </select>
                          </label>}
                          {selected !== "local" && (
                            <p data-identity-settings>
                              Server settings for {providers[selected]} with {protocol.toUpperCase()}{" "}
                              ({selected === "google_workspace" ? "first sign-in provisioning" : "SCIM provisioning"}).{" "}
                              <code>{requiredConfig(selected, protocol, selected === "google_workspace").join(", ")}</code>
                              {selected === "google_workspace" && ". Set SSO_JIT to true for assigned accounts, or use a trusted SCIM bridge with first sign-in provisioning off."}
                            </p>
                          )}
                          Run scripts/configure.ps1 with -Provider {selected}
                          {selected !== "local" && " -Protocol " + protocol}{" "}
                          or use <code>source scripts/configure.sh {selected} {selected !== "local" && protocol}</code> in Bash. Restart the API. Test sign-in and deactivation before admitting staff. Keep client secrets and certificates in the server
                          secret store.
                          <p>{selected === "google_workspace" ? "Use assigned accounts or configure a SCIM bridge with SCIM_TOKEN_HASH and SCIM_SOURCE_CIDRS." :
                            selected !== "local" && "Enable SCIM for assigned people and groups. Allow only provider egress networks and test session revocation."}</p>
                        </div>
                      ) : config?.provider ? (
                        <>
                          <p>
                            Protocol {String(config.protocol).toUpperCase()}. Callback URL{" "}
                            <code>{config.callback}</code>
                            {config.scimBase && (
                              <>
                                . Directory sync base URL <code>{config.scimBase}</code>
                                {config.scim ? " The token hash and source networks are configured. Confirm provisioning and deactivation with a test user before admitting staff." : " Directory sync is off. Configure SCIM_TOKEN_HASH and SCIM_SOURCE_CIDRS to enable it."}
                              </>
                            )}
                            .
                          </p>
                          <p>Default role is {config.defaultRole}. Change group assignments in server configuration.</p>
                          {config.mapping ? (
                            <DataTable label="Group mapping" rows={Object.entries(config.mapping)} rowKey={r => r[0]} columns={[
                              { label: "Provider group", sortValue: r => r[0], render: r => r[0] },
                              { label: "Workspace role", facet: true, sortValue: r => r[1], render: r => r[1] },
                            ]}/>
                          ) : <p>Group mapping could not be read. The default role applies.</p>}
                          {identityCheck && <ul>
                            {config.protocol === "oidc" ? <>
                              <li>Discovery {identityCheck.discovery === "ok" ? "passed" : "failed"}</li>
                              <li>Signing keys found {identityCheck.signingKeys ?? 0}</li>
                            </> : <li>Certificate {identityCheck.valid ? "passed" : "failed"} {identityCheck.certificateExpires}</li>}
                            <li>Test sign-in opens a separate tab and keeps your current session.</li>
                          </ul>}
                          <button type="button" onClick={() => probe("identity")}>
                            Check identity settings
                          </button>
                          <a href="/sso/start?test=1" target="_blank" rel="noreferrer">
                            Test sign-in
                          </a>
                        </>
                      ) : (
                        <p>Local mode has one operator. Connect an identity provider to add your team.</p>
                      )}
                      <details>
                        <summary>Before admitting staff</summary>
                        <p>After a shell restart, reload protected settings and run the configuration check. Check the default role, confirm group mappings, test sign-in and verify that a deactivated account loses access.</p>
                        {Object.entries(providers).map(([key, name]) => (
                          <p key={key}><a href={"/help/identity#" + name.toLowerCase().replaceAll(" ", "-")}>{name}</a>
                            {" "}Use OIDC or SAML. Run <code>./scripts/configure.ps1 -Provider {key} -Protocol oidc</code> for OIDC.</p>
                        ))}
                        <button type="button" onClick={async () => {
                          try {
                            const next = await api<Config>("config");
                            setConfig(next);
                            select(next.provider || "local");
                          } catch { setError("Could not refresh identity settings."); }
                        }}>Check again</button>
                      </details>
                    </> },
                    { title: "Directory", summary: config?.scim ? "Directory sync configured" : "Directory sync off", done: !!config?.setup, content: <>
                      <p>{config?.scim ? "Directory sync is configured. Verify a test account can be provisioned and deactivated." : "Directory sync is off. Confirm who can sign in before inviting staff."}</p>
                      {config?.provider && <button type="button" onClick={runChecks}>Run directory checks now</button>}
                    </> },
                    { title: "Storage and keys", summary: config?.keyProvider ? "Key provider: " + config.keyProvider : undefined, done: !!config?.setup && !!config?.keyProvider, content: <>
                      <p>Key provider: {config?.keyProvider}</p>
                      <p>
                        CISOKit checks evidence storage, encryption keys and exports now. With an AWS
                        deployment it also reads bucket and key settings through the task role. Checks
                        only read settings.
                      </p>
                      <button type="button" onClick={() => probe("storage")}>
                        Check evidence storage
                      </button>
                    </> },
                    { title: "Cloud checks (optional)", summary: checks.length ? checks.length + " checks run" : "Optional", done: !!config?.setup, content: <>
                      <button type="button" onClick={runChecks}>
                        Run starter checks
                      </button>
                      {checks.length > 0 && <Checks checks={checks} />}
                    </> },
                    { title: "Starter program", summary: starterSelected ? "Essentials controls and draft policies" : "Skip starter records", done: !!config?.setup, content: <>
                      {config?.sampleWorkspace && <a href="/sample/overview" target="_blank" rel="noreferrer">Open the read-only sample in a new tab</a>}
                      <label>Policy approvals required
                        <select name="approvalCount" defaultValue={config?.approvalCount || "1"}><option>1</option><option>2</option></select>
                      </label>
                      <p className="muted">Two approvals require two different administrators. The operator counts once.</p>
                      <label>
                        <input type="checkbox" name="starter" checked={starterSelected} onChange={e => setStarterSelected(e.target.checked)} /> Add the Essentials set:
                        18 controls with test steps, mapped to 20 requirements, and 10 draft policies
                      </label>
                      <p>To start empty, clear Essentials and skip the framework picker. Loading frameworks adds controls immediately. Changing Setup later keeps existing records.</p>
                      {admin && !sample && <ManageFrameworks canLoad label="Pick frameworks to load" />}
                      <label><input type="checkbox" name="practice" disabled={!starterSelected} /> Include a practice audit with Essentials. Add a test auditor in Audit Manager to draw a sample.</label>
                      <label>Evidence for a new practice audit
                        <select name="practiceFormat" disabled={!starterSelected}>
                          <option value="attestation">Synthetic written attestation</option>
                          <option value="file">Sealed CSV with synthetic access decisions</option>
                        </select>
                      </label>
                    </> },
                    { title: "Admit staff", summary: "Check default role, groups, sign-in and deactivation", done: !!config?.setup, content: <>
                      <p>
                        {config?.scim
                          ? "Assign the CISOKit app in your identity provider. Directory sync adds people and removes them when they leave."
                          : config?.provider
                            ? "Assign the app to a test account first. Check first sign-in access before adding your team."
                            : "Auditors and Trust Center readers get invite links from Audit Manager and Trust Center requests."}
                      </p>
                      {selected === "google_workspace" && <p>The optional directory reader checks for suspended or missing accounts every 15 minutes. Use a provisioning bridge for immediate sign out.</p>}
                      {selected === "okta" && <p>Optional directory checks use a separate read-only connection. Sign-in alone does not check factor enrollment.</p>}
                      <p>Before admitting staff, confirm the default role, provider groups, one test sign-in and one deactivation.</p>
                    </> },
                    { title: "Finish", blocked: !!config?.missing?.length || selected !== (config?.provider || "local"), content: <>
                      <p>Check and finish saves your settings{starterSelected ? " and adds missing Essentials controls and draft policies" : " without adding starter records"}.</p>
                      {(!!config?.missing?.length || selected !== (config?.provider || "local")) &&
                        <p role="alert">Finish the sign-in step first: apply the provider settings on the server and restart the API.</p>}
                    </> },
                  ]} />
                )}
                {admin && !sample && route === "setup" && <details open={!!config?.emailConfigured}><summary>Optional email settings</summary>
                  <EmailPanel operatorMailbox={!!config?.operatorMailbox}/>
                </details>}
                {route === "overview" && workspaceReady && (
                  <Surface as="section" aria-labelledby="workspace-ready-title" className="workspace-ready" data-workspace-ready="">
                    <h2 id="workspace-ready-title">Your workspace is ready</h2>
                    <ul className="workspace-ready-stats">
                      <li><a href="/controls"><strong>{ownedControls?.length ?? attention.controls?.length ?? "Unknown"}</strong> controls</a></li>
                      <li><a href="/policies?status=Draft"><strong>{policyRows?.filter(r => (r["Review state"] || "Draft") === "Draft").length ?? "Unknown"}</strong> draft policies</a></li>
                      {readyFrameworks !== undefined && <li><a href="/control-crosswalk"><strong>{readyFrameworks}</strong> frameworks mapped</a></li>}
                    </ul>

                    <button type="button" onClick={() => {
                      try { sessionStorage.removeItem(readyKey); } catch { /* Nothing to clear. */ }
                      setWorkspaceReady(false);
                    }}>Dismiss</button>
                  </Surface>
                )}
                {/* Setup has its own stepper, so the setup checklist only appears on the Overview. */}
                {/* Compact, dismissible onboarding while no framework is loaded. Hidden setup comes back from the Overview toolbar. */}
                {route === "overview" && !sample && admin && !activePacks && !onboardingHidden && (
                  <div className="overview-onboarding" data-overview-onboarding="">
                    <LoadedFrameworkReadiness canLoad={admin} enabled={frameworkEnabled} crosswalk={pageHref("control-crosswalk")} />
                    <button type="button" className="overview-onboarding-dismiss" onClick={() => setOnboarding(true)}
                      aria-label="Hide framework setup" title="Hide framework setup">
                      <X size={16} aria-hidden="true" />
                    </button>
                  </div>
                )}
                {route === "overview" && sample && !activePacks && (
                  <p role="status">{frameworkError ? "Sample framework data could not be loaded. Reload to retry." : "Loading sample frameworks..."}</p>
                )}
                {route === "overview" && (!sample || activePacks) && (
                  <Overview canDraft={canDraft} loadedFrameworks={activePacks} sample={sample} admin={admin} staff={staff} company={config?.company}
                    setupDone={!!config?.setup} summary={summary} lists={sample ? attention : dashboardLists(attention, today)}
                    checks={checks.length ? checks : snapshotChecks} available={available} snapshot={snapshot && !sample ? { ...snapshot, title: summarizeChecks(snapshotChecks).title } : snapshot}
                    trend={trend} steps={workspaceSteps} href={pageHref} today={today}
                    onboarding={!sample && admin && !activePacks && onboardingHidden ? { label: "Show framework setup", show: () => setOnboarding(false) } : undefined} />
                )}
                {!sample && canDraft && route === "overview" && <AIAdvice/>}
                {!sample && !archivedVault && canDraft && route === "evidence-vault" && <AIAdvice controls={references.Control || []}/>}
                {route === "board-reports" && staff && !sample && <BoardReports />}
                {route === "policy-monitoring" && staff && !sample && <PolicyMonitoring admin={admin} writable={canDraft} />}
                {route === "tabletop" && staff && !sample && <TabletopHub />}
                {route === "owner-evidence" && staff && !sample && <OwnerEvidence />}
                {route === "my-items" && <MyItems email={config?.email} people={myLists.people} lists={myLists} today={today} href={pageHref} />}
                {/* One playbook drawer serves every page that links to a control. Rows open it on Controls only. */}
                {(staff || sample) && playbookRoutes.includes(route) && <ControlPlaybookHost packs={activePacks} frameworkNames={sample || frameworkData?.loadedFrameworks.length ? frameworkNames : undefined} rowClicks={route === "controls"} />}
                {route === "system" && (
                  <>
                    {admin && <><Surface><InstancePosture /></Surface><Surface><InstanceLogs /></Surface></>}
                    <Surface>
                      <h2>Storage and keys</h2>
                      <p>
                        Wrapping key provider: {config?.keyProvider}. Active data key version{" "}
                        {config?.keyVersion}, created {day(config?.keyCreated)}.
                      </p>
                      <p>Rotate data keys at least once a year with the key maintenance steps in the runbook.</p>
                      <button onClick={() => probe("storage")}>Check evidence storage</button>
                    </Surface>
                    <Surface>
                      <h2>Automated checks</h2>
                      <p>The worker runs these every minute. Results update linked controls.</p>
                      <button onClick={runChecks}>Run checks now</button>
                      {admin && !sample && <ConnectorReviews checks={checks}/>}
                      <Checks checks={(checks.length ? checks : snapshotChecks).filter(c=>c.collector!=="instance")} />
                      <h2>Platform health</h2>
                      <Checks checks={(checks.length ? checks : snapshotChecks).filter(c=>c.collector==="instance")} />
                    </Surface>
                    <Surface>
                      <h2>Backups and upgrades</h2>
                      <p>
                        Last encrypted export: {day(config?.lastExport)}. Release {config?.version}.
                        Before upgrading, save an encrypted export and test recovery on an isolated
                        instance.
                      </p>
                      {admin && <>
                      <a href="/system#export" data-migrate="">Encrypted backup</a>
                      <a href="#cloud-migration">Move to CISOKit Cloud</a>
                      <ExportForm onSubmit={exportInstance} />
                      <ArchiveCheck />
                      <CloudExport saveFile={saveFile} />
                      <Portability saveFile={saveFile} onChange={() => window.dispatchEvent(new Event(RECORDS_CHANGED_EVENT))} /></>}
                    </Surface>
                  </>
                )}
                {route === "control-crosswalk" && writable && !sample && <Libraries admin={admin} state={frameworkData}/>}
                {route === "control-crosswalk" && <FrameworkCrosswalk canLoad={admin && !sample} enabled={frameworkEnabled} />}
                {route === "control-crosswalk" && <CoverageTable frameworkNames={sample || activePacks ? frameworkNames : undefined} rows={summary?.rows || []}>
                  <section aria-labelledby="control-links-title" className="grid gap-3 border-t border-border pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="grid gap-0.5">
                        <h3 id="control-links-title" className="!m-0">Control links</h3>
                        <p className="!m-0 text-sm text-muted-foreground">Each link counts one control toward one requirement.</p>
                      </div>
                      {canCreate && !emptyOwnsCreate && <RowButton primary onClick={() => setSheet({})}>Link a control</RowButton>}
                    </div>
                    {records}
                  </section>
                </CoverageTable>}
                {route === "help" && <Guides />}
                {(route==="system" || location.pathname==="/help") && <a href="/hosting">Hosting and support</a>}
                {route === "hosting" && admin && !sample && <AIAdvice settings/>}
                {route === "hosting" && admin && !sample && <AISettings/>}
                {route === "hosting" && admin && !sample && <CustomerKeys/>}
                {route === "hosting" && (
                  <Surface as="section" aria-labelledby="hosting-compare-title" className="grid gap-4" data-hosting-compare="">
                    <div className="grid gap-1">
                      <h2 id="hosting-compare-title" className="!m-0">Who runs each service?</h2>

                    </div>
                    <div className="overflow-x-auto rounded-xl border border-border bg-card">
                    <table className="record-table hosting-table w-full border-separate border-spacing-0 text-left text-sm">
                      <thead className="bg-surface text-xs uppercase tracking-wide text-muted-foreground">
                        <tr>
                          <th scope="col">Service</th>
                          <th scope="col">CISOKit Self-Hosted</th>
                          <th scope="col">CISOKit Cloud</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[
                          ["Backups", "You schedule them. This instance creates encrypted exports on demand.", "Confirm retention and recovery points."],
                          ["Restore testing", "You run the restore drill in the runbook.", "Confirm the drill schedule."],
                          ["Upgrades", "You apply new images using the upgrade guide.", "Agree on a maintenance window."],
                          ["Sign-in", "You maintain the provider app, certificates and directory token.", "Confirm provider support and who monitors expiry."],
                          ["Keys", "Local key file or your own cloud key service.", "Confirm key ownership and rotation."],
                          ["Monitoring", "Health endpoint and your own alerting.", "Confirm alerts and incident coverage."],
                          ["Support", "Docs and issue tracker. No support, uptime or response-time commitment.", "Support with a response time in your agreement."],
                          ["Data location", "Wherever you deploy it.", "Confirm available regions before migration."],
                          ["Leaving", "Administrators can create an encrypted export on demand, within this release's size and rate limits.", "Confirm export options and deletion timelines."],
                        ].map(([k, self, cloud]) => (
                          <tr key={k} id={({Backups:"backups", Keys:"keys", "Sign-in":"sso", Upgrades:"upgrade",
                            Monitoring:"health", Support:"support", Leaving:admin ? "leaving" : "export"} as Record<string,string>)[k]}>
                            <th scope="row">{k}</th>
                            <td>{self}</td>
                            <td>{cloud}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </div>
                    <ul className="link-row text-sm" aria-label="Migration guides">
                      {admin && <li><a href="/system#cloud-migration">Move to CISOKit Cloud in three steps</a></li>}
                      <li><a href="/help/managed-hosting">Review the archive format and migration checks</a></li>
                      <li><a href="/help/archive-format">Archive format CSK1</a></li>
                    </ul>
                    {admin && (
                      <div className="grid gap-2 border-t border-border pt-4">
                        <h3 className="!m-0">Encrypted migration file</h3>
                        <ExportForm onSubmit={exportInstance} />
                      </div>
                    )}
                  </Surface>
                )}
                {route === "risks" && (
                  <RiskRegister rows={rows} actions={references.actions} controls={references.controls}
                    controlsBase={pageHref("controls")} history={!sample} href={id => pageHref("risks") + "#" + id}
                    evidence={references["evidence-vault"]} writable={writable && !sample} admin={admin && !sample}>{records}</RiskRegister>
                )}
                {route === "access" && admin && !sample && <EmailBatch access/>}
                {route === "access" && !sample && <AccessReview admin={admin} rows={rows as unknown as AccessEntry[]} refresh={async () => setRows(await api<Row[]>("data/access"))}/>}
                {route === "access" && admin && campaign && <Access onSave={async data => {
                  const system = String(data.get("System") || "").trim();
                  if (!system) throw new FormValidationError("Enter the system to review.");
                  const {created} = await api<{created:number}>("access/campaign", {System:system});
                  setNotice(created ? `${created} review entries created. Assign reviewers and record each decision.` :
                    "No new entries. Check active email addresses in People and pending reviews for this system.");
                  try { setRows(await api<Row[]>("data/access")); }
                  catch { setNotice("Campaign saved. Reload to see the review entries."); }
                }} onClose={() => setCampaign(false)}/>}
                {route==="trust" && config?.ndaRequired && <Surface>
                  <GuestAgreement company={config.company} />
                  <button onClick={()=>action("trust/acknowledge",{version:GUEST_AGREEMENT_VERSION},"Agreement recorded.",true)}>I agree to the confidentiality terms</button>
                </Surface>}
                {/* Only the sample Trust Center renders inside the shell. The live page uses the guest layout. */}
                {route === "public" && (
                  <TrustPublic status={status} documents={rows as unknown as React.ComponentProps<typeof TrustPublic>["documents"]} />
                )}
                {route === "evidence-vault" && (
                  <EvidenceVault archived={archivedVault} downloadable={staff && !sample} rows={rows} controls={references.Control || []} versions={references["evidence-versions"] || []}
                    audits={references.audits || []} crosswalk={references["control-crosswalk"] || []}
                    mappings={references["evidence-mapping"] || []} writable={writable}
                    createOpen={creating} onCreateOpenChange={setCreating} />
                )}
                {route === "trust-requests" && admin && <a href="/trust#signed-documents">Review signed NDA documents</a>}
                {route === "trust-requests" && (admin ? (
                  <TrustInbox action={action} onCreate={data => saveRecord(route, data)} requests={rows}
                    createOpen={creating} onCreateOpenChange={setCreating}
                    statements={references.trust || []} rules={references.rules || []} invites={invites.filter(i => i.role === "guest")}
                    events={references.events || []} />
                ) : (
                  <Surface>
                    <h2>Access requests</h2>
                    <RecordTable rows={rows} label="Requester" status={r => r.Status || "Pending review"}
                      filters={[{label:"Queue",plural:"requests",values:r => [!r.Status || ["Pending","New","Preapproved"].includes(r.Status) ? "waiting" : "decided"]}]}
                      searchText={r => [r.Email, r.Reason].join(" ")}
                      empty={<p role="status">No access requests yet. Requests from the public Trust Center appear here.</p>}
                      renderTitle={r => <><span className="font-medium">{r.title}</span><br />{r.Email}</>} />
                  </Surface>
                ))}
                {route === "trust" && admin && !sample && <><PublicationPanel /><InsurerLinks /></>}
                {route === "trust" && staff && !sample && <SignedDocuments requests={references["trust-requests"] || []} files={references["evidence-vault"] || []} admin={admin}/>}
                {route === "trust" && !sample && (admin || role === "editor") && <QuestionnaireLink/>}
                {route === "vendors" && writable && !sample && <SecurityQuestionnaires/>}
                {switcher}
                {route === "auditor" && (
                  <Surface as="section" aria-label="Auditor Portal records" className="grid gap-3" data-auditor-portal="" data-list-first="auditor">
                    {admin && !sample && engagement && !engagement.closed &&
                      <BulkPbc key={engagement.id} audit={engagement} refresh={async () => setRows(await api<Row[]>("data/auditor"))} />}
                    {admin && !engagement ? <EmptyState icon={ClipboardCheck}
                      message="Create an audit and assign its auditor before requesting evidence."
                      action="Open Audit Manager" onAction={() => location.assign("/audits")}/> :
                    <AuditorRequestList key={engagement?.id} rows={rows} role={role || undefined} onReview={sample ? undefined : reviewRequest}
                      auditTitles={engagement ? {[engagement.id]:engagement.title} : {}}
                      onRespond={staff && !sample ? respond : undefined}
                      fileHref={r => r.objectId || r.file ? "/api/auditor/" + encodeURIComponent(String(r.id)) + "/file" : undefined}
                      receiptHref={r => r.objectId || r.file ? "/api/auditor/" + encodeURIComponent(String(r.id)) + "/file" : undefined}
                      onCreate={admin && !engagement?.closed ? data => saveRecord(route, data) : undefined}
                      createOpen={creating} onCreateOpenChange={setCreating} />}
                    <div className="flex justify-end border-t border-border pt-3">
                      <button type="button" className="btn-secondary !w-auto !rounded-md !border !border-border !bg-card !px-3 !py-1.5 !text-sm !font-semibold !text-foreground" onClick={() => window.print()}>Print report</button>
                    </div>
                  </Surface>
                )}
                {admin && !sample && (route === "controls" || route === "evidence-vault") &&
                  <a href="/system#connector-reviews">Review connector evidence</a>}
                {route === "people" && admin && !sample && <IdentityAdmin/>}
                {route === "controls" && !sample && <AssignedRuns controls={rows} tests={references["control-tests"] || []} files={references["evidence-vault"] || []} writable={writable}/>}
                {route === "controls" && <ControlsFrameworkBar canLoad={admin && !sample} enabled={frameworkEnabled} total={rows.length} />}
                {route === "policies" && staff && !sample && <PolicyWorkspace role={role} onChanged={() => {
                  void api<Row[]>("data/policies").then(setRows).catch(() => undefined);
                  void api<Row[]>("data/acknowledgements").then(setAcks).catch(() => undefined);
                }}/>}
                {route === "vendors" && staff && !sample && <ReassessmentQueue vendors={rows} writable={writable}/>}
                {route === "vendors" && staff && !sample && <VendorPortfolio/>}
                {records && !["risks", "control-crosswalk"].includes(route) && records}
                {route === "audits" && !sample && admin && invites.some(i => i.role === "auditor" && (!engagement || i.audit === engagement.id)) && (
                  <Surface as="section" aria-label="Issued invitations">
                    <h2>Issued invitations</h2>
                    <Invitations rows={invites.filter(i => i.role === "auditor" && (!engagement || i.audit === engagement.id))}
                      audit={id => rows.find(row => row.id === id)?.title || "Earlier audit"}
                      revoke={async id => { await api("invite/" + id + "/revoke", {}); location.reload(); }}/>
                  </Surface>
                )}
                {statusChart}
                {sheet && fields.length > 0 && route === "risks" && (
                  <RiskFormDialog risk={sheet} risks={rows} controls={references.controls || []} evidence={references["evidence-vault"] || []}
                    onClose={() => setSheet(null)} onSave={saveSheet}/>
                )}
                {sheet && fields.length > 0 && route !== "risks" && (
                  <RecordSheet title={sheet.id ? "Edit " + (nouns[route] ?? "record") : createLabels[route] ?? "New " + (nouns[route] ?? "record")}
                    onClose={() => setSheet(null)} onSave={saveSheet} description={sheetNote}>
                    {recordFields(sheet)}
                  </RecordSheet>
                )}
                {!sample && friction && config && <HostingPrompt route={route} config={config} friction={friction} online={online}>
                  {route === "help" && !["support","sso"].includes(friction) && (admin
                    ? <ExportForm onSubmit={exportInstance} />
                    : <p>Ask an administrator to create an encrypted export.</p>)}
                </HostingPrompt>}
              </>
            ))}
        </Stack>
      </main>
        {footer}
      </div>
    </div>
    </EmailEnabled.Provider>
  );
}
const reportedErrors = new Map<string, number>();
let reportCount = 0;
function reportClientError(message: string, stack = "") {
  const now = Date.now();
  if (reportCount >= 5 || now - (reportedErrors.get(message) || 0) < 60000) return;
  reportedErrors.set(message, now); reportCount++;
  void fetch("/api/client-errors", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: message.slice(0, 500), stack: stack.slice(0, 1000), route: location.pathname, requestId: lastRequestId }) }).catch(() => {});
}
const theme = createTheme(window);
const root = createRoot(document.getElementById("root")!);
if (route === "supplier-response") {
  let revision = 0;
  const respond = () => {
    const token = location.hash.slice(1);
    history.replaceState(null, "", "/supplier-response");
    root.render(<SupplierResponse key={++revision} token={token}/>);
  };
  window.addEventListener("hashchange", respond);
  respond();
} else if (route === "insurer-readiness") {
  let revision = 0;
  const openReport = () => {
    const token = location.hash.slice(1);
    history.replaceState(null, "", "/insurer-readiness");
    root.render(<InsurerReport key={++revision} token={token} />);
  };
  window.addEventListener("hashchange", openReport);
  openReport();
} else if (route === "reset-password") {
  let revision = 0;
  const openReset = () => {
    const token = location.hash.slice(1);
    history.replaceState(null,"","/reset-password");
    root.render(<ResetPassword key={++revision} token={token}/>);
  };
  window.addEventListener("hashchange",openReset);
  openReset();
} else root.render(<><KeyLockedBanner /><App /></>);
