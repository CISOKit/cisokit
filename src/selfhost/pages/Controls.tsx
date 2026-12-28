// Ported from Controls
import { useEffect, useState, useSyncExternalStore } from "react";
import { ClipboardCheck, FileUp, ListChecks } from "lucide-react";
import type { LoadedFramework } from "../components/framework-state";
import { coverage, frameworkExamples } from "../../../selfhost/coverage.mjs";
import Surface from "@/components/primitives/Surface";
import { formatDateTime, formatDay } from "@/lib/format";
import { controlGaps } from "@/lib/control-gaps";
import { resolvePlaybook } from "@/lib/control-playbooks/resolver";
import { Drawer, useDrawerParam, writeDrawerParam } from "@/components/ui/drawer";
import { ControlPlaybookDrawer, healthTone, type PlaybookClient, type PlaybookProgress, type TimelineData } from "@/components/controls/ControlPlaybookDrawer";
import { ControlInfoPopover } from "@/components/controls/ControlInfoPopover";
import { ui } from "@/components/controls/ManualTestForm";
import { OverlapBadge } from "./Crosswalk";
import { StatusChip } from "../components/StatusChip";
import { api, RequestError, sample } from "../api";
type Row = Record<string,string>;
type Panel = "test" | "evidence" | "task" | null;

/* Opening the playbook: rows, buttons and deep links all go through one event. */
const OPEN_EVENT = "cisokit:control-playbook";
export function openControlPlaybook(id: string, panel: Panel = null) {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { id, panel } }));
}
/** Fired when the drawer closes after a change, so the page refreshes its lists in place. */
export const RECORDS_CHANGED_EVENT = "cisokit:records-changed";

/* The signed in role, shared between the drawer host and each row detail. */
let currentRole: string | null | undefined;
const roleListeners = new Set<() => void>();
const roleStore = {
  set(role: string | null) { currentRole = role; roleListeners.forEach(fn => fn()); },
  subscribe(fn: () => void) { roleListeners.add(fn); return () => { roleListeners.delete(fn); }; },
  get: () => currentRole,
};
const canWriteRole = (role: string | null | undefined) => !sample && (role === "admin" || role === "editor");

const frameworksFor = (requirements: string[]) => {
  const linked = new Set(requirements);
  return [...new Set(frameworkExamples.filter(e => linked.has(e.requirement)).map(e => e.library))];
};

