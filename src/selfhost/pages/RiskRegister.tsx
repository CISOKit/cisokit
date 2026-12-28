import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import RiskHeatmap from "@/components/risk-register/RiskHeatmap";
import { MitigatingControls } from "@/components/risk-register/MitigatingControls";
import Surface from "@/components/primitives/Surface";
import { Drawer, useDrawerParam, writeDrawerParam } from "@/components/ui/drawer";
import { formatDay } from "@/lib/format";
import { riskScore, riskLevel, isScaleLabel, RISK_LEVELS, type RiskLevel } from "@/lib/risk-register/scoring";
import { applyIdsFilter, changeIds, kpiIds, mitigatingControls, scoreDelta } from "@/lib/risk-register/drilldown";
import { StatusChip } from "../components/StatusChip";
import { RiskLifecycle } from "@/components/risk-register/RiskLifecycle";
import { RemediationQueue, RiskRemediation } from "@/components/risk-register/RiskRemediation";
import { RiskTimeline } from "@/components/risk-register/RiskTimeline";
import { LinkedEvidence, RiskHierarchy } from "@/components/risk-register/RiskHierarchy";
import { exportHref, isClosedStatus, lifecycleOf, residualOf, reviewStateOf, riskFacets, riskStatusLabel, TIERS } from "../uplift/risk-register/register";
import { reloadRegister, riskPost } from "../uplift/risk-register/client";
import type { RecordColumn } from "@/components/ui/empty-state";
import "../uplift/risk-register/drill.css";

/** A count that limits the register to the risks behind it. Zero stays plain text. */
function CountButton({ids,label,onSelect,suffix=""}:{ids:string[];label:string;onSelect:(ids:string[],label:string)=>void;suffix?:string}) {
  if (!ids.length) return <span className="tabular-nums">{"0"+suffix}</span>;
  return <button type="button" data-risk-count={label} title={"Show " + label} aria-label={"Show " + ids.length + " " + label} onClick={()=>onSelect(ids,label)}
    className="!inline !w-auto !border-0 !bg-transparent !p-0 !font-semibold !text-primary underline underline-offset-2 tabular-nums">
    {ids.length+suffix}
  </button>;
}

type Row = Record<string,string>;
type Mode = "inherent"|"residual";

export function residualScore(r:Row) {
  const likelihood=r["Residual likelihood"], impact=r["Residual impact"];
  return isScaleLabel(likelihood) && isScaleLabel(impact) ? riskScore(likelihood,impact) : null;
}

export function RiskTreatment({risk,actions,approve}:{risk:Row;actions:Row[];approve?:()=>void}) {
  const before = riskScore(risk.Likelihood,risk.Impact);
  const after = residualScore(risk);
  const linked = actions.filter(a=>a.risk===risk.id);
  return <>
    <p>Illustrative score {before}{after ? ", residual "+after : ", residual unassessed"}</p>
    {after !== null && <p>{after === before ? "No change in score" :
      "Score " + (after < before ? "decreased" : "increased") + " by " + Math.abs(after-before)}</p>}
    <p>Inherent risk is {riskLevel(before)}. {after && "Residual risk is "+riskLevel(after)+"."}</p>
    {risk.acceptance && <section aria-label="Risk acceptance">
      <strong>Acceptance status: {risk.acceptance}</strong>
      {risk.acceptance==="Incomplete" && <p>Enter an owner, a reason in Treatment and a review date.</p>}
      {risk.acceptance==="Expired" && <p>Reassess the risk and set a new review date before approval.</p>}
      {risk.acceptedBy && <p>Approved by {risk.acceptedBy} on {risk.acceptedAt.slice(0,10)} through {risk["Review date"]} UTC.</p>}
      {risk.acceptance==="Pending" && (risk.revision && approve ?
        <button onClick={approve}>Approve risk acceptance</button> :
        <p>{risk.revision ? "Awaiting administrator approval." : "Save this risk again to request approval."}</p>)}
    </section>}
    {linked.length>0 && <section aria-label="Treatment actions">
      <strong>Plan of action and milestones (POAM)</strong>
      <p>{linked.filter(a => a.Status==="Open").length} open of {linked.length} linked actions</p>
      <ul>{linked.map(a=><li key={a.id}><a href={"/actions#"+a.id}>{a.title}</a> ({a.Status})
        {risk.treatmentAction===a.id && " · Current plan"}
        {a.Owner && " assigned to "+a.Owner}{a["Due date"] && ", due "+a["Due date"]}</li>)}</ul>
    </section>}
  </>;
}