export function Controls({control,data,approve,frameworkCount}:{frameworkCount?:number;control:Row;data:Record<string,Row[]>;approve?: (body:unknown)=>void}) {
  const role = useSyncExternalStore(roleStore.subscribe, roleStore.get, () => undefined);
  const linked = (kind:string)=>(data[kind]||[]).filter(r=>r.Control===control.id);
  const ids = new Set(linked("evidence-mapping").map(m=>m.Evidence));
  const files = (data["evidence-vault"]||[]).filter(f=>ids.has(f.id)||f.Control===control.id);
  const requirements = new Set(linked("control-crosswalk").map(m=>m.Requirement));
  const examples = frameworkCount !== undefined ? [] : frameworkExamples.filter(e=>requirements.has(e.requirement));
  const tests = (data["control-tests"]||[]).filter(t=>t.control===control.id).slice(0,10);
  const assessment = coverage({ controls: [control], tests: data["control-tests"], evidence: files,
    mapping: linked("evidence-mapping"), exceptions: linked("exceptions") }).controls[0];
  const { playbook } = resolvePlaybook({ key: control.key, check: control.check, title: control.title,
    procedure: control["Test procedure"], requirements: [...requirements] });
  const report = controlGaps({ control, tests: data["control-tests"], evidence: data["evidence-vault"],
    mappings: data["evidence-mapping"], suggestedCadenceDays: playbook.cadenceDays });
  const health = !assessment.ready && report.health === "Healthy" ? "Attention" : report.health;
  const subject = { key: control.key, check: control.check, title: control.title, requirements: [...requirements] };
  const summary = report.gaps.length
    ? report.gaps.length + (report.gaps.length === 1 ? " thing" : " things") + " to fix: " +
      report.gaps.slice(0, 2).map(g => g.title.toLowerCase()).join(", ") + (report.gaps.length > 2 ? ", and more" : "")
    : !assessment.ready ? assessment.reason : "Nothing missing. " + (report.nextDue ? "Next test due " + formatDay(report.nextDue) + "." : "Keep testing on schedule.");
  return <>
    <div data-control-gaps={health} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-card px-3 py-2.5">
      <button type="button" className="compliance-action flex min-w-0 flex-1 basis-64 flex-wrap items-center gap-2 text-left"
        onClick={() => openControlPlaybook(control.id)} aria-haspopup="dialog">
        {frameworkCount !== undefined && <OverlapBadge count={frameworkCount} />}
        <StatusChip inline label={health} tone={healthTone[health]}/>
        <span className="min-w-0 flex-1 basis-48 text-sm text-muted-foreground">{summary}</span>
      </button>
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        {playbook.label}
        <ControlInfoPopover subject={subject} title={control.title} onOpenPlaybook={() => openControlPlaybook(control.id)}/>
      </span>
      <span className="flex flex-wrap gap-2">
        <button type="button" onClick={() => openControlPlaybook(control.id)} className={ui.primary}>
          <ListChecks size={15} aria-hidden="true"/>Open playbook
        </button>
        {canWriteRole(role) && <>
          <button type="button" onClick={() => openControlPlaybook(control.id, "test")} className={ui.secondary}>
            <ClipboardCheck size={15} aria-hidden="true"/>Record test
          </button>
          <button type="button" onClick={() => openControlPlaybook(control.id, "evidence")} className={ui.secondary}>
            <FileUp size={15} aria-hidden="true"/>Upload evidence
          </button>
        </>}
      </span>
    </div>
    <details open className="grid gap-2"><summary className="cursor-pointer text-sm font-semibold">Control details</summary><Surface>
    <h4>Control effectiveness</h4>
    <button type="button" className="compliance-action text-left" onClick={() => openControlPlaybook(control.id)}>{assessment.tested ? "Tested within cadence" : "No current pass or fail"} &middot; {assessment.ready
      ? "Verified with current evidence" : "Unverified (" + assessment.reason + ")"}</button>
    <h4>Recent tests</h4>
    {!tests.length && <p>No test history yet.</p>}
    {tests.map(t=>!sample && t.source === "assigned" ?
      <p key={t.id}><a href={"#run-"+encodeURIComponent(t.id)}>{t.status} | {t.Owner} | Due {t.dueDate}</a></p> :
      <p key={t.id}>{[t.recordedAt ? "Recorded "+formatDateTime(t.recordedAt) : formatDateTime(t.at, t.at), t.result, t.detail].filter(Boolean).join(" · ")}</p>)}
    <h4>Evidence and requirements</h4>
    {!files.length && <p>No evidence linked to this control.</p>}
    {files.map(f=><p key={f.id}><a aria-label={f.title} href={(sample ? "/sample/evidence#" : "/evidence-vault#")+encodeURIComponent(f.id)}>{f.title} {f.freshness}</a></p>)}
    {linked("control-crosswalk").map(m=><p key={m.id}>{m.Requirement}</p>)}
    {examples.length>0 && <details><summary>Illustrative library links</summary>
      {examples.map((e,i)=><p key={i}>{[e.library, e.ref, e.requirement].join(" · ")}</p>)}
    </details>}
    {(approve || linked("exceptions").length>0) && <><h4>Exceptions</h4>
      {linked("exceptions").map(e=><p key={e.id}>{[e.State==="Revoked"?"Revoked":(e.expires_at?Date.parse(e.expires_at):Date.parse(e.Expires)+86400000)<=Date.now()?"Expired":e.State, e.expires_at || e.Expires, e.Reason].join(" · ")}</p>)}
      {approve && <form onSubmit={event=>{
        event.preventDefault();
        approve({...Object.fromEntries(new FormData(event.currentTarget)),Control:control.id,State:"Approved"});
      }}>
        <label>Reason<input required name="Reason" maxLength={2000}/></label>
        <label>Compensating controls<input required name="compensating_controls" maxLength={2000}/></label>
        <label>Expires at end of UTC day<input required type="date" name="Expires" max={new Date(Date.now()+364*86400000).toISOString().slice(0,10)} min={new Date().toISOString().slice(0,10)}/></label>
        <button className="!w-fit !rounded-md !border !border-primary !bg-primary !px-3 !py-1.5 !text-sm !font-semibold !text-primary-foreground">Approve exception</button>
      </form>}</>}
  </Surface></details>
  </>;
}

/* -------------------------------------------------------------------------- */
/* Playbook drawer host: row clicks, ?control=<id> and #control=<id>.         */
/* -------------------------------------------------------------------------- */

const client: PlaybookClient = {
  recordTest: (id, body) => api<{ id: string; at: string }>("controls/" + encodeURIComponent(id) + "/test", body),
  createTask: body => api<{ id: string; duplicate: boolean }>("actions/from-gap", body),
  uploadEvidence: body => api<{ id: string }>("data/evidence-vault", body),
  updateControl: (id, set) => api<{ updated: number }>("bulk/controls", { ids: [id], set }),
  timeline: id => api<TimelineData>("controls/" + encodeURIComponent(id) + "/timeline"),
  progress: id => api<PlaybookProgress>("controls/" + encodeURIComponent(id) + "/playbook-progress"),
  tickStep: async (id, step, done) => {
    if (sample) throw new RequestError(405);
    const response = await fetch("/api/controls/" + encodeURIComponent(id) + "/playbook-progress", {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ step, done }),
    });
    if (!response.ok) throw new RequestError(response.status);
    return response.json() as Promise<PlaybookProgress>;
  },
};
const kinds = ["controls", "control-tests", "evidence-vault", "evidence-mapping", "control-crosswalk", "policies", "actions"];
// Clicks on these never open the drawer, so links, buttons, forms and the expanded detail keep working.
const interactive = "a, button, input, select, textarea, label, summary, details, form, [role=button], [role=checkbox], .record-detail";
const hashControl = (hash: string) => new URLSearchParams(hash.replace(/^#/, "")).get("control") || null;

/** The control a link points at, for /controls?control=<id> and /controls#control=<id> links. */
export function linkedControl(href: string, origin = "http://localhost"): string | null {
  try {
    const url = new URL(href, origin);
    if (url.origin !== new URL(origin).origin || !/^\/(?:sample\/)?controls\/?$/.test(url.pathname)) return null;
    return url.searchParams.get("control") || hashControl(url.hash);
  } catch {
    return null;
  }
}

/**
 * Hosts the Control Compliance Playbook drawer. Overview, Crosswalk and My open items
 * open it in place from any control link. Controls also opens it from a row click.
 */
export function ControlPlaybookHost({ rowClicks = true, frameworkNames, packs }: { packs?: LoadedFramework[]; rowClicks?: boolean; frameworkNames?: Map<string, string[]> }) {
  const [id, show, hide] = useDrawerParam("control");
  const [panel, setPanel] = useState<Panel>(null);
  const [role, setRole] = useState<string | null | undefined>(undefined);
  const [records, setRecords] = useState<Record<string, Row[]> | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const [dirty, setDirty] = useState(false);
  const open = !!id;

  useEffect(() => {
    api<{ role?: string | null }>("config")
      .then(c => { setRole(c.role ?? null); roleStore.set(c.role ?? null); })
      .catch(() => { setRole(null); roleStore.set(null); });
  }, []);

  // #control=<id> becomes ?control=<id>, so Back and sharing behave like any drawer link.
  useEffect(() => {
    const fromHash = () => {
      const target = hashControl(location.hash);
      if (!target) return;
      history.replaceState(history.state, "", writeDrawerParam(location.origin + location.pathname + location.search, "control", target));
      window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);

  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string; panel?: Panel }>).detail;
      if (!detail?.id) return;
      setPanel(detail.panel ?? null);
      if (detail.id !== new URLSearchParams(location.search).get("control")) show(detail.id);
    };
    // Any click on a control row opens its playbook, except on the row's own controls.
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      // A link to a control playbook opens the drawer here instead of leaving the page.
      const anchor = target?.closest<HTMLAnchorElement>("a[href]");
      if (anchor) {
        const linked = !anchor.target && !anchor.hasAttribute("download") && linkedControl(anchor.href, location.origin);
        if (linked) {
          event.preventDefault();
          openControlPlaybook(linked);
        }
        return;
      }
      if (!rowClicks) return;
      const body = target?.closest<HTMLElement>("[data-record-list] tbody[data-record]");
      if (!target || !body || target.closest(interactive) || target.closest("dialog")) return;
      if (window.getSelection()?.toString()) return;
      const record = body.dataset.record;
      if (record) openControlPlaybook(record);
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener(OPEN_EVENT, onOpen);
      document.removeEventListener("click", onClick);
    };
  }, [show, rowClicks]);

  useEffect(() => {
    if (!open) {
      setRecords(null);
      setLoadFailed(false);
      return;
    }
    let live = true;
    setLoadFailed(false);
    // A failed read must not look like a control with no tests or evidence.
    Promise.all(kinds.map(k => api<Row[]>("data/" + k)))
      .then(lists => { if (live) setRecords(Object.fromEntries(kinds.map((k, i) => [k, Array.isArray(lists[i]) ? lists[i] : []]))); })
      .catch(() => { if (live) setLoadFailed(true); });
    return () => { live = false; };
  }, [open, version]);

  const control = (id && records?.controls.find(c => c.id === id)) || null;
  // Wide screens dock the drawer: the list reserves its width (frameworks.css), so columns reflow
  // beside the drawer instead of hiding under it. Keep the opened row in view after the reflow.
  const docked = open && !!control;
  useEffect(() => {
    if (!docked) return;
    const root = document.documentElement;
    root.setAttribute("data-playbook-open", "");
    const frame = requestAnimationFrame(() => {
      if (id) document.querySelector<HTMLElement>("[data-record-list] tbody[data-record=\"" + CSS.escape(id) + "\"]")?.scrollIntoView({ block: "nearest" });
    });
    return () => { cancelAnimationFrame(frame); root.removeAttribute("data-playbook-open"); };
  }, [docked, id]);

  const close = () => {
    hide();
    setPanel(null);
    // The list behind the drawer was rendered before the change, so refresh it once.
    // The page reloads its lists in place, so closing never starts a navigation.
    if (dirty) {
      setDirty(false);
      window.dispatchEvent(new CustomEvent(RECORDS_CHANGED_EVENT));
    }
  };
  const frameworkLabels = packs && control ? packs.flatMap(pack => {
    const count = pack.requirements.filter(r => r.controls.includes(control.id)).length;
    return count ? [pack.shortName + " (" + count + " of " + pack.requirementCount + " mapped)"] : [];
  }) : undefined;
  const requirements = control ? (records?.["control-crosswalk"] || []).filter(r => r.Control === control.id).map(r => r.Requirement) : [];
  return <>
    {!sample && role === null && <p role="alert">Could not verify control permissions. Reload to retry.</p>}
    {rowClicks && <style>{"[data-record-list] tbody[data-record] > tr:first-child { cursor: pointer; }"}</style>}
    {open && (!control || loadFailed) && <Drawer open title="Control playbook" onClose={close}>
      {loadFailed ? <p role="alert">Could not load control details. Check your connection and try again.</p> :
        records ? <p role="alert">Control unavailable. Close this panel and check the control link.</p> :
        <p role="status">Loading control details...</p>}
      {loadFailed && <button type="button" onClick={() => setVersion(v => v + 1)}>Retry</button>}
    </Drawer>}
    <ControlPlaybookDrawer open={open && !!control && !loadFailed} onClose={close} control={control} client={client}
      canWrite={canWriteRole(role)} initialPanel={panel} recordBase={sample ? "/sample" : ""}
      readOnlyReason={sample ? "This is the sample workspace. Open your own workspace to record tests, upload evidence and raise tasks." : undefined}
      onChanged={() => { setDirty(true); setVersion(v => v + 1); }}
      data={{
        tests: records?.["control-tests"], evidence: records?.["evidence-vault"], mappings: records?.["evidence-mapping"],
        policies: records?.policies, actions: records?.actions, requirements, frameworks: frameworkLabels ?? (frameworkNames && control ? frameworkNames.get(control.id) ?? [] : frameworksFor(requirements)),
      }}/>
  </>;
}

/** Routes whose pages link to controls, so the shell mounts the playbook host beside them. */
export const playbookRoutes = ["overview", "controls", "control-crosswalk", "my-items"];