/* ------------------------------------------------------------------ */
/* KPI chips                                                           */
/* ------------------------------------------------------------------ */

export interface RiskKpis { total:number; highOrCritical:number; activeAcceptances:number; pendingApprovals:number }

/** Summary counts for the chips above the matrix. High or critical follows the matrix mode. */
export function riskKpis(rows:Row[], mode:Mode="inherent"): RiskKpis {
  const levelOf = (r:Row) => {
    const score = mode==="inherent" ? riskScore(r.Likelihood,r.Impact) : residualScore(r);
    return score===null ? null : riskLevel(score);
  };
  return {
    total: rows.length,
    highOrCritical: rows.filter(r=>{ const l=levelOf(r); return l==="High"||l==="Critical"; }).length,
    activeAcceptances: rows.filter(r=>r.acceptance==="Approved").length,
    pendingApprovals: rows.filter(r=>r.acceptance==="Pending").length,
  };
}

const CHIP_TONE = {
  neutral: "border-border/60 bg-card",
  danger: "border-destructive/30 bg-destructive/[0.06]",
  success: "border-success/30 bg-success/[0.06]",
  warning: "border-warning/30 bg-warning/[0.06]",
} as const;
const VALUE_TONE = { neutral:"text-foreground", danger:"text-destructive", success:"text-success", warning:"text-warning" } as const;

function KpiChip({label,value,tone,onSelect}:{label:string;value:number;tone:keyof typeof CHIP_TONE;onSelect?:()=>void}) {
  const body = <>
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className={"m-0 text-2xl font-semibold leading-none tabular-nums "+VALUE_TONE[tone]}>{value}</dd>
  </>;
  const box = "relative grid gap-0.5 rounded-lg border px-3 py-2 "+CHIP_TONE[tone];
  // A chip with risks behind it limits the register below. The dt and dd stay for screen readers.
  if (!onSelect) return <div data-kpi={label} className={box}>{body}</div>;
  return <div data-kpi={label} data-kpi-clickable="" className={box+" transition-[border-color,box-shadow,transform] hover:border-primary/50 hover:shadow-sm motion-safe:hover:-translate-y-px focus-within:ring-2 focus-within:ring-ring"}>
    {body}
    <button type="button" onClick={onSelect} title={"Show " + label.toLowerCase() + " in the table"} aria-label={"Show the "+value+" "+label.toLowerCase()+" in the table"}
      className="!absolute !inset-0 !m-0 !h-full !w-full !rounded-lg !border-0 !bg-transparent !p-0 cursor-pointer focus-visible:outline-none"/>
  </div>;
}

/* ------------------------------------------------------------------ */
/* Segmented control                                                   */
/* ------------------------------------------------------------------ */

const SEGMENT = "!rounded-md !border-0 !px-3 !py-1.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring";

function ModeSwitch({mode,setMode}:{mode:Mode;setMode:(m:Mode)=>void}) {
  const option = (value:Mode,label:string) =>
    <button type="button" aria-pressed={mode===value} onClick={()=>setMode(value)}
      className={SEGMENT+(mode===value ? " !bg-card !text-foreground shadow-sm" : " !bg-transparent !text-muted-foreground hover:!text-foreground")}>
      {label}
    </button>;
  return <div role="group" aria-label="Risk score" className="inline-flex gap-0.5 rounded-lg border border-border/60 bg-muted p-0.5">
    {option("inherent","Inherent risk")}
    {option("residual","Residual risk")}
  </div>;
}

/* ------------------------------------------------------------------ */
/* Sortable register table                                             */
/* ------------------------------------------------------------------ */

type SortKey = "title"|"Owner"|"inherent"|"residual"|"acceptance"|"Review date";
const LEVEL_TEXT: Record<RiskLevel,string> = {
  Critical:"text-destructive", High:"text-destructive", Medium:"text-warning", Low:"text-success",
};

function sortValue(r:Row,key:SortKey): string|number {
  if (key==="inherent") return riskScore(r.Likelihood,r.Impact);
  if (key==="residual") return residualScore(r) ?? -1;
  return (r[key] || "").toLowerCase();
}

export function sortRisks(rows:Row[], key:SortKey, dir:"asc"|"desc"): Row[] {
  const sign = dir==="asc" ? 1 : -1;
  return [...rows].sort((a,b)=>{
    const x=sortValue(a,key), y=sortValue(b,key);
    const order = typeof x==="number" && typeof y==="number" ? x-y : String(x).localeCompare(String(y));
    return order*sign || (a.title||"").localeCompare(b.title||"");
  });
}

export function Score({score}:{score:number|null}) {
  if (score===null) return <span className="text-muted-foreground">Unassessed</span>;
  const level=riskLevel(score);
  return <span className="whitespace-nowrap tabular-nums"><span className={"font-semibold "+LEVEL_TEXT[level]}>{score}</span> <span className="text-muted-foreground">{level}</span></span>;
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

/** Opens the risk drawer from anywhere on the page, for example a register row. */
export function openRiskDrawer(id:string) {
  history.pushState(history.state,"",writeDrawerParam(location.href,"risk",id));
  window.dispatchEvent(new PopStateEvent("popstate",{state:history.state}));
}

const scrollToTable = () => requestAnimationFrame(()=>
  document.querySelector('[data-list-first="risks"]')?.scrollIntoView?.({block:"start",behavior:"smooth"}));

function DeltaBadge({risk}:{risk:Row}) {
  const delta = scoreDelta(risk);
  if (delta===null) return <StatusChip label="Residual unassessed" tone="neutral"/>;
  if (delta===0) return <StatusChip label="No change" tone="neutral"/>;
  return <StatusChip label={(delta<0 ? "Down " : "Up ")+Math.abs(delta)+" points"} tone={delta<0 ? "success" : "danger"}/>;
}

/** Risk detail drawer: scores, treatment, mitigating controls and change history. Opened by ?risk=<id>. */
export function RiskDetailDrawer({rows,actions=[],controls,controlsBase,history:showHistory=true,evidence=[],writable=false,admin=false}:{
  rows:Row[]; actions?:Row[]; controls?:Row[]; controlsBase?:string; history?:boolean;
  /** Evidence readable by this role, for the linked evidence chips. */
  evidence?:Row[];
  /** Show lifecycle and remediation steps. The API checks the role again. */
  writable?:boolean;
  /** Show the acceptance approval button. */
  admin?:boolean;
}) {
  const [id,,hide] = useDrawerParam("risk");
  const [approveError,setApproveError] = useState("");
  const risk = id ? rows.find(r=>r.id===id) : undefined;
  const linked = useMemo(()=>risk ? mitigatingControls(risk, controls||[], controlsBase) : [],[risk,controls,controlsBase]);
  if (!risk) return null;
  const before = riskScore(risk.Likelihood,risk.Impact), after = residualScore(risk);
  return <Drawer open title={risk.title||"Risk"} onClose={hide} size="lg" className="risk-detail-drawer"
    description={<span className="inline-flex flex-wrap items-center gap-2">
      <span>{risk.Owner ? "Owned by "+risk.Owner : "No owner yet"}</span>
      {risk["Review date"] && <><span aria-hidden="true">·</span><span>Review {formatDay(risk["Review date"])}</span></>}
    </span>}
    footer={<>
      <button type="button" className={RowAction} onClick={()=>{ hide(); applyIdsFilter([risk.id],risk.id); scrollToTable(); }}>Show in table</button>
      <button type="button" className={RowAction} onClick={hide}>Close</button>
    </>}>
    <div className="grid gap-5" data-risk-drawer={risk.id}>
      <dl className="!m-0 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="grid gap-0.5"><dt className="text-xs text-muted-foreground">Inherent</dt><dd className="!m-0"><Score score={before}/></dd></div>
        <div className="grid gap-0.5"><dt className="text-xs text-muted-foreground">Residual</dt><dd className="!m-0"><Score score={after}/></dd></div>
        <div className="grid gap-0.5"><dt className="text-xs text-muted-foreground">Change</dt><dd className="!m-0"><DeltaBadge risk={risk}/></dd></div>
        <div className="grid gap-0.5"><dt className="text-xs text-muted-foreground">Response</dt><dd className="!m-0 text-sm font-medium">{risk.Response||"Not set"}</dd></div>
      </dl>
      <RiskClassification risk={risk}/>
      {risk.Description && <p className="!m-0 whitespace-pre-line text-sm"><b className="font-semibold">Description.</b> {risk.Description}</p>}
      {risk.Treatment && <p className="!m-0 text-sm"><b className="font-semibold">Treatment.</b> {risk.Treatment}</p>}
      {risk.Response==="Accept" && risk["Acceptance rationale"] && <p className="!m-0 text-sm"><b className="font-semibold">Acceptance rationale.</b> {risk["Acceptance rationale"]}
        {risk["Acceptance expiry"] && <> Expires {formatDay(risk["Acceptance expiry"])}.</>}</p>}
      {/* In a live workspace the remediation panel lists the actions, so the treatment summary skips its own list. */}
      <div className="grid gap-1 text-sm"><RiskTreatment risk={risk} actions={showHistory ? [] : actions}
        approve={admin && showHistory ? ()=>void riskPost("risks/"+encodeURIComponent(risk.id)+"/accept",{revision:risk.revision}).then(reloadRegister,(e:unknown)=>setApproveError(e instanceof Error && e.message ? e.message : "Approval failed. Reload and try again.")) : undefined}/>
        {approveError && <p role="alert" className="!m-0 text-sm text-destructive">{approveError}</p>}</div>
      {showHistory && <RiskLifecycle risk={risk} writable={writable}/>}
      {showHistory && <RiskRemediation risk={risk} actions={actions} writable={writable}/>}
      <MitigatingControls items={linked} editHint="Edit the risk and select the controls that reduce it."/>
      <LinkedEvidence risk={risk} evidence={evidence}/>
      <RiskHierarchy risk={risk} risks={rows} open={openRiskDrawer}/>
      {showHistory && <RiskTimeline id={risk.id}/>}
      <p className="!m-0 text-xs text-muted-foreground">Illustrative calibration, not a validated score.</p>
    </div>
  </Drawer>;
}

const RowAction = "!w-auto !rounded-md !border !border-border !bg-card !px-3 !py-1.5 !text-sm !font-semibold !text-foreground hover:!border-border-strong";

export function RiskRegister({rows,actions=[],controls,controlsBase,history:showHistory=true,href=(id:string)=>"/risks#"+id,children,
  evidence=[],writable=false,admin=false}:{
  rows:Row[];actions?:Row[];
  /** Evidence readable by this role, for linked evidence. */
  evidence?:Row[];
  /** The role may change risks, so lifecycle and remediation steps show. The API checks again. */
  writable?:boolean;
  /** The role may approve risk acceptance. */
  admin?:boolean;
  /** Controls readable by this role, for the mitigating controls chips. */
  controls?:Row[];
  /** Controls route, for example /sample/controls in the sample workspace. */
  controlsBase?:string;
  /** Load change history in the drawer. Off in the read only sample. */
  history?:boolean;
  href?:(id:string)=>string;
  children?:ReactNode;
}) {
  const [mode,setMode] = useState<Mode>("inherent");
  // The table banner says how many records the filter keeps and offers "Show all N in table".
  const show = (ids:string[],label?:string) => { applyIdsFilter(!ids.length && label ? ["none"] : ids); scrollToTable(); };
  const ids = kpiIds(rows,mode);
  const changes = changeIds(rows);
  const assessed = rows.filter(r=>residualScore(r)!==null);
  const comparisons = assessed.map(r=>({risk:r,before:riskScore(r.Likelihood,r.Impact),after:residualScore(r)!}));
  const increases = comparisons.filter(c=>c.after>c.before).sort((a,b)=>b.after-a.after);
  const today = new Date().toISOString().slice(0,10);
  const risks = new Map(rows.map(r=>[r.id,r]));
  const overdue = actions.filter(a=>risks.has(a.risk) && a.Status==="Open" &&
    a["Due date"] && a["Due date"]<today).sort((a,b)=>a["Due date"].localeCompare(b["Due date"]));
  const kpis = riskKpis(rows,mode);
  const reviewsDue = rows.filter(r=>reviewStateOf(r,today)==="Overdue").map(r=>r.id);
  const remediating = rows.filter(r=>!r.closedAt && actions.some(a=>a.risk===r.id && !isClosedStatus(a.Status))).map(r=>r.id);
  // Other pages (board reports, overview tiles) link here with ?kpi=<name>. Apply it once, then drop it from the URL.
  const deepLinked = useRef(false);
  useEffect(()=>{
    if (deepLinked.current || typeof location==="undefined" || !rows.length) return;
    const url = new URL(location.href);
    const key = url.searchParams.get("kpi");
    if (!key) return;
    deepLinked.current = true;
    const inherent = kpiIds(rows,"inherent");
    const lists: Record<string,[string[],string]> = {
      "high-or-critical": [inherent.highOrCritical,"High or critical"],
      "active-acceptances": [inherent.activeAcceptances,"Active risk acceptances"],
      "pending-approvals": [inherent.pendingApprovals,"Pending approvals"],
      "reviews-overdue": [reviewsDue,"Reviews overdue"],
      "in-remediation": [remediating,"In remediation"],
    };
    url.searchParams.delete("kpi");
    history.replaceState(history.state,"",url);
    const hit = Object.hasOwn(lists,key) ? lists[key] : undefined;
    if (hit) show(hit[0],hit[1]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[rows]);
  return <div className="grid grid-cols-1 gap-5">
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6 m-0" aria-label="Risk summary">
      <KpiChip label="Total risks" value={kpis.total} tone="neutral" onSelect={()=>show([],"")}/>
      <KpiChip label={mode==="inherent" ? "High or critical" : "High or critical, residual"} value={kpis.highOrCritical} tone={kpis.highOrCritical ? "danger" : "neutral"}
        onSelect={()=>show(ids.highOrCritical,mode==="inherent" ? "High or critical" : "High or critical, residual")}/>
      <KpiChip label="Active risk acceptances" value={kpis.activeAcceptances} tone={kpis.activeAcceptances ? "success" : "neutral"}
        onSelect={()=>show(ids.activeAcceptances,"Active risk acceptances")}/>
      <KpiChip label="Pending approvals" value={kpis.pendingApprovals} tone={kpis.pendingApprovals ? "warning" : "neutral"}
        onSelect={()=>show(ids.pendingApprovals,"Pending approvals")}/>
      <KpiChip label="Reviews overdue" value={reviewsDue.length} tone={reviewsDue.length ? "danger" : "neutral"}
        onSelect={()=>show(reviewsDue,"Reviews overdue")}/>
      <KpiChip label="In remediation" value={remediating.length} tone={remediating.length ? "warning" : "neutral"}
        onSelect={()=>show(remediating,"In remediation")}/>
    </dl>
    <RiskDetailDrawer rows={rows} actions={actions} controls={controls} controlsBase={controlsBase} history={showHistory}
      evidence={evidence} writable={writable} admin={admin}/>
    <Surface className="grid grid-cols-1 gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-1">
          <h2 className="!m-0">Illustrative risk matrix</h2>
          <p role="status" className="!m-0 text-sm text-muted-foreground">Likelihood times impact, from 1 to 25. {assessed.length} of {rows.length} risks have residual scores. Select a populated cell to review its risks.</p>
        </div>
        <ModeSwitch mode={mode} setMode={setMode}/>
      </div>
      <div className="overflow-x-auto" data-risk-matrix={mode}>
        <RiskHeatmap mode={mode} risks={(mode==="inherent"?rows:assessed).filter(r=>!r.closedAt).map(r=>({
          id:r.id, title:r.title, owner_name:r.Owner, treatment:r.Treatment,
          status:r.Response==="Mitigate" ? "in_progress" : "open",
          due_date:r["Review date"],
          inherent_likelihood:r.Likelihood, inherent_impact:r.Impact,
          residual_likelihood:r["Residual likelihood"], residual_impact:r["Residual impact"],
        }))}
          riskHref={href}
          onOpenRisk={id=>{ applyIdsFilter([id],id); openRiskDrawer(id); }}
          onShowCell={(cell,label)=>show(cell,label)}
          legendToggles/>
      </div>
      {rows.some(r=>r.closedAt) && <p className="!m-0 text-xs text-muted-foreground">Closed risks stay in the register and the export but leave the matrix.</p>}
    </Surface>
    {/* The matrix sits above the records so a large register cannot bury it. */}
    {showHistory && rows.length>0 && <div className="flex flex-wrap items-center justify-end gap-2" data-risk-export="">
      <a href={exportHref()} download className={RowAction+" no-underline"}>Export register CSV</a>
    </div>}
    {children}
    <RiskClassificationSummary rows={rows} show={show}/>
    {showHistory && <RemediationQueue actions={actions} risks={rows} writable={writable}
      openRisk={id=>{ applyIdsFilter([id],id); openRiskDrawer(id); }}/>}
    {overdue.length>0 && <details>
      <summary>Overdue treatment actions ({overdue.length})</summary>
      <ul>{overdue.map(a=><li key={a.id}>{a["Due date"]} · <a href={"/actions#"+a.id}>{a.title}</a>
        {" · "}{a.Owner || "Unassigned"}{" · "}<a href={href(a.risk)}>{risks.get(a.risk)?.title}</a></li>)}</ul>
    </details>}
    {comparisons.length>0 && <details>
      <summary>Compare assessed risks ({comparisons.length})</summary>
      <div className="overflow-x-auto" role="region" aria-label="Risk comparison" tabIndex={0}><table>
        <caption>Illustrative levels for risks with both scores</caption>
        <thead><tr><th scope="col">Level</th><th scope="col">Inherent</th><th scope="col">Residual</th></tr></thead>
        <tbody>{RISK_LEVELS.map(level=>{
          const inherent = comparisons.filter(c=>riskLevel(c.before)===level).map(c=>c.risk.id);
          const residual = comparisons.filter(c=>riskLevel(c.after)===level).map(c=>c.risk.id);
          return <tr key={level}>
            <th scope="row">{level}</th>
            <td><CountButton ids={inherent} label={level+" inherent"} onSelect={show}/></td>
            <td><CountButton ids={residual} label={level+" residual"} onSelect={show}/></td>
          </tr>;
        })}</tbody>
      </table></div>
      <p><CountButton ids={changes.decreased} label="decreased" onSelect={show} suffix=" decreased"/> · <CountButton ids={changes.unchanged} label="unchanged" onSelect={show} suffix=" unchanged"/> · <CountButton ids={changes.increased} label="increased" onSelect={show} suffix=" increased"/></p>
      {increases.length>0 && <ul aria-label="Higher residual scores">{increases.map(({risk,before,after})=>
        <li key={risk.id}><a href={href(risk.id)}>{risk.title}</a> from {before} to {after} · {risk.Owner || "Unassigned"}</li>)}</ul>}
    </details>}
  </div>;
}

/** Category, tier, priority, source and lifecycle for the drawer. Unset values are left out. */
function RiskClassification({risk}:{risk:Row}) {
  const facts = ([["Category",risk.Category],["Tier",risk["Risk tier"]],["Priority",risk.Priority],["Source",risk["Risk source"]],
    ["Treatment owner",risk["Treatment owner"]],["Lifecycle",lifecycleOf(risk)]] as [string,string|undefined][]).filter(([,v])=>!!v);
  return <dl className="!m-0 grid grid-cols-2 gap-3 sm:grid-cols-3" data-risk-classification="">
    {facts.map(([label,value])=><div key={label} className="grid gap-0.5"><dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="!m-0 text-sm font-medium">{label==="Lifecycle" || label==="Priority" ? <StatusChip label={value}/> : value}</dd></div>)}
  </dl>;
}

/** Open risks by tier and category. Each count limits the register to its risks. */
function RiskClassificationSummary({rows,show}:{rows:Row[];show:(ids:string[],label?:string)=>void}) {
  const open = rows.filter(r=>!r.closedAt);
  if (!open.some(r=>r.Category || r["Risk tier"])) return null;
  const group = (key:string) => {
    const map = new Map<string,string[]>();
    for (const r of open) { const k = r[key] || "Not set"; map.set(k,[...(map.get(k)||[]),r.id]); }
    return [...map.entries()].sort((a,b)=>b[1].length-a[1].length || a[0].localeCompare(b[0]));
  };
  const tiers = group("Risk tier").sort((a,b)=>TIERS.indexOf(b[0])-TIERS.indexOf(a[0]));
  return <details data-risk-classification-summary="">
    <summary>Open risks by tier and category ({open.length})</summary>
    <div className="grid gap-4 pt-2 sm:grid-cols-2">
      {([["Tier",tiers],["Category",group("Category")]] as [string,[string,string[]][]][]).map(([title,list])=>
        <div key={title} className="overflow-x-auto" role="region" aria-label={"Open risks by "+title.toLowerCase()} tabIndex={0}><table>
          <thead><tr><th scope="col">{title}</th><th scope="col">Open risks</th></tr></thead>
          <tbody>{list.map(([name,ids])=><tr key={name}><th scope="row">{name}</th>
            <td><CountButton ids={ids} label={name+" "+title.toLowerCase()} onSelect={show}/></td></tr>)}</tbody>
        </table></div>)}
    </div>
  </details>;
}

/** Register columns and filter facets. The generic table adds search, saved views and owner filters. */
export function riskColumns(): RecordColumn<Row>[] {
  const muted = (text:string) => <span className="text-muted-foreground">{text}</span>;
  return [
    { label: "Inherent", sortValue: r => riskScore(r.Likelihood, r.Impact), render: r => <Score score={riskScore(r.Likelihood, r.Impact)}/> },
    { label: "Residual", sortValue: r => residualOf(r) ?? undefined,
      filter: { label: "Residual", plural: "residual states", values: riskFacets.residual }, render: r => <Score score={residualOf(r)}/> },
    { label: "Category", sortValue: r => r.Category || "",
      filter: { label: "Category", plural: "categories", values: riskFacets.category }, render: r => r.Category || muted("Not set") },
    { label: "Lifecycle", sortValue: r => lifecycleOf(r),
      filter: { label: "Lifecycle", plural: "lifecycle states", values: riskFacets.lifecycle },
      render: r => <span className="whitespace-nowrap text-sm">{lifecycleOf(r)}</span> },
  ];
}

/** Extra filters with no column of their own. */
export const riskFilters = [
  { label: "Tier", plural: "tiers", values: riskFacets.tier },
  { label: "Priority", plural: "priorities", values: riskFacets.priority },
  { label: "Response", plural: "responses", values: riskFacets.response },
];

export { riskStatusLabel };
